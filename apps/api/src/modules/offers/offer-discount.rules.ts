import type { ErrorCode } from '@etarkari/shared/constants';
import type { DiscountType, OfferScope, OfferTarget } from '@etarkari/shared/enums';
import { moneyToPaisa } from '../products/variant-rules.js';

/**
 * Offer discount computation (T4.05, shared by quote now and
 * placement in T4.07; offer CRUD itself is T4.06). Pure: the
 * repository reads offer rows and customer facts, this file decides.
 *
 * The arithmetic mirrors the database exactly, because the quote
 * total must equal the placed total and `orders_validate_money`
 * (0001) is the backstop that would otherwise reject the order at
 * COMMIT:
 *
 *   - `percentage`: `round(eligible * value / 100, 2)` half-up in
 *     BigInt paisa, then capped by `max_discount_amount`. The DB
 *     caps against the whole `subtotal`; the API caps against the
 *     **eligible** subtotal (G9) — a targeted offer discounts only
 *     its lines, which is also what the catalog summary advertises
 *     (T4.02: product target, or category target matching the
 *     product's category or any ancestor).
 *   - `fixed_amount`: the value, clamped to the eligible subtotal
 *     (the DB clamps `discount_total` to the whole subtotal in
 *     `recalc_order_subtotals`; eligible is the tighter, honest
 *     clamp). `max_discount_amount` also caps it when set.
 *   - `free_delivery`: no goods discount; the delivery discount is
 *     the whole fee, because `orders_validate_money` only justifies
 *     a delivery discount equal to the fee. `max_discount_amount`
 *     therefore cannot partially apply and is ignored for this
 *     type (T4.06's CRUD should refuse the combination). A
 *     free-delivery offer with no fee left to waive — unpriced
 *     point, zero fee, or the store's `free_delivery_above`
 *     threshold already covering it (G10 stacking) — is
 *     `COUPON_NOT_APPLICABLE` rather than applied for zero benefit:
 *     applying it would burn a usage for nothing.
 *
 * Eligibility mirrors `guard_offer_redemption` (window, total and
 * per-user limits, first-order) plus the checks only the API can
 * make (scope/store, offer minimum against the whole subtotal —
 * the DB's own comparison in `orders_validate_money` — and the
 * eligible subtotal). The window is the guard's: redeemable from
 * `starts_at` through `ends_at` inclusive (`now() > ends_at` is
 * the refusal), even though the catalog summary stops advertising
 * at `ends_at`; placement is the authority the quote must match.
 *
 * Rejection precedence is fixed so a code that fails several rules
 * always answers the same code: generic `COUPON_INVALID` (unknown,
 * another store's, inactive, unapproved, not yet started — one
 * answer, no oracle for which), then `COUPON_EXPIRED`,
 * `COUPON_LIMIT_REACHED` (total, then per-user),
 * `COUPON_FIRST_ORDER_ONLY`, `COUPON_MIN_ORDER_NOT_MET`, and
 * finally `COUPON_NOT_APPLICABLE` (no eligible lines, no fee to
 * waive, or a computed discount that rounds to zero).
 */

/** One priced line as eligibility sees it. Money is BigInt paisa. */
export interface DiscountLine {
  productId: string;
  /** The product's category and every ancestor, nearest first; empty when uncategorized. */
  categoryAncestorIds: readonly string[];
  lineTotalPaisa: bigint;
}

/** An offer row plus its targets and this customer's redemption count. */
export interface OfferCandidate {
  id: string;
  scope: OfferScope;
  storeId: string | null;
  code: string | null;
  titleEn: string;
  titleNe: string;
  discountType: DiscountType;
  /** Decimal string: percent for `percentage`, NPR for `fixed_amount`, `"0.00"` for free delivery. */
  discountValue: string;
  maxDiscountAmount: string | null;
  minOrderAmount: string;
  appliesTo: OfferTarget;
  targetProductIds: readonly string[];
  targetCategoryIds: readonly string[];
  startsAt: Date;
  endsAt: Date;
  usageLimitTotal: number | null;
  usageLimitPerUser: number | null;
  usedCount: number;
  firstOrderOnly: boolean;
  approval: string;
  isActive: boolean;
  /** Unreleased redemptions by this customer (`guard_offer_redemption`'s count). */
  userRedemptionCount: number;
}

