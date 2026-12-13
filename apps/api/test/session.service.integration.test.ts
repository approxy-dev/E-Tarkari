import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService } from '../src/db/db.service.js';
import { MemoryCacheStore } from '../src/cache/memory.store.js';
import { AuditService } from '../src/common/audit/audit.service.js';
import { SessionRepository } from '../src/auth/session.repository.js';
import { SessionService } from '../src/auth/session.service.js';
import { TokenService } from '../src/auth/token.service.js';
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
 * The spec's T2.11 acceptance list, against a real database.
 *
 * Each `it` maps to one bullet:
 *
 *   - rotate works; the old token then fails `REFRESH_REUSED` and the **new**
 *     token also stops working, because the family was revoked;
 *   - `revokeAllForUser` makes existing access tokens deny-listed;
 *   - tampered / wrong-algorithm / expired JWTs are rejected (unit-tested in
 *     `token.service.test.ts`, re-proved here through a real issued token);
 *   - two concurrent rotations of one token: exactly one wins, the other is a
 *     reuse.
 *
 * The last one is the whole reason this file exists. `FOR UPDATE` cannot be
 * tested against a fake, and a read-then-write would pass every unit test in the
 * suite while handing two clients two live sessions.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const ACCESS_TTL = 900;

function configFor(overrides: Partial<Record<string, unknown>> = {}): AppConfig {
  return {
    DATABASE_URL: testDatabaseUrl,
    DB_POOL_MAX: 8,
    DB_SSL: false,
    DB_STATEMENT_TIMEOUT_MS: 10_000,
    DB_IDLE_TX_TIMEOUT_MS: 15_000,
    JWT_ACCESS_SECRET: 'a'.repeat(64),
    JWT_REFRESH_SECRET: 'b'.repeat(64),
    JWT_ACCESS_TTL_SECONDS: ACCESS_TTL,
    JWT_REFRESH_TTL_DAYS: 30,
    JWT_ISSUER: 'etarkari-api',
    JWT_AUDIENCE: 'etarkari-clients',
    NODE_ENV: 'test',
    TZ: 'Asia/Kathmandu',
    requireSecret(name: string) {
      const value = (this as unknown as Record<string, unknown>)[name];
      if (!value) throw new Error(`${name} is not set`);
      return value as string;
    },
    ...overrides,
  } as unknown as AppConfig;
}

const MOBILE = { client: 'mobile' as const, deviceInfo: 'Pixel test', ip: '203.0.113.7' };

