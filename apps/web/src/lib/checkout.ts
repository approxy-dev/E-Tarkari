import type { ApiSchema } from '@etarkari/shared/api-types';
import { toAsciiDigits } from '@etarkari/shared/i18n';
import { normalizePhoneInput } from './auth';
import { moneyCovers, type CartListItem } from './cart';
import { parseManualPin } from './geolocation';

/**
 * Checkout logic (T8.05): the pure decisions behind the checkout
 * page — quote freshness, place-order blockers, the idempotency
 * key lifecycle, address-form and schedule validation — kept out
 * of components so they are unit-testable without a DOM.
 *
 * The server quote is authoritative for every figure; this module
 * never computes a total. It decides *whether the quote on screen
 * still describes the order about to be placed* and *whether
 * placing is currently allowed*, which is where double-orders and
 * stale-price surprises would otherwise come from.
 */
export type CheckoutQuote = ApiSchema<'CheckoutQuoteResponse'>;
export type PlaceOrderResponse = ApiSchema<'PlaceOrderResponse'>;
export type Address = ApiSchema<'AddressResponse'>;
export type AppConfig = ApiSchema<'AppConfig'>;

export type PaymentMethod = 'cod' | 'wallet' | 'esewa' | 'khalti';

// ---- quote inputs & freshness -------------------------------------------------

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
 * inputs. Placing requires a fresh quote: a stale one may carry
 * yesterday's fee or a coupon that no longer applies, and the
 * customer must see the figures they are agreeing to.
 */
export function quoteIsFresh(state: QuoteState, inputs: QuoteInputs): boolean {
  return state.status === 'ready' && state.key === quoteInputsKey(inputs);
}

/** Normalises a typed offer code: trimmed, upper-cased, empty → null. */
export function normalizeOfferCode(raw: string): string | null {
  const code = toAsciiDigits(raw).trim().toUpperCase();
  return code === '' ? null : code;
}

// ---- place-order blockers ------------------------------------------------------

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
 * (closed store, out of range, minimum, coupon…) collapse into
 * one blocker here — the page renders each verdict localised from
 * `errors.<CODE>` beside the summary. eSewa/Khalti are selectable
 * only when public config enables them (T11.06); a method selected
 * while offered and then disabled blocks here rather than at
 * placement. Both flags off renders them disabled coming-soon —
 * the COD pilot, unchanged.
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
  if (
    (input.paymentMethod === 'esewa' || input.paymentMethod === 'khalti') &&
    input.config !== null &&
    !(input.paymentMethod === 'esewa' ? input.config.esewaEnabled : input.config.khaltiEnabled)
  ) {
    // Selected while offered, then the provider was disabled (or a
    // restored draft names it): placing would refuse server-side,
    // so say so here instead. With both flags off the methods are
    // never selectable and this never fires — the COD pilot shape.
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

/**
 * Default payment selection: COD when offered (the pilot's main
 * method), else wallet. A later config change never silently
 * switches a method the customer picked — the page only applies
 * this before first interaction.
 */
export function defaultPaymentMethod(config: AppConfig | null): PaymentMethod {
  return config !== null && !config.codEnabled ? 'wallet' : 'cod';
}

// ---- idempotency key lifecycle --------------------------------------------------

/**
 * One checkout attempt: an idempotency key bound to the exact
 * order fingerprint it was minted for.
 *
 * The API requires `Idempotency-Key` (8–100 chars) and replays
 * semantically: same key + same order answers the placed order,
 * same key + different order is 409 `IDEMPOTENCY_CONFLICT`
 * (phase4-notes §7.2). The lifecycle that keeps double-clicks,
 * retries and refreshes from double-ordering:
 *
 *   - mint when checkout first has a complete order fingerprint;
 *   - reuse while the fingerprint is unchanged — across retries
 *     after a network failure (outcome unknown: the retry must
 *     replay, not re-place) and across a page refresh (the
 *     attempt is kept in `sessionStorage`, never `localStorage`:
 *     it dies with the tab, and it is scoped to the signed-in
 *     customer server-side anyway);
 *   - mint a fresh key when the fingerprint changes (different
 *     cart/address/code/method/schedule/instructions — a
 *     different order must never ride the old key);
 *   - clear after success, so the next checkout starts fresh;
 *   - rotate on `IDEMPOTENCY_CONFLICT` (the key already placed a
 *     different order — only a new key can place this one).
 *
 * The fingerprint mirrors the API's semantic replay fields:
 * store, cart, lines (variant→quantity), address, offer code,
 * payment method, schedule, trimmed instructions.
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

/** Mints a key in the API's accepted shape (`web-` + UUID). */
export function mintIdempotencyKey(randomUuid: () => string): string {
  return `web-${randomUuid()}`;
}

const KEY_SHAPE = /^[A-Za-z0-9._~-]{8,100}$/;

export function isValidIdempotencyKey(key: string): boolean {
  return KEY_SHAPE.test(key);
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

/** sessionStorage key for the in-flight attempt (see lifecycle above). */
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

// ---- schedule -------------------------------------------------------------------

export const SCHEDULE_MIN_AHEAD_MS = 30 * 60_000;
export const SCHEDULE_MAX_AHEAD_MS = 7 * 24 * 60 * 60_000;

export type ScheduleJudgement =
  | { ok: true; scheduledFor: string | null }
  | { ok: false; reason: 'invalid' | 'too-soon' | 'too-far' };

/**
 * Judges the schedule choice. `datetime-local` values are browser
 * local time; converting through `Date` yields the instant the
 * customer meant, sent as ISO UTC. The window mirrors placement
 * (30 minutes to 7 days, phase4-notes §7.4) so the page refuses
 * what the API would, with the reason named before placing.
 */
export function judgeSchedule(
  mode: 'asap' | 'later',
  localValue: string,
  now: Date,
): ScheduleJudgement {
  if (mode === 'asap') return { ok: true, scheduledFor: null };
  if (localValue.trim() === '') return { ok: false, reason: 'invalid' };
  const at = new Date(localValue);
  if (Number.isNaN(at.getTime())) return { ok: false, reason: 'invalid' };
  const ahead = at.getTime() - now.getTime();
  if (ahead < SCHEDULE_MIN_AHEAD_MS) return { ok: false, reason: 'too-soon' };
  if (ahead > SCHEDULE_MAX_AHEAD_MS) return { ok: false, reason: 'too-far' };
  return { ok: true, scheduledFor: at.toISOString() };
}

// ---- address form -----------------------------------------------------------------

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

export type AddressFieldError = 'addressText' | 'recipientPhone' | 'wardNo' | 'pin';

export interface AddressFormJudgement {
  errors: AddressFieldError[];
  /** The create body when valid, else null. */
  body: ApiSchema<'CreateAddressBody'> | null;
}

const optionalText = (value: string): string | null => {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
};

/**
 * Validates the new-address form and builds the create body.
 * Required: address text and a pin inside Nepal (the API's box,
 * via the T8.03 manual-pin parser — Devanagari digits accepted).
 * Phone and ward are optional but judged when present, so the
 * customer hears about a typo here rather than as a 422. Optional
 * text fields send `null` when blank, matching the API's
 * clear-semantics.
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
      latitude: pin.lat,
      longitude: pin.lng,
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
