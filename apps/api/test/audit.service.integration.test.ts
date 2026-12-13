import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuditService } from '../src/common/audit/audit.service.js';
import { DbService } from '../src/db/db.service.js';
import type { AppConfig } from '../src/config/config.module.js';
import {
  databaseAvailable,
  insertUser,
  openTestDb,
  releaseUsers,
  testDatabaseUrl,
  uniquePhone,
  type TestDb,
} from './db-test-helper.js';

/**
 * The audit seam, against a real database.
 *
 * Two claims are made in `AuditService`'s docblock and neither can be tested
 * against a mock:
 *
 *   1. A failed audit INSERT does **not** abort the caller's transaction. In
 *      PostgreSQL the first failed statement aborts the whole transaction, so
 *      without the savepoint every statement after the audit write would fail
 *      with "current transaction is aborted" — turning a minor audit problem
 *      into a dead login. A mock would happily keep working and prove nothing.
 *   2. `ip_address` really is stored as `INET`, so an IPv6 address round-trips.
 *
 * The failure is induced with an `ip` the `inet` column rejects, which needs
 * no privilege changes and no test-only schema. (Before T2.18 this used an
 * over-long action; the typed catalog now makes that value unrepresentable,
 * which is the point of the catalog.)
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

function configFor(): AppConfig {
  return {
    DATABASE_URL: testDatabaseUrl,
    DB_POOL_MAX: 3,
    DB_SSL: false,
    DB_STATEMENT_TIMEOUT_MS: 10_000,
    DB_IDLE_TX_TIMEOUT_MS: 15_000,
    NODE_ENV: 'test',
    TZ: 'Asia/Kathmandu',
  } as unknown as AppConfig;
}

describeDb('AuditService (integration)', () => {
  let db: DbService;
  let helper: TestDb;
  let audit: AuditService;
  const createdUsers: string[] = [];

  beforeAll(() => {
    helper = openTestDb();
    db = new DbService(configFor() as unknown as ConstructorParameters<typeof DbService>[0]);
    audit = new AuditService();
  });

  afterAll(async () => {
    await releaseUsers(helper, createdUsers);
    await db.onApplicationShutdown();
    await helper.close();
  });

  async function freshUser(): Promise<string> {
    const phone = uniquePhone();
    const id = await insertUser(helper, { phone });
    createdUsers.push(id);
    return id;
  }

  it('writes a row with the actor, the action and the IP', async () => {
    const userId = await freshUser();

    const wrote = await db.withTx(userId, async (client) =>
      audit.record(client, {
        actorUserId: userId,
        action: 'auth.login',
        entityType: 'user',
        entityId: userId,
        oldData: { status: 'pending_verification' },
        data: { client: 'mobile' },
        ip: '203.0.113.9',
      }),
    );

    expect(wrote).toBe(true);

    const rows = await helper.query<{
      action: string;
      actor_user_id: string;
      old_data: Record<string, unknown>;
      new_data: Record<string, unknown>;
      ip: string;
    }>(
      `SELECT action, actor_user_id, old_data, new_data, host(ip_address) AS ip
         FROM audit_logs
        WHERE entity_id = $1 AND action = 'auth.login'`,
      [userId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.actor_user_id).toBe(userId);
    expect(rows[0]?.old_data).toEqual({ status: 'pending_verification' });
    expect(rows[0]?.new_data).toEqual({ client: 'mobile' });
    expect(rows[0]?.ip).toBe('203.0.113.9');
  });

  it('stores an IPv6 address without mangling it', async () => {
    // `ip_address` is INET, not VARCHAR. A `::text` cast would work either way,
    // but an address the column rejects would only surface in production.
    const userId = await freshUser();

    await db.withTx(userId, async (client) =>
      audit.record(client, {
        actorUserId: userId,
        action: 'auth.logout_all',
        entityType: 'session',
        entityId: userId,
        ip: '2001:db8::abcd',
      }),
    );

    const rows = await helper.query<{ ip: string }>(
      `SELECT host(ip_address) AS ip FROM audit_logs
        WHERE action = 'auth.logout_all' AND actor_user_id = $1`,
      [userId],
    );
    expect(rows[0]?.ip).toBe('2001:db8::abcd');
  });

  it('keeps the caller transaction usable after the audit write fails', async () => {
    // The claim the savepoint exists for. Without it, the second statement here
    // fails with 25P02 ("current transaction is aborted") and the caller's work
    // is lost — which is exactly what a real login would suffer if an audit write
    // were ever rejected.
    const userId = await freshUser();

    const outcome = await db.withTx(userId, async (client) => {
      const wrote = await audit.record(client, {
        actorUserId: userId,
        action: 'auth.login',
        entityType: 'user',
        entityId: userId,
        ip: 'not-an-ip', // the inet column rejects it: the INSERT must fail
      });

      // If the savepoint works, this runs normally.
      const after = await client.query<{ ok: number }>('SELECT 1 AS ok');
      return { wrote, after: after.rows[0]?.ok };
    });

    expect(outcome.wrote).toBe(false);
    expect(outcome.after).toBe(1);
  });

  it('commits the surrounding work even though the audit row failed', async () => {
    // The caller's transaction must survive to COMMIT, not just to its next
    // statement: a login that revoked a session must keep that revocation.
    const userId = await freshUser();

    await db.withTx(userId, async (client) => {
      await client.query(`UPDATE users SET last_login_at = now() WHERE id = $1`, [userId]);
      await audit.record(client, {
        actorUserId: userId,
        action: 'auth.login',
        entityType: 'user',
        entityId: userId,
        ip: '999.999.999.999',
      });
    });

    const rows = await helper.query<{ last_login_at: Date | null }>(
      'SELECT last_login_at FROM users WHERE id = $1',
      [userId],
    );
    expect(rows[0]?.last_login_at).not.toBeNull();
  });

  it('refuses an actor id that does not exist, and survives it', async () => {
    // The foreign key on `actor_user_id` is a real constraint. An audit write
    // with a stale actor must fail without taking the transaction with it.
    const userId = await freshUser();

    const wrote = await db.withTx(null, async (client) =>
      audit.record(client, {
        actorUserId: '00000000-0000-4000-8000-000000000000',
        action: 'auth.login',
        entityType: 'user',
        entityId: userId,
      }),
    );

    expect(wrote).toBe(false);
  });

  it('accepts a null actor for an event with no accountable user', async () => {
    const userId = await freshUser();

    const wrote = await db.withTx(null, async (client) =>
      audit.record(client, {
        actorUserId: null,
        action: 'auth.refresh_reuse',
        entityType: 'session',
        entityId: userId,
        data: { familyId: 'family-x', revokedTokens: 2 },
      }),
    );

    expect(wrote).toBe(true);

    const rows = await helper.query<{ actor_user_id: string | null }>(
      `SELECT actor_user_id FROM audit_logs
        WHERE action = 'auth.refresh_reuse' AND entity_id = $1`,
      [userId],
    );
    expect(rows[0]?.actor_user_id).toBeNull();
  });
});
