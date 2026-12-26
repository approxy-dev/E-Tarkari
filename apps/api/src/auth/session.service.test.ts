import { describe, expect, it, vi } from 'vitest';
import type { CacheStore } from '../cache/cache-store.js';
import { AuditService } from '../common/audit/audit.service.js';
import { SessionService } from './session.service.js';
import type { SessionRepository } from './session.repository.js';
import type { TokenService } from './token.service.js';
import type { AppConfig } from '../config/config.module.js';
import type { DbService, TxClient } from '../db/db.service.js';

/**
 * The failure paths that a real database run cannot reach.
 *
 * The integration suite proves the SQL and the rotation algorithm; this file is
 * about what happens when the cache is down. Those branches decide whether an
 * outage becomes a security hole or just a slow day, and they are exactly the
 * ones that never execute in a passing test suite unless forced.
 *
 * `withTx` is faked rather than run: the point here is the service's decisions
 * around the transaction, not the transaction itself.
 */

const CONFIG = {
  JWT_ACCESS_TTL_SECONDS: 900,
  JWT_REFRESH_TTL_DAYS: 30,
  requireSecret: (name: string) => `secret-${name}`,
} as unknown as AppConfig;

const MOBILE = { client: 'mobile' as const, ip: '203.0.113.5' };

/** A cache whose every method can be made to fail. */
function fakeCache(fail: 'none' | 'all' | 'read' = 'none'): CacheStore & { sets: string[] } {
  const sets: string[] = [];
  const boom = () => {
    throw new Error('cache is down');
  };
  return {
    sets,
    get: async () => (fail === 'all' || fail === 'read' ? boom() : null),
    set: async (key) => {
      if (fail === 'all') boom();
      sets.push(key);
    },
    del: async () => undefined,
    mget: async () => (fail === 'all' || fail === 'read' ? boom() : [null, null]),
    incrWithTtl: async () => 1,
    ping: async () => fail !== 'all',
    ttl: async () => 100,
    close: async () => undefined,
  };
}

/** A `withTx` that just calls the callback with a stub client. */
function fakeDb(): DbService {
  return {
    withTx: async <T>(_actor: string | null, fn: (c: TxClient) => Promise<T>): Promise<T> =>
      fn({ query: async () => ({ rows: [], rowCount: 0 }) }),
  } as unknown as DbService;
}

function fakeTokens(): TokenService {
  return {
    sign: async () => ({ token: 'signed.access.token', expiresIn: 900 }),
    verify: async () => {
      throw new Error('not used');
    },
    accessTtlSeconds: 900,
  } as unknown as TokenService;
}

function repoWith(overrides: Partial<Record<string, unknown>> = {}): SessionRepository {
  return {
    hash: (token: string) => `hash:${token}`,
    insert: async () => ({ id: 'row-1', familyId: 'family-1' }),
    lockByHash: async () => null,
    findAccount: async () => ({ id: 'u1', role: 'customer', status: 'active', deleted_at: null }),
    markRotated: async () => true,
    revokeFamily: async () => 1,
    revokeAllForUser: async () => ({ revokedTokens: 1, familyIds: ['family-1'] }),
    findFamily: async () => 'family-1',
    findFamilyForUser: async () => 'family-1',
    revokeFamilyForUser: async () => 1,
    ...overrides,
  } as unknown as SessionRepository;
}

function build(
  options: { cache?: CacheStore; repo?: SessionRepository; audit?: AuditService } = {},
): SessionService {
  return new SessionService(
    fakeDb(),
    options.repo ?? repoWith(),
    fakeTokens(),
    options.audit ?? new AuditService(),
    options.cache ?? fakeCache(),
    CONFIG,
  );
}

describe('SessionService deny-list', () => {
  it('fails open when the cache cannot be read', async () => {
    // A cache outage must not log every user out. The exposure is bounded by the
    // access TTL and the refresh token is already revoked in the database.
    const service = build({ cache: fakeCache('all') });
    await expect(service.isDenied('u1', 'family-1')).resolves.toBe(false);
  });

  it('reports denied when either key is present', async () => {
    const cases: Array<[string | null, string | null, boolean]> = [
      ['1', null, true],
      [null, '1', true],
      ['1', '1', true],
      [null, null, false],
    ];

    for (const [user, sid, expected] of cases) {
      const cache = { ...fakeCache(), mget: async () => [user, sid] } as unknown as CacheStore;
      expect(await build({ cache }).isDenied('u1', 'f1'), `${String(user)}/${String(sid)}`).toBe(
        expected,
      );
    }
  });

  it('reads both keys in one round trip', async () => {
    // This runs on every authenticated request; two `get`s would double the
    // cache traffic of the check whose whole value is being cheap.
    const mget = vi.fn(async () => [null, null]);
    const cache = { ...fakeCache(), mget } as unknown as CacheStore;

    await build({ cache }).isDenied('u1', 'f1');

    expect(mget).toHaveBeenCalledTimes(1);
    expect(mget).toHaveBeenCalledWith(['deny:user:u1', 'deny:sid:f1']);
  });
});

