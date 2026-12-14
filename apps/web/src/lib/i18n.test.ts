import { describe, expect, it } from 'vitest';
import {
  canonicalLocale,
  localePath,
  looksLikeLocale,
  parseLocale,
  preferredLocale,
  switchLocalePath,
  translatorFor,
} from './i18n';

describe('parseLocale', () => {
  it('accepts only en/ne', () => {
    expect(parseLocale('en')).toBe('en');
    expect(parseLocale('ne')).toBe('ne');
    expect(parseLocale('fr')).toBeNull();
    expect(parseLocale('EN')).toBeNull();
    expect(parseLocale(undefined)).toBeNull();
  });
});

describe('looksLikeLocale / canonicalLocale', () => {
  it('treats two-letter segments as attempted locales, page names as pages', () => {
    expect(looksLikeLocale('fr')).toBe(true);
    expect(looksLikeLocale('de-AT')).toBe(true);
    expect(looksLikeLocale('stores')).toBe(false);
    expect(looksLikeLocale('account')).toBe(false);
  });

  it('canonicalises regional spellings of supported languages only', () => {
    expect(canonicalLocale('en-US')).toBe('en');
    expect(canonicalLocale('ne-NP')).toBe('ne');
    expect(canonicalLocale('fr-FR')).toBeNull();
    expect(canonicalLocale('stores')).toBeNull();
  });
});

describe('preferredLocale', () => {
  it('cookie preference wins over Accept-Language', () => {
    expect(preferredLocale('ne', 'en-US,en;q=0.9')).toBe('ne');
    expect(preferredLocale('en', 'ne-NP,ne;q=0.9')).toBe('en');
  });

  it('falls back to the first supported Accept-Language', () => {
    expect(preferredLocale(undefined, 'ne-NP,ne;q=0.9,en;q=0.8')).toBe('ne');
    expect(preferredLocale(null, 'fr-FR,fr;q=0.9,en;q=0.8')).toBe('en');
    expect(preferredLocale('bogus', 'ne')).toBe('ne');
  });

  it('defaults to English', () => {
    expect(preferredLocale(undefined, undefined)).toBe('en');
    expect(preferredLocale(undefined, 'fr-FR')).toBe('en');
  });
});

describe('switchLocalePath (language switch preserves route + query)', () => {
  it('swaps only the locale segment', () => {
    expect(switchLocalePath('/en/stores', 'q=golbheda', 'ne')).toBe('/ne/stores?q=golbheda');
    expect(switchLocalePath('/ne/orders/abc', '?tab=history', 'en')).toBe(
      '/en/orders/abc?tab=history',
    );
    expect(switchLocalePath('/en', '', 'ne')).toBe('/ne');
  });

  it('prefixes unprefixed paths', () => {
    expect(switchLocalePath('/', '', 'ne')).toBe('/ne');
    expect(switchLocalePath('/stores', 'q=x', 'en')).toBe('/en/stores?q=x');
  });

  it('replaces regional/attempted locale segments instead of double-prefixing', () => {
    expect(switchLocalePath('/en-US/stores', '', 'en')).toBe('/en/stores');
    expect(switchLocalePath('/fr/stores', 'q=x', 'ne')).toBe('/ne/stores?q=x');
  });
});

describe('localePath', () => {
  it('prefixes routes', () => {
    expect(localePath('ne', '/')).toBe('/ne');
    expect(localePath('en', '/stores')).toBe('/en/stores');
  });
});

describe('translatorFor', () => {
  it('renders dictionary strings per locale with params', () => {
    expect(translatorFor('en')('web.nav.stores')).toBe('Stores');
    expect(translatorFor('ne')('web.nav.stores')).toBe('पसलहरू');
    expect(translatorFor('en')('web.footer.rights', { year: 2026, appName: 'E-Tarkari' })).toBe(
      '© 2026 E-Tarkari. All rights reserved.',
    );
  });

  it('missing keys return the key itself, never crash or blank', () => {
    expect(translatorFor('ne')('web.does.not.exist')).toBe('web.does.not.exist');
  });
});
