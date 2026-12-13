import { describe, expect, it } from 'vitest';
import {
  MONEY_STRING,
  QUANTITY_STRING,
  moneyToPaisa,
  quantityToMilli,
  variantRuleViolations,
  type VariantRuleState,
} from './variant-rules.js';

/**
 * Money/quantity decimal strings and the merged-state variant rules
 * (T3.07). The point of the string discipline: no float ever decides
 * whether a price is valid or an mrp covers it.
 */

const KG_FRACTIONAL: VariantRuleState = {
  unit: 'kg',
  baseQty: '1.000',
  price: '100.00',
  mrp: '120.00',
  allowFractional: true,
  minOrderQty: '0.250',
  qtyStep: '0.250',
  maxOrderQty: '10.000',
};

const PACK_WHOLE: VariantRuleState = {
  unit: 'pack',
  baseQty: '0.500',
  price: '55.00',
  mrp: null,
  allowFractional: false,
  minOrderQty: '1.000',
  qtyStep: '1.000',
  maxOrderQty: '10.000',
};

describe('decimal string shapes', () => {
  it('money: NUMERIC(12,2) strings only', () => {
    for (const ok of ['0', '0.01', '55', '55.1', '55.10', '9999999999.99']) {
      expect(MONEY_STRING.test(ok), ok).toBe(true);
    }
    for (const bad of [
      '-1',
      '55.100',
      '1e3',
      '.5',
      '55.',
      ' 55',
      '55 ',
      '1,000.00',
      '10000000000',
    ]) {
      expect(MONEY_STRING.test(bad), bad).toBe(false);
    }
  });

  it('quantity: NUMERIC(10,3) strings only', () => {
    for (const ok of ['0', '0.001', '0.250', '1', '12.000', '9999999.999']) {
      expect(QUANTITY_STRING.test(ok), ok).toBe(true);
    }
    for (const bad of ['-0.5', '0.0001', '1e-3', '.25', '10000000']) {
      expect(QUANTITY_STRING.test(bad), bad).toBe(false);
    }
  });

  it('scales without floats', () => {
    expect(moneyToPaisa('55.10')).toBe(5510n);
    expect(moneyToPaisa('0.01')).toBe(1n);
    expect(moneyToPaisa('9999999999.99')).toBe(999999999999n);
    expect(quantityToMilli('0.250')).toBe(250n);
    expect(quantityToMilli('12.000')).toBe(12000n);
    // The classic float trap: 0.1 + 0.2 !== 0.3, but paisa are exact.
    expect(moneyToPaisa('0.10') + moneyToPaisa('0.20')).toBe(moneyToPaisa('0.30'));
  });
});

