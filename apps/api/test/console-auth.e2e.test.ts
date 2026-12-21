import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { PasswordService } from '../src/crypto/password.service.js';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter.js';
import { API_GLOBAL_PREFIX, GLOBAL_PREFIX_EXEMPT_ROUTES } from '../src/http/routing.js';
import { base32Decode, totpCodeForStep, totpStep } from '../src/auth/totp.js';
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
 * The spec's T2.13 acceptance list, over real HTTP against a real database:
 *
 *   - store owner register → login → refresh → logout, cookies only;
 *   - admin without MFA gets `mfaEnrollmentRequired` and no cookies;
 *     enrollment + confirm issues cookies; the next login requires TOTP;
 *     a replayed code fails; a recovery code works exactly once;
 *   - five wrong passwords lock the account (still `INVALID_CREDENTIALS`),
 *     the correct password fails during the lock, and login works after
 *     the lock expires;
 *   - unknown identifier and wrong password answer identically and both
 *     spend Argon2 work;
 *   - a cookie-authenticated POST without `X-CSRF-Token` is 403;
 *   - password reset and change revoke the sessions they must.
 *
 * The real `AppModule` boots against `etarkari_test` with `DEV_FIXED_OTP`,
 * the memory cache and `COOKIE_SECURE=false` (plain-http test server; the
 * Secure attribute itself is asserted in the cookie unit tests). Each test
 * uses its own source IP via `X-Forwarded-For` with trust-proxy set the way
 * `main.ts` sets it, so the per-IP login limit (20/15 min) is exercised
 * per test rather than exhausted by the file. Skips cleanly without the
 * test database, like every other DB suite.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const CODE = '123456';
const BASE = '/api/v1/auth/console';
const PASSWORD = 'correct-horse-battery';
const NEW_PASSWORD = 'a-brand-new-password';

interface SessionBody {
  user: { id: string; role: string; phone: string; email: string | null; status: string };
  expiresIn: number;
}

