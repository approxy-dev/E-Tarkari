import type { ApiSchema } from '@etarkari/shared/api-types';
import {
  INVENTORY_REASONS,
  PRODUCT_UNITS,
  STORE_INVENTORY_REASONS,
  type BatchStatus,
  type InventoryReason,
  type ProductUnit,
  type StoreInventoryReason,
} from '@etarkari/shared/enums';
import { toAsciiDigits } from '@etarkari/shared/i18n';
import type { StoreMembershipRole } from './nav';
import { normalizeMoneyInput } from './store';

/**
 * Catalog + inventory logic (T9.03): the pure half of the product /
 * variant editors, the stock list, movement forms and batch receiving,
 * kept out of the components so validation mirrors the API rules
 * (T3.06 products, T3.07 variants, T3.08 inventory, T3.09 batches) and
 * is unit-tested without a DOM.
 *
 * Decisions recorded in phase9-notes §3, in short:
 *   - writes are owner/manager, plain staff read-only — the API's own
 *     rule for every catalog/inventory/batch write, mirrored exactly;
 *   - money and quantities are decimal strings end to end, compared by
 *     scaling to BigInt (paisa / milli-units) exactly like the API's
 *     variant-rules, never through a float;
 *   - movement forms take an unsigned amount plus the reason (and a
 *     direction for `adjustment`); the signed wire quantity is derived
 *     here, so the UI cannot offer a sign the API would refuse, and the
 *     reason list is `STORE_INVENTORY_REASONS` itself, not a copy;
 *   - product `attributes` are not edited in the console yet and are
 *     preserved by omission on PATCH (the API replaces wholesale only
 *     when the field is sent).
 */

export type Product = ApiSchema<'ProductResponse'>;
export type Variant = ApiSchema<'VariantResponse'>;
export type CategoryTreeNode = ApiSchema<'CategoryTreeNode'>;
export type InventoryItem = ApiSchema<'InventoryItemResponse'>;
export type Movement = ApiSchema<'MovementResponse'>;
export type Batch = ApiSchema<'BatchResponse'>;
export type NearExpiryBatch = ApiSchema<'NearExpiryItemResponse'>;
export type CreateProductBody = ApiSchema<'CreateProductBody'>;
export type UpdateProductBody = ApiSchema<'UpdateProductBody'>;
export type CreateVariantBody = ApiSchema<'CreateVariantBody'>;
export type UpdateVariantBody = ApiSchema<'UpdateVariantBody'>;
export type CreateMovementBody = ApiSchema<'CreateMovementBody'>;
export type CreateBatchBody = ApiSchema<'CreateBatchBody'>;
export type UpdateBatchBody = ApiSchema<'UpdateBatchBody'>;

export { INVENTORY_REASONS, PRODUCT_UNITS, STORE_INVENTORY_REASONS };
export type { BatchStatus, InventoryReason, ProductUnit, StoreInventoryReason };

export const MAX_EXTRA_PRODUCT_IMAGES = 8;

// ---- permissions (mirror the API; hiding is UX, the API re-checks) ----

/**
 * Every catalog/inventory write (product/variant CRUD, movements,
 * threshold, batches) is admin/owner/manager in the API; plain staff
 * get 403. The console's catalog/inventory sections are store sections
 * (admin reaches a store through Stores, T9.07), so inside them the
 * write standing is owner/manager and plain staff are read-only.
 */
export function canWriteCatalog(membership: StoreMembershipRole | null): boolean {
  return membership === 'owner' || membership === 'manager';
}

// ---- decimal strings (never a float) ---------------------------------------

/**
 * Normalises a typed quantity to the API's 3-decimal string shape
 * (`"2.500"`), or null when it is not one. String arithmetic only:
 * Devanagari digits are folded, at most three decimal places are
 * padded, and anything else (signs, commas, 4+ places, more integer
 * digits than the column holds) is refused rather than rounded.
 * `maxIntegerDigits` is the column width: 7 for variant quantities
 * (NUMERIC(10,3)), 9 for stock quantities (NUMERIC(12,3)).
 */
export function normalizeQuantityInput(raw: string, maxIntegerDigits: number): string | null {
  const value = toAsciiDigits(raw).trim();
  const match = new RegExp(`^(\\d{1,${maxIntegerDigits}})(?:\\.(\\d{1,3}))?$`).exec(value);
  if (match === null) return null;
  const whole = (match[1] as string).replace(/^0+(?=\d)/, '');
  const fraction = (match[2] ?? '').padEnd(3, '0');
  return `${whole}.${fraction}`;
}

