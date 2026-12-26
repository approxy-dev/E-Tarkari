import type { ApiSchema } from '@etarkari/shared/api-types';
import { toAsciiDigits } from '@etarkari/shared/i18n';
import { normalizePhoneInput } from './auth-flow';
import {
  formatCardMoney,
  milliToQuantity,
  moneyToPaisa,
  paisaToMoney,
  quantityToMilli,
} from './discovery';
import type { Locale, Translator } from './i18n';
import { parseManualPin } from './location';

/**
 * Cart + checkout logic (T10.04): the pure decisions behind the
 * cart tab and the checkout screen — the mobile counterpart of
 * web's T8.05 `cart.ts` + `checkout.ts`, with the same rules:
 * per-store carts rendered in API order, stepper targets PATCH will
 * accept, price-change acknowledgement by fingerprint, a fresh
 * server quote required before placing, and an idempotency key
 * bound to the exact order fingerprint so double-taps and retries
 * replay instead of double-ordering.
 *
 * Money and quantities stay decimal strings; comparisons go through
 * the BigInt paisa/milli helpers from `discovery.ts`. Every figure
 * shown is the server's (`subtotal`, `lineTotal`, quote totals) —
 * sums here only cross-check and compare, never replace a server
 * figure. The delivery code is deliberately absent: it exists only
 * in the placement 201 and lives in provider memory until the
 * confirmation screen has shown it (customer-provider.tsx).
 */

export type CartResponse = ApiSchema<'CartResponse'>;
export type CartListItem = ApiSchema<'CartListItem'>;
export type CartLine = ApiSchema<'CartItem'>;
export type CheckoutQuote = ApiSchema<'CheckoutQuoteResponse'>;
export type PlaceOrderResponse = ApiSchema<'PlaceOrderResponse'>;
export type Address = ApiSchema<'AddressResponse'>;
export type AppConfig = ApiSchema<'AppConfig'>;

export type PaymentMethod = 'cod' | 'wallet' | 'esewa' | 'khalti';

// ---- cart list ----------------------------------------------------------------

/** Carts with at least one line — what switchers and checkout offer. */
export function nonEmptyCarts(carts: readonly CartListItem[]): CartListItem[] {
  return carts.filter((cart) => cart.items.length > 0);
}

/** Badge count: distinct lines across every cart (never summed quantities). */
export function cartBadgeCount(carts: readonly CartListItem[]): number {
  return carts.reduce((sum, cart) => sum + cart.itemCount, 0);
}

/**
 * The cart a surface selects by default: the explicitly requested
 * store when it has a non-empty cart, else the most recently
 * active non-empty cart (API list order), else null.
 */
export function selectCart(
  carts: readonly CartListItem[],
  requestedStoreId: string | null | undefined,
): CartListItem | null {
  const usable = nonEmptyCarts(carts);
  if (requestedStoreId) {
    const requested = usable.find((cart) => cart.storeId === requestedStoreId);
    if (requested) return requested;
  }
  return usable[0] ?? null;
}

/**
 * Merges a mutation envelope (`POST/PATCH/DELETE /me/cart…` answers
 * the whole per-store cart, without the store summary) into the
 * list. The known store summary is kept; a cart whose store is not
 * in the list yet cannot be summarised locally, so the caller
 * refetches the list instead — signalled by returning null. A
 * cleared cart (`cart: null`) leaves the list; an
 * emptied-but-active cart stays, matching the API list.
 */
export function mergeCartResponse(
  carts: readonly CartListItem[],
  response: CartResponse,
): CartListItem[] | null {
  const existing = carts.find((cart) => cart.storeId === response.storeId);
  if (response.cart === null) {
    return carts.filter((cart) => cart.storeId !== response.storeId);
  }
  if (!existing) return null;
  const merged: CartListItem = { ...response, cart: response.cart, store: existing.store };
  return carts.map((cart) => (cart.storeId === response.storeId ? merged : cart));
}

// ---- line stepper ---------------------------------------------------------------

