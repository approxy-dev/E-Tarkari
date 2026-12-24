import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { AppConfig } from '../config/config.module.js';
import { CACHE_STORE, type CacheStore } from '../cache/cache-store.js';
import { RateLimiterService } from '../cache/rate-limiter.service.js';
import { Errors } from '../common/errors/app-error.js';
import { DbService } from '../db/db.service.js';
import { hmacSha256Hex, timingSafeEqualHex } from '../crypto/hex.js';
import { randomDigits } from '../crypto/random.js';
import { maskPhone } from '../sms/console-sms.provider.js';
import { SmsService } from '../sms/sms.service.js';
import { MailService, maskEmail } from '../mail/mail.service.js';
import { WhatsAppService } from '../whatsapp/whatsapp.service.js';
import { normalizeEmail, resolveOtpIdentifier, type OtpChannel } from './otp-identifier.js';
import type { OtpPurpose } from './otp.repository.js';
import { OtpRepository } from './otp.repository.js';

/**
 * Requesting and verifying one-time codes.
 *
 * ## The two oracles this has to avoid
 *
 *   1. **Account existence.** Whether an account exists must not be observable
 *      from the request endpoint. Every branch returns the same body; a request
 *      for a phone that exists and one that does not are indistinguishable by
 *      status, body or (as far as reasonably possible) timing.
 *   2. **Code correctness.** A wrong code, an expired code, an exhausted code
 *      and a code that never existed all produce the same `OTP_INVALID`. The
 *      distinction is only in the server log.
 *
 * ## Why codes are stored as an HMAC, not a hash
 *
 * A six-digit code has one million possibilities. A plain SHA-256 of it is a
 * table lookup away from recovery by anyone who can read the database. The HMAC
 * key lives in the environment, not in the database, so a leaked dump alone does
 * not reveal live codes. The message includes the phone and purpose so the same
 * six digits for two users produce different hashes — otherwise one leaked hash
 * would match every account whose code happened to match.
 */

/** The result shape every request branch returns, so no branch is distinguishable. */
export interface OtpRequestResult {
  ok: true;
  /** Honest, and therefore identical for known and unknown phones. */
  resendAfterSeconds: number;
}

/** What a verification attempt needs from the caller. */
export interface OtpVerifyInput {
  /** Single Email-or-phone identifier: `@` => email, else phone => WhatsApp. */
  identifier?: string;
  phone?: string;
  email?: string;
  channel?: OtpChannel;
  purpose: OtpPurpose;
  code: string;
}

export type { OtpChannel };
export { normalizeEmail };

/** Cache key prefix for the resend cooldown. */
const COOLDOWN_PREFIX = 'otp:cd:';

/** Cache key prefix for the per-IP daily cap. */
const IP_DAILY_PREFIX = 'otp:ip:';

@Injectable()
export class OtpService {
  private readonly logger = new Logger('Otp');

  constructor(
    private readonly repo: OtpRepository,
    private readonly db: DbService,
    private readonly sms: SmsService,
    private readonly limiter: RateLimiterService,
    @Inject(CACHE_STORE) private readonly cache: CacheStore,
    private readonly config: AppConfig,
    @Optional() private readonly mail?: MailService,
    @Optional() private readonly whatsapp?: WhatsAppService,
  ) {}

  /**
   * Channel gate from config (schema defaults: email on, SMS off).
   * WhatsApp has no enable flag: it is on exactly when the Meta
   * variables are all present, so `not_available` is the honest
   * answer until Boss finishes docs/whatsapp-otp.md.
   */
  channelEnabled(channel: OtpChannel): boolean {
    if (channel === 'email') return this.config.EMAIL_VERIFICATION_ENABLED !== false;
    if (channel === 'whatsapp') return this.whatsapp?.configured === true;
    return this.config.SMS_VERIFICATION_ENABLED !== false;
  }

