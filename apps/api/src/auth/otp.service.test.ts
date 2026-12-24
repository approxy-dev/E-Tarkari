import { beforeEach, describe, expect, it } from 'vitest';
import type { AppConfig } from '../config/config.module.js';
import { MemoryCacheStore } from '../cache/memory.store.js';
import { RateLimiterService } from '../cache/rate-limiter.service.js';
import type { DbService } from '../db/db.service.js';
import type { SmsService } from '../sms/sms.service.js';
import type { OtpPurpose, OtpRepository } from './otp.repository.js';
import { OtpService } from './otp.service.js';

/**
 * A fake `OtpRepository` that keeps the state the service reasons about.
 *
 * It mimics the database's *guards* rather than its storage: attempts are capped
 * in the selection, consumption is once-only. That is the contract the service
 * depends on, and the integration suite (`otp.integration.test.ts`) proves the
 * real SQL honours it.
 */
class FakeOtpRepository {
  rows: Array<{
    id: string;
    phone: string;
    email?: string;
    channel?: string;
    purpose: OtpPurpose;
    code_hash: string;
    attempts: number;
    expires_at: Date;
    consumed_at: Date | null;
    created_at: Date;
  }> = [];
  private nextId = 1;

  async replaceActive(input: {
    phone?: string;
    email?: string;
    channel?: string;
    email?: string;
    channel?: string;
    purpose: OtpPurpose;
    codeHash: string;
    ttlSeconds: number;
  }): Promise<{ id: string }> {
    for (const row of this.rows) {
      if (
        (row.channel ?? 'sms') === (input.channel ?? 'sms') &&
        (row.phone === input.phone || (input.email && row.email === input.email)) &&
        row.purpose === input.purpose &&
        !row.consumed_at
      ) {
        row.consumed_at = new Date();
      }
    }
    const id = `otp-${this.nextId++}`;
    this.rows.push({
      id,
      phone: input.phone ?? '',
      email: input.email,
      channel: input.channel,
      purpose: input.purpose,
      code_hash: input.codeHash,
      attempts: 0,
      expires_at: new Date(Date.now() + input.ttlSeconds * 1000),
      consumed_at: null,
      created_at: new Date(),
    });
    return { id };
  }

  async takeAttempt(input: {
    phone?: string;
    email?: string;
    channel?: string;
    email?: string;
    channel?: string;
    purpose: OtpPurpose;
    maxAttempts: number;
  }): Promise<{ id: string; code_hash: string } | null> {
    const candidates = this.rows
      .filter(
        (r) =>
          (r.channel ?? 'sms') === (input.channel ?? 'sms') &&
          (r.phone === input.phone || (input.email && r.email === input.email)) &&
          r.purpose === input.purpose &&
          !r.consumed_at &&
          r.expires_at > new Date() &&
          r.attempts < input.maxAttempts,
      )
      .sort((a, b) => b.created_at.getTime() - a.created_at.getTime());
    const row = candidates[0];
    if (!row) return null;
    row.attempts += 1;
    return { id: row.id, code_hash: row.code_hash };
  }

  async consume(id: string): Promise<boolean> {
    const row = this.rows.find((r) => r.id === id);
    if (!row || row.consumed_at) return false;
    row.consumed_at = new Date();
    return true;
  }

  async invalidate(id: string): Promise<void> {
    const row = this.rows.find((r) => r.id === id);
    if (row && !row.consumed_at) row.consumed_at = new Date();
  }

  async countSince(
    phone: string,
    since: Date,
    purpose?: string,
    channel?: string,
  ): Promise<number> {
    return this.rows.filter(
      (r) =>
        (r.phone === phone || r.email === phone) &&
        (channel === undefined || (r.channel ?? 'sms') === channel) &&
        r.created_at >= since &&
        (purpose === undefined || (r.purpose === purpose && !r.consumed_at)),
    ).length;
  }