/**
 * Where one stepper tap on a cart line lands, or null when no valid
 * target exists in that direction (web `cartLineStep`, verbatim).
 * A cart line may no longer be orderable — stock drains after
 * adding, rules change, the product goes non-live — and PATCH
 * validates the *target* against min/max/step and stock, so
 * targets are chosen to be acceptable:
 *
 *   - increase: one step up, capped at the largest grid quantity
 *     ≤ max and ≤ available; a line below the minimum jumps to it;
 *   - decrease: one step down, never below the minimum; a line
 *     above available stock drops straight to the largest grid
 *     quantity the stock covers (one tap back to placeable); when
 *     stock covers less than the minimum there is no valid
 *     decrease — removal is the way out, and the UI says so.
 */
export interface CartLineStep {
  decreaseTo: string | null;
  increaseTo: string | null;
}

export function cartLineStep(line: CartLine): CartLineStep {
  const qty = quantityToMilli(line.quantity);
  const min = quantityToMilli(line.minOrderQty);
  const step = quantityToMilli(line.qtyStep);
  const available = quantityToMilli(line.availableUnits);
  const max = line.maxOrderQty === null ? null : quantityToMilli(line.maxOrderQty);
  if (qty === null || min === null || step === null || available === null || step <= 0n) {
    return { decreaseTo: null, increaseTo: null };
  }
  if (line.maxOrderQty !== null && max === null) return { decreaseTo: null, increaseTo: null };

  const ceiling = max === null || available < max ? available : max;
  const cap = (ceiling / step) * step;

  let increaseTo: string | null = null;
  if (qty < min) {
    increaseTo = cap >= min ? milliToQuantity(min) : null;
  } else if (qty + step <= cap) {
    increaseTo = milliToQuantity(qty + step);
  }

  let decreaseTo: string | null = null;
  if (qty > cap) {
    decreaseTo = cap >= min ? milliToQuantity(cap) : null;
  } else if (qty - step >= min) {
    decreaseTo = milliToQuantity(qty - step);
  }

  return { decreaseTo, increaseTo };
}

/** Why a cart line needs attention, from the server's own flags. */
export type CartLineWarning = 'unavailable' | 'stock-insufficient' | 'price-changed' | null;

export function cartLineWarning(line: CartLine): CartLineWarning {
  if (!line.inStock) return 'unavailable';
  if (!line.stockSufficient) return 'stock-insufficient';
  if (line.priceChanged) return 'price-changed';
  return null;
}

// ---- price changes --------------------------------------------------------------

/** Lines whose current price moved since they were added. */
export function priceChangedLines(cart: CartListItem): CartLine[] {
  return cart.items.filter((line) => line.priceChanged);
}

/**
 * Fingerprint of a cart's price changes. The snapshot
 * (`unitPriceAtAdd`) never refreshes server-side, so "accepting"
 * new prices is a client-side acknowledgement of exactly this
 * fingerprint — if a price moves again, checkout asks again. The
 * acknowledgement lives in memory only: a fresh app start
 * re-surfaces the change before placing.
 */
export function priceChangeFingerprint(cart: CartListItem): string {
  return priceChangedLines(cart)
    .map((line) => `${line.id}:${line.unitPriceAtAdd}->${line.currentUnitPrice}`)
    .sort()
    .join('|');
}

export function priceChangePending(cart: CartListItem, acknowledged: ReadonlySet<string>): boolean {
  const fingerprint = priceChangeFingerprint(cart);
  return fingerprint !== '' && !acknowledged.has(fingerprint);
}

// ---- money comparison (display only) --------------------------------------------

/** `a - b` as a money string, floored at `0.00`; null when malformed. */
export function moneyShortfall(a: string, b: string): string | null {
  const left = moneyToPaisa(a);
  const right = moneyToPaisa(b);
  if (left === null || right === null) return null;
  return paisaToMoney(left > right ? left - right : 0n);
}

/** Whether money string `a` covers `b` (wallet vs total, subtotal vs minimum). */
export function moneyCovers(a: string, b: string): boolean {
  const left = moneyToPaisa(a);
  const right = moneyToPaisa(b);
  return left !== null && right !== null && left >= right;
}

/** Whether a money string is exactly zero. */
export function moneyIsZero(a: string): boolean {
  return moneyToPaisa(a) === 0n;
}

/** Sum of the server line totals, for cross-checking the server subtotal. */
export function sumLineTotals(cart: CartListItem): string | null {
  let total = 0n;
  for (const line of cart.items) {
    const paisa = moneyToPaisa(line.lineTotal);
    if (paisa === null) return null;
    total += paisa;
  }
  return paisaToMoney(total);
}

// ---- quote inputs & freshness -----------------------------------------------------

