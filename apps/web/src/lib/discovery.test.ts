import { describe, expect, it } from 'vitest';
import {
  bannerHref,
  bannerIsExternal,
  buildStoresQuery,
  findCategory,
  flattenCategoryTree,
  formatCardMoney,
  formatDistance,
  nextBannerIndex,
  parseStoresSearchParams,
  previousBannerIndex,
  resolveImageUrl,
  shouldAutoAdvance,
  storeCardMeta,
  type CategoryTreeNode,
  type PublicBanner,
  type PublicStore,
} from './discovery';
import { translatorFor } from './i18n';

const CATEGORY_ID = '00000000-0000-4000-8000-000000000001';
const PRODUCT_ID = '00000000-0000-4000-8000-000000000002';
const STORE_ID = '00000000-0000-4000-8000-000000000003';

function banner(overrides: Partial<PublicBanner>): PublicBanner {
  return {
    id: 'banner-1',
    imageUrl: null,
    linkTarget: null,
    linkType: 'none',
    sortOrder: 0,
    titleEn: 'Fresh greens',
    titleNe: 'ताजा साग',
    ...overrides,
  };
}

function store(overrides: Partial<PublicStore>): PublicStore {
  return {
    id: STORE_ID,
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
    ...overrides,
  };
}

describe('bannerHref', () => {
  it('maps each link type to its route in the active locale', () => {
    expect(bannerHref(banner({ linkType: 'category', linkTarget: CATEGORY_ID }), 'ne')).toBe(
      `/ne/stores?category=${CATEGORY_ID}`,
    );
    expect(bannerHref(banner({ linkType: 'product', linkTarget: PRODUCT_ID }), 'en')).toBe(
      `/en/products/${PRODUCT_ID}`,
    );
    // Store/offer targets are UUIDs (T8.04): the store route accepts
    // the UUID and redirects to the canonical slug; offers land on
    // the public offer page.
    expect(bannerHref(banner({ linkType: 'store', linkTarget: STORE_ID }), 'en')).toBe(
      `/en/stores/${STORE_ID}`,
    );
    expect(bannerHref(banner({ linkType: 'offer', linkTarget: STORE_ID }), 'ne')).toBe(
      `/ne/offers/${STORE_ID}`,
    );
    expect(
      bannerHref(banner({ linkType: 'url', linkTarget: 'https://partner.example.com/x' }), 'en'),
    ).toBe('https://partner.example.com/x');
    expect(bannerIsExternal(banner({ linkType: 'url', linkTarget: 'https://a.example' }))).toBe(
      true,
    );
  });

  it('renders no link for none, missing, or malformed targets', () => {
    expect(bannerHref(banner({ linkType: 'none' }), 'en')).toBeNull();
    expect(bannerHref(banner({ linkType: 'category', linkTarget: null }), 'en')).toBeNull();
    expect(bannerHref(banner({ linkType: 'category', linkTarget: 'leafy' }), 'en')).toBeNull();
    expect(
      bannerHref(banner({ linkType: 'url', linkTarget: 'javascript:alert(1)' }), 'en'),
    ).toBeNull();
    expect(
      bannerHref(banner({ linkType: 'url', linkTarget: 'http://a.example' }), 'en'),
    ).toBeNull();
    expect(
      bannerHref(banner({ linkType: 'url', linkTarget: 'https://user@a.example' }), 'en'),
    ).toBeNull();
  });
});

