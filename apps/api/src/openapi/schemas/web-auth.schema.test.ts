import { describe, expect, it } from 'vitest';
import { WebEmptyBodySchema, WebOtpVerifyBodySchema } from './web-auth.schema.js';

/**
 * The web verify shape (T8.02): signup fields required for signup and
 * rejected for login, and no role field exists to send — web signup is a
 * customer by definition. Every refusal here happens before the OTP is
 * consumed, so the same code still works after the client fixes the body.
 */

const PHONE = '+9779812345678';

describe('WebOtpVerifyBodySchema', () => {
  it('accepts a login body and normalizes the phone', () => {
    const parsed = WebOtpVerifyBodySchema.parse({
      phone: '9812345678',
      purpose: 'login',
      code: '123456',
    });
    expect(parsed.phone).toBe(PHONE);
  });

  it('signup needs email + phone (name optional, customer implicit)', () => {
    expect(
      WebOtpVerifyBodySchema.safeParse({
        identifier: 'user@example.com',
        phone: PHONE,
        purpose: 'signup',
        code: '123456',
      }).success,
    ).toBe(true);
    // Missing phone, phone-code signup, and no identifier all fail.
    expect(
      WebOtpVerifyBodySchema.safeParse({
        identifier: 'user@example.com',
        purpose: 'signup',
        code: '123456',
      }).success,
    ).toBe(false);
    expect(
      WebOtpVerifyBodySchema.safeParse({
        identifier: PHONE,
        email: 'user@example.com',
        purpose: 'signup',
        code: '123456',
      }).success,
    ).toBe(false);
    expect(WebOtpVerifyBodySchema.safeParse({ purpose: 'signup', code: '123456' }).success).toBe(
      false,
    );
  });

  it('rejects signup-only fields on login', () => {
    for (const extra of [{ fullName: 'Test Customer' }, { preferredLanguage: 'en' }]) {
      const result = WebOtpVerifyBodySchema.safeParse({
        phone: PHONE,
        purpose: 'login',
        code: '123456',
        ...extra,
      });
      expect(result.success).toBe(false);
    }
  });

  it('rejects a role field outright — there is no role to choose on the web', () => {
    const result = WebOtpVerifyBodySchema.safeParse({
      phone: PHONE,
      purpose: 'signup',
      code: '123456',
      fullName: 'Test Customer',
      role: 'rider',
    });
    expect(result.success).toBe(false);
  });

  it('rejects reset_password and change_phone purposes', () => {
    for (const purpose of ['reset_password', 'change_phone']) {
      const result = WebOtpVerifyBodySchema.safeParse({ phone: PHONE, purpose, code: '123456' });
      expect(result.success).toBe(false);
    }
  });
});

describe('WebEmptyBodySchema', () => {
  it('accepts an absent or empty body and rejects fields', () => {
    expect(WebEmptyBodySchema.parse(undefined)).toEqual({});
    expect(WebEmptyBodySchema.parse({})).toEqual({});
    expect(WebEmptyBodySchema.safeParse({ refreshToken: 'x' }).success).toBe(false);
  });
});
