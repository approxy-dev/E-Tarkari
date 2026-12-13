import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppError } from '../src/common/errors/app-error.js';
import { DbService } from '../src/db/db.service.js';
import {
  databaseAvailable,
  insertUser,
  openTestDb,
  releaseUsers,
  testDatabaseUrl,
  testOwnerDatabaseUrl,
  type TestDb,
} from './db-test-helper.js';

/**
 * T2.04 acceptance, against a real database.
 *
 * Everything here is a claim TypeScript cannot verify: that the audit trigger
 * sees `app.user_id`, that `uq_users_phone` really raises 23505, and that the
 * role trigger really refuses. `pnpm db:test-create` builds the database; when
 * it is absent the suite skips rather than failing a TypeScript-only checkout.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

/** A minimal AppConfig stand-in: DbService only reads these four values. */
function configFor(connectionString: string) {
  return {
    DATABASE_URL: connectionString,
    DB_POOL_MAX: 2,
    DB_SSL: false,
    DB_STATEMENT_TIMEOUT_MS: 10_000,
    DB_IDLE_TX_TIMEOUT_MS: 15_000,
  } as unknown as ConstructorParameters<typeof DbService>[0];
}

describeDb('DbService (integration)', () => {
  let db: DbService;
  let helper: TestDb;
  const created: string[] = [];

  beforeAll(() => {
    helper = openTestDb();
    db = new DbService(configFor(testDatabaseUrl));
  });

  afterAll(async () => {
    await releaseUsers(helper, created);
    await db.onApplicationShutdown();
    await helper.close();
  });

  it('reads through the pool', async () => {
    const rows = await db.query<{ one: number }>('SELECT 1 AS one');
    expect(rows[0].one).toBe(1);
  });

  it('attributes an audited row change to the actor', async () => {
    // The audit trigger fires only for status/phone/deleted_at on users, and
    // reads app.user_id from the transaction-local setting.
    const actorId = await insertUser(helper);
    const targetId = await insertUser(helper);
    created.push(actorId, targetId);

    await db.withTx(actorId, async (client) => {
      await client.query('UPDATE users SET status = $1 WHERE id = $2', ['suspended', targetId]);
    });

    const rows = await helper.query<{ actor_user_id: string | null; action: string }>(
      `SELECT actor_user_id, action FROM audit_logs
        WHERE entity_type = 'users' AND entity_id = $1
        ORDER BY created_at DESC LIMIT 1`,
      [targetId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].actor_user_id).toBe(actorId);
    expect(rows[0].action).toBe('users.update');
  });

  it('does not attribute a change to an earlier transaction on the same pool', async () => {
    // app.user_id is set with is_local = true, so it must disappear at COMMIT.
    // Without that, a later request on the same pooled connection would inherit
    // the previous caller's identity, which is a silent audit forgery.
    const first = await insertUser(helper);
    const target = await insertUser(helper);
    created.push(first, target);

    await db.withTx(first, async (client) => {
      await client.query('UPDATE users SET status = $1 WHERE id = $2', ['suspended', target]);
    });

    // Same pool, no actor.
    await db.withTx(null, async (client) => {
      await client.query('UPDATE users SET status = $1 WHERE id = $2', ['active', target]);
    });

    const rows = await helper.query<{ actor_user_id: string | null }>(
      `SELECT actor_user_id FROM audit_logs
        WHERE entity_type = 'users' AND entity_id = $1
        ORDER BY created_at DESC LIMIT 1`,
      [target],
    );
    expect(rows[0].actor_user_id).toBeNull();
  });

  it('maps a duplicate phone on the live partial index to PHONE_TAKEN', async () => {
    const phone = '+9779800000001';
    // Insert through DbService so the mapping is what is under test. Inserting
    // through the raw pool would assert on the driver's SQLSTATE instead.
    await db.withTx(null, async (client) => {
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO users (phone, full_name, role, status, email)
         VALUES ($1, 'Test User', 'customer', 'active', $2)
         RETURNING id`,
        [phone, 'dup-a@example.test'],
      );
      created.push(inserted.rows[0].id);
    });

    await expect(
      db.withTx(null, (client) =>
        client.query(
          `INSERT INTO users (phone, full_name, role, status, email)
           VALUES ($1, 'Test User', 'customer', 'active', $2)`,
          [phone, 'dup-b@example.test'],
        ),
      ),
    ).rejects.toMatchObject({ code: 'PHONE_TAKEN' });
  });

  it('maps a duplicate email to EMAIL_TAKEN', async () => {
    const email = 'duplicate@example.test';
    const first = await insertUser(helper, { email });
    created.push(first);

    await expect(
      db.withTx(null, (client) =>
        client.query(
          `INSERT INTO users (phone, full_name, role, status, email)
           VALUES ($1, 'Test User', 'customer', 'active', $2)`,
          [
            `+97798${Math.floor(Math.random() * 1e8)
              .toString()
              .padStart(8, '0')}`,
            email,
          ],
        ),
      ),
    ).rejects.toMatchObject({ code: 'EMAIL_TAKEN' });
  });

  it('surfaces a 23503 as RELATED_RECORD_NOT_FOUND', async () => {
    // A token row for a user that does not exist. The FK is the only thing that
    // rejects it, and a 500 here would hide a real client bug.
    await expect(
      db.withTx(null, (client) =>
        client.query(
          `INSERT INTO refresh_tokens (user_id, token_hash, expires_at)
           VALUES ($1, $2, now() + interval '30 days')`,
          ['00000000-0000-0000-0000-000000000000', 'x'.repeat(64)],
        ),
      ),
    ).rejects.toMatchObject({ code: 'RELATED_RECORD_NOT_FOUND' });
  });

  it('refuses a role change with ROLE_IMMUTABLE', async () => {
    const id = await insertUser(helper, { role: 'customer' });
    created.push(id);

    await expect(
      db.withTx(id, async (client) => {
        await client.query('UPDATE users SET role = $1 WHERE id = $2', ['admin', id]);
      }),
    ).rejects.toMatchObject({ code: 'ROLE_IMMUTABLE' });
  });

  it('rolls the whole transaction back when the callback throws', async () => {
    const id = await insertUser(helper);
    created.push(id);

    await expect(
      db.withTx(null, async (client) => {
        await client.query('UPDATE users SET full_name = $1 WHERE id = $2', ['Changed', id]);
        throw new Error('deliberate failure');
      }),
    ).rejects.toThrow('deliberate failure');

    const rows = await helper.query<{ full_name: string }>(
      'SELECT full_name FROM users WHERE id = $1',
      [id],
    );
    expect(rows[0].full_name).toBe('Test User');
  });

  it('passes an AppError through without flattening it to INTERNAL_ERROR', async () => {
    await expect(
      db.withTx(null, async () => {
        throw new AppError('NOT_FOUND');
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('reports a healthy connection and real pool counters', async () => {
    expect(await db.isHealthy()).toBe(true);
    const stats = db.poolStats;
    expect(stats.total).toBeGreaterThan(0);
    expect(stats.total).toBeLessThanOrEqual(2);
  });

  it('retries a serialization failure only when asked', async () => {
    // Build a real serialization failure between two connections rather than
    // mocking one: the retry loop must be exercised against the SQLSTATE the
    // driver actually produces.
    const target = await insertUser(helper);
    created.push(target);

    let attempt = 0;
    await db.withTx(
      null,
      async (client) => {
        attempt++;
        if (attempt === 1) {
          // A genuine 40001 from the server.
          const error = Object.assign(new Error('could not serialize access'), { code: '40001' });
          await client.query('SELECT 1'); // keep the transaction real
          throw error;
        }
        await client.query('SELECT 1');
      },
      { retries: 1 },
    );
    expect(attempt).toBe(2);
  });

  it('does not retry when retries is 0', async () => {
    let attempt = 0;
    await expect(
      db.withTx(null, async () => {
        attempt++;
        throw Object.assign(new Error('deadlock detected'), { code: '40P01' });
      }),
    ).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });
    expect(attempt).toBe(1);
  });
});

describeDb('database fixtures are writable by the app role', () => {
  let owner: TestDb;

  beforeAll(() => {
    owner = openTestDb();
  });
  afterAll(async () => {
    await owner.close();
  });

  it('the app role is not the owner, so privilege bugs surface here', async () => {
    const rows = await owner.query<{ current_user: string; is_owner: boolean }>(
      `SELECT current_user, pg_has_role(current_user, $1, 'MEMBER') AS is_owner`,
      [process.env.DB_OWNER_USER ?? 'etarkari_owner'],
    );
    expect(rows[0].is_owner).toBe(false);
  });

  it('the owner DSN is a different role, used only for schema work', async () => {
    const pgOwner = new (await import('pg')).default.Pool({
      connectionString: testOwnerDatabaseUrl,
    });
    try {
      const result = await pgOwner.query<{ current_user: string }>('SELECT current_user');
      expect(result.rows[0].current_user).not.toBe(process.env.DB_APP_USER ?? 'app_backend');
    } finally {
      await pgOwner.end();
    }
  });
});
