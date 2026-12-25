import { describe, expect, it } from 'vitest';
import {
  buildCatalogQuery,
  cartAction,
  defaultVariant,
  favoriteAction,
  formatDayHours,
  formatPercent,
  formatQuantityLabel,
  initialQuantity,
  isUuidSegment,
  dealLineTotal,
  lineTotal,
  localizedNullable,
  milliToQuantity,
  moneyToPaisa,
  mrpSavingPercent,
  offerDiscountLabel,
  paisaToMoney,
  parseCatalogSearchParams,
  productPath,
  productStockState,
  quantityToMilli,
  stepQuantity,
  stepperState,
  todayIntervals,
  variantNameDuplicatesUnit,
  variantStockState,
  type CatalogProduct,
  type CatalogVariant,
  type OfferSummary,
  type PublicStoreDetail,
  type StepperRule,
} from './catalog';
import { translatorFor } from './i18n';

const PRODUCT_ID = '00000000-0000-4000-8000-000000002001';
const CATEGORY_ID = '00000000-0000-4000-8000-0000000000aa';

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
    storeId: '00000000-0000-4000-8000-000000001001',
    categoryId: CATEGORY_ID,
    nameEn: 'Tomato',
    nameNe: 'गोलभेडा',
    descriptionEn: null,
    descriptionNe: null,
    imageUrl: null,
    extraImageUrls: [],
    baseUnit: 'kg',
    isOrganic: false,
    origin: 'Kathmandu',
    inStock: true,
    minVariantPrice: '55.00',
    variants: [variant()],
    offers: [],
    ...overrides,
  };
}

function offer(overrides: Partial<OfferSummary> = {}): OfferSummary {
  return {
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
    ...overrides,
  };
}

const kgRule: StepperRule = {
  allowFractional: true,
  minOrderQty: '0.250',
  qtyStep: '0.250',
  maxOrderQty: '10.000',
  availableUnits: '100',
};

describe('decimal strings', () => {
  it('scales quantities to milli-units and back without floats', () => {
    expect(quantityToMilli('0.250')).toBe(250n);
    expect(quantityToMilli('10')).toBe(10_000n);
    expect(quantityToMilli('0.1')).toBe(100n);
    expect(quantityToMilli('1.2345')).toBeNull();
    expect(quantityToMilli('-1')).toBeNull();
    expect(quantityToMilli('abc')).toBeNull();
    expect(milliToQuantity(250n)).toBe('0.25');
    expect(milliToQuantity(1000n)).toBe('1');
    expect(milliToQuantity(1230n)).toBe('1.23');
    expect(milliToQuantity(0n)).toBe('0');
  });

  it('scales money to paisa and back', () => {
    expect(moneyToPaisa('55.10')).toBe(5510n);
    expect(moneyToPaisa('100')).toBe(10_000n);
    expect(moneyToPaisa('1.234')).toBeNull();
    expect(paisaToMoney(5510n)).toBe('55.10');
    expect(paisaToMoney(5n)).toBe('0.05');
  });

  it('line total rounds half-up to the paisa, decimal-exact', () => {
    expect(lineTotal('100.00', '0.25')).toBe('25.00');
    expect(lineTotal('55.00', '3')).toBe('165.00');
    // 33.33 × 0.5 = 16.665 → 16.67 (half-up, not float 16.66).
    expect(lineTotal('33.33', '0.5')).toBe('16.67');
    expect(lineTotal('abc', '1')).toBeNull();
  });
});

