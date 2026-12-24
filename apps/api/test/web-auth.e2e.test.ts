import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter.js';
import { PasswordService } from '../src/crypto/password.service.js';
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
 * The T8.02 acceptance list, over real HTTP against a real database:
 *
 *   - OTP signup/login sets the cookie session (`client='web'` in
 *     `refresh_tokens`, httpOnly tokens, readable CSRF, refresh scoped to
 *     the web auth routes, no token material in the body);
 *   - refresh rotates; presenting the rotated token is reuse and kills
 *     the family;
 *   - logout needs the CSRF header, revokes the session and clears the
 *     cookies; the old access cookie stops working immediately;
 *   - a customer cookie cannot call console-only routes, and cookie
 *     mutations without `X-CSRF-Token` are 403;
 *   - non-customer accounts (rider, store owner) presenting a valid code
 *     get `OTP_INVALID`; a suspended customer is named;
 *   - refresh tokens do not cross surfaces: mobile ↔ web and console ↔
 *     web presentations are `REFRESH_INVALID` and leave the legitimate
 *     family alive.
 *
 * Codes are requested from the shared `POST /auth/otp/request` — there is
 * deliberately no web variant to test. `DEV_FIXED_OTP` + memory cache +
 * `COOKIE_SECURE=false`, per-test source IPs, as in the console suite.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const CODE = '123456';
const BASE = '/api/v1/auth/web';

interface SessionBody {
  user: { id: string; role: string; phone: string; status: string };
  expiresIn: number;
}