describe('resolveImageUrl', () => {
  it('absolutises local upload URLs against the API origin', () => {
    expect(resolveImageUrl('/api/v1/uploads/banner_image/abc.jpg', 'http://localhost:4000')).toBe(
      'http://localhost:4000/api/v1/uploads/banner_image/abc.jpg',
    );
    expect(resolveImageUrl('/api/v1/uploads/x.jpg', 'https://api.example.com/')).toBe(
      'https://api.example.com/api/v1/uploads/x.jpg',
    );
    // Same-origin mode (empty base): stays relative, served via the
    // Next.js /api/v1 proxy on the page origin.
    expect(resolveImageUrl('/api/v1/uploads/x.jpg', '')).toBe('/api/v1/uploads/x.jpg');
  });

  it('keeps absolute http(s) URLs and refuses everything else', () => {
    expect(resolveImageUrl('https://cdn.example.com/x.jpg', 'http://localhost:4000')).toBe(
      'https://cdn.example.com/x.jpg',
    );
    expect(resolveImageUrl(null, 'http://localhost:4000')).toBeNull();
    expect(resolveImageUrl('', 'http://localhost:4000')).toBeNull();
    expect(resolveImageUrl('//evil.example.com/x.jpg', 'http://localhost:4000')).toBeNull();
    expect(resolveImageUrl('data:image/png;base64,xx', 'http://localhost:4000')).toBeNull();
    expect(resolveImageUrl('not a url', 'http://localhost:4000')).toBeNull();
  });
});

describe('carousel logic', () => {
  it('wraps at both ends', () => {
    expect(nextBannerIndex(0, 3)).toBe(1);
    expect(nextBannerIndex(2, 3)).toBe(0);
    expect(previousBannerIndex(0, 3)).toBe(2);
    expect(previousBannerIndex(2, 3)).toBe(1);
    expect(nextBannerIndex(0, 0)).toBe(0);
  });

  it('auto-advances only unpaused, multi-slide, motion allowed', () => {
    expect(shouldAutoAdvance({ count: 3, paused: false, reducedMotion: false })).toBe(true);
    expect(shouldAutoAdvance({ count: 3, paused: true, reducedMotion: false })).toBe(false);
    expect(shouldAutoAdvance({ count: 3, paused: false, reducedMotion: true })).toBe(false);
    expect(shouldAutoAdvance({ count: 1, paused: false, reducedMotion: false })).toBe(false);
    expect(
      shouldAutoAdvance({ count: 3, paused: false, reducedMotion: false, documentHidden: true }),
    ).toBe(false);
  });
});

describe('buildStoresQuery / parseStoresSearchParams', () => {
  it('omits empty filters and sends the pin as latitude/longitude', () => {
    expect(buildStoresQuery({ location: null, query: '  ', categoryId: null, limit: 20 })).toEqual({
      limit: 20,
    });
    expect(
      buildStoresQuery({
        location: { lat: 28.687, lng: 80.589, label: 'Kathmandu' },
        query: ' fresh ',
        categoryId: CATEGORY_ID,
        cursor: 'abc',
      }),
    ).toEqual({
      latitude: 28.687,
      longitude: 80.589,
      query: 'fresh',
      categoryId: CATEGORY_ID,
      cursor: 'abc',
    });
  });

  it('parses hero/tile params and drops a malformed category', () => {
    expect(parseStoresSearchParams({ q: ' golbheda ', category: CATEGORY_ID })).toEqual({
      query: 'golbheda',
      categoryId: CATEGORY_ID,
    });
    expect(parseStoresSearchParams({ category: 'leafy' })).toEqual({
      query: '',
      categoryId: null,
    });
    expect(parseStoresSearchParams({ q: ['a', 'b'] })).toEqual({ query: 'a', categoryId: null });
  });
});

describe('formatting', () => {
  it('formats money with paisa only when non-zero, digits per locale', () => {
    expect(formatCardMoney('30.00', 'en')).toBe('Rs 30');
    expect(formatCardMoney('30.50', 'en')).toBe('Rs 30.50');
    expect(formatCardMoney('1200.00', 'en')).toBe('Rs 1,200');
    expect(formatCardMoney('30.00', 'ne')).toBe('Rs ३०');
  });

  it('formats distance in m under a kilometre, km above', () => {
    const en = translatorFor('en');
    const ne = translatorFor('ne');
    expect(formatDistance(850, 'en', en)).toBe('850 m away');
    expect(formatDistance(1200, 'en', en)).toBe('1.2 km away');
    expect(formatDistance(10_000, 'en', en)).toBe('10 km away');
    expect(formatDistance(1200, 'ne', ne)).toBe('१.२ किमि टाढा');
  });
});

