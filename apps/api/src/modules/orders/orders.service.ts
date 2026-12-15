import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError, Errors } from '../../common/errors/app-error.js';
import { clampLimit, cursorPage, type CursorPage } from '../../common/pagination/pagination.js';
// Value imports: injected classes, decorator metadata (ADR 0002).
import { AuditService } from '../../common/audit/audit.service.js';
import { NotificationService } from '../../common/notifications/notification.service.js';
import { AppConfig } from '../../config/config.module.js';
import { randomDigits } from '../../crypto/random.js';
import { DbService, type TxClient } from '../../db/db.service.js';
import type { PaymentMethod, ResolutionType } from '@etarkari/shared/enums';
import type {
  CancelOrderRequest,
  OrderDetail,
  OrderPaymentSummary,
  OrderRefund,
  OrderSummary,
  OrdersQuery,
  PlaceOrderRequest,
  PlaceOrderResponse,
  ReorderResponse,
  ReorderSkippedItem,
} from '../../openapi/schemas/orders.schema.js';
import {
  flashLineTotalPaisa,
  formatMilli,
  formatPaisa,
  reorderSkipReason,
  trimMilli,
} from '../cart/cart.rules.js';
import { CartService, MAX_CART_LINES } from '../cart/cart.service.js';
import { CheckoutRepository, type QuoteLineRow } from '../checkout/checkout.repository.js';
import { lineIssues, orderVerdicts } from '../checkout/checkout.rules.js';
import { OfferDiscountService } from '../offers/offer-discount.service.js';
import { refundRoute } from '../payments/refunds.rules.js';
import { moneyToPaisa, quantityToMilli } from '../products/variant-rules.js';
import {
  OrdersRepository,
  type OrderDetailRow,
  type OrderHistoryRow,
  type OrderRefundRow,
  type OrderSummaryRow,
  type PaymentSummaryRow,
  type PlacedOrderItemRow,
  type PlacedOrderRow,
} from './orders.repository.js';
import {
  assertScheduledWindow,
  canCustomerCancel,
  decodeOrdersCursor,
  deliveryCodeHash,
  isOrderIdShape,
  fingerprintItems,
  normalizeInstructions,
  normalizeOfferCode,
  parseIdempotencyKey,
  paymentSummary as buildPaymentSummary,
  sameFingerprint,
  type OrderFingerprint,
} from './orders.rules.js';

/**
 * Order placement (T4.07), customer only by the global
 * `RolesGuard` and repeated here for internal callers.
 *
 * Decisions where the roadmap was silent, recorded in
 * `docs/phase4-notes.md` §7:
 *
 *   1. **One transaction, customer row locked first.** The lock
 *      closes the deletion race, serialises one customer's
 *      placements (a double-submit's second transaction waits, then
 *      replays the first's order — one order, one reservation),
 *      and makes the cart/address reads stable. Cross-customer
 *      oversell is decided by `reserve_item_stock`'s inventory row
 *      lock; lines insert sorted by product so shared products
 *      lock in one order. A refused placement rolls back whole —
 *      no partial order, reservation, redemption or debit.
 *   2. **Quote verdicts become hard errors, same codes, same
 *      order.** Placement re-judges exactly what the quote judged
 *      (the shared repository reads and `lineIssues`), then throws
 *      the first verdict in the quote's fixed order with the
 *      offending line's bounds in `params`. Hard incoherence
 *      (foreign cart/address, cross-store variant, empty cart) is
 *      the quote's 404/422 matrix unchanged.
 *   3. **Idempotency-Key required; replay is semantic.** First
 *      placement 201 with the delivery code; same key + same order
 *      200 with the original (`deliveryCode: null` — only the HMAC
 *      is stored); same key + different order 409
 *      `IDEMPOTENCY_CONFLICT`. The replay check runs before every
 *      state judgement, so a retry after the store closed, the
 *      schedule passed or COD was switched off still answers the
 *      order it placed.
 *   4. **COD and wallet place; eSewa/Khalti are 501.** COD honours
 *      `cod_enabled` (422 `PAYMENT_METHOD_UNAVAILABLE`) and writes
 *      no payment row — the DB records the cash at delivery.
 *      Wallet debits through the ledger in this transaction (the
 *      only wallet write the app role may make; `apply_wallet_txn`
 *      refuses a negative balance) beside a paid payment row, so
 *      insufficient balance rolls the order back. The Phase 4 goal
 *      is COD; wallet already works because the ledger supports it
 *      and the roadmap accepts `cod` and `wallet` until Phase 5.
 *   5. **Discount evaluated before the order insert** (the
 *      first-order check must not count the order being placed),
 *      redemption amount is the offer's total benefit
 *      (phase4-notes §5.3), tax/packaging are 0 (G12), and the
 *      response is re-read from the DB rows so the totals shown
 *      are the totals derived.
 */

/** The placement outcome: the order, and whether it is a replay. */
export interface PlaceOrderResult {
  order: PlaceOrderResponse;
  replayed: boolean;
}

interface PricedLine {
  row: QuoteLineRow;
  quantity: string;
  quantityMilli: bigint;
  lineTotalPaisa: bigint;
  issues: ReturnType<typeof lineIssues>;
}

