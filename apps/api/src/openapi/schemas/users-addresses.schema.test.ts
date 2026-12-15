import { describe, expect, it } from 'vitest';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import { CreateAddressBodySchema, UpdateAddressBodySchema } from './addresses.schema.js';
import { AdminUserStatusBodySchema, UpdateProfileBodySchema } from './users.schema.js';

/**
 * The T2.15 request contracts, at the pipe the controllers actually use:
 * Nepal bounding box, coordinate pairing, phone normalization, email
 * lowercasing, and the empty-patch refusals.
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

describe('UpdateProfileBodySchema', () => {
  it('trims the name and lowercases the email', () => {
    expect(
      parse(UpdateProfileBodySchema, { fullName: '  New Name ', email: 'User@Example.COM' }),
    ).toEqual({ fullName: 'New Name', email: 'user@example.com' });
  });

  it('accepts a null email (clear it) and a language change', () => {
    expect(parse(UpdateProfileBodySchema, { email: null })).toEqual({ email: null });
    expect(parse(UpdateProfileBodySchema, { preferredLanguage: 'en' })).toEqual({
      preferredLanguage: 'en',
    });
  });

  it('rejects an empty patch, a short name, a bad email and unknown fields', () => {
    expect(fieldsOf(UpdateProfileBodySchema, {}).length).toBeGreaterThan(0);
    expect(fieldsOf(UpdateProfileBodySchema, { fullName: 'A' })).toContainEqual({
      field: 'fullName',
      rule: 'min_length_2',
    });
    expect(fieldsOf(UpdateProfileBodySchema, { email: 'not-an-email' }).length).toBeGreaterThan(0);
    expect(fieldsOf(UpdateProfileBodySchema, { role: 'admin' }).length).toBeGreaterThan(0);
    expect(fieldsOf(UpdateProfileBodySchema, { phone: '+9779812345678' }).length).toBeGreaterThan(
      0,
    );
  });
});

describe('AdminUserStatusBodySchema', () => {
  it('requires a reason and only the two movable statuses', () => {
    expect(parse(AdminUserStatusBodySchema, { status: 'suspended', reason: ' abuse ' })).toEqual({
      status: 'suspended',
      reason: 'abuse',
    });
    expect(fieldsOf(AdminUserStatusBodySchema, { status: 'suspended' }).length).toBeGreaterThan(0);
    expect(fieldsOf(AdminUserStatusBodySchema, { status: 'deleted', reason: 'x' })).toContainEqual({
      field: 'status',
      rule: 'not_allowed',
    });
    expect(
      fieldsOf(AdminUserStatusBodySchema, { status: 'active', reason: '   ' }).length,
    ).toBeGreaterThan(0);
  });
});

describe('CreateAddressBodySchema', () => {
  const valid = { addressText: 'Main Road, Kathmandu', latitude: 28.687, longitude: 80.589 };

  it('accepts a Nepal pin and normalizes the recipient phone', () => {
    expect(parse(CreateAddressBodySchema, { ...valid, recipientPhone: '09812345678' })).toEqual({
      ...valid,
      recipientPhone: '+9779812345678',
    });
  });

  it('accepts the bounding-box corners and rejects outside Nepal', () => {
    expect(
      parse(CreateAddressBodySchema, { ...valid, latitude: 26.3, longitude: 80.0 }),
    ).toBeTruthy();
    expect(
      parse(CreateAddressBodySchema, { ...valid, latitude: 30.5, longitude: 88.3 }),
    ).toBeTruthy();
    for (const body of [
      { ...valid, latitude: 26.29 },
      { ...valid, latitude: 30.51 },
      { ...valid, longitude: 79.99 },
      { ...valid, longitude: 88.31 },
      // Kathmandu with the coordinates swapped: each number is plausible,
      // the pair is not in Nepal.
      { ...valid, latitude: 85.324, longitude: 27.717 },
    ]) {
      expect(fieldsOf(CreateAddressBodySchema, body).length).toBeGreaterThan(0);
    }
  });

  it('rejects a bad recipient phone, an out-of-range ward and unknown fields', () => {
    expect(fieldsOf(CreateAddressBodySchema, { ...valid, recipientPhone: '12345' })).toContainEqual(
      { field: 'recipientPhone', rule: 'phone_invalid' },
    );
    expect(fieldsOf(CreateAddressBodySchema, { ...valid, wardNo: 36 }).length).toBeGreaterThan(0);
    expect(fieldsOf(CreateAddressBodySchema, { ...valid, wardNo: 0 }).length).toBeGreaterThan(0);
    expect(fieldsOf(CreateAddressBodySchema, { ...valid, userId: 'x' }).length).toBeGreaterThan(0);
  });
});

describe('UpdateAddressBodySchema', () => {
  it('accepts a partial update and null-clearing optional fields', () => {
    expect(parse(UpdateAddressBodySchema, { label: null, wardNo: null })).toEqual({
      label: null,
      wardNo: null,
    });
    expect(parse(UpdateAddressBodySchema, { isDefault: true })).toEqual({ isDefault: true });
  });

  it('requires latitude and longitude together', () => {
    expect(fieldsOf(UpdateAddressBodySchema, { latitude: 28.7 })).toContainEqual({
      field: 'longitude',
      rule: 'coordinates_pair',
    });
    expect(fieldsOf(UpdateAddressBodySchema, { longitude: 80.6 })).toContainEqual({
      field: 'latitude',
      rule: 'coordinates_pair',
    });
    expect(parse(UpdateAddressBodySchema, { latitude: 28.7, longitude: 80.6 })).toEqual({
      latitude: 28.7,
      longitude: 80.6,
    });
  });

  it('rejects an empty patch', () => {
    expect(fieldsOf(UpdateAddressBodySchema, {}).length).toBeGreaterThan(0);
  });
});
