import { createElement, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { CatalogVariant } from '../lib/catalog';
import type { PublicBanner } from '../lib/discovery';
import type { Locale } from '../lib/i18n';
import { BannerCarousel } from './banner-carousel';
import { StarRating } from './order-actions';
import { Providers } from './providers';
import { QuantityStepper } from './quantity-stepper';

/**
 * Accessibility markup (T8.08): toast live regions, carousel keyboard
 * hint + dot targets, stepper/star labels in both locales, and the
 * contrast-fixed star colours. Interaction logic (trap, carousel
 * advance, stepper grid) is pure and covered in `lib/*.test.ts`.
 */
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, refresh: () => undefined }),
  usePathname: () => '/en',
}));

function render(locale: Locale, node: ReactNode): string {
  return renderToString(createElement(Providers, { locale, children: node }));
}

const banners: PublicBanner[] = [
  {
    id: 'b1',
    imageUrl: null,
    linkType: 'none',
    linkTarget: null,
    sortOrder: 0,
    titleEn: 'Leafy greens week',
    titleNe: 'सागपात हप्ता',
  },
  {
    id: 'b2',
    imageUrl: null,
    linkType: 'none',
    linkTarget: null,
    sortOrder: 1,
    titleEn: 'Partner offer',
    titleNe: 'साझेदार अफर',
  },
];

const variant: CatalogVariant = {
  id: '00000000-0000-4000-8000-000000003001',
  productId: '00000000-0000-4000-8000-000000002001',
  nameEn: 'Per kg',
  nameNe: 'प्रति केजी',
  unit: 'kg',
  baseQty: '1.000',
  price: '100.00',
  regularPrice: '100.00',
  flashDeal: null,
  mrp: null,
  sku: null,
  barcode: null,
  weightGrams: null,
  allowFractional: true,
  qtyStep: '0.250',
  minOrderQty: '0.250',
  maxOrderQty: '10.000',
  isActive: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  availableUnits: '100',
};

describe('toast live regions', () => {
  it('renders separate assertive (errors) and polite regions, empty at rest', () => {
    const html = render('en', createElement('p', null, 'content'));
    expect(html).toContain('aria-live="assertive"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('aria-label="Notifications"');
  });
});

describe('BannerCarousel keyboard affordances', () => {
  it('announces arrow-key operation and gives dots a 44px target', () => {
    const html = render('en', createElement(BannerCarousel, { banners }));
    expect(html).toContain('Use the left and right arrow keys to change slides.');
    expect(html).toContain('aria-label="Go to banner 1 of 2"');
    // h-11 hit area around the visual pill (WCAG target size).
    expect(html).toContain('flex h-11 min-w-11 items-center justify-center');
  });

  it('localises the hint in Nepali', () => {
    const html = render('ne', createElement(BannerCarousel, { banners }));
    expect(html).toContain('स्लाइड बदल्न बायाँ र दायाँ तीर कुञ्जीहरू प्रयोग गर्नुहोस्।');
  });
});

describe('QuantityStepper labels', () => {
  it('labels the group and both buttons, live quantity output', () => {
    const html = render(
      'en',
      createElement(QuantityStepper, {
        productName: 'Tomato',
        variant,
        quantity: '1.000',
        onChange: () => undefined,
      }),
    );
    expect(html).toContain('aria-label="Quantity of Tomato"');
    expect(html).toContain('aria-label="Decrease quantity of Tomato"');
    expect(html).toContain('aria-label="Increase quantity of Tomato"');
    expect(html).toContain('aria-live="polite"');
  });
});

describe('StarRating', () => {
  it('is a radio group with per-star labels and contrast-safe colours', () => {
    const html = render(
      'en',
      createElement(StarRating, {
        legend: 'Store rating',
        name: 'store-rating',
        value: 3,
        onChange: () => undefined,
      }),
    );
    expect(html).toContain('<fieldset>');
    expect(html).toContain('Store rating');
    expect(html).toContain('1 star');
    expect(html).toContain('5 stars');
    expect(html).toContain('type="radio"');
    // Selected accent-700 (5.76:1), unselected neutral-500 (4.74:1) —
    // the pre-T8.08 accent-600/neutral-300 pair failed AA.
    expect(html).toContain('text-accent-700');
    expect(html).toContain('text-neutral-500');
    expect(html).not.toContain('text-neutral-300');
    // Focus ring rides the sr-only radio via peer-focus-visible.
    expect(html).toContain('peer-focus-visible:outline-2');
  });
});