describe('SessionService in-transaction revocation (T2.15)', () => {
  it('revokes without auditing or deny-listing, and denySessions writes per family', async () => {
    // Account deletion and admin suspend own the transaction and the audit
    // row; the cache write must wait for their commit, so the in-tx variant
    // touches neither. The deny entries are per family, not deny:user, so a
    // reactivated account can sign in again immediately.
    const sets: string[] = [];
    const cache = {
      ...fakeCache(),
      set: async (key: string) => {
        sets.push(key);
      },
    } as unknown as CacheStore;
    const auditRecord = vi.fn(async () => true);
    const service = build({
      cache,
      audit: { record: auditRecord } as unknown as AuditService,
      repo: repoWith({
        revokeAllForUser: async () => ({ revokedTokens: 3, familyIds: ['f1', 'f2'] }),
      }),
    });
    const client = { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as TxClient;

    await expect(service.revokeAllForUserInTx(client, 'u1')).resolves.toEqual({
      revokedTokens: 3,
      familyIds: ['f1', 'f2'],
    });
    expect(auditRecord).not.toHaveBeenCalled();
    expect(sets).toEqual([]);

    await service.denySessions(['f1', 'f2']);
    expect(sets).toEqual(['deny:sid:f1', 'deny:sid:f2']);
  });
});

describe('SessionService revocation when the cache is down', () => {
  it('still revokes rows and only logs the deny failure', async () => {
    // The row revocation is authoritative. A cache failure here must degrade to
    // "the refresh token is dead, its access token expires shortly", not to
    // "logout returned an error".
    const revoked: string[] = [];
    const service = build({
      cache: fakeCache('all'),
      repo: repoWith({
        revokeAllForUser: async (_client: TxClient, userId: string) => {
          revoked.push(userId);
          return { revokedTokens: 3, familyIds: ['family-1', 'family-2'] };
        },
      }),
    });

    await expect(service.revokeAllForUser('u1', MOBILE)).resolves.toBe(3);
    expect(revoked).toEqual(['u1']);
  });

  it('treats an unknown token at logout as success', async () => {
    // A client retrying a logout must not see a failure, and an unknown token
    // must not reveal whether it was ever issued.
    const service = build({ repo: repoWith({ findFamily: async () => null }) });
    await expect(service.revokeFamily('unknown', MOBILE)).resolves.toBeUndefined();
  });

  it('writes the deny entry with the access TTL, not the refresh TTL', async () => {
    // A longer TTL is a leak; a shorter one leaves a revoked token live. The
    // assertion is on the TTL argument, because that is the whole claim.
    const calls: Array<{ key: string; ttl: number }> = [];
    const cache = {
      ...fakeCache(),
      set: async (key: string, _value: string, ttl: number) => {
        calls.push({ key, ttl });
      },
    } as unknown as CacheStore;

    await build({ cache }).revokeAllForUser('u1', MOBILE);

    expect(calls).toEqual([{ key: 'deny:sid:family-1', ttl: 900 }]);
    // Not the 30-day refresh lifetime, which would keep a dead entry for a month.
    expect(calls[0]?.ttl).not.toBe(30 * 24 * 60 * 60);
  });
});

describe('SessionService audit failures', () => {
  it('does not break logout when the audit write fails', async () => {
    // The event already happened; failing the request would tell the client a
    // logout did not occur when the rows are already revoked.
    const audit = new AuditService();
    vi.spyOn(audit, 'record').mockResolvedValue(false);

    const service = build({ audit });
    await expect(service.revokeFamily('token', MOBILE)).resolves.toBeUndefined();
  });
});

describe('SessionService rotation refusals', () => {
  it('throws REFRESH_INVALID for a token that was never issued', async () => {
    const service = build({ repo: repoWith({ lockByHash: async () => null }) });
    await expect(service.rotate('nope', MOBILE)).rejects.toMatchObject({
      code: 'REFRESH_INVALID',
      statusCode: 401,
    });
  });

  it('throws ACCOUNT_UNAVAILABLE for a suspended account and revokes the family', async () => {
    const revokeFamily = vi.fn(async () => 1);
    const service = build({
      repo: repoWith({
        lockByHash: async () => ({
          id: 'row-1',
          user_id: 'u1',
          family_id: 'family-1',
          client: 'mobile',
          expires_at: new Date(Date.now() + 60_000),
          revoked_at: null,
        }),
        findAccount: async () => ({
          id: 'u1',
          role: 'customer',
          status: 'suspended',
          deleted_at: null,
        }),
        revokeFamily,
      }),
    });

    await expect(service.rotate('token', MOBILE)).rejects.toMatchObject({
      code: 'ACCOUNT_UNAVAILABLE',
    });
    expect(revokeFamily).toHaveBeenCalledWith(expect.anything(), 'family-1');
  });

  it('refuses issue and refresh for a temporary-deleted rider (0035)', async () => {
    const account = {
      id: 'u1',
      role: 'rider',
      // Even if the status somehow read active, the trash marker
      // alone must block login/refresh.
      status: 'active',
      deleted_at: null,
      temporary_deleted_at: new Date('2026-12-26T02:00:00.000Z'),
    };
    const service = build({
      repo: repoWith({
        findAccount: async () => account,
        lockByHash: async () => ({
          id: 'row-1',
          user_id: 'u1',
          family_id: 'family-1',
          client: 'mobile',
          expires_at: new Date(Date.now() + 60_000),
          revoked_at: null,
        }),
      }),
    });
    await expect(service.issue('u1', MOBILE)).rejects.toMatchObject({
      code: 'ACCOUNT_UNAVAILABLE',
    });
    await expect(service.rotate('token', MOBILE)).rejects.toMatchObject({
      code: 'ACCOUNT_UNAVAILABLE',
    });
  });

  it('treats a revoked row as reuse even when it has also expired', async () => {
    // Ordering matters: an attacker who steals a token and sits on it past
    // expiry must still trigger detection. Reporting "invalid" would leave the
    // legitimate chain intact and the theft unnoticed.
    const service = build({
      repo: repoWith({
        lockByHash: async () => ({
          id: 'row-1',
          user_id: 'u1',
          family_id: 'family-1',
          client: 'mobile',
          expires_at: new Date(Date.now() - 86_400_000),
          revoked_at: new Date(Date.now() - 1000),
        }),
      }),
    });

    await expect(service.rotate('stolen', MOBILE)).rejects.toMatchObject({
      code: 'REFRESH_REUSED',
    });
  });

  it('rejects an expired but unrevoked token as invalid and revokes nothing', async () => {
    const revokeFamily = vi.fn(async () => 1);
    const service = build({
      repo: repoWith({
        lockByHash: async () => ({
          id: 'row-1',
          user_id: 'u1',
          family_id: 'family-1',
          client: 'mobile',
          expires_at: new Date(Date.now() - 1000),
          revoked_at: null,
        }),
        revokeFamily,
      }),
    });

    await expect(service.rotate('old', MOBILE)).rejects.toMatchObject({ code: 'REFRESH_INVALID' });
    // A genuinely expired token is not evidence of anything, so the family of a
    // client that simply did not refresh in time survives.
    expect(revokeFamily).not.toHaveBeenCalled();
  });

  it('refuses a user whose role is not in the enum rather than minting a token', async () => {
    // The database constrains this, so reaching it means the enum drifted. An
    // unmatched role in a token would deny everything for that user and look like
    // a permissions bug.
    const service = build({
      repo: repoWith({
        lockByHash: async () => ({
          id: 'row-1',
          user_id: 'u1',
          family_id: 'family-1',
          client: 'mobile',
          expires_at: new Date(Date.now() + 60_000),
          revoked_at: null,
        }),
        findAccount: async () => ({
          id: 'u1',
          role: 'superadmin',
          status: 'active',
          deleted_at: null,
        }),
      }),
    });

    await expect(service.rotate('token', MOBILE)).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });
  });

  it('refuses a token issued to another client without revoking its family (T8.02)', async () => {
    // A mobile refresh token presented to a web surface (or the reverse) is
    // a wrong-door presentation, not theft: REFRESH_INVALID, and the
    // legitimate chain survives to be used where it belongs.
    const revokeFamily = vi.fn(async () => 1);
    const service = build({
      repo: repoWith({
        lockByHash: async () => ({
          id: 'row-1',
          user_id: 'u1',
          family_id: 'family-1',
          client: 'mobile',
          expires_at: new Date(Date.now() + 60_000),
          revoked_at: null,
        }),
        revokeFamily,
      }),
    });

    await expect(
      service.rotate('token', { client: 'web', ip: MOBILE.ip }, { roles: ['customer'] }),
    ).rejects.toMatchObject({ code: 'REFRESH_INVALID' });
    expect(revokeFamily).not.toHaveBeenCalled();
  });

  it('refuses a role outside the surface audience without revoking (T8.02)', async () => {
    // Console and customer-web sessions are both client='web'; the role
    // audience is what keeps a store owner's refresh cookie from rotating
    // through the customer endpoint (and vice versa).
    const revokeFamily = vi.fn(async () => 1);
    const service = build({
      repo: repoWith({
        lockByHash: async () => ({
          id: 'row-1',
          user_id: 'u1',
          family_id: 'family-1',
          client: 'web',
          expires_at: new Date(Date.now() + 60_000),
          revoked_at: null,
        }),
        findAccount: async () => ({
          id: 'u1',
          role: 'store_owner',
          status: 'active',
          deleted_at: null,
        }),
        revokeFamily,
      }),
    });

    await expect(
      service.rotate('token', { client: 'web', ip: MOBILE.ip }, { roles: ['customer'] }),
    ).rejects.toMatchObject({ code: 'REFRESH_INVALID' });
    expect(revokeFamily).not.toHaveBeenCalled();
  });

  it('still treats a revoked token as reuse on the wrong surface (T8.02)', async () => {
    // Reuse detection runs before the audience check: a stolen, already
    // rotated token is theft evidence wherever it is presented.
    const service = build({
      repo: repoWith({
        lockByHash: async () => ({
          id: 'row-1',
          user_id: 'u1',
          family_id: 'family-1',
          client: 'mobile',
          expires_at: new Date(Date.now() + 60_000),
          revoked_at: new Date(Date.now() - 1000),
        }),
      }),
    });

    await expect(
      service.rotate('stolen', { client: 'web', ip: MOBILE.ip }, { roles: ['customer'] }),
    ).rejects.toMatchObject({ code: 'REFRESH_REUSED' });
  });
});