describeDb('SessionService (integration)', () => {
  let db: DbService;
  let helper: TestDb;
  let cache: MemoryCacheStore;
  let sessions: SessionService;
  let tokens: TokenService;
  let repo: SessionRepository;
  const createdUsers: string[] = [];
  const createdPhones: string[] = [];

  async function freshUser(
    overrides: { role?: string; status?: string } = {},
  ): Promise<{ id: string; role: 'customer' | 'rider' }> {
    const phone = uniquePhone();
    createdPhones.push(phone);
    const id = await insertUser(helper, { phone, ...overrides });
    createdUsers.push(id);
    return { id, role: (overrides.role ?? 'customer') as 'customer' | 'rider' };
  }

  beforeAll(() => {
    helper = openTestDb();
    db = new DbService(configFor() as unknown as ConstructorParameters<typeof DbService>[0]);
    cache = new MemoryCacheStore();
    repo = new SessionRepository();
    tokens = new TokenService(configFor());
    sessions = new SessionService(db, repo, tokens, new AuditService(), cache, configFor());
  });

  afterAll(async () => {
    // `refresh_tokens` cascades from `users`, so soft-deleting the users is
    // enough — but the rows are removed explicitly first so a rerun against the
    // same database starts from a known state.
    for (const id of createdUsers) {
      await helper
        .query('DELETE FROM refresh_tokens WHERE user_id = $1', [id])
        .catch(() => undefined);
    }
    await releaseUsers(helper, createdUsers);
    await db.onApplicationShutdown();
    await helper.close();
  });

  it('issues a pair whose access token verifies and whose refresh token is stored hashed', async () => {
    const user = await freshUser();
    const pair = await sessions.issue(user.id, MOBILE);

    expect(pair.expiresIn).toBe(ACCESS_TTL);
    const verified = await tokens.verify(pair.accessToken);
    expect(verified.userId).toBe(user.id);
    expect(verified.role).toBe('customer');

    // The stored value is the hash, never the token. A dump of this table must
    // not be replayable.
    const rows = await helper.query<{ token_hash: string; client: string }>(
      'SELECT token_hash, client FROM refresh_tokens WHERE user_id = $1',
      [user.id],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.token_hash).not.toBe(pair.refreshToken);
    expect(rows[0]?.token_hash).toBe(repo.hash(pair.refreshToken));
    expect(rows[0]?.client).toBe('mobile');
  });

  it('rotates a token and keeps the family, so `sid` is stable across the chain', async () => {
    const user = await freshUser();
    const first = await sessions.issue(user.id, MOBILE);
    const second = await sessions.rotate(first.refreshToken, MOBILE);

    expect(second.refreshToken).not.toBe(first.refreshToken);
    expect(second.accessToken).not.toBe(first.accessToken);

    const before = await tokens.verify(first.accessToken);
    const after = await tokens.verify(second.accessToken);
    expect(after.sessionId).toBe(before.sessionId);
  });

  it('marks the old row rotated, with replaced_by pointing at the successor', async () => {
    const user = await freshUser();
    const first = await sessions.issue(user.id, MOBILE);
    await sessions.rotate(first.refreshToken, MOBILE);

    const rows = await helper.query<{
      id: string;
      revoked_at: Date | null;
      replaced_by: string | null;
      last_used_at: Date | null;
    }>('SELECT id, revoked_at, replaced_by, last_used_at FROM refresh_tokens WHERE user_id = $1', [
      user.id,
    ]);

    expect(rows).toHaveLength(2);
    const old = rows.find((r) => r.replaced_by !== null);
    const next = rows.find((r) => r.id === old?.replaced_by);
    expect(old?.revoked_at).not.toBeNull();
    expect(old?.last_used_at).not.toBeNull();
    expect(next).toBeDefined();
    expect(next?.revoked_at).toBeNull();
  });

  it('rejects an unknown refresh token as REFRESH_INVALID', async () => {
    await expect(sessions.rotate('not-a-real-token', MOBILE)).rejects.toMatchObject({
      code: 'REFRESH_INVALID',
      statusCode: 401,
    });
  });

  it('rejects an expired refresh token as REFRESH_INVALID, without revoking the family', async () => {
    const user = await freshUser();
    const pair = await sessions.issue(user.id, MOBILE);

    // Backdate the expiry rather than waiting. The row is still unrevoked, so
    // this exercises step 4 and not step 3.
    await helper.query(
      `UPDATE refresh_tokens SET expires_at = now() - interval '1 second' WHERE user_id = $1`,
      [user.id],
    );

    await expect(sessions.rotate(pair.refreshToken, MOBILE)).rejects.toMatchObject({
      code: 'REFRESH_INVALID',
    });

    const rows = await helper.query<{ revoked_at: Date | null }>(
      'SELECT revoked_at FROM refresh_tokens WHERE user_id = $1',
      [user.id],
    );
    expect(rows.every((r) => r.revoked_at === null)).toBe(true);
  });

  it('treats presentation of a rotated token as reuse, and kills the whole family', async () => {
    const user = await freshUser();
    const first = await sessions.issue(user.id, MOBILE);
    const second = await sessions.rotate(first.refreshToken, MOBILE);

    // The stolen-token scenario: the old value is presented again.
    await expect(sessions.rotate(first.refreshToken, MOBILE)).rejects.toMatchObject({
      code: 'REFRESH_REUSED',
      statusCode: 401,
    });

    // The **successor** must now be dead too. This is the assertion that
    // separates a real reuse response from one that merely rejects the replay.
    await expect(sessions.rotate(second.refreshToken, MOBILE)).rejects.toMatchObject({
      code: 'REFRESH_REUSED',
    });

    const live = await helper.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM refresh_tokens WHERE user_id = $1 AND revoked_at IS NULL',
      [user.id],
    );
    expect(Number(live[0]?.count)).toBe(0);
  });

  it('revokes the family and denies the sid in the cache on reuse', async () => {
    const user = await freshUser();
    const first = await sessions.issue(user.id, MOBILE);
    const second = await sessions.rotate(first.refreshToken, MOBILE);
    const claims = await tokens.verify(second.accessToken);

    await sessions.rotate(first.refreshToken, MOBILE).catch(() => undefined);

    // `isDenied` is what the access-token guard consults, so this is the check
    // that decides whether a stolen access token keeps working.
    expect(await sessions.isDenied(user.id, claims.sessionId)).toBe(true);
  });

  it('writes an auth.refresh_reuse audit row that carries no token material', async () => {
    const user = await freshUser();
    const first = await sessions.issue(user.id, MOBILE);
    await sessions.rotate(first.refreshToken, MOBILE);
    await sessions.rotate(first.refreshToken, MOBILE).catch(() => undefined);

    const rows = await helper.query<{
      action: string;
      entity_type: string;
      actor_user_id: string | null;
      new_data: Record<string, unknown>;
      ip_address: string | null;
    }>(
      `SELECT action, entity_type, actor_user_id, new_data, host(ip_address) AS ip_address
         FROM audit_logs
        WHERE entity_type = 'session' AND action = 'auth.refresh_reuse'
          AND actor_user_id = $1`,
      [user.id],
    );

    expect(rows).toHaveLength(1);
    expect(rows[0]?.ip_address).toBe('203.0.113.7');

    // Nothing credential-shaped may appear. The checks are on the serialised row
    // so a future `data` field cannot smuggle one in.
    const serialised = JSON.stringify(rows[0]);
    expect(serialised).not.toContain(first.refreshToken);
    expect(serialised).not.toContain(repo.hash(first.refreshToken));
    expect(serialised).not.toMatch(/token"?:\s*"/);
  });

  it('keeps the revocation even though rotate throws, because it commits first', async () => {
    // The structural risk this guards: throwing inside `withTx` rolls back, so a
    // reuse detection that raised from inside the transaction would undo its own
    // revocation and leave the attacker's session alive.
    const user = await freshUser();
    const first = await sessions.issue(user.id, MOBILE);
    const second = await sessions.rotate(first.refreshToken, MOBILE);

    await expect(sessions.rotate(first.refreshToken, MOBILE)).rejects.toMatchObject({
      code: 'REFRESH_REUSED',
    });

    const rows = await helper.query<{ revoked_at: Date | null }>(
      'SELECT revoked_at FROM refresh_tokens WHERE user_id = $1',
      [user.id],
    );
    // Both rows revoked: the successor and the replayed token. A rollback would
    // have left the successor live.
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.revoked_at !== null)).toBe(true);

    // And the successor really does not work.
    await expect(sessions.rotate(second.refreshToken, MOBILE)).rejects.toMatchObject({
      code: 'REFRESH_REUSED',
    });
  });

  it('refuses to rotate for a suspended account and revokes the family', async () => {
    const user = await freshUser();
    const first = await sessions.issue(user.id, MOBILE);

    await helper.query(`UPDATE users SET status = 'suspended' WHERE id = $1`, [user.id]);

    await expect(sessions.rotate(first.refreshToken, MOBILE)).rejects.toMatchObject({
      code: 'ACCOUNT_UNAVAILABLE',
      statusCode: 401,
    });

    const live = await helper.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM refresh_tokens WHERE user_id = $1 AND revoked_at IS NULL',
      [user.id],
    );
    expect(Number(live[0]?.count)).toBe(0);
  });

  it('refuses to rotate for a deleted account', async () => {
    const user = await freshUser();
    const first = await sessions.issue(user.id, MOBILE);

    await helper.query('UPDATE users SET deleted_at = now() WHERE id = $1', [user.id]);

    await expect(sessions.rotate(first.refreshToken, MOBILE)).rejects.toMatchObject({
      code: 'ACCOUNT_UNAVAILABLE',
    });
  });

  it('takes the role from the database, not from the caller', async () => {
    // `issue` deliberately has no role parameter. A caller that could pass one
    // would be one typo away from minting an admin token, and the type of a
    // `role` argument enforces nothing at runtime. The role is read from the row,
    // so the only way to get an admin token is to be an admin.
    const admin = await freshUser({ role: 'admin' });
    const pair = await sessions.issue(admin.id, MOBILE);
    const claims = await tokens.verify(pair.accessToken);
    expect(claims.role).toBe('admin');
    expect(claims.userId).toBe(admin.id);
  });

  it('refuses to issue a session for a suspended account', async () => {
    const user = await freshUser({ status: 'suspended' });
    await expect(sessions.issue(user.id, MOBILE)).rejects.toMatchObject({
      code: 'ACCOUNT_UNAVAILABLE',
    });
  });

  it('refuses to issue a session for a deleted account', async () => {
    const user = await freshUser();
    await helper.query('UPDATE users SET deleted_at = now() WHERE id = $1', [user.id]);
    await expect(sessions.issue(user.id, MOBILE)).rejects.toMatchObject({
      code: 'ACCOUNT_UNAVAILABLE',
    });
  });

  it('uses the role on the row, which the database makes immutable', async () => {
    // The role cannot change, so a rotation can never silently upgrade a token:
    // the trigger `trg_users_role_immutable` refuses the UPDATE outright. This
    // asserts the schema guarantee the rotation relies on.
    const user = await freshUser({ role: 'customer' });
    await expect(
      helper.query(`UPDATE users SET role = 'admin' WHERE id = $1`, [user.id]),
    ).rejects.toThrow(/role cannot be changed/);
  });

  it('lets exactly one of two concurrent rotations win, and reports reuse to the loser', async () => {
    const user = await freshUser();
    const first = await sessions.issue(user.id, MOBILE);

    const results = await Promise.allSettled([
      sessions.rotate(first.refreshToken, MOBILE),
      sessions.rotate(first.refreshToken, MOBILE),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    // The loser is a reuse, not an invalid token: it presented a token that a
    // concurrent request had just rotated, which is the same evidence of theft.
    const reason = (rejected[0] as PromiseRejectedResult).reason as { code: string };
    expect(reason.code).toBe('REFRESH_REUSED');

    // And the family is revoked, so the winner's pair is dead too. The spec calls
    // this acceptable and documents "serialize refresh calls" as the client rule.
    const live = await helper.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM refresh_tokens WHERE user_id = $1 AND revoked_at IS NULL',
      [user.id],
    );
    expect(Number(live[0]?.count)).toBe(0);
  });

  it('revokes every session of a user and denies each family, not the next login', async () => {
    const user = await freshUser();
    const phone = await sessions.issue(user.id, { client: 'mobile', ip: '198.51.100.1' });
    const tablet = await sessions.issue(user.id, {
      client: 'mobile',
      deviceInfo: 'tablet',
      ip: '198.51.100.2',
    });

    const revoked = await sessions.revokeAllForUser(user.id, { client: 'mobile' });
    expect(revoked).toBe(2);

    // Both families are dead...
    await expect(sessions.rotate(phone.refreshToken, MOBILE)).rejects.toMatchObject({
      code: 'REFRESH_REUSED',
    });
    await expect(sessions.rotate(tablet.refreshToken, MOBILE)).rejects.toMatchObject({
      code: 'REFRESH_REUSED',
    });

    // ...and access tokens minted before the call are refused by the guard.
    const claims = await tokens.verify(phone.accessToken);
    expect(await sessions.isDenied(user.id, claims.sessionId)).toBe(true);
    const tabletClaims = await tokens.verify(tablet.accessToken);
    expect(await sessions.isDenied(user.id, tabletClaims.sessionId)).toBe(true);

    // But a fresh login right after (password reset → sign in, T3.03
    // staff first login) must work immediately: no deny:user entry.
    const fresh = await sessions.issue(user.id, { client: 'mobile' });
    const freshClaims = await tokens.verify(fresh.accessToken);
    expect(await sessions.isDenied(user.id, freshClaims.sessionId)).toBe(false);
  });

  it('writes an auth.logout_all audit row', async () => {
    const user = await freshUser();
    await sessions.issue(user.id, MOBILE);
    await sessions.revokeAllForUser(user.id, MOBILE);

    const rows = await helper.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM audit_logs
        WHERE action = 'auth.logout_all' AND actor_user_id = $1`,
      [user.id],
    );
    expect(Number(rows[0]?.count)).toBe(1);
  });

  it('ends only the presented session on logout, not the others', async () => {
    const user = await freshUser();
    const phone = await sessions.issue(user.id, MOBILE);
    const tablet = await sessions.issue(user.id, MOBILE);

    await sessions.revokeFamily(phone.refreshToken, MOBILE);

    // The logged-out device is dead and denied...
    const phoneClaims = await tokens.verify(phone.accessToken);
    expect(await sessions.isDenied(user.id, phoneClaims.sessionId)).toBe(true);

    // ...while the other device keeps working. Logging out one device must not
    // log out the rest.
    const rotated = await sessions.rotate(tablet.refreshToken, MOBILE);
    expect(rotated.refreshToken).not.toBe(tablet.refreshToken);
    const tabletClaims = await tokens.verify(tablet.accessToken);
    expect(await sessions.isDenied(user.id, tabletClaims.sessionId)).toBe(false);
  });

  it('treats logout with an unknown token as success', async () => {
    // A client retrying a logout after a dropped response must not get a failure,
    // and an unknown token must not reveal whether it was ever issued.
    await expect(sessions.revokeFamily('never-issued', MOBILE)).resolves.toBeUndefined();
  });

  it('is not denied before anything is revoked', async () => {
    const user = await freshUser();
    const pair = await sessions.issue(user.id, MOBILE);
    const claims = await tokens.verify(pair.accessToken);
    expect(await sessions.isDenied(user.id, claims.sessionId)).toBe(false);
  });

  it('expires the deny entry with the access TTL rather than keeping it forever', async () => {
    const user = await freshUser();
    const pair = await sessions.issue(user.id, MOBILE);
    const claims = await tokens.verify(pair.accessToken);

    await sessions.revokeAllForUser(user.id, MOBILE);

    // One TTL is exactly long enough: any token minted before this entry expires
    // no later than it does, so keeping it longer would be a leak.
    const ttl = await cache.ttl(`deny:sid:${claims.sessionId}`);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(ACCESS_TTL);
    expect(await sessions.isDenied(user.id, claims.sessionId)).toBe(true);
  });

  it('records the client and device on each row', async () => {
    const user = await freshUser();
    await sessions.issue(user.id, {
      client: 'web',
      deviceInfo: 'Firefox on Linux',
      ip: '2001:db8::1',
    });

    const rows = await helper.query<{ client: string; device_info: string; ip: string }>(
      `SELECT client, device_info, host(ip_address) AS ip
         FROM refresh_tokens WHERE user_id = $1`,
      [user.id],
    );
    expect(rows[0]?.client).toBe('web');
    expect(rows[0]?.device_info).toBe('Firefox on Linux');
    expect(rows[0]?.ip).toBe('2001:db8::1');
  });

  it('rejects a token minted for another audience even when the signature is genuine', async () => {
    const user = await freshUser();
    const pair = await sessions.issue(user.id, MOBILE);

    const foreign = new TokenService(configFor({ JWT_AUDIENCE: 'another-app' }));
    await expect(foreign.verify(pair.accessToken)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('rejects an access token signed with a different secret', async () => {
    const user = await freshUser();
    const pair = await sessions.issue(user.id, MOBILE);

    const foreign = new TokenService(configFor({ JWT_ACCESS_SECRET: 'z'.repeat(64) }));
    await expect(foreign.verify(pair.accessToken)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });
});
