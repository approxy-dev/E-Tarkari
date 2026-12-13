import { describe, expect, it } from 'vitest';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe.js';
import { AppError } from '../common/errors/app-error.js';
import { passwordRuleMessageKey, passwordSchema } from './password.schema.js';
import type { PasswordRule } from './password-policy.js';

/**
 * The schema is the boundary between the policy and the request: what a client
 * receives for a rejected password. These tests check the shape that reaches
 * the client — field and rule, never the password — and the rule-to-message
 * mapping, because a mismatch there renders a rule name in the UI.
 */

const pipe = new ZodValidationPipe(passwordSchema());

/** The `{field, rule}` pairs the pipe produces for a rejected password. */
function findings(password: string, phone?: string): { field: string; rule: string }[] {
  const scoped = new ZodValidationPipe(passwordSchema(phone === undefined ? {} : { phone }));
  try {
    scoped.transform(password);
  } catch (error) {
    if (error instanceof AppError) {
      return (error.params?.fields as { field: string; rule: string }[]) ?? [];
    }
    throw error;
  }
  return [];
}

/** True when the schema accepts the value. */
function accepts(password: string): boolean {
  try {
    pipe.transform(password);
    return true;
  } catch {
    return false;
  }
}

describe('passwordSchema', () => {
  it('accepts a passphrase', () => {
    expect(accepts('kestrel-oak')).toBe(true);
  });

  it('rejects a password below the length floor with the policy rule', () => {
    const found = findings('short');
    expect(found).toContainEqual({ field: '(body)', rule: 'password_too_short' });
  });

  it('rejects a common password with the policy rule, not "custom"', () => {
    // The reason `ruleFor` reads `params.rule`: a client cannot translate
    // 'custom' into a sentence.
    const found = findings('password2024');
    expect(found.map((f) => f.rule)).toContain('password_too_common');
    expect(found.map((f) => f.rule)).not.toContain('custom');
  });

  it('reports every broken rule at once', () => {
    // 'aaaa2024' is 8 characters and a long run: two distinct findings, so the
    // client can show both sentences in one round trip.
    const rulesFound = findings('aaaa2024').map((f) => f.rule);
    expect(rulesFound).toContain('password_too_short');
    expect(rulesFound).toContain('password_repeated');
  });

  it('rejects a password containing the phone number', () => {
    expect(findings('nepal-9812345678', '9812345678').map((f) => f.rule)).toContain(
      'password_contains_phone',
    );
  });

  it('never includes the password in the error', () => {
    // A validation error is the easiest place for a password to reach a log or
    // a client-side reporter.
    const password = 'password2024';
    const cell = JSON.stringify(findings(password));
    expect(cell).not.toContain(password);
    expect(cell).not.toContain('2024');
  });

  it('caps the input length before the policy runs', () => {
    // Argon2 cost is proportional to input, and a 10 000-character field is a
    // cheap way to make the server work.
    expect(accepts('a'.repeat(513))).toBe(false);
  });

  it('applies the field path the client sent', async () => {
    // A nested DTO must highlight `newPassword`, not `password`.
    const { z } = await import('zod');
    const nested = new ZodValidationPipe(z.object({ newPassword: passwordSchema() }));
    try {
      nested.transform({ newPassword: 'short' });
      throw new Error('expected rejection');
    } catch (error) {
      const params = (error as AppError).params?.fields as { field: string }[];
      expect(params[0]?.field).toBe('newPassword');
    }
  });
});

describe('passwordRuleMessageKey', () => {
  it('maps every rule to an existing dictionary key', async () => {
    // The mapping and the dictionaries must agree; a renamed key would render
    // the raw rule name in the UI.
    const { t } = await import('@etarkari/shared/i18n');
    const rules: PasswordRule[] = [
      'password_too_short',
      'password_too_long',
      'password_too_common',
      'password_contains_phone',
      'password_repeated',
      'password_sequential',
    ];
    for (const rule of rules) {
      const key = passwordRuleMessageKey(rule);
      expect(key).toMatch(/^validation\.password\.[a-zA-Z]+$/);
      for (const language of ['en', 'ne'] as const) {
        const message = t(key, language);
        // `t` returns the key itself when it is missing.
        expect(message, `${language}:${key}`).not.toBe(key);
        expect(message.length).toBeGreaterThan(5);
      }
    }
  });

  it('uses the camelCase suffix the dictionaries hold', () => {
    // The policy speaks snake_case; the dictionaries hold camelCase under
    // `validation.password`. This is the only place the two meet.
    expect(passwordRuleMessageKey('password_too_short')).toBe('validation.password.tooShort');
    expect(passwordRuleMessageKey('password_contains_phone')).toBe(
      'validation.password.containsPhone',
    );
  });
});