/** Variant quantity fields are NUMERIC(10,3): at most 7 integer digits. */
export function normalizeVariantQuantity(raw: string): string | null {
  return normalizeQuantityInput(raw, 7);
}

/** Stock/batch/threshold quantities are NUMERIC(12,3): 9 integer digits. */
export function normalizeStockQuantity(raw: string): string | null {
  return normalizeQuantityInput(raw, 9);
}

/** Scales a canonical decimal string to BigInt milli-units. `"2.500"` → `2500n`. */
export function quantityToMilli(value: string): bigint {
  const negative = value.startsWith('-');
  const [intPart = '0', fracPart = ''] = (negative ? value.slice(1) : value).split('.');
  const milli = BigInt(intPart) * 1000n + BigInt(fracPart.padEnd(3, '0') || '0');
  return negative ? -milli : milli;
}

/** Scales a canonical money string to BigInt paisa. `"55.10"` → `5510n`. */
export function moneyToPaisa(value: string): bigint {
  const [intPart = '0', fracPart = ''] = value.split('.');
  return BigInt(intPart) * 100n + BigInt(fracPart.padEnd(2, '0') || '0');
}

function isPositiveQuantity(normalized: string | null): boolean {
  return normalized !== null && quantityToMilli(normalized) > 0n;
}

function integerInRange(raw: string, min: number, max: number): number | null {
  const value = toAsciiDigits(raw).trim();
  if (!/^\d{1,10}$/.test(value)) return null;
  const parsed = Number(value);
  return parsed >= min && parsed <= max ? parsed : null;
}

function optionalTextError(value: string, max: number): string | null {
  return value.trim().length > max ? 'tooLong' : null;
}

// ---- categories --------------------------------------------------------------

export interface FlatCategory {
  id: string;
  nameEn: string;
  nameNe: string;
  depth: number;
}

/** Depth-first flattening of the public category tree for a `<select>`. */
export function flattenCategories(nodes: readonly CategoryTreeNode[], depth = 0): FlatCategory[] {
  const flat: FlatCategory[] = [];
  for (const node of nodes) {
    flat.push({ id: node.id, nameEn: node.nameEn, nameNe: node.nameNe, depth });
    flat.push(...flattenCategories(node.children, depth + 1));
  }
  return flat;
}

// ---- products ------------------------------------------------------------------

export interface ProductImageDraft {
  /** Own uploaded photo key, or null when a system default is chosen. */
  fileKey: string | null;
  /** System default-image slug, or null when an own photo is chosen. */
  defaultImage?: string | null;
  /** Preview URL (local object URL after upload, API URL when loaded). */
  url: string | null;
}

export interface ProductDraft {
  nameEn: string;
  nameNe: string;
  /** Empty string means uncategorized. */
  categoryId: string;
  baseUnit: ProductUnit;
  descriptionEn: string;
  descriptionNe: string;
  searchKeywords: string;
  origin: string;
  isOrganic: boolean;
  isPerishable: boolean;
  isRefundable: boolean;
  isReturnable: boolean;
  shelfLifeDays: string;
  returnWindowHours: string;
  storageNoteEn: string;
  storageNoteNe: string;
  returnPolicyNoteEn: string;
  returnPolicyNoteNe: string;
  sortOrder: string;
  isActive: boolean;
  image: ProductImageDraft | null;
  extraImages: ProductImageDraft[];
}

export function emptyProductDraft(): ProductDraft {
  return {
    nameEn: '',
    nameNe: '',
    categoryId: '',
    baseUnit: 'kg',
    descriptionEn: '',
    descriptionNe: '',
    searchKeywords: '',
    origin: '',
    isOrganic: false,
    isPerishable: true,
    isRefundable: true,
    isReturnable: false,
    shelfLifeDays: '',
    returnWindowHours: '24',
    storageNoteEn: '',
    storageNoteNe: '',
    returnPolicyNoteEn: '',
    returnPolicyNoteNe: '',
    sortOrder: '',
    isActive: true,
    image: null,
    extraImages: [],
  };
}

