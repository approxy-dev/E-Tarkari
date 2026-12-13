import { describe, expect, it } from 'vitest';
import {
  AdminRefundListQuerySchema,
  AdminRefundSchema,
  FailRefundBodySchema,
} from './refunds.schema.js';

/**
 * Admin refund wire shapes (T5.05): the queue query, the row
 * (derived method/destination, age), and the fail body whose
 * reason is required — a silent fail is not recordable.
 */
describe('AdminRefundListQuerySchema', () => {
  it('accepts a status slice with paging, and the bare queue', () => {
    expect(AdminRefundListQuerySchema.parse({})).toEqual({});
    expect(AdminRefundListQuerySchema.parse({ status: 'pending', limit: '20' })).toEqual({
      status: 'pending',
      limit: 20,
    });
  });

  it('refuses an unknown status and unknown keys', () => {
    expect(() => AdminRefundListQuerySchema.parse({ status: 'queued' })).toThrow();
    expect(() => AdminRefundListQuerySchema.parse({ customerId: 'x' })).toThrow();
  });
});

describe('FailRefundBodySchema', () => {
  it('requires a non-blank reason and trims it', () => {
    expect(FailRefundBodySchema.parse({ reason: '  duplicate of refund 9  ' })).toEqual({
      reason: 'duplicate of refund 9',
    });
    expect(() => FailRefundBodySchema.parse({})).toThrow();
    expect(() => FailRefundBodySchema.parse({ reason: '   ' })).toThrow();
    expect(() => FailRefundBodySchema.parse({ reason: 'x'.repeat(501) })).toThrow();
  });
});

describe('AdminRefundSchema', () => {
  it('carries the derived method/destination and queue age', () => {
    const refund = AdminRefundSchema.parse({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      orderId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      orderNumber: '1042',
      storeId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      customer: {
        id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        fullName: 'Test Customer',
        phone: '+9779800000000',
      },
      paymentId: null,
      returnRequestId: null,
      method: 'cod',
      destination: 'wallet',
      amount: '50.00',
      status: 'pending',
      reason: 'spoiled item',
      providerRef: null,
      processedBy: null,
      createdAt: '2026-12-14T00:00:00.000Z',
      processedAt: null,
      ageSeconds: 3600,
    });
    expect(refund.destination).toBe('wallet');
    expect(refund.ageSeconds).toBe(3600);
  });
});
