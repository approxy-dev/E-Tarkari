import type { ApiSchema } from '@etarkari/shared/api-types';
import { localizeDigits } from '@etarkari/shared/i18n';
import { formatCardMoney, localizedName } from './discovery';
import { localePath, type Locale, type Translator } from './i18n';
import type { SessionStatus } from './auth';

/**
 * Store catalog + product detail logic (T8.04): the pure decisions
 * behind the store page, product cards and the product page, kept
 * out of components so they are unit-testable without a DOM.
 *
 * Money and quantities are decimal strings end to end. Stepper
 * arithmetic scales them to BigInt milli-units (quantities are
 * NUMERIC(10,3)) and paisa (money NUMERIC(12,2)) — no float ever
 * touches a quantity a customer will be charged for, so 0.25 kg
 * steps cannot drift into 0.7500000001. The variant rules mirror
 * the DB: order quantities are multiples of `qtyStep` anchored at
 * zero (`fill_order_item`), `minOrderQty` is itself a step
 * multiple (variant-rules), `maxOrderQty` is a cap that need not
 * be, and `availableUnits` arrives already rounded down to the
 * step grid by `v_variant_stock`. The stepper therefore caps at
 * the largest step multiple that is ≤ max and ≤ available.
 */
export type PublicStoreDetail = ApiSchema<'PublicStoreDetail'>;
export type CatalogProduct = ApiSchema<'CatalogProduct'>;
export type CatalogVariant = ApiSchema<'CatalogVariant'>;
export type PublicProductDetail = ApiSchema<'PublicProductDetail'>;
export type OfferSummary = ApiSchema<'OfferSummary'>;
export type PublicOffer = ApiSchema<'PublicOffer'>;
export type PublicOfferDetail = ApiSchema<'PublicOfferDetail'>;
export type DeliveryQuote = ApiSchema<'DeliveryQuoteResponse'>;

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuidSegment(segment: string): boolean {
  return UUID_SHAPE.test(segment);
}

/** Canonical product route under its store (T8.04 decision: page, not modal). */
export function productPath(locale: Locale, storeSlug: string, productId: string): string {
  return localePath(locale, `/stores/${storeSlug}/products/${productId}`);
}

// ---- decimal strings -------------------------------------------------------

const DECIMAL_SHAPE = /^(?:0|[1-9]\d*)(?:\.\d{1,3})?$/;

/** Decimal string → milli-units, or null when malformed (never a float). */
export function quantityToMilli(value: string): bigint | null {
  const trimmed = value.trim();
  if (!DECIMAL_SHAPE.test(trimmed)) return null;
  const [intPart = '0', fracPart = ''] = trimmed.split('.');
  return BigInt(intPart) * 1000n + BigInt(fracPart.padEnd(3, '0') || '0');
}

/** Milli-units → canonical decimal string, trailing zeros trimmed (`250n` → `0.25`). */
export function milliToQuantity(milli: bigint): string {
  const sign = milli < 0n ? '-' : '';
  const abs = milli < 0n ? -milli : milli;
  const intPart = abs / 1000n;
  const frac = (abs % 1000n).toString().padStart(3, '0').replace(/0+$/, '');
  return frac === '' ? `${sign}${intPart.toString()}` : `${sign}${intPart.toString()}.${frac}`;
}

/** Money string → paisa, or null when malformed. */
export function moneyToPaisa(value: string): bigint | null {
  const trimmed = value.trim();
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(trimmed)) return null;
  const [intPart = '0', fracPart = ''] = trimmed.split('.');
  return BigInt(intPart) * 100n + BigInt(fracPart.padEnd(2, '0') || '0');
}

/** Paisa → money string with exactly two decimals. */
export function paisaToMoney(paisa: bigint): string {
  const sign = paisa < 0n ? '-' : '';
  const abs = paisa < 0n ? -paisa : paisa;
  return `${sign}${(abs / 100n).toString()}.${(abs % 100n).toString().padStart(2, '0')}`;
}

// ---- quantity stepper --------------------------------------------------------

export interface StepperRule {
  allowFractional: boolean;
  minOrderQty: string;
  qtyStep: string;
  maxOrderQty: string | null;
  availableUnits: string;
}

export interface StepperState {
  /** Current quantity, canonical decimal string. */
  quantity: string;
  canDecrease: boolean;
  canIncrease: boolean;
  /** False when nothing orderable exists (out of stock / below the minimum). */
  orderable: boolean;
  /** Largest orderable quantity on the step grid, or null when none. */
  maxQuantity: string | null;
}

interface ParsedRule {
  min: bigint;
  step: bigint;
  cap: bigint;
}

