import { describe, expect, it } from 'vitest';
import {
  ApproveReturnBodySchema,
  CreateReturnBodySchema,
  RejectReturnBodySchema,
  ReturnDetailSchema,
  ReturnListQuerySchema,
} from './returns.schema.js';

/**
 * Return wire shapes (T5.06): the claim body (decimal-string
 * quantities, photo upload ids), the list query, the decision
 * bodies (reject reason required), and the detail with its
 * settlement ids.
 */
const ITEM_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const UPLOAD_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

describe('CreateReturnBodySchema', () => {
  it('accepts a claim with photo ids and defaults photos to none', () => {
    expect(
      CreateReturnBodySchema.parse({
        items: [{ orderItemId: ITEM_ID, quantity: '0.500' }],
        reason: 'not_fresh',
        resolution: 'store_credit',
        photoUploadIds: [UPLOAD_ID],
      }),
    ).toMatchObject({ resolution: 'store_credit', photoUploadIds: [UPLOAD_ID] });
    expect(
      CreateReturnBodySchema.parse({
        items: [{ orderItemId: ITEM_ID, quantity: '1' }],
        reason: 'damaged',
        resolution: 'refund',
      }).photoUploadIds,
    ).toEqual([]);
  });

  it('refuses JSON-number quantities, empty items, and unknown keys/reasons', () => {
    expect(() =>
      CreateReturnBodySchema.parse({
        items: [{ orderItemId: ITEM_ID, quantity: 0.5 }],
        reason: 'damaged',
        resolution: 'refund',
      }),
    ).toThrow();
    expect(() =>
      CreateReturnBodySchema.parse({ items: [], reason: 'damaged', resolution: 'refund' }),
    ).toThrow();
    expect(() =>
      CreateReturnBodySchema.parse({
        items: [{ orderItemId: ITEM_ID, quantity: '1' }],
        reason: 'changed_mind',
        resolution: 'refund',
      }),
    ).toThrow();
    expect(() =>
      CreateReturnBodySchema.parse({
        items: [{ orderItemId: ITEM_ID, quantity: '1' }],
        reason: 'damaged',
        resolution: 'refund',
        amount: '100.00',
      }),
    ).toThrow();
  });
});

describe('ReturnListQuerySchema', () => {
  it('accepts a status slice with paging, refuses unknown status/keys', () => {
    expect(ReturnListQuerySchema.parse({ status: 'requested', limit: '20' })).toEqual({
      status: 'requested',
      limit: 20,
    });
    expect(() => ReturnListQuerySchema.parse({ status: 'queued' })).toThrow();
    expect(() => ReturnListQuerySchema.parse({ storeId: 'x' })).toThrow();
  });
});

describe('decision bodies', () => {
  it('approve note is optional and trimmed; reject reason is required', () => {
    expect(ApproveReturnBodySchema.parse({})).toEqual({});
    expect(ApproveReturnBodySchema.parse({ note: '  photo is clear  ' })).toEqual({
      note: 'photo is clear',
    });
    expect(RejectReturnBodySchema.parse({ reason: '  outside window  ' })).toEqual({
      reason: 'outside window',
    });
    expect(() => RejectReturnBodySchema.parse({})).toThrow();
    expect(() => RejectReturnBodySchema.parse({ reason: '   ' })).toThrow();
  });
});

describe('ReturnDetailSchema', () => {
  it('carries lines, photos and settlement ids', () => {
    const detail = ReturnDetailSchema.parse({
      id: ITEM_ID,
      orderId: UPLOAD_ID,
      orderNumber: '1042',
      storeId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      customer: {
        id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        fullName: 'Test Customer',
        phone: '+9779800000000',
      },
      status: 'completed',
      reason: 'not_fresh',
      description: null,
      resolution: 'refund',
      amount: '90.00',
      refundId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      replacementOrderId: null,
      replacementOrderNumber: null,
      reviewedBy: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
      reviewedAt: '2026-12-14T01:00:00.000Z',
      reviewNote: null,
      createdAt: '2026-12-14T00:00:00.000Z',
      updatedAt: '2026-12-14T02:00:00.000Z',
      items: [
        {
          orderItemId: ITEM_ID,
          variantId: UPLOAD_ID,
          productNameEn: 'Tomato',
          productNameNe: 'गोलभेँडा',
          variantNameEn: 'Per kg',
          variantNameNe: 'प्रति केजी',
          unit: 'kg',
          quantity: '1.000',
          quantityFulfilled: '2.000',
          unitPrice: '100.00',
          lineTotal: '200.00',
          amount: '90.00',
        },
      ],
      photos: [{ uploadId: UPLOAD_ID }],
    });
    expect(detail.amount).toBe('90.00');
    expect(detail.items[0]?.amount).toBe('90.00');
  });
});
