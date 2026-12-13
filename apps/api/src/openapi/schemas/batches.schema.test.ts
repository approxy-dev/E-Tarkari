import { describe, expect, it } from 'vitest';
import {
  BatchListQuerySchema,
  CreateBatchBodySchema,
  NearExpiryQuerySchema,
  UpdateBatchBodySchema,
} from './batches.schema.js';
import { InventoryListQuerySchema } from './inventory.schema.js';

/**
 * Batch wire shapes (T3.09): decimal-string quantities and money,
 * real calendar dates, create status narrowed to
 * available/expired, PATCH at-least-one-field with the full status
 * enum, and the near-expiry horizon bounds. Also the T3.09
 * low-stock filter spelling on the inventory list.
 */

describe('CreateBatchBodySchema', () => {
  it('accepts a full batch and trims free text', () => {
    expect(
      CreateBatchBodySchema.parse({
        batchNumber: ' KAL-1 ',
        quantity: '25.500',
        remainingQty: '20',
        costPrice: '42.50',
        harvestDate: '2026-12-13',
        expiryDate: '2026-12-20',
        supplierName: ' Kalimati Wholesale ',
      }),
    ).toEqual({
      batchNumber: 'KAL-1',
      quantity: '25.500',
      remainingQty: '20',
      costPrice: '42.50',
      harvestDate: '2026-12-13',
      expiryDate: '2026-12-20',
      supplierName: 'Kalimati Wholesale',
    });
    expect(CreateBatchBodySchema.parse({ quantity: '10' })).toEqual({ quantity: '10' });
    expect(
      CreateBatchBodySchema.parse({ quantity: '10', status: 'expired', expiryDate: '2000-01-01' })
        .status,
    ).toBe('expired');
  });

  it('refuses depleted/discarded at creation', () => {
    for (const status of ['depleted', 'discarded', 'sold_out']) {
      expect(CreateBatchBodySchema.safeParse({ quantity: '10', status }).success, status).toBe(
        false,
      );
    }
  });

  it('refuses JSON numbers, malformed decimals and unknown fields', () => {
    for (const body of [
      { quantity: 10 },
      { quantity: '10.0001' },
      { quantity: '-1' },
      { quantity: '1e3' },
      { quantity: '10', costPrice: 42.5 },
      { quantity: '10', costPrice: '42.505' },
      { quantity: '10', receivedAt: '2026-12-14T00:00:00Z' },
      { quantity: '10', productId: '88888888-8888-4888-8888-888888888888' },
      {},
    ]) {
      expect(CreateBatchBodySchema.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
  });

  it('refuses impossible and non-calendar dates', () => {
    for (const expiryDate of ['2026-02-30', '2026-13-01', '20-12-2026', '2026-12-20T00:00:00Z']) {
      expect(
        CreateBatchBodySchema.safeParse({ quantity: '10', expiryDate }).success,
        expiryDate,
      ).toBe(false);
    }
  });
});

describe('UpdateBatchBodySchema', () => {
  it('accepts partial updates including null clears and every status', () => {
    expect(UpdateBatchBodySchema.parse({ remainingQty: '0' })).toEqual({ remainingQty: '0' });
    expect(UpdateBatchBodySchema.parse({ costPrice: null, expiryDate: null })).toEqual({
      costPrice: null,
      expiryDate: null,
    });
    for (const status of ['available', 'depleted', 'expired', 'discarded']) {
      expect(UpdateBatchBodySchema.parse({ status }).status).toBe(status);
    }
  });

  it('requires at least one field and refuses unknown ones', () => {
    expect(UpdateBatchBodySchema.safeParse({}).success).toBe(false);
    expect(UpdateBatchBodySchema.safeParse({ quantityOnHand: '5' }).success).toBe(false);
    expect(UpdateBatchBodySchema.safeParse({ status: 'sold_out' }).success).toBe(false);
  });
});

describe('list queries', () => {
  it('batch list filters on status', () => {
    expect(BatchListQuerySchema.parse({})).toEqual({});
    expect(BatchListQuerySchema.parse({ status: 'available', limit: '5' })).toEqual({
      status: 'available',
      limit: 5,
    });
    expect(BatchListQuerySchema.safeParse({ status: 'sold_out' }).success).toBe(false);
  });

  it('near-expiry horizon is an integer within 0..365', () => {
    expect(NearExpiryQuerySchema.parse({})).toEqual({});
    expect(NearExpiryQuerySchema.parse({ days: '0' })).toEqual({ days: 0 });
    expect(NearExpiryQuerySchema.parse({ days: '365' })).toEqual({ days: 365 });
    for (const days of ['-1', '366', '1.5', 'soon']) {
      expect(NearExpiryQuerySchema.safeParse({ days }).success, days).toBe(false);
    }
  });

  it('inventory lowStock is the literal true/false spelling only', () => {
    expect(InventoryListQuerySchema.parse({}).lowStock).toBeUndefined();
    expect(InventoryListQuerySchema.parse({ lowStock: 'true' }).lowStock).toBe(true);
    expect(InventoryListQuerySchema.parse({ lowStock: 'false' }).lowStock).toBe(false);
    expect(InventoryListQuerySchema.safeParse({ lowStock: 'yes' }).success).toBe(false);
  });
});