function parseRule(rule: StepperRule): ParsedRule | null {
  const min = quantityToMilli(rule.minOrderQty);
  const step = quantityToMilli(rule.qtyStep);
  const available = quantityToMilli(rule.availableUnits);
  const max = rule.maxOrderQty === null ? null : quantityToMilli(rule.maxOrderQty);
  if (min === null || step === null || available === null || step <= 0n || min <= 0n) return null;
  if (rule.maxOrderQty !== null && max === null) return null;
  // Whole-only variants have whole min/step by DB rule; refuse to
  // invent fractional steps if a payload ever disagrees.
  if (!rule.allowFractional && (min % 1000n !== 0n || step % 1000n !== 0n)) return null;
  const ceiling = max === null || available < max ? available : max;
  // Largest step multiple ≤ ceiling (grid anchored at zero).
  const cap = (ceiling / step) * step;
  return { min, step, cap };
}

/** The quantity a variant starts at: its minimum, when orderable. */
export function initialQuantity(rule: StepperRule): string {
  const parsed = parseRule(rule);
  if (parsed === null) return rule.minOrderQty;
  return milliToQuantity(parsed.min);
}

function stateFor(parsed: ParsedRule | null, quantityMilli: bigint): StepperState {
  if (parsed === null || parsed.cap < parsed.min) {
    return {
      quantity: milliToQuantity(quantityMilli),
      canDecrease: false,
      canIncrease: false,
      orderable: false,
      maxQuantity: null,
    };
  }
  const clamped =
    quantityMilli < parsed.min
      ? parsed.min
      : quantityMilli > parsed.cap
        ? parsed.cap
        : // Snap an off-grid value down to the grid (never up: that
          // could cross the cap or the stock line).
          (quantityMilli / parsed.step) * parsed.step;
  const quantity = clamped < parsed.min ? parsed.min : clamped;
  return {
    quantity: milliToQuantity(quantity),
    canDecrease: quantity - parsed.step >= parsed.min,
    canIncrease: quantity + parsed.step <= parsed.cap,
    orderable: true,
    maxQuantity: milliToQuantity(parsed.cap),
  };
}

/** Judges a quantity against the rule, clamping onto the grid. */
export function stepperState(rule: StepperRule, quantity: string): StepperState {
  const parsed = parseRule(rule);
  const milli = quantityToMilli(quantity) ?? parsed?.min ?? 0n;
  return stateFor(parsed, milli);
}

/**
 * One step up/down. Returns the new canonical quantity, or the
 * current (clamped) one when the step would cross min/max/stock —
 * the stepper cannot go below the minimum or off-step, by
 * construction rather than by disabling buttons alone.
 */
export function stepQuantity(rule: StepperRule, quantity: string, direction: 1 | -1): string {
  const parsed = parseRule(rule);
  if (parsed === null) return quantity;
  const current = stateFor(parsed, quantityToMilli(quantity) ?? parsed.min);
  if (!current.orderable) return current.quantity;
  const milli = quantityToMilli(current.quantity) ?? parsed.min;
  const next = milli + BigInt(direction) * parsed.step;
  if (next < parsed.min || next > parsed.cap) return current.quantity;
  return milliToQuantity(next);
}

/**
 * Line total estimate: unit price × quantity, rounded half-up to
 * the paisa (the `order_items.line_total` arithmetic), as a money
 * string. Display only — the quote recomputes authoritatively,
 * and offers are summarized, never applied here.
 */
export function lineTotal(price: string, quantity: string): string | null {
  const paisa = moneyToPaisa(price);
  const milli = quantityToMilli(quantity);
  if (paisa === null || milli === null) return null;
  const product = paisa * milli;
  const rounded = (product + 500n) / 1000n;
  return paisaToMoney(rounded);
}

/**
 * Flash-deal-aware line total estimate (0032): the deal price covers
 * quantity up to the deal's remaining cap, the regular price the
 * rest — the same blend cart/checkout/order charge. Falls back to
 * the plain total without a live deal.
 */
