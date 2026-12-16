import { createElement, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type {
  CatalogProduct,
  CatalogVariant,
  PublicOffer,
  PublicStoreDetail,
} from '../lib/catalog';
import type { Locale } from '../lib/i18n';
import { OfferCard } from './offer-badge';
import { ProductCard } from './product-card';
import { Providers } from './providers';
import { QuantityStepper } from './quantity-stepper';
import { StoreCatalog } from './store-catalog';
import { StoreHeader } from './store-header';
import type { Favorites } from './use-favorites';

/**
 * Server-rendered markup tests (T8.04): the same HTML SSR sends —
 * labels, hrefs, stock/offer wording, bilingual copy. Interaction
 * logic (stepper grid, gates) is pure and covered in
 * `lib/catalog.test.ts`; the session is `loading` during SSR, so
 * favorite/add buttons render inert with their labels, exactly as
 * the first paint shows them.
 */
// Favorite/add controls call useRouter for the login gate; SSR
// markup tests mount no app router, so stub the navigation hook.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, refresh: () => undefined }),
  usePathname: () => '/en/stores/fresh-tarkari-thamel',
}));

function render(locale: Locale, node: ReactNode): string {
  return renderToString(createElement(Providers, { locale, children: node }));
}

const STORE_ID = '00000000-0000-4000-8000-000000001001';
const PRODUCT_ID = '00000000-0000-4000-8000-000000002001';

function variant(overrides: Partial<CatalogVariant> = {}): CatalogVariant {
  return {
    id: '00000000-0000-4000-8000-000000003001',
    productId: PRODUCT_ID,
    nameEn: 'Per kg',
    nameNe: 'प्रति केजी',
    unit: 'kg',
    baseQty: '1.000',
    price: '100.00',
    regularPrice: '100.00',
    flashDeal: null,
    mrp: '120.00',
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
    ...overrides,
  };
}

function product(overrides: Partial<CatalogProduct> = {}): CatalogProduct {
  return {
    id: PRODUCT_ID,
    storeId: STORE_ID,
    categoryId: null,
    nameEn: 'Tomato',
    nameNe: 'गोलभेडा',
    descriptionEn: null,
    descriptionNe: null,
    imageUrl: null,
    extraImageUrls: [],
    baseUnit: 'kg',
    isOrganic: true,
    origin: 'Kathmandu',
    inStock: true,
    minVariantPrice: '55.00',
    variants: [
      variant(),
      variant({
        id: '00000000-0000-4000-8000-000000003002',
        nameEn: '500 g pack',
        nameNe: '५०० ग्राम प्याक',
        unit: 'pack',
        baseQty: '0.500',
        price: '55.00',
        mrp: null,
        allowFractional: false,
        qtyStep: '1.000',
        minOrderQty: '1.000',
        availableUnits: '0',
      }),
    ],
    offers: [
      {
        id: '00000000-0000-4000-8000-0000000000bb',
        scope: 'store',
        code: 'FEST10',
        titleEn: 'Festival sale',
        titleNe: 'चाडपर्व अफर',
        discountType: 'percentage',
        discountValue: '10.00',
        maxDiscountAmount: null,
        minOrderAmount: '0.00',
        appliesTo: 'all_products',
        firstOrderOnly: false,
        endsAt: '2027-01-01T00:00:00.000Z',
      },
    ],
    ...overrides,
  };
}

const favorites: Favorites = {
  ids: null,
  isFavorite: () => false,
  toggle: async () => undefined,
};

function card(locale: Locale, overrides: Partial<CatalogProduct> = {}): string {
  return render(
    locale,
    createElement(ProductCard, {
      product: product(overrides),
      storeId: STORE_ID,
      storeSlug: 'fresh-tarkari-thamel',
      locale,
      favorites,
    }),
  );
}

