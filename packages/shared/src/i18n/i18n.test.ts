import { describe, expect, it } from 'vitest';
import { ERROR_CODES } from '../constants';
import { dictionaries, errorMessages, renderNotification, t, translateError } from './index';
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

describe('errorMessages / translateError', () => {
  it('exports a complete en + ne map over exactly the error codes', () => {
    for (const language of ['en', 'ne'] as const) {
      expect(Object.keys(errorMessages[language]).sort()).toEqual([...ERROR_CODES].sort());
      for (const code of ERROR_CODES) {
        expect(errorMessages[language][code].trim().length, `${language}:${code}`).toBeGreaterThan(
          0,
        );
      }
    }
  });

  it('renders an error code in the caller language', () => {
    expect(translateError('NOT_FOUND', 'en')).toBe('We could not find that.');
    expect(translateError('NOT_FOUND', 'ne')).toBe('त्यो भेटिएन।');
    expect(translateError('NOT_FOUND')).toBe(translateError('NOT_FOUND', 'en'));
  });

  it('ignores the structured fields param when interpolating', () => {
    // A validation failure carries params.fields (an array); rendering the
    // headline message must not choke on it or stringify it into the text.
    const rendered = translateError('VALIDATION_ERROR', 'en', {
      fields: [{ field: 'phone', rule: 'invalid_format' }],
    });
    expect(rendered).toBe(errorMessages.en.VALIDATION_ERROR);
    expect(rendered).not.toContain('phone');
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

  it('renders numeric params with Devanagari digits in Nepali (T11.08)', () => {
    expect(
      renderNotification('refundProcessed', { orderNumber: '100001', amount: '20.00' }, 'ne').body,
    ).toBe('अर्डर १००००१ का लागि रु २०.०० फिर्ता गरियो।');
    expect(
      renderNotification('refundProcessed', { orderNumber: '100001', amount: '20.00' }, 'en').body,
    ).toBe('Rs 20.00 was refunded for order 100001.');
    // The dispatch distance localises its unit with its digits.
    expect(renderNotification('offerAvailable', { distance: '1.2 km' }, 'ne').body).toBe(
      '१.२ किमि टाढा एउटा डेलिभरी उपलब्ध छ।',
    );
    expect(renderNotification('offerAvailable', { distance: '500 m' }, 'ne').body).toBe(
      '५०० मिटर टाढा एउटा डेलिभरी उपलब्ध छ।',
    );
    // Names are never rewritten, digits and all.
    expect(
      renderNotification('orderPlaced', { orderNumber: '100001', storeName: 'Shop 24' }, 'ne').body,
    ).toContain('Shop 24');
  });
});

describe('count pluralisation + per-app logout (phone-test 2026-12-16)', () => {
  it('singular count strings never say "1 items/orders/products"', () => {
    const singular: Array<[string, string]> = [
      ['web.stores.resultsCountOne', '1 store'],
      ['web.catalog.resultsCountOne', '1 product'],
      ['web.orders.countOne', '1 order shown'],
      ['mobile.cartAtStoreOne', 'Cart at this store: 1 item'],
      ['mobile.riderItemsCountOne', '1 item'],
      ['mobile.riderTodayCodOrdersOne', '1 cash order'],
      ['console.orders.itemsCountOne', '1 item'],
      ['console.settlements.ordersCountOne', '1 order'],
    ];
    for (const [key, expected] of singular) {
      expect(t(key, 'en'), key).toBe(expected);
      expect(t(key, 'ne'), key).not.toBe(key);
      expect(t(key, 'ne'), key).toContain('१');
    }
    expect(t('web.catalog.subtitleOne', 'en', { area: 'Thamel' })).toBe(
      '1 product from stores near Thamel',
    );
  });

  it('logout description names the app it is shown in', () => {
    expect(t('web.account.logoutDescription', 'en', { appName: 'E-Rider' })).toBe(
      'Sign out of E-Rider on this device.',
    );
    expect(t('web.account.logoutDescription', 'en', { appName: 'E-Tarkari' })).toBe(
      'Sign out of E-Tarkari on this device.',
    );
    expect(t('web.account.logoutDescription', 'ne', { appName: 'E-Rider' })).toContain('E-Rider');
  });
});
