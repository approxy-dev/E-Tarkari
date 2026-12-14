import { describe, expect, it } from 'vitest';
import {
  AdminOfferListQuerySchema,
  CreateOfferBodySchema,
  OfferDecisionBodySchema,
  StoreOfferListQuerySchema,
  UpdateOfferBodySchema,
} from './offers.schema.js';

/**
 * Offer wire shapes (T4.06): decimal strings only, strict bodies,
 * the code charset, and the management flag's enum-bool spelling.
 * Semantic rules live in `offers.rules.test.ts`.
 */

const VALID = {
  titleEn: 'Festival sale',
  titleNe: 'चाडपर्व छुट',
  discountType: 'percentage',
  discountValue: '10.00',
  startsAt: '2026-12-20T00:00:00.000Z',
  endsAt: '2026-12-27T00:00:00.000Z',
};

describe('CreateOfferBodySchema', () => {
  it('accepts the canonical body and a code-less auto sale', () => {
    expect(CreateOfferBodySchema.safeParse({ ...VALID, code: 'fest50' }).success).toBe(true);
    expect(CreateOfferBodySchema.safeParse({ ...VALID, code: null }).success).toBe(true);
    expect(CreateOfferBodySchema.safeParse(VALID).success).toBe(true);
  });

  it('refuses JSON-number money, unknown fields and a missing Nepali title', () => {
    expect(CreateOfferBodySchema.safeParse({ ...VALID, discountValue: 10 }).success).toBe(false);
    expect(CreateOfferBodySchema.safeParse({ ...VALID, scope: 'platform' }).success).toBe(false);
    expect(CreateOfferBodySchema.safeParse({ ...VALID, appliesTo: 'products' }).success).toBe(
      false,
    );
    const { titleNe: _titleNe, ...noNepali } = VALID;
    expect(CreateOfferBodySchema.safeParse(noNepali).success).toBe(false);
  });

  it('code charset and length', () => {
    for (const code of ['AB', 'HAS SPACE', '-LEADING', 'x'.repeat(41), '']) {
      expect(CreateOfferBodySchema.safeParse({ ...VALID, code }).success, code).toBe(false);
    }
    expect(CreateOfferBodySchema.safeParse({ ...VALID, code: 'SAVE-10_X' }).success).toBe(true);
  });

  it('targets are typed, capped and strict', () => {
    const id = '55555555-5555-4555-8555-555555555555';
    expect(
      CreateOfferBodySchema.safeParse({ ...VALID, targets: [{ type: 'product', id }] }).success,
    ).toBe(true);
    expect(
      CreateOfferBodySchema.safeParse({ ...VALID, targets: [{ type: 'store', id }] }).success,
    ).toBe(false);
    expect(
      CreateOfferBodySchema.safeParse({
        ...VALID,
        targets: Array.from({ length: 101 }, () => ({ type: 'product', id })),
      }).success,
    ).toBe(false);
  });

  it('timestamps need an offset-bearing ISO instant', () => {
    expect(CreateOfferBodySchema.safeParse({ ...VALID, startsAt: '2026-12-20' }).success).toBe(
      false,
    );
    expect(
      CreateOfferBodySchema.safeParse({ ...VALID, startsAt: '2026-12-20T00:00:00+05:45' }).success,
    ).toBe(true);
  });
});

describe('UpdateOfferBodySchema', () => {
  it('requires at least one field; nulls clear nullable fields', () => {
    expect(UpdateOfferBodySchema.safeParse({}).success).toBe(false);
    expect(UpdateOfferBodySchema.safeParse({ code: null }).success).toBe(true);
    expect(UpdateOfferBodySchema.safeParse({ maxDiscountAmount: null }).success).toBe(true);
    expect(UpdateOfferBodySchema.safeParse({ targets: [] }).success).toBe(true);
    expect(UpdateOfferBodySchema.safeParse({ titleEn: null }).success).toBe(false);
  });
});

describe('decision and list query shapes', () => {
  it('decision body may be empty; reason is bounded', () => {
    expect(OfferDecisionBodySchema.safeParse({}).success).toBe(true);
    expect(OfferDecisionBodySchema.safeParse({ reason: 'ok' }).success).toBe(true);
    expect(OfferDecisionBodySchema.safeParse({ reason: 'x'.repeat(501) }).success).toBe(false);
  });

  it('management is the enum-bool spelling, transformed', () => {
    const parsed = StoreOfferListQuerySchema.parse({ management: 'true' });
    expect(parsed.management).toBe(true);
    expect(StoreOfferListQuerySchema.safeParse({ management: 'yes' }).success).toBe(false);
    expect(StoreOfferListQuerySchema.safeParse({ approval: 'pending' }).success).toBe(true);
    expect(StoreOfferListQuerySchema.safeParse({ approval: 'live' }).success).toBe(false);
  });
});

describe('AdminOfferListQuerySchema (T7.04 harmonisation)', () => {
  it('accepts the status alias and oldest-first queue order', () => {
    expect(AdminOfferListQuerySchema.safeParse({ status: 'pending' }).success).toBe(true);
    expect(
      AdminOfferListQuerySchema.safeParse({ approval: 'pending', status: 'pending' }).success,
    ).toBe(true);
    expect(AdminOfferListQuerySchema.safeParse({ order: 'oldest' }).success).toBe(true);
    expect(AdminOfferListQuerySchema.safeParse({}).success).toBe(true);
  });

  it('refuses a status/approval disagreement and unknown orders', () => {
    const conflict = AdminOfferListQuerySchema.safeParse({
      approval: 'pending',
      status: 'approved',
    });
    expect(conflict.success).toBe(false);
    if (!conflict.success) {
      expect(conflict.error.issues[0]?.path).toEqual(['status']);
    }
    expect(AdminOfferListQuerySchema.safeParse({ order: 'random' }).success).toBe(false);
  });
});
