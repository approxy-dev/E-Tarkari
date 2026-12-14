import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConsoleAuthRepository } from '../src/auth/console-auth.repository.js';
import { DbService } from '../src/db/db.service.js';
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
 * Migration 0024 + the rotation statements, against real PostgreSQL:
 *
 *   - the pending pair exists, is set/cleared together (CHECK), and a
 *     short pending blob is refused (CHECK);
 *   - `setPendingRotationMfa` touches only the pending columns of an
 *     enabled factor — the enabled secret and step survive a started
 *     rotation, which is the whole point of the fix;
 *   - `confirmRotationMfa` swaps the pending secret in exactly once,
 *     guarded on the pending ciphertext;
 *   - first-time `upsertPendingMfa` clears any stale pending pair.
 *
 * Runs against `etarkari_test` and skips when it is absent.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const ENABLED_SECRET = Buffer.alloc(45, 7);
const PENDING_SECRET = Buffer.alloc(45, 9);

function configFor(connectionString: string) {
  return {
    DATABASE_URL: connectionString,
    DB_POOL_MAX: 4,
    DB_SSL: false,
    DB_STATEMENT_TIMEOUT_MS: 10_000,
    DB_IDLE_TX_TIMEOUT_MS: 15_000,
  } as unknown as ConstructorParameters<typeof DbService>[0];
}

describeDb('user_mfa pending rotation (integration, 0024)', () => {
  let db: DbService;
  let repo: ConsoleAuthRepository;
  let helper: TestDb;
  const createdUsers: string[] = [];

  beforeAll(() => {
    helper = openTestDb();
    db = new DbService(configFor(testDatabaseUrl));
    repo = new ConsoleAuthRepository(db);
  });

  afterAll(async () => {
    await releaseUsers(helper, createdUsers);
    await db.onApplicationShutdown();
    await helper.close();
  });

  async function enabledUser(): Promise<string> {
    const id = await insertUser(helper, { role: 'admin', phone: uniquePhone() });
    createdUsers.push(id);
    await helper.query(
      `INSERT INTO user_mfa (user_id, secret_enc, enabled_at, last_used_step)
       VALUES ($1, $2, now(), 100)`,
      [id, ENABLED_SECRET],
    );
    return id;
  }

  it('pending columns exist and the pair/short-blob CHECKs hold', async () => {
    const id = await enabledUser();
    // One half of the pair without the other is refused.
    await expect(
      helper.query(`UPDATE user_mfa SET pending_secret_enc = $2 WHERE user_id = $1`, [
        id,
        PENDING_SECRET,
      ]),
    ).rejects.toThrow();
    await expect(
      helper.query(`UPDATE user_mfa SET pending_created_at = now() WHERE user_id = $1`, [id]),
    ).rejects.toThrow();
    // A blob too short to be an AES-GCM payload is refused.
    await expect(
      helper.query(
        `UPDATE user_mfa
            SET pending_secret_enc = $2, pending_created_at = now()
          WHERE user_id = $1`,
        [id, Buffer.alloc(10, 1)],
      ),
    ).rejects.toThrow();
  });

  it('starting rotation leaves the enabled factor untouched; confirm swaps once', async () => {
    const id = await enabledUser();

    const stored = await db.withTx(id, (client) =>
      repo.setPendingRotationMfa(client, id, PENDING_SECRET),
    );
    expect(stored).toBe(true);

    const mid = await repo.findMfa(id);
    expect(mid?.secret_enc.equals(ENABLED_SECRET)).toBe(true);
    expect(mid?.enabled_at).not.toBeNull();
    expect(mid?.last_used_step).toBe('100');
    expect(mid?.pending_secret_enc?.equals(PENDING_SECRET)).toBe(true);
    expect(mid?.pending_created_at).not.toBeNull();

    // Wrong pending ciphertext cannot confirm.
    const wrong = await db.withTx(id, (client) =>
      repo.confirmRotationMfa(client, {
        userId: id,
        pendingSecretEnc: ENABLED_SECRET,
        step: 101,
      }),
    );
    expect(wrong).toBe(false);

    const confirmed = await db.withTx(id, (client) =>
      repo.confirmRotationMfa(client, { userId: id, pendingSecretEnc: PENDING_SECRET, step: 101 }),
    );
    expect(confirmed).toBe(true);

    const after = await repo.findMfa(id);
    expect(after?.secret_enc.equals(PENDING_SECRET)).toBe(true);
    expect(after?.last_used_step).toBe('101');
    expect(after?.pending_secret_enc).toBeNull();
    expect(after?.pending_created_at).toBeNull();

    // A second confirm of the same pending secret matches nothing.
    const again = await db.withTx(id, (client) =>
      repo.confirmRotationMfa(client, { userId: id, pendingSecretEnc: PENDING_SECRET, step: 102 }),
    );
    expect(again).toBe(false);
  });

  it('setPendingRotationMfa refuses a factor that is not enabled', async () => {
    const id = await insertUser(helper, { role: 'admin', phone: uniquePhone() });
    createdUsers.push(id);
    await helper.query(
      `INSERT INTO user_mfa (user_id, secret_enc, enabled_at, last_used_step)
       VALUES ($1, $2, NULL, 0)`,
      [id, ENABLED_SECRET],
    );
    const stored = await db.withTx(id, (client) =>
      repo.setPendingRotationMfa(client, id, PENDING_SECRET),
    );
    expect(stored).toBe(false);
    expect((await repo.findMfa(id))?.pending_secret_enc).toBeNull();
  });

  it('first-time upsert clears a stale pending pair', async () => {
    const id = await enabledUser();
    await db.withTx(id, (client) => repo.setPendingRotationMfa(client, id, PENDING_SECRET));
    await db.withTx(id, (client) => repo.upsertPendingMfa(client, id, ENABLED_SECRET));
    const row = await repo.findMfa(id);
    expect(row?.enabled_at).toBeNull();
    expect(row?.pending_secret_enc).toBeNull();
    expect(row?.pending_created_at).toBeNull();
  });
});
