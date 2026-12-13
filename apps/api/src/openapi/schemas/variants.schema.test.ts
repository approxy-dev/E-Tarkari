import { describe, expect, it } from 'vitest';
import {
  CreateVariantBodySchema,
  UpdateVariantBodySchema,
  VariantListQuerySchema,
} from './variants.schema.js';

/**
 * Variant wire shapes (T3.07): decimal strings or nothing, bilingual
 * names, code formats, PATCH-at-least-one-field. Semantic rules
 * (mrp ≥ price etc.) are the service's merged-state check, tested in
 * variant-rules.test.ts / variants.service.test.ts.
 */

const CREATE = {
  nameEn: '500 g pack',
  nameNe: '५०० ग्राम प्याक',
  unit: 'pack',
  baseQty: '0.500',
  price: '55.00',
};

describe('CreateVariantBodySchema', () => {
  it('accepts decimal strings and defaults the rest away', () => {
    const parsed = CreateVariantBodySchema.parse(CREATE);
    expect(parsed.price).toBe('55.00');
    expect(parsed.allowFractional).toBeUndefined();
  });

  it('refuses JSON numbers for money and quantities (floats never carry money)', () => {
    for (const field of ['price', 'mrp', 'baseQty', 'minOrderQty', 'qtyStep', 'maxOrderQty']) {
      const result = CreateVariantBodySchema.safeParse({ ...CREATE, [field]: 55.1 });
      expect(result.success, field).toBe(false);
    }
  });

  it('refuses malformed decimals: sign, exponent, excess precision, overflow width', () => {
    for (const price of ['-55.00', '5.5e1', '55.100', '10000000000.00', 'Rs 55']) {
      expect(CreateVariantBodySchema.safeParse({ ...CREATE, price }).success, price).toBe(false);
    }
    for (const baseQty of ['0.0001', '-0.5', '10000000']) {
      expect(CreateVariantBodySchema.safeParse({ ...CREATE, baseQty }).success, baseQty).toBe(
        false,
      );
    }
  });

  it('both names required; unknown fields refused (no sortOrder/default flag exists)', () => {
    expect(CreateVariantBodySchema.safeParse({ ...CREATE, nameNe: undefined }).success).toBe(false);
    expect(CreateVariantBodySchema.safeParse({ ...CREATE, sortOrder: 1 }).success).toBe(false);
    expect(CreateVariantBodySchema.safeParse({ ...CREATE, isDefault: true }).success).toBe(false);
  });

  it('sku/barcode are space-free codes; null clears', () => {
    expect(CreateVariantBodySchema.safeParse({ ...CREATE, sku: 'TOM-500G' }).success).toBe(true);
    expect(CreateVariantBodySchema.safeParse({ ...CREATE, sku: 'TOM 500G' }).success).toBe(false);
    expect(CreateVariantBodySchema.safeParse({ ...CREATE, barcode: '8901234567890' }).success).toBe(
      true,
    );
    expect(CreateVariantBodySchema.safeParse({ ...CREATE, sku: null }).success).toBe(true);
  });

  it('weightGrams is a positive integer when present', () => {
    expect(CreateVariantBodySchema.safeParse({ ...CREATE, weightGrams: 500 }).success).toBe(true);
    expect(CreateVariantBodySchema.safeParse({ ...CREATE, weightGrams: 0 }).success).toBe(false);
    expect(CreateVariantBodySchema.safeParse({ ...CREATE, weightGrams: 1.5 }).success).toBe(false);
  });
});

describe('UpdateVariantBodySchema', () => {
  it('requires at least one field', () => {
    expect(UpdateVariantBodySchema.safeParse({}).success).toBe(false);
    expect(UpdateVariantBodySchema.safeParse({ price: '60.00' }).success).toBe(true);
    expect(UpdateVariantBodySchema.safeParse({ mrp: null }).success).toBe(true);
  });
});

describe('VariantListQuerySchema', () => {
  it('includeInactive is the literal true/false spelling only', () => {
    expect(VariantListQuerySchema.parse({}).includeInactive).toBeUndefined();
    expect(VariantListQuerySchema.parse({ includeInactive: 'true' }).includeInactive).toBe(true);
    expect(VariantListQuerySchema.safeParse({ includeInactive: 'yes' }).success).toBe(false);
  });
});
