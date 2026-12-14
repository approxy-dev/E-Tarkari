import { dictionaries } from '@etarkari/shared/i18n';
import { describe, expect, it } from 'vitest';
import {
  CATALOG_SERVER_RULE_KEYS,
  INVENTORY_REASONS,
  INVENTORY_SERVER_RULE_KEYS,
  STORE_INVENTORY_REASONS,
  batchDraftFrom,
  buildCreateBatchBody,
  buildCreateProductBody,
  buildCreateVariantBody,
  buildMovementBody,
  buildUpdateBatchBody,
  buildUpdateProductBody,
  buildUpdateVariantBody,
  canWriteCatalog,
  compatibleVariantUnits,
  daysUntil,
  emptyBatchDraft,
  emptyMovementDraft,
  emptyProductDraft,
  emptyVariantDraft,
  exactBaseQty,
  expiryState,
  flattenCategories,
  isCalendarDate,
  isLowStock,
  isStoreInventoryReason,
  kathmanduToday,
  moneyToPaisa,
  normalizeQuantityInput,
  normalizeStockQuantity,
  normalizeVariantQuantity,
  productDraftFrom,
  quantityToMilli,
  validateBatchDraft,
  validateMovementDraft,
  validateProductDraft,
  validateThresholdInput,
  validateVariantDraft,
  variantDraftFrom,
  type Batch,
  type CategoryTreeNode,
  type Product,
  type Variant,
} from './catalog';

const product: Product = {
  id: 'product-1',
  storeId: 'store-1',
  categoryId: 'cat-1',
  nameEn: 'Tomato',
  nameNe: 'गोलभेडा',
  descriptionEn: null,
  descriptionNe: null,
  searchKeywords: 'golbheda',
  imageFileKey: 'uploads/tomato.jpg',
  imageUrl: 'https://example.test/tomato.jpg',
  defaultImage: null,
  extraImages: [{ fileKey: 'uploads/tomato-2.jpg', url: 'https://example.test/tomato-2.jpg' }],
  baseUnit: 'kg',
  isOrganic: false,
  origin: 'Kavre',
  isPerishable: true,
  shelfLifeDays: 5,
  storageNoteEn: null,
  storageNoteNe: null,
  isReturnable: false,
  isRefundable: true,
  returnWindowHours: 24,
  returnPolicyNoteEn: null,
  returnPolicyNoteNe: null,
  isActive: true,
  sortOrder: 3,
  attributes: { grade: 'A' },
  inStock: true,
  minVariantPrice: '55.00',
  createdAt: '2026-12-14T00:00:00.000Z',
  updatedAt: '2026-12-14T00:00:00.000Z',
};

const variant: Variant = {
  id: 'variant-1',
  productId: 'product-1',
  nameEn: '500 g pack',
  nameNe: '५०० ग्राम प्याक',
  unit: 'pack',
  baseQty: '0.500',
  price: '55.00',
  mrp: '60.00',
  allowFractional: false,
  minOrderQty: '1.000',
  qtyStep: '1.000',
  maxOrderQty: null,
  sku: 'TOM-500G',
  barcode: null,
  weightGrams: 500,
  isActive: true,
  createdAt: '2026-12-14T00:00:00.000Z',
  updatedAt: '2026-12-14T00:00:00.000Z',
};

const batch: Batch = {
  id: 'batch-1',
  productId: 'product-1',
  batchNumber: 'KAL-1',
  quantity: '25.500',
  remainingQty: '20.000',
  costPrice: '42.50',
  supplierName: 'Kalimati Wholesale',
  harvestDate: '2026-12-13',
  expiryDate: '2026-12-20',
  status: 'available',
  receivedAt: '2026-12-14T01:00:00.000Z',
};

describe('permissions', () => {
  it('owner/manager write, plain staff and no membership read-only', () => {
    expect(canWriteCatalog('owner')).toBe(true);
    expect(canWriteCatalog('manager')).toBe(true);
    expect(canWriteCatalog('staff')).toBe(false);
    expect(canWriteCatalog('admin')).toBe(false);
    expect(canWriteCatalog(null)).toBe(false);
  });
});

