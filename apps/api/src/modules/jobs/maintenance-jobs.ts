import { Inject, Injectable, Logger } from '@nestjs/common';
// Value import, not `import type`: Nest reads the constructor parameter types
// from decorator metadata, and a type-only import erases the value (ADR 0002).
import { DbService } from '../../db/db.service.js';
import type { JobDefinition, JobResult } from './job-runner.js';

/**
 * The maintenance jobs themselves (T2.17): two cleanups and one
 * reconciliation check, as plain functions over the database.
 *
 * They are scheduler-agnostic on purpose. `job-runner.ts` decides *when*;
 * this file decides *what*, and the same definitions run under BullMQ in
 * production and under in-process timers without Redis (D9). Every job is
 * idempotent and safe to run twice, because both schedulers — and a manual
 * `JobsService.runJob` — may overlap a scheduled run.
 *
 * Privileges, verified against `etarkari_test` before writing this: migration
 * `0002` revokes writes on the ledgers, stock and wallets, but **not** on
 * `otp_codes` or `refresh_tokens`, so `app_backend` holds `DELETE` on both
 * and these cleanups run as the normal runtime role. No role switch, no new
 * grant, no migration. The one job family that cannot run here — rider
 * location partition maintenance, whose functions are not `SECURITY DEFINER`
 * — stays an owner-role ops cron; see `docs/ops-jobs.md`.
 *
 * The cutoffs are computed from an injected clock and bound as parameters
 * rather than written as `now() - interval '1 day'` in the SQL. That makes
 * the boundary unit-testable without waiting or backdating fixtures, at the
 * price of trusting the app clock — which the OTP and token expiry paths
 * already do. Hosts are expected to run NTP; a skewed clock shifts a cleanup
 * boundary by the skew, it does not delete live rows, because both cutoffs
 * sit far behind the rows' own expiry.
 */

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** OTP rows are kept one day past creation, for abuse investigation. */
export const OTP_CLEANUP_JOB = 'otp-cleanup';
/** Refresh rows are kept seven days past expiry, for reuse forensics. */
export const REFRESH_CLEANUP_JOB = 'refresh-cleanup';
/** Stock-vs-ledger reconciliation, every fifteen minutes. */
export const DRIFT_CHECK_JOB = 'drift-check';

/**
 * Where a non-zero drift count is reported.
 *
 * A seam, not a metrics system: the default implementation logs at `error`,
 * which is what an operator can act on today. When Sentry or a metrics
 * exporter lands, it implements this interface and increments
 * `inventory_drift_products` / captures an event here — the job and the
 * schedulers do not change. `SENTRY_DSN` is already validated in config but
 * nothing consumes it yet; inventing a Sentry integration inside a cleanup
 * job would be the wrong place to start one.
 */
export interface DriftAlertHook {
  onInventoryDrift(driftedProducts: number): void;
}

/** Token that injects the active {@link DriftAlertHook}. */
export const DRIFT_ALERT_HOOK = Symbol('DRIFT_ALERT_HOOK');

/** Default hook: an `error` log line. See {@link DriftAlertHook}. */
@Injectable()
export class LoggingDriftAlertHook implements DriftAlertHook {
  private readonly logger = new Logger('Jobs');

  onInventoryDrift(driftedProducts: number): void {
    // Placeholder for the Sentry/metric increment: replace this class, not
    // the call site, when observability lands.
    this.logger.error(
      `inventory drift detected: ${driftedProducts} product(s) disagree with ` +
        'the inventory ledger (v_inventory_drift). Stock is written only ' +
        'through inventory_movements, so a non-zero count means a bug or a ' +
        'manual edit — investigate before the next stock movement.',
    );
  }
}

@Injectable()
export class MaintenanceJobs {
  constructor(
    private readonly db: DbService,
    @Inject(DRIFT_ALERT_HOOK) private readonly driftAlert: DriftAlertHook,
  ) {}

  /**
   * The job definitions, in schedule order.
   *
   * `clock` is injectable so tests can pin the cutoff boundary; production
   * passes nothing and gets `Date.now`. It is read at run time, not at
   * definition time, so a long-lived definition never deletes against a
   * stale cutoff.
   */
  definitions(clock: () => number = Date.now): JobDefinition[] {
    return [
      {
        name: OTP_CLEANUP_JOB,
        intervalMs: DAY_MS,
        // First run minutes after boot, staggered: see JobDefinition.
        initialDelayMs: 5 * 60 * 1000,
        run: () => this.deleteExpiredOtpCodes(clock()),
      },
      {
        name: REFRESH_CLEANUP_JOB,
        intervalMs: DAY_MS,
        initialDelayMs: 6 * 60 * 1000,
        run: () => this.deleteExpiredRefreshTokens(clock()),
      },
      {
        name: DRIFT_CHECK_JOB,
        intervalMs: 15 * 60 * 1000,
        initialDelayMs: 60 * 1000,
        run: () => this.checkInventoryDrift(),
      },
    ];
  }

  /**
   * `DELETE FROM otp_codes WHERE created_at < now - 1 day`.
   *
   * Runs in a transaction with a null actor: there is no user behind a
   * scheduled job, and `DbService.withTx` documents null as exactly this
   * case. The transaction is also what returns `rowCount` — `DbService.query`
   * returns rows only, and the finish log needs the count.
   */
  async deleteExpiredOtpCodes(nowMs: number): Promise<JobResult> {
    const cutoff = new Date(nowMs - DAY_MS);
    const deleted = await this.db.withTx(null, async (client) => {
      const result = await client.query('DELETE FROM otp_codes WHERE created_at < $1', [cutoff]);
      return result.rowCount ?? 0;
    });
    return { rowsAffected: deleted };
  }

  /**
   * `DELETE FROM refresh_tokens WHERE expires_at < now - 7 days`.
   *
   * Seven days past expiry, not at expiry: a recently expired token is
   * evidence when a reuse alert fires, and the table is small. Revoked but
   * unexpired rows are kept for the same reason — reuse detection reads
   * them.
   */
  async deleteExpiredRefreshTokens(nowMs: number): Promise<JobResult> {
    const cutoff = new Date(nowMs - 7 * DAY_MS);
    const deleted = await this.db.withTx(null, async (client) => {
      const result = await client.query('DELETE FROM refresh_tokens WHERE expires_at < $1', [
        cutoff,
      ]);
      return result.rowCount ?? 0;
    });
    return { rowsAffected: deleted };
  }

  /**
   * `SELECT count(*) FROM v_inventory_drift`; alert when non-zero.
   *
   * The view compares `inventory` against the `inventory_movements` ledger
   * that is supposed to explain it, so zero is the only healthy answer. The
   * count comes back as a string (`count(*)` is `bigint`, which `pg` returns
   * as text to avoid precision loss) and is cast to text in SQL so the shape
   * is explicit rather than driver-dependent. A read, so no transaction and
   * no actor.
   */
  async checkInventoryDrift(): Promise<JobResult> {
    const row = await this.db.queryOne<{ count: string }>(
      'SELECT count(*)::text AS count FROM v_inventory_drift',
    );
    const drifted = Number(row?.count ?? '0');
    if (!Number.isInteger(drifted) || drifted < 0) {
      throw new Error(`v_inventory_drift returned an unreadable count: ${row?.count}`);
    }
    if (drifted > 0) this.driftAlert.onInventoryDrift(drifted);
    return { rowsAffected: drifted, detail: `drift=${drifted}` };
  }
}
