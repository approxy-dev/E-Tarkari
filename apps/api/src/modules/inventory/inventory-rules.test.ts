import { describe, expect, it } from 'vitest';
import {
  movementSignViolations,
  signedQuantityToMilli,
  SIGNED_STOCK_QUANTITY_STRING,
  STOCK_QUANTITY_STRING,
} from './inventory-rules.js';

/**
 * Movement sign rules (T3.08) against `chk_movement_sign`: restock /
 * return positive, spoilage negative, adjustment either sign, zero
 * refused for every reason. The DB CHECK is the backstop; these are
 * the field errors the console renders.
 */
describe('movementSignViolations', () => {
  it('accepts the sign each reason requires', () => {
    expect(movementSignViolations('restock', '25.500')).toEqual([]);
    expect(movementSignViolations('return', '0.001')).toEqual([]);
    expect(movementSignViolations('spoilage', '-2.500')).toEqual([]);
    expect(movementSignViolations('adjustment', '3')).toEqual([]);
    expect(movementSignViolations('adjustment', '-3.250')).toEqual([]);
  });

  it('refuses the opposite sign per reason', () => {
    expect(movementSignViolations('restock', '-1')).toEqual([
      { field: 'quantity', rule: 'must_be_positive_for_reason' },
    ]);
    expect(movementSignViolations('return', '-0.001')).toEqual([
      { field: 'quantity', rule: 'must_be_positive_for_reason' },
    ]);
    expect(movementSignViolations('spoilage', '1')).toEqual([
      { field: 'quantity', rule: 'must_be_negative_for_reason' },
    ]);
  });

  it('refuses zero however it is spelled, for every reason', () => {
    for (const reason of ['restock', 'spoilage', 'return', 'adjustment'] as const) {
      for (const zero of ['0', '0.000', '-0', '-0.000']) {
        expect(movementSignViolations(reason, zero), `${reason} ${zero}`).toEqual([
          { field: 'quantity', rule: 'must_not_be_zero' },
        ]);
      }
    }
  });
});

describe('stock quantity strings', () => {
  it('scales signed quantities to milli-units without floats', () => {
    expect(signedQuantityToMilli('25.500')).toBe(25500n);
    expect(signedQuantityToMilli('-2.5')).toBe(-2500n);
    expect(signedQuantityToMilli('-0.001')).toBe(-1n);
    expect(signedQuantityToMilli('123456789.999')).toBe(123456789999n);
  });

  it('caps integer digits at the NUMERIC(12,3) width', () => {
    expect(STOCK_QUANTITY_STRING.test('123456789.999')).toBe(true);
    expect(STOCK_QUANTITY_STRING.test('1234567890')).toBe(false);
    expect(SIGNED_STOCK_QUANTITY_STRING.test('-123456789.999')).toBe(true);
    expect(SIGNED_STOCK_QUANTITY_STRING.test('-1234567890')).toBe(false);
  });

  it('refuses signs, exponents and excess decimals where they do not belong', () => {
    expect(STOCK_QUANTITY_STRING.test('-1')).toBe(false);
    expect(STOCK_QUANTITY_STRING.test('+1')).toBe(false);
    expect(SIGNED_STOCK_QUANTITY_STRING.test('+1')).toBe(false);
    expect(SIGNED_STOCK_QUANTITY_STRING.test('1e3')).toBe(false);
    expect(SIGNED_STOCK_QUANTITY_STRING.test('1.0001')).toBe(false);
    expect(SIGNED_STOCK_QUANTITY_STRING.test('.5')).toBe(false);
    expect(SIGNED_STOCK_QUANTITY_STRING.test('01')).toBe(false);
  });
});
