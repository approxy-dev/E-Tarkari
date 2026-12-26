import { describe, expect, it } from 'vitest';
import {
  alternatesFor,
  buildRobots,
  buildSitemapEntries,
  clampDescription,
  normalizeSiteUrl,
  pageMetadata,
  PRIVATE_ROUTES,
} from './seo';

/**
 * Metadata / sitemap / robots (T8.08): canonical + hreflang alternates
 * per locale, OG/Twitter brand defaults, private-route noindex, and the
 * sitemap's static + store/category entries with API-down fallback
 * shape (static only).
 */
describe('normalizeSiteUrl', () => {
  it('defaults locally and strips paths/trailing slashes to the origin', () => {
    expect(normalizeSiteUrl(undefined)).toBe('http://localhost:3000');
    expect(normalizeSiteUrl('')).toBe('http://localhost:3000');
    expect(normalizeSiteUrl('https://etarkari.example/')).toBe('https://etarkari.example');
    expect(normalizeSiteUrl('https://etarkari.example/shop')).toBe('https://etarkari.example');
  });

  it('refuses non-http and malformed values', () => {
    expect(normalizeSiteUrl('javascript:alert(1)')).toBe('http://localhost:3000');
    expect(normalizeSiteUrl('not a url')).toBe('http://localhost:3000');
  });
});

describe('alternatesFor', () => {
  it('canonicalises to the same route in the page locale, with en/ne/x-default', () => {
    expect(alternatesFor('ne', '/stores/golbheda-store')).toEqual({
      canonical: '/ne/stores/golbheda-store',
      languages: {
        en: '/en/stores/golbheda-store',
        ne: '/ne/stores/golbheda-store',
        'x-default': '/en/stores/golbheda-store',
      },
    });
    expect(alternatesFor('en', '/').canonical).toBe('/en');
  });
});

describe('pageMetadata', () => {
  it('builds localised title-template, canonical, hreflang and brand OG', () => {
    const meta = pageMetadata({ locale: 'en', route: '/stores', title: 'Stores' });
    expect(meta.title).toBe('Stores — E-Tarkari');
    expect(meta.alternates?.canonical).toBe('/en/stores');
    expect(meta.openGraph).toMatchObject({
      title: 'Stores — E-Tarkari',
      url: '/en/stores',
      siteName: 'E-Tarkari',
      locale: 'en_US',
      alternateLocale: ['ne_NP'],
      type: 'website',
    });
    const og = meta.openGraph as { images?: Array<{ url: string; width?: number }> };
    expect(og.images?.[0]).toMatchObject({ url: '/brand/og-image.png', width: 1200, height: 630 });
    expect(meta.twitter).toMatchObject({ card: 'summary_large_image' });
    expect(meta.robots).toBeUndefined();
  });

  it('localises the app suffix and OG locale in Nepali', () => {
    const meta = pageMetadata({ locale: 'ne', route: '/help', title: 'सहायता' });
    expect(meta.title).toBe('सहायता — ई-तरकारी');
    expect(meta.alternates?.canonical).toBe('/ne/help');
    expect(meta.openGraph).toMatchObject({ locale: 'ne_NP', alternateLocale: ['en_US'] });
  });

  it('home keeps the full brand title without a doubled suffix', () => {
    const meta = pageMetadata({ locale: 'en', route: '/' });
    expect(meta.title).toBe('E-Tarkari — Fresh vegetables, delivered');
  });

  it('private routes are noindex/nofollow but still self-canonical', () => {
    for (const route of PRIVATE_ROUTES) {
      const meta = pageMetadata({ locale: 'en', route, title: 'X', noIndex: true });
      expect(meta.robots).toEqual({ index: false, follow: false });
      expect(meta.alternates?.canonical).toBe(`/en${route}`);
    }
  });

  it('a store/product photo replaces the brand OG image without fake dimensions', () => {
    const meta = pageMetadata({
      locale: 'en',
      route: '/stores/x/products/y',
      title: 'Tomato',
      image: 'http://localhost:4000/api/v1/uploads/tomato.jpg',
      imageAlt: 'Photo of Tomato',
    });
    const og = meta.openGraph as { images?: Array<Record<string, unknown>> };
    expect(og.images?.[0]).toEqual({
      url: 'http://localhost:4000/api/v1/uploads/tomato.jpg',
      alt: 'Photo of Tomato',
    });
  });
});

