import { describe, expect, it } from 'vitest';
import {
  CreateMovementBodySchema,
  MovementListQuerySchema,
  UpdateThresholdBodySchema,
} from './inventory.schema.js';

/**
 * Inventory wire shapes (T3.08): quantities are signed decimal
 * strings, the movement enum is the store-writable reasons only
 * (database reasons are the same 422 as any invalid enum), history
 * may filter on every reason, and the threshold PATCH accepts
 * nothing but the threshold.
 */

const PRODUCT_ID = '88888888-8888-4888-8888-888888888888';

describe('CreateMovementBodySchema', () => {
  it('accepts a signed decimal-string movement', () => {
    expect(
      CreateMovementBodySchema.parse({
        productId: PRODUCT_ID,
        reason: 'spoilage',
        quantity: '-2.500',
        note: '  wilted  ',
      }),
    ).toEqual({ productId: PRODUCT_ID, reason: 'spoilage', quantity: '-2.500', note: 'wilted' });
  });

  it('refuses the reasons only the database writes', () => {
    for (const reason of ['sale', 'reservation', 'reservation_release']) {
      expect(
        CreateMovementBodySchema.safeParse({ productId: PRODUCT_ID, reason, quantity: '1' })
          .success,
        reason,
      ).toBe(false);
    }
  });

  it('refuses JSON numbers, malformed decimals and unknown fields', () => {
    for (const quantity of [2.5, '2.5000', '1e3', '+2', '']) {
      expect(
        CreateMovementBodySchema.safeParse({ productId: PRODUCT_ID, reason: 'restock', quantity })
          .success,
        String(quantity),
      ).toBe(false);
    }
    expect(
      CreateMovementBodySchema.safeParse({
        productId: PRODUCT_ID,
        reason: 'restock',
        quantity: '1',
        createdBy: PRODUCT_ID,
      }).success,
    ).toBe(false);
  });
});

describe('UpdateThresholdBodySchema', () => {
  it('accepts only an unsigned threshold string', () => {
    expect(UpdateThresholdBodySchema.parse({ lowStockThreshold: '5.000' })).toEqual({
      lowStockThreshold: '5.000',
    });
    expect(UpdateThresholdBodySchema.parse({ lowStockThreshold: '0' })).toEqual({
      lowStockThreshold: '0',
    });
    for (const body of [
      { lowStockThreshold: '-1' },
      { lowStockThreshold: 5 },
      { lowStockThreshold: '5', quantityOnHand: '99' },
      {},
    ]) {
      expect(UpdateThresholdBodySchema.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
  });
});

describe('MovementListQuerySchema', () => {
  it('filters on every reason, including database-written ones', () => {
    expect(MovementListQuerySchema.parse({ reason: 'reservation_release' })).toEqual({
      reason: 'reservation_release',
    });
    expect(MovementListQuerySchema.safeParse({ reason: 'theft' }).success).toBe(false);
    expect(MovementListQuerySchema.safeParse({ productId: 'not-a-uuid' }).success).toBe(false);
  });
});
