import { Errors } from '../../common/errors/app-error.js';
import { hmacSha256Hex } from '../../crypto/hex.js';
import { quantityToMilli } from '../products/variant-rules.js';

/**
 * Pure order-placement decisions (T4.07): the idempotency key's
 * shape, the scheduled-order window, the semantic fingerprint a
 * replay is judged against, and the delivery-code hash. Money
 * arithmetic lives where it already lived — line totals in
 * `cart.rules`, discounts in `offer-discount.rules`, fee/total in
 * the DB triggers — so quote and placement cannot drift apart.
 */

/**
 * The `Idempotency-Key` header: required, 8–100 characters of
 * `[A-Za-z0-9._~-]` (a UUID fits; so does a client-minted
 * `checkout-<uuid>`). The column is `VARCHAR(100)` and the unique
 * index is `(customer_id, idempotency_key)`, so the key is scoped
 * to the customer — two customers may use the same key. A missing
 * or malformed key is a 422 naming the header: placement without a
 * key is exactly the double-order the header exists to prevent, so
 * there is no keyless path.
 */
const IDEMPOTENCY_KEY = /^[A-Za-z0-9._~-]{8,100}$/;

export function parseIdempotencyKey(header: string | string[] | undefined): string {
  if (header === undefined || (typeof header === 'string' && header.trim() === '')) {
    throw Errors.validation([{ field: 'Idempotency-Key', rule: 'idempotency_key_required' }]);
  }
  if (typeof header !== 'string' || !IDEMPOTENCY_KEY.test(header)) {
    throw Errors.validation([{ field: 'Idempotency-Key', rule: 'idempotency_key_invalid' }]);
  }
  return header;
}

/**
 * The scheduled-order window. At least 30 minutes ahead — a
 * scheduled order is a promise the store plans around, and inside
 * half an hour the honest answer is an immediate order (the store
 * still judges open-now) — and at most 7 days out, beyond which
 * prices, stock and hours are speculation the reservation would
 * freeze. The DB trigger only refuses the past (G17); the lead and
 * horizon are API rules, judged after the idempotency replay check
 * so a late retry of a placed order still answers the original.
 */
export const SCHEDULED_LEAD_MINUTES = 30;
export const SCHEDULED_HORIZON_DAYS = 7;

export function assertScheduledWindow(scheduledFor: Date, now: Date): void {
  const leadMs = SCHEDULED_LEAD_MINUTES * 60_000;
  const horizonMs = SCHEDULED_HORIZON_DAYS * 24 * 60 * 60_000;
  if (scheduledFor.getTime() - now.getTime() < leadMs) {
    throw Errors.validation([{ field: 'scheduledFor', rule: 'scheduled_for_too_soon' }]);
  }
  if (scheduledFor.getTime() - now.getTime() > horizonMs) {
    throw Errors.validation([{ field: 'scheduledFor', rule: 'scheduled_for_too_far' }]);
  }
}

/**
 * What makes two placement requests the same order, for replay
 * judgement. Semantic, not byte-wise: the selection may arrive as
 * the cart that placed the order or as the equivalent `items`
 * (the cart is converted by then; its lines are the order's
 * lines), quantities compare in milli-units (`"2"` is `"2.000"`),
 * the offer code compares upper-cased against the applied offer's
 * code (null when no offer or an auto-applied sale applied — a
 * supplied code that did not apply never placed an order, because
 * placement refuses a rejected code), and instructions compare
 * trimmed with empty as absent. Anything else differing under the
 * same key is a different order wearing a used key: 409
 * `IDEMPOTENCY_CONFLICT`, never a silent second order and never
 * the wrong order returned as success.
 */
export interface OrderFingerprint {
  storeId: string;
  addressId: string | null;
  paymentMethod: string;
  /** Epoch milliseconds, or null for as-soon-as-possible. */
  scheduledForMs: number | null;
  deliveryInstructions: string | null;
  /** Upper-cased applied-offer code, or null. */
  offerCode: string | null;
  /** variantId → quantity in milli-units. */
  items: ReadonlyMap<string, bigint>;
}

export function fingerprintItems(
  items: readonly { variantId: string; quantity: string }[],
): Map<string, bigint> {
  return new Map(items.map((item) => [item.variantId, quantityToMilli(item.quantity)]));
}

export function normalizeInstructions(instructions: string | undefined | null): string | null {
  const trimmed = instructions?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}

export function normalizeOfferCode(code: string | undefined | null): string | null {
  const trimmed = code?.trim() ?? '';
  return trimmed === '' ? null : trimmed.toUpperCase();
}

export function sameFingerprint(a: OrderFingerprint, b: OrderFingerprint): boolean {
  if (
    a.storeId !== b.storeId ||
    a.addressId !== b.addressId ||
    a.paymentMethod !== b.paymentMethod ||
    a.scheduledForMs !== b.scheduledForMs ||
    a.deliveryInstructions !== b.deliveryInstructions ||
    a.offerCode !== b.offerCode ||
    a.items.size !== b.items.size
  ) {
    return false;
  }
  for (const [variantId, quantity] of a.items) {
    if (b.items.get(variantId) !== quantity) return false;
  }
  return true;
}

/**
 * The stored form of the 4-digit handover code:
 * `HMAC(HMAC_KEY, "delivery-code|<orderId>|<code>")`, hex. The
 * order id binds the hash to one order, so the same code on two
 * orders hashes differently and a leaked hash cannot be matched
 * against another order's code; the key is what makes a 4-digit
 * code unenumerable offline. T6.06's verify recomputes exactly
 * this. The code itself is returned once, on the 201.
 */
export function deliveryCodeHash(hmacKey: string, orderId: string, code: string): string {
  return hmacSha256Hex(hmacKey, `delivery-code|${orderId}|${code}`);
}