describe('SessionService user-scoped revocation (T2.12 logout)', () => {
  it('revokes the named family for the user and deny-lists it', async () => {
    const cache = fakeCache();
    const revokeFamilyForUser = vi.fn(async () => 2);
    const service = build({ cache, repo: repoWith({ revokeFamilyForUser }) });

    await service.revokeSessionForUser('u1', 'family-9', MOBILE);

    expect(revokeFamilyForUser).toHaveBeenCalledWith(expect.anything(), 'family-9', 'u1');
    expect(cache.sets).toContain('deny:sid:family-9');
  });

  it('deny-lists the family even when no row changed', async () => {
    // The refresh rows may already be revoked while the access token that
    // named this family is still live; logout must still kill that token.
    const cache = fakeCache();
    const service = build({
      cache,
      repo: repoWith({ revokeFamilyForUser: async () => 0 }),
    });

    await service.revokeSessionForUser('u1', 'family-9', MOBILE);
    expect(cache.sets).toContain('deny:sid:family-9');
  });

  it('revokes a presented token only when it belongs to the caller', async () => {
    const cache = fakeCache();
    const findFamilyForUser = vi.fn(async () => 'family-7');
    const revokeFamilyForUser = vi.fn(async () => 1);
    const service = build({ cache, repo: repoWith({ findFamilyForUser, revokeFamilyForUser }) });

    await expect(service.revokeRefreshTokenForUser('u1', 'raw-token', MOBILE)).resolves.toBe(
      'family-7',
    );
    // Looked up by hash, scoped to the caller — never by the raw token.
    expect(findFamilyForUser).toHaveBeenCalledWith(expect.anything(), 'hash:raw-token', 'u1');
    expect(revokeFamilyForUser).toHaveBeenCalledWith(expect.anything(), 'family-7', 'u1');
    expect(cache.sets).toContain('deny:sid:family-7');
  });

  it('ignores a presented token that is unknown or another user’s', async () => {
    const cache = fakeCache();
    const revokeFamilyForUser = vi.fn(async () => 1);
    const service = build({
      cache,
      repo: repoWith({ findFamilyForUser: async () => null, revokeFamilyForUser }),
    });

    await expect(
      service.revokeRefreshTokenForUser('u1', 'someone-elses', MOBILE),
    ).resolves.toBeNull();
    expect(revokeFamilyForUser).not.toHaveBeenCalled();
    expect(cache.sets).toEqual([]);
  });
});
