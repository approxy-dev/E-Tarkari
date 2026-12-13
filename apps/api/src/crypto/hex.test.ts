import { createHash, createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { hmacSha256Hex, sha256Hex, timingSafeEqualHex } from './hex.js';

/**
 * The primitives are one line each around `node:crypto`; what is tested here is
 * the contract the callers rely on — that `timingSafeEqualHex` returns `false`
 * instead of throwing, and that both hashes are the exact values the algorithm
 * produces (so a future refactor cannot silently change the wire value).
 */

describe('sha256Hex', () => {
  it('matches the known digest of an empty string', () => {
    // The canonical SHA-256 of ""; if this changes, everything keyed by a
    // digest has changed too.
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });

  it('matches the reference implementation for a string and for bytes', () => {
    const input = 'etarkari';
    expect(sha256Hex(input)).toBe(createHash('sha256').update(input).digest('hex'));
    const bytes = Buffer.from([0, 1, 2, 255]);
    expect(sha256Hex(bytes)).toBe(createHash('sha256').update(bytes).digest('hex'));
  });

  it('hashes the same string identically regardless of how it was passed', () => {
    expect(sha256Hex('nepal')).toBe(sha256Hex(Buffer.from('nepal', 'utf8')));
  });

  it('produces 64 lowercase hex characters', () => {
    expect(sha256Hex('x')).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('hmacSha256Hex', () => {
  it('matches the reference implementation', () => {
    const key = 'k'.repeat(32);
    expect(hmacSha256Hex(key, 'message')).toBe(
      createHmac('sha256', key).update('message').digest('hex'),
    );
  });

  it('depends on the key, not only the data', () => {
    // This is the whole point: the same OTP code under two keys must produce
    // two different stored hashes, or a leaked key would not matter and — more
    // importantly — a hash could be precomputed without the key.
    expect(hmacSha256Hex('a'.repeat(32), '123456')).not.toBe(
      hmacSha256Hex('b'.repeat(32), '123456'),
    );
  });

  it('accepts a Buffer key', () => {
    const key = Buffer.alloc(32, 7);
    expect(hmacSha256Hex(key, 'x')).toBe(hmacSha256Hex(key.toString(), 'x'));
  });
});

describe('timingSafeEqualHex', () => {
  it('is true for identical digests', () => {
    const digest = sha256Hex('same');
    expect(timingSafeEqualHex(digest, digest)).toBe(true);
  });

  it('is false for digests that differ in one character', () => {
    const a = sha256Hex('one');
    const b = sha256Hex('two');
    expect(a).not.toBe(b);
    expect(timingSafeEqualHex(a, b)).toBe(false);
  });

  it('returns false for different lengths without throwing', () => {
    // This is the case `crypto.timingSafeEqual` throws on, and the reason this
    // wrapper exists. A thrown error here would be reachable from request data.
    expect(() => timingSafeEqualHex('ab', 'abcd')).not.toThrow();
    expect(timingSafeEqualHex('ab', 'abcd')).toBe(false);
  });

  it('returns false for non-hex input without throwing', () => {
    expect(() => timingSafeEqualHex('zzzz', 'zzzz')).not.toThrow();
    expect(timingSafeEqualHex('zzzz', 'zzzz')).toBe(false);
  });

  it('returns false for an odd-length hex string', () => {
    // `Buffer.from('abc', 'hex')` silently truncates; the regex refuses it.
    expect(timingSafeEqualHex('abc', 'abc')).toBe(false);
  });

  it('compares uppercased hex as unequal, because callers produce lowercase', () => {
    // Stated rather than left implicit: every digest in this codebase is
    // lowercase, and treating "AB" as equal to "ab" would accept a value the
    // producers never create.
    const digest = sha256Hex('case');
    expect(timingSafeEqualHex(digest.toUpperCase(), digest)).toBe(false);
  });

  it('is false for two empty strings, since there is nothing to compare', () => {
    // `timingSafeEqual(Buffer.alloc(0), Buffer.alloc(0))` returns true; a
    // comparison of two absences should not read as a match.
    expect(timingSafeEqualHex('', '')).toBe(false);
  });
});