/** Everything one evaluation judges against. */
export interface DiscountContext {
  storeId: string;
  lines: readonly DiscountLine[];
  /** Sum of rounded line totals, paisa — the DB's `orders.subtotal`. */
  subtotalPaisa: bigint;
  /** Priced delivery fee in paisa, or null when the point is unpriced. */
  deliveryFeePaisa: bigint | null;
  /** Whether `free_delivery_above` already waives the fee for this subtotal. */
  thresholdCoversDelivery: boolean;
  /** Whether the customer has a prior non-cancelled/rejected order. */
  hasPriorOrder: boolean;
  /** The evaluation instant (the database's `now()` when read there). */
  now: Date;
}

/** The verdict for one offer: applied with amounts, or rejected with its code. */
export interface OfferEvaluation {
  offer: OfferCandidate;
  applied: boolean;
  rejectionCode: ErrorCode | null;
  /**
   * Whether the rejection is the generic `COUPON_INVALID`, whose
   * answer must not leak the offer's identity (another store's
   * code, a pending offer, a future campaign).
   */
  generic: boolean;
  eligibleSubtotalPaisa: bigint;
  /** Goods discount (`orders.discount_total`), paisa. Zero unless applied. */
  discountPaisa: bigint;
  /** Delivery discount attributable to this offer, paisa. Zero unless applied free delivery. */
  deliveryDiscountPaisa: bigint;
}

/** Total customer benefit of an applied offer — the auto-apply ranking key. */
export function benefitPaisa(evaluation: OfferEvaluation): bigint {
  return evaluation.discountPaisa + evaluation.deliveryDiscountPaisa;
}

/**
 * The eligible subtotal: rounded line totals of the lines the offer
 * targets. `all_products` is the whole subtotal; `products` matches
 * the product; `categories` matches the product's category or any
 * ancestor — the catalog summary's rule (T4.02), so what is
 * advertised is what discounts.
 */
export function eligibleSubtotalPaisa(
  offer: Pick<OfferCandidate, 'appliesTo' | 'targetProductIds' | 'targetCategoryIds'>,
  lines: readonly DiscountLine[],
  subtotalPaisa: bigint,
): bigint {
  if (offer.appliesTo === 'all_products') return subtotalPaisa;
  const productIds = new Set(offer.targetProductIds);
  const categoryIds = new Set(offer.targetCategoryIds);
  let sum = 0n;
  for (const line of lines) {
    const eligible =
      offer.appliesTo === 'products'
        ? productIds.has(line.productId)
        : line.categoryAncestorIds.some((id) => categoryIds.has(id));
    if (eligible) sum += line.lineTotalPaisa;
  }
  return sum;
}

/**
 * The goods discount for an eligible offer, before eligibility is
 * judged: percentage half-up then caps, fixed clamped then caps,
 * free delivery zero (its money is the delivery discount).
 */
export function goodsDiscountPaisa(
  offer: Pick<OfferCandidate, 'discountType' | 'discountValue' | 'maxDiscountAmount'>,
  eligiblePaisa: bigint,
): bigint {
  if (offer.discountType === 'free_delivery' || eligiblePaisa <= 0n) return 0n;
  let discount: bigint;
  if (offer.discountType === 'percentage') {
    // value is NUMERIC(12,2): "12.50" -> 1250 hundredths of a percent.
    // round(eligible * value / 100, 2) in paisa is
    // eligiblePaisa * valueHundredths / 10000, half-up — PostgreSQL
    // round(numeric, 2) on positive values.
    const valueHundredths = moneyToPaisa(offer.discountValue);
    discount = (eligiblePaisa * valueHundredths + 5000n) / 10000n;
  } else {
    discount = moneyToPaisa(offer.discountValue);
  }
  if (discount > eligiblePaisa) discount = eligiblePaisa;
  if (offer.maxDiscountAmount !== null) {
    const cap = moneyToPaisa(offer.maxDiscountAmount);
    if (discount > cap) discount = cap;
  }
  return discount;
}

