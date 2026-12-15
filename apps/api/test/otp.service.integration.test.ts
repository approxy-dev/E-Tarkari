import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService } from '../src/db/db.service.js';
import { MemoryCacheStore } from '../src/cache/memory.store.js';
import { RateLimiterService } from '../src/cache/rate-limiter.service.js';
import { OtpRepository } from '../src/auth/otp.repository.js';
import { OtpService } from '../src/auth/otp.service.js';
import type { AppConfig } from '../src/config/config.module.js';
import type { SmsService } from '../src/sms/sms.service.js';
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
 * The spec's T2.10 acceptance list, run end to end against a real database.
 *
 * Each `it` below maps to one bullet:
 *
 *   - request → verify happy path with the test outbox
 *   - wrong code 5 times → even the correct code now fails
 *   - expired code fails (short TTL override, no sleeping)
 *   - two parallel verifies: exactly one succeeds
 *   - `login` for an unknown phone returns the same body and sends nothing
 *   - resend inside the cooldown does not create a second row
 *   - daily phone/IP caps return 429
 *
 * The service is constructed directly rather than through Nest: this is about
 * the service's behaviour against real SQL, and the module graph is already
 * covered by `sms.module.test.ts` and `module-graph.test.ts`.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

function configFor(overrides: Partial<Record<string, unknown>> = {}): AppConfig {
  return {
    DATABASE_URL: testDatabaseUrl,
    DB_POOL_MAX: 6,
    DB_SSL: false,
    DB_STATEMENT_TIMEOUT_MS: 10_000,
    DB_IDLE_TX_TIMEOUT_MS: 15_000,
    HMAC_KEY: 'b'.repeat(64),
    OTP_TTL_SECONDS: 300,
    OTP_RESEND_COOLDOWN_SECONDS: 60,
    OTP_MAX_VERIFY_ATTEMPTS: 5,
    OTP_DAILY_CAP_PER_PHONE: 10,
    OTP_DAILY_CAP_PER_IP: 30,
    DEV_FIXED_OTP: '123456',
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

/** Records what the service asked to send, so a test can read the code. */
class RecordingSms {
  sent: Array<{ phone: string; code: string; purpose: string; language: string }> = [];
  fail = false;

  async sendOtp(input: {
    phone: string;
    code: string;
    purpose: string;
    language: string;
  }): Promise<{ sent: true } | { sent: false; reason: 'provider' }> {
    if (this.fail) return { sent: false, reason: 'provider' };
    this.sent.push(input);
    return { sent: true };
  }
}

describeDb('OtpService (integration)', () => {
  let db: DbService;
  let helper: TestDb;
  let repo: OtpRepository;
  const createdUsers: string[] = [];
  const phones: string[] = [];

  function freshPhone(): string {
    const phone = uniquePhone();
    phones.push(phone);
    return phone;
  }

  function buildService(overrides: Partial<Record<string, unknown>> = {}) {
    const sms = new RecordingSms();
    const cache = new MemoryCacheStore();
    const config = configFor(overrides);
    const service = new OtpService(
      repo,
      db,
      sms as unknown as SmsService,
      new RateLimiterService(cache),
      cache,
      config,
    );
    return { service, sms, cache };
  }

  beforeAll(() => {
    helper = openTestDb();
    db = new DbService(configFor() as unknown as ConstructorParameters<typeof DbService>[0]);
    repo = new OtpRepository(db);
  });

  afterAll(async () => {
    for (const phone of phones) {
      await helper.query('DELETE FROM otp_codes WHERE phone = $1', [phone]);
    }
    await releaseUsers(helper, createdUsers);
    await db.onApplicationShutdown();
    await helper.close();
  });

  it('requests and verifies a code, end to end', async () => {
    const phone = freshPhone();
    const { service, sms } = buildService();

    const requested = await service.request({
      phone,
      purpose: 'signup',
      ip: '203.0.113.10',
      language: 'en',
    });
    expect(requested).toEqual({ ok: true, resendAfterSeconds: 60 });

    // The code is only readable from the recording outbox, never from the API.
    const code = sms.sent[0]?.code;
    expect(code).toBe('123456');

    await expect(service.verify({ phone, purpose: 'signup', code: code! })).resolves.toEqual({
      ok: true,
    });
  });

  it('refuses the correct code after five wrong ones', async () => {
    const phone = freshPhone();
    const { service } = buildService();
    await service.request({ phone, purpose: 'signup', ip: '203.0.113.11', language: 'en' });

    for (let i = 0; i < 5; i += 1) {
      await expect(
        service.verify({ phone, purpose: 'signup', code: '000000' }),
      ).rejects.toMatchObject({ code: 'OTP_INVALID' });
    }

    // The sixth attempt carries the right code and still fails: the row is out
    // of attempts, and the answer is identical to a wrong guess.
    await expect(
      service.verify({ phone, purpose: 'signup', code: '123456' }),
    ).rejects.toMatchObject({ code: 'OTP_INVALID' });
  });

  it('refuses an expired code', async () => {
    const phone = freshPhone();
    // A one-second TTL, then the expiry is moved into the past. Sleeping for a
    // real expiry would make the suite slow and flaky; moving the row tests the
    // same `expires_at > now()` condition the query uses.
    const { service } = buildService({ OTP_TTL_SECONDS: 1 });
    await service.request({ phone, purpose: 'signup', ip: '203.0.113.12', language: 'en' });

    await helper.query(
      `UPDATE otp_codes
          SET expires_at = now() - interval '1 second'
        WHERE phone = $1 AND consumed_at IS NULL`,
      [phone],
    );

    await expect(
      service.verify({ phone, purpose: 'signup', code: '123456' }),
    ).rejects.toMatchObject({ code: 'OTP_INVALID' });
  });

  it('lets exactly one of two parallel verifies succeed', async () => {
    const phone = freshPhone();
    const { service } = buildService();
    await service.request({ phone, purpose: 'signup', ip: '203.0.113.13', language: 'en' });

    const results = await Promise.allSettled([
      service.verify({ phone, purpose: 'signup', code: '123456' }),
      service.verify({ phone, purpose: 'signup', code: '123456' }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    expect(fulfilled).toHaveLength(1);
    // The loser gets OTP_INVALID, not a second session.
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(rejected).toHaveLength(1);
    for (const r of rejected) {
      expect((r as PromiseRejectedResult).reason).toMatchObject({ code: 'OTP_INVALID' });
    }
  });

  it('answers a login request for an unknown phone exactly like a known one, and sends nothing', async () => {
    const known = freshPhone();
    const unknown = freshPhone();
    const userId = await insertUser(helper, { phone: known });
    createdUsers.push(userId);

    const a = buildService();
    const b = buildService();

    const forKnown = await a.service.request({
      phone: known,
      purpose: 'login',
      ip: '203.0.113.14',
      language: 'en',
    });
    const forUnknown = await b.service.request({
      phone: unknown,
      purpose: 'login',
      ip: '203.0.113.15',
      language: 'en',
    });

    // Byte-for-byte the same body.
    expect(forUnknown).toEqual(forKnown);
    // But only the known phone got a message and a row.
    expect(a.sms.sent).toHaveLength(1);
    expect(b.sms.sent).toHaveLength(0);

    const unknownRows = await helper.query('SELECT id FROM otp_codes WHERE phone = $1', [unknown]);
    expect(unknownRows).toHaveLength(0);
  });

  it('does not create a second row on a resend inside the cooldown', async () => {
    const phone = freshPhone();
    const userId = await insertUser(helper, { phone });
    createdUsers.push(userId);
    const { service, sms } = buildService();

    await service.request({ phone, purpose: 'login', ip: '203.0.113.16', language: 'en' });
    const second = await service.request({
      phone,
      purpose: 'login',
      ip: '203.0.113.16',
      language: 'en',
    });

    expect(second).toEqual({ ok: true, resendAfterSeconds: 60 });
    expect(sms.sent).toHaveLength(1);

    const rows = await helper.query('SELECT id FROM otp_codes WHERE phone = $1', [phone]);
    expect(rows).toHaveLength(1);

    // And the code from the first request still works.
    await expect(service.verify({ phone, purpose: 'login', code: '123456' })).resolves.toEqual({
      ok: true,
    });
  });

  it('returns 429 once the per-phone daily cap is reached', async () => {
    const phone = freshPhone();
    const userId = await insertUser(helper, { phone });
    createdUsers.push(userId);
    // Cooldown 0: the DB-authoritative cooldown (fix 7) suppresses a
    // resend inside the window even when the cache key is cleared, so
    // clearing cache alone no longer reaches the cap check.
    const { service } = buildService({
      OTP_DAILY_CAP_PER_PHONE: 2,
      OTP_RESEND_COOLDOWN_SECONDS: 0,
    });

    for (let i = 0; i < 2; i += 1) {
      await service.request({ phone, purpose: 'login', ip: `203.0.113.${20 + i}`, language: 'en' });
    }

    const error = await service
      .request({ phone, purpose: 'login', ip: '203.0.113.29', language: 'en' })
      .catch((e: { code: string; params?: { retryAfterSeconds?: number } }) => e);

    expect(error.code).toBe('RATE_LIMITED');
    expect(error.params?.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('returns 429 once the per-IP daily cap is reached, across different phones', async () => {
    const first = freshPhone();
    const second = freshPhone();
    const third = freshPhone();
    for (const phone of [first, second]) {
      createdUsers.push(await insertUser(helper, { phone }));
    }
    const { service } = buildService({ OTP_DAILY_CAP_PER_IP: 2, OTP_DAILY_CAP_PER_PHONE: 10 });

    await service.request({ phone: first, purpose: 'login', ip: '203.0.113.40', language: 'en' });
    await service.request({ phone: second, purpose: 'login', ip: '203.0.113.40', language: 'en' });

    const error = await service
      .request({ phone: third, purpose: 'signup', ip: '203.0.113.40', language: 'en' })
      .catch((e: { code: string }) => e);
    expect(error.code).toBe('RATE_LIMITED');
  });

  it('invalidates the row when the provider fails, so a guessed code cannot be used', async () => {
    const phone = freshPhone();
    const { service, sms } = buildService();
    sms.fail = true;

    const result = await service.request({
      phone,
      purpose: 'signup',
      ip: '203.0.113.50',
      language: 'en',
    });
    // Same answer as success.
    expect(result).toEqual({ ok: true, resendAfterSeconds: 60 });

    const live = await helper.query(
      'SELECT id FROM otp_codes WHERE phone = $1 AND consumed_at IS NULL',
      [phone],
    );
    expect(live).toHaveLength(0);

    await expect(
      service.verify({ phone, purpose: 'signup', code: '123456' }),
    ).rejects.toMatchObject({ code: 'OTP_INVALID' });
  });

  it('keeps a code usable when the player retries after a cooldown cleared', async () => {
    const phone = freshPhone();
    const userId = await insertUser(helper, { phone });
    createdUsers.push(userId);
    const { service, cache } = buildService();

    await service.request({ phone, purpose: 'login', ip: '203.0.113.60', language: 'en' });
    await cache.del(`otp:cd:login:${phone}`);
    await service.request({ phone, purpose: 'login', ip: '203.0.113.60', language: 'en' });

    // Exactly one live row after two sends, because the second invalidated the
    // first.
    const live = await helper.query(
      'SELECT id FROM otp_codes WHERE phone = $1 AND consumed_at IS NULL',
      [phone],
    );
    expect(live).toHaveLength(1);

    // And verification works.
    await expect(service.verify({ phone, purpose: 'login', code: '123456' })).resolves.toEqual({
      ok: true,
    });
  });

  it('does not send a signup code to an existing account', async () => {
    const phone = freshPhone();
    createdUsers.push(await insertUser(helper, { phone }));
    const { service, sms } = buildService();

    const result = await service.request({
      phone,
      purpose: 'signup',
      ip: '203.0.113.70',
      language: 'en',
    });
    expect(result).toEqual({ ok: true, resendAfterSeconds: 60 });
    expect(sms.sent).toHaveLength(0);
  });

  it('does not send a login code to a suspended account', async () => {
    const phone = freshPhone();
    createdUsers.push(await insertUser(helper, { phone, status: 'suspended' }));
    const { service, sms } = buildService();

    const result = await service.request({
      phone,
      purpose: 'login',
      ip: '203.0.113.71',
      language: 'en',
    });
    expect(result).toEqual({ ok: true, resendAfterSeconds: 60 });
    expect(sms.sent).toHaveLength(0);
  });

  it('ignores a soft-deleted account, so it can be re-registered', async () => {
    // `uq_users_phone` is partial on `deleted_at IS NULL`, and `findAccount`
    // filters deleted rows. A signup for a released number must therefore send.
    const phone = freshPhone();
    const id = await insertUser(helper, { phone });
    await releaseUsers(helper, [id]);

    const { service, sms } = buildService();
    const result = await service.request({
      phone,
      purpose: 'signup',
      ip: '203.0.113.72',
      language: 'en',
    });
    expect(result).toEqual({ ok: true, resendAfterSeconds: 60 });
    expect(sms.sent).toHaveLength(1);
  });
});
