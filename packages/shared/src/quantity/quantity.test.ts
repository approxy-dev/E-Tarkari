import { describe, expect, it } from 'vitest';
import {
  formatQuantity,
  formatQuantityWithUnit,
  humanizedQuantity,
  nextStep,
  stockUsed,
  unitLabel,
  type QuantityRule,
} from './index';

const kgRule: QuantityRule = {
  unit: 'kg',
  allowFractional: true,
  minOrderQty: '0.250',
  qtyStep: '0.250',
  maxOrderQty: '10.000',
};

const pieceRule: QuantityRule = {
  unit: 'piece',
  allowFractional: false,
  minOrderQty: '1.000',
  qtyStep: '1.000',
  maxOrderQty: null,
};

describe('formatQuantity', () => {
  it('trims trailing zeros', () => {
    expect(formatQuantity('1.000')).toBe('1');
    expect(formatQuantity('0.250')).toBe('0.25');
    expect(formatQuantity('0.000')).toBe('0');
  });
});

describe('unitLabel', () => {
  it('is bilingual', () => {
    expect(unitLabel('kg', 'en')).toBe('kg');
    expect(unitLabel('kg', 'ne')).toBe('के.जी.');
    expect(unitLabel('dozen', 'ne')).toBe('दर्जन');
  });
});

describe('formatQuantityWithUnit', () => {
  it('joins quantity and unit', () => {
    expect(formatQuantityWithUnit('1.500', kgRule)).toBe('1.5 kg');
    expect(formatQuantityWithUnit('2', pieceRule, 'ne')).toBe('2 पिस');
  });
});

describe('humanizedQuantity', () => {
  it('turns sub-kilo weights into grams', () => {
    expect(humanizedQuantity('0.250', kgRule)).toBe('250 g');
  });

  it('leaves whole units alone', () => {
    expect(humanizedQuantity('1.500', kgRule)).toBe('1.5 kg');
  });
});

describe('nextStep', () => {
  it('respects min and step', () => {
    expect(nextStep('0.500', kgRule, 1)).toBe('0.750');
    expect(nextStep('0.500', kgRule, -1)).toBe('0.250');
    expect(nextStep('0.250', kgRule, -1)).toBeNull();
  });

  it('respects max', () => {
    expect(nextStep('10.000', kgRule, 1)).toBeNull();
  });

  it('never returns fractions for whole-only variants', () => {
    expect(nextStep('3.000', pieceRule, 1)).toBe('4.000');
  });
});

describe('stockUsed', () => {
  it('converts sold units into base stock (tray of eggs)', () => {
    expect(stockUsed('2', '30.000')).toBe('60.000');
    expect(stockUsed('0.5', '1.000')).toBe('0.500');
  });
});