  /**
   * Requests a code.
   *
   * ## Why the body is identical in every branch
   *
   * The spec lists six cases that must all return `{ ok: true,
   * resendAfterSeconds }`: a code was sent; the account exists but the purpose
   * is signup; the account does not exist but the purpose is login; the account
   * is suspended; the provider failed; the resend cooldown is active. If any one
   * of them answered differently, the difference *is* the enumeration oracle.
   * The only place the distinction survives is the log.
   *
   * ## Why the cooldown check short-circuits the row insert
   *
   * A resend inside the cooldown must not invalidate the code the user already
   * has. Inserting would consume the previous row (`replaceActive`) and send
   * nothing, leaving the user with a dead code and a "we sent it" message.
   */
  async request(input: {
    identifier?: string;
    phone?: string;
    email?: string;
    channel?: OtpChannel;
    purpose: OtpPurpose;
    ip: string;
    language: 'en' | 'ne';
  }): Promise<OtpRequestResult> {
    const resolution = resolveOtpIdentifier(input);
    if (!resolution.ok) throw Errors.validation(resolution.fields);
    const { channel } = resolution.value;
    if (!this.channelEnabled(channel)) {
      // Channel availability is public configuration, not account state:
      // naming it reveals nothing about whether an account exists.
      // Clients simply do not offer a channel that is not enabled.
      throw Errors.validation([{ field: 'channel', rule: 'not_available' }]);
    }
    const phone = (channel === 'email' ? resolution.value.email : resolution.value.phone) as string;

    const resendAfterSeconds = this.config.OTP_RESEND_COOLDOWN_SECONDS;

    // 1. Cooldown. Checked first because it is the cheapest and the one a
    //    double-tapping user hits. A hit returns success without sending.
    //    The cache is the fast path; the database is authoritative
    //    (overnight fix 7): a code issued inside the cooldown window
    //    suppresses a resend even when Redis is down, so the SMS-cost
    //    bound fails closed without changing the uniform response —
    //    suppressed, sent and unknown-phone answers stay identical.
    const cooldownKey = `${COOLDOWN_PREFIX}${channel}:${input.purpose}:${phone}`;
    const onCooldown = await this.readCooldown(cooldownKey);
    const issuedInCooldown =
      onCooldown === null && resendAfterSeconds > 0
        ? await this.repo.countSince(
            phone,
            new Date(Date.now() - resendAfterSeconds * 1000),
            input.purpose,
            channel,
          )
        : 0;
    if (onCooldown !== null || issuedInCooldown > 0) {
      this.logger.log(
        `OTP resend inside cooldown for ${redact(phone, channel)} purpose=${input.purpose}`,
      );
      return { ok: true, resendAfterSeconds };
    }

    // 2. Per-phone daily cap. The cache cooldown above is the fast path; the row
    //    count is the backstop, because the cache fails open and a per-process
    //    memory cache would let a restart reset it.
    const since = startOfLocalDay(new Date(), this.config.TZ);
    const issuedToday = await this.repo.countSince(phone, since, undefined, channel);
    const dailyCap =
      channel === 'email'
        ? (this.config.OTP_DAILY_CAP_PER_EMAIL ?? this.config.OTP_DAILY_CAP_PER_PHONE)
        : this.config.OTP_DAILY_CAP_PER_PHONE;
    if (issuedToday >= dailyCap) {
      this.logger.warn(
        `OTP ${channel} daily cap reached (${issuedToday}/${dailyCap}) ` +
          `for ${channel === 'email' ? maskEmail(phone) : maskPhone(phone)} purpose=${input.purpose}`,
      );
      throw Errors.rateLimited(secondsUntilLocalMidnight(new Date(), this.config.TZ));
    }

    // 3. Per-IP daily cap, through the limiter. The date in the key is what
    //    makes the counter turn over at local midnight rather than sliding.
    const date = localDate(new Date(), this.config.TZ);
    const ipDecision = await this.limiter.hit(`${IP_DAILY_PREFIX}${input.ip}:${date}`, {
      limit: this.config.OTP_DAILY_CAP_PER_IP,
      windowSeconds: 24 * 60 * 60,
      // SMS-cost path: fail closed when the cache is down. The 429
      // is per-IP and account-blind, so it is no enumeration oracle.
      failClosed: true,
    });
    if (!ipDecision.allowed) {
      this.logger.warn(`OTP IP daily cap reached for ${input.ip}`);
      throw Errors.rateLimited(ipDecision.retryAfterSeconds);
    }

    // 4. Account existence, and the decision not to send.
    const account = await this.findAccount(phone, channel);
    if (!this.shouldSend(input.purpose, account)) {
      this.logger.log(
        `OTP suppressed for ${redact(phone, channel)} purpose=${input.purpose} ` +
          `reason=${suppressionReason(input.purpose, account)}`,
      );
      // Same shape, same timing that a real send would not have — no row, no
      // provider call. Cooldown is still set so a caller cannot distinguish by
      // immediately retrying and getting a different "cooldown active" answer.
      await this.setCooldown(cooldownKey, resendAfterSeconds);
      return { ok: true, resendAfterSeconds };
    }

    // 5. Generate and store.
    const code = this.generateCode();
    const codeHash = this.hashCode(phone, input.purpose, code, channel);
    const { id } = await this.repo.replaceActive({
      ...(channel === 'email' ? { email: phone } : { phone }),
      channel,
      purpose: input.purpose,
      codeHash,
      ttlSeconds: this.config.OTP_TTL_SECONDS,
    });

    // The cooldown is set before the send so a slow gateway does not let a
    // second request insert a second row while the first is still in flight.
    await this.setCooldown(cooldownKey, resendAfterSeconds);

    // 6. Send, outside the transaction. A delivery failure must not roll back
    //    the row insert — the row is invalidated explicitly instead, so the
    //    state says "issued, not deliverable" rather than disappearing.
    const outcome =
      channel === 'email'
        ? this.mail
          ? await this.mail.sendOtp({
              email: phone,
              code,
              purpose: input.purpose,
              language: input.language,
            })
          : { sent: false as const, reason: 'provider' as const }
        : channel === 'whatsapp'
          ? this.whatsapp
            ? await this.whatsapp.sendOtp({
                phone,
                code,
                purpose: input.purpose,
                language: input.language,
              })
            : { sent: false as const, reason: 'provider' as const }
          : await this.sms.sendOtp({
              phone,
              code,
              purpose: input.purpose,
              language: input.language,
            });

    if (!outcome.sent) {
      await this.repo.invalidate(id);
      this.logger.error(
        `OTP ${id} invalidated: ${'reason' in outcome && outcome.reason === 'budget' ? 'SMS budget' : 'provider'} failure`,
      );
    }

    // Identical body whether or not the message left.
    return { ok: true, resendAfterSeconds };
  }

