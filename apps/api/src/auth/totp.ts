import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * RFC 6238 TOTP (the authenticator-app second factor), implemented directly
 * on `node:crypto` instead of through `otplib` (spec decision D8 names the
 * library; §18 of `docs/phase2-notes.md` records why this task deviates).
 *
 * The parameters are the interoperable defaults every authenticator app
 * assumes: HMAC-SHA1, a 30-second step, six digits, and a 160-bit secret.
 * SHA1 here is not a weakness to fix: it is the algorithm the `otpauth://`
 * ecosystem standardized on, the HMAC construction is what carries the
 * security, and "upgrading" to SHA256 would silently break enrollment with
 * apps that ignore the `algorithm` parameter.
 *
 * This module is pure: it knows nothing about users, storage or replay
 * state. `ConsoleAuthService` owns the `last_used_step` check that makes a
 * code single-use; this file only answers "which step, if any, does this
 * code belong to".
 */

/** Seconds per TOTP step. The authenticator-app standard. */
export const TOTP_STEP_SECONDS = 30;

/** Digits in a code. The authenticator-app standard. */
export const TOTP_DIGITS = 6;

/** Secret size: 160 bits, the RFC 4226 recommended minimum for HMAC-SHA1 keys. */
export const TOTP_SECRET_BYTES = 20;

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** A fresh secret: the raw bytes for storage, and the base32 form for the user. */
export interface TotpSecret {
  /** Raw secret bytes. Encrypt before storing; never log. */
  bytes: Buffer;
  /** RFC 4648 base32, uppercase, no padding — the form authenticator apps accept. */
  base32: string;
}

/** Generates a new TOTP secret from the CSPRNG. */
export function generateTotpSecret(): TotpSecret {
  const bytes = randomBytes(TOTP_SECRET_BYTES);
  return { bytes, base32: base32Encode(bytes) };
}

/**
 * The `otpauth://` URI an authenticator app scans.
 *
 * The label is `Issuer:account` and the issuer is repeated as a query
 * parameter, because apps disagree about which one they read. Both parts are
 * percent-encoded: an issuer or account containing `:` or `?` must not be
 * able to reshape the URI. The secret travels in the URI exactly once, at
 * enrollment; it is never logged or returned again.
 */
export function totpUri(input: { issuer: string; account: string; secretBase32: string }): string {
  const label = `${encodeURIComponent(input.issuer)}:${encodeURIComponent(input.account)}`;
  const params = new URLSearchParams({
    secret: input.secretBase32,
    issuer: input.issuer,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_STEP_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

/** The step counter for an instant: whole 30-second periods since the epoch. */
export function totpStep(at: Date): number {
  return Math.floor(at.getTime() / 1000 / TOTP_STEP_SECONDS);
}

/**
 * The code for one step (RFC 4226 dynamic truncation over HMAC-SHA1).
 *
 * Exported for tests and for the enrollment-confirmation path's diagnostics;
 * production verification goes through `matchTotpCode`, which compares in
 * constant time.
 */
export function totpCodeForStep(secret: Buffer, step: number): string {
  // The counter is an 8-byte big-endian integer. Steps are far below 2^53,
  // so splitting into high/low 32-bit halves is exact.
  const counter = Buffer.alloc(8);
  counter.writeUInt32BE(Math.floor(step / 2 ** 32), 0);
  counter.writeUInt32BE(step >>> 0, 4);

  const digest = createHmac('sha1', secret).update(counter).digest();
  // Dynamic truncation: the low nibble of the last byte picks the offset,
  // and the top bit is masked so the result is a positive 31-bit integer on
  // every platform (RFC 4226 §5.3).
  const offset = (digest[digest.length - 1] as number) & 0x0f;
  const binary =
    (((digest[offset] as number) & 0x7f) << 24) |
    (((digest[offset + 1] as number) & 0xff) << 16) |
    (((digest[offset + 2] as number) & 0xff) << 8) |
    ((digest[offset + 3] as number) & 0xff);
  return String(binary % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, '0');
}

/**
 * Which step a presented code belongs to, or null.
 *
 * The window is ±1 step (spec T2.13): a phone clock a few seconds off, or a
 * code typed across a step boundary, still works. Returning the matched
 * step — not a boolean — is what lets the caller enforce replay protection
 * (`matchedStep <= last_used_step` is refused), which a boolean would make
 * impossible to express.
 *
 * Comparison is constant-time per candidate. All three candidates are always
 * computed and compared, so the timing does not reveal which step matched.
 */
export function matchTotpCode(secret: Buffer, code: string, at: Date = new Date()): number | null {
  if (!/^[0-9]{6}$/.test(code)) return null;
  const current = totpStep(at);
  const presented = Buffer.from(code, 'utf8');
  let matched: number | null = null;
  for (const step of [current - 1, current, current + 1]) {
    const candidate = Buffer.from(totpCodeForStep(secret, step), 'utf8');
    if (timingSafeEqual(candidate, presented)) matched = step;
  }
  return matched;
}

/** RFC 4648 base32, uppercase, without padding (the form `otpauth://` uses). */
export function base32Encode(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

/**
 * Decodes base32, tolerating lowercase, spaces and padding.
 *
 * Returns null on any character outside the alphabet rather than throwing:
 * the input is a stored secret being read back, and a corrupt value must
 * reach the same "code does not match" answer as a wrong code, not a 500.
 */
export function base32Decode(text: string): Buffer | null {
  const cleaned = text.toUpperCase().replace(/[\s=]/g, '');
  if (cleaned.length === 0) return null;
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of cleaned) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) return null;
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}