describe('decimal strings', () => {
  it('normalises quantities to 3dp, folds Devanagari digits, refuses rounding', () => {
    expect(normalizeVariantQuantity('2.5')).toBe('2.500');
    expect(normalizeVariantQuantity(' ०.५ ')).toBe('0.500');
    expect(normalizeVariantQuantity('10')).toBe('10.000');
    expect(normalizeVariantQuantity('1.2345')).toBeNull();
    expect(normalizeVariantQuantity('-1')).toBeNull();
    expect(normalizeVariantQuantity('1,000')).toBeNull();
    expect(normalizeVariantQuantity('')).toBeNull();
  });

  it('caps integer digits at the column width (variant 7, stock 9)', () => {
    expect(normalizeVariantQuantity('1234567')).toBe('1234567.000');
    expect(normalizeVariantQuantity('12345678')).toBeNull();
    expect(normalizeStockQuantity('123456789')).toBe('123456789.000');
    expect(normalizeStockQuantity('1234567890')).toBeNull();
    expect(normalizeQuantityInput('1', 1)).toBe('1.000');
  });

  it('scales to BigInt milli/paisa without floats', () => {
    expect(quantityToMilli('2.500')).toBe(2500n);
    expect(quantityToMilli('-0.001')).toBe(-1n);
    expect(quantityToMilli('0.000')).toBe(0n);
    expect(moneyToPaisa('55.10')).toBe(5510n);
    expect(moneyToPaisa('0.01')).toBe(1n);
  });
});

describe('categories', () => {
  it('flattens the tree depth-first with depth', () => {
    const tree: CategoryTreeNode[] = [
      {
        id: 'a',
        nameEn: 'Vegetables',
        nameNe: 'तरकारी',
        slug: 'vegetables',
        parentId: null,
        sortOrder: 1,
        imageUrl: null,
        children: [
          {
            id: 'b',
            nameEn: 'Leafy',
            nameNe: 'साग',
            slug: 'leafy',
            parentId: 'a',
            sortOrder: 1,
            imageUrl: null,
            children: [],
          },
        ],
      },
      {
        id: 'c',
        nameEn: 'Fruits',
        nameNe: 'फलफूल',
        slug: 'fruits',
        parentId: null,
        sortOrder: 2,
        imageUrl: null,
        children: [],
      },
    ];
    expect(flattenCategories(tree).map((c) => [c.id, c.depth])).toEqual([
      ['a', 0],
      ['b', 1],
      ['c', 0],
    ]);
  });
});

describe('product draft', () => {
  it('validates names, claim window, ranges and image rules', () => {
    const valid = { ...emptyProductDraft(), nameEn: 'Tomato', nameNe: 'गोलभेडा' };
    expect(validateProductDraft(valid)).toEqual({});
    expect(validateProductDraft(emptyProductDraft())).toMatchObject({
      nameEn: 'required',
      nameNe: 'required',
    });
    expect(
      validateProductDraft({ ...valid, returnWindowHours: '0', isRefundable: true }),
    ).toMatchObject({ returnWindowHours: 'returnWindowRequired' });
    expect(
      validateProductDraft({
        ...valid,
        returnWindowHours: '0',
        isRefundable: false,
        isReturnable: false,
      }),
    ).toEqual({});
    expect(validateProductDraft({ ...valid, shelfLifeDays: '9999' })).toMatchObject({
      shelfLifeDays: 'shelfLifeRange',
    });
    expect(validateProductDraft({ ...valid, sortOrder: '-1' })).toMatchObject({
      sortOrder: 'sortOrderRange',
    });
    const image = { fileKey: 'k1', url: null };
    expect(validateProductDraft({ ...valid, image, extraImages: [image] })).toMatchObject({
      extraImages: 'duplicateImage',
    });
    expect(
      validateProductDraft({
        ...valid,
        extraImages: Array.from({ length: 9 }, (_, i) => ({ fileKey: `k${i}`, url: null })),
      }),
    ).toMatchObject({ extraImages: 'tooManyImages' });
  });

  it('builds create/update bodies; update omits baseUnit and attributes', () => {
    const draft = {
      ...emptyProductDraft(),
      nameEn: ' Tomato ',
      nameNe: 'गोलभेडा',
      categoryId: '',
      descriptionEn: '  ',
      image: { fileKey: 'main.jpg', url: null },
      extraImages: [{ fileKey: 'extra.jpg', url: null }],
    };
    const create = buildCreateProductBody(draft);
    expect(create).toMatchObject({
      nameEn: 'Tomato',
      categoryId: null,
      descriptionEn: null,
      baseUnit: 'kg',
      imageFileKey: 'main.jpg',
      extraImageFileKeys: ['extra.jpg'],
    });
    expect(create.sortOrder).toBeUndefined();
    const update = buildUpdateProductBody({ ...draft, sortOrder: '4' });
    expect(update.sortOrder).toBe(4);
    expect('baseUnit' in update).toBe(false);
    expect('attributes' in update).toBe(false);
  });

  it('round-trips a product through the draft', () => {
    const draft = productDraftFrom(product);
    expect(draft).toMatchObject({
      nameEn: 'Tomato',
      categoryId: 'cat-1',
      baseUnit: 'kg',
      shelfLifeDays: '5',
      sortOrder: '3',
      image: { fileKey: 'uploads/tomato.jpg' },
    });
    expect(draft.extraImages).toHaveLength(1);
    expect(validateProductDraft(draft)).toEqual({});
  });
});