  /**
   * Verifies a code.
   *
   * Returns normally on success and throws `OTP_INVALID` for every failure.
   * The attempt is spent before the hash is compared, and that increment is
   * committed on its own — see `takeAttempt`.
   */
  async verify(input: OtpVerifyInput): Promise<{ ok: true }> {
    const resolution = resolveOtpIdentifier(input);
    if (!resolution.ok) {
      // Same code as a wrong digit: an unparseable identifier must not
      // be a more informative answer than a wrong guess.
      throw Errors.otpInvalid();
    }
    const { channel } = resolution.value;
    if (!this.channelEnabled(channel)) throw Errors.otpInvalid();
    const phone = (channel === 'email' ? resolution.value.email : resolution.value.phone) as string;

    // Per-phone verify limiter, through the limiter's namespace. Cheap defence
    // in front of the database, and the spec's 10-per-15-minutes rule.
    const decision = await this.limiter.hit(`otp:verify:${channel}:${phone}`, {
      limit: 10,
      windowSeconds: 15 * 60,
      // Credential guessing: fail closed, like TOTP/password limits.
      failClosed: true,
    });
    if (!decision.allowed) {
      throw Errors.rateLimited(decision.retryAfterSeconds);
    }

    const row = await this.repo.takeAttempt({
      ...(channel === 'email' ? { email: phone } : { phone }),
      channel,
      purpose: input.purpose,
      maxAttempts: this.config.OTP_MAX_VERIFY_ATTEMPTS,
    });

    if (row === null) {
      // No usable row: absent, expired, already consumed, or out of attempts.
      // All four are the same answer.
      throw Errors.otpInvalid();
    }

    const expected = this.hashCode(phone, input.purpose, input.code, channel);
    if (!timingSafeEqualHex(row.code_hash, expected)) {
      this.logger.log(
        `OTP mismatch for ${redact(phone, channel)} purpose=${input.purpose} id=${row.id}`,
      );
      throw Errors.otpInvalid();
    }

    // The hash matched, but two concurrent correct submissions can both reach
    // here. Only the one that wins the guarded update may proceed; the other
    // must fail, or one code would produce two sessions.
    const consumed = await this.repo.consume(row.id);
    if (!consumed) {
      throw Errors.otpInvalid();
    }

    // Clear the cooldown on success so the next request for a fresh action is
    // not blocked by the code that was just used. Best-effort: the code is
    // already consumed, so a cache failure here must not turn a correct
    // verification into a 500 with the code burned (T11.02).
    try {
      await this.cache.del(`${COOLDOWN_PREFIX}${channel}:${input.purpose}:${phone}`);
    } catch (error) {
      this.logger.warn(`Could not clear OTP cooldown: ${(error as Error).message}`);
    }

    return { ok: true };
  }