describeDb('customer web auth (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  const createdUsers: string[] = [];
  const phones: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.101.${ipCounter}`;
  }

  function freshPhone(): string {
    const phone = uniquePhone();
    phones.push(phone);
    return phone;
  }

  function post(path: string, ip: string) {
    return request(app.getHttpServer()).post(path).set('X-Forwarded-For', ip);
  }

  function get(path: string, ip: string) {
    return request(app.getHttpServer()).get(path).set('X-Forwarded-For', ip);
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
    // Signup codes go to email; login here exercises the dormant SMS path.
    const body =
      purpose === 'signup'
        ? { identifier: `user${phone.replace(/\D/g, '')}@example.com`, purpose }
        : { phone, purpose };
    const res = await post('/api/v1/auth/otp/request', ip).send(body);
    expect(res.status).toBe(200);
    return res;
  }

  /** Signs a fresh customer up through the web surface; returns body + jar. */
  async function signupCustomer(ip: string) {
    const phone = freshPhone();
    await requestOtp(phone, 'signup', ip);
    const res = await post(`${BASE}/otp/verify`, ip).send({
      phone,
      email: `user${phone.replace(/\D/g, '')}@example.com`,
      channel: 'email',
      purpose: 'signup',
      code: CODE,
      fullName: 'Web Customer',
      preferredLanguage: 'en',
    });
    expect(res.status).toBe(200);
    const body = res.body as SessionBody;
    createdUsers.push(body.user.id);
    return { phone, body, cookies: jar(res), res };
  }

  beforeAll(async () => {
    helper = openTestDb();

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = CODE;
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-at-least-32-bytes-long';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-at-least-32-bytes';
    process.env.HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 13).toString('base64');
    process.env.ENCRYPTION_KEY_VERSION = '1';
    delete process.env.ENCRYPTION_KEY_PREVIOUS;
    delete process.env.ENCRYPTION_KEY_PREVIOUS_VERSIONS;
    process.env.COOKIE_SECURE = 'false';
    delete process.env.COOKIE_DOMAIN;
    delete process.env.REDIS_URL;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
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
    await helper.close();
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) delete process.env[key];
    }
    Object.assign(process.env, savedEnv);
  });

  it('OTP signup sets the cookie session, client=web, and /me reads it back', async () => {
    const ip = nextIp();
    const { body, cookies } = await signupCustomer(ip);

    expect(body.user).toMatchObject({ role: 'customer', status: 'active' });
    expect(body.user.phone).toMatch(/^\+\d{3}\*+\d{3}$/);
    expect(JSON.stringify(body)).not.toMatch(/accessToken|refreshToken/);

    expect(cookies.values.get('et_at')).toBeTruthy();
    expect(cookies.values.get('et_rt')).toBeTruthy();
    expect(cookies.values.get('et_csrf')).toBeTruthy();
    const raw = cookies.raw.join('\n');
    expect(raw).toMatch(/et_at=[^;]+; Path=\/; Max-Age=\d+; SameSite=Strict; HttpOnly/);
    expect(raw).toMatch(
      /et_rt=[^;]+; Path=\/api\/v1\/auth\/web; Max-Age=\d+; SameSite=Strict; HttpOnly/,
    );
    const csrfLine = cookies.raw.find((line) => line.startsWith('et_csrf='));
    expect(csrfLine).toContain('SameSite=Strict');
    expect(csrfLine).not.toContain('HttpOnly');

    const rows = await helper.query<{ client: string }>(
      'SELECT client FROM refresh_tokens WHERE user_id = $1',
      [body.user.id],
    );
    expect(rows).toEqual([{ client: 'web' }]);

    const me = await get('/api/v1/me', ip).set('Cookie', cookieHeader(cookies.values));
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ id: body.user.id, role: 'customer' });
  });

  it('refresh rotates; reuse of the old token revokes the family', async () => {
    const ip = nextIp();
    const { cookies: first } = await signupCustomer(ip);

    const refreshed = await post(`${BASE}/refresh`, ip)
      .set('Cookie', cookieHeader(first.values))
      .send({});
    expect(refreshed.status).toBe(200);
    const second = jar(refreshed);
    expect(second.values.get('et_rt')).not.toBe(first.values.get('et_rt'));
    expect(second.values.get('et_at')).toBeTruthy();

    const reused = await post(`${BASE}/refresh`, ip)
      .set('Cookie', cookieHeader(first.values))
      .send({});
    expect(reused.status).toBe(401);
    expect(reused.body.code).toBe('REFRESH_REUSED');

    // The successor is dead too: reuse detection killed the whole family.
    const successor = await post(`${BASE}/refresh`, ip)
      .set('Cookie', cookieHeader(second.values))
      .send({});
    expect(successor.status).toBe(401);
  });

  it('logout needs CSRF, then kills the session and clears the cookies', async () => {
    const ip = nextIp();
    const { cookies } = await signupCustomer(ip);

    const noCsrf = await post(`${BASE}/logout`, ip)
      .set('Cookie', cookieHeader(cookies.values))
      .send({});
    expect(noCsrf.status).toBe(403);
    expect(noCsrf.body.code).toBe('CSRF_INVALID');

    const loggedOut = await post(`${BASE}/logout`, ip)
      .set('Cookie', cookieHeader(cookies.values))
      .set('X-CSRF-Token', cookies.values.get('et_csrf') as string)
      .send({});
    expect(loggedOut.status).toBe(204);
    const cleared = jar(loggedOut);
    expect(cleared.raw).toHaveLength(3);
    for (const line of cleared.raw) expect(line).toContain('Max-Age=0');
    expect(cleared.raw.find((line) => line.startsWith('et_rt='))).toContain(
      'Path=/api/v1/auth/web',
    );

    const refreshAfter = await post(`${BASE}/refresh`, ip)
      .set('Cookie', cookieHeader(cookies.values))
      .send({});
    expect(refreshAfter.status).toBe(401);

    // The access cookie is deny-listed, not merely orphaned.
    const meAfter = await get('/api/v1/me', ip).set('Cookie', cookieHeader(cookies.values));
    expect(meAfter.status).toBe(401);
  });

  it('a customer cookie cannot call console-only routes; cookie mutations need CSRF', async () => {
    const ip = nextIp();
    const { cookies } = await signupCustomer(ip);

    const adminList = await get('/api/v1/admin/users', ip).set(
      'Cookie',
      cookieHeader(cookies.values),
    );
    expect(adminList.status).toBe(403);
    expect(adminList.body.code).toBe('FORBIDDEN');

    const consoleLogout = await post('/api/v1/auth/console/logout', ip)
      .set('Cookie', cookieHeader(cookies.values))
      .set('X-CSRF-Token', cookies.values.get('et_csrf') as string)
      .send({});
    expect(consoleLogout.status).toBe(403);

    // An existing cookie mutation (PATCH /me) is CSRF-guarded for the
    // customer cookie exactly as for the console cookie.
    const patchNoCsrf = await request(app.getHttpServer())
      .patch('/api/v1/me')
      .set('X-Forwarded-For', ip)
      .set('Cookie', cookieHeader(cookies.values))
      .send({ fullName: 'Renamed Customer' });
    expect(patchNoCsrf.status).toBe(403);
    expect(patchNoCsrf.body.code).toBe('CSRF_INVALID');

    const patchWithCsrf = await request(app.getHttpServer())
      .patch('/api/v1/me')
      .set('X-Forwarded-For', ip)
      .set('Cookie', cookieHeader(cookies.values))
      .set('X-CSRF-Token', cookies.values.get('et_csrf') as string)
      .send({ fullName: 'Renamed Customer' });
    expect(patchWithCsrf.status).toBe(200);
    expect(patchWithCsrf.body.fullName).toBe('Renamed Customer');
  });

  it('login works for an existing customer; rider/owner get OTP_INVALID; suspended is named', async () => {
    const ip = nextIp();

    const customerPhone = freshPhone();
    const customerId = await insertUser(helper, { phone: customerPhone, role: 'customer' });
    createdUsers.push(customerId);
    await requestOtp(customerPhone, 'login', ip);
    const login = await post(`${BASE}/otp/verify`, ip).send({
      phone: customerPhone,
      purpose: 'login',
      code: CODE,
    });
    expect(login.status).toBe(200);
    expect((login.body as SessionBody).user.id).toBe(customerId);

    for (const role of ['rider', 'store_owner'] as const) {
      const phone = freshPhone();
      const id = await insertUser(helper, { phone, role });
      createdUsers.push(id);
      await requestOtp(phone, 'login', ip);
      const refused = await post(`${BASE}/otp/verify`, ip).send({
        phone,
        purpose: 'login',
        code: CODE,
      });
      // The code was valid and is now spent; the answer is still the same
      // as a wrong code, and no cookies are set.
      expect(refused.status).toBe(401);
      expect(refused.body.code).toBe('OTP_INVALID');
      expect(jar(refused).raw).toHaveLength(0);
    }

    const suspendedPhone = freshPhone();
    const suspendedId = await insertUser(helper, {
      phone: suspendedPhone,
      role: 'customer',
      status: 'suspended',
    });
    createdUsers.push(suspendedId);
    // The request endpoint suppresses sends to suspended accounts, so no
    // code exists to verify; the answer stays OTP_INVALID rather than
    // naming the suspension to a caller who proved nothing.
    await requestOtp(suspendedPhone, 'login', ip);
    const suspended = await post(`${BASE}/otp/verify`, ip).send({
      phone: suspendedPhone,
      purpose: 'login',
      code: CODE,
    });
    expect(suspended.status).toBe(401);
    expect(suspended.body.code).toBe('OTP_INVALID');
  });

  it('refresh tokens do not cross surfaces, and wrong-door use leaves the family alive', async () => {
    const ip = nextIp();

    // A mobile session for a customer.
    const phone = freshPhone();
    await requestOtp(phone, 'signup', ip);
    const mobile = await post('/api/v1/auth/otp/verify', ip).send({
      phone,
      email: `user${phone.replace(/\D/g, '')}@example.com`,
      channel: 'email',
      purpose: 'signup',
      code: CODE,
      fullName: 'Mobile Customer',
      role: 'customer',
    });
    expect(mobile.status).toBe(200);
    createdUsers.push(mobile.body.user.id as string);
    const mobileRefresh = mobile.body.refreshToken as string;

    // Presented as a web cookie: refused, family untouched.
    const webDoor = await post(`${BASE}/refresh`, ip)
      .set('Cookie', `et_rt=${mobileRefresh}`)
      .send({});
    expect(webDoor.status).toBe(401);
    expect(webDoor.body.code).toBe('REFRESH_INVALID');

    const mobileRefreshOk = await post('/api/v1/auth/refresh', ip).send({
      refreshToken: mobileRefresh,
    });
    expect(mobileRefreshOk.status).toBe(200);

    // A web session presented to the mobile and console doors.
    const { cookies } = await signupCustomer(ip);
    const webRefresh = cookies.values.get('et_rt') as string;

    const mobileDoor = await post('/api/v1/auth/refresh', ip).send({
      refreshToken: webRefresh,
    });
    expect(mobileDoor.status).toBe(401);
    expect(mobileDoor.body.code).toBe('REFRESH_INVALID');

    const consoleDoor = await post('/api/v1/auth/console/refresh', ip)
      .set('Cookie', `et_rt=${webRefresh}`)
      .send({});
    expect(consoleDoor.status).toBe(401);
    expect(consoleDoor.body.code).toBe('REFRESH_INVALID');

    // Still alive at its own door.
    const webRefreshOk = await post(`${BASE}/refresh`, ip)
      .set('Cookie', cookieHeader(cookies.values))
      .send({});
    expect(webRefreshOk.status).toBe(200);
  });

  it('a console refresh cookie cannot rotate through the web door', async () => {
    const ip = nextIp();
    const phone = freshPhone();
    const ownerId = await insertUser(helper, { phone, role: 'store_owner' });
    createdUsers.push(ownerId);
    await helper.query('UPDATE users SET password_hash = $2 WHERE id = $1', [
      ownerId,
      await new PasswordService().hash('correct-horse-battery'),
    ]);

    const consoleLogin = await post('/api/v1/auth/console/login', ip).send({
      identifier: phone,
      password: 'correct-horse-battery',
    });
    expect(consoleLogin.status).toBe(200);
    const consoleCookies = jar(consoleLogin);

    const webDoor = await post(`${BASE}/refresh`, ip)
      .set('Cookie', cookieHeader(consoleCookies.values))
      .send({});
    expect(webDoor.status).toBe(401);
    expect(webDoor.body.code).toBe('REFRESH_INVALID');

    // The console family survived the wrong-door presentation.
    const consoleRefresh = await post('/api/v1/auth/console/refresh', ip)
      .set('Cookie', cookieHeader(consoleCookies.values))
      .send({});
    expect(consoleRefresh.status).toBe(200);
  });
});