describe('variant draft', () => {
  it('offers only compatible sold units per stock unit', () => {
    expect(compatibleVariantUnits('kg')).toEqual(['kg', 'g', 'bunch', 'pack']);
    expect(compatibleVariantUnits('dozen')).toEqual(['dozen', 'pack']);
    expect(compatibleVariantUnits('pack')).toEqual(['pack']);
    expect(compatibleVariantUnits('litre')).toEqual(['litre', 'pack']);
  });

  it('knows the exact cross-unit baseQty conversions', () => {
    expect(exactBaseQty('kg', 'g')).toBe('0.001');
    expect(exactBaseQty('g', 'kg')).toBe('1000.000');
    expect(exactBaseQty('piece', 'dozen')).toBe('12.000');
    expect(exactBaseQty('kg', 'pack')).toBeNull();
    expect(exactBaseQty('kg', 'kg')).toBeNull();
  });

  it('mirrors the API variant rules', () => {
    const valid = {
      ...emptyVariantDraft('kg'),
      nameEn: '500 g pack',
      nameNe: 'प्याक',
      unit: 'pack' as const,
      baseQty: '0.5',
      price: '55',
      mrp: '60',
    };
    expect(validateVariantDraft(valid, 'kg')).toEqual({});
    expect(validateVariantDraft({ ...valid, price: '0' }, 'kg')).toMatchObject({
      price: 'pricePositive',
    });
    expect(validateVariantDraft({ ...valid, mrp: '50' }, 'kg')).toMatchObject({
      mrp: 'mrpBelowPrice',
    });
    expect(validateVariantDraft({ ...valid, unit: 'litre' }, 'kg')).toMatchObject({
      unit: 'unitIncompatible',
    });
    expect(validateVariantDraft({ ...valid, unit: 'g', baseQty: '1' }, 'kg')).toMatchObject({
      baseQty: 'baseQtyConversion',
    });
    expect(validateVariantDraft({ ...valid, unit: 'g', baseQty: '0.001' }, 'kg')).toEqual({});
    expect(validateVariantDraft({ ...valid, minOrderQty: '0.5' }, 'kg')).toMatchObject({
      minOrderQty: 'wholeOnly',
    });
    expect(
      validateVariantDraft(
        { ...valid, allowFractional: true, minOrderQty: '0.5', qtyStep: '0.25' },
        'kg',
      ),
    ).toEqual({});
    expect(
      validateVariantDraft(
        { ...valid, allowFractional: true, minOrderQty: '0.5', qtyStep: '0.3' },
        'kg',
      ),
    ).toMatchObject({ minOrderQty: 'minNotMultipleOfStep' });
    expect(
      validateVariantDraft({ ...valid, minOrderQty: '2', maxOrderQty: '1' }, 'kg'),
    ).toMatchObject({ maxOrderQty: 'maxBelowMin' });
    expect(validateVariantDraft({ ...valid, sku: 'bad sku!' }, 'kg')).toMatchObject({
      sku: 'codeFormat',
    });
    expect(validateVariantDraft({ ...valid, baseQty: '0' }, 'kg')).toMatchObject({
      baseQty: 'quantityPositive',
    });
  });

  it('builds bodies with normalised decimal strings and null clears', () => {
    const draft = {
      ...emptyVariantDraft('kg'),
      nameEn: '1 kg',
      nameNe: '१ के.जी.',
      price: '110.5',
      baseQty: '1',
    };
    expect(buildCreateVariantBody(draft)).toMatchObject({
      price: '110.50',
      baseQty: '1.000',
      mrp: null,
      maxOrderQty: null,
      sku: null,
      minOrderQty: '1.000',
    });
    expect(buildUpdateVariantBody(variantDraftFrom(variant))).toMatchObject({
      unit: 'pack',
      baseQty: '0.500',
      price: '55.00',
      mrp: '60.00',
      sku: 'TOM-500G',
      weightGrams: 500,
    });
  });
});

