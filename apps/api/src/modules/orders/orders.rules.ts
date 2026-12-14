import { Errors } from '../../common/errors/app-error.js';
import { decodeCursor, type CursorPayload } from '../../common/pagination/pagination.js';
import { hmacSha256Hex, sha256Hex } from '../../crypto/hex.js';
import { formatPaisa } from '../cart/cart.rules.js';
import { moneyToPaisa, quantityToMilli } from '../products/variant-rules.js';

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

/**
 * Customer order reads + cancel (T4.08), phase4-notes §8.
 *
 * The list cursor is (`placedAt` desc, `id` desc) — newest first,
 * the order-history reading order. The timestamp carries
 * microsecond precision from SQL for the same reason favorites'
 * does: a millisecond cursor would skip or repeat orders placed
 * in the same millisecond. `id` is the unique tiebreaker.
 */
export interface OrdersCursor {
  /** `orders.placed_at`, microseconds, UTC — as the repository formats it. */
  t: string;
  id: string;
}

const CURSOR_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether a path segment can be an order id at all; else the ownership 404. */
export function isOrderIdShape(segment: string): boolean {
  return UUID_SHAPE.test(segment);
}

export function decodeOrdersCursor(raw: string): OrdersCursor {
  const cursor = decodeCursor<OrdersCursor & CursorPayload>(raw, {
    t: 'string',
    id: 'string',
  });
  if (!CURSOR_TIMESTAMP.test(cursor.t) || !UUID_SHAPE.test(cursor.id)) {
    throw Errors.validation([{ field: 'cursor', rule: 'cursor_invalid' }]);
  }
  return cursor;
}

/**
 * The statuses a customer may cancel from (roadmap T4.08):
 * `pending`, `accepted`, `preparing`. The DB transition table is
 * wider — it also allows cancelling from `ready_for_pickup`,
 * `rider_assigned` and `picked_up`, which are the store's, the
 * rider's and the failed-delivery paths, not the customer's: once
 * the order is packed the goods are weighed and the reservation
 * has become a sale, so a customer cancel there would strand
 * packed perishables. Anything else — including a repeat cancel
 * of an already-cancelled order — is 409 `INVALID_ORDER_STATE`;
 * cancel is deliberately not idempotent-200, because the second
 * call carries a reason that would silently be discarded.
 */
export const CUSTOMER_CANCELLABLE_STATUSES = ['pending', 'accepted', 'preparing'] as const;

export function canCustomerCancel(status: string): boolean {
  return (CUSTOMER_CANCELLABLE_STATUSES as readonly string[]).includes(status);
}

/**
 * Status polling (T4.10, ADR 0022): the customer order detail
 * carries a weak `ETag`, and a poll whose `If-None-Match` matches
 * answers 304 with no body.
 *
 * The tag is a hash of the rendered representation, **not**
 * `updated_at` alone, even though the roadmap sketched
 * "ETag/version from `updated_at`": the detail is more than the
 * orders row. Weighing a line to exactly its ordered quantity
 * changes `quantityFulfilled` without touching the orders row
 * (the subtotal recalc is a no-op and `total_adjusted_at` only
 * stamps when the total moves), a refund's status lives on
 * `refunds`, and the store summary is live storefront values — an
 * `updated_at` tag would answer 304 over all three changes, and
 * its millisecond rendering could collide across two fast
 * transitions. Hashing the representation the client would
 * receive makes the tag change exactly when the body would. The
 * cost is honest: the server still reads the order to judge the
 * poll (ownership first — a foreign order is the same 404 whether
 * or not the tag matches); what polling saves is the body on the
 * wire and the client's re-render, which is the expensive half on
 * a phone. Weak (`W/`) because the tag promises semantic
 * equivalence of the representation, not byte identity of a
 * stored file.
 */
export function orderDetailEtag(detail: unknown): string {
  return `W/"${sha256Hex(JSON.stringify(detail)).slice(0, 32)}"`;
}

/**
 * The same representation validator for the tracking read
 * (T6.07): hashing the rendered body means the tag moves exactly
 * when the body would — a rider ping changes the pin and its
 * `locationUpdatedAt`, the stale flag flips once, the ETA range
 * re-buckets — and holds still between pings, which is what
 * makes a 304 the steady state of a tracking poll. The body
 * carries no server-now field for the same reason.
 */
export const representationEtag = orderDetailEtag;

/**
 * Whether an `If-None-Match` header matches the current tag, by
 * RFC 9110 weak comparison: a comma list, `*` matches any current
 * representation, and the `W/` prefix is ignored on both sides.
 * A missing or malformed header simply does not match — the poll
 * gets the full 200, never an error for a cache header.
 */
export function ifNoneMatchMatches(header: string | string[] | undefined, etag: string): boolean {
  if (header === undefined) return false;
  const opaque = (tag: string) => tag.trim().replace(/^W\//, '');
  const current = opaque(etag);
  const values = Array.isArray(header) ? header : [header];
  return values.some((value) =>
    value
      .split(',')
      .map((tag) => tag.trim())
      .some((tag) => tag === '*' || opaque(tag) === current),
  );
}

/**
 * The order payment summary (T5.07), phase5-notes §7. The amounts
 * are summed in SQL from `payments`/`refunds` (the DB owns money);
 * this pure step only derives the two presentation figures, in
 * BigInt paisa, so the cancelled/rejected and floor rules are
 * unit-pinned rather than buried in a CASE expression.
 *
 * `paidAmount` is gross captured — payments in `paid`,
 * `partially_refunded` or `refunded`, exactly the set
 * `recompute_payment_status` sums — so a partially refunded wallet
 * order reads paid = the original total, refunded = the part sent
 * back, net = what the customer ultimately paid. `amountDue` is
 * `total - paidAmount` (gross) floored at zero: a refund never
 * re-opens a debt — a return refund after delivery and a
 * weight-adjustment refund both leave due at zero, with the
 * refund rows carrying that story — and zero for a
 * cancelled/rejected order, where no delivery happened and no
 * payment obligation survives even though `total` still names
 * what the order would have cost.
 */
export interface PaymentSummaryAmounts {
  /** Gross captured, NPR decimal string. */
  paidAmount: string;
  /** Processed refunds, NPR decimal string. */
  refundedAmount: string;
  /** Pending refunds, NPR decimal string. */
  pendingRefundAmount: string;
  paidByMethod: { cod: string; wallet: string; esewa: string; khalti: string };
}

export interface PaymentSummary extends PaymentSummaryAmounts {
  method: string;
  status: string;
  total: string;
  netPaidAmount: string;
  amountDue: string;
}

export function paymentSummary(input: {
  method: string;
  status: string;
  orderStatus: string;
  total: string;
  amounts: PaymentSummaryAmounts;
}): PaymentSummary {
  const netPaisa =
    moneyToPaisa(input.amounts.paidAmount) - moneyToPaisa(input.amounts.refundedAmount);
  const duePaisa =
    input.orderStatus === 'cancelled' || input.orderStatus === 'rejected'
      ? 0n
      : moneyToPaisa(input.total) - moneyToPaisa(input.amounts.paidAmount);
  return {
    method: input.method,
    status: input.status,
    total: input.total,
    ...input.amounts,
    netPaidAmount: formatPaisa(netPaisa),
    amountDue: formatPaisa(duePaisa > 0n ? duePaisa : 0n),
  };
}