describeDb('console auth (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let ownerPool: pg.Pool;
  let passwordHash: string;
  const createdUsers: string[] = [];
  const phones: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.100.${ipCounter}`;
  }

  function freshPhone(): string {
    const phone = uniquePhone();
    phones.push(phone);
    return phone;
  }

  function post(path: string, ip: string) {
    return request(app.getHttpServer()).post(path).set('X-Forwarded-For', ip);
  }

  /** Parses `Set-Cookie` headers into a name → value jar plus the raw lines. */
  function jar(res: request.Response): { values: Map<string, string>; raw: string[] } {
    const raw = (res.headers['set-cookie'] as string[] | undefined) ?? [];
    const values = new Map<string, string>();
    for (const line of raw) {
      const pair = line.split(';')[0] as string;
      const eq = pair.indexOf('=');
      values.set(pair.slice(0, eq), decodeURIComponent(pair.slice(eq + 1)));
    }
    return { values, raw };
  }

  function cookieHeader(values: Map<string, string>): string {
    return [...values.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
  }

  async function requestOtp(phone: string, purpose: string, ip: string) {
    const res = await post('/api/v1/auth/otp/request', ip).send({ phone, purpose });
    expect(res.status).toBe(200);
    return res;
  }

  /** Inserts a console user with a known password, as the seed ships none. */
  async function insertConsoleUser(
    role: 'admin' | 'store_owner' | 'store_staff' | 'customer',
    options: { status?: string; email?: string } = {},
  ): Promise<{ id: string; phone: string }> {
    const phone = freshPhone();
    const id = await insertUser(helper, {
      phone,
      role,
      status: options.status ?? 'active',
      email: options.email,
    });
    createdUsers.push(id);
    await helper.query(
      `UPDATE users SET password_hash = $2, phone_verified_at = now() WHERE id = $1`,
      [id, passwordHash],
    );
    return { id, phone };
  }

  async function login(ip: string, identifier: string, password = PASSWORD) {
    return post(`${BASE}/login`, ip).send({ identifier, password });
  }

  beforeAll(async () => {
    helper = openTestDb();
    ownerPool = new pg.Pool({ connectionString: testOwnerDatabaseUrl, max: 1 });
    passwordHash = await new PasswordService().hash(PASSWORD);

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = CODE;
    process.env.JWT_ACCESS_SECRET = 'test-jwt-access-secret-at-least-32-bytes-long';
    process.env.JWT_REFRESH_SECRET = 'test-jwt-refresh-secret-at-least-32-bytes';
    process.env.HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
    process.env.ENCRYPTION_KEY_VERSION = '1';
    delete process.env.ENCRYPTION_KEY_PREVIOUS;
    delete process.env.ENCRYPTION_KEY_PREVIOUS_VERSIONS;
    process.env.COOKIE_SECURE = 'false';
    delete process.env.COOKIE_DOMAIN;
    process.env.OTP_RESEND_COOLDOWN_SECONDS = '60';
    delete process.env.REDIS_URL;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    // As main.ts does when TRUST_PROXY_HOPS > 0, so each test's
    // X-Forwarded-For is its client IP for rate limiting.
    (app as unknown as { set: (key: string, value: unknown) => void }).set('trust proxy', 1);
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
    }
    await releaseUsers(helper, createdUsers);
    await ownerPool.end();
    await helper.close();
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) delete process.env[key];
    }
    Object.assign(process.env, savedEnv);
  });

  it('runs owner register → login → refresh → logout with cookies only', async () => {
    const ip = nextIp();
    const phone = freshPhone();
    const email = `owner-${phone.slice(-6)}@shop.example`;
    await requestOtp(phone, 'signup', ip);

    const registered = await post(`${BASE}/register`, ip).send({
      phone,
      code: CODE,
      fullName: 'New Owner',
      email,
      channel: 'sms',
      password: PASSWORD,
    });
    expect(registered.status).toBe(200);
    const body = registered.body as SessionBody;
    createdUsers.push(body.user.id);
    expect(body.user).toMatchObject({ role: 'store_owner', status: 'active', email });
    expect(body.user.phone).toMatch(/^\+\d{3}\*+\d{3}$/);
    // No token material in the body, ever.
    expect(JSON.stringify(body)).not.toMatch(/accessToken|refreshToken/);

    const cookies = jar(registered);
    expect(cookies.values.get('et_at')).toBeTruthy();
    expect(cookies.values.get('et_rt')).toBeTruthy();
    expect(cookies.values.get('et_csrf')).toBeTruthy();
    const raw = cookies.raw.join('\n');
    expect(raw).toMatch(/et_at=[^;]+; Path=\/; Max-Age=\d+; SameSite=Strict; HttpOnly/);
    expect(raw).toContain('et_rt=');
    expect(raw).toContain('Path=/api/v1/auth/console');
    const csrfLine = cookies.raw.find((line) => line.startsWith('et_csrf='));
    expect(csrfLine).not.toContain('HttpOnly');

    // Logout with the CSRF header ends the session and clears the cookies.
    const loggedOut = await post(`${BASE}/logout`, ip)
      .set('Cookie', cookieHeader(cookies.values))
      .set('X-CSRF-Token', cookies.values.get('et_csrf') as string)
      .send({});
    expect(loggedOut.status).toBe(204);
    for (const line of jar(loggedOut).raw) expect(line).toContain('Max-Age=0');

    const refreshAfterLogout = await post(`${BASE}/refresh`, ip)
      .set('Cookie', cookieHeader(cookies.values))
      .send({});
    expect(refreshAfterLogout.status).toBe(401);

    // Login by email, refresh (rotates), reuse of the old token revokes all.
    const loggedIn = await login(ip, email);
    expect(loggedIn.status).toBe(200);
    const first = jar(loggedIn);
    const refreshed = await post(`${BASE}/refresh`, ip)
      .set('Cookie', cookieHeader(first.values))
      .send({});
    expect(refreshed.status).toBe(200);
    const second = jar(refreshed);
    expect(second.values.get('et_rt')).not.toBe(first.values.get('et_rt'));

    const reused = await post(`${BASE}/refresh`, ip)
      .set('Cookie', cookieHeader(first.values))
      .send({});
    expect(reused.status).toBe(401);
    expect(reused.body.code).toBe('REFRESH_REUSED');

    const successor = await post(`${BASE}/refresh`, ip)
      .set('Cookie', cookieHeader(second.values))
      .send({});
    expect(successor.status).toBe(401);

    // Login by phone still works after the family revocation.
    const relogin = await login(ip, phone);
    expect(relogin.status).toBe(200);
    expect((relogin.body as SessionBody).user.id).toBe(body.user.id);
  });

  it('admin: enrollment required, enroll, TOTP login, replay refused, recovery once', async () => {
    const ip = nextIp();
    const admin = await insertConsoleUser('admin', {
      email: `admin-${Date.now()}@example.com`,
    });

    // No MFA yet: enrollment token, and crucially no cookies.
    const firstLogin = await login(ip, admin.phone);
    expect(firstLogin.status).toBe(200);
    expect(firstLogin.body.mfaEnrollmentRequired).toBe(true);
    expect(firstLogin.body.enrollToken).toBeTypeOf('string');
    expect(firstLogin.headers['set-cookie']).toBeUndefined();
    const enrollToken = firstLogin.body.enrollToken as string;

    // The enroll token is not an access token.
    const asAccess = await post(`${BASE}/password/change`, ip)
      .set('Authorization', `Bearer ${enrollToken}`)
      .send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD });
    expect(asAccess.status).toBe(401);

    const started = await post(`${BASE}/totp/enroll/start`, ip).send({ enrollToken });
    expect(started.status).toBe(200);
    expect(started.body.secretBase32).toMatch(/^[A-Z2-7]{32}$/);
    expect(started.body.otpauthUri).toContain('otpauth://totp/');
    const secret = base32Decode(started.body.secretBase32 as string) as Buffer;
    const confirmCode = totpCodeForStep(secret, totpStep(new Date()));

    const confirmed = await post(`${BASE}/totp/enroll/confirm`, ip).send({
      code: confirmCode,
      enrollToken,
    });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.recoveryCodes).toHaveLength(10);
    expect((confirmed.body as SessionBody).user.role).toBe('admin');
    expect(jar(confirmed).values.get('et_at')).toBeTruthy();
    const recoveryCode = confirmed.body.recoveryCodes[0] as string;

    // The stored secret is ciphertext, not the base32 value.
    const mfaRows = await helper.query<{ enabled: boolean; secret: string }>(
      `SELECT enabled_at IS NOT NULL AS enabled, encode(secret_enc, 'escape') AS secret
         FROM user_mfa WHERE user_id = $1`,
      [admin.id],
    );
    expect(mfaRows[0]?.enabled).toBe(true);
    expect(mfaRows[0]?.secret).not.toContain(started.body.secretBase32);

    // Next login requires TOTP; no cookies until it passes.
    const secondLogin = await login(ip, admin.phone);
    expect(secondLogin.body.mfaRequired).toBe(true);
    expect(secondLogin.headers['set-cookie']).toBeUndefined();
    const mfaToken = secondLogin.body.mfaToken as string;

    // An access token is not an MFA token (refused before the MFA limiter).
    const accessToken = jar(confirmed).values.get('et_at') as string;
    const accessAsMfa = await post(`${BASE}/login/totp`, ip).send({
      mfaToken: accessToken,
      code: confirmCode,
    });
    expect(accessAsMfa.status).toBe(401);
    expect(accessAsMfa.body.code).toBe('MFA_INVALID');

    // The confirm code's step is spent; use the next step's code (inside
    // the ±1 window) so this login is a fresh step.
    const nextCode = totpCodeForStep(secret, totpStep(new Date()) + 1);
    const totpLogin = await post(`${BASE}/login/totp`, ip).send({
      mfaToken,
      code: nextCode,
    });
    expect(totpLogin.status).toBe(200);
    expect(jar(totpLogin).values.get('et_at')).toBeTruthy();

    // Replay of the same code fails.
    const thirdLogin = await login(ip, admin.phone);
    const replay = await post(`${BASE}/login/totp`, ip).send({
      mfaToken: thirdLogin.body.mfaToken,
      code: nextCode,
    });
    expect(replay.status).toBe(401);
    expect(replay.body.code).toBe('MFA_INVALID');

    // A recovery code works once…
    const fourthLogin = await login(ip, admin.phone);
    const recovered = await post(`${BASE}/login/totp`, ip).send({
      mfaToken: fourthLogin.body.mfaToken,
      recoveryCode,
    });
    expect(recovered.status).toBe(200);

    // …and only once. (This is the fifth MFA attempt for this user, inside
    // the 5-per-5-minutes limit: confirm, TOTP, replay, recovery, reuse.)
    const fifthLogin = await login(ip, admin.phone);
    const reusedRecovery = await post(`${BASE}/login/totp`, ip).send({
      mfaToken: fifthLogin.body.mfaToken,
      recoveryCode,
    });
    expect(reusedRecovery.status).toBe(401);
    expect(reusedRecovery.body.code).toBe('MFA_INVALID');

    const audits = await helper.query<{ action: string }>(
      `SELECT action FROM audit_logs WHERE actor_user_id = $1
        AND action IN ('auth.mfa_enrolled', 'auth.recovery_code_used')`,
      [admin.id],
    );
    expect(audits.map((row) => row.action).sort()).toEqual([
      'auth.mfa_enrolled',
      'auth.recovery_code_used',
    ]);
  });

  it('locks after five wrong passwords and unlocks after expiry', async () => {
    const ip = nextIp();
    const owner = await insertConsoleUser('store_owner');

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const res = await login(ip, owner.phone, 'wrong-password');
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('INVALID_CREDENTIALS');
    }

    const rows = await helper.query<{ locked: boolean; count: number }>(
      `SELECT locked_until > now() AS locked, failed_login_count AS count
         FROM users WHERE id = $1`,
      [owner.id],
    );
    expect(rows[0]?.locked).toBe(true);
    expect(rows[0]?.count).toBe(0);

    // Correct password during the lock: same indistinguishable 401.
    const duringLock = await login(ip, owner.phone);
    expect(duringLock.status).toBe(401);
    expect(duringLock.body.code).toBe('INVALID_CREDENTIALS');

    // Expire the lock through the owner connection, as the spec prescribes.
    await ownerPool.query(
      `UPDATE users SET locked_until = now() - interval '1 minute' WHERE id = $1`,
      [owner.id],
    );
    const afterLock = await login(ip, owner.phone);
    expect(afterLock.status).toBe(200);
    expect(jar(afterLock).values.get('et_at')).toBeTruthy();
  });

  it('answers unknown identifier and wrong password identically, both doing Argon2 work', async () => {
    const ip = nextIp();
    const owner = await insertConsoleUser('store_owner');

    // Warm the dummy hash so the first unknown login is not charged for
    // computing it (that would make unknown *slower*, the safe direction,
    // but the assertion below is about both doing real work).
    await login(ip, freshPhone(), 'warmup-password');

    const unknownStart = Date.now();
    const unknown = await login(ip, freshPhone(), 'some-password');
    const unknownMs = Date.now() - unknownStart;

    const wrongStart = Date.now();
    const wrong = await login(ip, owner.phone, 'wrong-password');
    const wrongMs = Date.now() - wrongStart;

    expect(unknown.status).toBe(401);
    expect(wrong.status).toBe(unknown.status);
    expect(Object.keys(wrong.body).sort()).toEqual(Object.keys(unknown.body).sort());
    expect(wrong.body.code).toBe(unknown.body.code);
    expect(wrong.body.messageKey).toBe(unknown.body.messageKey);

    // Loose bound, deliberately: Argon2id at the configured parameters
    // measured ~55ms on this machine; 25ms proves real work happened on
    // both paths without making the suite flaky on faster hardware.
    expect(unknownMs).toBeGreaterThanOrEqual(25);
    expect(wrongMs).toBeGreaterThanOrEqual(25);
  });

  it('requires the CSRF header on cookie-authenticated POSTs, not on bearer ones', async () => {
    const ip = nextIp();
    const owner = await insertConsoleUser('store_owner');
    const loggedIn = await login(ip, owner.phone);
    const cookies = jar(loggedIn);

    const noHeader = await post(`${BASE}/password/change`, ip)
      .set('Cookie', cookieHeader(cookies.values))
      .send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD });
    expect(noHeader.status).toBe(403);
    expect(noHeader.body.code).toBe('CSRF_INVALID');

    const wrongHeader = await post(`${BASE}/logout`, ip)
      .set('Cookie', cookieHeader(cookies.values))
      .set('X-CSRF-Token', 'not-the-csrf-value')
      .send({});
    expect(wrongHeader.status).toBe(403);
    expect(wrongHeader.body.code).toBe('CSRF_INVALID');

    // The same access token as a bearer header needs no CSRF token.
    const bearerChange = await post(`${BASE}/password/change`, ip)
      .set('Authorization', `Bearer ${cookies.values.get('et_at')}`)
      .send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD });
    expect(bearerChange.status).toBe(204);

    // The current session survived the change; logout with CSRF works.
    const loggedOut = await post(`${BASE}/logout`, ip)
      .set('Cookie', cookieHeader(cookies.values))
      .set('X-CSRF-Token', cookies.values.get('et_csrf') as string)
      .send({});
    expect(loggedOut.status).toBe(204);
  });

  it('password reset revokes existing sessions and the old password', async () => {
    const ip = nextIp();
    const owner = await insertConsoleUser('store_owner');
    const loggedIn = await login(ip, owner.phone);
    const cookies = jar(loggedIn);

    await requestOtp(owner.phone, 'reset_password', ip);
    const reset = await post(`${BASE}/password/reset`, ip).send({
      phone: owner.phone,
      code: CODE,
      newPassword: NEW_PASSWORD,
    });
    expect(reset.status).toBe(204);
    for (const line of jar(reset).raw) expect(line).toContain('Max-Age=0');

    const refresh = await post(`${BASE}/refresh`, ip)
      .set('Cookie', cookieHeader(cookies.values))
      .send({});
    expect(refresh.status).toBe(401);

    const logout = await post(`${BASE}/logout`, ip)
      .set('Cookie', cookieHeader(cookies.values))
      .set('X-CSRF-Token', cookies.values.get('et_csrf') as string)
      .send({});
    expect(logout.status).toBe(401);

    expect((await login(ip, owner.phone, PASSWORD)).status).toBe(401);
    expect((await login(ip, owner.phone, NEW_PASSWORD)).status).toBe(200);
  });

  it('password change revokes other sessions and keeps the current one', async () => {
    const ip = nextIp();
    const owner = await insertConsoleUser('store_owner');
    const first = jar(await login(ip, owner.phone));
    const second = jar(await login(ip, owner.phone));

    const changed = await post(`${BASE}/password/change`, ip)
      .set('Cookie', cookieHeader(first.values))
      .set('X-CSRF-Token', first.values.get('et_csrf') as string)
      .send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD });
    expect(changed.status).toBe(204);

    const otherRefresh = await post(`${BASE}/refresh`, ip)
      .set('Cookie', cookieHeader(second.values))
      .send({});
    expect(otherRefresh.status).toBe(401);

    const currentRefresh = await post(`${BASE}/refresh`, ip)
      .set('Cookie', cookieHeader(first.values))
      .send({});
    expect(currentRefresh.status).toBe(200);

    expect((await login(ip, owner.phone, PASSWORD)).status).toBe(401);
    expect((await login(ip, owner.phone, NEW_PASSWORD)).status).toBe(200);
  });

  it('names suspension only after a correct password; customers cannot console-login', async () => {
    const ip = nextIp();
    const suspended = await insertConsoleUser('store_owner', { status: 'suspended' });
    expect((await login(ip, suspended.phone, 'wrong-password')).body.code).toBe(
      'INVALID_CREDENTIALS',
    );
    const correct = await login(ip, suspended.phone);
    expect(correct.status).toBe(403);
    expect(correct.body.code).toBe('ACCOUNT_SUSPENDED');
    expect(correct.headers['set-cookie']).toBeUndefined();

    const customer = await insertConsoleUser('customer');
    const customerLogin = await login(ip, customer.phone);
    expect(customerLogin.status).toBe(401);
    expect(customerLogin.body.code).toBe('INVALID_CREDENTIALS');
  });

  it('a weak-password register is a 422 that does not burn the code; duplicate email is 409', async () => {
    const ip = nextIp();
    const phone = freshPhone();
    const email = `dup-${phone.slice(-6)}@shop.example`;
    await requestOtp(phone, 'signup', ip);

    const weak = await post(`${BASE}/register`, ip).send({
      phone,
      code: CODE,
      fullName: 'Weak Password',
      email,
      channel: 'sms',
      password: 'password123',
    });
    expect(weak.status).toBe(422);
    expect(weak.body.code).toBe('VALIDATION_ERROR');

    const strong = await post(`${BASE}/register`, ip).send({
      phone,
      code: CODE,
      fullName: 'Strong Password',
      email,
      channel: 'sms',
      password: PASSWORD,
    });
    expect(strong.status).toBe(200);
    createdUsers.push((strong.body as SessionBody).user.id);

    const otherPhone = freshPhone();
    await requestOtp(otherPhone, 'signup', ip);
    const duplicate = await post(`${BASE}/register`, ip).send({
      phone: otherPhone,
      code: CODE,
      fullName: 'Duplicate Email',
      email,
      channel: 'sms',
      password: PASSWORD,
    });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.code).toBe('EMAIL_TAKEN');
  });

  it('owner can opt into MFA from a session; the old session is revoked', async () => {
    const ip = nextIp();
    const owner = await insertConsoleUser('store_owner');
    const cookies = jar(await login(ip, owner.phone));

    const started = await post(`${BASE}/totp/enroll/start`, ip)
      .set('Cookie', cookieHeader(cookies.values))
      .set('X-CSRF-Token', cookies.values.get('et_csrf') as string)
      .send({});
    expect(started.status).toBe(200);
    const secret = base32Decode(started.body.secretBase32 as string) as Buffer;

    const confirmed = await post(`${BASE}/totp/enroll/confirm`, ip)
      .set('Cookie', cookieHeader(cookies.values))
      .set('X-CSRF-Token', cookies.values.get('et_csrf') as string)
      .send({ code: totpCodeForStep(secret, totpStep(new Date())) });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.recoveryCodes).toHaveLength(10);

    // The pre-enrollment session family is dead; the new cookies work.
    const oldRefresh = await post(`${BASE}/refresh`, ip)
      .set('Cookie', cookieHeader(cookies.values))
      .send({});
    expect(oldRefresh.status).toBe(401);

    const relogin = await login(ip, owner.phone);
    expect(relogin.body.mfaRequired).toBe(true);
    const totpLogin = await post(`${BASE}/login/totp`, ip).send({
      mfaToken: relogin.body.mfaToken,
      code: totpCodeForStep(secret, totpStep(new Date()) + 1),
    });
    expect(totpLogin.status).toBe(200);
  });

  it('TOTP rotation kills the old recovery codes; the new set works (T3.01)', async () => {
    const ip = nextIp();
    const owner = await insertConsoleUser('store_owner');
    const cookies = jar(await login(ip, owner.phone));

    async function enrollWith(
      jarValues: Map<string, string>,
      startBody: Record<string, unknown> = {},
    ) {
      const started = await post(`${BASE}/totp/enroll/start`, ip)
        .set('Cookie', cookieHeader(jarValues))
        .set('X-CSRF-Token', jarValues.get('et_csrf') as string)
        .send(startBody);
      expect(started.status).toBe(200);
      const secret = base32Decode(started.body.secretBase32 as string) as Buffer;
      const confirmed = await post(`${BASE}/totp/enroll/confirm`, ip)
        .set('Cookie', cookieHeader(jarValues))
        .set('X-CSRF-Token', jarValues.get('et_csrf') as string)
        .send({ code: totpCodeForStep(secret, totpStep(new Date())) });
      expect(confirmed.status).toBe(200);
      expect(confirmed.body.recoveryCodes).toHaveLength(10);
      return { codes: confirmed.body.recoveryCodes as string[], jar: jar(confirmed), secret };
    }

    const first = await enrollWith(cookies.values);

    // A session alone cannot rotate an enabled factor: password plus
    // the current factor are required, and the refusal changes nothing.
    const bare = await post(`${BASE}/totp/enroll/start`, ip)
      .set('Cookie', cookieHeader(first.jar.values))
      .set('X-CSRF-Token', first.jar.values.get('et_csrf') as string)
      .send({});
    expect(bare.status).toBe(401);
    expect(bare.body.code).toBe('INVALID_CREDENTIALS');
    const before = await helper.query<{ secret: string; pending: string | null }>(
      `SELECT encode(secret_enc, 'hex') AS secret,
              encode(pending_secret_enc, 'hex') AS pending
         FROM user_mfa WHERE user_id = $1`,
      [owner.id],
    );
    expect(before[0]?.pending).toBeNull();

    // Rotate from the session the first enrollment issued, proving the
    // password and the current factor (next step: confirm spent this
    // one). The pending secret is stored beside the enabled one; the
    // enabled secret is untouched until confirm swaps it.
    const started = await post(`${BASE}/totp/enroll/start`, ip)
      .set('Cookie', cookieHeader(first.jar.values))
      .set('X-CSRF-Token', first.jar.values.get('et_csrf') as string)
      .send({
        password: PASSWORD,
        code: totpCodeForStep(first.secret, totpStep(new Date()) + 1),
      });
    expect(started.status).toBe(200);
    const midRotation = await helper.query<{ secret: string; pending: string | null }>(
      `SELECT encode(secret_enc, 'hex') AS secret,
              encode(pending_secret_enc, 'hex') AS pending
         FROM user_mfa WHERE user_id = $1`,
      [owner.id],
    );
    expect(midRotation[0]?.secret).toBe(before[0]?.secret);
    expect(midRotation[0]?.pending).not.toBeNull();
    expect(midRotation[0]?.pending).not.toBe(before[0]?.secret);

    const secondSecret = base32Decode(started.body.secretBase32 as string) as Buffer;
    const confirmed = await post(`${BASE}/totp/enroll/confirm`, ip)
      .set('Cookie', cookieHeader(first.jar.values))
      .set('X-CSRF-Token', first.jar.values.get('et_csrf') as string)
      .send({ code: totpCodeForStep(secondSecret, totpStep(new Date())) });
    expect(confirmed.status).toBe(200);
    const second = { codes: confirmed.body.recoveryCodes as string[] };
    expect(second.codes).not.toEqual(first.codes);
    const after = await helper.query<{ secret: string; pending: string | null }>(
      `SELECT encode(secret_enc, 'hex') AS secret,
              encode(pending_secret_enc, 'hex') AS pending
         FROM user_mfa WHERE user_id = $1`,
      [owner.id],
    );
    expect(after[0]?.secret).toBe(midRotation[0]?.pending);
    expect(after[0]?.pending).toBeNull();

    // Exactly one live set remains: the ten new codes, none of the old.
    const live = await helper.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM user_recovery_codes
        WHERE user_id = $1 AND used_at IS NULL`,
      [owner.id],
    );
    expect(live[0]?.n).toBe('10');

    // An old code is refused at login...
    const staleLogin = await login(ip, owner.phone);
    expect(staleLogin.body.mfaRequired).toBe(true);
    const stale = await post(`${BASE}/login/totp`, ip).send({
      mfaToken: staleLogin.body.mfaToken,
      recoveryCode: first.codes[0],
    });
    expect(stale.status).toBe(401);
    expect(stale.body.code).toBe('MFA_INVALID');

    // ...and a new code completes it.
    const freshLogin = await login(ip, owner.phone);
    const fresh = await post(`${BASE}/login/totp`, ip).send({
      mfaToken: freshLogin.body.mfaToken,
      recoveryCode: second.codes[0],
    });
    expect(fresh.status).toBe(200);
  });

  it('refresh without a cookie and logout without auth are refused', async () => {
    const ip = nextIp();
    const refresh = await post(`${BASE}/refresh`, ip).send({});
    expect(refresh.status).toBe(401);
    expect(refresh.body.code).toBe('REFRESH_INVALID');

    const logout = await post(`${BASE}/logout`, ip).send({});
    expect(logout.status).toBe(401);
    expect(logout.body.code).toBe('UNAUTHORIZED');
  });
});
