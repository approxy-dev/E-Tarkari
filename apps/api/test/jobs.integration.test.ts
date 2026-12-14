import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config/config.module.js';
import { DbService } from '../src/db/db.service.js';
import { JobsService } from '../src/modules/jobs/jobs.service.js';
import {
  DRIFT_CHECK_JOB,
  MaintenanceJobs,
  OTP_CLEANUP_JOB,
  REFRESH_CLEANUP_JOB,
  RETENTION_PURGE_JOB,
} from '../src/modules/jobs/maintenance-jobs.js';
import {
  databaseAvailable,
  insertUser,
  openTestDb,
  releaseUsers,
  testDatabaseUrl,
  testOwnerDatabaseUrl,
  uniquePhone,
  type TestDb,
} from './db-test-helper.js';

/**
 * T2.17 acceptance, against real PostgreSQL: enqueue each maintenance job
 * manually and assert the SQL effect.
 *
 * The service is built with `RUN_JOBS=false` on purpose. No processors
 * start — that is asserted — and `enqueueJob` therefore runs the job
 * in-process through the same definition and log contract a scheduled run
 * uses. With Redis present the same call would put the job on the
 * `maintenance` queue instead; the BullMQ adapter's registration contract
 * is unit-tested against a fake queue, because no test may require Redis.
 *
 * Everything runs as `app_backend`, the runtime role. That is the privilege
 * proof: migration `0002` does not revoke `DELETE` on `otp_codes` or
 * `refresh_tokens`, so the cleanups need no owner role and no new grant.
 * The drift fixture is the one exception — only the owner can write
 * `inventory` directly — and it restores the row it touched.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

describeDb('maintenance jobs (integration)', () => {
  let db: DbService;
  let helper: TestDb;
  let service: JobsService;
  let driftAlerts: number[];
  const createdUsers: string[] = [];
  const createdPhones: string[] = [];

  beforeAll(async () => {
    helper = openTestDb();
    db = new DbService({
      DATABASE_URL: testDatabaseUrl,
      DB_POOL_MAX: 3,
      DB_SSL: false,
      DB_STATEMENT_TIMEOUT_MS: 10_000,
      DB_IDLE_TX_TIMEOUT_MS: 15_000,
    } as unknown as AppConfig);
    driftAlerts = [];
    const maintenance = new MaintenanceJobs(db, {
      onInventoryDrift: (n) => driftAlerts.push(n),
    });
    service = new JobsService({ RUN_JOBS: false } as unknown as AppConfig, maintenance);
    await service.onModuleInit();
  });

  afterAll(async () => {
    await service.onApplicationShutdown();
    for (const phone of createdPhones) {
      await helper.query('DELETE FROM otp_codes WHERE phone = $1', [phone]);
    }
    for (const id of createdUsers) {
      await helper.query('DELETE FROM refresh_tokens WHERE user_id = $1', [id]);
    }
    await releaseUsers(helper, createdUsers);
    await db.onApplicationShutdown();
    await helper.close();
  });

  it('RUN_JOBS=false starts no processors', () => {
    expect(service.isRunning).toBe(false);
    expect(service.mode).toBeNull();
  });

  it('otp-cleanup deletes codes older than a day and keeps recent ones', async () => {
    const phone = uniquePhone();
    createdPhones.push(phone);
    await helper.query(
      `INSERT INTO otp_codes (phone, purpose, code_hash, expires_at, created_at)
       VALUES ($1, 'login', 'old', now() - interval '2 days', now() - interval '2 days'),
              ($1, 'login', 'recent', now() + interval '5 minutes', now() - interval '1 hour')`,
      [phone],
    );

    const result = await service.enqueueJob(OTP_CLEANUP_JOB);
    expect(result).not.toBeNull();
    expect(result?.rowsAffected).toBeGreaterThanOrEqual(1);

    const remaining = await helper.query<{ code_hash: string }>(
      'SELECT code_hash FROM otp_codes WHERE phone = $1',
      [phone],
    );
    expect(remaining.map((r) => r.code_hash)).toEqual(['recent']);
  });

  it('refresh-cleanup deletes tokens expired over seven days ago and keeps the rest', async () => {
    const userId = await insertUser(helper);
    createdUsers.push(userId);
    const oldHash = `test-old-${randomUUID()}`;
    const graceHash = `test-grace-${randomUUID()}`;
    const liveHash = `test-live-${randomUUID()}`;
    await helper.query(
      `INSERT INTO refresh_tokens (user_id, token_hash, expires_at)
       VALUES ($1, $2, now() - interval '8 days'),
              ($1, $3, now() - interval '1 day'),
              ($1, $4, now() + interval '30 days')`,
      [userId, oldHash, graceHash, liveHash],
    );

    const result = await service.enqueueJob(REFRESH_CLEANUP_JOB);
    expect(result?.rowsAffected).toBeGreaterThanOrEqual(1);

    const remaining = await helper.query<{ token_hash: string }>(
      'SELECT token_hash FROM refresh_tokens WHERE user_id = $1 ORDER BY expires_at',
      [userId],
    );
    // The one-day-expired row stays: seven days of grace for reuse forensics.
    expect(remaining.map((r) => r.token_hash)).toEqual([graceHash, liveHash]);
  });

  it('retention-purge drops aged terminal notifications + stale devices, keeps pending/recent (T11.09)', async () => {
    const userId = await insertUser(helper);
    createdUsers.push(userId);
    await helper.query(
      `INSERT INTO notifications (user_id, type, title, channel, status, read_at, created_at) VALUES
         ($1, 'retention_it', 'old read',    'in_app', 'sent',    now() - interval '181 days', now() - interval '181 days'),
         ($1, 'retention_it', 'recent read', 'in_app', 'sent',    now() - interval '10 days',  now() - interval '10 days'),
         ($1, 'retention_it', 'old unread',  'in_app', 'sent',    NULL,                        now() - interval '366 days'),
         ($1, 'retention_it', 'mid unread',  'in_app', 'sent',    NULL,                        now() - interval '200 days'),
         ($1, 'retention_it', 'old pending', 'push',   'pending', NULL,                        now() - interval '400 days')`,
      [userId],
    );
    const staleToken = `retention-stale-${randomUUID()}`;
    const liveToken = `retention-live-${randomUUID()}`;
    await helper.query(
      `INSERT INTO device_tokens (user_id, push_token, platform, last_seen_at) VALUES
         ($1, $2, 'android', now() - interval '181 days'),
         ($1, $3, 'android', now() - interval '1 day')`,
      [userId, staleToken, liveToken],
    );

    // Runs as app_backend through the same definition the scheduler uses:
    // the privilege proof that no owner role or new grant is needed.
    const result = await service.enqueueJob(RETENTION_PURGE_JOB);
    expect(result?.rowsAffected).toBeGreaterThanOrEqual(3);
    expect(result?.detail).toMatch(/^notifications=\d+ deviceTokens=\d+$/);

    const remaining = await helper.query<{ title: string }>(
      `SELECT title FROM notifications WHERE user_id = $1 AND type = 'retention_it'
        ORDER BY created_at`,
      [userId],
    );
    expect(remaining.map((r) => r.title)).toEqual(['old pending', 'mid unread', 'recent read']);
    const devices = await helper.query<{ push_token: string }>(
      'SELECT push_token FROM device_tokens WHERE user_id = $1',
      [userId],
    );
    expect(devices.map((r) => r.push_token)).toEqual([liveToken]);

    // Idempotent: a second run takes nothing of this fixture.
    await service.enqueueJob(RETENTION_PURGE_JOB);
    const afterRerun = await helper.query<{ title: string }>(
      `SELECT title FROM notifications WHERE user_id = $1 AND type = 'retention_it'`,
      [userId],
    );
    expect(afterRerun).toHaveLength(3);
    await helper.query(`DELETE FROM notifications WHERE user_id = $1 AND type = 'retention_it'`, [
      userId,
    ]);
    await helper.query('DELETE FROM device_tokens WHERE user_id = $1', [userId]);
  });

  it('drift-check reports the view count and alerts only when non-zero', async () => {
    const baseline = await helper.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM v_inventory_drift',
    );
    const baselineCount = Number(baseline[0]?.count);
    driftAlerts = [];

    const result = await service.enqueueJob(DRIFT_CHECK_JOB);
    expect(result?.rowsAffected).toBe(baselineCount);
    expect(driftAlerts).toEqual(baselineCount > 0 ? [baselineCount] : []);
  });

  it('drift-check alerts when inventory disagrees with the ledger', async () => {
    const baseline = await helper.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM v_inventory_drift',
    );
    const baselineCount = Number(baseline[0]?.count);

    // Only the owner may write inventory directly (0002 revokes it from
    // app_backend — which is the point of the drift check). Bump one
    // product's on-hand by one with no ledger movement, then restore it.
    const owner = new pg.Pool({ connectionString: testOwnerDatabaseUrl, max: 1 });
    let productId: string | undefined;
    let createdStoreId: string | undefined;
    try {
      const picked = await owner.query<{ product_id: string }>(
        `SELECT i.product_id FROM inventory i
          WHERE NOT EXISTS (
            SELECT 1 FROM v_inventory_drift d WHERE d.product_id = i.product_id
          )
          LIMIT 1`,
      );
      productId = picked.rows[0]?.product_id;
      if (!productId) {
        // `pnpm db:test-create` leaves an empty, unseeded schema, so on a
        // fresh test database there may be no inventory row to pick (this
        // test used to pass only when another suite or a seed had created
        // one first). Build the smallest fixture instead: a store and a
        // product, whose inventory row is auto-created at zero — no drift
        // until the bump below. The store is deleted in `finally`, which
        // cascades to the product and its inventory row.
        const suffix = randomUUID().slice(0, 8);
        const ownerId = await insertUser(helper, { role: 'store_owner' });
        createdUsers.push(ownerId);
        const store = await owner.query<{ id: string }>(
          `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text, location)
           VALUES ($1, 'Drift Fixture Store', 'Drift Fixture Store', $2, '+9779800000003',
                   'Main Road', ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography)
           RETURNING id`,
          [ownerId, `drift-fixture-store-${suffix}`],
        );
        createdStoreId = store.rows[0]?.id;
        const product = await owner.query<{ id: string }>(
          `INSERT INTO products (store_id, name_en, name_ne, base_unit)
           VALUES ($1, 'Drift Fixture Tomato', 'Drift Fixture Tomato', 'kg') RETURNING id`,
          [createdStoreId],
        );
        productId = product.rows[0]?.id;
      }
      expect(productId).toBeDefined();
      await owner.query(
        'UPDATE inventory SET quantity_on_hand = quantity_on_hand + 1 WHERE product_id = $1',
        [productId],
      );

      driftAlerts = [];
      const result = await service.enqueueJob(DRIFT_CHECK_JOB);
      expect(result?.rowsAffected).toBe(baselineCount + 1);
      expect(driftAlerts).toEqual([baselineCount + 1]);
    } finally {
      if (productId) {
        await owner.query(
          'UPDATE inventory SET quantity_on_hand = quantity_on_hand - 1 WHERE product_id = $1',
          [productId],
        );
      }
      if (createdStoreId) {
        await owner.query('DELETE FROM stores WHERE id = $1', [createdStoreId]);
      }
      await owner.end();
    }

    // Restored: the count is back to baseline.
    const after = await helper.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM v_inventory_drift',
    );
    expect(Number(after[0]?.count)).toBe(baselineCount);
  });
});