export function dealLineTotal(
  variant: Pick<CatalogVariant, 'price' | 'regularPrice' | 'flashDeal'>,
  quantity: string,
): string | null {
  const deal = variant.flashDeal;
  if (deal === null) return lineTotal(variant.price, quantity);
  const qtyMilli = quantityToMilli(quantity);
  const regularPaisa = moneyToPaisa(variant.regularPrice);
  const dealPaisa = moneyToPaisa(deal.dealPrice);
  if (qtyMilli === null || regularPaisa === null || dealPaisa === null) return null;
  const remainingMilli =
    deal.stockRemaining === null ? qtyMilli : quantityToMilli(deal.stockRemaining);
  if (remainingMilli === null) return lineTotal(variant.price, quantity);
  const dealQty = remainingMilli < qtyMilli ? remainingMilli : qtyMilli;
  if (dealQty <= 0n) return lineTotal(variant.regularPrice, quantity);
  if (dealQty >= qtyMilli) return lineTotal(deal.dealPrice, quantity);
  const regularTotal = (regularPaisa * qtyMilli + 500n) / 1000n;
  const saving = ((regularPaisa - dealPaisa) * dealQty + 500n) / 1000n;
  return paisaToMoney(regularTotal - saving);
}

// ---- stock states ------------------------------------------------------------

/**
 * Display stock state for one variant. `low` is a display
 * heuristic only (the inventory low-stock threshold is in base
 * units and not exposed publicly): at most a few sold units left,
 * unit-aware so 2 kg reads low and 500 g does too. The exact
 * remaining quantity is printed beside it, so the label never
 * claims more than the number shows.
 */
export type StockState = 'in' | 'low' | 'out';

const LOW_STOCK_MILLI: Record<CatalogVariant['unit'], bigint> = {
  kg: 2000n,
  litre: 2000n,
  g: 500_000n,
  piece: 5000n,
  dozen: 5000n,
  bunch: 5000n,
  pack: 5000n,
};

export function variantStockState(variant: CatalogVariant): StockState {
  const available = quantityToMilli(variant.availableUnits);
  if (available === null || available <= 0n) return 'out';
  return available <= LOW_STOCK_MILLI[variant.unit] ? 'low' : 'in';
}

/** Product-level state: no variants is `unavailable`, distinct from sold out. */
export function productStockState(product: CatalogProduct): StockState | 'unavailable' {
  if (product.variants.length === 0) return 'unavailable';
  if (!product.inStock) return 'out';
  const selected = defaultVariant(product);
  return selected === null ? 'out' : variantStockState(selected);
}

/** The variant a card/detail starts on: first orderable, else first listed. */
export function defaultVariant(product: CatalogProduct): CatalogVariant | null {
  return (
    product.variants.find((variant) => variantStockState(variant) !== 'out') ??
    product.variants[0] ??
    null
  );
}

// ---- price / offer presentation ----------------------------------------------

/** Whole-percent MRP saving, floored; null when MRP does not beat price. */
export function mrpSavingPercent(price: string, mrp: string | null): number | null {
  if (mrp === null) return null;
  const pricePaisa = moneyToPaisa(price);
  const mrpPaisa = moneyToPaisa(mrp);
  if (pricePaisa === null || mrpPaisa === null || mrpPaisa <= pricePaisa || mrpPaisa === 0n) {
    return null;
  }
  const percent = Number(((mrpPaisa - pricePaisa) * 100n) / mrpPaisa);
  return percent > 0 ? percent : null;
}

/** Trim a percent decimal string for display (`10.00` → `10`, `12.50` → `12.5`). */
export function formatPercent(value: string, locale: Locale): string {
  const milli = quantityToMilli(value);
  const trimmed = milli === null ? value : milliToQuantity(milli);
  return localizeDigits(trimmed, locale === 'ne');
}

/** The discount half of an offer badge: `10% off` / `Rs 50 off` / free delivery. */
export function offerDiscountLabel(offer: OfferSummary, locale: Locale, t: Translator): string {
  switch (offer.discountType) {
    case 'percentage':
      return t('web.catalog.offerPercent', { percent: formatPercent(offer.discountValue, locale) });
    case 'fixed_amount':
      return t('web.catalog.offerFixed', {
        amount: formatCardMoney(offer.discountValue, locale),
      });
    case 'free_delivery':
      return t('web.catalog.offerFreeDelivery');
  }
}

/** Localised quantity + unit (`0.25 kg`, Devanagari digits in Nepali). */
export function formatQuantityLabel(
  quantity: string,
  unit: CatalogVariant['unit'],
  locale: Locale,
  t: Translator,
): string {
  const milli = quantityToMilli(quantity);
  const value = milli === null ? quantity : milliToQuantity(milli);
  return `${localizeDigits(value, locale === 'ne')} ${t(`units.${unit}`)}`;
}

// ---- catalog URL / query contract ----------------------------------------------

/**
 * The store page's URL contract: `?q=` (in-store trigram search)
 * and `?category=` (filter chips / deep links). A malformed
 * category id is ignored rather than sent to match nothing.
 */