  /**
   * The developer's fixed code, or a random one.
   *
   * `DEV_FIXED_OTP` is refused in production by config validation, so this
   * cannot be reached there with a fixed value set. The extra `NODE_ENV` check
   * is belt-and-braces: a misconfigured staging box would otherwise accept
   * `123456` for every account.
   */
  private generateCode(): string {
    const fixed = this.config.DEV_FIXED_OTP;
    if (fixed && this.config.NODE_ENV !== 'production') return fixed;
    return randomDigits(6);
  }

  /** `HMAC(HMAC_KEY, phone|purpose|code)`, as the spec specifies. */
  private hashCode(
    phone: string,
    purpose: OtpPurpose,
    code: string,
    channel: OtpChannel = 'sms',
  ): string {
    // `requireSecret`, not the raw getter: HMAC_KEY is optional in the schema so
    // the API can boot before auth is configured, but this feature cannot run
    // without it. The error names the variable instead of hashing with
    // `undefined`, which would silently produce a predictable hash.
    // Email and WhatsApp carry a channel prefix so a code issued on
    // one channel can never verify on another for the same phone;
    // SMS keeps the original unprefixed message so codes issued
    // before 0034 still verify.
    return hmacSha256Hex(
      this.config.requireSecret('HMAC_KEY'),
      channel === 'sms' ? `${phone}|${purpose}|${code}` : `${channel}|${phone}|${purpose}|${code}`,
    );
  }

  /**
   * Whether this purpose should actually send.
   *
   * The rule is inverted between `login` and `signup` on purpose: a login code
   * to an unknown number would confirm nothing and cost money, and a signup code
   * to an existing account would be a second enumeration path.
   */
  private shouldSend(purpose: OtpPurpose, account: { status: string } | null): boolean {
    if (account !== null && account.status !== 'active') {
      // Suspended or deactivated: send nothing. The user is told the same thing
      // either way; support handles the real explanation.
      return false;
    }
    if (purpose === 'signup') return account === null;
    // login and reset_password both require an existing active account.
    return account !== null;
  }