export function productDraftFrom(product: Product): ProductDraft {
  return {
    nameEn: product.nameEn,
    nameNe: product.nameNe,
    categoryId: product.categoryId ?? '',
    baseUnit: product.baseUnit,
    descriptionEn: product.descriptionEn ?? '',
    descriptionNe: product.descriptionNe ?? '',
    searchKeywords: product.searchKeywords ?? '',
    origin: product.origin ?? '',
    isOrganic: product.isOrganic,
    isPerishable: product.isPerishable,
    isRefundable: product.isRefundable,
    isReturnable: product.isReturnable,
    shelfLifeDays: product.shelfLifeDays === null ? '' : String(product.shelfLifeDays),
    returnWindowHours: String(product.returnWindowHours),
    storageNoteEn: product.storageNoteEn ?? '',
    storageNoteNe: product.storageNoteNe ?? '',
    returnPolicyNoteEn: product.returnPolicyNoteEn ?? '',
    returnPolicyNoteNe: product.returnPolicyNoteNe ?? '',
    sortOrder: String(product.sortOrder),
    isActive: product.isActive,
    image:
      product.defaultImage !== null
        ? { fileKey: null, defaultImage: product.defaultImage, url: product.imageUrl }
        : product.imageFileKey === null
          ? null
          : { fileKey: product.imageFileKey, url: product.imageUrl },
    extraImages: product.extraImages
      .filter((image) => image.fileKey !== null)
      .map((image) => ({ fileKey: image.fileKey as string, url: image.url })),
  };
}

/** Field → dictionary suffix under `console.catalog.validation.*`. */
export type ProductFieldErrors = Partial<Record<keyof ProductDraft, string>>;

/** Mirrors the T3.06 product schemas (lengths, claim window, image cap). */
export function validateProductDraft(draft: ProductDraft): ProductFieldErrors {
  const errors: ProductFieldErrors = {};
  if (draft.nameEn.trim() === '') errors.nameEn = 'required';
  else if (draft.nameEn.trim().length > 255) errors.nameEn = 'tooLong';
  if (draft.nameNe.trim() === '') errors.nameNe = 'required';
  else if (draft.nameNe.trim().length > 255) errors.nameNe = 'tooLong';
  const textFields: Array<[keyof ProductDraft, number]> = [
    ['descriptionEn', 5000],
    ['descriptionNe', 5000],
    ['searchKeywords', 500],
    ['origin', 100],
    ['storageNoteEn', 2000],
    ['storageNoteNe', 2000],
    ['returnPolicyNoteEn', 2000],
    ['returnPolicyNoteNe', 2000],
  ];
  for (const [field, max] of textFields) {
    const error = optionalTextError(draft[field] as string, max);
    if (error !== null) errors[field] = error;
  }
  if (draft.shelfLifeDays.trim() !== '' && integerInRange(draft.shelfLifeDays, 0, 3650) === null) {
    errors.shelfLifeDays = 'shelfLifeRange';
  }
  const windowHours = integerInRange(draft.returnWindowHours, 0, 8760);
  if (windowHours === null) {
    errors.returnWindowHours = 'returnWindowRange';
  } else if (windowHours === 0 && (draft.isReturnable || draft.isRefundable)) {
    // The schema's chk_claim_window: a claimable product needs a window.
    errors.returnWindowHours = 'returnWindowRequired';
  }
  if (draft.sortOrder.trim() !== '' && integerInRange(draft.sortOrder, 0, 100_000) === null) {
    errors.sortOrder = 'sortOrderRange';
  }
  if (draft.extraImages.length > MAX_EXTRA_PRODUCT_IMAGES) {
    errors.extraImages = 'tooManyImages';
  } else {
    const keys = draft.extraImages.map((image) => image.fileKey);
    if (new Set(keys).size !== keys.length || keys.includes(draft.image?.fileKey ?? '')) {
      errors.extraImages = 'duplicateImage';
    }
  }
  return errors;
}