describe('clampDescription', () => {
  it('collapses whitespace and clamps at a word boundary', () => {
    expect(clampDescription('  fresh   vegetables ')).toBe('fresh vegetables');
    const long = clampDescription('word '.repeat(60));
    expect(long.length).toBeLessThanOrEqual(161);
    expect(long.endsWith('…')).toBe(true);
  });
});

describe('buildSitemapEntries', () => {
  it('static-only fallback still covers both locales with alternates', () => {
    const entries = buildSitemapEntries({
      storeSlugs: [],
      categoryIds: [],
      origin: 'https://etarkari.example',
    });
    expect(entries.map((entry) => entry.url)).toEqual([
      'https://etarkari.example/en',
      'https://etarkari.example/ne',
      'https://etarkari.example/en/stores',
      'https://etarkari.example/ne/stores',
      'https://etarkari.example/en/categories',
      'https://etarkari.example/ne/categories',
      'https://etarkari.example/en/help',
      'https://etarkari.example/ne/help',
      // T11.08 legal pages are public static routes too.
      'https://etarkari.example/en/terms',
      'https://etarkari.example/ne/terms',
      'https://etarkari.example/en/privacy',
      'https://etarkari.example/ne/privacy',
      'https://etarkari.example/en/refund',
      'https://etarkari.example/ne/refund',
    ]);
    expect(entries[0]?.alternates?.languages).toEqual({
      en: 'https://etarkari.example/en',
      ne: 'https://etarkari.example/ne',
      'x-default': 'https://etarkari.example/en',
    });
    // No invented freshness.
    expect(entries.every((entry) => entry.lastModified === undefined)).toBe(true);
  });

  it('adds store and category landings in both locales, deduped and encoded', () => {
    const entries = buildSitemapEntries({
      storeSlugs: ['kathmandu-fresh', 'kathmandu-fresh', ''],
      categoryIds: ['cat-1'],
      origin: 'https://etarkari.example',
    });
    const urls = entries.map((entry) => entry.url);
    expect(urls).toContain('https://etarkari.example/en/stores/kathmandu-fresh');
    expect(urls).toContain('https://etarkari.example/ne/stores/kathmandu-fresh');
    expect(urls).toContain('https://etarkari.example/en/stores?category=cat-1');
    expect(urls).toContain('https://etarkari.example/ne/stores?category=cat-1');
    expect(urls.filter((url) => url.includes('kathmandu-fresh'))).toHaveLength(2);
    const store = entries.find((entry) => entry.url.endsWith('/en/stores/kathmandu-fresh'));
    expect(store?.alternates?.languages?.ne).toBe(
      'https://etarkari.example/ne/stores/kathmandu-fresh',
    );
  });

  it('never lists a private route', () => {
    const entries = buildSitemapEntries({ storeSlugs: ['x'], categoryIds: ['y'] });
    for (const route of PRIVATE_ROUTES) {
      expect(entries.some((entry) => entry.url.includes(route))).toBe(false);
    }
  });
});

describe('buildRobots', () => {
  it('allows the storefront, disallows private surfaces in both locales, advertises sitemap', () => {
    const robots = buildRobots('https://etarkari.example');
    expect(robots.sitemap).toBe('https://etarkari.example/sitemap.xml');
    const rules = Array.isArray(robots.rules) ? robots.rules[0] : robots.rules;
    expect(rules?.allow).toBe('/');
    const disallow = rules?.disallow as string[];
    for (const locale of ['en', 'ne']) {
      for (const route of PRIVATE_ROUTES) {
        expect(disallow).toContain(`/${locale}${route}`);
      }
    }
    expect(disallow).toContain('/api/');
    expect(disallow).not.toContain('/en/stores');
    expect(disallow).not.toContain('/en/help');
  });
});