  /** Every row the service produced, for assertions. */
  activeFor(phone: string): number {
    return this.rows.filter((r) => r.phone === phone && !r.consumed_at).length;
  }
}

/** A fake SMS service that records what it was asked to send. */
class FakeSms {
  sent: Array<{ phone: string; code: string; purpose: string; language: string }> = [];
  shouldFail: 'budget' | 'provider' | null = null;

  async sendOtp(input: {
    phone: string;
    code: string;
    purpose: string;
    language: string;
  }): Promise<{ sent: true } | { sent: false; reason: 'budget' | 'provider' }> {
    if (this.shouldFail) return { sent: false, reason: this.shouldFail };
    this.sent.push(input);
    return { sent: true };
  }
}

function configStub(overrides: Partial<Record<string, unknown>> = {}): AppConfig {
  return {
    HMAC_KEY: 'a'.repeat(64),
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

const PHONE = '+9779812345678';

interface Harness {
  service: OtpService;
  repo: FakeOtpRepository;
  sms: FakeSms;
  cache: MemoryCacheStore;
  db: { account: { status: string } | null };
  mail: { sent: Array<{ email: string; code: string }> };
  whatsapp: {
    configured: boolean;
    sent: Array<{ phone: string; code: string }>;
    shouldFail: boolean;
  };
}

function build(
  overrides: Partial<Record<string, unknown>> = {},
  cacheOverride?: MemoryCacheStore,
  whatsappConfigured = true,
): Harness {
  const repo = new FakeOtpRepository();
  const sms = new FakeSms();
  const cache = cacheOverride ?? new MemoryCacheStore();
  const db = { account: null as { status: string } | null };
  const config = configStub(overrides);

  const dbStub = {
    // `findAccount` is the only query the service makes directly.
    queryOne: async () => db.account,
    query: async () => [],
  } as unknown as DbService;

  const mail = {
    sent: [] as Array<{ email: string; code: string }>,
    async sendOtp(input: { email: string; code: string }) {
      this.sent.push(input);
      return { sent: true as const };
    },
  };
  const whatsapp = {
    configured: whatsappConfigured,
    sent: [] as Array<{ phone: string; code: string }>,
    shouldFail: false,
    async sendOtp(input: { phone: string; code: string }) {
      if (this.shouldFail) return { sent: false as const, reason: 'provider' as const };
      this.sent.push(input);
      return { sent: true as const };
    },
  };
  const service = new OtpService(
    repo as unknown as OtpRepository,
    dbStub,
    sms as unknown as SmsService,
    new RateLimiterService(cache),
    cache,
    config,
    mail as never,
    whatsapp as never,
  );

  return { service, repo, sms, cache, db, mail, whatsapp };
}

describe('OtpService.request', () => {
  let h: Harness;

  beforeEach(() => {
    h = build();
  });

  it('sends a code for a signup to a phone with no account', async () => {
    const result = await h.service.request({
      phone: '09812345678',
      purpose: 'signup',
      ip: '1.2.3.4',
      language: 'en',
    });

    expect(result).toEqual({ ok: true, resendAfterSeconds: 60 });
    expect(h.sms.sent).toHaveLength(1);
    expect(h.sms.sent[0]?.phone).toBe(PHONE);
    // The development fixed code, so the test can assert the flow end to end.
    expect(h.sms.sent[0]?.code).toBe('123456');
  });

  it('normalizes the phone before it is stored or sent', async () => {
    await h.service.request({
      phone: '098-1234-5678',
      purpose: 'signup',
      ip: '1.2.3.4',
      language: 'en',
    });
    expect(h.repo.rows[0]?.phone).toBe(PHONE);
    expect(h.sms.sent[0]?.phone).toBe(PHONE);
  });

  it('rejects an unparseable phone with a validation error', async () => {
    await expect(
      h.service.request({ phone: '0141234567', purpose: 'signup', ip: '1.2.3.4', language: 'en' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(h.sms.sent).toHaveLength(0);
  });

  it('does not send a login code to a phone with no account', async () => {
    const result = await h.service.request({
      phone: PHONE,
      purpose: 'login',
      ip: '1.2.3.4',
      language: 'en',
    });

    expect(result).toEqual({ ok: true, resendAfterSeconds: 60 });
    expect(h.sms.sent).toHaveLength(0);
    expect(h.repo.rows).toHaveLength(0);
  });

  it('does not send a signup code to a phone that already has an account', async () => {
    h.db.account = { status: 'active' };
    await h.service.request({ phone: PHONE, purpose: 'signup', ip: '1.2.3.4', language: 'en' });
    expect(h.sms.sent).toHaveLength(0);
    expect(h.repo.rows).toHaveLength(0);
  });

  it('returns the identical body whether or not an account exists', async () => {
    // The enumeration test, stated directly: the two calls differ only inside
    // the server.
    const missing = await h.service.request({
      phone: PHONE,
      purpose: 'login',
      ip: '1.2.3.4',
      language: 'en',
    });

    const h2 = build();
    h2.db.account = { status: 'active' };
    const present = await h2.service.request({
      phone: PHONE,
      purpose: 'login',
      ip: '1.2.3.5',
      language: 'en',
    });

    expect(missing).toEqual(present);
    // But exactly one of them sent.
    expect(h.sms.sent).toHaveLength(0);
    expect(h2.sms.sent).toHaveLength(1);
  });

  it('sends nothing to a suspended account, and says the same thing', async () => {
    h.db.account = { status: 'suspended' };
    const result = await h.service.request({
      phone: PHONE,
      purpose: 'login',
      ip: '1.2.3.4',
      language: 'en',
    });
    expect(result).toEqual({ ok: true, resendAfterSeconds: 60 });
    expect(h.sms.sent).toHaveLength(0);
  });

  it('sends nothing to a deactivated account', async () => {
    h.db.account = { status: 'deactivated' };
    await h.service.request({ phone: PHONE, purpose: 'login', ip: '1.2.3.4', language: 'en' });
    expect(h.sms.sent).toHaveLength(0);
  });

  it('suppresses a resend inside the cooldown without killing the live code', async () => {
    h.db.account = { status: 'active' };
    await h.service.request({ phone: PHONE, purpose: 'login', ip: '1.2.3.4', language: 'en' });
    const firstCode = h.repo.rows[0]?.code_hash;

    const second = await h.service.request({
      phone: PHONE,
      purpose: 'login',
      ip: '1.2.3.4',
      language: 'en',
    });

    expect(second).toEqual({ ok: true, resendAfterSeconds: 60 });
    // One message, one row, and the row is still usable.
    expect(h.sms.sent).toHaveLength(1);
    expect(h.repo.rows).toHaveLength(1);
    expect(h.repo.rows[0]?.code_hash).toBe(firstCode);
    expect(h.repo.activeFor(PHONE)).toBe(1);
  });

  it('allows a resend once the cooldown has passed, and invalidates the old code', async () => {
    h.db.account = { status: 'active' };
    await h.service.request({ phone: PHONE, purpose: 'login', ip: '1.2.3.4', language: 'en' });

    // Drop the cooldown the way a clock would: cache entry gone
    // and the issued row older than the cooldown window (the DB
    // check is authoritative since fix 7).
    await h.cache.del(`otp:cd:sms:login:${PHONE}`);
    for (const row of h.repo.rows) row.created_at = new Date(Date.now() - 61_000);

    await h.service.request({ phone: PHONE, purpose: 'login', ip: '1.2.3.4', language: 'en' });

    expect(h.sms.sent).toHaveLength(2);
    expect(h.repo.rows).toHaveLength(2);
    // Exactly one is live.
    expect(h.repo.activeFor(PHONE)).toBe(1);
  });

  it('does not consume the old code on a cooldown hit', async () => {
    h.db.account = { status: 'active' };
    await h.service.request({ phone: PHONE, purpose: 'login', ip: '1.2.3.4', language: 'en' });
    await h.service.request({ phone: PHONE, purpose: 'login', ip: '1.2.3.4', language: 'en' });

    // The code from the first request still verifies.
    await expect(
      h.service.verify({ phone: PHONE, purpose: 'login', code: '123456' }),
    ).resolves.toEqual({ ok: true });
  });

  it('keys the cooldown by purpose, so a login and a reset do not block each other', async () => {
    h.db.account = { status: 'active' };
    await h.service.request({ phone: PHONE, purpose: 'login', ip: '1.2.3.4', language: 'en' });
    await h.service.request({
      phone: PHONE,
      purpose: 'reset_password',
      ip: '1.2.3.4',
      language: 'en',
    });
    expect(h.sms.sent).toHaveLength(2);
  });

  it('invalidates the code when the provider fails', async () => {
    h.db.account = { status: 'active' };
    h.sms.shouldFail = 'provider';

    const result = await h.service.request({
      phone: PHONE,
      purpose: 'login',
      ip: '1.2.3.4',
      language: 'en',
    });

    // Same answer as a success.
    expect(result).toEqual({ ok: true, resendAfterSeconds: 60 });
    // But the row is dead, so a guessed code cannot be used.
    expect(h.repo.activeFor(PHONE)).toBe(0);
    await expect(
      h.service.verify({ phone: PHONE, purpose: 'login', code: '123456' }),
    ).rejects.toMatchObject({ code: 'OTP_INVALID' });
  });

  it('invalidates the code when the budget is exhausted', async () => {
    h.db.account = { status: 'active' };
    h.sms.shouldFail = 'budget';
    await h.service.request({ phone: PHONE, purpose: 'login', ip: '1.2.3.4', language: 'en' });
    expect(h.repo.activeFor(PHONE)).toBe(0);
  });

  it('enforces the per-phone daily cap and reports a retry time', async () => {
    const tight = build({ OTP_DAILY_CAP_PER_PHONE: 2 });
    tight.db.account = { status: 'active' };

    for (let i = 0; i < 2; i += 1) {
      await tight.service.request({
        phone: PHONE,
        purpose: 'login',
        ip: `10.0.0.${i}`,
        language: 'en',
      });
      await tight.cache.del(`otp:cd:sms:login:${PHONE}`);
      for (const row of tight.repo.rows) row.created_at = new Date(Date.now() - 61_000);
    }

    const error = await tight.service
      .request({ phone: PHONE, purpose: 'login', ip: '10.0.0.9', language: 'en' })
      .catch((e: { code: string; params?: { retryAfterSeconds?: number } }) => e);

    expect(error.code).toBe('RATE_LIMITED');
    expect(error.params?.retryAfterSeconds).toBeGreaterThan(0);
    expect(tight.sms.sent).toHaveLength(2);
  });

  it('enforces the per-IP daily cap', async () => {
    const tight = build({ OTP_DAILY_CAP_PER_IP: 2 });
    tight.db.account = { status: 'active' };

    for (const phone of ['+9779811111111', '+9779822222222']) {
      await tight.service.request({ phone, purpose: 'login', ip: '10.0.0.1', language: 'en' });
    }

    const error = await tight.service
      .request({
        phone: '+9779833333333',
        purpose: 'login',
        ip: '10.0.0.1',
        language: 'en',
      })
      .catch((e: { code: string }) => e);

    expect(error.code).toBe('RATE_LIMITED');
    expect(tight.sms.sent).toHaveLength(2);
  });

  it('does not share a per-IP counter between two IPs', async () => {
    const tight = build({ OTP_DAILY_CAP_PER_IP: 1 });
    tight.db.account = { status: 'active' };

    await tight.service.request({
      phone: '+9779811111111',
      purpose: 'login',
      ip: '10.0.0.1',
      language: 'en',
    });
    await expect(
      tight.service.request({
        phone: '+9779822222222',
        purpose: 'login',
        ip: '10.0.0.2',
        language: 'en',
      }),
    ).resolves.toEqual({ ok: true, resendAfterSeconds: 60 });
  });

  it('passes the requested language to the SMS layer', async () => {
    h.db.account = { status: 'active' };
    await h.service.request({ phone: PHONE, purpose: 'login', ip: '1.2.3.4', language: 'ne' });
    expect(h.sms.sent[0]?.language).toBe('ne');
  });

  it('generates a random code when no fixed one is configured', async () => {
    const random = build({ DEV_FIXED_OTP: undefined });
    random.db.account = { status: 'active' };
    await random.service.request({
      phone: PHONE,
      purpose: 'login',
      ip: '1.2.3.4',
      language: 'en',
    });
    const code = random.sms.sent[0]?.code ?? '';
    expect(code).toMatch(/^[0-9]{6}$/);
    expect(code).not.toBe('123456');
  });

  it('refuses the fixed code in production even if it is set', async () => {
    // Config validation rejects this combination, so this is belt-and-braces.
    const prod = build({ NODE_ENV: 'production', DEV_FIXED_OTP: '123456' });
    prod.db.account = { status: 'active' };
    await prod.service.request({ phone: PHONE, purpose: 'login', ip: '1.2.3.4', language: 'en' });
    expect(prod.sms.sent[0]?.code).not.toBe('123456');
  });
});

describe('OtpService.verify', () => {
  let h: Harness;

  beforeEach(() => {
    h = build();
    h.db.account = { status: 'active' };
  });

  it('accepts the correct code', async () => {
    await h.service.request({ phone: PHONE, purpose: 'login', ip: '1.2.3.4', language: 'en' });
    await expect(
      h.service.verify({ phone: PHONE, purpose: 'login', code: '123456' }),
    ).resolves.toEqual({ ok: true });
  });

  it('accepts the phone in any accepted form', async () => {
    await h.service.request({ phone: PHONE, purpose: 'login', ip: '1.2.3.4', language: 'en' });
    await expect(
      h.service.verify({ phone: '09812345678', purpose: 'login', code: '123456' }),
    ).resolves.toEqual({ ok: true });
  });

  it('rejects a wrong code', async () => {
    await h.service.request({ phone: PHONE, purpose: 'login', ip: '1.2.3.4', language: 'en' });
    await expect(
      h.service.verify({ phone: PHONE, purpose: 'login', code: '000000' }),
    ).rejects.toMatchObject({ code: 'OTP_INVALID' });
  });

  it('rejects a code issued for a different purpose', async () => {
    await h.service.request({ phone: PHONE, purpose: 'login', ip: '1.2.3.4', language: 'en' });
    await expect(
      h.service.verify({ phone: PHONE, purpose: 'reset_password', code: '123456' }),
    ).rejects.toMatchObject({ code: 'OTP_INVALID' });
  });

  it('rejects a code issued to a different phone', async () => {
    await h.service.request({ phone: PHONE, purpose: 'login', ip: '1.2.3.4', language: 'en' });
    await expect(
      h.service.verify({ phone: '+9779811111111', purpose: 'login', code: '123456' }),
    ).rejects.toMatchObject({ code: 'OTP_INVALID' });
  });

  it('spends an attempt even when the code is wrong', async () => {
    await h.service.request({ phone: PHONE, purpose: 'login', ip: '1.2.3.4', language: 'en' });
    await h.service
      .verify({ phone: PHONE, purpose: 'login', code: '000000' })
      .catch(() => undefined);
    expect(h.repo.rows[0]?.attempts).toBe(1);
  });

  it('locks the code after the configured attempts, so the correct code then fails', async () => {
    const tight = build({ OTP_MAX_VERIFY_ATTEMPTS: 5 });
    tight.db.account = { status: 'active' };
    await tight.service.request({ phone: PHONE, purpose: 'login', ip: '1.2.3.4', language: 'en' });

    for (let i = 0; i < 5; i += 1) {
      await tight.service
        .verify({ phone: PHONE, purpose: 'login', code: '000000' })
        .catch(() => undefined);
    }

    // The sixth attempt, with the *correct* code, is refused: the row is no
    // longer selectable.
    await expect(
      tight.service.verify({ phone: PHONE, purpose: 'login', code: '123456' }),
    ).rejects.toMatchObject({ code: 'OTP_INVALID' });
  });

  it('rejects an expired code', async () => {
    await h.service.request({ phone: PHONE, purpose: 'login', ip: '1.2.3.4', language: 'en' });
    // Move the stored expiry into the past: the fake mirrors the SQL condition.
    const row = h.repo.rows[0];
    if (row) row.expires_at = new Date(Date.now() - 1000);

    await expect(
      h.service.verify({ phone: PHONE, purpose: 'login', code: '123456' }),
    ).rejects.toMatchObject({ code: 'OTP_INVALID' });
  });

  it('cannot be used twice', async () => {
    await h.service.request({ phone: PHONE, purpose: 'login', ip: '1.2.3.4', language: 'en' });
    await h.service.verify({ phone: PHONE, purpose: 'login', code: '123456' });
    await expect(
      h.service.verify({ phone: PHONE, purpose: 'login', code: '123456' }),
    ).rejects.toMatchObject({ code: 'OTP_INVALID' });
  });

  it('gives the same answer for every failure mode', async () => {
    // Absent, expired and wrong all produce one code, so a caller cannot tell
    // which situation they are in.
    const absent = await h.service
      .verify({ phone: PHONE, purpose: 'login', code: '123456' })
      .catch((e: { code: string }) => e.code);

    await h.service.request({ phone: PHONE, purpose: 'login', ip: '1.2.3.4', language: 'en' });
    const wrong = await h.service
      .verify({ phone: PHONE, purpose: 'login', code: '000000' })
      .catch((e: { code: string }) => e.code);

    expect(absent).toBe('OTP_INVALID');
    expect(wrong).toBe('OTP_INVALID');
    expect(absent).toBe(wrong);
  });

  it('rejects an unparseable phone with the same code as a wrong guess', async () => {
    await expect(
      h.service.verify({ phone: '0141234567', purpose: 'login', code: '123456' }),
    ).rejects.toMatchObject({ code: 'OTP_INVALID' });
  });

  it('rate-limits attempts per phone', async () => {
    await h.service.request({ phone: PHONE, purpose: 'login', ip: '1.2.3.4', language: 'en' });
    // The limiter allows 10 in 15 minutes; the 11th is refused before it costs
    // an attempt.
    for (let i = 0; i < 10; i += 1) {
      await h.service
        .verify({ phone: PHONE, purpose: 'login', code: '000000' })
        .catch(() => undefined);
    }
    const error = await h.service
      .verify({ phone: PHONE, purpose: 'login', code: '123456' })
      .catch((e: { code: string }) => e);
    expect(error.code).toBe('RATE_LIMITED');
  });

  it('clears the cooldown on success, so a new request is not blocked', async () => {
    await h.service.request({ phone: PHONE, purpose: 'login', ip: '1.2.3.4', language: 'en' });
    await h.service.verify({ phone: PHONE, purpose: 'login', code: '123456' });
    expect(await h.cache.get(`otp:cd:sms:login:${PHONE}`)).toBeNull();
  });
});

describe('OtpService with the cache down (T11.02, fail-closed fix 7)', () => {
  // Credential/SMS-cost paths fail closed: the per-IP daily cap and
  // the verify limiter refuse (429, account-blind) and the SMS
  // budget suppresses sends, while the cooldown is DB-authoritative
  // and the uniform request response never becomes a 500 or an
  // enumeration oracle.
  function failingCache(): MemoryCacheStore {
    const cache = new MemoryCacheStore();
    const down = async (): Promise<never> => {
      throw new Error('connect ECONNREFUSED');
    };
    cache.get = down;
    cache.set = down;
    cache.del = down;
    cache.incrWithTtl = down;
    return cache;
  }

  it('request is refused by the fail-closed per-IP cap, sending nothing', async () => {
    const h = build({}, failingCache());
    await expect(
      h.service.request({ phone: PHONE, purpose: 'signup', ip: '1.2.3.4', language: 'en' }),
    ).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(h.sms.sent).toHaveLength(0);
  });

  it('verify is refused by the fail-closed limiter, not answered OTP_INVALID', async () => {
    const h = build({}, failingCache());
    await expect(
      h.service.verify({ phone: PHONE, purpose: 'signup', code: '123456' }),
    ).rejects.toMatchObject({ code: 'RATE_LIMITED' });
  });

  it('a correct verify still succeeds (cooldown clear is best-effort)', async () => {
    const cache = new MemoryCacheStore();
    const h = build({}, cache);
    await h.service.request({ phone: PHONE, purpose: 'signup', ip: '1.2.3.4', language: 'en' });
    cache.del = async () => {
      throw new Error('connect ECONNREFUSED');
    };
    await expect(
      h.service.verify({ phone: PHONE, purpose: 'signup', code: '123456' }),
    ).resolves.toEqual({ ok: true });
  });
});

describe('cooldown after successful verify (e2e regression)', () => {
  it('a consumed code does not block a fresh request inside the window', async () => {
    const h = build();
    h.db.account = { status: 'active' };
    await h.service.request({ phone: PHONE, purpose: 'login', ip: '1.2.3.4', language: 'en' });
    await expect(
      h.service.verify({ phone: PHONE, purpose: 'login', code: '123456' }),
    ).resolves.toEqual({ ok: true });
    // Cache cooldown is cleared on verify; the DB-authoritative
    // check must agree (consumed rows do not count).
    await h.service.request({ phone: PHONE, purpose: 'login', ip: '1.2.3.4', language: 'en' });
    expect(h.sms.sent).toHaveLength(2);
  });
});

describe('OtpService email channel', () => {
  it('sends and verifies an email code for signup', async () => {
    const h = build();
    await h.service.request({
      email: 'User@Example.com',
      channel: 'email',
      purpose: 'signup',
      ip: '1.2.3.4',
      language: 'en',
    });
    expect(h.mail.sent).toHaveLength(1);
    expect(h.mail.sent[0]?.email).toBe('user@example.com');
    await expect(
      h.service.verify({
        email: 'user@example.com',
        channel: 'email',
        purpose: 'signup',
        code: '123456',
      }),
    ).resolves.toEqual({ ok: true });
  });

  it('refuses SMS channel when SMS verification is disabled', async () => {
    const h = build({ SMS_VERIFICATION_ENABLED: false, EMAIL_VERIFICATION_ENABLED: true });
    await expect(
      h.service.request({
        phone: PHONE,
        channel: 'sms',
        purpose: 'login',
        ip: '1.2.3.4',
        language: 'en',
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(h.sms.sent).toHaveLength(0);
  });

  it('rejects a malformed email without sending', async () => {
    const h = build();
    await expect(
      h.service.request({
        email: 'nope',
        channel: 'email',
        purpose: 'login',
        ip: '1.2.3.4',
        language: 'en',
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(h.mail.sent).toHaveLength(0);
  });
});

describe('OtpService whatsapp channel (single identifier)', () => {
  it('sends a phone identifier by WhatsApp and verifies it', async () => {
    const h = build();
    const result = await h.service.request({
      identifier: '09812345678',
      purpose: 'signup',
      ip: '1.2.3.4',
      language: 'en',
    });
    expect(result).toEqual({ ok: true, resendAfterSeconds: 60 });
    expect(h.whatsapp.sent).toHaveLength(1);
    expect(h.whatsapp.sent[0]?.phone).toBe(PHONE);
    expect(h.sms.sent).toHaveLength(0);
    expect(h.repo.rows[0]?.channel).toBe('whatsapp');
    expect(h.repo.rows[0]?.phone).toBe(PHONE);

    await expect(
      h.service.verify({ identifier: PHONE, purpose: 'signup', code: '123456' }),
    ).resolves.toEqual({ ok: true });
  });

  it('sends an email identifier by email', async () => {
    const h = build();
    await h.service.request({
      identifier: 'User@Example.com',
      purpose: 'signup',
      ip: '1.2.3.4',
      language: 'en',
    });
    expect(h.mail.sent).toHaveLength(1);
    expect(h.whatsapp.sent).toHaveLength(0);
    await expect(
      h.service.verify({ identifier: 'user@example.com', purpose: 'signup', code: '123456' }),
    ).resolves.toEqual({ ok: true });
  });

  it('refuses a phone identifier as not_available when WhatsApp is unconfigured', async () => {
    const h = build({}, undefined, false);
    await expect(
      h.service.request({
        identifier: PHONE,
        purpose: 'login',
        ip: '1.2.3.4',
        language: 'en',
      }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      params: { fields: [{ field: 'channel', rule: 'not_available' }] },
    });
    expect(h.whatsapp.sent).toHaveLength(0);
    expect(h.repo.rows).toHaveLength(0);
    // Verify on the unconfigured channel is the uniform OTP_INVALID.
    await expect(
      h.service.verify({ identifier: PHONE, purpose: 'login', code: '123456' }),
    ).rejects.toMatchObject({ code: 'OTP_INVALID' });
  });

  it('a WhatsApp code does not verify on the SMS channel for the same phone', async () => {
    const h = build({ SMS_VERIFICATION_ENABLED: true });
    await h.service.request({
      identifier: PHONE,
      purpose: 'signup',
      ip: '1.2.3.4',
      language: 'en',
    });
    expect(h.whatsapp.sent).toHaveLength(1);
    // Same digits, wrong channel: channel-scoped row + prefixed hash.
    await expect(
      h.service.verify({ phone: PHONE, channel: 'sms', purpose: 'signup', code: '123456' }),
    ).rejects.toMatchObject({ code: 'OTP_INVALID' });
    // And the WhatsApp verify still works afterwards.
    await expect(
      h.service.verify({ identifier: PHONE, purpose: 'signup', code: '123456' }),
    ).resolves.toEqual({ ok: true });
  });

  it('suppresses a WhatsApp signup code when the phone already has an account', async () => {
    const h = build();
    h.db.account = { status: 'active' };
    const result = await h.service.request({
      identifier: PHONE,
      purpose: 'signup',
      ip: '1.2.3.4',
      language: 'en',
    });
    expect(result).toEqual({ ok: true, resendAfterSeconds: 60 });
    expect(h.whatsapp.sent).toHaveLength(0);
    expect(h.repo.rows).toHaveLength(0);
  });

  it('invalidates the row when WhatsApp delivery fails, same body', async () => {
    const h = build();
    h.whatsapp.shouldFail = true;
    const result = await h.service.request({
      identifier: PHONE,
      purpose: 'signup',
      ip: '1.2.3.4',
      language: 'en',
    });
    expect(result).toEqual({ ok: true, resendAfterSeconds: 60 });
    expect(h.repo.rows[0]?.consumed_at).not.toBeNull();
    await expect(
      h.service.verify({ identifier: PHONE, purpose: 'signup', code: '123456' }),
    ).rejects.toMatchObject({ code: 'OTP_INVALID' });
  });
});
