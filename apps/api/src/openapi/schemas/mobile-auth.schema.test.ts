import { describe, expect, it } from 'vitest';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import {
  LogoutAllBodySchema,
  LogoutBodySchema,
  OtpRequestBodySchema,
  OtpVerifyBodySchema,
  RefreshBodySchema,
} from './mobile-auth.schema.js';

/**
 * The request contract, at the pipe the controller actually uses.
 *
 * Every rejection here is a 422 that happens before any OTP is spent, which
 * is the property that lets a client fix a request and reuse its code.
 */

function parse<T>(schema: Parameters<typeof ZodValidationPipe<T>>[0], body: unknown): T {
  return new ZodValidationPipe(schema).transform(body);
}

function fieldsOf(schema: Parameters<typeof ZodValidationPipe>[0], body: unknown) {
  try {
    parse(schema, body);
  } catch (error) {
    const appError = error as { code?: string; statusCode?: number; params?: unknown };
    expect(appError.code).toBe('VALIDATION_ERROR');
    expect(appError.statusCode).toBe(422);
    return (appError.params as { fields: Array<{ field: string; rule: string }> }).fields;
  }
  throw new Error('expected validation to fail');
}

const PHONE = '+9779812345678';

describe('OtpRequestBodySchema', () => {
  it('accepts the three public purposes and normalizes the phone', () => {
    for (const purpose of ['signup', 'login', 'reset_password']) {
      expect(parse(OtpRequestBodySchema, { phone: '09812345678', purpose })).toEqual({
        phone: PHONE,
        purpose,
      });
    }
  });

  it('accepts a single identifier (email or phone) and explicit whatsapp', () => {
    expect(
      parse(OtpRequestBodySchema, { identifier: 'user@example.com', purpose: 'login' }),
    ).toEqual({ identifier: 'user@example.com', purpose: 'login' });
    expect(parse(OtpRequestBodySchema, { identifier: PHONE, purpose: 'signup' })).toEqual({
      identifier: PHONE,
      purpose: 'signup',
    });
    expect(
      parse(OtpRequestBodySchema, { phone: PHONE, channel: 'whatsapp', purpose: 'login' }),
    ).toMatchObject({ channel: 'whatsapp' });
  });

  it('rejects an identifier/channel disagreement and a malformed identifier', () => {
    expect(
      fieldsOf(OtpRequestBodySchema, {
        identifier: PHONE,
        channel: 'sms',
        purpose: 'login',
      }),
    ).toContainEqual({ field: 'channel', rule: 'not_allowed' });
    expect(fieldsOf(OtpRequestBodySchema, { identifier: '123', purpose: 'login' })).toContainEqual({
      field: 'identifier',
      rule: 'phone_invalid',
    });
    expect(fieldsOf(OtpRequestBodySchema, { purpose: 'login' })).toContainEqual({
      field: 'phone',
      rule: 'required',
    });
  });

  it('rejects change_phone, unknown fields and a malformed phone', () => {
    expect(
      fieldsOf(OtpRequestBodySchema, { phone: PHONE, purpose: 'change_phone' }),
    ).toContainEqual({ field: 'purpose', rule: 'not_allowed' });
    expect(
      fieldsOf(OtpRequestBodySchema, { phone: PHONE, purpose: 'login', role: 'admin' }).length,
    ).toBeGreaterThan(0);
    expect(fieldsOf(OtpRequestBodySchema, { phone: '123', purpose: 'login' })).toContainEqual({
      field: 'phone',
      rule: 'phone_invalid',
    });
  });
});

