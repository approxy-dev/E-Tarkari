import { describe, expect, it } from 'vitest';
import {
  DB_ENUM_VALUES,
  ORDER_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_PURPOSES,
  USER_ROLES,
  isEnumValue,
} from './index';

describe('DB enum mirrors', () => {
  it('match the values in Table_05.sql section 1', () => {
    // Kept as literal expectations: if a migration changes the DB enum, this test
    // forces a matching change here in the same PR.
    expect(USER_ROLES).toEqual(['admin', 'store_owner', 'store_staff', 'customer', 'rider']);
    expect(ORDER_STATUSES).toEqual([
      'pending',
      'accepted',
      'rejected',
      'preparing',
      'ready_for_pickup',
      'rider_assigned',
      'picked_up',
      'delivered',
      'cancelled',
    ]);
    expect(PAYMENT_METHODS).toEqual(['cod', 'esewa', 'khalti', 'wallet']);
    // 0008 (T5.01) payment_purpose.
    expect(PAYMENT_PURPOSES).toEqual(['order', 'wallet_topup']);
  });

  it('expose every enum through DB_ENUM_VALUES', () => {
    expect(Object.keys(DB_ENUM_VALUES)).toHaveLength(29);
    for (const values of Object.values(DB_ENUM_VALUES)) {
      expect(values.length).toBeGreaterThan(0);
      expect(new Set(values).size).toBe(values.length);
    }
  });
});

describe('isEnumValue', () => {
  it('guards runtime input', () => {
    expect(isEnumValue(ORDER_STATUSES, 'pending')).toBe(true);
    expect(isEnumValue(ORDER_STATUSES, 'invented')).toBe(false);
    expect(isEnumValue(ORDER_STATUSES, 3)).toBe(false);
    expect(isEnumValue(ORDER_STATUSES, undefined)).toBe(false);
  });
});
