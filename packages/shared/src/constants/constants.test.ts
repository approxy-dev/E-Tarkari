import { describe, expect, it } from 'vitest';
import {
  API_ERROR_STATUS,
  ERROR_CODES,
  DEFAULT_TIMEZONE,
  formatNepaliPhone,
  isErrorCode,
  isInsideNepal,
  normalizeNepaliPhone,
} from './index';

describe('error codes', () => {
  it('all have an HTTP status', () => {
    for (const code of ERROR_CODES) {
      expect(API_ERROR_STATUS[code], code).toBeTypeOf('number');
    }
  });

  it('are unique', () => {
    expect(new Set(ERROR_CODES).size).toBe(ERROR_CODES.length);
  });

  it('guard unknown codes', () => {
    expect(isErrorCode('OUT_OF_STOCK')).toBe(true);
    expect(isErrorCode('MADE_UP')).toBe(false);
  });
});

describe('Nepali phone numbers', () => {
  it('normalizes the accepted local forms', () => {
    expect(normalizeNepaliPhone('9812345678')).toBe('+9779812345678');
    expect(normalizeNepaliPhone('981-234-5678')).toBe('+9779812345678');
    expect(normalizeNepaliPhone('+977 9812345678')).toBe('+9779812345678');
    expect(normalizeNepaliPhone('9779812345678')).toBe('+9779812345678');
    expect(normalizeNepaliPhone('9712345678')).toBe('+9779712345678');
  });

  it('rejects landlines, wrong lengths and foreign numbers', () => {
    expect(normalizeNepaliPhone('014123456')).toBeNull();
    expect(normalizeNepaliPhone('981234567')).toBeNull();
    expect(normalizeNepaliPhone('98123456789')).toBeNull();
    expect(normalizeNepaliPhone('+15551234567')).toBeNull();
    expect(normalizeNepaliPhone('')).toBeNull();
  });

  it('formats for display', () => {
    expect(formatNepaliPhone('+9779812345678')).toBe('981-234-5678');
  });
});

describe('Nepal geo bounds', () => {
  it('accepts Kathmandu', () => {
    expect(isInsideNepal(27.7172, 85.324)).toBe(true);
  });

  it('rejects Delhi and the ocean', () => {
    expect(isInsideNepal(28.6139, 77.209)).toBe(false);
    expect(isInsideNepal(0, 0)).toBe(false);
  });

  it('uses the Kathmandu timezone', () => {
    expect(DEFAULT_TIMEZONE).toBe('Asia/Kathmandu');
  });
});
