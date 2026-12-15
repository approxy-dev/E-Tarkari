import { describe, expect, it } from 'vitest';
import { AppError } from '../../common/errors/app-error.js';
import {
  cartTotals,
  flashLineTotalPaisa,
  formatMilli,
  formatPaisa,
  isUuidShape,
  lineTotalPaisa,
  reorderSkipReason,
  trimMilli,
  validateCartQuantity,
  type ReorderLineFacts,
  type VariantQtyRules,
} from './cart.rules.js';

/**
 * Cart arithmetic and quantity codes (T4.04) without a database:
 * BigInt paisa/milli totals with the `order_items.line_total`
 * half-up rounding, and the fixed min → max → step → stock order
 * with the bound in `params`.
 */

const KG_RULES: VariantQtyRules = {
  allow_fractional: true,
  min_order_qty: '0.500',
  qty_step: '0.250',
  max_order_qty: '5.000',
};
const PACK_RULES: VariantQtyRules = {
  allow_fractional: false,
  min_order_qty: '1.000',
  qty_step: '1.000',
  max_order_qty: null,
};

function codeOf(fn: () => void): AppError {
  try {
    fn();
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error('expected the validation to throw');
}

describe('cart quantity validation', () => {
  it('accepts a step multiple inside min/max and stock', () => {
    expect(() => validateCartQuantity(1500n, KG_RULES, '10.25')).not.toThrow();
    expect(() => validateCartQuantity(2000n, PACK_RULES, '20')).not.toThrow();
    // Exactly at the bounds and exactly the available stock.
    expect(() => validateCartQuantity(500n, KG_RULES, '0.5')).not.toThrow();
    expect(() => validateCartQuantity(5000n, KG_RULES, '5')).not.toThrow();
  });

  it('below the minimum is QTY_MIN_INVALID with the minimum in params', () => {
    const error = codeOf(() => validateCartQuantity(250n, KG_RULES, '10'));
    expect(error.code).toBe('QTY_MIN_INVALID');
    expect(error.statusCode).toBe(422);
    expect(error.params).toEqual({ quantity: '0.250', minOrderQty: '0.500' });
  });

  it('above the maximum is QTY_MAX_INVALID, judged before step and stock', () => {
    // 5.100 breaks max, step and stock; max wins by the fixed order.
    const error = codeOf(() => validateCartQuantity(5100n, KG_RULES, '1'));
    expect(error.code).toBe('QTY_MAX_INVALID');
    expect(error.params).toEqual({ quantity: '5.100', maxOrderQty: '5.000' });
  });

  it('off-step and fractional-whole quantities are QTY_STEP_INVALID', () => {
    const offStep = codeOf(() => validateCartQuantity(600n, KG_RULES, '10'));
    expect(offStep.code).toBe('QTY_STEP_INVALID');
    expect(offStep.params).toEqual({ quantity: '0.600', qtyStep: '0.250' });

    const fractionalPack = codeOf(() => validateCartQuantity(1500n, PACK_RULES, '20'));
    expect(fractionalPack.code).toBe('QTY_STEP_INVALID');
    expect(fractionalPack.params).toEqual({ quantity: '1.500', qtyStep: '1.000' });
  });

  it('above available stock is OUT_OF_STOCK with availableUnits trimmed', () => {
    const error = codeOf(() => validateCartQuantity(3000n, KG_RULES, '2.500'));
    expect(error.code).toBe('OUT_OF_STOCK');
    expect(error.statusCode).toBe(409);
    expect(error.params).toEqual({ quantity: '3.000', availableUnits: '2.5' });
  });

  it('a null availability skips only the stock check (non-live PATCH)', () => {
    expect(() => validateCartQuantity(3000n, KG_RULES, null)).not.toThrow();
    expect(codeOf(() => validateCartQuantity(250n, KG_RULES, null)).code).toBe('QTY_MIN_INVALID');
  });
});

describe('cart totals', () => {
  it('rounds a line half-up to the paisa, like order_items.line_total', () => {
    // 33.33 × 0.5 = 16.665 → 16.67; 10.00 × 0.333 = 3.33 exactly.
    expect(lineTotalPaisa('33.33', '0.500')).toBe(1667n);
    expect(lineTotalPaisa('10.00', '0.333')).toBe(333n);
    expect(lineTotalPaisa('55.00', '2.000')).toBe(11000n);
    // Just below the half rounds down: 33.33 × 0.499 = 16.63167.
    expect(lineTotalPaisa('33.33', '0.499')).toBe(1663n);
  });

  it('subtotal sums the rounded line totals; itemCount counts lines', () => {
    const totals = cartTotals([
      { currentUnitPrice: '100.00', quantity: '1.500' },
      { currentUnitPrice: '55.00', quantity: '2.000' },
      { currentUnitPrice: '33.33', quantity: '0.500' },
    ]);
    expect(totals.lineTotals).toEqual(['150.00', '110.00', '16.67']);
    expect(totals.subtotal).toBe('276.67');
    expect(totals.itemCount).toBe(3);
  });

  it('an empty cart totals zero', () => {
    expect(cartTotals([])).toEqual({ subtotal: '0.00', itemCount: 0, lineTotals: [] });
  });

  it('formats milli/paisa canonically and trims availability', () => {
    expect(formatMilli(1500n)).toBe('1.500');
    expect(formatMilli(0n)).toBe('0.000');
    expect(formatPaisa(5n)).toBe('0.05');
    expect(formatPaisa(123450n)).toBe('1234.50');
    expect(trimMilli(2500n)).toBe('2.5');
    expect(trimMilli(20000n)).toBe('20');
    expect(trimMilli(0n)).toBe('0');
  });

  it('uuid shape gates the item id', () => {
    expect(isUuidShape('11111111-1111-4111-8111-111111111111')).toBe(true);
    expect(isUuidShape('not-an-id')).toBe(false);
  });
});

describe('reorder skip judgement (T5.07)', () => {
  const facts = (overrides: Partial<ReorderLineFacts> = {}): ReorderLineFacts => ({
    ...KG_RULES,
    store_live: true,
    is_live: true,
    variant_store_matches: true,
    available_units: '10.25',
    ...overrides,
  });

  it('admits a live line the plain cart add would admit, stock exactly covering', () => {
    expect(reorderSkipReason(2000n, facts())).toBeNull();
    expect(reorderSkipReason(2000n, facts({ available_units: '2' }))).toBeNull();
  });

  it('judges store before variant before quantity before stock', () => {
    // Everything wrong at once: the most fundamental reason wins.
    expect(
      reorderSkipReason(250n, facts({ store_live: false, is_live: false, available_units: '0' })),
    ).toBe('store_unavailable');
    expect(reorderSkipReason(250n, facts({ is_live: false, available_units: '0' }))).toBe(
      'variant_unavailable',
    );
    expect(reorderSkipReason(2000n, facts({ variant_store_matches: false }))).toBe(
      'variant_unavailable',
    );
    // Below today's minimum and out of stock: quantity is the story.
    expect(reorderSkipReason(250n, facts({ available_units: '0' }))).toBe('quantity_not_orderable');
    expect(reorderSkipReason(600n, facts())).toBe('quantity_not_orderable');
    expect(reorderSkipReason(6000n, facts())).toBe('quantity_not_orderable');
  });

  it('distinguishes no stock from stock short of the ordered quantity', () => {
    expect(reorderSkipReason(2000n, facts({ available_units: '0' }))).toBe('out_of_stock');
    expect(reorderSkipReason(2000n, facts({ available_units: '1.5' }))).toBe('insufficient_stock');
  });
});

describe('flash-deal line pricing (0032)', () => {
  const deal = { dealPrice: '79.00', remaining: '50' };
  it('charges the deal price inside the cap (the Rs79 tomato)', () => {
    expect(flashLineTotalPaisa('100.00', deal, '2.000')).toEqual({
      totalPaisa: 15800n,
      dealQtyMilli: 2000n,
      discountPaisa: 4200n,
    });
    expect(flashLineTotalPaisa('100.00', deal, '0.500').totalPaisa).toBe(3950n);
  });
  it('blends regular price beyond the remaining cap', () => {
    // 1 kg left at Rs79 + 1 kg at Rs100 = Rs179.
    expect(flashLineTotalPaisa('100.00', { dealPrice: '79.00', remaining: '1' }, '2.000')).toEqual({
      totalPaisa: 17900n,
      dealQtyMilli: 1000n,
      discountPaisa: 2100n,
    });
  });
  it('uncapped deals cover the whole line; exhausted/absent deals charge regular', () => {
    expect(
      flashLineTotalPaisa('100.00', { dealPrice: '79.00', remaining: null }, '3.000').totalPaisa,
    ).toBe(23700n);
    expect(
      flashLineTotalPaisa('100.00', { dealPrice: '79.00', remaining: '0' }, '1.000').totalPaisa,
    ).toBe(10000n);
    expect(flashLineTotalPaisa('100.00', null, '1.000').totalPaisa).toBe(10000n);
  });
  it('cart totals use the blended deal total', () => {
    const totals = cartTotals([
      {
        currentUnitPrice: '79.00',
        regularUnitPrice: '100.00',
        quantity: '2.000',
        flashDeal: { dealPrice: '79.00', remaining: '1' },
      },
    ]);
    expect(totals.subtotal).toBe('179.00');
  });
});
