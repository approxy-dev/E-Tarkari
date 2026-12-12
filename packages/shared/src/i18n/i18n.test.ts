import { describe, expect, it } from 'vitest';
import { dictionaries, renderNotification, t } from './index';
import en from './locales/en.json';
import ne from './locales/ne.json';

type Json = { [key: string]: unknown };

function leafKeys(obj: Json, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return leafKeys(value as Json, path);
    }
    return [path];
  });
}

const enKeys = leafKeys(en as Json).sort();
const neKeys = leafKeys(ne as Json).sort();

describe('dictionaries', () => {
  it('have exactly the same keys in English and Nepali', () => {
    expect(neKeys).toEqual(enKeys);
  });

  it('have no empty strings', () => {
    for (const [language, dict] of Object.entries(dictionaries)) {
      for (const key of leafKeys(dict as Json)) {
        const value = key
          .split('.')
          .reduce<unknown>((acc, part) => (acc as Json)[part], dict as Json);
        expect(typeof value, `${language}:${key}`).toBe('string');
        expect(String(value).trim().length, `${language}:${key}`).toBeGreaterThan(0);
      }
    }
  });

  it('keep placeholders identical across languages', () => {
    const placeholders = (value: string) => (value.match(/\{\w+\}/g) ?? []).sort();
    for (const key of enKeys) {
      const read = (dict: Json) =>
        String(key.split('.').reduce<unknown>((acc, part) => (acc as Json)[part], dict));
      expect(placeholders(read(ne as Json)), key).toEqual(placeholders(read(en as Json)));
    }
  });

  it('translate Nepali strings into Devanagari (not English copies)', () => {
    // Spot-check the high-traffic keys rather than all of them.
    expect(t('common.save', 'ne')).toBe('सुरक्षित गर्नुहोस्');
    expect(t('errors.OUT_OF_STOCK', 'ne')).not.toBe(t('errors.OUT_OF_STOCK', 'en'));
    expect(t('order.status.delivered', 'ne')).toBe('डेलिभर भयो');
  });
});

describe('t()', () => {
  it('returns the key itself for unknown messages (never crashes)', () => {
    expect(t('nope.not.here')).toBe('nope.not.here');
  });

  it('interpolates params', () => {
    expect(t('auth.resendIn', 'en', { seconds: 30 })).toBe('Resend in 30s');
    expect(t('auth.resendIn', 'ne', { seconds: 30 })).toBe('30 सेकेन्डमा फेरि पठाउनुहोस्');
  });

  it('leaves unknown params visible for QA', () => {
    expect(t('auth.resendIn', 'en')).toBe('Resend in {seconds}s');
  });

  it('falls back to English when a Nepali key is missing', () => {
    expect(t('common.appName', 'ne')).toBe('ई-तरकारी');
  });
});

describe('renderNotification', () => {
  it('re-renders a stored template_key + params in either language', () => {
    const params = { orderNumber: 'ET-1042', storeName: 'Sajilo Tarkari' };
    expect(renderNotification('orderPlaced', params, 'en')).toEqual({
      title: 'Order received',
      body: 'Order ET-1042 was received by Sajilo Tarkari.',
    });
    expect(renderNotification('orderPlaced', params, 'ne').title).toBe('अर्डर प्राप्त भयो');
  });
});
