import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { TokenService } from '../src/auth/token.service.js';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter.js';
import { API_GLOBAL_PREFIX, GLOBAL_PREFIX_EXEMPT_ROUTES } from '../src/http/routing.js';
import { MAX_DEVICES_PER_USER } from '../src/modules/devices/devices.service.js';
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
 * The spec's T2.16 acceptance list, over real HTTP against a real database:
 *
 *   - upsert idempotency (one row, `last_seen_at` and platform refresh);
 *   - a token reassigned to a second user on a shared phone, including
 *     both users registering it at the same moment;
 *   - delete of someone else's token is 204 and removes nothing; delete
 *     of one's own (body on a DELETE, as the spec fixes it) removes it;
 *   - validation (platform, over-long, empty, whitespace-bearing) is 422,
 *     no token is 401, and every role may register;
 *   - the per-user cap prunes the least recently seen device, never the
 *     one that just registered;
 *   - `POST /auth/logout` with a `pushToken` still unregisters it — and
 *     only for its owner (the T2.12 behaviour, pinned here beside the
 *     device lifecycle it belongs to).
 *
 * The suite skips cleanly without `etarkari_test`, like every other
 * DB-dependent suite. Each test uses fresh users: the per-user device
 * rate limit (30 mutations / 15 min) is real in this app instance, and a
 * shared user would eventually trip it.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const CODE = '123456';
const BASE = '/api/v1';

interface AuthBody {
  accessToken: string;
  refreshToken: string;
  user: { id: string; role: string };
}

interface DeviceRow {
  user_id: string;
  platform: string;
  last_seen_at: Date;
}

