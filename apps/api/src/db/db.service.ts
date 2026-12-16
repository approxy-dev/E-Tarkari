import { Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import pg from 'pg';
// Value import, not `import type`: Nest reads the constructor parameter types
// from decorator metadata, and a type-only import erases the value, leaving
// `Function` and an unresolved dependency at boot. ESM + emitDecoratorMetadata
// makes this silent until runtime, so typecheck and unit tests would not catch
// it. `test/di-imports.test.ts` checks this statically.
import { AppConfig } from '../config/config.module.js';
import { AppError } from '../common/errors/app-error.js';
import { isDbUnavailableError, isPgError, mapDbError } from './db-error-mapper.js';

/**
 * The single owner of the connection pool.
 *
 * Rules this class exists to enforce:
 *
 *   1. **One pool.** A second `new Pool()` anywhere else silently doubles the
 *      connection count against `DB_POOL_MAX` and hides connection leaks.
 *   2. **Every write goes through `withTx`.** The audit trigger reads
 *      `app.user_id` from the transaction-scoped settings, so a write outside a
 *      transaction cannot record who made it (see `docs/phase2-notes.md`).
 *   3. **Every parameter is a bind parameter.** There is no string-building
 *      helper in this file, by design: a template tag that "just interpolates
 *      identifiers" is how SQL injection gets reintroduced in Phase 4.
 *   4. **Errors become codes, not messages.** A `pg` error is mapped through
 *      `mapDbError` so the exception filter can return a stable code and the
 *      original text stays in the log.
 */

/** A row shape the caller declares, so `query` is not `any`. */
export type Row = Record<string, unknown>;

export interface QueryOptions {
  /** Cancels the statement after this many ms, overriding the pool default. */
  statementTimeoutMs?: number;
}

export interface TxOptions {
  /**
   * How many extra times to run `fn` after a serialization failure or deadlock.
   * Only safe for work that can be repeated: the whole transaction is rolled
   * back and re-run, so any external side effect inside `fn` would happen twice.
   */
  retries?: number;
  /**
   * `repeatable read` for multi-statement reads that must agree
   * with each other (the payments report + reconciliation, T5.09):
   * every statement sees the snapshot as of the first one. Applied
   * in the `BEGIN` itself, because PostgreSQL refuses
   * `SET TRANSACTION ISOLATION LEVEL` after any query — and
   * `withTx`'s own `set_config` is a query. Allowlisted, never
   * caller-built SQL.
   */
  isolation?: 'repeatable read';
  /**
   * Opens the transaction `READ ONLY`, so PostgreSQL — not a
   * comment — enforces that the work cannot write. For
   * report/reconciliation reads that must never move money.
   */
  readOnly?: boolean;
}

/** Something shaped like a `pg` client that a transaction callback may use. */
export interface TxClient {
  query<T extends Row = Row>(
    text: string,
    params?: readonly unknown[],
  ): Promise<{ rows: T[]; rowCount: number | null }>;
}

@Injectable()
export class DbService implements OnApplicationShutdown {
  private readonly logger = new Logger('Db');
  private readonly pool: pg.Pool;
  private closed = false;

  constructor(config: AppConfig) {
    const connectionString = config.DATABASE_URL;
    if (!connectionString) {
      // Fail at construction, not at the first request: a service that boots
      // without a database and only fails under load is worse than one that
      // refuses to boot.
      throw new Error(
        'DATABASE_URL is not set. The API needs the app_backend connection string. See .env.example.',
      );
    }

    this.pool = new pg.Pool({
      connectionString,
      max: config.DB_POOL_MAX,
      // A TLS handshake to a managed database can take longer than the default
      // 0 (wait forever) would suggest; a timeout turns a hung deploy into an
      // error the health check can report.
      connectionTimeoutMillis: 10_000,
      idleTimeoutMillis: 30_000,
      application_name: 'etarkari-api',
      // Server-side guards, set per session so they apply to every statement
      // including ones inside a transaction, and to sessions opened later.
      statement_timeout: config.DB_STATEMENT_TIMEOUT_MS || undefined,
      idle_in_transaction_session_timeout: config.DB_IDLE_TX_TIMEOUT_MS || undefined,
      // Never let a connection default to something unexpected.
      options: '-c client_min_messages=warning',
      ...(config.DB_SSL ? { ssl: { rejectUnauthorized: true } } : {}),
    });

    // The pool emits this when an idle client's connection drops (database
    // restart, network blip, server-side idle timeout). Without a handler Node
    // treats it as an unhandled 'error' event and exits the process.
    this.pool.on('error', (error: Error) => {
      this.logger.error(`Idle database client error: ${error.message}`);
    });
    // A checked-out client whose socket dies mid-query (database PANIC,
    // disk full, network drop) emits 'error' on the client itself; without
    // a listener Node treats it as uncaught and exits, instead of the
    // query rejecting and the API degrading to 503 until the DB returns.
    this.pool.on('connect', (client) => {
      client.on('error', (error: Error) => {
        this.logger.error(`Database client connection error: ${error.message}`);
      });
    });
  }

  /** Runs a single statement. Reads only; writes belong in `withTx`. */
  async query<T extends Row = Row>(
    text: string,
    params: readonly unknown[] = [],
    options: QueryOptions = {},
  ): Promise<T[]> {
    try {
      const result = options.statementTimeoutMs
        ? await this.queryWithTimeout<T>(text, params, options.statementTimeoutMs)
        : await this.pool.query<T>(text, params as unknown[]);
      return result.rows;
    } catch (error) {
      throw this.toAppError(error);
    }
  }

  /** Runs a statement and returns the first row, or null. */
  async queryOne<T extends Row = Row>(
    text: string,
    params: readonly unknown[] = [],
  ): Promise<T | null> {
    const rows = await this.query<T>(text, params);
    return rows[0] ?? null;
  }

  /**
   * Runs `fn` inside a transaction with `app.user_id` set, so the audit triggers
   * attribute every row change to `actorUserId`.
   *
   * `actorUserId` is `null` only where there is genuinely no actor: a scheduled
   * job, or the very first insert of an account that does not exist yet. Passing
   * `null` when a user is in fact responsible loses the audit trail, so it is a
   * parameter rather than a default.
   *
   * A thrown `AppError` passes through untouched; a `pg` error is mapped.
   */
  async withTx<T>(
    actorUserId: string | null,
    fn: (client: TxClient) => Promise<T>,
    options: TxOptions = {},
  ): Promise<T> {
    const maxRetries = options.retries ?? 0;

    for (let attempt = 0; ; attempt++) {
      let client;
      try {
        client = await this.pool.connect();
      } catch (error) {
        throw this.toAppError(error);
      }
      let released = false;

      try {
        const begin =
          'BEGIN' +
          (options.isolation === 'repeatable read' ? ' ISOLATION LEVEL REPEATABLE READ' : '') +
          (options.readOnly ? ' READ ONLY' : '');
        await client.query(begin);
        // `true` = transaction-local, so the setting disappears at COMMIT and
        // cannot leak to the next request that reuses this connection.
        await client.query("SELECT set_config('app.user_id', $1, true)", [actorUserId ?? '']);

        const result = await fn(client);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        // A failed ROLLBACK is expected after a broken connection; the client
        // is released below either way and the original error is what matters.
        await client.query('ROLLBACK').catch(() => undefined);

        const mapped = isPgError(error) ? mapDbError(error) : null;
        if (mapped?.retryable && attempt < maxRetries) {
          this.logger.warn(
            `Retrying transaction after ${mapped.code} (attempt ${attempt + 1} of ${maxRetries + 1})`,
          );
          continue;
        }
        throw this.toAppError(error);
      } finally {
        if (!released) {
          released = true;
          client.release();
        }
      }
    }
  }

  /** True when a trivial query succeeds. Used by `/ready`. */
  async isHealthy(): Promise<boolean> {
    try {
      await this.pool.query('SELECT 1');
      return true;
    } catch (error) {
      this.logger.warn(`Readiness probe failed: ${(error as Error).message}`);
      return false;
    }
  }

  /** Pool counters, for the readiness report. Never includes the connection string. */
  get poolStats(): { total: number; idle: number; waiting: number } {
    return {
      total: this.pool.totalCount,
      idle: this.pool.idleCount,
      waiting: this.pool.waitingCount,
    };
  }

  /** Closes the pool. Called on SIGTERM/SIGINT through the shutdown hooks. */
  async onApplicationShutdown(): Promise<void> {
    // Nest can call this more than once (a test closing a module and the
    // process shutting down), and `pool.end()` throws on the second call.
    if (this.closed) return;
    this.closed = true;
    try {
      await this.pool.end();
      this.logger.log('Database pool closed');
    } catch (error) {
      this.logger.error(`Closing the database pool failed: ${(error as Error).message}`);
    }
  }

  private async queryWithTimeout<T extends Row>(
    text: string,
    params: readonly unknown[],
    timeoutMs: number,
  ): Promise<pg.QueryResult<T>> {
    const client = await this.pool.connect();
    try {
      // `SET LOCAL` needs a transaction, so a one-statement transaction is the
      // cheapest way to scope the override to this query only.
      await client.query('BEGIN');
      await client.query(`SET LOCAL statement_timeout = ${Math.max(0, Math.trunc(timeoutMs))}`);
      const result = await client.query<T>(text, params as unknown[]);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  /** Converts anything thrown inside this service into a `pg`-free error. */
  private toAppError(error: unknown): unknown {
    // An AppError raised by the callback is already correct and carries the
    // right code; mapping it again would flatten it to INTERNAL_ERROR.
    if (error instanceof AppError) return error;
    if (!isPgError(error) && !isDbUnavailableError(error)) return error;

    const mapped = mapDbError(error);
    // Full detail, including the SQLSTATE and the constraint name, stays in the
    // log. The client only ever sees the code.
    this.logger.error(`Database error ${mapped.code}: ${mapped.detail}`);
    return new AppError(mapped.code, undefined, { message: mapped.detail });
  }
}
