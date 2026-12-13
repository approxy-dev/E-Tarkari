import { describe, expect, it } from 'vitest';
import {
  base32Decode,
  base32Encode,
  generateTotpSecret,
  matchTotpCode,
  totpCodeForStep,
  totpStep,
  totpUri,
} from './totp.js';

/**
 * RFC 6238 TOTP, against the RFC's own test vectors.
 *
 * The implementation is hand-rolled on `node:crypto` (see §18 of
 * `docs/phase2-notes.md` for why not `otplib`), so the burden of proof is
 * higher than for a library: these vectors are the specification, and an
 * implementation that passes them interoperates with authenticator apps.
 * The RFC publishes 8-digit codes; the 6-digit form is their last six
 * digits, which is what `totpCodeForStep` returns.
 */

// The RFC 6238 Appendix B secret for SHA1: ASCII "12345678901234567890".
const RFC_SECRET = Buffer.from('12345678901234567890', 'ascii');
const RFC_SECRET_BASE32 = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

describe('totpCodeForStep (RFC 6238 vectors)', () => {
  it.each([
    // [unix seconds, RFC 8-digit code]
    [59, '94287082'],
    [1_111_111_109, '07081804'],
    [1_111_111_111, '14050471'],
    [1_234_567_890, '89005924'],
    [2_000_000_000, '69279037'],
    [20_000_000_000, '65353130'],
  ])('at T=%i produces the RFC code ending %s', (seconds, rfcCode) => {
    const step = Math.floor(seconds / 30);
    expect(totpCodeForStep(RFC_SECRET, step)).toBe(rfcCode.slice(-6));
  });

  it('always produces six digits, zero-padded', () => {
    for (let step = 0; step < 200; step += 1) {
      expect(totpCodeForStep(RFC_SECRET, step)).toMatch(/^[0-9]{6}$/);
    }
  });
});

describe('matchTotpCode', () => {
  const at = new Date(1_234_567_890 * 1000);
  const step = totpStep(at);

  it('matches the current step and reports which step matched', () => {
    expect(matchTotpCode(RFC_SECRET, totpCodeForStep(RFC_SECRET, step), at)).toBe(step);
  });

  it('accepts one step either side for clock skew', () => {
    expect(matchTotpCode(RFC_SECRET, totpCodeForStep(RFC_SECRET, step - 1), at)).toBe(step - 1);
    expect(matchTotpCode(RFC_SECRET, totpCodeForStep(RFC_SECRET, step + 1), at)).toBe(step + 1);
  });

  it('refuses codes two steps away', () => {
    expect(matchTotpCode(RFC_SECRET, totpCodeForStep(RFC_SECRET, step - 2), at)).toBeNull();
    expect(matchTotpCode(RFC_SECRET, totpCodeForStep(RFC_SECRET, step + 2), at)).toBeNull();
  });

  it('refuses malformed codes without matching', () => {
    for (const code of ['', '12345', '1234567', 'abcdef', '12 456']) {
      expect(matchTotpCode(RFC_SECRET, code, at)).toBeNull();
    }
  });

  it('refuses a code from a different secret', () => {
    const other = Buffer.from('09876543210987654321', 'ascii');
    expect(matchTotpCode(other, totpCodeForStep(RFC_SECRET, step), at)).toBeNull();
  });
});

describe('base32', () => {
  it('encodes the RFC secret to its published base32 form', () => {
    expect(base32Encode(RFC_SECRET)).toBe(RFC_SECRET_BASE32);
    expect(base32Decode(RFC_SECRET_BASE32)).toEqual(RFC_SECRET);
  });

  it('round-trips arbitrary bytes', () => {
    for (const length of [1, 2, 3, 4, 5, 10, 20, 32]) {
      const bytes = Buffer.from(Array.from({ length }, (_, i) => (i * 37 + 11) % 256));
      expect(base32Decode(base32Encode(bytes))).toEqual(bytes);
    }
  });

  it('tolerates lowercase, spaces and padding on decode', () => {
    expect(base32Decode('gezdgnbv gy3tqojq gezdgnbv gy3tqojq====')).toEqual(RFC_SECRET);
  });

  it('returns null for characters outside the alphabet', () => {
    expect(base32Decode('GEZDGNBV!')).toBeNull();
    expect(base32Decode('0189')).toBeNull();
    expect(base32Decode('')).toBeNull();
  });
});

describe('generateTotpSecret and totpUri', () => {
  it('generates a 160-bit secret whose base32 form decodes back', () => {
    const secret = generateTotpSecret();
    expect(secret.bytes).toHaveLength(20);
    expect(secret.base32).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Decode(secret.base32)).toEqual(secret.bytes);
  });

  it('generates different secrets', () => {
    expect(generateTotpSecret().base32).not.toBe(generateTotpSecret().base32);
  });

  it('builds an otpauth URI with encoded label and standard parameters', () => {
    const uri = totpUri({
      issuer: 'E-Tarkari',
      account: 'owner@shop.example',
      secretBase32: RFC_SECRET_BASE32,
    });
    expect(uri).toContain('otpauth://totp/E-Tarkari:owner%40shop.example?');
    const params = new URL(uri).searchParams;
    expect(params.get('secret')).toBe(RFC_SECRET_BASE32);
    expect(params.get('issuer')).toBe('E-Tarkari');
    expect(params.get('algorithm')).toBe('SHA1');
    expect(params.get('digits')).toBe('6');
    expect(params.get('period')).toBe('30');
  });

  it('an issuer containing URI punctuation cannot reshape the URI', () => {
    const uri = totpUri({ issuer: 'Evil:Co?x=1', account: 'a@b.example', secretBase32: 'ABC' });
    expect(new URL(uri).searchParams.get('secret')).toBe('ABC');
    expect(uri).not.toContain('Evil:Co?x=1:');
  });
});
