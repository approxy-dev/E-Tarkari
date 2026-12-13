import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

/**
 * Shared setup for tests that need a real PostgreSQL.
 *
 * These tests are the only way to prove things the TypeScript cannot: that the
 * audit trigger actually attributes a row change to `app.user_id`, that a
 * duplicate phone really raises `23505` on `uq_users_phone`, and that the
 * role-immutability trigger really refuses an update. A mock would assert that
 * the code calls the functions we wrote, which is not the question.
 *
 * They run against `etarkari_test`, created by `pnpm db:test-create`, never
 * against the development database: the suite writes and deletes rows.
 *
 * When the database is absent the suites skip with a clear message instead of
 * failing, so `pnpm test` still works on a machine that has only built the
 * TypeScript.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..', '..');

/** Loads the root `.env` once, without overriding anything already exported. */
function loadRootEnv(): void {
  const file = path.join(repoRoot, '.env');
  if (existsSync(file)) process.loadEnvFile(file);
}
loadRootEnv();

const testDatabase = process.env.TEST_DATABASE ?? 'etarkari_test';

/** The app role, because these tests must exercise the privileges the API has. */
export const testDatabaseUrl =
  process.env.TEST_DATABASE_URL ??
  `postgres://${process.env.DB_APP_USER ?? 'app_backend'}:` +
    `${process.env.DB_APP_PASSWORD ?? 'app_backend_dev_pw'}@` +
    `${process.env.PGHOST ?? 'localhost'}:${process.env.PGPORT ?? '5432'}/${testDatabase}`;

/** The owner role, for the few fixtures the app role is not allowed to create. */
export const testOwnerDatabaseUrl =
  process.env.TEST_MIGRATION_DATABASE_URL ??
  `postgres://${process.env.DB_OWNER_USER ?? 'etarkari_owner'}:` +
    `${process.env.DB_OWNER_PASSWORD ?? 'etarkari_owner_dev_pw'}@` +
    `${process.env.PGHOST ?? 'localhost'}:${process.env.PGPORT ?? '5432'}/${testDatabase}`;

export const testOwnerUser = process.env.DB_OWNER_USER ?? 'etarkari_owner';

/** True when a test database is reachable with the app role. */
export async function databaseAvailable(): Promise<boolean> {
  const pool = new pg.Pool({ connectionString: testDatabaseUrl, max: 1 });
  try {
    await pool.query('SELECT 1');
    return true;
  } catch {
    return false;
  } finally {
    await pool.end();
  }
}

export interface TestDb {
  /** Runs a query as the app role. */
  query: <T extends pg.QueryResultRow = pg.QueryResultRow>(
    text: string,
    params?: unknown[],
  ) => Promise<T[]>;
  /** Starts a transaction and gives the callback a client, with `app.user_id` set. */
  tx: <T>(actorUserId: string | null, fn: (client: pg.PoolClient) => Promise<T>) => Promise<T>;
  close: () => Promise<void>;
}

/** Opens one pooled connection for a test file, and a `close` to release it. */
export function openTestDb(): TestDb {
  const pool = new pg.Pool({ connectionString: testDatabaseUrl, max: 2 });

  return {
    async query<T extends pg.QueryResultRow = pg.QueryResultRow>(
      text: string,
      params: unknown[] = [],
    ) {
      const result = await pool.query<T>(text, params);
      return result.rows;
    },
    async tx<T>(actorUserId: string | null, fn: (client: pg.PoolClient) => Promise<T>) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query("SELECT set_config('app.user_id', $1, true)", [actorUserId ?? '']);
        const result = await fn(client);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

/** A phone number that cannot collide with the seed or with another test run. */
export function uniquePhone(): string {
  // Nepal mobile: +977 9[6-8] XXXXXXXX. Random 8 digits after a fixed prefix, so
  // repeated runs against the same test database never collide.
  const n = String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
  return `+97798${n}`;
}

/** Inserts a bare user and returns its id. Runs as the app role. */
export async function insertUser(
  db: TestDb,
  overrides: { phone?: string; role?: string; status?: string; email?: string } = {},
): Promise<string> {
  const rows = await db.query<{ id: string }>(
    `INSERT INTO users (phone, full_name, role, status, email)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id`,
    [
      overrides.phone ?? uniquePhone(),
      'Test User',
      overrides.role ?? 'customer',
      overrides.status ?? 'active',
      overrides.email ?? null,
    ],
  );
  return rows[0].id;
}

/**
 * Releases the rows a test created without deleting them.
 *
 * A hard `DELETE` fails as soon as the user appears in `audit_logs`, because
 * `audit_logs.actor_user_id` references `users` and the audit table is
 * append-only by trigger. That is the schema working as intended: the audit
 * trail must outlive the account. Production therefore soft-deletes, and so do
 * the tests.
 *
 * Setting `deleted_at` also frees the phone and email, since `uq_users_phone`
 * and `uq_users_email` are partial on `deleted_at IS NULL`. That is what keeps
 * a re-run against the same database clean.
 */
export async function releaseUsers(db: TestDb, ids: string[]): Promise<void> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return;
  // `phone` is left alone: chk_phone_format allows digits only, so it cannot be
  // decorated. It does not need to be, because the unique indexes are partial
  // on `deleted_at IS NULL`.
  await db.query(
    `UPDATE users
        SET deleted_at = now(), status = 'deleted'
      WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL`,
    [unique],
  );
}