describe('ProductCard markup', () => {
  it('links to the nested product page with price, MRP strike, offer and controls (en)', () => {
    const html = card('en');
    expect(html).toContain(`href="/en/stores/fresh-tarkari-thamel/products/${PRODUCT_ID}"`);
    expect(html).toContain('Tomato');
    expect(html).toContain('Organic');
    expect(html).toContain('Rs 100');
    expect(html).toContain('line-through');
    expect(html).toContain('MRP Rs 120');
    expect(html).toContain('Save 16%');
    expect(html).toContain('10% off');
    expect(html).toContain('Use code FEST10');
    expect(html).toContain('In stock');
    expect(html).toContain('aria-label="Save Tomato to favorites"');
    expect(html).toContain('>Choose a variant for Tomato</label>');
    expect(html).toContain('500 g pack · Rs 55 — Out of stock');
    expect(html).toContain('aria-label="Decrease quantity of Tomato"');
    expect(html).toContain('0.25 kg');
    expect(html).toContain('Add to cart');
    expect(html).toContain('Total Rs 25');
    expect(html).toContain('(before offers)');
  });

  it('renders Nepali copy and digits (ne)', () => {
    const html = card('ne');
    expect(html).toContain('गोलभेडा');
    expect(html).toContain('अर्गानिक');
    expect(html).toContain('१०% छुट');
    expect(html).toContain('स्टकमा छ');
    expect(html).toContain('कार्टमा राख्नुहोस्');
    expect(html).toContain(`href="/ne/stores/fresh-tarkari-thamel/products/${PRODUCT_ID}"`);
  });

  it('out-of-stock and low-stock states replace the stepper wording', () => {
    const out = card('en', {
      inStock: false,
      variants: [variant({ availableUnits: '0' })],
      offers: [],
    });
    expect(out).toContain('Out of stock');
    expect(out).not.toContain('Add to cart');

    const low = card('en', { variants: [variant({ availableUnits: '1.5' })], offers: [] });
    expect(low).toContain('Only 1.5 kg left');

    const unavailable = card('en', { inStock: false, variants: [], offers: [] });
    expect(unavailable).toContain('Not available yet');
  });
});

describe('QuantityStepper markup', () => {
  it('disables decrease at the minimum and increase at the cap', () => {
    const atMin = render(
      'en',
      createElement(QuantityStepper, {
        productName: 'Tomato',
        variant: variant(),
        quantity: '0.25',
        onChange: () => undefined,
      }),
    );
    expect(atMin).toContain('aria-label="Quantity of Tomato"');
    expect(atMin).toMatch(/aria-label="Decrease quantity of Tomato" disabled=""/);
    expect(atMin).not.toMatch(/aria-label="Increase quantity of Tomato" disabled=""/);

    const atMax = render(
      'en',
      createElement(QuantityStepper, {
        productName: 'Tomato',
        variant: variant({ availableUnits: '0.5' }),
        quantity: '0.5',
        onChange: () => undefined,
      }),
    );
    expect(atMax).toMatch(/aria-label="Increase quantity of Tomato" disabled=""/);
  });
});

describe('StoreCatalog markup', () => {
  it('server-renders search, chips and the initial grid', () => {
    const html = render(
      'en',
      createElement(StoreCatalog, {
        storeId: STORE_ID,
        storeSlug: 'fresh-tarkari-thamel',
        initial: { items: [product()], nextCursor: null },
        initialError: null,
        initialQuery: 'golbheda',
        initialCategoryId: null,
        categories: [
          {
            id: '00000000-0000-4000-8000-0000000000aa',
            parentId: null,
            slug: 'vegetables',
            nameEn: 'Vegetables',
            nameNe: 'तरकारी',
            imageUrl: null,
            sortOrder: 0,
            children: [],
          },
        ],
      }),
    );
    expect(html).toContain('for="catalog-search"');
    expect(html).toContain('>Search products in this store</label>');
    expect(html).toContain('value="golbheda"');
    expect(html).toContain('aria-label="Filter products by category"');
    expect(html).toContain('Vegetables');
    expect(html).toContain('1 product');
    expect(html).not.toContain('1 products');
    expect(html).toContain('Tomato');
  });

  it('empty filtered state names the way out', () => {
    const html = render(
      'en',
      createElement(StoreCatalog, {
        storeId: STORE_ID,
        storeSlug: 'fresh-tarkari-thamel',
        initial: { items: [], nextCursor: null },
        initialError: null,
        initialQuery: 'zzzz',
        initialCategoryId: null,
        categories: [],
      }),
    );
    expect(html).toContain('No products found');
    expect(html).toContain('golbheda for tomato');
    expect(html).toContain('Clear search and filters');
  });
});