/** Everything a quote depends on; a change makes the shown quote stale. */
export interface QuoteInputs {
  storeId: string;
  cartId: string;
  /** Cart contents fingerprint: variant quantities + current prices. */
  linesFingerprint: string;
  addressId: string | null;
  offerCode: string | null;
  scheduledFor: string | null;
}

export function linesFingerprint(cart: CartListItem): string {
  return cart.items
    .map((line) => `${line.variantId}:${line.quantity}@${line.currentUnitPrice}`)
    .sort()
    .join('|');
}

export function quoteInputsKey(inputs: QuoteInputs): string {
  return JSON.stringify([
    inputs.storeId,
    inputs.cartId,
    inputs.linesFingerprint,
    inputs.addressId,
    inputs.offerCode,
    inputs.scheduledFor,
  ]);
}

export type QuoteState =
  | { status: 'idle' }
  | { status: 'loading'; key: string; previous: CheckoutQuote | null }
  | { status: 'ready'; key: string; quote: CheckoutQuote }
  | { status: 'error'; key: string; previous: CheckoutQuote | null };

/** The quote to display (fresh or previous-while-refreshing), if any. */
export function displayedQuote(state: QuoteState): CheckoutQuote | null {
  if (state.status === 'ready') return state.quote;
  if (state.status === 'loading' || state.status === 'error') return state.previous;
  return null;
}

/**
 * Whether the displayed quote was computed for exactly these
 * inputs. Placing requires a fresh quote: a stale one may carry an
 * old fee or a coupon that no longer applies, and the customer
 * must see the figures they are agreeing to.
 */
export function quoteIsFresh(state: QuoteState, inputs: QuoteInputs): boolean {
  return state.status === 'ready' && state.key === quoteInputsKey(inputs);
}

/** Normalises a typed offer code: trimmed, upper-cased, empty → null. */
export function normalizeOfferCode(raw: string): string | null {
  const code = toAsciiDigits(raw).trim().toUpperCase();
  return code === '' ? null : code;
}

// ---- quote display ------------------------------------------------------------------

export interface QuoteSummaryRow {
  key: 'subtotal' | 'discount' | 'deliveryFee' | 'deliveryDiscount' | 'total';
  label: string;
  /** Formatted server figure; never computed here. */
  value: string;
  emphasis: boolean;
}

/**
 * The summary rows for a quote, in display order. Discount rows
 * appear only when the server figure is non-zero; a waived fee
 * reads "Free" beside its struck figure's row (the delivery
 * discount row carries the waived amount). An unpriced point
 * (`deliveryFee`/`total` null) omits those rows — the verdicts
 * explain why.
 */
export function quoteSummaryRows(
  quote: CheckoutQuote,
  locale: Locale,
  t: Translator,
): QuoteSummaryRow[] {
  const rows: QuoteSummaryRow[] = [
    {
      key: 'subtotal',
      label: t('order.subtotal'),
      value: formatCardMoney(quote.subtotal, locale),
      emphasis: false,
    },
  ];
  if (!moneyIsZero(quote.discount)) {
    rows.push({
      key: 'discount',
      label: t('order.discount'),
      value: `−${formatCardMoney(quote.discount, locale)}`,
      emphasis: false,
    });
  }
  if (quote.deliveryFee !== null) {
    const waived =
      !moneyIsZero(quote.deliveryDiscount) &&
      moneyCovers(quote.deliveryDiscount, quote.deliveryFee);
    rows.push({
      key: 'deliveryFee',
      label: t('order.deliveryFee'),
      value: waived ? t('web.checkout.freeDelivery') : formatCardMoney(quote.deliveryFee, locale),
      emphasis: false,
    });
  }
  if (!moneyIsZero(quote.deliveryDiscount)) {
    rows.push({
      key: 'deliveryDiscount',
      label: t('web.checkout.deliveryDiscount'),
      value: `−${formatCardMoney(quote.deliveryDiscount, locale)}`,
      emphasis: false,
    });
  }
  if (quote.total !== null) {
    rows.push({
      key: 'total',
      label: t('order.total'),
      value: formatCardMoney(quote.total, locale),
      emphasis: true,
    });
  }
  return rows;
}

/**
 * How much more goods value reaches the free-delivery threshold,
 * as a money string; null when there is no threshold, the fee is
 * already waived, or the threshold is already met.
 */
