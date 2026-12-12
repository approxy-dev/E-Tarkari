import { describe, expect, it } from 'vitest';
import { formatMoney, formatPaisa, parseMoneyInput, toPaisa } from './index';

describe('formatMoney', () => {
  it('groups rupees in the Nepali lakh/crore style', () => {
    expect(formatMoney('123456.78')).toBe('Rs 1,23,456.78');
    expect(formatMoney('1234.5')).toBe('Rs 1,234.50');
    expect(formatMoney('999.00')).toBe('Rs 999.00');
  });

  it('keeps two decimals and pads paisa', () => {
    expect(formatMoney('45.5')).toBe('Rs 45.50');
    expect(formatMoney('45')).toBe('Rs 45.00');
  });

  it('handles negatives (refunds, adjustments)', () => {
    expect(formatMoney('-250.00')).toBe('-Rs 250.00');
  });

  it('can hide paisa and switch the unit', () => {
    expect(formatMoney('1234.56', { showPaisa: false })).toBe('Rs 1,234');
    expect(formatMoney('1234.56', { unit: 'code' })).toBe('NPR 1,234.56');
    expect(formatMoney('1234.56', { unit: 'none' })).toBe('1,234.56');
  });

  it('renders Nepali digits when asked (display option only)', () => {
    expect(formatMoney('1234.50', { devanagariDigits: true })).toBe('Rs १,२३४.५०');
  });
});

describe('paisa conversion', () => {
  it('formats integer paisa', () => {
    expect(formatPaisa(123456)).toBe('Rs 1,234.56');
  });

  it('converts money strings to paisa without float drift', () => {
    expect(toPaisa('0.10')).toBe(10);
    expect(toPaisa('1234.56')).toBe(123456);
    expect(toPaisa('19.99')).toBe(1999);
  });

  it('rejects malformed money', () => {
    expect(() => toPaisa('12.345')).toThrow();
    expect(() => toPaisa('abc')).toThrow();
  });
});

describe('parseMoneyInput', () => {
  it('cleans user input', () => {
    expect(parseMoneyInput('Rs 1,234.5')).toBe('1234.50');
    expect(parseMoneyInput('99')).toBe('99.00');
  });

  it('returns null for nonsense', () => {
    expect(parseMoneyInput('12.345')).toBeNull();
    expect(parseMoneyInput('hello')).toBeNull();
  });
});