describe('storeCardMeta', () => {
  const en = translatorFor('en');
  const ne = translatorFor('ne');

  it('serviceable open store: fee, min order, rating, distance, verdict', () => {
    const meta = storeCardMeta(store({ freeDeliveryAbove: '500.00' }), 'en', en, true);
    expect(meta.name).toBe('Fresh Tarkari Thamel');
    expect(meta.statusLabel).toBe('Open now');
    expect(meta.verdict).toBe('Delivers to your location');
    expect(meta.feeLabel).toBe('Delivery Rs 30');
    expect(meta.freeAboveLabel).toBe('Free delivery above Rs 500');
    expect(meta.minOrderLabel).toBe('Min. order Rs 200');
    expect(meta.ratingShort).toBe('4.5 (12)');
    expect(meta.distanceLabel).toBe('850 m away');
  });

  it('explains out-of-range and no-fee-tier in both languages', () => {
    const out = store({ serviceable: false, reason: 'out_of_range', fee: null, distanceM: 8200 });
    expect(storeCardMeta(out, 'en', en, true).verdict).toContain('Too far');
    expect(storeCardMeta(out, 'ne', ne, true).verdict).toContain('धेरै टाढा');
    expect(storeCardMeta(out, 'en', en, true).feeLabel).toBeNull();

    const noTier = store({ serviceable: false, reason: 'no_fee_tier', fee: null });
    expect(storeCardMeta(noTier, 'en', en, true).verdict).toContain('not available');
    expect(storeCardMeta(noTier, 'ne', ne, true).verdict).toContain('उपलब्ध छैन');
  });

  it('closed store keeps its priced fee and says why it cannot deliver', () => {
    const closed = store({ openNow: false, serviceable: false, reason: 'store_closed' });
    const meta = storeCardMeta(closed, 'en', en, true);
    expect(meta.statusLabel).toBe('Closed now');
    expect(meta.verdict).toContain('Closed right now');
    expect(meta.feeLabel).toBe('Delivery Rs 30');
  });

  it('without a pin: no verdict, fee invites setting a location', () => {
    const meta = storeCardMeta(
      store({ serviceable: null, reason: null, fee: null, distanceM: 850 }),
      'ne',
      ne,
      false,
    );
    expect(meta.name).toBe('फ्रेस तरकारी ठमेल');
    expect(meta.verdict).toBeNull();
    expect(meta.feeLabel).toContain('स्थान सेट');
    expect(meta.distanceLabel).toBeNull();
  });

  it('point-less data shown under a pin guesses no verdict', () => {
    const meta = storeCardMeta(
      store({ serviceable: null, reason: null, fee: null }),
      'en',
      en,
      true,
    );
    expect(meta.verdict).toBeNull();
    expect(meta.feeLabel).toBeNull();
  });

  it('free delivery and unrated stores', () => {
    const meta = storeCardMeta(
      store({ fee: '0.00', ratingAvg: '0.00', ratingCount: 0 }),
      'en',
      en,
      true,
    );
    expect(meta.feeLabel).toBe('Free delivery');
    expect(meta.ratingShort).toBeNull();
    expect(meta.ratingLabel).toBe('No ratings yet');
  });
});

describe('findCategory', () => {
  const tree: CategoryTreeNode[] = [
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
          id: PRODUCT_ID,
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

  it('flattens the tree in order with depth and image', () => {
    expect(flattenCategoryTree(tree)).toEqual([
      { id: CATEGORY_ID, nameEn: 'Vegetables', nameNe: 'तरकारी', imageUrl: null, depth: 0 },
      { id: PRODUCT_ID, nameEn: 'Leafy greens', nameNe: 'सागपात', imageUrl: null, depth: 1 },
    ]);
    expect(flattenCategoryTree([])).toEqual([]);
  });

  it('finds roots and leaves, null for unknown', () => {
    expect(findCategory(tree, CATEGORY_ID)?.slug).toBe('vegetables');
    expect(findCategory(tree, PRODUCT_ID)?.slug).toBe('leafy');
    expect(findCategory(tree, STORE_ID)).toBeNull();
  });
});
