import { describe, expect, it } from 'vitest';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe.js';
import { otpCodeSchema, phoneRuleMessageKey, phoneSchema } from './phone.schema.js';

function issuesOf(value: unknown) {
  const result = phoneSchema.safeParse(value);
  return result.success ? [] : result.error.issues.map((i) => i.params?.rule);
}

describe('phoneSchema', () => {
  it('normalizes every accepted form to E.164', () => {
    for (const input of [
      '9812345678',
      '09812345678',
      '981-234-5678',
      '(098) 1234-5678',
      '+977 9812345678',
      '9779812345678',
    ]) {
      expect(phoneSchema.parse(input), input).toBe('+9779812345678');
    }
  });

  it('trims surrounding whitespace before normalizing', () => {
    expect(phoneSchema.parse('  9812345678  ')).toBe('+9779812345678');
  });

  it('produces a value the users.phone CHECK accepts', () => {
    // `users.phone` has CHECK (phone ~ '^\+?[0-9]{7,15}$'). The normalized form
    // must satisfy it, or a signup that passed validation fails at INSERT with a
    // 23514 — a 500 for input the user typed correctly.
    const dbCheck = /^\+?[0-9]{7,15}$/;
    for (const input of ['9812345678', '09812345678', '981-234-5678', '(098) 1234-5678']) {
      expect(dbCheck.test(phoneSchema.parse(input)), input).toBe(true);
    }
  });

  it('reports a rule name, not a message, so the client renders the sentence', () => {
    expect(issuesOf('0141234567')).toEqual(['phone_invalid']);
    expect(issuesOf('981234567')).toEqual(['phone_invalid']);
    expect(issuesOf('+15551234567')).toEqual(['phone_invalid']);
  });

  it('distinguishes an empty field from an invalid one', () => {
    // A form that shows "Enter a valid Nepali mobile number" on a blank field
    // that the user has not touched yet is worse than showing nothing.
    expect(issuesOf('')).toEqual(['phone_required']);
    expect(issuesOf('   ')).toEqual(['phone_required']);
  });

  it('passes the rule through ZodValidationPipe as a field error', () => {
    const pipe = new ZodValidationPipe(phoneSchema);
    try {
      pipe.transform('0141234567');
      expect.unreachable('expected the pipe to throw');
    } catch (error) {
      const appError = error as { code: string; params?: { fields?: Array<{ rule: string }> } };
      expect(appError.code).toBe('VALIDATION_ERROR');
      expect(appError.params?.fields?.[0]?.rule).toBe('phone_invalid');
    }
  });

  it('maps every rule to a message key that exists', () => {
    for (const rule of ['phone_required', 'phone_invalid', 'otp_format']) {
      const key = phoneRuleMessageKey(rule);
      expect(key).toMatch(/^validation\./);
      // An unknown rule must still produce a renderable key rather than
      // `validation.undefined`.
      expect(phoneRuleMessageKey('something_new')).toBe('validation.invalidPhone');
    }
  });
});

describe('otpCodeSchema', () => {
  it('accepts exactly six digits', () => {
    expect(otpCodeSchema.parse('123456')).toBe('123456');
    expect(otpCodeSchema.parse('000000')).toBe('000000');
    expect(otpCodeSchema.parse(' 123456 ')).toBe('123456');
  });

  it('rejects anything else', () => {
    for (const bad of ['12345', '1234567', '12345a', 'abcdef', '', '12 34 56', '+123456']) {
      const result = otpCodeSchema.safeParse(bad);
      expect(result.success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('reports otp_format rather than a generic custom code', () => {
    const result = otpCodeSchema.safeParse('12a456');
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.params?.rule).toBe('otp_format');
    }
  });

  it('rejects Devanagari digits, because the user types ASCII into the keypad', () => {
    // Localized digits are a display option; the wire format is ASCII. Accepting
    // both would mean normalizing in two places.
    expect(otpCodeSchema.safeParse('१२३४५६').success).toBe(false);
  });
});