describe('quantity stepper', () => {
  it('starts at the minimum and steps on the grid', () => {
    expect(initialQuantity(kgRule)).toBe('0.25');
    expect(stepQuantity(kgRule, '0.25', 1)).toBe('0.5');
    expect(stepQuantity(kgRule, '0.5', 1)).toBe('0.75');
    expect(stepQuantity(kgRule, '0.75', -1)).toBe('0.5');
    // Repeated steps never drift: 0.1-style accumulation is impossible.
    let quantity = initialQuantity(kgRule);
    for (let i = 0; i < 39; i += 1) quantity = stepQuantity(kgRule, quantity, 1);
    expect(quantity).toBe('10');
  });

  it('cannot go below the minimum or above the maximum', () => {
    expect(stepQuantity(kgRule, '0.25', -1)).toBe('0.25');
    expect(stepQuantity(kgRule, '10', 1)).toBe('10');
    expect(stepperState(kgRule, '0.25')).toMatchObject({
      canDecrease: false,
      canIncrease: true,
      orderable: true,
      maxQuantity: '10',
    });
    expect(stepperState(kgRule, '10')).toMatchObject({ canDecrease: true, canIncrease: false });
  });

  it('caps at available stock, floored to the step grid', () => {
    const scarce: StepperRule = { ...kgRule, availableUnits: '1.3' };
    // Largest 0.25 multiple ≤ 1.3 is 1.25.
    expect(stepperState(scarce, '1.25')).toMatchObject({
      canIncrease: false,
      maxQuantity: '1.25',
    });
    expect(stepQuantity(scarce, '1.25', 1)).toBe('1.25');
    expect(stepQuantity(scarce, '1', 1)).toBe('1.25');
  });

  it('a max that is not a step multiple caps at the multiple below it', () => {
    const capped: StepperRule = { ...kgRule, maxOrderQty: '2.4' };
    expect(stepperState(capped, '2.25').maxQuantity).toBe('2.25');
    expect(stepQuantity(capped, '2.25', 1)).toBe('2.25');
  });

  it('whole-only variants step in whole units', () => {
    const pack: StepperRule = {
      allowFractional: false,
      minOrderQty: '1.000',
      qtyStep: '1.000',
      maxOrderQty: '10.000',
      availableUnits: '7',
    };
    expect(initialQuantity(pack)).toBe('1');
    expect(stepQuantity(pack, '1', 1)).toBe('2');
    expect(stepQuantity(pack, '7', 1)).toBe('7');
    expect(stepperState(pack, '7').maxQuantity).toBe('7');
  });

  it('out of stock and below-minimum stock are not orderable', () => {
    expect(stepperState({ ...kgRule, availableUnits: '0' }, '0.25')).toMatchObject({
      orderable: false,
      canIncrease: false,
      canDecrease: false,
      maxQuantity: null,
    });
    // 0.1 kg on hand cannot fill the 0.25 kg minimum.
    expect(stepperState({ ...kgRule, availableUnits: '0.1' }, '0.25').orderable).toBe(false);
  });

  it('clamps off-grid and out-of-range quantities onto the grid', () => {
    expect(stepperState(kgRule, '0.3').quantity).toBe('0.25');
    expect(stepperState(kgRule, '99').quantity).toBe('10');
    expect(stepperState(kgRule, '0').quantity).toBe('0.25');
    expect(stepQuantity(kgRule, '0.3', 1)).toBe('0.5');
  });

  it('no max means stock alone caps', () => {
    const open: StepperRule = { ...kgRule, maxOrderQty: null, availableUnits: '3' };
    expect(stepperState(open, '3')).toMatchObject({ maxQuantity: '3', canIncrease: false });
  });
});