describe('movements', () => {
  it('limits reasons to STORE_INVENTORY_REASONS', () => {
    expect(STORE_INVENTORY_REASONS).toEqual(['restock', 'spoilage', 'return', 'adjustment']);
    for (const reason of STORE_INVENTORY_REASONS) expect(isStoreInventoryReason(reason)).toBe(true);
    for (const reason of ['sale', 'reservation', 'reservation_release']) {
      expect(isStoreInventoryReason(reason)).toBe(false);
      expect(INVENTORY_REASONS).toContain(reason);
    }
  });

  it('derives the signed wire quantity from reason and direction', () => {
    const base = { ...emptyMovementDraft('p1'), amount: '2.5' };
    expect(buildMovementBody({ ...base, reason: 'restock' }).quantity).toBe('2.500');
    expect(buildMovementBody({ ...base, reason: 'return' }).quantity).toBe('2.500');
    expect(buildMovementBody({ ...base, reason: 'spoilage' }).quantity).toBe('-2.500');
    expect(buildMovementBody({ ...base, reason: 'adjustment', direction: 'add' }).quantity).toBe(
      '2.500',
    );
    expect(buildMovementBody({ ...base, reason: 'adjustment', direction: 'remove' }).quantity).toBe(
      '-2.500',
    );
    expect(buildMovementBody({ ...base, note: '  Kalimati  ' }).note).toBe('Kalimati');
    expect(buildMovementBody(base).note).toBeUndefined();
  });

  it('validates product, positive amount and note length', () => {
    expect(validateMovementDraft(emptyMovementDraft())).toMatchObject({
      productId: 'required',
      amount: 'quantityPositive',
    });
    expect(validateMovementDraft({ ...emptyMovementDraft('p1'), amount: '0' })).toMatchObject({
      amount: 'quantityPositive',
    });
    expect(validateMovementDraft({ ...emptyMovementDraft('p1'), amount: '-2' })).toMatchObject({
      amount: 'quantityPositive',
    });
    expect(
      validateMovementDraft({ ...emptyMovementDraft('p1'), amount: '2', note: 'x'.repeat(501) }),
    ).toMatchObject({ note: 'tooLong' });
    expect(validateMovementDraft({ ...emptyMovementDraft('p1'), amount: '2' })).toEqual({});
  });
});

describe('low stock', () => {
  it('mirrors the schema definition: positive threshold, on-hand at or below', () => {
    expect(isLowStock('5.000', '5.000')).toBe(true);
    expect(isLowStock('4.999', '5.000')).toBe(true);
    expect(isLowStock('5.001', '5.000')).toBe(false);
    expect(isLowStock('0.000', '0.000')).toBe(false);
    expect(isLowStock('0.000', '5.000')).toBe(true);
  });

  it('validates threshold input as a stock quantity (0 disables)', () => {
    expect(validateThresholdInput('0')).toBe('0.000');
    expect(validateThresholdInput('2.5')).toBe('2.500');
    expect(validateThresholdInput('-1')).toBeNull();
    expect(validateThresholdInput('abc')).toBeNull();
  });
});

