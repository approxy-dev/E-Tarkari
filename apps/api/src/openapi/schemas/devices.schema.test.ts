import { describe, expect, it } from 'vitest';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import {
  MAX_PUSH_TOKEN_LENGTH,
  RegisterDeviceBodySchema,
  UnregisterDeviceBodySchema,
} from './devices.schema.js';

/**
 * The T2.16 request contracts, at the pipe the controller actually uses:
 * platform enum, the 4096 cap, trimming, and the whitespace/control refusal.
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

describe('RegisterDeviceBodySchema', () => {
  it('accepts each platform the database CHECK allows', () => {
    for (const platform of ['ios', 'android', 'web']) {
      expect(parse(RegisterDeviceBodySchema, { pushToken: 'push-abc', platform })).toEqual({
        pushToken: 'push-abc',
        platform,
      });
    }
  });

  it('accepts provider shapes a whitelist would reject', () => {
    // Expo brackets and a web-push endpoint URL are both legitimate tokens.
    for (const pushToken of [
      'ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]',
      'https://fcm.googleapis.com/fcm/send/abc:APA91b-example_token',
    ]) {
      expect(parse(RegisterDeviceBodySchema, { pushToken, platform: 'web' }).pushToken).toBe(
        pushToken,
      );
    }
  });

  it('trims surrounding whitespace, matching the logout field', () => {
    expect(
      parse(RegisterDeviceBodySchema, { pushToken: '  push-abc\n', platform: 'ios' }).pushToken,
    ).toBe('push-abc');
  });

  it('accepts a token at the 4096 cap and rejects one past it', () => {
    const atCap = 'a'.repeat(MAX_PUSH_TOKEN_LENGTH);
    expect(
      parse(RegisterDeviceBodySchema, { pushToken: atCap, platform: 'android' }).pushToken,
    ).toBe(atCap);
    expect(
      fieldsOf(RegisterDeviceBodySchema, { pushToken: `${atCap}a`, platform: 'android' }),
    ).toContainEqual({ field: 'pushToken', rule: `max_length_${MAX_PUSH_TOKEN_LENGTH}` });
  });

  it('rejects an empty or whitespace-only token', () => {
    for (const pushToken of ['', '   ', '\n\t']) {
      expect(fieldsOf(RegisterDeviceBodySchema, { pushToken, platform: 'ios' })).toContainEqual({
        field: 'pushToken',
        rule: 'min_length_1',
      });
    }
  });

  it('rejects whitespace or control characters inside the token', () => {
    for (const pushToken of ['push abc', 'push\tabc', 'push\u0000abc', 'push\u007fabc']) {
      expect(fieldsOf(RegisterDeviceBodySchema, { pushToken, platform: 'ios' })).toContainEqual({
        field: 'pushToken',
        rule: 'push_token_invalid',
      });
    }
  });

  it('rejects a platform outside the enum, including wrong case', () => {
    for (const platform of ['Android', 'windows', '']) {
      expect(
        fieldsOf(RegisterDeviceBodySchema, { pushToken: 'push-abc', platform }),
      ).toContainEqual({ field: 'platform', rule: 'not_allowed' });
    }
  });

  it('rejects missing fields and unknown fields', () => {
    expect(fieldsOf(RegisterDeviceBodySchema, { platform: 'ios' }).length).toBeGreaterThan(0);
    expect(fieldsOf(RegisterDeviceBodySchema, { pushToken: 'push-abc' }).length).toBeGreaterThan(0);
    expect(
      fieldsOf(RegisterDeviceBodySchema, {
        pushToken: 'push-abc',
        platform: 'ios',
        userId: 'someone-else',
      }).length,
    ).toBeGreaterThan(0);
  });
});

describe('UnregisterDeviceBodySchema', () => {
  it('accepts a token and trims it the same way', () => {
    expect(parse(UnregisterDeviceBodySchema, { pushToken: ' push-abc ' })).toEqual({
      pushToken: 'push-abc',
    });
  });

  it('rejects empty, over-long, whitespace-bearing and unknown-field bodies', () => {
    expect(fieldsOf(UnregisterDeviceBodySchema, { pushToken: '' })).toContainEqual({
      field: 'pushToken',
      rule: 'min_length_1',
    });
    expect(
      fieldsOf(UnregisterDeviceBodySchema, {
        pushToken: 'a'.repeat(MAX_PUSH_TOKEN_LENGTH + 1),
      }),
    ).toContainEqual({ field: 'pushToken', rule: `max_length_${MAX_PUSH_TOKEN_LENGTH}` });
    expect(fieldsOf(UnregisterDeviceBodySchema, { pushToken: 'push abc' })).toContainEqual({
      field: 'pushToken',
      rule: 'push_token_invalid',
    });
    expect(
      fieldsOf(UnregisterDeviceBodySchema, { pushToken: 'push-abc', platform: 'ios' }).length,
    ).toBeGreaterThan(0);
    expect(fieldsOf(UnregisterDeviceBodySchema, {}).length).toBeGreaterThan(0);
  });
});