  /** Looks up an account's status without loading anything else about it. */
  private async findAccount(
    identifier: string,
    channel: OtpChannel = 'sms',
  ): Promise<{ status: string } | null> {
    const row = await this.db.queryOne<{ status: string }>(
      channel === 'email'
        ? `SELECT status FROM users WHERE email = $1 AND deleted_at IS NULL`
        : `SELECT status FROM users WHERE phone = $1 AND deleted_at IS NULL`,
      [identifier],
    );
    return row ? { status: row.status } : null;
  }

  /** Cooldown cache read; on failure the DB check above decides. */
  private async readCooldown(key: string): Promise<string | null> {
    try {
      return await this.cache.get(key);
    } catch (error) {
      this.logger.warn(`OTP cooldown unreadable, allowing request: ${(error as Error).message}`);
      return null;
    }
  }

  private async setCooldown(key: string, seconds: number): Promise<void> {
    if (seconds <= 0) return;
    // Best-effort, like the read: without the entry a resend simply
    // issues a fresh code, still bounded by the database daily cap.
    try {
      await this.cache.set(key, '1', seconds);
    } catch (error) {
      this.logger.warn(`Could not set OTP cooldown: ${(error as Error).message}`);
    }
  }
}

/** The reason a suppression happened, for the log only. */
function suppressionReason(purpose: OtpPurpose, account: { status: string } | null): string {
  if (account !== null && account.status !== 'active') return `account_${account.status}`;
  if (purpose === 'signup') return 'account_exists';
  return 'account_missing';
}

/** Masks a phone number for a log line. */
function redact(identifier: string, channel: OtpChannel = 'sms'): string {
  return channel === 'email' ? maskEmail(identifier) : maskPhone(identifier);
}

/** `YYYY-MM-DD` for `now` in `timeZone`. */
function localDate(now: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/**
 * The instant local midnight began, i.e. the start of today in `timeZone`.
 *
 * `Intl` has no "start of day" API. The offset is derived by formatting the same
 * instant in the target zone and in UTC and using the difference, which is
 * correct for every zone including the half-hour offset Nepal uses.
 *
 * ## Why the input is truncated to whole seconds first
 *
 * `formatToParts` reports whole seconds, so the offset it yields is the offset
 * at the *truncated* instant. Subtracting that offset from an untruncated `now`
 * shifts the result by up to 999 ms — measured: 18:14:59.999Z produced
 * 18:15:00.999Z, which is a full millisecond **after** local midnight. A
 * `created_at >= since` query would then exclude rows written in that first
 * fraction of a second, so the daily cap could be bypassed for a sliver of time
 * every day. Truncating makes the offset and the input describe the same
 * instant.
 */
export function startOfLocalDay(now: Date, timeZone: string): Date {
  const whole = new Date(Math.floor(now.getTime() / 1000) * 1000);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(whole);

  const get = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? '0');
  // The wall-clock time in the target zone, reinterpreted as if it were UTC.
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    // `hour12: false` can render midnight as 24 in some ICU versions.
    get('hour') % 24,
    get('minute'),
    get('second'),
  );
  const offsetMs = asUtc - whole.getTime();
  // Midnight local = the local calendar date, read as UTC, minus the offset.
  const midnightAsUtc = Date.UTC(get('year'), get('month') - 1, get('day'));
  return new Date(midnightAsUtc - offsetMs);
}

/** Seconds from `now` until the next local midnight. Used for `Retry-After`. */
export function secondsUntilLocalMidnight(now: Date, timeZone: string): number {
  const start = startOfLocalDay(now, timeZone);
  // 25 hours of slack covers a DST shift; Nepal has none, but a future market
  // might, and a negative Retry-After is worse than a slightly long one.
  const elapsed = now.getTime() - start.getTime();
  const dayMs = 24 * 60 * 60 * 1000;
  const remaining = dayMs - (elapsed % dayMs);
  return Math.max(60, Math.ceil(remaining / 1000));
}
