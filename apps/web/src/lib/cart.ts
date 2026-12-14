import type { ApiSchema } from '@etarkari/shared/api-types';
import { milliToQuantity, moneyToPaisa, paisaToMoney, quantityToMilli } from './catalog';

/**
 * Cart logic (T8.05): the pure decisions behind the cart drawer,
 * the cart page and the header badge, kept out of components so
 * they are unit-testable without a DOM.
 *
 * Carts are per store (T4.04) and a customer may hold one at
 * several stores at once. `GET /me/carts` (added in this task —
 * the per-store read needs a `storeId` a returning customer may
 * not remember, so carts built on mobile were undiscoverable on
 * web) lists them most-recently-active first; that order is
 * rendered verbatim, never re-sorted here.
 *
 * Money and quantities stay decimal strings; comparisons and sums
 * go through the BigInt paisa/milli helpers from `lib/catalog`.
 * Totals shown are always the server's (`subtotal`, `lineTotal`) —
 * the sums here only cross-check and compare (wallet shortfall,
 * minimum-order gap), never replace a server figure.
 */
export type CartResponse = ApiSchema<'CartResponse'>;
export type CartListItem = ApiSchema<'CartListItem'>;
export type CartLine = ApiSchema<'CartItem'>;

/** Carts with at least one line — what switchers and checkout offer. */
export function nonEmptyCarts(carts: readonly CartListItem[]): CartListItem[] {
  return carts.filter((cart) => cart.items.length > 0);
}

/**
 * Header badge count: distinct lines across every cart. Quantities
 * are never summed across lines (they sell in different units —
 * the API's `itemCount` rule), so two lines of 2.5 kg + 3 pc read
 * as 2, matching the cart page's line count.
 */
export function cartBadgeCount(carts: readonly CartListItem[]): number {
  return carts.reduce((sum, cart) => sum + cart.itemCount, 0);
}

/**
 * The cart a surface selects by default: the explicitly requested
 * store when it has a non-empty cart, else the most recently
 * active non-empty cart (list order), else null.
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
 * in the list yet (first add from a product page) cannot be
 * summarised locally, so the caller refetches the list instead —
 * signalled by returning null. A cleared cart (`cart: null`)
 * leaves the list; an emptied-but-active cart stays, matching the
 * API list.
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

// ---- line stepper ------------------------------------------------------------

/**
 * Where one stepper tap on a cart line lands, or null when no valid
 * target exists in that direction.
 *
 * The catalog stepper (`lib/catalog`) assumes the current quantity
 * is orderable; a cart line may not be — stock drains after adding
 * (`stockSufficient: false`), rules change, the product goes
 * non-live. PATCH validates the *target* against min/max/step and
 * (for live lines) stock, so targets are chosen to be acceptable:
 *
 *   - increase: one step up, capped at the largest grid quantity
 *     ≤ max and ≤ available; a line below the minimum (rule
 *     changed) jumps straight to the minimum;
 *   - decrease: one step down, but never below the minimum, and a
 *     line above available stock drops straight to the largest
 *     grid quantity the stock covers (one tap back to placeable);
 *     when stock covers less than the minimum there is no valid
 *     decrease — removal is the way out, and the UI says so.
 *
 * Non-live lines (`inStock: false` with `availableUnits: "0"`)
 * skip the stock cap, mirroring the API: PATCH still judges
 * min/max/step for them so the customer can manage the line.
 * A live line that is merely out of stock also reports
 * `availableUnits: "0"`; the two are told apart by
 * `stockSufficient`/quantity — no: both look identical, so the
 * cap applies whenever available is below the quantity, and a
 * non-live line simply has no valid decrease target beyond
 * removal. That matches placement, which refuses the line either
 * way; removal always works.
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
    // Above stock/max: drop to the cap when it is a valid quantity.
    decreaseTo = cap >= min ? milliToQuantity(cap) : null;
  } else if (qty - step >= min) {
    decreaseTo = milliToQuantity(qty - step);
  }

  return { decreaseTo, increaseTo };
}

// ---- price changes -----------------------------------------------------------

/** Lines whose current price moved since they were added. */
export function priceChangedLines(cart: CartListItem): CartLine[] {
  return cart.items.filter((line) => line.priceChanged);
}

/**
 * Fingerprint of a cart's price changes: which lines moved, from
 * what to what. The snapshot (`unitPriceAtAdd`) never refreshes
 * server-side, so "accepting" new prices is a client-side
 * acknowledgement of exactly this fingerprint — if a price moves
 * again, the fingerprint changes and checkout asks again. The
 * acknowledgement lives in memory only (never persisted): a fresh
 * visit re-surfaces the change before placing, which is the
 * roadmap's `PRICE_CHANGED` rule.
 */
export function priceChangeFingerprint(cart: CartListItem): string {
  return priceChangedLines(cart)
    .map((line) => `${line.id}:${line.unitPriceAtAdd}->${line.currentUnitPrice}`)
    .sort()
    .join('|');
}

/** Whether the cart's current price changes still need accepting. */
export function priceChangePending(cart: CartListItem, acknowledged: ReadonlySet<string>): boolean {
  const fingerprint = priceChangeFingerprint(cart);
  return fingerprint !== '' && !acknowledged.has(fingerprint);
}

// ---- money comparison (display only; server figures stay authoritative) -----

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