export function freeDeliveryShortfall(quote: CheckoutQuote): string | null {
  if (quote.freeDeliveryAbove === null) return null;
  if (!moneyIsZero(quote.deliveryDiscount)) return null;
  const shortfall = moneyShortfall(quote.freeDeliveryAbove, quote.subtotal);
  return shortfall === null || moneyIsZero(shortfall) ? null : shortfall;
}

/** Minimum-order gap as a money string; null when met or unpriced. */
export function minOrderShortfall(quote: CheckoutQuote): string | null {
  if (quote.minOrderAmount === null || quote.minOrderMet) return null;
  const shortfall = moneyShortfall(quote.minOrderAmount, quote.subtotal);
  return shortfall === null || moneyIsZero(shortfall) ? null : shortfall;
}

// ---- place-order blockers -------------------------------------------------------------

export type PlaceBlocker =
  | 'maintenance'
  | 'config-unknown'
  | 'no-address'
  | 'quote-not-fresh'
  | 'quote-verdicts'
  | 'price-changed'
  | 'cod-unavailable'
  | 'online-unavailable'
  | 'wallet-insufficient'
  | 'wallet-unknown'
  | 'schedule-invalid';

export interface PlaceGateInput {
  config: AppConfig | null;
  addressId: string | null;
  quoteState: QuoteState;
  quoteInputs: QuoteInputs;
  priceChangePending: boolean;
  paymentMethod: PaymentMethod;
  /** Wallet balance money string, or null when not loaded/failed. */
  walletBalance: string | null;
  scheduleValid: boolean;
}

/**
 * Every reason placing is currently refused, in display order.
 * Empty means the button may place. The quote's own verdicts
 * collapse into one blocker — the screen renders each verdict
 * localised from `errors.<CODE>` beside the summary. eSewa is
 * always selectable like COD: when it is not configured yet it
 * does not block here — the place-order action answers with the
 * not-configured message and keeps the cart
 * (`placeEsewaCheckout`). Khalti is selectable only while public
 * config enables it (T11.06); a Khalti selection left over from
 * when it was offered (or named by a restored draft) blocks here
 * rather than at placement.
 */
export function placeBlockers(input: PlaceGateInput): PlaceBlocker[] {
  const blockers: PlaceBlocker[] = [];
  if (input.config === null) blockers.push('config-unknown');
  else if (input.config.maintenance) blockers.push('maintenance');
  if (input.addressId === null) blockers.push('no-address');
  if (!input.scheduleValid) blockers.push('schedule-invalid');
  if (input.priceChangePending) blockers.push('price-changed');

  const fresh = quoteIsFresh(input.quoteState, input.quoteInputs);
  if (!fresh) blockers.push('quote-not-fresh');
  const quote = fresh && input.quoteState.status === 'ready' ? input.quoteState.quote : null;
  if (quote !== null && !quote.placeable) blockers.push('quote-verdicts');

  if (input.paymentMethod === 'cod' && input.config !== null && !input.config.codEnabled) {
    blockers.push('cod-unavailable');
  }
  if (input.paymentMethod === 'khalti' && input.config !== null && !input.config.khaltiEnabled) {
    // Khalti selected while offered, then disabled (or named by a
    // restored draft): placing would refuse server-side, so say
    // so here instead. eSewa never blocks here — see above.
    blockers.push('online-unavailable');
  }
  if (input.paymentMethod === 'wallet') {
    if (input.walletBalance === null) blockers.push('wallet-unknown');
    else if (quote?.total != null && !moneyCovers(input.walletBalance, quote.total)) {
      blockers.push('wallet-insufficient');
    }
  }
  return blockers;
}

/** Default payment selection: COD when offered, else wallet. */
export function defaultPaymentMethod(config: AppConfig | null): PaymentMethod {
  return config !== null && !config.codEnabled ? 'wallet' : 'cod';
}

// ---- idempotency key lifecycle ----------------------------------------------------------

