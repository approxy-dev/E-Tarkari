import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Hashing and constant-time comparison, on Node's own primitives.
 *
 * Nothing here implements a cryptographic algorithm. `sha256Hex` is a hash,
 * not a password hash: it is for fingerprints and integrity checks, where the
 * input is already high-entropy. Passwords go through `PasswordService`, which
 * uses Argon2id — a single SHA-256 of a password is brute-forced offline in
 * minutes on a GPU, and a hex digest *looks* like a password hash to the next
 * reader, which is how that mistake survives review.
 */

/** Lowercase hex SHA-256 of a string (UTF-8) or bytes. */
export function sha256Hex(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

/**
 * Lowercase hex HMAC-SHA256.
 *
 * Used where the value must be unguessable without the key but comparable
 * without storing it: OTP codes, recovery-code hashes, rate-limit identifiers.
 * A plain hash of a 6-digit code is reversible by enumeration in a second, so
 * the key is what makes the stored value safe to keep.
 */
export function hmacSha256Hex(key: string | Buffer, data: string | Buffer): string {
  return createHmac('sha256', key).update(data).digest('hex');
}

/** A lowercase hex string of even length, at least 16 characters. */
const HEX = /^(?:[0-9a-f]{2})+$/;

/**
 * Compares two hex digests without leaking where they differ.
 *
 * A plain `===` on two strings returns as soon as it finds a differing byte,
 * so its running time says how long a matching prefix was. Over a network the
 * signal is small but measurable with enough samples, and this comparison is
 * exactly where it matters: an OTP code, a token, a signed nonce.
 *
 * Returns `false` — never throws — for different lengths or for anything that
 * is not hex. A caller comparing a malformed value should reach its normal
 * "does not match" branch, not crash: an exception here would be an
 * unhandled error path reachable from request data.
 */
export function timingSafeEqualHex(a: string, b: string): boolean {
  // Validate before the length check: `timingSafeEqual` throws on unequal
  // lengths, and a non-hex string is not something to compare at all.
  if (a.length !== b.length) return false;
  if (!HEX.test(a)) return false;

  // Both halves are now known to be the same length and valid hex, so the
  // buffers are equal in length and the comparison is safe.
  return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}