describe('OtpVerifyBodySchema', () => {
  const signup = {
    phone: PHONE,
    email: 'user@example.com',
    channel: 'email',
    purpose: 'signup',
    code: '123456',
    fullName: '  New Customer ',
    role: 'customer',
  };

  it('accepts a signup and trims the name', () => {
    expect(parse(OtpVerifyBodySchema, signup)).toMatchObject({
      fullName: 'New Customer',
      role: 'customer',
    });
  });

  it('accepts a bare login', () => {
    expect(parse(OtpVerifyBodySchema, { phone: PHONE, purpose: 'login', code: '123456' })).toEqual({
      phone: PHONE,
      purpose: 'login',
      code: '123456',
    });
  });

  it.each(['admin', 'store_owner', 'store_staff'])('rejects signup role %s with 422', (role) => {
    expect(fieldsOf(OtpVerifyBodySchema, { ...signup, role })).toContainEqual({
      field: 'role',
      rule: 'not_allowed',
    });
  });

  it('rejects reset_password on mobile verify', () => {
    expect(
      fieldsOf(OtpVerifyBodySchema, { phone: PHONE, purpose: 'reset_password', code: '123456' }),
    ).toContainEqual({ field: 'purpose', rule: 'not_allowed' });
  });

  it('requires email + phone and a role for signup (name optional)', () => {
    const fields = fieldsOf(OtpVerifyBodySchema, {
      phone: PHONE,
      purpose: 'signup',
      code: '123456',
    });
    expect(fields).not.toContainEqual({ field: 'fullName', rule: 'required' });
    expect(fields).toContainEqual({ field: 'role', rule: 'required' });
    expect(fields).toContainEqual({ field: 'email', rule: 'required' });
    // Email identifier + phone, no name: the selected signup shape.
    expect(
      parse(OtpVerifyBodySchema, {
        identifier: 'user@example.com',
        phone: PHONE,
        purpose: 'signup',
        code: '123456',
        role: 'customer',
      }),
    ).toMatchObject({ identifier: 'user@example.com', phone: PHONE, role: 'customer' });
    // Missing phone, and phone-code signup, both refused.
    expect(
      fieldsOf(OtpVerifyBodySchema, {
        identifier: 'user@example.com',
        purpose: 'signup',
        code: '123456',
        role: 'customer',
      }),
    ).toContainEqual({ field: 'phone', rule: 'required' });
    expect(
      fieldsOf(OtpVerifyBodySchema, {
        identifier: PHONE,
        email: 'user@example.com',
        purpose: 'signup',
        code: '123456',
        role: 'rider',
      }),
    ).toContainEqual({ field: 'channel', rule: 'not_allowed' });
  });

  it('rejects a name that is too short or too long after trimming', () => {
    expect(fieldsOf(OtpVerifyBodySchema, { ...signup, fullName: ' x ' }).length).toBeGreaterThan(0);
    expect(
      fieldsOf(OtpVerifyBodySchema, { ...signup, fullName: 'a'.repeat(101) }).length,
    ).toBeGreaterThan(0);
    expect(
      parse(OtpVerifyBodySchema, { ...signup, fullName: 'a'.repeat(100) }).fullName,
    ).toHaveLength(100);
  });

  it('rejects signup-only fields on login', () => {
    const fields = fieldsOf(OtpVerifyBodySchema, {
      phone: PHONE,
      purpose: 'login',
      code: '123456',
      role: 'rider',
      preferredLanguage: 'en',
    });
    expect(fields).toContainEqual({ field: 'role', rule: 'not_allowed' });
    expect(fields).toContainEqual({ field: 'preferredLanguage', rule: 'not_allowed' });
  });

  it('rejects a malformed code and unknown fields', () => {
    expect(fieldsOf(OtpVerifyBodySchema, { ...signup, code: '12345' })).toContainEqual({
      field: 'code',
      rule: 'otp_format',
    });
    expect(
      fieldsOf(OtpVerifyBodySchema, { ...signup, password: 'hunter2' }).length,
    ).toBeGreaterThan(0);
  });
});

describe('RefreshBodySchema and logout bodies', () => {
  it('accepts any non-empty refresh token, so an unknown one is a 401 not a 422', () => {
    expect(parse(RefreshBodySchema, { refreshToken: 'not-a-real-token' })).toEqual({
      refreshToken: 'not-a-real-token',
    });
    expect(fieldsOf(RefreshBodySchema, { refreshToken: '   ' }).length).toBeGreaterThan(0);
    expect(fieldsOf(RefreshBodySchema, {}).length).toBeGreaterThan(0);
  });

  it('accepts an absent or empty logout body', () => {
    expect(parse(LogoutBodySchema, undefined)).toEqual({});
    expect(parse(LogoutBodySchema, {})).toEqual({});
    expect(parse(LogoutBodySchema, { pushToken: 'push-abc' })).toEqual({ pushToken: 'push-abc' });
    expect(fieldsOf(LogoutBodySchema, { userId: 'someone-else' }).length).toBeGreaterThan(0);
  });

  it('accepts an absent logout-all body and rejects fields', () => {
    expect(parse(LogoutAllBodySchema, undefined)).toEqual({});
    expect(parse(LogoutAllBodySchema, {})).toEqual({});
    expect(fieldsOf(LogoutAllBodySchema, { refreshToken: 'x' }).length).toBeGreaterThan(0);
  });
});