/**
 * One checkout attempt: an idempotency key bound to the exact
 * order fingerprint it was minted for (web lifecycle, T8.05).
 *
 * The API requires `Idempotency-Key` (8–100 chars) and replays
 * semantically: same key + same order answers the placed order,
 * same key + different order is 409 `IDEMPOTENCY_CONFLICT`.
 *
 *   - mint when checkout first has a complete order fingerprint;
 *   - reuse while the fingerprint is unchanged — across retries
 *     after a network failure (outcome unknown: the retry must
 *     replay, not re-place) and across screen remounts (the
 *     attempt lives in the customer provider, mirrored to web
 *     sessionStorage; on native the queue-and-confirm draft
 *     persists through AsyncStorage (offline.ts) — the in-process
 *     attempt covers double-taps and retries, which is where
 *     duplicates would otherwise come from);
 *   - mint a fresh key when the fingerprint changes (different
 *     cart/address/code/method/instructions);
 *   - clear after success, so the next checkout starts fresh;
 *   - rotate on `IDEMPOTENCY_CONFLICT`.
 *
 * The fingerprint mirrors the API's semantic replay fields:
 * store, cart, lines (variant→quantity), address, offer code,
 * payment method, schedule, trimmed instructions (web parity).
 */
export interface CheckoutAttempt {
  key: string;
  fingerprint: string;
}

export interface OrderFingerprintInput {
  storeId: string;
  cartId: string;
  lines: readonly { variantId: string; quantity: string }[];
  addressId: string;
  offerCode: string | null;
  paymentMethod: PaymentMethod;
  scheduledFor: string | null;
  deliveryInstructions: string;
}

export function orderFingerprint(input: OrderFingerprintInput): string {
  return JSON.stringify([
    input.storeId,
    input.cartId,
    input.lines.map((line) => `${line.variantId}:${line.quantity}`).sort(),
    input.addressId,
    input.offerCode,
    input.paymentMethod,
    input.scheduledFor,
    input.deliveryInstructions.trim(),
  ]);
}

/** Mints a key in the API's accepted shape (`mobile-` + UUID). */
export function mintIdempotencyKey(randomUuid: () => string): string {
  return `mobile-${randomUuid()}`;
}

const KEY_SHAPE = /^[A-Za-z0-9._~-]{8,100}$/;

export function isValidIdempotencyKey(key: string): boolean {
  return KEY_SHAPE.test(key);
}

/**
 * A UUID for idempotency keys. Prefers the
 * platform CSPRNG (`crypto.randomUUID` / `getRandomValues` —
 * present on web and in Hermes via the Expo runtime when
 * available) and falls back to a Math.random v4 shape. The key
 * only needs to be unique per attempt and unguessable enough not
 * to collide with another customer's (the API scopes keys to the
 * customer); it is never a credential and never logged.
 */
export function randomUuid(): string {
  const platformCrypto = (
    globalThis as {
      crypto?: {
        randomUUID?: () => string;
        getRandomValues?: (array: Uint8Array) => Uint8Array;
      };
    }
  ).crypto;
  if (typeof platformCrypto?.randomUUID === 'function') {
    return platformCrypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof platformCrypto?.getRandomValues === 'function') {
    platformCrypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * The attempt to place with: the current one when it already
 * covers this fingerprint, otherwise a freshly minted one.
 */
export function attemptFor(
  current: CheckoutAttempt | null,
  fingerprint: string,
  mint: () => string,
): CheckoutAttempt {
  if (
    current !== null &&
    current.fingerprint === fingerprint &&
    isValidIdempotencyKey(current.key)
  ) {
    return current;
  }
  return { key: mint(), fingerprint };
}

/** A fresh attempt for the same fingerprint (after a conflict). */
export function rotateAttempt(fingerprint: string, mint: () => string): CheckoutAttempt {
  return { key: mint(), fingerprint };
}

/** Web sessionStorage key for the in-flight attempt (dies with the tab). */
export const CHECKOUT_ATTEMPT_KEY = 'etarkari.checkout.attempt.v1';

export function serializeAttempt(attempt: CheckoutAttempt): string {
  return JSON.stringify(attempt);
}

/** Parses a stored attempt; anything malformed reads as none. */
export function parseAttempt(raw: string | null | undefined): CheckoutAttempt | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (
      typeof parsed.key === 'string' &&
      isValidIdempotencyKey(parsed.key) &&
      typeof parsed.fingerprint === 'string' &&
      parsed.fingerprint !== ''
    ) {
      return { key: parsed.key, fingerprint: parsed.fingerprint };
    }
    return null;
  } catch {
    return null;
  }
}

// ---- schedule (web parity) ---------------------------------------------------------------