describeDb('device tokens (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  const createdUsers: string[] = [];
  const phones: string[] = [];
  const savedEnv = { ...process.env };

  function http() {
    return request(app.getHttpServer());
  }

  function bearer(token: string) {
    return { Authorization: `Bearer ${token}` };
  }

  /** A push token that cannot collide with another test or a previous run. */
  function freshToken(): string {
    return `push-${randomUUID()}`;
  }

  async function signup(
    role: 'customer' | 'rider' = 'customer',
  ): Promise<AuthBody & { phone: string }> {
    const phone = uniquePhone();
    phones.push(phone);
    const requested = await http()
      .post(`${BASE}/auth/otp/request`)
      .send({ identifier: `user${phone.replace(/\D/g, '')}@example.com`, purpose: 'signup' });
    expect(requested.status).toBe(200);
    const verified = await http()
      .post(`${BASE}/auth/otp/verify`)
      .send({
        phone,
        email: `user${phone.replace(/\D/g, '')}@example.com`,
        channel: 'email',
        purpose: 'signup',
        code: CODE,
        fullName: `Test ${role}`,
        role,
      });
    expect(verified.status).toBe(200);
    const body = verified.body as AuthBody;
    createdUsers.push(body.user.id);
    return { ...body, phone };
  }

  /** An admin account plus a minted access token (console login is T2.13's suite). */
  async function makeAdmin(): Promise<{ id: string; token: string }> {
    const id = await insertUser(helper, { role: 'admin' });
    createdUsers.push(id);
    const { token } = await tokens.sign({ userId: id, role: 'admin', sessionId: randomUUID() });
    return { id, token };
  }

  function register(accessToken: string, pushToken: string, platform = 'android') {
    return http().put(`${BASE}/me/devices`).set(bearer(accessToken)).send({ pushToken, platform });
  }

  function unregister(accessToken: string, pushToken: string) {
    return http().delete(`${BASE}/me/devices`).set(bearer(accessToken)).send({ pushToken });
  }

  async function rowsForToken(pushToken: string): Promise<DeviceRow[]> {
    return helper.query<DeviceRow>(
      'SELECT user_id, platform, last_seen_at FROM device_tokens WHERE push_token = $1',
      [pushToken],
    );
  }

  async function countForUser(userId: string): Promise<number> {
    const rows = await helper.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM device_tokens WHERE user_id = $1',
      [userId],
    );
    return Number(rows[0]?.count);
  }

  beforeAll(async () => {
    helper = openTestDb();

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = CODE;
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-at-least-32-bytes-long';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-at-least-32-bytes-long';
    process.env.HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    process.env.ENCRYPTION_KEY_VERSION = '1';
    delete process.env.ENCRYPTION_KEY_PREVIOUS;
    delete process.env.ENCRYPTION_KEY_PREVIOUS_VERSIONS;
    process.env.COOKIE_SECURE = 'false';
    delete process.env.COOKIE_DOMAIN;
    delete process.env.REDIS_URL;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.setGlobalPrefix(API_GLOBAL_PREFIX, { exclude: [...GLOBAL_PREFIX_EXEMPT_ROUTES] });
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    tokens = app.get(TokenService);
  });

  afterAll(async () => {
    await app?.close();
    for (const phone of phones) {
      await helper.query('DELETE FROM otp_codes WHERE phone = $1', [phone]).catch(() => undefined);
    }
    for (const id of createdUsers) {
      await helper
        .query('DELETE FROM refresh_tokens WHERE user_id = $1', [id])
        .catch(() => undefined);
      await helper
        .query('DELETE FROM device_tokens WHERE user_id = $1', [id])
        .catch(() => undefined);
    }
    await releaseUsers(helper, createdUsers);
    await helper.close();
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) delete process.env[key];
    }
    Object.assign(process.env, savedEnv);
  });

  it('registers idempotently: one row, refreshed last_seen_at and platform, no token echoed', async () => {
    const customer = await signup();
    const pushToken = freshToken();

    const first = await register(customer.accessToken, pushToken, 'android');
    expect(first.status).toBe(200);
    expect(first.body.platform).toBe('android');
    expect(typeof first.body.lastSeenAt).toBe('string');
    expect(JSON.stringify(first.body)).not.toContain(pushToken);
    expect(Object.keys(first.body).sort()).toEqual(['lastSeenAt', 'platform']);

    // Age the row so the refresh is observable without sleeping: the
    // second registration must move last_seen_at forward, not insert.
    await helper.query(
      "UPDATE device_tokens SET last_seen_at = now() - interval '1 day' WHERE push_token = $1",
      [pushToken],
    );
    const aged = await rowsForToken(pushToken);
    expect(aged).toHaveLength(1);

    const second = await register(customer.accessToken, pushToken, 'ios');
    expect(second.status).toBe(200);
    expect(second.body.platform).toBe('ios');
    expect(new Date(second.body.lastSeenAt).getTime()).toBeGreaterThan(
      new Date(aged[0]?.last_seen_at as Date).getTime(),
    );

    const rows = await rowsForToken(pushToken);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.user_id).toBe(customer.user.id);
    expect(rows[0]?.platform).toBe('ios');
    expect(await countForUser(customer.user.id)).toBe(1);
  });

  it('reassigns a token to the second user who registers it (shared phone)', async () => {
    const first = await signup();
    const second = await signup();
    const pushToken = freshToken();

    expect((await register(first.accessToken, pushToken)).status).toBe(200);
    const reassigned = await register(second.accessToken, pushToken, 'web');
    // Still 200: the answer must not reveal the token was someone else's.
    expect(reassigned.status).toBe(200);

    const rows = await rowsForToken(pushToken);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.user_id).toBe(second.user.id);
    expect(rows[0]?.platform).toBe('web');
    expect(await countForUser(first.user.id)).toBe(0);
  });

  it('two users registering the same token at once leave exactly one row', async () => {
    const first = await signup();
    const second = await signup('rider');
    const pushToken = freshToken();

    const [a, b] = await Promise.all([
      register(first.accessToken, pushToken, 'android'),
      register(second.accessToken, pushToken, 'ios'),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);

    const rows = await rowsForToken(pushToken);
    expect(rows).toHaveLength(1);
    expect([first.user.id, second.user.id]).toContain(rows[0]?.user_id);
  });

  it('deletes only the caller’s own token; another user’s is a silent 204', async () => {
    const owner = await signup();
    const other = await signup();
    const pushToken = freshToken();
    expect((await register(owner.accessToken, pushToken)).status).toBe(200);

    // Someone else's token: 204, and the row is untouched. The same
    // answer as a token registered to nobody — no existence leak.
    const foreign = await unregister(other.accessToken, pushToken);
    expect(foreign.status).toBe(204);
    expect(await rowsForToken(pushToken)).toHaveLength(1);

    const unknown = await unregister(other.accessToken, freshToken());
    expect(unknown.status).toBe(204);

    // The owner's own delete, body on the DELETE as the spec fixes it.
    const own = await unregister(owner.accessToken, pushToken);
    expect(own.status).toBe(204);
    expect(await rowsForToken(pushToken)).toHaveLength(0);

    // Idempotent: deleting it again is the same 204.
    const again = await unregister(owner.accessToken, pushToken);
    expect(again.status).toBe(204);
  });

  it('lets every role register: rider and admin included', async () => {
    const rider = await signup('rider');
    const riderToken = freshToken();
    expect((await register(rider.accessToken, riderToken)).status).toBe(200);
    expect((await rowsForToken(riderToken))[0]?.user_id).toBe(rider.user.id);

    const admin = await makeAdmin();
    const adminToken = freshToken();
    expect((await register(admin.token, adminToken, 'web')).status).toBe(200);
    expect((await rowsForToken(adminToken))[0]?.user_id).toBe(admin.id);
  });

  it('refuses unauthenticated calls with 401 before validation', async () => {
    const put = await http()
      .put(`${BASE}/me/devices`)
      .send({ pushToken: freshToken(), platform: 'android' });
    expect(put.status).toBe(401);
    expect(put.body.code).toBe('UNAUTHORIZED');

    const del = await http().delete(`${BASE}/me/devices`).send({ pushToken: freshToken() });
    expect(del.status).toBe(401);

    // Even a malformed body answers 401, not 422: guards run before pipes.
    const malformed = await http().put(`${BASE}/me/devices`).send({ platform: 'windows' });
    expect(malformed.status).toBe(401);
  });

  it('rejects a bad platform, an over-long, empty or whitespace-bearing token with 422', async () => {
    const customer = await signup();

    for (const body of [
      { pushToken: freshToken(), platform: 'windows' },
      { pushToken: freshToken(), platform: 'Android' },
      { pushToken: 'a'.repeat(4097), platform: 'android' },
      { pushToken: '', platform: 'android' },
      { pushToken: '   ', platform: 'android' },
      { pushToken: 'push token with spaces', platform: 'android' },
      { platform: 'android' },
      { pushToken: freshToken() },
    ]) {
      const res = await http()
        .put(`${BASE}/me/devices`)
        .set(bearer(customer.accessToken))
        .send(body);
      expect(res.status, JSON.stringify(Object.keys(body))).toBe(422);
      expect(res.body.code).toBe('VALIDATION_ERROR');
    }

    const badDelete = await unregister(customer.accessToken, 'push token with spaces');
    expect(badDelete.status).toBe(422);

    const emptyDelete = await http()
      .delete(`${BASE}/me/devices`)
      .set(bearer(customer.accessToken))
      .send({});
    expect(emptyDelete.status).toBe(422);

    // Nothing was registered by any of the refused calls.
    expect(await countForUser(customer.user.id)).toBe(0);
  });

  it('prunes the least recently seen device beyond the cap, never the new one', async () => {
    const customer = await signup();
    // Fill the cap with staggered last_seen_at, oldest first, so the
    // prune victim is deterministic.
    const seeded: string[] = [];
    for (let i = 0; i < MAX_DEVICES_PER_USER; i++) {
      const pushToken = freshToken();
      seeded.push(pushToken);
      await helper.query(
        `INSERT INTO device_tokens (user_id, push_token, platform, last_seen_at)
         VALUES ($1, $2, 'android', now() - ($3 || ' minutes')::interval)`,
        [customer.user.id, pushToken, String(MAX_DEVICES_PER_USER - i)],
      );
    }
    expect(await countForUser(customer.user.id)).toBe(MAX_DEVICES_PER_USER);

    const newest = freshToken();
    expect((await register(customer.accessToken, newest)).status).toBe(200);

    expect(await countForUser(customer.user.id)).toBe(MAX_DEVICES_PER_USER);
    expect(await rowsForToken(newest)).toHaveLength(1);
    // The oldest fell off; the second-oldest survived.
    expect(await rowsForToken(seeded[0] as string)).toHaveLength(0);
    expect(await rowsForToken(seeded[1] as string)).toHaveLength(1);

    // Re-registering a device already held at the cap prunes nothing:
    // the set is the same size and the same members.
    expect((await register(customer.accessToken, seeded[1] as string, 'ios')).status).toBe(200);
    expect(await countForUser(customer.user.id)).toBe(MAX_DEVICES_PER_USER);
    expect(await rowsForToken(seeded[1] as string)).toHaveLength(1);
    expect(await rowsForToken(newest)).toHaveLength(1);
  });

  it('keeps the just-registered device even when every last_seen_at ties', async () => {
    const customer = await signup();
    for (let i = 0; i < MAX_DEVICES_PER_USER; i++) {
      await helper.query(
        `INSERT INTO device_tokens (user_id, push_token, platform, last_seen_at)
         VALUES ($1, $2, 'android', now() - interval '1 hour')`,
        [customer.user.id, freshToken()],
      );
    }

    const newest = freshToken();
    expect((await register(customer.accessToken, newest)).status).toBe(200);
    expect(await countForUser(customer.user.id)).toBe(MAX_DEVICES_PER_USER);
    expect(await rowsForToken(newest)).toHaveLength(1);
  });

  it('cookie-authenticated calls need the CSRF header; bearer calls do not', async () => {
    const admin = await makeAdmin();
    const pushToken = freshToken();

    const cookieOnly = await http()
      .put(`${BASE}/me/devices`)
      .set('Cookie', `et_at=${admin.token}`)
      .send({ pushToken, platform: 'web' });
    expect(cookieOnly.status).toBe(403);
    expect(cookieOnly.body.code).toBe('CSRF_INVALID');
    expect(await rowsForToken(pushToken)).toHaveLength(0);

    const withCsrf = await http()
      .put(`${BASE}/me/devices`)
      .set('Cookie', `et_at=${admin.token}; et_csrf=csrf-value-123`)
      .set('X-CSRF-Token', 'csrf-value-123')
      .send({ pushToken, platform: 'web' });
    expect(withCsrf.status).toBe(200);
    expect(await rowsForToken(pushToken)).toHaveLength(1);

    const deleteCookieOnly = await http()
      .delete(`${BASE}/me/devices`)
      .set('Cookie', `et_at=${admin.token}`)
      .send({ pushToken });
    expect(deleteCookieOnly.status).toBe(403);
    expect(await rowsForToken(pushToken)).toHaveLength(1);
  });

  it('logout with a pushToken unregisters it for its owner only', async () => {
    const owner = await signup();
    const other = await signup();
    const pushToken = freshToken();
    expect((await register(owner.accessToken, pushToken)).status).toBe(200);

    // The previous user's logout must not unregister a device that has
    // since been re-registered to the next user (T2.12, §17.3) — here the
    // "other" session simply names a token that is not theirs.
    const otherLogout = await http()
      .post(`${BASE}/auth/logout`)
      .set(bearer(other.accessToken))
      .send({ pushToken });
    expect(otherLogout.status).toBe(204);
    expect(await rowsForToken(pushToken)).toHaveLength(1);

    const ownerLogout = await http()
      .post(`${BASE}/auth/logout`)
      .set(bearer(owner.accessToken))
      .send({ pushToken });
    expect(ownerLogout.status).toBe(204);
    expect(await rowsForToken(pushToken)).toHaveLength(0);
  });
});