describe('stock states and default variant', () => {
  it('classifies in / low / out per variant, unit-aware', () => {
    expect(variantStockState(variant({ availableUnits: '100' }))).toBe('in');
    expect(variantStockState(variant({ availableUnits: '2' }))).toBe('low');
    expect(variantStockState(variant({ availableUnits: '2.25' }))).toBe('in');
    expect(variantStockState(variant({ availableUnits: '0' }))).toBe('out');
    expect(variantStockState(variant({ unit: 'g', availableUnits: '500' }))).toBe('low');
    expect(
      variantStockState(variant({ unit: 'pack', allowFractional: false, availableUnits: '5' })),
    ).toBe('low');
  });

  it('product state distinguishes unavailable from sold out', () => {
    expect(productStockState(product())).toBe('in');
    expect(productStockState(product({ variants: [], inStock: false }))).toBe('unavailable');
    expect(
      productStockState(product({ inStock: false, variants: [variant({ availableUnits: '0' })] })),
    ).toBe('out');
  });

  it('defaults to the first orderable variant', () => {
    const soldOut = variant({ id: 'v1', availableUnits: '0' });
    const available = variant({ id: 'v2', availableUnits: '5' });
    expect(defaultVariant(product({ variants: [soldOut, available] }))?.id).toBe('v2');
    expect(defaultVariant(product({ variants: [soldOut] }))?.id).toBe('v1');
    expect(defaultVariant(product({ variants: [] }))).toBeNull();
  });
});

describe('price and offer presentation', () => {
  it('MRP saving is a floored whole percent, only when MRP beats price', () => {
    expect(mrpSavingPercent('100.00', '120.00')).toBe(16);
    expect(mrpSavingPercent('55.00', '55.00')).toBeNull();
    expect(mrpSavingPercent('55.00', null)).toBeNull();
    expect(mrpSavingPercent('99.00', '100.00')).toBe(1);
  });

  it('offer badge labels per discount type, both locales', () => {
    const en = translatorFor('en');
    const ne = translatorFor('ne');
    expect(offerDiscountLabel(offer(), 'en', en)).toBe('10% off');
    expect(offerDiscountLabel(offer(), 'ne', ne)).toContain('१०%');
    expect(
      offerDiscountLabel(offer({ discountType: 'fixed_amount', discountValue: '50.00' }), 'en', en),
    ).toBe('Rs 50 off');
    expect(
      offerDiscountLabel(offer({ discountType: 'free_delivery', discountValue: '0.00' }), 'en', en),
    ).toBe('Free delivery offer');
    expect(formatPercent('12.50', 'en')).toBe('12.5');
  });

  it('quantity labels carry the unit and localised digits', () => {
    const en = translatorFor('en');
    const ne = translatorFor('ne');
    expect(formatQuantityLabel('0.250', 'kg', 'en', en)).toBe('0.25 kg');
    expect(formatQuantityLabel('0.250', 'kg', 'ne', ne)).toBe('०.२५ के.जी.');
    expect(formatQuantityLabel('2', 'pack', 'en', en)).toBe('2 pack');
  });
});

describe('catalog URL contract', () => {
  it('parses q/category and drops a malformed category', () => {
    expect(parseCatalogSearchParams({ q: ' golbheda ', category: CATEGORY_ID })).toEqual({
      query: 'golbheda',
      categoryId: CATEGORY_ID,
    });
    expect(parseCatalogSearchParams({ category: 'leafy' })).toEqual({
      query: '',
      categoryId: null,
    });
    expect(parseCatalogSearchParams({})).toEqual({ query: '', categoryId: null });
  });

  it('builds the API query omitting empty filters', () => {
    expect(buildCatalogQuery({ query: '  ', categoryId: null, limit: 20 })).toEqual({
      limit: 20,
    });
    expect(
      buildCatalogQuery({ query: 'golbheda', categoryId: CATEGORY_ID, cursor: 'abc' }),
    ).toEqual({ query: 'golbheda', categoryId: CATEGORY_ID, cursor: 'abc' });
  });

  it('canonical product path and UUID segment detection', () => {
    expect(productPath('ne', 'fresh-tarkari-thamel', PRODUCT_ID)).toBe(
      `/ne/stores/fresh-tarkari-thamel/products/${PRODUCT_ID}`,
    );
    expect(isUuidSegment(PRODUCT_ID)).toBe(true);
    expect(isUuidSegment('fresh-tarkari-thamel')).toBe(false);
  });
});

