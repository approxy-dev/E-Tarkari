import { describe, expect, it } from 'vitest';
import { mapDbError } from './db-error-mapper.js';

describe('mapDbError', () => {
  it('reads the exception prefix raised by DB functions', () => {
    expect(
      mapDbError({ code: 'P0001', message: 'OUT_OF_STOCK: variant 42 has 0 available' }).code,
    ).toBe('OUT_OF_STOCK');

    expect(mapDbError({ code: 'P0001', message: 'STORE_CLOSED: outside opening hours' }).code).toBe(
      'STORE_CLOSED',
    );

    expect(mapDbError({ code: 'P0001', message: 'MIN_ORDER: minimum is Rs 200' }).code).toBe(
      'MIN_ORDER_NOT_MET',
    );

    expect(mapDbError({ code: 'P0001', message: 'COUPON_LIMIT_REACHED: 1 of 1 used' }).code).toBe(
      'COUPON_LIMIT_REACHED',
    );
  });

  it('is not fooled by longer prefixes', () => {
    expect(mapDbError({ code: 'P0001', message: 'COUPON_EXPIRED: ended 2 days ago' }).code).toBe(
      'COUPON_EXPIRED',
    );
    expect(mapDbError({ code: 'P0001', message: 'COUPON_INVALID: not found' }).code).toBe(
      'COUPON_INVALID',
    );
  });

  it('maps constraint violations', () => {
    expect(mapDbError({ code: '23505', constraint: 'users_phone_live_key' }).code).toBe(
      'PHONE_TAKEN',
    );
    expect(mapDbError({ code: '23505', constraint: 'users_email_live_key' }).code).toBe(
      'EMAIL_TAKEN',
    );
  });

  it('marks serialization and deadlock as retryable', () => {
    expect(mapDbError({ code: '40001', message: 'could not serialize access' }).retryable).toBe(
      true,
    );
    expect(mapDbError({ code: '40P01', message: 'deadlock detected' }).retryable).toBe(true);
  });

  it('never leaks unknown errors as-is', () => {
    const mapped = mapDbError({ code: 'XX000', message: 'relation does not exist' });
    expect(mapped.code).toBe('INTERNAL_ERROR');
    expect(mapped.detail).toContain('relation does not exist');
  });
});