export function parseCatalogSearchParams(params: {
  q?: string | string[];
  category?: string | string[];
}): { query: string; categoryId: string | null } {
  const first = (value: string | string[] | undefined): string =>
    (Array.isArray(value) ? value[0] : value)?.trim() ?? '';
  const category = first(params.category);
  return {
    query: first(params.q),
    categoryId: UUID_SHAPE.test(category) ? category : null,
  };
}

/** Query object for `GET /stores/{id}/catalog`; empty filters omitted. */
export function buildCatalogQuery(input: {
  query?: string;
  categoryId?: string | null;
  cursor?: string | null;
  limit?: number;
}): { query?: string; categoryId?: string; cursor?: string; limit?: number } {
  const query = input.query?.trim() ?? '';
  return {
    ...(query === '' ? {} : { query }),
    ...(input.categoryId ? { categoryId: input.categoryId } : {}),
    ...(input.cursor ? { cursor: input.cursor } : {}),
    ...(input.limit === undefined ? {} : { limit: input.limit }),
  };
}

// ---- favorite / cart gates ------------------------------------------------------

/**
 * What a favorite tap does, by session state: while the session
 * bootstraps the button is inert (never bounce a signed-in user
 * to login on a guess), anonymous goes to login with `next` back
 * to this page, authenticated toggles. The same gate shape serves
 * add-to-cart (`cartAction`).
 */
export type GatedAction = 'wait' | 'login' | 'act';

export function favoriteAction(status: SessionStatus): GatedAction {
  return status === 'loading' ? 'wait' : status === 'anonymous' ? 'login' : 'act';
}

export function cartAction(status: SessionStatus): GatedAction {
  // Guest browsing: anonymous adds go to the device-local guest
  // cart; login is asked only at checkout. Favorites stay
  // account-bound (they sync across devices), so they keep the
  // login gate above.
  return status === 'loading' ? 'wait' : 'act';
}

// ---- store header presentation ---------------------------------------------------

const DAY_KEYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/** `07:00–21:00` (digits localised), or the closed-day label. */
export function formatDayHours(
  intervals: Array<{ openTime: string; closeTime: string }>,
  locale: Locale,
  t: Translator,
): string {
  if (intervals.length === 0) return t('web.store.closedDay');
  return intervals
    .map(
      (interval) =>
        `${localizeDigits(interval.openTime, locale === 'ne')}–${localizeDigits(interval.closeTime, locale === 'ne')}`,
    )
    .join(', ');
}

export function dayName(dayOfWeek: number, t: Translator): string {
  return t(`web.store.days.${DAY_KEYS[dayOfWeek] ?? 'sunday'}`);
}

/**
 * Today's intervals in the store's own timezone. `now` is injected
 * so the weekday decision is testable; an unknown timezone falls
 * back to the viewer's day rather than throwing.
 */
export function todayIntervals(
  store: PublicStoreDetail,
  now: Date,
): Array<{ openTime: string; closeTime: string }> {
  let weekday: number;
  try {
    const name = new Intl.DateTimeFormat('en-US', {
      timeZone: store.timezone,
      weekday: 'short',
    }).format(now);
    weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(name);
    if (weekday < 0) weekday = now.getDay();
  } catch {
    weekday = now.getDay();
  }
  return store.hours.days.find((day) => day.dayOfWeek === weekday)?.intervals ?? [];
}

/** Bilingual product/store display name (re-exported for catalog call sites). */
export { localizedName };

/**
 * Nullable bilingual text (descriptions, notes, address): the
 * active locale's column, falling back to the other language
 * rather than blank when only one was written; '' when neither.
 */
/**
 * True when a variant name merely restates the per-unit price label
 * ("Per kg" beside "per kg", "प्रति केजी" beside "प्रति केजी"): the
 * product page prints the per-unit label with the price, so repeating
 * the variant name under it reads as a stutter. Comparison ignores
 * case, whitespace and abbreviation dots (NE "प्रति केजी" vs
 * "प्रति के.जी."); a name carrying anything more ("500 g
 * pack", "Per kg, organic") is real information and stays.
 */
export function variantNameDuplicatesUnit(variantName: string, perUnitLabel: string): boolean {
  const normalize = (value: string) => value.toLowerCase().replace(/[\s.]+/g, '');
  const name = normalize(variantName);
  return name !== '' && name === normalize(perUnitLabel);
}

export function localizedNullable(en: string | null, ne: string | null, locale: Locale): string {
  const preferred = locale === 'ne' ? ne : en;
  const fallback = locale === 'ne' ? en : ne;
  return preferred?.trim() ? preferred : (fallback ?? '');
}
