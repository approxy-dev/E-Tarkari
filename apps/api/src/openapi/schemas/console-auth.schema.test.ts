import { describe, expect, it } from 'vitest';
import {
  ConsoleLoginTotpBodySchema,
  ConsolePasswordResetBodySchema,
  ConsoleRegisterBodySchema,
  TotpEnrollConfirmBodySchema,
  TotpEnrollStartBodySchema,
} from './console-auth.schema.js';

/**
 * The console request schemas: the same objects the controller validates
 * with and the document publishes. The rules that matter are the ones that
 * must fire *before* an OTP is consumed — a weak password is a fixable 422
 * that leaves the code alive — and the exactly-one-of rule for the second
 * factor.
 */

const register = {
  phone: '09812345678',
  code: '123456',
  fullName: 'New Owner',
  email: 'owner@shop.example',
  password: 'a-strong-password',
};

describe('ConsoleRegisterBodySchema', () => {
  it('accepts a valid registration and normalizes the phone', () => {
    const parsed = ConsoleRegisterBodySchema.parse(register);
    expect(parsed.phone).toBe('+9779812345678');
  });

  it('rejects a weak password with policy rules', () => {
    const result = ConsoleRegisterBodySchema.safeParse({ ...register, password: 'password123' });
    expect(result.success).toBe(false);
    if (!result.success) {
      const rules = result.error.issues.map((issue) => issue.params?.rule);
      expect(rules).toContain('password_too_common');
    }
  });

  it('rejects a password containing the account phone', () => {
    const result = ConsoleRegisterBodySchema.safeParse({
      ...register,
      password: 'x9812345678y!',
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      const rules = result.error.issues.map((issue) => issue.params?.rule);
      expect(rules).toContain('password_contains_phone');
    }
  });

  it('rejects unknown fields and a malformed email', () => {
    expect(ConsoleRegisterBodySchema.safeParse({ ...register, role: 'admin' }).success).toBe(false);
    expect(
      ConsoleRegisterBodySchema.safeParse({ ...register, email: 'not-an-email' }).success,
    ).toBe(false);
  });
});

describe('ConsoleLoginTotpBodySchema', () => {
  it('accepts exactly one of code and recoveryCode', () => {
    expect(ConsoleLoginTotpBodySchema.safeParse({ mfaToken: 't', code: '123456' }).success).toBe(
      true,
    );
    expect(
      ConsoleLoginTotpBodySchema.safeParse({ mfaToken: 't', recoveryCode: 'ABCD-EFGH' }).success,
    ).toBe(true);
  });

  it('rejects both and neither', () => {
    expect(
      ConsoleLoginTotpBodySchema.safeParse({
        mfaToken: 't',
        code: '123456',
        recoveryCode: 'ABCD-EFGH',
      }).success,
    ).toBe(false);
    expect(ConsoleLoginTotpBodySchema.safeParse({ mfaToken: 't' }).success).toBe(false);
  });
});

describe('ConsolePasswordResetBodySchema', () => {
  it('enforces the policy against the phone before the OTP is spent', () => {
    const result = ConsolePasswordResetBodySchema.safeParse({
      phone: '+9779812345678',
      code: '123456',
      newPassword: 'short',
    });
    expect(result.success).toBe(false);
  });
});

describe('TotpEnrollConfirmBodySchema', () => {
  it('accepts code alone (session flow) and code with enrollToken', () => {
    expect(TotpEnrollConfirmBodySchema.safeParse({ code: '123456' }).success).toBe(true);
    expect(
      TotpEnrollConfirmBodySchema.safeParse({ code: '123456', enrollToken: 't' }).success,
    ).toBe(true);
    expect(TotpEnrollConfirmBodySchema.safeParse({ enrollToken: 't' }).success).toBe(false);
  });
});

describe('TotpEnrollStartBodySchema', () => {
  it('accepts first-time shapes and rotation proof, refuses code+recoveryCode', () => {
    expect(TotpEnrollStartBodySchema.safeParse({}).success).toBe(true);
    expect(TotpEnrollStartBodySchema.safeParse({ enrollToken: 't' }).success).toBe(true);
    expect(
      TotpEnrollStartBodySchema.safeParse({ password: 'correct-password', code: '123456' }).success,
    ).toBe(true);
    expect(
      TotpEnrollStartBodySchema.safeParse({
        password: 'correct-password',
        recoveryCode: 'ABCD-EFGH-JKMN-PQRS',
      }).success,
    ).toBe(true);
    expect(
      TotpEnrollStartBodySchema.safeParse({
        password: 'correct-password',
        code: '123456',
        recoveryCode: 'ABCD-EFGH-JKMN-PQRS',
      }).success,
    ).toBe(false);
  });
});