describe('variantRuleViolations', () => {
  it('accepts the seed shapes: fractional kg, whole 500 g pack, dozen of pieces', () => {
    expect(variantRuleViolations(KG_FRACTIONAL, 'kg')).toEqual([]);
    expect(variantRuleViolations(PACK_WHOLE, 'kg')).toEqual([]);
    expect(
      variantRuleViolations(
        {
          unit: 'dozen',
          baseQty: '12.000',
          price: '240.00',
          mrp: null,
          allowFractional: false,
          minOrderQty: '1.000',
          qtyStep: '1.000',
          maxOrderQty: '10.000',
        },
        'piece',
      ),
    ).toEqual([]);
  });

  it('price must be positive; mrp must cover price (chk_mrp)', () => {
    expect(variantRuleViolations({ ...KG_FRACTIONAL, price: '0.00' }, 'kg')).toContainEqual({
      field: 'price',
      rule: 'must_be_positive',
    });
    expect(
      variantRuleViolations({ ...KG_FRACTIONAL, price: '100.01', mrp: '100.00' }, 'kg'),
    ).toContainEqual({ field: 'mrp', rule: 'mrp_below_price' });
    expect(variantRuleViolations({ ...KG_FRACTIONAL, mrp: '100.00' }, 'kg')).toEqual([]);
  });

  it('quantities positive; max at least min (chk_max_qty); max need not be a step multiple', () => {
    expect(variantRuleViolations({ ...KG_FRACTIONAL, baseQty: '0' }, 'kg')).toContainEqual({
      field: 'baseQty',
      rule: 'must_be_positive',
    });
    expect(
      variantRuleViolations({ ...KG_FRACTIONAL, minOrderQty: '2', maxOrderQty: '1' }, 'kg'),
    ).toContainEqual({ field: 'maxOrderQty', rule: 'max_below_min' });
    expect(variantRuleViolations({ ...KG_FRACTIONAL, maxOrderQty: '9.900' }, 'kg')).toEqual([]);
  });

  it('whole-only: min/step/max whole (chk_whole_only + max), baseQty may be fractional', () => {
    const errors = variantRuleViolations(
      { ...PACK_WHOLE, minOrderQty: '0.500', qtyStep: '0.500', maxOrderQty: '2.500' },
      'kg',
    );
    expect(errors).toContainEqual({ field: 'minOrderQty', rule: 'whole_only' });
    expect(errors).toContainEqual({ field: 'qtyStep', rule: 'whole_only' });
    expect(errors).toContainEqual({ field: 'maxOrderQty', rule: 'whole_only' });
    // baseQty 0.500 (500 g pack) is the whole point of a pack.
    expect(variantRuleViolations(PACK_WHOLE, 'kg')).toEqual([]);
  });

  it('min must be a multiple of step, or the minimum itself is unorderable', () => {
    expect(variantRuleViolations({ ...KG_FRACTIONAL, minOrderQty: '0.300' }, 'kg')).toContainEqual({
      field: 'minOrderQty',
      rule: 'min_not_multiple_of_step',
    });
    expect(variantRuleViolations({ ...KG_FRACTIONAL, minOrderQty: '0.500' }, 'kg')).toEqual([]);
  });

  it('unit compatibility with baseUnit; pack is the wildcard, bunch may draw on mass', () => {
    expect(variantRuleViolations({ ...KG_FRACTIONAL, unit: 'litre' }, 'kg')).toContainEqual({
      field: 'unit',
      rule: 'unit_incompatible_with_base_unit',
    });
    expect(variantRuleViolations({ ...KG_FRACTIONAL, unit: 'piece' }, 'kg')).toContainEqual({
      field: 'unit',
      rule: 'unit_incompatible_with_base_unit',
    });
    expect(variantRuleViolations(PACK_WHOLE, 'litre')).toEqual([]);
    expect(variantRuleViolations({ ...PACK_WHOLE, unit: 'bunch', baseQty: '0.100' }, 'kg')).toEqual(
      [],
    );
    // Stock counted in packs sells only as packs.
    expect(variantRuleViolations({ ...KG_FRACTIONAL, unit: 'kg' }, 'pack')).toContainEqual({
      field: 'unit',
      rule: 'unit_incompatible_with_base_unit',
    });
    expect(variantRuleViolations(PACK_WHOLE, 'pack')).toEqual([]);
  });

  it('same-family differing units need the exact conversion as baseQty', () => {
    // 1 g sold from kg stock consumes 0.001; 500 g is a pack, not unit g.
    expect(variantRuleViolations({ ...KG_FRACTIONAL, unit: 'g', baseQty: '0.001' }, 'kg')).toEqual(
      [],
    );
    expect(
      variantRuleViolations({ ...KG_FRACTIONAL, unit: 'g', baseQty: '0.500' }, 'kg'),
    ).toContainEqual({ field: 'baseQty', rule: 'base_qty_must_match_unit_conversion' });
    // 1 kg sold from g stock consumes 1000, not 0.900.
    expect(
      variantRuleViolations({ ...KG_FRACTIONAL, unit: 'kg', baseQty: '1000.000' }, 'g'),
    ).toEqual([]);
    expect(
      variantRuleViolations({ ...KG_FRACTIONAL, unit: 'kg', baseQty: '900.000' }, 'g'),
    ).toContainEqual({ field: 'baseQty', rule: 'base_qty_must_match_unit_conversion' });
    // Dozen of pieces is 12; piece of dozen stock cannot be exact in 3dp.
    expect(
      variantRuleViolations({ ...PACK_WHOLE, unit: 'dozen', baseQty: '11.000' }, 'piece'),
    ).toContainEqual({ field: 'baseQty', rule: 'base_qty_must_match_unit_conversion' });
    expect(
      variantRuleViolations({ ...PACK_WHOLE, unit: 'piece', baseQty: '0.083' }, 'dozen'),
    ).toContainEqual({ field: 'unit', rule: 'unit_incompatible_with_base_unit' });
    // Same unit: baseQty is free (2 kg bag).
    expect(variantRuleViolations({ ...KG_FRACTIONAL, baseQty: '2.000' }, 'kg')).toEqual([]);
  });
});
