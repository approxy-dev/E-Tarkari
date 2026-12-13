import { describe, expect, it } from 'vitest';
import { randomDigits, randomToken } from './random.js';

/**
 * These functions wrap `node:crypto`, so there is no algorithm to test. What is
 * tested is the shape and the guards: a token that is URL-safe, a code that
 * keeps its leading zero, and a refusal to produce something too short to be a
 * secret.
 */

describe('randomToken', () => {
  it('produces base64url with no characters that need escaping', () => {
    for (let i = 0; i < 50; i += 1) {
      // `+`, `/` and `=` are the standard-base64 characters that break in a URL
      // or a header. Their absence is the reason this function exists.
      expect(randomToken()).toMatch(/^[A-Za-z0-9_-]+$/);
    }
  });

  it('defaults to 32 bytes, which is 43 base64url characters', () => {
    // 32 bytes = 256 bits → ceil(256/6) = 43 characters with no padding.
    expect(randomToken()).toHaveLength(43);
  });

  it('honours a byte count, and derives the length from it', () => {
    expect(randomToken(16)).toHaveLength(22);
    expect(randomToken(48)).toHaveLength(64);
  });

  it('never repeats a value across many calls', () => {
    // 1000 tokens of 256 bits: a collision means the source is not random.
    const seen = new Set(Array.from({ length: 1000 }, () => randomToken()));
    expect(seen.size).toBe(1000);
  });

  it('refuses fewer than 16 bytes', () => {
    // A short token silently weakens every feature that uses one, so the
    // refusal is the contract, not a suggestion.
    expect(() => randomToken(8)).toThrow(RangeError);
    expect(() => randomToken(0)).toThrow(RangeError);
    expect(() => randomToken(-1)).toThrow(RangeError);
    expect(() => randomToken(15)).toThrow(RangeError);
  });

  it('refuses a non-integer byte count', () => {
    expect(() => randomToken(16.5)).toThrow(RangeError);
    expect(() => randomToken(Number.NaN)).toThrow(RangeError);
  });
});

describe('randomDigits', () => {
  it('returns exactly the requested number of digits', () => {
    for (const n of [1, 4, 6, 8, 32]) {
      expect(randomDigits(n)).toMatch(new RegExp(`^[0-9]{${n}}$`));
    }
  });

  it('keeps a leading zero', () => {
    // The reason the return type is a string. A 6-digit code "023456" returned
    // as a number is "23456", which is a different, shorter code.
    const codes = Array.from({ length: 2000 }, () => randomDigits(6));
    expect(codes.some((code) => code.startsWith('0'))).toBe(true);
    for (const code of codes) expect(code).toHaveLength(6);
  });

  it('is roughly uniform across digit values', () => {
    // A modulo of random bytes over-weights the low values. This is a coarse
    // check — 60 000 digits, ±25% around the expected 6 000 — sized to catch a
    // clear bias without making the test flaky.
    const counts = new Map<string, number>();
    for (let i = 0; i < 10_000; i += 1) {
      for (const digit of randomDigits(6)) {
        counts.set(digit, (counts.get(digit) ?? 0) + 1);
      }
    }
    expect(counts.size).toBe(10);
    for (const count of counts.values()) {
      expect(count).toBeGreaterThan(4500);
      expect(count).toBeLessThan(7500);
    }
  });

  it('does not repeat codes beyond what chance allows', () => {
    // 200 draws from 1 000 000. The expected number of distinct values is
    // ~199.98, and the chance of even one collision is about 2% — so asserting
    // 200 distinct values failed roughly one run in fifty. That is a flaky test,
    // not a strict one: it was written to catch a generator that returns a
    // constant or a tiny range, and 200 distinct values is a stricter claim than
    // the generator can honestly make.
    //
    // Three collisions or fewer is the property worth holding: it keeps the test
    // able to catch a broken generator while never failing on the real one.
    const codes = new Set(Array.from({ length: 200 }, () => randomDigits(6)));
    expect(codes.size).toBeGreaterThanOrEqual(197);
  });

  it('refuses fewer than one or more than 32 digits', () => {
    expect(() => randomDigits(0)).toThrow(RangeError);
    expect(() => randomDigits(33)).toThrow(RangeError);
    expect(() => randomDigits(1.5)).toThrow(RangeError);
  });
});