export const SCHEDULE_MIN_AHEAD_MS = 30 * 60_000;
export const SCHEDULE_MAX_AHEAD_MS = 7 * 24 * 60 * 60_000;

export type ScheduleJudgement =
  | { ok: true; scheduledFor: string | null }
  | { ok: false; reason: 'invalid' | 'too-soon' | 'too-far' };

/**
 * Judges the schedule choice exactly like web `judgeSchedule`:
 * ASAP is null; a later time must sit 30 minutes to 7 days ahead
 * (the API window), judged before quoting/placing. The value is a
 * local `YYYY-MM-DD HH:mm` (or ISO) string from a preset or the
 * custom field; Devanagari digits are accepted.
 */
export function judgeSchedule(
  mode: 'asap' | 'later',
  localValue: string,
  now: Date,
): ScheduleJudgement {
  if (mode === 'asap') return { ok: true, scheduledFor: null };
  const raw = toAsciiDigits(localValue).trim().replace(' ', 'T');
  if (raw === '') return { ok: false, reason: 'invalid' };
  const at = new Date(raw);
  if (Number.isNaN(at.getTime())) return { ok: false, reason: 'invalid' };
  const ahead = at.getTime() - now.getTime();
  if (ahead < SCHEDULE_MIN_AHEAD_MS) return { ok: false, reason: 'too-soon' };
  if (ahead > SCHEDULE_MAX_AHEAD_MS) return { ok: false, reason: 'too-far' };
  return { ok: true, scheduledFor: at.toISOString() };
}

export interface SchedulePreset {
  key: 'inOneHour' | 'inThreeHours' | 'tomorrowMorning' | 'tomorrowEvening';
  /** Local `YYYY-MM-DDTHH:mm` value for judgeSchedule. */
  value: string;
}