const storeDetail: PublicStoreDetail = {
  id: STORE_ID,
  slug: 'fresh-tarkari-thamel',
  nameEn: 'Fresh Tarkari Thamel',
  nameNe: 'फ्रेस तरकारी ठमेल',
  descriptionEn: 'Farm-fresh vegetables',
  descriptionNe: 'ताजा तरकारी',
  logoUrl: null,
  bannerUrl: null,
  phone: '+9779800000002',
  email: null,
  addressText: 'Main Road, Kathmandu',
  addressTextNe: 'मुख्य सडक, काठमाडौं',
  district: 'Kathmandu',
  municipality: 'Kathmandu Metropolitan City',
  wardNo: 1,
  latitude: 28.687,
  longitude: 80.589,
  ratingAvg: '4.50',
  ratingCount: 12,
  isOpen: true,
  openNow: true,
  timezone: 'Asia/Kathmandu',
  avgPrepMinutes: 20,
  minOrderAmount: '200.00',
  freeDeliveryAbove: '1000.00',
  maxDeliveryDistanceM: 5000,
  hours: {
    configured: true,
    days: Array.from({ length: 7 }, (_, dayOfWeek) => ({
      dayOfWeek,
      intervals: [{ openTime: '07:00', closeTime: '21:00' }],
    })),
  },
  deliveryTiers: [
    { upToDistanceM: 2000, fee: '30.00' },
    { upToDistanceM: 5000, fee: '60.00' },
  ],
  deliveryZones: [],
};

describe('StoreHeader markup', () => {
  it('bilingual name, verdict, fee tiers, hours and rating (en)', () => {
    const html = render('en', createElement(StoreHeader, { store: storeDetail, locale: 'en' }));
    expect(html).toContain('Fresh Tarkari Thamel');
    expect(html).toContain('फ्रेस तरकारी ठमेल');
    expect(html).toContain('Open now');
    expect(html).toContain('Rated 4.5 from 12 reviews');
    expect(html).toContain('Min. order Rs 200');
    expect(html).toContain('Free delivery above Rs 1,000');
    expect(html).toContain('Opening hours');
    expect(html).toContain('Today: 07:00–21:00');
    expect(html).toContain('Up to 2 km: Rs 30');
    expect(html).toContain('Up to 5 km: Rs 60');
    expect(html).toContain('Delivers up to 5 km away');
  });

  it('closed store explains browsing still works (ne)', () => {
    const html = render(
      'ne',
      createElement(StoreHeader, {
        store: { ...storeDetail, openNow: false, isOpen: false },
        locale: 'ne',
      }),
    );
    expect(html).toContain('फ्रेस तरकारी ठमेल');
    expect(html).toContain('अहिले बन्द छ');
    expect(html).toContain('कार्टमा राख्न सक्नुहुन्छ');
  });
});

describe('OfferCard markup', () => {
  it('title, badge and terms', () => {
    const offer: PublicOffer = {
      ...(product().offers[0] as PublicOffer),
      descriptionEn: 'Festival week',
      descriptionNe: null,
      startsAt: '2026-12-01T00:00:00.000Z',
      autoApplied: false,
      targets: [],
      minOrderAmount: '500.00',
      firstOrderOnly: true,
    };
    const html = render('en', createElement(OfferCard, { offer, locale: 'en' }));
    expect(html).toContain('Festival sale');
    expect(html).toContain('10% off');
    expect(html).toContain('Use code FEST10');
    expect(html).toContain('On orders of Rs 500 or more');
    expect(html).toContain('First order only');
  });
});
