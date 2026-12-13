import { describe, expect, it } from 'vitest';
import { maskPhone } from './mask.js';

describe('maskPhone', () => {
  it('keeps the country code and last three digits of a Nepali mobile', () => {
    expect(maskPhone('+9779812345678')).toBe('+977********678');
    expect(maskPhone('9779812345678')).toBe('+977********678');
  });

  it('ignores formatting characters', () => {
    expect(maskPhone('+977 981-234-5678')).toBe('+977********678');
    expect(maskPhone('(977) 981 234 5678')).toBe('+977********678');
  });

  it('masks a number from another country without inventing a shape', () => {
    expect(maskPhone('+15551234567')).toBe('***567');
  });

  it('never returns the full number, whatever the input shape', () => {
    for (const input of ['+9779812345678', '9812345678', '+15551234567', '1234']) {
      const masked = maskPhone(input);
      expect(masked).not.toBe(input);
      const full = input.replace(/[^0-9]/g, '');
      // The masked form must not contain the whole number.
      expect(masked.replace(/[^0-9]/g, '')).not.toBe(full);
    }
  });

  it('drops input too short to mask safely instead of echoing it', () => {
    expect(maskPhone('12')).toBe('[redacted]');
    expect(maskPhone('')).toBe('[no-phone]');
    expect(maskPhone(null)).toBe('[no-phone]');
    expect(maskPhone(undefined)).toBe('[no-phone]');
  });
});