describe('favorite / cart gates', () => {
  it('favorites gate anonymous to login; cart acts for guests', () => {
    expect(favoriteAction('loading')).toBe('wait');
    expect(favoriteAction('anonymous')).toBe('login');
    expect(favoriteAction('authenticated')).toBe('act');
    // Guest browsing: add-to-cart works without an account (the
    // device-local guest cart); login is asked at checkout.
    expect(cartAction('loading')).toBe('wait');
    expect(cartAction('anonymous')).toBe('act');
    expect(cartAction('authenticated')).toBe('act');
  });
});

describe('store header helpers', () => {
  const store = {
    timezone: 'Asia/Kathmandu',
    hours: {
      configured: true,
      days: Array.from({ length: 7 }, (_, dayOfWeek) => ({
        dayOfWeek,
        intervals: dayOfWeek === 6 ? [] : [{ openTime: '07:00', closeTime: '21:00' }],
      })),
    },
  } as unknown as PublicStoreDetail;

  it('today is judged in the store timezone', () => {
    // 2026-12-14 is a Monday; 20:00 UTC is already Tuesday in Kathmandu
    // (an open day either way — the Saturday case below distinguishes).
    const mondayUtcEvening = new Date('2026-12-14T20:00:00Z');
    expect(todayIntervals(store, mondayUtcEvening)).toEqual([
      { openTime: '07:00', closeTime: '21:00' },
    ]);
    // Saturday 2026-12-19 (Kathmandu) is the closed day.
    const saturday = new Date('2026-12-19T04:00:00Z');
    expect(todayIntervals(store, saturday)).toEqual([]);
  });

  it('formats day hours and the closed label', () => {
    const en = translatorFor('en');
    const ne = translatorFor('ne');
    expect(formatDayHours([{ openTime: '07:00', closeTime: '21:00' }], 'en', en)).toBe(
      '07:00–21:00',
    );
    expect(formatDayHours([], 'en', en)).toBe('Closed');
    expect(formatDayHours([], 'ne', ne)).toBe('बन्द');
  });

  it('nullable bilingual text falls back to the other language', () => {
    expect(localizedNullable('Fresh', null, 'ne')).toBe('Fresh');
    expect(localizedNullable(null, 'ताजा', 'en')).toBe('ताजा');
    expect(localizedNullable(null, null, 'en')).toBe('');
    expect(localizedNullable('Fresh', 'ताजा', 'ne')).toBe('ताजा');
  });
});

describe('variantNameDuplicatesUnit', () => {
  it('recognises a variant name that restates the per-unit label', () => {
    expect(variantNameDuplicatesUnit('Per kg', 'per kg')).toBe(true);
    expect(variantNameDuplicatesUnit('प्रति केजी', 'प्रति के.जी.')).toBe(true);
    expect(variantNameDuplicatesUnit(' per  dozen ', 'per dozen')).toBe(true);
  });

  it('keeps names carrying real information', () => {
    expect(variantNameDuplicatesUnit('500 g pack', 'per pack')).toBe(false);
    expect(variantNameDuplicatesUnit('Per kg, organic', 'per kg')).toBe(false);
    expect(variantNameDuplicatesUnit('', 'per kg')).toBe(false);
  });
});

describe('flash-deal line total (0032)', () => {
  const variant = {
    price: '79.00',
    regularPrice: '100.00',
    flashDeal: {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      dealPrice: '79.00',
      regularPrice: '100.00',
      discountPct: 21,
      endsAt: '2026-12-18T00:00:00.000Z',
      stockRemaining: '1',
    },
  };
  it('deal price inside cap, blended beyond, regular when exhausted', () => {
    expect(dealLineTotal(variant, '0.5')).toBe('39.50');
    expect(dealLineTotal(variant, '2')).toBe('179.00');
    expect(
      dealLineTotal({ ...variant, flashDeal: { ...variant.flashDeal, stockRemaining: '0' } }, '2'),
    ).toBe('200.00');
    expect(dealLineTotal({ ...variant, flashDeal: null }, '2')).toBe('158.00');
  });
});
