import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter.js';
import { API_GLOBAL_PREFIX, GLOBAL_PREFIX_EXEMPT_ROUTES } from '../src/http/routing.js';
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
 * The spec's T2.12 acceptance list, over real HTTP against a real database:
 *
 *   - full signup → logout → login → refresh for customer and rider;
 *   - signup attempting `role: 'admin'` → 422, and the same code still works
 *     afterwards (a fixable request must not burn a single-use code);
 *   - a suspended user is blocked with 403 after a correct code;
 *   - logout invalidates the refresh token (and the access token);
 *   - logout-all kills every session;
 *   - `/otp/request` answers byte-identical bodies for existing and
 *     non-existing phones.
 *
 * The real `AppModule` is booted with `DEV_FIXED_OTP`, so the code is known
 * without reading an SMS outbox, and with the memory cache (no `REDIS_URL`),
 * so rate limits and deny-lists are per-process and start empty. It skips
 * cleanly when `etarkari_test` is not reachable, like every other
 * DB-dependent suite; the ordering rules are additionally proved without a
 * database in `src/auth/mobile-auth.service.test.ts`.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const CODE = '123456';
const BASE = '/api/v1/auth';

interface AuthBody {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: {
    id: string;
    role: string;
    fullName: string;
    phone: string;
    preferredLanguage: string;
    status: string;
  };
}

