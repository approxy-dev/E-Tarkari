import type { CheckoutVerdictCode } from '../../openapi/schemas/checkout.schema.js';
import { quantityToMilli } from '../products/variant-rules.js';
import type { VariantQtyRules } from '../cart/cart.rules.js';

/**
 * Pure checkout-quote decisions (T4.05): per-line issues and the
 * verdict list. Money arithmetic itself lives where it already
 * lived — line totals in `cart.rules` (the `order_items` half-up
 * rounding), discounts in `offer-discount.rules` — so quote, cart
 * and placement cannot drift apart.
 *
 * A line's quantity rules are judged as **issues**, not thrown
 * codes (contrast cart add, which refuses the write): the quote's
 * job is to name every reason placement would refuse, in one
 * answer, with totals still itemised. All broken rules are named —
 * a quantity both above the maximum and off-step carries both —
 * where `fill_order_item` would raise only the first.
 */

/**
 * The issues on one line, in a fixed order: unavailable, then
 * quantity rules (min, max, step/whole), then stock. A non-live
 * line is `ITEM_UNAVAILABLE` and not also `OUT_OF_STOCK` — its
 * availability is masked to zero (the cart view's rule), and
 * "gone" is the actionable fact. Quantity rules still judge a
 * non-live line, as cart PATCH does.
 */
export function lineIssues(
  quantityMilli: bigint,
  rules: VariantQtyRules,
  live: boolean,
  availableUnits: string,
): CheckoutVerdictCode[] {
  const issues: CheckoutVerdictCode[] = [];
  if (!live) issues.push('ITEM_UNAVAILABLE');
  if (quantityMilli < quantityToMilli(rules.min_order_qty)) issues.push('QTY_MIN_INVALID');
  if (rules.max_order_qty !== null && quantityMilli > quantityToMilli(rules.max_order_qty)) {
    issues.push('QTY_MAX_INVALID');
  }
  const step = quantityToMilli(rules.qty_step);
  const wholeOnlyBroken = !rules.allow_fractional && quantityMilli % 1000n !== 0n;
  if (wholeOnlyBroken || (step > 0n && quantityMilli % step !== 0n)) {
    issues.push('QTY_STEP_INVALID');
  }
  if (live && quantityMilli > quantityToMilli(availableUnits)) issues.push('OUT_OF_STOCK');
  return issues;
}

/** The fixed verdict order: store, geography, minimum, lines, coupon. */
const VERDICT_ORDER: readonly CheckoutVerdictCode[] = [
  'STORE_CLOSED',
  'OUT_OF_RANGE',
  'DELIVERY_UNAVAILABLE',
  'MIN_ORDER_NOT_MET',
  'ITEM_UNAVAILABLE',
  'OUT_OF_STOCK',
  'QTY_MIN_INVALID',
  'QTY_MAX_INVALID',
  'QTY_STEP_INVALID',
  'COUPON_INVALID',
  'COUPON_EXPIRED',
  'COUPON_LIMIT_REACHED',
  'COUPON_NOT_APPLICABLE',
  'COUPON_FIRST_ORDER_ONLY',
  'COUPON_MIN_ORDER_NOT_MET',
];

/** Deduplicates and orders verdict codes for a stable response. */
export function orderVerdicts(codes: Iterable<CheckoutVerdictCode>): CheckoutVerdictCode[] {
  const present = new Set(codes);
  return VERDICT_ORDER.filter((code) => present.has(code));
}
