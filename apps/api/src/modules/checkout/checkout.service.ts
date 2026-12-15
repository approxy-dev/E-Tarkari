import { Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { Errors } from '../../common/errors/app-error.js';
import type {
  CheckoutQuoteLine,
  CheckoutQuoteOffer,
  CheckoutQuoteRequest,
  CheckoutQuoteResponse,
  CheckoutVerdictCode,
} from '../../openapi/schemas/checkout.schema.js';
import { flashLineTotalPaisa, formatMilli, formatPaisa } from '../cart/cart.rules.js';
import { toFlashDealSummary } from '../home-feed/flash-deal.js';
import { OfferDiscountService } from '../offers/offer-discount.service.js';
import type { OfferEvaluation } from '../offers/offer-discount.rules.js';
import { moneyToPaisa, quantityToMilli } from '../products/variant-rules.js';
import { CheckoutRepository, type QuoteLineRow } from './checkout.repository.js';
import { lineIssues, orderVerdicts } from './checkout.rules.js';

/**
 * Checkout quote (T4.05), customer only by the global
 * `RolesGuard` and repeated here for internal callers.
 *
 * Decisions where the roadmap was silent, recorded in
 * `docs/phase4-notes.md` §5:
 *
 *   1. **Advisory verdicts, hard errors only for incoherence.**
 *      The quote answers 200 with itemised totals and `verdicts`
 *      naming every reason placement would refuse — closed store,
 *      out-of-range/unpriced point, minimum not met, unavailable
 *      or short lines, quantity-rule breaks, a rejected coupon —
 *      because the checkout screen needs totals and guidance from
 *      one answer, and a hard error would hide the rest. Hard
 *      errors are what cannot be priced: shape (422, the schema),
 *      a missing/unapproved store, another customer's cart or
 *      address, a missing variant (404), a variant of another
 *      store named against this one (422 `variant_store_mismatch`,
 *      the cart rule — pricing it here would be incoherent), an
 *      owned cart at another store (422 `cart_store_mismatch`),
 *      an empty cart (422 `cart_empty`), a past `scheduledFor`
 *      (422 `scheduled_for_past`).
 *   2. **The totals are placement's arithmetic.** Rounded line
 *      totals summed, the shared offer computation on the eligible
 *      subtotal, `delivery_quote`'s fee, the free-delivery
 *      threshold stacking with a coupon (G10), tax/packaging
 *      `"0.00"` (G12). A verdict-free quote totals exactly what
 *      placement derives at the same prices — proven against
 *      direct order inserts until T4.07 lands.
 *   3. **A code is the offer; no code auto-applies the best**
 *      (the discount service's rule). A rejected code still
 *      answers totals without it, `offer.applied: false` and the
 *      rejection in `verdicts`.
 *   4. **Nothing is written or reserved.** No cart row is created
 *      or touched (`carts.offer_id` is not consulted — the request
 *      is the authority), no stock is held, no usage consumed.
 *      Repeating a quote is free; placement re-validates all of
 *      it under lock.
 */

@Injectable()
export class CheckoutService {
  constructor(
    private readonly repo: CheckoutRepository,
    private readonly discounts: OfferDiscountService,
  ) {}

  /** `POST /me/checkout/quote`: the itemised estimate. Writes nothing. */
  async quote(
    caller: AuthenticatedUser,
    body: CheckoutQuoteRequest,
  ): Promise<CheckoutQuoteResponse> {
    if (caller.role !== 'customer') throw Errors.forbidden();
    if (body.scheduledFor !== undefined && new Date(body.scheduledFor) <= new Date()) {
      throw Errors.validation([{ field: 'scheduledFor', rule: 'scheduled_for_past' }]);
    }

    const point = await this.resolvePoint(caller.id, body);
    const store = await this.repo.storeQuote(
      body.storeId,
      point.latitude,
      point.longitude,
      body.scheduledFor ?? null,
    );
    if (store === null) throw Errors.notFound('store');

    const rows = await this.resolveLines(caller.id, body);
    const lines = rows.map((row) => this.priceLine(row));
    const subtotalPaisa = lines.reduce((sum, line) => sum + line.lineTotalPaisa, 0n);
    const feePaisa = store.fee === null ? null : moneyToPaisa(store.fee);
    const thresholdCoversDelivery =
      feePaisa !== null &&
      store.free_delivery_above !== null &&
      subtotalPaisa >= moneyToPaisa(store.free_delivery_above);

    const { evaluation, requestedCode } = await this.discounts.evaluate(null, {
      customerId: caller.id,
      storeId: body.storeId,
      lines: lines.map((line) => ({
        productId: line.row.product_id,
        categoryAncestorIds: line.row.category_ancestor_ids,
        lineTotalPaisa: line.lineTotalPaisa,
      })),
      subtotalPaisa,
      deliveryFeePaisa: feePaisa,
      thresholdCoversDelivery,
      offerCode: body.offerCode,
    });

    const discountPaisa = evaluation?.applied ? evaluation.discountPaisa : 0n;
    const offerDeliveryPaisa = evaluation?.applied ? evaluation.deliveryDiscountPaisa : 0n;
    const deliveryDiscountPaisa =
      feePaisa === null ? 0n : thresholdCoversDelivery ? feePaisa : offerDeliveryPaisa;
    const minOrderPaisa = store.min_order === null ? null : moneyToPaisa(store.min_order);
    const minOrderMet = minOrderPaisa !== null && subtotalPaisa >= minOrderPaisa;
    const priced = feePaisa !== null;
    const reason =
      store.reason === 'out_of_range' || store.reason === 'no_fee_tier'
        ? store.reason
        : store.open_now
          ? null
          : 'store_closed';

    const verdicts = orderVerdicts([
      ...(!store.open_now ? (['STORE_CLOSED'] as const) : []),
      ...(store.reason === 'out_of_range' ? (['OUT_OF_RANGE'] as const) : []),
      ...(store.reason === 'no_fee_tier' ? (['DELIVERY_UNAVAILABLE'] as const) : []),
      // An unpriced point has no minimum to judge (a zone could
      // raise it); the geography verdict already refuses.
      ...(priced && !minOrderMet ? (['MIN_ORDER_NOT_MET'] as const) : []),
      ...lines.flatMap((line) => line.issues),
      ...(requestedCode !== null && evaluation === null
        ? (['COUPON_INVALID'] as const)
        : evaluation !== null && !evaluation.applied && evaluation.rejectionCode !== null
          ? [evaluation.rejectionCode as CheckoutVerdictCode]
          : []),
    ]);

    return {
      storeId: body.storeId,
      cartId: body.cartId ?? null,
      addressId: body.addressId ?? null,
      lines: lines.map((line) => line.wire),
      subtotal: formatPaisa(subtotalPaisa),
      discount: formatPaisa(discountPaisa),
      deliveryFee: store.fee,
      deliveryDiscount: formatPaisa(deliveryDiscountPaisa),
      taxTotal: '0.00',
      packagingFee: '0.00',
      total:
        feePaisa === null
          ? null
          : formatPaisa(subtotalPaisa - discountPaisa + feePaisa - deliveryDiscountPaisa),
      minOrderAmount: store.min_order,
      minOrderMet,
      serviceable: priced && store.open_now,
      reason,
      storeOpen: store.open_now,
      distanceM: store.distance_m === null ? null : Math.round(Number(store.distance_m)),
      feeSource: priced ? (store.zone_covers ? 'zone' : 'tier') : null,
      freeDeliveryAbove: store.free_delivery_above,
      offer: toOfferWire(evaluation, requestedCode),
      verdicts,
      placeable: verdicts.length === 0,
    };
  }

  /** The delivery point: the caller's saved address (404 when not theirs), or raw coordinates. */
  private async resolvePoint(
    customerId: string,
    body: CheckoutQuoteRequest,
  ): Promise<{ latitude: number; longitude: number }> {
    if (body.addressId !== undefined) {
      const point = await this.repo.findAddressPoint(customerId, body.addressId);
      if (point === null) throw Errors.notFound('address');
      return point;
    }
    // The schema guarantees the pair when no addressId is given.
    return { latitude: body.latitude!, longitude: body.longitude! };
  }

  /**
   * The lines to price, in cart/input order. Cart: ownership and
   * active status are the one 404, another store's cart a 422, an
   * empty cart a 422 (there is nothing to itemise, and placement
   * refuses an itemless order). Items: a missing variant is 404,
   * a variant of another store 422 — live or not, pricing it
   * against this store would be incoherent; a non-live variant of
   * this store stays a priced line with `ITEM_UNAVAILABLE`.
   */
  private async resolveLines(
    customerId: string,
    body: CheckoutQuoteRequest,
  ): Promise<Array<{ row: QuoteLineRow; quantity: string }>> {
    if (body.cartId !== undefined) {
      const cart = await this.repo.findOwnedCart(customerId, body.cartId);
      if (cart === null || cart.status !== 'active') throw Errors.notFound('cart');
      if (cart.store_id !== body.storeId) {
        throw Errors.validation([{ field: 'cartId', rule: 'cart_store_mismatch' }]);
      }
      const rows = await this.repo.cartLines(body.cartId);
      if (rows.length === 0) {
        throw Errors.validation([{ field: 'cartId', rule: 'cart_empty' }]);
      }
      return rows.map((row) => ({ row, quantity: row.quantity! }));
    }
    const items = body.items!;
    const rows = await this.repo.variantLines(items.map((item) => item.variantId));
    const byId = new Map(rows.map((row) => [row.variant_id, row]));
    return items.map((item) => {
      const row = byId.get(item.variantId);
      if (row === undefined) throw Errors.notFound('variant');
      if (row.store_id !== body.storeId) {
        throw Errors.validation([{ field: 'items', rule: 'variant_store_mismatch' }]);
      }
      return { row, quantity: item.quantity };
    });
  }

  /** One line priced at the current price, with its issues judged. */
  private priceLine(input: { row: QuoteLineRow; quantity: string }): {
    row: QuoteLineRow;
    lineTotalPaisa: bigint;
    issues: CheckoutVerdictCode[];
    wire: CheckoutQuoteLine;
  } {
    const { row } = input;
    const quantityMilli = quantityToMilli(input.quantity);
    const totalPaisa = flashLineTotalPaisa(
      row.price,
      row.deal_price === null ? null : { dealPrice: row.deal_price, remaining: row.deal_remaining },
      input.quantity,
    ).totalPaisa;
    const issues = lineIssues(quantityMilli, row, row.is_live, row.available_units);
    return {
      row,
      lineTotalPaisa: totalPaisa,
      issues,
      wire: {
        variantId: row.variant_id,
        productId: row.product_id,
        productNameEn: row.product_name_en,
        productNameNe: row.product_name_ne,
        variantNameEn: row.variant_name_en,
        variantNameNe: row.variant_name_ne,
        unit: row.unit as CheckoutQuoteLine['unit'],
        quantity: formatMilli(quantityMilli),
        unitPrice: row.deal_price ?? row.price,
        regularUnitPrice: row.price,
        flashDeal: toFlashDealSummary(row, row.price),
        lineTotal: formatPaisa(totalPaisa),
        availableUnits: row.available_units,
        available: row.is_live,
        stockSufficient: row.is_live && quantityMilli <= quantityToMilli(row.available_units),
        issues,
      },
    };
  }
}

/**
 * The offer wire shape. A generic rejection (unknown code, another
 * store's, inactive, unapproved, not yet started) reveals nothing
 * but the typed code; a named rejection (expired, limit,
 * first-order, minimum, not applicable) carries the offer's
 * identity so the client can explain it. No code and no auto
 * offer is `null`, not a rejection.
 */
function toOfferWire(
  evaluation: OfferEvaluation | null,
  requestedCode: string | null,
): CheckoutQuoteOffer | null {
  if (evaluation === null) {
    if (requestedCode === null) return null;
    return {
      applied: false,
      offerId: null,
      code: requestedCode,
      titleEn: null,
      titleNe: null,
      scope: null,
      discountType: null,
      discount: '0.00',
      deliveryDiscount: '0.00',
      eligibleSubtotal: null,
      minOrderAmount: null,
      rejectionCode: 'COUPON_INVALID',
    };
  }
  const { offer } = evaluation;
  if (evaluation.generic) {
    return {
      applied: false,
      offerId: null,
      code: requestedCode,
      titleEn: null,
      titleNe: null,
      scope: null,
      discountType: null,
      discount: '0.00',
      deliveryDiscount: '0.00',
      eligibleSubtotal: null,
      minOrderAmount: null,
      rejectionCode: 'COUPON_INVALID',
    };
  }
  return {
    applied: evaluation.applied,
    offerId: offer.id,
    code: offer.code,
    titleEn: offer.titleEn,
    titleNe: offer.titleNe,
    scope: offer.scope,
    discountType: offer.discountType,
    discount: formatPaisa(evaluation.discountPaisa),
    deliveryDiscount: formatPaisa(evaluation.deliveryDiscountPaisa),
    eligibleSubtotal: formatPaisa(evaluation.eligibleSubtotalPaisa),
    minOrderAmount: offer.minOrderAmount,
    rejectionCode: evaluation.rejectionCode as CheckoutQuoteOffer['rejectionCode'],
  };
}