describeDb('mobile auth (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  const createdUsers: string[] = [];
  const phones: string[] = [];
  const savedEnv = { ...process.env };

  function freshPhone(): string {
    const phone = uniquePhone();
    phones.push(phone);
    return phone;
  }

  function http() {
    return request(app.getHttpServer());
  }

  async function requestOtp(phone: string, purpose: string) {
    // Signup codes go to email (the mobile number is stored unverified);
    // login here still exercises the dormant SMS phone path.
    const body =
      purpose === 'signup'
        ? { identifier: `user${phone.replace(/\D/g, '')}@example.com`, purpose }
        : { phone, purpose };
    return http().post(`${BASE}/otp/request`).send(body);
  }

  async function signup(phone: string, role: 'customer' | 'rider'): Promise<AuthBody> {
    const requested = await requestOtp(phone, 'signup');
    expect(requested.status).toBe(200);
    const verified = await http()
      .post(`${BASE}/otp/verify`)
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
    return body;
  }

  async function login(phone: string): Promise<AuthBody> {
    const requested = await requestOtp(phone, 'login');
    expect(requested.status).toBe(200);
    const verified = await http()
      .post(`${BASE}/otp/verify`)
      .send({ phone, purpose: 'login', code: CODE });
    expect(verified.status).toBe(200);
    return verified.body as AuthBody;
  }

  beforeAll(async () => {
    helper = openTestDb();

    // The app reads config once, at module compile. Point it at the test
    // database with a fixed OTP and no Redis, whatever the developer's
    // `.env` says — this suite writes users and must never touch the dev DB.
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = CODE;
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-at-least-32-bytes-long';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-at-least-32-bytes';
    process.env.HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';
    process.env.OTP_RESEND_COOLDOWN_SECONDS = '60';
    delete process.env.REDIS_URL;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.setGlobalPrefix(API_GLOBAL_PREFIX, { exclude: [...GLOBAL_PREFIX_EXEMPT_ROUTES] });
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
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

  it.each(['customer', 'rider'] as const)(
    'runs signup → logout → login → refresh for a %s',
    async (role) => {
      const phone = freshPhone();

      const signedUp = await signup(phone, role);
      expect(signedUp.user).toMatchObject({ role, status: 'active', preferredLanguage: 'ne' });
      // Masked, never the full number.
      expect(signedUp.user.phone).toMatch(/^\+\d{3}\*+\d{3}$/);
      expect(JSON.stringify(signedUp.user)).not.toContain(phone.slice(4));
      expect(signedUp.expiresIn).toBeGreaterThan(0);
      expect(signedUp.accessToken.split('.')).toHaveLength(3);

      const loggedOut = await http()
        .post(`${BASE}/logout`)
        .set('Authorization', `Bearer ${signedUp.accessToken}`)
        .send({ refreshToken: signedUp.refreshToken });
      expect(loggedOut.status).toBe(204);
      expect(loggedOut.text).toBe('');

      // Logout invalidates the refresh token…
      const refreshAfterLogout = await http()
        .post(`${BASE}/refresh`)
        .send({ refreshToken: signedUp.refreshToken });
      expect(refreshAfterLogout.status).toBe(401);

      // …and the access token, via the deny-list.
      const secondLogout = await http()
        .post(`${BASE}/logout`)
        .set('Authorization', `Bearer ${signedUp.accessToken}`)
        .send({});
      expect(secondLogout.status).toBe(401);
      expect(secondLogout.body.code).toBe('UNAUTHORIZED');

      const loggedIn = await login(phone);
      expect(loggedIn.user.id).toBe(signedUp.user.id);
      expect(loggedIn.refreshToken).not.toBe(signedUp.refreshToken);

      const refreshed = await http()
        .post(`${BASE}/refresh`)
        .send({ refreshToken: loggedIn.refreshToken });
      expect(refreshed.status).toBe(200);
      expect(refreshed.body.refreshToken).not.toBe(loggedIn.refreshToken);
      expect(refreshed.body.accessToken).toBeTypeOf('string');

      // The login was audited.
      const audits = await helper.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM audit_logs
          WHERE actor_user_id = $1 AND action = 'auth.login'`,
        [signedUp.user.id],
      );
      expect(Number(audits[0]?.count)).toBeGreaterThanOrEqual(2);
    },
  );

  it('rejects signup with role admin as 422 and does not burn the code', async () => {
    const phone = freshPhone();
    await requestOtp(phone, 'signup');

    const refused = await http()
      .post(`${BASE}/otp/verify`)
      .send({
        phone,
        email: `user${phone.replace(/\D/g, '')}@example.com`,
        channel: 'email',
        purpose: 'signup',
        code: CODE,
        fullName: 'Would Be Admin',
        role: 'admin',
      });
    expect(refused.status).toBe(422);
    expect(refused.body.code).toBe('VALIDATION_ERROR');

    // No account was created, and the same code still signs the user up as a
    // customer: a fixable request must not spend a single-use code.
    const rows = await helper.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM users WHERE phone = $1 AND deleted_at IS NULL',
      [phone],
    );
    expect(Number(rows[0]?.count)).toBe(0);

    const accepted = await http()
      .post(`${BASE}/otp/verify`)
      .send({
        phone,
        email: `user${phone.replace(/\D/g, '')}@example.com`,
        channel: 'email',
        purpose: 'signup',
        code: CODE,
        fullName: 'Now A Customer',
        role: 'customer',
      });
    expect(accepted.status).toBe(200);
    createdUsers.push((accepted.body as AuthBody).user.id);
  });

  it('blocks a suspended user with 403 after a correct code', async () => {
    const phone = freshPhone();
    const id = await insertUser(helper, { phone, role: 'customer', status: 'active' });
    createdUsers.push(id);

    // The code is issued while the account is active, then the account is
    // suspended: the only path that reaches the 403, since the request
    // endpoint suppresses sends to suspended accounts.
    await requestOtp(phone, 'login');
    await helper.query(`UPDATE users SET status = 'suspended' WHERE id = $1`, [id]);

    const verified = await http()
      .post(`${BASE}/otp/verify`)
      .send({ phone, purpose: 'login', code: CODE });
    expect(verified.status).toBe(403);
    expect(verified.body.code).toBe('ACCOUNT_SUSPENDED');
  });

  it('answers OTP_INVALID for a console-role account on the mobile endpoint', async () => {
    const phone = freshPhone();
    const id = await insertUser(helper, { phone, role: 'admin', status: 'active' });
    createdUsers.push(id);

    await requestOtp(phone, 'login');
    const verified = await http()
      .post(`${BASE}/otp/verify`)
      .send({ phone, purpose: 'login', code: CODE });
    expect(verified.status).toBe(401);
    expect(verified.body.code).toBe('OTP_INVALID');
  });

  it('logout-all kills every session', async () => {
    const phone = freshPhone();
    const first = await signup(phone, 'customer');
    const second = await login(phone);
    expect(second.refreshToken).not.toBe(first.refreshToken);

    // No body at all, not even `{}`: the common client shape for this route.
    const loggedOut = await http()
      .post(`${BASE}/logout-all`)
      .set('Authorization', `Bearer ${first.accessToken}`);
    expect(loggedOut.status).toBe(204);

    for (const session of [first, second]) {
      const refreshed = await http()
        .post(`${BASE}/refresh`)
        .send({ refreshToken: session.refreshToken });
      expect(refreshed.status).toBe(401);

      const logout = await http()
        .post(`${BASE}/logout`)
        .set('Authorization', `Bearer ${session.accessToken}`)
        .send({});
      expect(logout.status).toBe(401);
    }
  });

  it('logout with a push token unregisters that device for the user', async () => {
    const phone = freshPhone();
    const session = await signup(phone, 'customer');
    await helper.query(
      `INSERT INTO device_tokens (user_id, push_token, platform) VALUES ($1, $2, 'android')`,
      [session.user.id, `push-${session.user.id}`],
    );

    const loggedOut = await http()
      .post(`${BASE}/logout`)
      .set('Authorization', `Bearer ${session.accessToken}`)
      .send({ pushToken: `push-${session.user.id}` });
    expect(loggedOut.status).toBe(204);

    const rows = await helper.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM device_tokens WHERE user_id = $1',
      [session.user.id],
    );
    expect(Number(rows[0]?.count)).toBe(0);
  });

  it('answers identical otp/request bodies for existing and unknown phones', async () => {
    const existingPhone = freshPhone();
    await signup(existingPhone, 'customer');
    const unknownPhone = freshPhone();

    for (const purpose of ['login', 'signup', 'reset_password']) {
      const existing = await requestOtp(existingPhone, purpose);
      const unknown = await requestOtp(unknownPhone, purpose);
      expect(existing.status).toBe(200);
      expect(unknown.status).toBe(existing.status);
      expect(unknown.body).toEqual(existing.body);
      expect(Object.keys(unknown.body).sort()).toEqual(['ok', 'resendAfterSeconds']);
    }
  });

  it('refuses logout without a bearer token, and reset_password on verify', async () => {
    const noToken = await http().post(`${BASE}/logout`).send({});
    expect(noToken.status).toBe(401);
    expect(noToken.body.code).toBe('UNAUTHORIZED');

    const badToken = await http()
      .post(`${BASE}/logout-all`)
      .set('Authorization', 'Bearer not-a-token')
      .send({});
    expect(badToken.status).toBe(401);

    const phone = freshPhone();
    const reset = await http()
      .post(`${BASE}/otp/verify`)
      .send({ phone, purpose: 'reset_password', code: CODE });
    expect(reset.status).toBe(422);
    expect(reset.body.code).toBe('VALIDATION_ERROR');
  });
});