/** Judges one offer against the context. Never throws: rejection is a value. */
export function evaluateOffer(offer: OfferCandidate, context: DiscountContext): OfferEvaluation {
  const eligible = eligibleSubtotalPaisa(offer, context.lines, context.subtotalPaisa);
  const rejected = (rejectionCode: ErrorCode, generic = false): OfferEvaluation => ({
    offer,
    applied: false,
    rejectionCode,
    generic,
    eligibleSubtotalPaisa: eligible,
    discountPaisa: 0n,
    deliveryDiscountPaisa: 0n,
  });

  // Generic first, and indistinguishable: another store's code, an
  // inactive/unapproved offer and a campaign that has not started
  // all answer COUPON_INVALID with no identity attached, so quoting
  // cannot probe which codes exist or when they launch.
  if (offer.scope === 'store' && offer.storeId !== context.storeId) {
    return rejected('COUPON_INVALID', true);
  }
  if (!offer.isActive || offer.approval !== 'approved' || context.now < offer.startsAt) {
    return rejected('COUPON_INVALID', true);
  }
  if (context.now > offer.endsAt) return rejected('COUPON_EXPIRED');
  // Total limit reads used_count, per-user reads unreleased
  // redemptions — exactly guard_offer_redemption's two counts.
  if (offer.usageLimitTotal !== null && offer.usedCount >= offer.usageLimitTotal) {
    return rejected('COUPON_LIMIT_REACHED');
  }
  if (offer.usageLimitPerUser !== null && offer.userRedemptionCount >= offer.usageLimitPerUser) {
    return rejected('COUPON_LIMIT_REACHED');
  }
  if (offer.firstOrderOnly && context.hasPriorOrder) {
    return rejected('COUPON_FIRST_ORDER_ONLY');
  }
  // The offer minimum compares the whole subtotal, as
  // orders_validate_money does — not the eligible part.
  if (context.subtotalPaisa < moneyToPaisa(offer.minOrderAmount)) {
    return rejected('COUPON_MIN_ORDER_NOT_MET');
  }
  if (eligible <= 0n) return rejected('COUPON_NOT_APPLICABLE');

  if (offer.discountType === 'free_delivery') {
    const fee = context.deliveryFeePaisa;
    if (fee === null || fee <= 0n || context.thresholdCoversDelivery) {
      return rejected('COUPON_NOT_APPLICABLE');
    }
    return {
      offer,
      applied: true,
      rejectionCode: null,
      generic: false,
      eligibleSubtotalPaisa: eligible,
      discountPaisa: 0n,
      deliveryDiscountPaisa: fee,
    };
  }

  const discount = goodsDiscountPaisa(offer, eligible);
  if (discount <= 0n) return rejected('COUPON_NOT_APPLICABLE');
  return {
    offer,
    applied: true,
    rejectionCode: null,
    generic: false,
    eligibleSubtotalPaisa: eligible,
    discountPaisa: discount,
    deliveryDiscountPaisa: 0n,
  };
}

/**
 * The best applied evaluation among auto-applied (`code IS NULL`)
 * candidates: greatest benefit, then soonest ending, then id — a
 * deterministic order a client can rely on between two quotes of
 * the same cart. Rejected and zero-benefit offers never win, so an
 * auto offer is never consumed for nothing.
 */
export function bestAutoOffer(
  candidates: readonly OfferCandidate[],
  context: DiscountContext,
): OfferEvaluation | null {
  let best: OfferEvaluation | null = null;
  for (const candidate of candidates) {
    const evaluation = evaluateOffer(candidate, context);
    if (!evaluation.applied || benefitPaisa(evaluation) <= 0n) continue;
    if (
      best === null ||
      benefitPaisa(evaluation) > benefitPaisa(best) ||
      (benefitPaisa(evaluation) === benefitPaisa(best) &&
        (evaluation.offer.endsAt < best.offer.endsAt ||
          (evaluation.offer.endsAt.getTime() === best.offer.endsAt.getTime() &&
            evaluation.offer.id < best.offer.id)))
    ) {
      best = evaluation;
    }
  }
  return best;
}
