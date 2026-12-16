import { createElement, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
// next/image validates remote hosts in development against the
// config Next injects at build time; unit renders must supply the
// same allowlist next.config.ts derives (fix 10) or the suite only
// passes under NODE_ENV=production/test.
import { ImageConfigContext } from 'next/dist/shared/lib/image-config-context.shared-runtime';
import { imageConfigDefault } from 'next/dist/shared/lib/image-config';
import type { CategoryTreeNode, PublicBanner, PublicStore } from '../lib/discovery';
import type { Locale } from '../lib/i18n';
import { BannerCarousel } from './banner-carousel';
import { CategoryTiles } from './category-tiles';
import { I18nProvider } from './i18n-provider';
import { LocationPicker } from './location-picker';
import { LocationProvider } from './location-provider';
import { StoreCard } from './store-card';
import { StoreList } from './store-list';

/**
 * Server-rendered markup tests (T8.03): the web package has no DOM test
 * environment until T8.08, so components are asserted through the same
 * HTML SSR sends — labels, hrefs, tab order and bilingual copy included.
 * Interaction logic (carousel advance, geolocation outcomes) is pure and
 * covered in `lib/discovery.test.ts` / `lib/geolocation.test.ts`.
 */
const imageConfig = {
  ...imageConfigDefault,
  remotePatterns: [
    {
      protocol: 'http' as const,
      hostname: 'localhost',
      port: '4000',
      pathname: '/api/v1/uploads/**',
    },
    {
      protocol: 'http',
      hostname: 'localhost',
      port: '4000',
      pathname: '/api/v1/default-images/**',
    },
  ],
};

function render(locale: Locale, node: ReactNode): string {
  return renderToString(
    createElement(ImageConfigContext.Provider, {
      value: imageConfig as typeof imageConfigDefault,
      children: createElement(I18nProvider, {
        locale,
        children: createElement(LocationProvider, null, node),
      }),
    }),
  );
}

const CATEGORY_ID = '00000000-0000-4000-8000-000000000001';

const banners: PublicBanner[] = [
  {
    id: 'b1',
    imageUrl: '/api/v1/uploads/banner_image/one.jpg',
    linkType: 'category',
    linkTarget: CATEGORY_ID,
    sortOrder: 0,
    titleEn: 'Leafy greens week',
    titleNe: 'सागपात हप्ता',
  },
  {
    id: 'b2',
    imageUrl: null,
    linkType: 'url',
    linkTarget: 'https://partner.example.com/offer',
    sortOrder: 1,
    titleEn: 'Partner offer',
    titleNe: 'साझेदार अफर',
  },
];

const categories: CategoryTreeNode[] = [
  {
    id: CATEGORY_ID,
    parentId: null,
    slug: 'vegetables',
    nameEn: 'Vegetables',
    nameNe: 'तरकारी',
    imageUrl: null,
    sortOrder: 0,
    children: [
      {
        id: '00000000-0000-4000-8000-000000000002',
        parentId: CATEGORY_ID,
        slug: 'leafy',
        nameEn: 'Leafy greens',
        nameNe: 'सागपात',
        imageUrl: null,
        sortOrder: 0,
        children: [],
      },
    ],
  },
];

const store: PublicStore = {
  id: '00000000-0000-4000-8000-000000000003',
  slug: 'fresh-tarkari-thamel',
  nameEn: 'Fresh Tarkari Thamel',
  nameNe: 'फ्रेस तरकारी ठमेल',
  logoUrl: null,
  bannerUrl: null,
  ratingAvg: '4.50',
  ratingCount: 12,
  isOpen: true,
  openNow: true,
  minOrderAmount: '200.00',
  freeDeliveryAbove: null,
  addressText: 'Main Road, Kathmandu',
  district: 'Kathmandu',
  municipality: 'Kathmandu',
  wardNo: 1,
  distanceM: 850,
  fee: '30.00',
  feeSource: 'tier',
  serviceable: true,
  reason: null,
};

describe('BannerCarousel markup', () => {
  it('labels region/slides/controls and links per link_type (en)', () => {
    const html = render('en', createElement(BannerCarousel, { banners }));
    expect(html).toContain('aria-label="Featured offers"');
    expect(html).toContain('Banner 1 of 2: Leafy greens week');
    expect(html).toContain(`href="/en/stores?category=${CATEGORY_ID}"`);
    expect(html).toContain('aria-label="Previous banner"');
    expect(html).toContain('aria-label="Next banner"');
    expect(html).toContain('aria-label="Go to banner 2 of 2"');
    // External banner: new tab, says so, and inactive slides leave tab order.
    expect(html).toContain('href="https://partner.example.com/offer"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('Partner offer (opens in a new tab)');
    expect(html).toContain('tabindex="-1"');
    // Local upload image absolutised against the API origin for next/image.
    expect(html).toContain(
      encodeURIComponent('http://localhost:4000/api/v1/uploads/banner_image/one.jpg'),
    );
  });

  it('renders Nepali copy and locale hrefs (ne)', () => {
    const html = render('ne', createElement(BannerCarousel, { banners }));
    expect(html).toContain('सागपात हप्ता');
    expect(html).toContain(`href="/ne/stores?category=${CATEGORY_ID}"`);
    expect(html).toContain('aria-label="अर्को ब्यानर"');
  });

  it('single banner has no controls', () => {
    const html = render('en', createElement(BannerCarousel, { banners: [banners[0]!] }));
    expect(html).not.toContain('Previous banner');
    expect(html).toContain('Leafy greens week');
  });
});

describe('CategoryTiles markup', () => {
  it('tiles link to the filtered store list with child names', () => {
    const html = render('ne', createElement(CategoryTiles, { categories, locale: 'ne' }));
    expect(html).toContain(`href="/ne/stores?category=${CATEGORY_ID}"`);
    expect(html).toContain('तरकारी');
    expect(html).toContain('सागपात');
  });

  it('empty tree explains itself', () => {
    const html = render('ne', createElement(CategoryTiles, { categories: [], locale: 'en' }));
    expect(html).toContain('No categories yet');
  });
});

describe('StoreCard markup', () => {
  it('open serviceable card links by slug with fee/min/rating/distance', () => {
    const html = render('en', createElement(StoreCard, { store, locale: 'en', hasPin: true }));
    expect(html).toContain('href="/en/stores/fresh-tarkari-thamel"');
    expect(html).toContain('Open now');
    expect(html).toContain('Delivery Rs 30');
    expect(html).toContain('Min. order Rs 200');
    expect(html).toContain('850 m away');
    expect(html).toContain('Delivers to your location');
  });

  it('out-of-range card explains itself in Nepali', () => {
    const html = renderToString(
      createElement(StoreCard, {
        store: { ...store, serviceable: false, reason: 'out_of_range', fee: null },
        locale: 'ne',
        hasPin: true,
      }),
    );
    expect(html).toContain('धेरै टाढा');
    expect(html).toContain('फ्रेस तरकारी ठमेल');
  });
});

describe('LocationPicker markup', () => {
  it('full picker offers geolocation, manual entry and presets', () => {
    const html = render('en', createElement(LocationPicker, { variant: 'full' }));
    expect(html).toContain('Use my location');
    expect(html).toContain('Enter coordinates manually');
    expect(html).toContain('Kathmandu');
    expect(html).toContain('Kathmandu');
  });

  it('compact picker links to the store list for manual entry (ne)', () => {
    const html = render('ne', createElement(LocationPicker, { variant: 'compact' }));
    expect(html).toContain('मेरो स्थान प्रयोग गर्नुहोस्');
    expect(html).toContain('href="/ne/stores"');
    expect(html).toContain('काठमाडौं');
  });
});

describe('StoreList markup (SSR first page)', () => {
  it('renders initial stores, search value and category chips', () => {
    const html = render(
      'en',
      createElement(StoreList, {
        initial: { items: [store], nextCursor: null },
        initialError: null,
        initialQuery: 'fresh',
        initialCategoryId: CATEGORY_ID,
        categories,
      }),
    );
    expect(html).toContain('value="fresh"');
    expect(html).toContain('All categories');
    expect(html).toContain('Vegetables');
    expect(html).toContain('Fresh Tarkari Thamel');
    expect(html).toContain('1 store');
    expect(html).not.toContain('1 stores');
  });
});