describe('batches', () => {
  const today = '2026-12-14';

  it('validates quantity, remainder, dates and status coherence', () => {
    const valid = { ...emptyBatchDraft('p1'), quantity: '25.5', expiryDate: '2026-12-20' };
    expect(validateBatchDraft(valid, 'create', today)).toEqual({});
    expect(validateBatchDraft({ ...valid, quantity: '0' }, 'create', today)).toMatchObject({
      quantity: 'quantityPositive',
    });
    expect(validateBatchDraft({ ...valid, remainingQty: '30' }, 'create', today)).toMatchObject({
      remainingQty: 'remainingAboveQuantity',
    });
    expect(
      validateBatchDraft({ ...valid, harvestDate: '2026-12-21' }, 'create', today),
    ).toMatchObject({ expiryDate: 'expiryBeforeHarvest' });
    expect(
      validateBatchDraft({ ...valid, expiryDate: '2026-12-13' }, 'create', today),
    ).toMatchObject({ expiryDate: 'expiryPastForAvailable' });
    expect(
      validateBatchDraft(
        { ...valid, expiryDate: '2026-12-13', status: 'expired' },
        'create',
        today,
      ),
    ).toEqual({});
    expect(validateBatchDraft({ ...valid, status: 'depleted' }, 'create', today)).toMatchObject({
      status: 'statusCreateOnly',
    });
    expect(
      validateBatchDraft({ ...valid, status: 'depleted', remainingQty: '1' }, 'edit', today),
    ).toMatchObject({ remainingQty: 'remainingZeroForDepleted' });
    expect(validateBatchDraft({ ...valid, remainingQty: '0' }, 'create', today)).toMatchObject({
      remainingQty: 'remainingRequiredForAvailable',
    });
    expect(
      validateBatchDraft({ ...valid, expiryDate: '2026-02-30' }, 'create', today),
    ).toMatchObject({ expiryDate: 'dateInvalid' });
    expect(validateBatchDraft({ ...valid, costPrice: '42.505' }, 'create', today)).toMatchObject({
      costPrice: 'moneyInvalid',
    });
  });

  it('builds create/update bodies with normalised strings and null clears', () => {
    const draft = {
      ...emptyBatchDraft('p1'),
      quantity: '25.5',
      costPrice: '42.5',
      supplierName: ' Kalimati ',
      expiryDate: '2026-12-20',
    };
    expect(buildCreateBatchBody(draft)).toEqual({
      batchNumber: null,
      quantity: '25.500',
      costPrice: '42.50',
      harvestDate: null,
      expiryDate: '2026-12-20',
      supplierName: 'Kalimati',
      status: 'available',
    });
    expect(buildUpdateBatchBody(batchDraftFrom(batch))).toMatchObject({
      quantity: '25.500',
      remainingQty: '20.000',
      status: 'available',
      batchNumber: 'KAL-1',
    });
  });

  it('judges calendar dates and expiry states', () => {
    expect(isCalendarDate('2026-12-14')).toBe(true);
    expect(isCalendarDate('2026-02-30')).toBe(false);
    expect(isCalendarDate('14-12-2026')).toBe(false);
    expect(daysUntil('2026-12-20', today)).toBe(6);
    expect(daysUntil('2026-12-13', today)).toBe(-1);
    expect(expiryState(null, today)).toBe('undated');
    expect(expiryState('2026-12-13', today)).toBe('overdue');
    expect(expiryState('2026-12-14', today)).toBe('today');
    expect(expiryState('2026-12-17', today)).toBe('soon');
    expect(expiryState('2026-12-20', today)).toBe('later');
    expect(kathmanduToday(new Date('2026-12-14T20:00:00Z'))).toBe('2026-12-15');
  });
});

describe('catalog/inventory i18n coverage', () => {
  it('every validation suffix the logic can emit exists in en + ne', () => {
    for (const suffix of Object.values(CATALOG_SERVER_RULE_KEYS)) {
      expect(
        dictionaries.en.console.catalog.validation[
          suffix as keyof typeof dictionaries.en.console.catalog.validation
        ],
      ).toBeTruthy();
      expect(
        dictionaries.ne.console.catalog.validation[
          suffix as keyof typeof dictionaries.ne.console.catalog.validation
        ],
      ).toBeTruthy();
    }
    for (const suffix of Object.values(INVENTORY_SERVER_RULE_KEYS)) {
      expect(
        dictionaries.en.console.inventory.validation[
          suffix as keyof typeof dictionaries.en.console.inventory.validation
        ],
      ).toBeTruthy();
      expect(
        dictionaries.ne.console.inventory.validation[
          suffix as keyof typeof dictionaries.ne.console.inventory.validation
        ],
      ).toBeTruthy();
    }
  });

  it('every movement reason (write + history) has en + ne labels', () => {
    for (const reason of INVENTORY_REASONS) {
      expect(dictionaries.en.console.inventory.reasons[reason]).toBeTruthy();
      expect(dictionaries.ne.console.inventory.reasons[reason]).toBeTruthy();
    }
    for (const status of ['available', 'depleted', 'expired', 'discarded'] as const) {
      expect(dictionaries.en.console.inventory.batches.statuses[status]).toBeTruthy();
      expect(dictionaries.ne.console.inventory.batches.statuses[status]).toBeTruthy();
    }
  });
});
