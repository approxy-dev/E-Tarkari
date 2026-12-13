import { randomBytes, randomInt } from 'node:crypto';

/**
 * Unpredictable values for tokens, codes and ids.
 *
 * Both come from Node's CSPRNG. `Math.random()` must never appear in this
 * file's consumers: it is seeded predictably and its output is recoverable from
 * a handful of samples, which turns "a random token" into "a token anyone can
 * compute".
 */

/**
 * A URL-safe random token.
 *
 * base64url rather than base64 because these values travel in URLs (email
 * verification links), in cookies and in headers. The `+`, `/` and `=`
 * characters of standard base64 need escaping in the first two and are
 * stripped or mangled by some clients.
 *
 * 32 bytes is 256 bits: the default because a token that authenticates
 * something must not be guessable, and the cost of the extra bytes is 11
 * characters.
 */
export function randomToken(bytes = 32): string {
  if (!Number.isInteger(bytes) || bytes < 16) {
    // A short token is not "a smaller token", it is a weaker one. Refusing
    // makes the parameter safe by default rather than safe by convention.
    throw new RangeError('randomToken needs at least 16 bytes (128 bits).');
  }
  return randomBytes(bytes).toString('base64url');
}

/**
 * A string of exactly `digits` decimal digits, uniformly distributed.
 *
 * `randomInt` is rejection-sampled, so every digit value is equally likely;
 * `Math.floor(Math.random() * 1e6)` is not, and neither is `randomBytes() %
 * 1e6` (modulo bias — the first 296 values of 2^32 mod 10^6 are twice as
 * likely). For a 6-digit code that bias is small but free to avoid.
 *
 * The result is a string, not a number: a code like `000123` must keep its
 * leading zeros, and it is never used arithmetically.
 */
export function randomDigits(digits: number): string {
  if (!Number.isInteger(digits) || digits < 1 || digits > 32) {
    throw new RangeError('randomDigits needs between 1 and 32 digits.');
  }
  // Building digit by digit rather than one modulo of a big number keeps the
  // uniform distribution and avoids floating point entirely.
  let out = '';
  for (let i = 0; i < digits; i += 1) out += String(randomInt(0, 10));
  return out;
}