@Injectable()
export class OrdersService {
  constructor(
    private readonly db: DbService,
    private readonly repo: OrdersRepository,
    private readonly checkoutRepo: CheckoutRepository,
    private readonly discounts: OfferDiscountService,
    private readonly cart: CartService,
    private readonly audit: AuditService,
    private readonly config: AppConfig,
    private readonly notifications: NotificationService,
  ) {}

  /** `POST /me/orders`: place, or replay the order this key placed. */
  async place(
    caller: AuthenticatedUser,
    body: PlaceOrderRequest,
    idempotencyKeyHeader: string | string[] | undefined,
    options: { ip?: string | null } = {},
  ): Promise<PlaceOrderResult> {
    if (caller.role !== 'customer') throw Errors.forbidden();
    const idempotencyKey = parseIdempotencyKey(idempotencyKeyHeader);

    return this.db.withTx(
      caller.id,
      async (client) => {
        const customer = await this.repo.lockCustomer(client, caller.id);
        if (customer === null || customer.deleted_at !== null) throw Errors.unauthorized();
        if (customer.status !== 'active') throw Errors.accountUnavailable();

        const existing = await this.repo.findByIdempotencyKey(client, caller.id, idempotencyKey);
        if (existing !== null) {
          const requested = await this.requestFingerprint(client, caller.id, body);
          if (
            !sameFingerprint(
              requested,
              existingFingerprint(existing, await this.repo.orderItems(client, existing.id)),
            )
          ) {
            throw new AppError('IDEMPOTENCY_CONFLICT');
          }
          const items = await this.repo.orderItems(client, existing.id);
          return { order: toWire(existing, items, null), replayed: true };
        }

        // Maintenance (T7.02): refuse new orders while the switch
        // is on, after the replay check above so a retry of an
        // already-placed order still answers it. In-flight
        // orders, payments and store/rider/admin flows are
        // untouched — work drains, nothing new starts. There is
        // no admin bypass: placement is customer-only.
        if (await this.repo.maintenanceMode(client)) {
          throw new AppError('MAINTENANCE_MODE');
        }
        // Online methods place only when the provider is enabled
        // with merchant credentials (T11.05); the order then pends
        // unpaid until initiation + the verified callback pay it.
        // Disabled (the COD-only pilot) refuses 501, writing
        // nothing — the same fail-loud shape initiation uses.
        if (
          (body.paymentMethod === 'esewa' && !this.config.ESEWA_ENABLED) ||
          (body.paymentMethod === 'khalti' && !this.config.KHALTI_ENABLED)
        ) {
          throw Errors.notImplemented(
            `${body.paymentMethod} payments are not enabled (no merchant ` +
              'credentials configured). See docs/runbooks/providers.md.',
          );
        }
        if (body.scheduledFor !== undefined) {
          assertScheduledWindow(new Date(body.scheduledFor), new Date());
        }
        if (body.paymentMethod === 'cod' && !(await this.repo.codEnabled(client))) {
          throw new AppError('PAYMENT_METHOD_UNAVAILABLE', { paymentMethod: 'cod' });
        }

        const address = await this.repo.findOwnedAddress(client, caller.id, body.addressId);
        if (address === null) throw Errors.notFound('address');
        const store = await this.checkoutRepo.storeQuote(
          body.storeId,
          address.latitude,
          address.longitude,
          body.scheduledFor ?? null,
          client,
        );
        if (store === null) throw Errors.notFound('store');

        const lines = await this.resolveLines(client, caller.id, body);
        const subtotalPaisa = lines.reduce((sum, line) => sum + line.lineTotalPaisa, 0n);
        const feePaisa = store.fee === null ? null : moneyToPaisa(store.fee);
        const thresholdCoversDelivery =
          feePaisa !== null &&
          store.free_delivery_above !== null &&
          subtotalPaisa >= moneyToPaisa(store.free_delivery_above);

        // The quote's verdicts, thrown: first in the fixed order,
        // before any write. The coupon is judged only once the
        // order itself is placeable — its verdict ranks last.
        const verdicts = orderVerdicts([
          ...(!store.open_now ? (['STORE_CLOSED'] as const) : []),
          ...(store.reason === 'out_of_range' ? (['OUT_OF_RANGE'] as const) : []),
          ...(store.reason === 'no_fee_tier' ? (['DELIVERY_UNAVAILABLE'] as const) : []),
          ...(feePaisa !== null &&
          store.min_order !== null &&
          subtotalPaisa < moneyToPaisa(store.min_order)
            ? (['MIN_ORDER_NOT_MET'] as const)
            : []),
          ...lines.flatMap((line) => line.issues),
        ]);
        if (verdicts.length > 0) {
          throw verdictError(verdicts[0]!, { store, lines, subtotalPaisa });
        }

        // Before the order insert: the first-order check counts
        // prior orders and must not see this one (phase4-notes §5.3).
        const { evaluation, requestedCode } = await this.discounts.evaluate(client, {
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
        if (requestedCode !== null && (evaluation === null || !evaluation.applied)) {
          throw new AppError(evaluation?.rejectionCode ?? 'COUPON_INVALID', {
            offerCode: requestedCode,
          });
        }
        const applied = evaluation?.applied ? evaluation : null;
        const discountPaisa = applied?.discountPaisa ?? 0n;
        const deliveryDiscountPaisa = thresholdCoversDelivery
          ? (feePaisa ?? 0n)
          : (applied?.deliveryDiscountPaisa ?? 0n);
        const totalPaisa = subtotalPaisa - discountPaisa + (feePaisa ?? 0n) - deliveryDiscountPaisa;

        if (body.paymentMethod === 'wallet' && totalPaisa > 0n) {
          const balance = await this.repo.walletBalance(client, caller.id);
          if (moneyToPaisa(balance) < totalPaisa) {
            throw new AppError('INSUFFICIENT_WALLET_BALANCE', {
              total: formatPaisa(totalPaisa),
              balance,
            });
          }
        }

        const orderId = randomUUID();
        const deliveryCode = randomDigits(4);
        await this.repo.insertOrder(client, {
          id: orderId,
          storeId: body.storeId,
          customerId: caller.id,
          addressId: body.addressId,
          // The address's recipient when set, else the account's —
          // the order columns are NOT NULL, the address's are not.
          recipientName: address.recipient_name ?? customer.full_name,
          recipientPhone: address.recipient_phone ?? customer.phone,
          deliveryAddressText: address.address_text,
          latitude: address.latitude,
          longitude: address.longitude,
          deliveryInstructions: normalizeInstructions(body.deliveryInstructions),
          scheduledFor: body.scheduledFor ?? null,
          offerId: applied?.offer.id ?? null,
          discountTotal: formatPaisa(discountPaisa),
          deliveryDiscount: formatPaisa(deliveryDiscountPaisa),
          paymentMethod: body.paymentMethod,
          // A zero-total wallet order owes nothing and can carry no
          // payment row (`amount > 0`); it is paid by construction.
          paymentStatus: body.paymentMethod === 'wallet' && totalPaisa === 0n ? 'paid' : 'pending',
          deliveryCodeHash: deliveryCodeHash(
            this.config.requireSecret('HMAC_KEY'),
            orderId,
            deliveryCode,
          ),
          idempotencyKey,
        });

        // Sorted by product: reservation locks inventory rows in a
        // deterministic order across concurrent placements.
        const insertOrder = [...lines].sort(
          (a, b) =>
            a.row.product_id.localeCompare(b.row.product_id) ||
            a.row.variant_id.localeCompare(b.row.variant_id),
        );
        await this.repo.insertItems(
          client,
          orderId,
          insertOrder.map((line) => ({
            variantId: line.row.variant_id,
            quantity: formatMilli(line.quantityMilli),
          })),
        );

        // Flash-deal claim check (0032): fill_order_item claimed
        // deal stock atomically; if a concurrent checkout took the
        // cap (or the deal expired) between our pricing read and
        // the insert, the derived subtotal differs from the quote
        // arithmetic — refuse with PRICE_CHANGED and roll the whole
        // placement back rather than silently charging regular.
        const placedEarly = await this.repo.findOrder(client, orderId);
        if (moneyToPaisa(placedEarly.subtotal) !== subtotalPaisa) {
          throw new AppError('PRICE_CHANGED', {
            subtotal: placedEarly.subtotal,
            expectedSubtotal: formatPaisa(subtotalPaisa),
          });
        }

        if (applied !== null) {
          await this.repo.insertRedemption(client, {
            offerId: applied.offer.id,
            customerId: caller.id,
            orderId,
            discountAmount: formatPaisa(applied.discountPaisa + applied.deliveryDiscountPaisa),
          });
        }

        if (body.paymentMethod === 'wallet' && totalPaisa > 0n) {
          await this.repo.debitWallet(client, {
            customerId: caller.id,
            orderId,
            amount: formatPaisa(totalPaisa),
          });
        }

        if (body.cartId !== undefined) {
          const converted = await this.repo.convertCart(client, body.cartId);
          if (converted !== 1) {
            throw Errors.internal(`cart ${body.cartId} was not active at conversion`);
          }
        }

        const placed = await this.repo.findOrder(client, orderId);
        const items = await this.repo.orderItems(client, orderId);
        await this.audit.record(client, {
          actorUserId: caller.id,
          action: 'order.place',
          entityType: 'order',
          entityId: orderId,
          data: {
            storeId: body.storeId,
            orderNumber: placed.order_number,
            paymentMethod: body.paymentMethod,
            total: placed.total,
            itemCount: items.length,
            offerId: placed.offer_id,
            scheduledFor: placed.scheduled_for,
          },
          ip: options.ip ?? null,
        });

        // T7.06: customer confirmation + the store's new-order
        // alert (owner and every staff hand — whoever is at the
        // bench accepts), in this transaction. A replay returns
        // above and enqueues nothing; the dedupe keys make even a
        // re-run of this block a no-op.
        const context = await this.notifications.orderContext(client, orderId);
        if (context !== null) {
          const storeRecipients = await this.notifications.storeUserIds(
            client,
            context.storeId,
            'all',
          );
          await this.notifications.enqueueMany(client, [
            {
              userId: context.customerId,
              templateKey: 'orderPlaced',
              params: {
                orderNumber: context.orderNumber,
                storeNameEn: context.storeNameEn,
                storeNameNe: context.storeNameNe,
              },
              dedupeKey: `order.placed:${orderId}`,
              data: { entityType: 'order', entityId: orderId, orderId, storeId: context.storeId },
            },
            ...storeRecipients.map((userId) => ({
              userId,
              templateKey: 'storeNewOrder' as const,
              params: { orderNumber: context.orderNumber, amount: context.total },
              dedupeKey: `order.placed_store:${orderId}`,
              data: { entityType: 'order', entityId: orderId, orderId, storeId: context.storeId },
            })),
          ]);
        }

        return {
          order: toWire(placed, orderByInput(items, lines), deliveryCode),
          replayed: false,
        };
      },
      // Deadlock/serialization retries are safe: the transaction
      // rolled back whole, and the idempotency check inside makes
      // a re-run answer the placed order instead of placing twice.
      { retries: 2 },
    );
  }

  /** `GET /me/orders`: the caller's orders, newest first, keyset-paged. */
  async list(caller: AuthenticatedUser, query: OrdersQuery): Promise<CursorPage<OrderSummary>> {
    if (caller.role !== 'customer') throw Errors.forbidden();
    // Decode before the database: a malformed cursor is a 422
    // about the request, answered the same for every caller.
    const cursor = query.cursor === undefined ? null : decodeOrdersCursor(query.cursor);
    const limit = clampLimit(query.limit);
    const rows = await this.repo.listOrders(caller.id, {
      status: query.status ?? null,
      cursor,
      fetchLimit: limit + 1,
    });
    return cursorPage(rows, limit, toSummary, (row) => ({
      t: row.placed_at_cursor,
      id: row.id,
    }));
  }

  /** `GET /me/orders/:id`: the caller's order in full, or the ownership 404. */
  async detail(caller: AuthenticatedUser, orderId: string): Promise<OrderDetail> {
    if (caller.role !== 'customer') throw Errors.forbidden();
    if (!isOrderIdShape(orderId)) throw Errors.notFound('order');
    const row = await this.repo.findOwnedOrderDetail(caller.id, orderId);
    if (row === null) throw Errors.notFound('order');
    const [items, history, refunds, summary] = await Promise.all([
      this.repo.orderItems(undefined, orderId),
      this.repo.statusHistory(orderId),
      this.repo.refunds(orderId),
      this.repo.paymentSummary(orderId),
    ]);
    return toDetail(row, items, history, refunds, summary);
  }

  /**
   * `POST /me/orders/:id/cancel`: cancel from
   * `pending`/`accepted`/`preparing` with a required reason.
   * Customer row locked first (the placement serialisation
   * point), then the order row, so a concurrent store transition
   * or double-tap is decided by whoever locks first and the
   * loser re-reads the decided status. The update's triggers do
   * the rest — stock and coupon released, prepaid refund queued,
   * history written with this caller as actor (`withTx` sets
   * `app.user_id`) — and the answer is the detail re-read inside
   * the same transaction, refund row included.
   */
  async cancel(
    caller: AuthenticatedUser,
    orderId: string,
    body: CancelOrderRequest,
    options: { ip?: string | null } = {},
  ): Promise<OrderDetail> {
    if (caller.role !== 'customer') throw Errors.forbidden();
    if (!isOrderIdShape(orderId)) throw Errors.notFound('order');
    const reason = body.reason.trim();
    return this.db.withTx(
      caller.id,
      async (client) => {
        const customer = await this.repo.lockCustomer(client, caller.id);
        if (customer === null || customer.deleted_at !== null) throw Errors.unauthorized();
        // A suspended customer may still cancel: it only releases
        // stock and queues their money back. Placement refuses
        // them; trapping their reservation would help nobody.
        const locked = await this.repo.lockOwnedOrder(client, caller.id, orderId);
        if (locked === null) throw Errors.notFound('order');
        if (!canCustomerCancel(locked.status)) {
          throw new AppError('INVALID_ORDER_STATE', {
            fromStatus: locked.status,
            toStatus: 'cancelled',
          });
        }
        const updated = await this.repo.cancelOrder(client, {
          orderId,
          customerId: caller.id,
          reason,
        });
        if (updated !== 1) {
          throw new AppError('INVALID_ORDER_STATE', {
            fromStatus: locked.status,
            toStatus: 'cancelled',
          });
        }
        const row = await this.repo.findOwnedOrderDetail(caller.id, orderId, client);
        const items = await this.repo.orderItems(client, orderId);
        const history = await this.repo.statusHistory(orderId, client);
        const refunds = await this.repo.refunds(orderId, client);
        const summary = await this.repo.paymentSummary(orderId, client);
        // The refund this cancel queued, if prepaid money existed:
        // the pending row the trigger just wrote for the full
        // paid remainder. Named in the audit so support can follow
        // the money without joining.
        const queued = refunds.filter((refund) => refund.status === 'pending').at(-1);
        await this.audit.record(client, {
          actorUserId: caller.id,
          action: 'order.cancel',
          entityType: 'order',
          entityId: orderId,
          data: {
            fromStatus: locked.status,
            reason,
            paymentMethod: locked.payment_method,
            total: locked.total,
            refundQueued: queued?.amount ?? null,
          },
          ip: options.ip ?? null,
        });
        // T7.06: the customer's record and the store's alert, in
        // this transaction. Whoever cancelled, both sides hear it
        // from the system rather than discovering it in a queue.
        const context = await this.notifications.orderContext(client, orderId);
        if (context !== null) {
          const storeRecipients = await this.notifications.storeUserIds(
            client,
            context.storeId,
            'all',
          );
          await this.notifications.enqueueMany(client, [
            {
              userId: context.customerId,
              templateKey: 'orderCancelled',
              params: {
                orderNumber: context.orderNumber,
                storeNameEn: context.storeNameEn,
                storeNameNe: context.storeNameNe,
              },
              dedupeKey: `order.cancelled:${orderId}`,
              data: { entityType: 'order', entityId: orderId, orderId, storeId: context.storeId },
            },
            ...storeRecipients.map((userId) => ({
              userId,
              templateKey: 'storeOrderCancelled' as const,
              params: { orderNumber: context.orderNumber },
              dedupeKey: `order.cancelled_store:${orderId}`,
              data: { entityType: 'order', entityId: orderId, orderId, storeId: context.storeId },
            })),
          ]);
        }
        return toDetail(row!, items, history, refunds, summary);
      },
      // A deadlock against a store transition rolls back whole;
      // the re-run re-judges the status under the locks, so it
      // answers the decided state instead of cancelling twice.
      { retries: 2 },
    );
  }

  /**
   * `POST /me/orders/:id/reorder` (T5.07): a fresh cart at the
   * source order's store from its snapshot lines, at current
   * prices. Decisions, recorded in phase5-notes §7:
   *
   *   - **Any status reorders.** Reorder reads snapshots and
   *     writes a cart; it never touches the source order, so a
   *     cancelled/rejected order (the prime reorder case) and a
   *     zero-total replacement order (its claimed quantities become
   *     a normally-priced cart — free goods do not reorder free)
   *     behave exactly like a delivered one.
   *   - **Ordered quantity, snapshot price as the flag baseline.**
   *     The cart line quantity is what was ordered, not
   *     `quantity_fulfilled` (what the bench packed, possibly
   *     zero); its `unit_price_at_add` is the source snapshot unit
   *     price, so the cart's existing `priceChanged` flag means
   *     "moved since that order" while totals price at current.
   *   - **Replace, never merge — and only on success.** An
   *     existing active cart at the store is abandoned for the
   *     fresh one; merging would silently double quantities. When
   *     no line can be added nothing is written and the existing
   *     cart answers untouched, so reordering a dead order cannot
   *     destroy a cart being built.
   *   - **Skips are reported, never clamped** (`reorderSkipReason`):
   *     a line a plain cart add would refuse today is skipped with
   *     its reason; the rest still land.
   *
   * Customer row locked first (the shared serialisation point, so
   * parallel reorders/adds cannot interleave cart replacement),
   * then the source read scoped by `customer_id` — another
   * customer's order, a missing id and a malformed id are the one
   * ownership 404. A suspended customer may reorder, as they may
   * build a cart and cancel; placement is where suspension bites.
   * Audited as `order.reorder` when a cart is actually built —
   * unlike plain cart mutations (no audit, T4.04), replacing a
   * cart discards the customer's existing lines, which is exactly
   * the "my cart disappeared" event support must be able to see.
   * The all-skipped no-write answer audits nothing.
   */
  async reorder(
    caller: AuthenticatedUser,
    orderId: string,
    options: { ip?: string | null } = {},
  ): Promise<ReorderResponse> {
    if (caller.role !== 'customer') throw Errors.forbidden();
    if (!isOrderIdShape(orderId)) throw Errors.notFound('order');
    return this.db.withTx(
      caller.id,
      async (client) => {
        const customer = await this.repo.lockCustomer(client, caller.id);
        if (customer === null || customer.deleted_at !== null) throw Errors.unauthorized();
        const source = await this.repo.findOwnedReorderSource(client, caller.id, orderId);
        if (source === null) throw Errors.notFound('order');

        // Defensive merge: placement admits each variant once, so
        // duplicate snapshot lines should not exist; if they ever
        // do, one cart line carries their summed quantity (the
        // cart's one-line-per-variant unique demands it).
        const merged = new Map<string, (typeof source.lines)[number] & { quantityMilli: bigint }>();
        for (const line of source.lines) {
          const existing = merged.get(line.variant_id);
          if (existing === undefined) {
            merged.set(line.variant_id, { ...line, quantityMilli: quantityToMilli(line.quantity) });
          } else {
            existing.quantityMilli += quantityToMilli(line.quantity);
          }
        }

        const addable: { variantId: string; quantity: string; unitPriceAtAdd: string }[] = [];
        const skippedItems: ReorderSkippedItem[] = [];
        for (const line of merged.values()) {
          const reason =
            reorderSkipReason(line.quantityMilli, line) ??
            (addable.length >= MAX_CART_LINES ? ('cart_limit_reached' as const) : null);
          if (reason === null) {
            addable.push({
              variantId: line.variant_id,
              quantity: formatMilli(line.quantityMilli),
              unitPriceAtAdd: line.unit_price,
            });
          } else {
            skippedItems.push({
              variantId: line.variant_id,
              productNameEn: line.product_name_en,
              productNameNe: line.product_name_ne,
              variantNameEn: line.variant_name_en,
              variantNameNe: line.variant_name_ne,
              unit: line.unit as ReorderSkippedItem['unit'],
              quantity: formatMilli(line.quantityMilli),
              originalUnitPrice: line.unit_price,
              currentUnitPrice: line.current_unit_price,
              // The cart view's mask: a non-live line advertises no
              // orderable stock, whatever the shelf holds.
              availableUnits: line.is_live ? trimMilli(quantityToMilli(line.available_units)) : '0',
              reason,
            });
          }
        }

        if (addable.length === 0) {
          const cart = await this.cart.currentEnvelope(client, caller.id, source.store_id);
          return {
            sourceOrderId: source.id,
            ...cart,
            replacedExistingCart: false,
            addedItemCount: 0,
            skippedItems,
          };
        }

        const { cart, replacedCartId } = await this.cart.replaceWithReorderLines(
          client,
          caller.id,
          source.store_id,
          addable,
        );
        await this.audit.record(client, {
          actorUserId: caller.id,
          action: 'order.reorder',
          entityType: 'order',
          entityId: source.id,
          data: {
            storeId: source.store_id,
            orderNumber: source.order_number,
            sourceStatus: source.status,
            replacementOrder: source.replacement_return_id !== null,
            cartId: cart.cart?.id ?? null,
            replacedCartId,
            addedItemCount: addable.length,
            skippedItemCount: skippedItems.length,
            subtotal: cart.subtotal,
          },
          ip: options.ip ?? null,
        });
        return {
          sourceOrderId: source.id,
          ...cart,
          replacedExistingCart: replacedCartId !== null,
          addedItemCount: addable.length,
          skippedItems,
        };
      },
      // A deadlock rolls back whole; the re-run re-judges every
      // line against the then-current catalog, so it answers the
      // decided cart instead of replacing twice.
      { retries: 2 },
    );
  }

  /**
   * The request's semantic fingerprint for replay judgement. A
   * cart selection reads the cart's lines in whatever state the
   * cart now is (converted by the original placement, normally);
   * a cart that is missing or another customer's cannot be the
   * order this key placed, so it fingerprints as a mismatch
   * rather than leaking a 404 under a used key.
   */
  private async requestFingerprint(
    client: TxClient,
    customerId: string,
    body: PlaceOrderRequest,
  ): Promise<OrderFingerprint> {
    let items: Map<string, bigint>;
    if (body.cartId !== undefined) {
      const cart = await this.checkoutRepo.findOwnedCart(customerId, body.cartId, client);
      if (cart === null) {
        items = new Map([['missing-cart', 0n]]);
      } else {
        const rows = await this.checkoutRepo.cartLines(body.cartId, client);
        items = fingerprintItems(
          rows.map((row) => ({ variantId: row.variant_id, quantity: row.quantity! })),
        );
      }
    } else {
      items = fingerprintItems(body.items!);
    }
    return {
      storeId: body.storeId,
      addressId: body.addressId,
      paymentMethod: body.paymentMethod,
      scheduledForMs:
        body.scheduledFor === undefined ? null : new Date(body.scheduledFor).getTime(),
      deliveryInstructions: normalizeInstructions(body.deliveryInstructions),
      offerCode: normalizeOfferCode(body.offerCode),
      items,
    };
  }

  /**
   * The lines to place, in cart/input order — the quote's hard
   * errors unchanged: foreign/non-active cart and missing variant
   * are the one 404, a cart or variant of another store and an
   * empty cart are 422s. State the quote itemised as verdicts
   * (unavailable, short, mis-quantitied) is priced here and
   * thrown by the caller.
   */
  private async resolveLines(
    client: TxClient,
    customerId: string,
    body: PlaceOrderRequest,
  ): Promise<PricedLine[]> {
    let resolved: Array<{ row: QuoteLineRow; quantity: string }>;
    if (body.cartId !== undefined) {
      const cart = await this.checkoutRepo.findOwnedCart(customerId, body.cartId, client);
      if (cart === null || cart.status !== 'active') throw Errors.notFound('cart');
      if (cart.store_id !== body.storeId) {
        throw Errors.validation([{ field: 'cartId', rule: 'cart_store_mismatch' }]);
      }
      const rows = await this.checkoutRepo.cartLines(body.cartId, client);
      if (rows.length === 0) {
        throw Errors.validation([{ field: 'cartId', rule: 'cart_empty' }]);
      }
      resolved = rows.map((row) => ({ row, quantity: row.quantity! }));
    } else {
      const items = body.items!;
      const rows = await this.checkoutRepo.variantLines(
        items.map((item) => item.variantId),
        client,
      );
      const byId = new Map(rows.map((row) => [row.variant_id, row]));
      resolved = items.map((item) => {
        const row = byId.get(item.variantId);
        if (row === undefined) throw Errors.notFound('variant');
        if (row.store_id !== body.storeId) {
          throw Errors.validation([{ field: 'items', rule: 'variant_store_mismatch' }]);
        }
        return { row, quantity: item.quantity };
      });
    }
    return resolved.map(({ row, quantity }) => {
      const quantityMilli = quantityToMilli(quantity);
      return {
        row,
        quantity,
        quantityMilli,
        lineTotalPaisa: flashLineTotalPaisa(
          row.price,
          row.deal_price === null
            ? null
            : { dealPrice: row.deal_price, remaining: row.deal_remaining },
          quantity,
        ).totalPaisa,
        issues: lineIssues(quantityMilli, row, row.is_live, row.available_units),
      };
    });
  }
}

/** The placed order's fingerprint, from its stored rows. */
function existingFingerprint(
  order: PlacedOrderRow,
  items: readonly PlacedOrderItemRow[],
): OrderFingerprint {
  return {
    storeId: order.store_id,
    addressId: order.delivery_address_id,
    paymentMethod: order.payment_method,
    scheduledForMs: order.scheduled_for_ms === null ? null : Number(order.scheduled_for_ms),
    deliveryInstructions: normalizeInstructions(order.delivery_instructions),
    offerCode: normalizeOfferCode(order.offer_code),
    items: fingerprintItems(
      items.map((item) => ({ variantId: item.variant_id, quantity: item.quantity })),
    ),
  };
}

/** The first quote verdict as the hard error placement throws. */
function verdictError(
  code: ReturnType<typeof orderVerdicts>[number],
  context: {
    store: { distance_m: string | null; min_order: string | null };
    lines: readonly PricedLine[];
    subtotalPaisa: bigint;
  },
): AppError {
  switch (code) {
    case 'OUT_OF_RANGE':
      return new AppError(code, {
        distanceM:
          context.store.distance_m === null ? 0 : Math.round(Number(context.store.distance_m)),
      });
    case 'MIN_ORDER_NOT_MET':
      return new AppError(code, {
        minOrderAmount: context.store.min_order ?? '0.00',
        subtotal: formatPaisa(context.subtotalPaisa),
      });
    case 'ITEM_UNAVAILABLE':
    case 'OUT_OF_STOCK':
    case 'QTY_MIN_INVALID':
    case 'QTY_MAX_INVALID':
    case 'QTY_STEP_INVALID': {
      const line = context.lines.find((candidate) => candidate.issues.includes(code))!;
      const params: Record<string, string> = {
        variantId: line.row.variant_id,
        quantity: formatMilli(line.quantityMilli),
      };
      if (code === 'QTY_MIN_INVALID') {
        params.minOrderQty = formatMilli(quantityToMilli(line.row.min_order_qty));
      } else if (code === 'QTY_MAX_INVALID' && line.row.max_order_qty !== null) {
        params.maxOrderQty = formatMilli(quantityToMilli(line.row.max_order_qty));
      } else if (code === 'QTY_STEP_INVALID') {
        params.qtyStep = formatMilli(quantityToMilli(line.row.qty_step));
      } else if (code === 'OUT_OF_STOCK') {
        params.availableUnits = trimMilli(quantityToMilli(line.row.available_units));
      }
      return new AppError(code, params);
    }
    default:
      // STORE_CLOSED and DELIVERY_UNAVAILABLE carry no bound to name.
      return new AppError(code);
  }
}

/** Snapshot items back in cart/input order for the 201. */
function orderByInput(
  items: readonly PlacedOrderItemRow[],
  lines: readonly PricedLine[],
): PlacedOrderItemRow[] {
  const byVariant = new Map(items.map((item) => [item.variant_id, item]));
  return lines.map((line) => byVariant.get(line.row.variant_id)!);
}

function toWire(
  order: PlacedOrderRow,
  items: readonly PlacedOrderItemRow[],
  deliveryCode: string | null,
): PlaceOrderResponse {
  return {
    id: order.id,
    orderNumber: order.order_number,
    storeId: order.store_id,
    status: order.status as PlaceOrderResponse['status'],
    paymentMethod: order.payment_method as PlaceOrderResponse['paymentMethod'],
    paymentStatus: order.payment_status as PlaceOrderResponse['paymentStatus'],
    subtotal: order.subtotal,
    discount: order.discount_total,
    deliveryFee: order.delivery_fee,
    deliveryDiscount: order.delivery_discount,
    taxTotal: order.tax_total,
    packagingFee: order.packaging_fee,
    total: order.total,
    offerId: order.offer_id,
    deliveryCode,
    items: items.map((item) => ({
      variantId: item.variant_id,
      productNameEn: item.product_name_en,
      productNameNe: item.product_name_ne,
      variantNameEn: item.variant_name_en,
      variantNameNe: item.variant_name_ne,
      unit: item.unit as PlaceOrderResponse['items'][number]['unit'],
      quantity: item.quantity,
      unitPrice: item.unit_price,
      originalUnitPrice: item.original_unit_price,
      flashDealId: item.flash_deal_id,
      flashDealQty: item.flash_deal_qty,
      discountAmount: item.discount_amount,
      lineTotal: item.line_total,
    })),
    placedAt: order.placed_at,
    scheduledFor: order.scheduled_for,
  };
}

/** One list card from its row. */
function toSummary(row: OrderSummaryRow): OrderSummary {
  return {
    id: row.id,
    orderNumber: row.order_number,
    store: {
      id: row.store_id,
      slug: row.store_slug,
      nameEn: row.store_name_en,
      nameNe: row.store_name_ne,
      logoUrl: row.store_logo_url,
      phone: row.store_phone,
    },
    status: row.status as OrderSummary['status'],
    paymentMethod: row.payment_method as OrderSummary['paymentMethod'],
    paymentStatus: row.payment_status as OrderSummary['paymentStatus'],
    total: row.total,
    itemCount: row.item_count,
    placedAt: row.placed_at,
    scheduledFor: row.scheduled_for,
  };
}

/** The detail from its rows — snapshots as stored, no delivery code (decision 6). */
function toDetail(
  row: OrderDetailRow,
  items: readonly PlacedOrderItemRow[],
  history: readonly OrderHistoryRow[],
  refunds: readonly OrderRefundRow[],
  summary: PaymentSummaryRow,
): OrderDetail {
  return {
    ...toSummary(row),
    subtotal: row.subtotal,
    discount: row.discount_total,
    deliveryFee: row.delivery_fee,
    deliveryDiscount: row.delivery_discount,
    taxTotal: row.tax_total,
    packagingFee: row.packaging_fee,
    offerId: row.offer_id,
    offerCode: row.offer_code,
    items: items.map((item) => ({
      id: item.id,
      variantId: item.variant_id,
      productNameEn: item.product_name_en,
      productNameNe: item.product_name_ne,
      variantNameEn: item.variant_name_en,
      variantNameNe: item.variant_name_ne,
      unit: item.unit as OrderDetail['items'][number]['unit'],
      quantity: item.quantity,
      quantityFulfilled: item.quantity_fulfilled,
      unitPrice: item.unit_price,
      originalUnitPrice: item.original_unit_price,
      flashDealId: item.flash_deal_id,
      flashDealQty: item.flash_deal_qty,
      discountAmount: item.discount_amount,
      lineTotal: item.line_total,
      isReturnable: item.is_returnable,
      isRefundable: item.is_refundable,
      returnWindowHours: item.return_window_hours,
    })),
    delivery: {
      addressId: row.delivery_address_id,
      recipientName: row.recipient_name,
      recipientPhone: row.recipient_phone,
      addressText: row.delivery_address_text,
      latitude: row.latitude,
      longitude: row.longitude,
      instructions: row.delivery_instructions,
      distanceM: row.delivery_distance_m,
    },
    statusHistory: history.map((entry) => ({
      fromStatus: entry.from_status as OrderDetail['statusHistory'][number]['fromStatus'],
      toStatus: entry.to_status as OrderDetail['statusHistory'][number]['toStatus'],
      at: entry.at,
    })),
    refunds: refunds.map(toOrderRefund),
    paymentSummary: toPaymentSummary(row, summary),
    cancellationReason: row.cancellation_reason,
    acceptedAt: row.accepted_at,
    readyAt: row.ready_at,
    pickedUpAt: row.picked_up_at,
    deliveredAt: row.delivered_at,
    cancelledAt: row.cancelled_at,
    updatedAt: row.updated_at,
  };
}

/**
 * One refund as both detail reads render it (T5.07): the routing
 * facts ride along, and `destination` is derived by the same
 * `refundRoute` refund processing uses, so the detail can never
 * promise a destination processing would not send to.
 */
export function toOrderRefund(refund: OrderRefundRow): OrderRefund {
  return {
    id: refund.id,
    paymentId: refund.payment_id,
    returnRequestId: refund.return_request_id,
    method: refund.method as OrderRefund['method'],
    destination: refundRoute({
      method: refund.method as PaymentMethod,
      resolution: refund.resolution as ResolutionType | null,
    }).destination,
    amount: refund.amount,
    status: refund.status as OrderRefund['status'],
    reason: refund.reason,
    createdAt: refund.created_at,
    processedAt: refund.processed_at,
  };
}

/** The payment summary as both detail reads render it (T5.07). */
export function toPaymentSummary(
  row: { payment_method: string; payment_status: string; status: string; total: string },
  summary: PaymentSummaryRow,
): OrderPaymentSummary {
  return buildPaymentSummary({
    method: row.payment_method,
    status: row.payment_status,
    orderStatus: row.status,
    total: row.total,
    amounts: {
      paidAmount: summary.paid_amount,
      refundedAmount: summary.refunded_amount,
      pendingRefundAmount: summary.pending_refund_amount,
      paidByMethod: {
        cod: summary.paid_cod,
        wallet: summary.paid_wallet,
        esewa: summary.paid_esewa,
        khalti: summary.paid_khalti,
      },
    },
  }) as OrderPaymentSummary;
}