function optionalTrimmed(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function productBodyFields(draft: ProductDraft) {
  return {
    categoryId: draft.categoryId === '' ? null : draft.categoryId,
    nameEn: draft.nameEn.trim(),
    nameNe: draft.nameNe.trim(),
    descriptionEn: optionalTrimmed(draft.descriptionEn),
    descriptionNe: optionalTrimmed(draft.descriptionNe),
    searchKeywords: optionalTrimmed(draft.searchKeywords),
    imageFileKey: draft.image?.fileKey ?? null,
    defaultImage: draft.image?.defaultImage ?? null,
    extraImageFileKeys: draft.extraImages
      .map((image) => image.fileKey)
      .filter((key): key is string => key !== null),
    isOrganic: draft.isOrganic,
    origin: optionalTrimmed(draft.origin),
    isPerishable: draft.isPerishable,
    shelfLifeDays:
      draft.shelfLifeDays.trim() === '' ? null : integerInRange(draft.shelfLifeDays, 0, 3650),
    storageNoteEn: optionalTrimmed(draft.storageNoteEn),
    storageNoteNe: optionalTrimmed(draft.storageNoteNe),
    isReturnable: draft.isReturnable,
    isRefundable: draft.isRefundable,
    returnWindowHours: integerInRange(draft.returnWindowHours, 0, 8760) as number,
    returnPolicyNoteEn: optionalTrimmed(draft.returnPolicyNoteEn),
    returnPolicyNoteNe: optionalTrimmed(draft.returnPolicyNoteNe),
    isActive: draft.isActive,
  };
}

/** Create body from a validated draft (`baseUnit` only exists here). */
export function buildCreateProductBody(draft: ProductDraft): CreateProductBody {
  const sortOrder =
    draft.sortOrder.trim() === '' ? undefined : integerInRange(draft.sortOrder, 0, 100_000);
  return {
    ...productBodyFields(draft),
    baseUnit: draft.baseUnit,
    ...(sortOrder === undefined || sortOrder === null ? {} : { sortOrder }),
  };
}

/**
 * Update body from a validated draft. `baseUnit` is immutable and not
 * accepted by PATCH; `attributes` are omitted so they survive the edit
 * untouched (see the module note).
 */
export function buildUpdateProductBody(draft: ProductDraft): UpdateProductBody {
  const sortOrder =
    draft.sortOrder.trim() === '' ? undefined : integerInRange(draft.sortOrder, 0, 100_000);
  return {
    ...productBodyFields(draft),
    ...(sortOrder === undefined || sortOrder === null ? {} : { sortOrder }),
  };
}

// ---- variants ------------------------------------------------------------------

export interface VariantDraft {
  nameEn: string;
  nameNe: string;
  unit: ProductUnit;
  baseQty: string;
  price: string;
  mrp: string;
  allowFractional: boolean;
  minOrderQty: string;
  qtyStep: string;
  maxOrderQty: string;
  sku: string;
  barcode: string;
  weightGrams: string;
  isActive: boolean;
}

export function emptyVariantDraft(baseUnit: ProductUnit): VariantDraft {
  return {
    nameEn: '',
    nameNe: '',
    unit: baseUnit,
    baseQty: '1',
    price: '',
    mrp: '',
    allowFractional: false,
    minOrderQty: '1',
    qtyStep: '1',
    maxOrderQty: '',
    sku: '',
    barcode: '',
    weightGrams: '',
    isActive: true,
  };
}

export function variantDraftFrom(variant: Variant): VariantDraft {
  return {
    nameEn: variant.nameEn,
    nameNe: variant.nameNe,
    unit: variant.unit,
    baseQty: variant.baseQty,
    price: variant.price,
    mrp: variant.mrp ?? '',
    allowFractional: variant.allowFractional,
    minOrderQty: variant.minOrderQty,
    qtyStep: variant.qtyStep,
    maxOrderQty: variant.maxOrderQty ?? '',
    sku: variant.sku ?? '',
    barcode: variant.barcode ?? '',
    weightGrams: variant.weightGrams === null ? '' : String(variant.weightGrams),
    isActive: variant.isActive,
  };
}

/**
 * Which sold units may draw on which stock unit — a faithful copy of
 * the API's variant-rules compatibility table, so the unit select only
 * offers combinations the API accepts (it still re-checks).
 */
const COMPATIBLE_UNITS: Record<ProductUnit, readonly ProductUnit[]> = {
  kg: ['kg', 'g', 'bunch', 'pack'],
  g: ['kg', 'g', 'bunch', 'pack'],
  piece: ['piece', 'dozen', 'pack'],
  dozen: ['dozen', 'pack'],
  bunch: ['bunch', 'pack'],
  litre: ['litre', 'pack'],
  pack: ['pack'],
};

export function compatibleVariantUnits(baseUnit: ProductUnit): readonly ProductUnit[] {
  return COMPATIBLE_UNITS[baseUnit];
}

/**
 * The exact `baseQty` a cross-unit variant must carry, in milli-units
 * of base per sold unit, or null when `baseQty` is a free choice
 * (same unit, pack, bunch). 1 piece of dozen stock is refused by the
 * API outright (1/12 is not representable), so `piece` is absent from
 * the dozen compatibility list above.
 */
const EXACT_BASE_QTY_MILLI: Partial<Record<string, bigint>> = {
  'kg:g': 1n,
  'g:kg': 1_000_000n,
  'piece:dozen': 12_000n,
};

export function exactBaseQty(baseUnit: ProductUnit, unit: ProductUnit): string | null {
  const milli = EXACT_BASE_QTY_MILLI[`${baseUnit}:${unit}`];
  if (milli === undefined) return null;
  const whole = milli / 1000n;
  const fraction = (milli % 1000n).toString().padStart(3, '0');
  return `${whole}.${fraction}`;
}

const CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

/** Field → dictionary suffix under `console.catalog.validation.*`. */
export type VariantFieldErrors = Partial<Record<keyof VariantDraft, string>>;

/** Mirrors the T3.07 variant schemas + variant-rules merged-state checks. */
export function validateVariantDraft(
  draft: VariantDraft,
  baseUnit: ProductUnit,
): VariantFieldErrors {
  const errors: VariantFieldErrors = {};
  if (draft.nameEn.trim() === '') errors.nameEn = 'required';
  else if (draft.nameEn.trim().length > 100) errors.nameEn = 'tooLong';
  if (draft.nameNe.trim() === '') errors.nameNe = 'required';
  else if (draft.nameNe.trim().length > 100) errors.nameNe = 'tooLong';

  if (!COMPATIBLE_UNITS[baseUnit].includes(draft.unit)) {
    errors.unit = 'unitIncompatible';
  }

  const baseQty = normalizeVariantQuantity(draft.baseQty);
  if (!isPositiveQuantity(baseQty)) {
    errors.baseQty = 'quantityPositive';
  } else {
    const exact = exactBaseQty(baseUnit, draft.unit);
    if (exact !== null && baseQty !== exact) errors.baseQty = 'baseQtyConversion';
  }

  const price = normalizeMoneyInput(draft.price);
  if (price === null || moneyToPaisa(price) <= 0n) {
    errors.price = 'pricePositive';
  }
  if (draft.mrp.trim() !== '') {
    const mrp = normalizeMoneyInput(draft.mrp);
    if (mrp === null) errors.mrp = 'moneyInvalid';
    else if (price !== null && moneyToPaisa(mrp) < moneyToPaisa(price)) {
      errors.mrp = 'mrpBelowPrice';
    }
  }

  const min = normalizeVariantQuantity(draft.minOrderQty);
  const step = normalizeVariantQuantity(draft.qtyStep);
  const max = draft.maxOrderQty.trim() === '' ? null : normalizeVariantQuantity(draft.maxOrderQty);
  if (!isPositiveQuantity(min)) errors.minOrderQty = 'quantityPositive';
  if (!isPositiveQuantity(step)) errors.qtyStep = 'quantityPositive';
  if (draft.maxOrderQty.trim() !== '' && max === null) {
    errors.maxOrderQty = 'quantityInvalid';
  } else if (max !== null && min !== null && quantityToMilli(max) < quantityToMilli(min)) {
    errors.maxOrderQty = 'maxBelowMin';
  }
  if (!draft.allowFractional) {
    const whole = (value: string | null) => value === null || quantityToMilli(value) % 1000n === 0n;
    if (errors.minOrderQty === undefined && !whole(min)) errors.minOrderQty = 'wholeOnly';
    if (errors.qtyStep === undefined && !whole(step)) errors.qtyStep = 'wholeOnly';
    if (errors.maxOrderQty === undefined && !whole(max)) errors.maxOrderQty = 'wholeOnly';
  }
  if (
    errors.minOrderQty === undefined &&
    min !== null &&
    step !== null &&
    quantityToMilli(step) > 0n &&
    quantityToMilli(min) % quantityToMilli(step) !== 0n
  ) {
    errors.minOrderQty = 'minNotMultipleOfStep';
  }

  if (
    draft.sku.trim() !== '' &&
    (draft.sku.trim().length > 100 || !CODE_PATTERN.test(draft.sku.trim()))
  ) {
    errors.sku = 'codeFormat';
  }
  if (
    draft.barcode.trim() !== '' &&
    (draft.barcode.trim().length > 100 || !CODE_PATTERN.test(draft.barcode.trim()))
  ) {
    errors.barcode = 'codeFormat';
  }
  if (draft.weightGrams.trim() !== '' && integerInRange(draft.weightGrams, 1, 1_000_000) === null) {
    errors.weightGrams = 'weightRange';
  }
  return errors;
}

function variantBodyFields(draft: VariantDraft) {
  return {
    nameEn: draft.nameEn.trim(),
    nameNe: draft.nameNe.trim(),
    unit: draft.unit,
    baseQty: normalizeVariantQuantity(draft.baseQty) as string,
    price: normalizeMoneyInput(draft.price) as string,
    mrp: draft.mrp.trim() === '' ? null : normalizeMoneyInput(draft.mrp),
    allowFractional: draft.allowFractional,
    minOrderQty: normalizeVariantQuantity(draft.minOrderQty) as string,
    qtyStep: normalizeVariantQuantity(draft.qtyStep) as string,
    maxOrderQty:
      draft.maxOrderQty.trim() === '' ? null : normalizeVariantQuantity(draft.maxOrderQty),
    sku: optionalTrimmed(draft.sku),
    barcode: optionalTrimmed(draft.barcode),
    weightGrams:
      draft.weightGrams.trim() === '' ? null : integerInRange(draft.weightGrams, 1, 1_000_000),
    isActive: draft.isActive,
  };
}

/** Create body from a validated draft. */
export function buildCreateVariantBody(draft: VariantDraft): CreateVariantBody {
  return variantBodyFields(draft);
}

/** Update body from a validated draft (full-field PATCH; rules judge the merge). */
export function buildUpdateVariantBody(draft: VariantDraft): UpdateVariantBody {
  return variantBodyFields(draft);
}

// ---- inventory movements ---------------------------------------------------------

/**
 * The movement form's shape: an unsigned amount, the reason, and — for
 * `adjustment` only — which way the stocktake correction goes. The
 * signed wire quantity is derived by {@link buildMovementBody}, so a
 * sign the API would refuse (`chk_movement_sign`) is unrepresentable.
 */
export interface MovementDraft {
  productId: string;
  reason: StoreInventoryReason;
  /** Unsigned amount in the product's baseUnit, as typed. */
  amount: string;
  /** Adjustment direction; ignored for the other reasons. */
  direction: 'add' | 'remove';
  note: string;
}

export function emptyMovementDraft(productId = ''): MovementDraft {
  return { productId, reason: 'restock', amount: '', direction: 'add', note: '' };
}

export function isStoreInventoryReason(value: string): value is StoreInventoryReason {
  return (STORE_INVENTORY_REASONS as readonly string[]).includes(value);
}

/** Field → dictionary suffix under `console.inventory.validation.*`. */
export type MovementFieldErrors = Partial<Record<keyof MovementDraft, string>>;

export function validateMovementDraft(draft: MovementDraft): MovementFieldErrors {
  const errors: MovementFieldErrors = {};
  if (draft.productId === '') errors.productId = 'required';
  if (!isStoreInventoryReason(draft.reason)) errors.reason = 'reasonNotAllowed';
  const amount = normalizeStockQuantity(draft.amount);
  if (!isPositiveQuantity(amount)) errors.amount = 'quantityPositive';
  if (draft.note.trim().length > 500) errors.note = 'tooLong';
  return errors;
}

/** Signed wire body from a validated draft: spoilage (and a removing adjustment) negate. */
export function buildMovementBody(draft: MovementDraft): CreateMovementBody {
  const amount = normalizeStockQuantity(draft.amount) as string;
  const negative =
    draft.reason === 'spoilage' || (draft.reason === 'adjustment' && draft.direction === 'remove');
  const note = draft.note.trim();
  return {
    productId: draft.productId,
    reason: draft.reason,
    quantity: negative ? `-${amount}` : amount,
    ...(note === '' ? {} : { note }),
  };
}

// ---- low stock -------------------------------------------------------------------

/**
 * The schema's low-stock definition, mirrored for highlighting and
 * tests: a positive threshold and on-hand at or below it. The API's
 * `lowStock` flag is authoritative in the list; this exists so the
 * threshold editor can preview the state before saving.
 */
export function isLowStock(quantityOnHand: string, lowStockThreshold: string): boolean {
  const threshold = quantityToMilli(lowStockThreshold);
  return threshold > 0n && quantityToMilli(quantityOnHand) <= threshold;
}

export function validateThresholdInput(raw: string): string | null {
  return normalizeStockQuantity(raw);
}

// ---- batches -----------------------------------------------------------------------

export interface BatchDraft {
  productId: string;
  quantity: string;
  remainingQty: string;
  costPrice: string;
  supplierName: string;
  batchNumber: string;
  harvestDate: string;
  expiryDate: string;
  status: BatchStatus;
}

export function emptyBatchDraft(productId = ''): BatchDraft {
  return {
    productId,
    quantity: '',
    remainingQty: '',
    costPrice: '',
    supplierName: '',
    batchNumber: '',
    harvestDate: '',
    expiryDate: '',
    status: 'available',
  };
}

export function batchDraftFrom(batch: Batch): BatchDraft {
  return {
    productId: batch.productId,
    quantity: batch.quantity,
    remainingQty: batch.remainingQty,
    costPrice: batch.costPrice ?? '',
    supplierName: batch.supplierName ?? '',
    batchNumber: batch.batchNumber ?? '',
    harvestDate: batch.harvestDate ?? '',
    expiryDate: batch.expiryDate ?? '',
    status: batch.status,
  };
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar date in `YYYY-MM-DD` shape (the API's date rule). */
export function isCalendarDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number) as [number, number, number];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

/** Whole days from `today` (YYYY-MM-DD) to `date`; negative when past. */
export function daysUntil(date: string, today: string): number {
  const toUtc = (value: string) => {
    const [year, month, day] = value.split('-').map(Number) as [number, number, number];
    return Date.UTC(year, month - 1, day);
  };
  return Math.round((toUtc(date) - toUtc(today)) / 86_400_000);
}

export type ExpiryState = 'overdue' | 'today' | 'soon' | 'later' | 'undated';

/** Near-expiry highlighting state for a batch expiring on `expiryDate`. */
export function expiryState(expiryDate: string | null, today: string): ExpiryState {
  if (expiryDate === null) return 'undated';
  const days = daysUntil(expiryDate, today);
  if (days < 0) return 'overdue';
  if (days === 0) return 'today';
  if (days <= 3) return 'soon';
  return 'later';
}

/** Today in Asia/Kathmandu as YYYY-MM-DD (the API's expiry day boundary). */
export function kathmanduToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kathmandu',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Field → dictionary suffix under `console.inventory.validation.*`. */
export type BatchFieldErrors = Partial<Record<keyof BatchDraft, string>>;

/**
 * Mirrors the T3.09 batch rules the form can judge: quantity above
 * zero, remainder within `0..quantity`, cost a money string, dates
 * real with expiry not before harvest, and the status/remainder
 * coherence (`available` needs a positive remainder, `depleted`
 * needs zero). "Available but already past expiry" is judged against
 * the Kathmandu day, like the API.
 */
export function validateBatchDraft(
  draft: BatchDraft,
  mode: 'create' | 'edit',
  today: string = kathmanduToday(),
): BatchFieldErrors {
  const errors: BatchFieldErrors = {};
  if (draft.productId === '') errors.productId = 'required';
  const quantity = normalizeStockQuantity(draft.quantity);
  if (!isPositiveQuantity(quantity)) errors.quantity = 'quantityPositive';
  const remaining =
    draft.remainingQty.trim() === '' ? null : normalizeStockQuantity(draft.remainingQty);
  if (draft.remainingQty.trim() !== '' && remaining === null) {
    errors.remainingQty = 'quantityInvalid';
  } else if (
    remaining !== null &&
    quantity !== null &&
    quantityToMilli(remaining) > quantityToMilli(quantity)
  ) {
    errors.remainingQty = 'remainingAboveQuantity';
  }
  if (draft.costPrice.trim() !== '' && normalizeMoneyInput(draft.costPrice) === null) {
    errors.costPrice = 'moneyInvalid';
  }
  if (draft.supplierName.trim().length > 255) errors.supplierName = 'tooLong';
  if (draft.batchNumber.trim().length > 100) errors.batchNumber = 'tooLong';
  const harvest = draft.harvestDate.trim();
  const expiry = draft.expiryDate.trim();
  if (harvest !== '' && !isCalendarDate(harvest)) errors.harvestDate = 'dateInvalid';
  if (expiry !== '' && !isCalendarDate(expiry)) errors.expiryDate = 'dateInvalid';
  if (
    errors.harvestDate === undefined &&
    errors.expiryDate === undefined &&
    harvest !== '' &&
    expiry !== '' &&
    expiry < harvest
  ) {
    errors.expiryDate = 'expiryBeforeHarvest';
  }
  if (mode === 'create' && draft.status !== 'available' && draft.status !== 'expired') {
    errors.status = 'statusCreateOnly';
  }
  const effectiveRemaining = remaining ?? quantity;
  if (draft.status === 'available') {
    if (effectiveRemaining !== null && quantityToMilli(effectiveRemaining) <= 0n) {
      errors.remainingQty = 'remainingRequiredForAvailable';
    }
    if (errors.expiryDate === undefined && expiry !== '' && expiry < today) {
      errors.expiryDate = 'expiryPastForAvailable';
    }
  }
  if (
    draft.status === 'depleted' &&
    effectiveRemaining !== null &&
    quantityToMilli(effectiveRemaining) !== 0n
  ) {
    errors.remainingQty = 'remainingZeroForDepleted';
  }
  return errors;
}

function batchBodyFields(draft: BatchDraft) {
  return {
    batchNumber: optionalTrimmed(draft.batchNumber),
    quantity: normalizeStockQuantity(draft.quantity) as string,
    ...(draft.remainingQty.trim() === ''
      ? {}
      : { remainingQty: normalizeStockQuantity(draft.remainingQty) as string }),
    costPrice: draft.costPrice.trim() === '' ? null : normalizeMoneyInput(draft.costPrice),
    harvestDate: draft.harvestDate.trim() === '' ? null : draft.harvestDate.trim(),
    expiryDate: draft.expiryDate.trim() === '' ? null : draft.expiryDate.trim(),
    supplierName: optionalTrimmed(draft.supplierName),
  };
}

/** Create body from a validated draft (status is available/expired only). */
export function buildCreateBatchBody(draft: BatchDraft): CreateBatchBody {
  return {
    ...batchBodyFields(draft),
    status: draft.status === 'expired' ? 'expired' : 'available',
  };
}

/** Update body from a validated draft. */
export function buildUpdateBatchBody(draft: BatchDraft): UpdateBatchBody {
  return { ...batchBodyFields(draft), status: draft.status };
}

// ---- server validation rules → dictionary suffixes ---------------------------

/**
 * API validation rule names (the envelope's `params.fields[].rule`)
 * mapped to `console.catalog.validation.*` suffixes, so a server 422
 * lands on the field that caused it, not only in the banner. Rules
 * with no entry still show in the banner via `errors.<CODE>`.
 */
export const CATALOG_SERVER_RULE_KEYS: Record<string, string> = {
  required: 'required',
  too_big: 'tooLong',
  too_small: 'required',
  duplicate_image: 'duplicateImage',
  unknown_default_image: 'unknownDefaultImage',
  conflicting_image: 'conflictingImage',
  too_many_attributes: 'tooLong',
  category_not_found: 'required',
  category_inactive: 'required',
  claim_window_required: 'returnWindowRequired',
  money_format: 'moneyInvalid',
  invalid_format: 'quantityInvalid',
  must_be_positive: 'quantityPositive',
  mrp_below_price: 'mrpBelowPrice',
  max_below_min: 'maxBelowMin',
  whole_only: 'wholeOnly',
  min_not_multiple_of_step: 'minNotMultipleOfStep',
  unit_incompatible_with_base_unit: 'unitIncompatible',
  base_qty_must_match_unit_conversion: 'baseQtyConversion',
};

/** Same mapping for `console.inventory.validation.*` (movements + batches). */
export const INVENTORY_SERVER_RULE_KEYS: Record<string, string> = {
  required: 'required',
  too_big: 'tooLong',
  invalid_format: 'quantityInvalid',
  must_be_positive: 'quantityPositive',
  must_not_be_zero: 'quantityPositive',
  must_be_positive_for_reason: 'quantityPositive',
  must_be_negative_for_reason: 'quantityPositive',
  remaining_exceeds_quantity: 'remainingAboveQuantity',
  remaining_must_be_positive_when_available: 'remainingRequiredForAvailable',
  remaining_must_be_zero_when_depleted: 'remainingZeroForDepleted',
  expiry_before_harvest: 'expiryBeforeHarvest',
  expiry_in_past: 'expiryPastForAvailable',
  invalid_date: 'dateInvalid',
};