/** Local `YYYY-MM-DDTHH:mm` for the schedule field/presets. */
export function localScheduleValue(at: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/** Quick later choices; every preset is inside the API window. */
export function schedulePresets(now: Date): SchedulePreset[] {
  const tomorrow = (hour: number) => {
    const at = new Date(now);
    at.setDate(at.getDate() + 1);
    at.setHours(hour, 0, 0, 0);
    return at;
  };
  return [
    { key: 'inOneHour', value: localScheduleValue(new Date(now.getTime() + 60 * 60_000)) },
    { key: 'inThreeHours', value: localScheduleValue(new Date(now.getTime() + 3 * 60 * 60_000)) },
    { key: 'tomorrowMorning', value: localScheduleValue(tomorrow(9)) },
    { key: 'tomorrowEvening', value: localScheduleValue(tomorrow(17)) },
  ];
}

/**
 * Day choices for the in-app schedule picker (no native datetime
 * dependency): today through +6 days, each at local midnight.
 * +7 is left to the custom field — only times earlier than now
 * would fit the 7-day API window that day.
 */
export function scheduleDayOptions(now: Date): Date[] {
  return Array.from({ length: 7 }, (_, offset) => {
    const day = new Date(now);
    day.setDate(day.getDate() + offset);
    day.setHours(0, 0, 0, 0);
    return day;
  });
}

/** Picker time slots (local `HH:mm`), two-hourly through the day. */
export const SCHEDULE_TIME_SLOTS = [
  '07:00',
  '09:00',
  '11:00',
  '13:00',
  '15:00',
  '17:00',
  '19:00',
  '21:00',
] as const;

/**
 * Slots on `day` that still satisfy the schedule window at `now`
 * (today's past/too-soon slots drop out; later days keep all).
 */
export function scheduleTimeOptions(day: Date, now: Date): string[] {
  return SCHEDULE_TIME_SLOTS.filter(
    (slot) => judgeSchedule('later', combineScheduleValue(day, slot), now).ok,
  );
}

/** Local `YYYY-MM-DDTHH:mm` for a picked day + `HH:mm` slot. */
export function combineScheduleValue(day: Date, slot: string): string {
  const [hours = '0', minutes = '0'] = slot.split(':');
  const at = new Date(day);
  at.setHours(Number(hours), Number(minutes), 0, 0);
  return localScheduleValue(at);
}

/**
 * Auto-formats the custom schedule field as digits are typed:
 * `202612261830` → `2026-12-26 18:30`. Separators the user types
 * are ignored and re-derived, Devanagari digits are accepted, and
 * anything past 12 digits is dropped — the field can only ever
 * hold the `YYYY-MM-DD HH:mm` shape `judgeSchedule` parses.
 */
export function formatScheduleInput(raw: string): string {
  const digits = toAsciiDigits(raw)
    .replace(/[^0-9]/g, '')
    .slice(0, 12);
  const parts = [digits.slice(0, 4), digits.slice(4, 6), digits.slice(6, 8)];
  const date = parts.filter((part) => part !== '').join('-');
  if (digits.length <= 8) return date;
  const time = [digits.slice(8, 10), digits.slice(10, 12)].filter((part) => part !== '').join(':');
  return `${date} ${time}`;
}

// ---- address form ------------------------------------------------------------------------

export interface AddressFormValues {
  label: string;
  recipientName: string;
  recipientPhone: string;
  addressText: string;
  landmark: string;
  municipality: string;
  district: string;
  tole: string;
  wardNo: string;
  latitude: string;
  longitude: string;
  isDefault: boolean;
}

export const emptyAddressForm: AddressFormValues = {
  label: '',
  recipientName: '',
  recipientPhone: '',
  addressText: '',
  landmark: '',
  municipality: '',
  district: '',
  tole: '',
  wardNo: '',
  latitude: '',
  longitude: '',
  isDefault: false,
};

/** Form values for editing a saved address (pin as typed coordinates). */
export function addressFormValues(address: Address): AddressFormValues {
  return {
    label: address.label ?? '',
    recipientName: address.recipientName ?? '',
    recipientPhone: address.recipientPhone ?? '',
    addressText: address.addressText,
    landmark: address.landmark ?? '',
    municipality: address.municipality ?? '',
    district: address.district ?? '',
    tole: address.tole ?? '',
    wardNo: address.wardNo === null ? '' : String(address.wardNo),
    latitude: String(address.latitude),
    longitude: String(address.longitude),
    isDefault: address.isDefault,
  };
}

export type AddressFieldError = 'addressText' | 'recipientPhone' | 'wardNo' | 'pin';

export interface AddressFormJudgement {
  errors: AddressFieldError[];
  /** The create/update body when valid, else null. */
  body: ApiSchema<'CreateAddressBody'> | null;
}

const optionalText = (value: string): string | null => {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
};

/**
 * Validates the address form and builds the body (web
 * `judgeAddressForm`, verbatim). Required: address text and a pin
 * inside Nepal (the API's box, via the manual-pin parser —
 * Devanagari digits accepted). Phone and ward are optional but
 * judged when present. Optional text fields send `null` when
 * blank, matching the API's clear-semantics, so the same body
 * serves create and edit.
 */
export function judgeAddressForm(values: AddressFormValues): AddressFormJudgement {
  const errors: AddressFieldError[] = [];
  const addressText = values.addressText.trim();
  if (addressText === '') errors.push('addressText');

  const pin = parseManualPin(values.latitude, values.longitude, values.label);
  if (pin === null) errors.push('pin');

  let recipientPhone: string | null = null;
  if (values.recipientPhone.trim() !== '') {
    recipientPhone = normalizePhoneInput(values.recipientPhone);
    if (recipientPhone === null) errors.push('recipientPhone');
  }

  let wardNo: number | null = null;
  if (values.wardNo.trim() !== '') {
    const parsed = Number(toAsciiDigits(values.wardNo).trim());
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 35) errors.push('wardNo');
    else wardNo = parsed;
  }

  if (errors.length > 0 || pin === null) return { errors, body: null };
  return {
    errors,
    body: {
      addressText,
      latitude: pin.latitude,
      longitude: pin.longitude,
      label: optionalText(values.label),
      recipientName: optionalText(values.recipientName),
      recipientPhone,
      landmark: optionalText(values.landmark),
      municipality: optionalText(values.municipality),
      district: optionalText(values.district),
      tole: optionalText(values.tole),
      wardNo,
      isDefault: values.isDefault,
    },
  };
}

/** One-line address summary for the picker (label handled by the caller). */
export function addressSummary(address: Address): string {
  return [address.addressText, address.tole, address.municipality, address.district]
    .filter((part): part is string => part !== null && part.trim() !== '')
    .join(', ');
}

/** The address the picker selects by default: the default, else the first. */
export function defaultAddressId(addresses: readonly Address[]): string | null {
  return addresses.find((address) => address.isDefault)?.id ?? addresses[0]?.id ?? null;
}
