import { Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError, Errors } from '../../common/errors/app-error.js';
import { clampLimit, cursorPage, type CursorPage } from '../../common/pagination/pagination.js';
// Value imports: injected classes, decorator metadata (ADR 0002).
import { AUDIT_ACTIONS, AuditService, type AuditAction } from '../../common/audit/audit.service.js';
import {
  NotificationService,
  type NotificationTemplateKey,
} from '../../common/notifications/notification.service.js';
import { DbService, type TxClient } from '../../db/db.service.js';
import type {
  RejectOrderRequest,
  StoreOrderDetail,
  StoreOrderSummary,
  StoreOrdersQuery,
  WeighOrderItemRequest,
} from '../../openapi/schemas/orders.schema.js';
import { formatMilli } from '../cart/cart.rules.js';
import { DispatchService } from '../riders/dispatch.service.js';
import { ownershipFailure } from '../ownership/ownership.service.js';
import { quantityToMilli } from '../products/variant-rules.js';
import {
  OrdersRepository,
  type OrderRefundRow,
  type PaymentSummaryRow,
  type PlacedOrderItemRow,
} from './orders.repository.js';
import { toOrderRefund, toPaymentSummary } from './orders.service.js';
import { isOrderIdShape } from './orders.rules.js';
import {
  StoreOrdersRepository,
  type StoreOrderDetailRow,
  type StoreOrderHistoryRow,
  type StoreOrderStoreRow,
  type StoreOrderSummaryRow,
} from './store-orders.repository.js';
import {
  canStoreTransition,
  decodeStoreOrdersCursor,
  exceedsWeighingTolerance,
  storeOrderAccessDecision,
  tolerancePctToMilli,
  STORE_ORDER_TRANSITIONS,
  type StoreOrderAccess,
  type StoreOrderAction,
} from './store-orders.rules.js';

/**
 * Store order operations (T4.09), recorded in
 * `docs/phase4-notes.md` §9.
 *
 * Audience: admin, the owner, or staff of the store. Orders are
 * operations, not configuration — plain staff may read, accept,
 * prepare, weigh and mark ready (the packing bench), while
 * **reject is manager/owner/admin**: refusing revenue and
 * queueing a refund is a decision, like the T3 config writes.
 * A cross-store probe is the ownership 404 on every verb.
 *
 * Each write locks the order row first (the serialisation point
 * against a customer cancel or a second staff member), judges
 * the one legal transition with param-carrying codes, and lets
 * the DB triggers do everything consequential — timestamps,
 * stock, coupon, refunds, history with this caller as actor.
 * The answer is the detail re-read inside the same transaction.
 * Audit rows sit beside history, not instead of it (the
 * `order.cancel` pairing); `order.weigh` is the only actor
 * record weighing has.
 *
 * `ready` also dispatches (T6.04): the offers to the nearest
 * online riders are inserted synchronously in this transaction,
 * after the transition, so the order and its offers commit
 * together. The `assignment.offer` audit actor is this caller —
 * the store user whose transition caused the dispatch — while
 * the transaction's `app.user_id` is likewise theirs, so the
 * status history and the offers name the same actor.
 */

const NOTIFICATION_BY_ACTION: Readonly<Record<StoreOrderAction, NotificationTemplateKey>> = {
  accept: 'orderAccepted',
  reject: 'orderRejected',
  preparing: 'orderPreparing',
  ready: 'orderReady',
};

const AUDIT_BY_ACTION: Readonly<Record<StoreOrderAction, AuditAction>> = {
  accept: AUDIT_ACTIONS.orderAccept,
  reject: AUDIT_ACTIONS.orderReject,
  preparing: AUDIT_ACTIONS.orderPreparing,
  ready: AUDIT_ACTIONS.orderReady,
};

@Injectable()
export class StoreOrdersService {
  constructor(
    private readonly db: DbService,
    private readonly repo: StoreOrdersRepository,
    private readonly ordersRepo: OrdersRepository,
    private readonly audit: AuditService,
    private readonly dispatch: DispatchService,
    private readonly notifications: NotificationService,
  ) {}

  /** `GET /stores/:id/orders`: the queue, pending-priority oldest first. */
  async list(
    caller: AuthenticatedUser,
    storeId: string,
    query: StoreOrdersQuery,
  ): Promise<CursorPage<StoreOrderSummary>> {
    this.assertStoreRole(caller);
    // Decode before the database: a malformed cursor is a 422
    // about the request, answered the same for every caller.
    const cursor = query.cursor === undefined ? null : decodeStoreOrdersCursor(query.cursor);
    await this.assertAccess(caller, storeId, 'read');
    const limit = clampLimit(query.limit);
    const rows = await this.repo.listQueue(storeId, {
      status: query.status ?? null,
      cursor,
      fetchLimit: limit + 1,
    });
    return cursorPage(rows, limit, toSummary, (row) => ({
      p: row.priority,
      t: row.placed_at_cursor,
      id: row.id,
    }));
  }

  /** `GET /stores/:id/orders/:orderId`: the order in full, or the 404. */
  async detail(
    caller: AuthenticatedUser,
    storeId: string,
    orderId: string,
  ): Promise<StoreOrderDetail> {
    this.assertStoreRole(caller);
    await this.assertAccess(caller, storeId, 'read');
    if (!isOrderIdShape(orderId)) throw Errors.notFound('order');
    const row = await this.repo.findStoreOrderDetail(storeId, orderId);
    if (row === null) throw Errors.notFound('order');
    return this.readDetail(undefined, row);
  }

  /**
   * `POST …/accept|reject|preparing|ready`: the one transition
   * each operation names. Accepting an unpaid online order is
   * 409 `ORDER_NOT_PAYABLE` (the DB trigger's guard, pre-checked
   * for params); ready with an unweighed line is 409
   * `ORDER_ITEMS_UNWEIGHED` with the count. Anything from the
   * wrong status — a repeat included — is 409
   * `INVALID_ORDER_STATE`.
   */
  async transition(
    caller: AuthenticatedUser,
    storeId: string,
    orderId: string,
    action: StoreOrderAction,
    body: RejectOrderRequest | undefined,
    options: { ip?: string | null } = {},
  ): Promise<StoreOrderDetail> {
    this.assertStoreRole(caller);
    const reason = action === 'reject' ? (body?.reason.trim() ?? '') : null;
    return this.db.withTx(
      caller.id,
      async (client) => {
        await this.assertAccessTx(
          client,
          caller,
          storeId,
          action === 'reject' ? 'reject' : 'operate',
        );
        if (!isOrderIdShape(orderId)) throw Errors.notFound('order');
        const locked = await this.repo.lockStoreOrder(client, storeId, orderId);
        if (locked === null) throw Errors.notFound('order');
        const rule = STORE_ORDER_TRANSITIONS[action];
        if (!canStoreTransition(action, locked.status)) {
          throw new AppError('INVALID_ORDER_STATE', {
            fromStatus: locked.status,
            toStatus: rule.to,
          });
        }
        if (
          action === 'accept' &&
          locked.payment_method !== 'cod' &&
          locked.payment_status !== 'paid'
        ) {
          throw new AppError('ORDER_NOT_PAYABLE', {
            paymentMethod: locked.payment_method,
            paymentStatus: locked.payment_status,
          });
        }
        if (action === 'ready') {
          const items = await this.ordersRepo.orderItems(client, orderId);
          const unweighed = items.filter((item) => item.quantity_fulfilled === null).length;
          if (unweighed > 0) {
            throw new AppError('ORDER_ITEMS_UNWEIGHED', { unweighedCount: unweighed });
          }
        }
        // Refunds before, so the audit can name the one this
        // transition queued (reject: prepaid money back; ready:
        // the prepaid weight adjustment) without guessing.
        const refundsBefore =
          action === 'reject' || action === 'ready'
            ? await this.ordersRepo.refunds(orderId, client)
            : [];
        // T7.06 low-stock crossing: `ready` converts reservations
        // to sales, so the before-state is read now and judged
        // after the transition, in the same transaction.
        const lowStockBefore =
          action === 'ready'
            ? await this.notifications.lowStockSnapshotForOrder(client, orderId)
            : [];
        const updated = await this.repo.transition(client, {
          orderId,
          storeId,
          fromStatus: rule.from,
          toStatus: rule.to,
          actorId: caller.id,
          reason,
        });
        if (updated !== 1) {
          throw new AppError('INVALID_ORDER_STATE', {
            fromStatus: locked.status,
            toStatus: rule.to,
          });
        }
        if (action === 'ready') {
          // Push dispatch, synchronously in this transaction
          // (T6.04): the order is ready and offered atomically,
          // or neither. Finding no rider is not an error — the
          // order waits for the pull listing / admin assign.
          await this.dispatch.offerReadyOrder(client, orderId, {
            actorUserId: caller.id,
            via: 'ready',
            ip: options.ip ?? null,
          });
        }
        const row = await this.repo.findStoreOrderDetail(storeId, orderId, client);
        const detail = await this.readDetail(client, row!);
        const queued = detail.refunds.find(
          (refund) => !refundsBefore.some((before) => before.id === refund.id),
        );
        await this.audit.record(client, {
          actorUserId: caller.id,
          action: AUDIT_BY_ACTION[action],
          entityType: 'order',
          entityId: orderId,
          data: {
            storeId,
            fromStatus: locked.status,
            toStatus: rule.to,
            paymentMethod: locked.payment_method,
            ...(action === 'accept' ? { paymentStatus: locked.payment_status } : {}),
            total: detail.total,
            ...(action === 'reject' ? { reason } : {}),
            ...(action === 'reject' || action === 'ready'
              ? { refundQueued: queued?.amount ?? null }
              : {}),
          },
          ip: options.ip ?? null,
        });
        // T7.06: the customer hears every store decision in this
        // transaction. `ready` also carries the final weighed
        // total when weighing adjusted it — one notice with the
        // amount they will actually pay, not one per re-weigh —
        // and any product the sale pushed into low stock alerts
        // the store. Assignment offers notify their riders inside
        // dispatch, above.
        const context = await this.notifications.orderContext(client, orderId);
        if (context !== null) {
          const templateKey = NOTIFICATION_BY_ACTION[action];
          await this.notifications.enqueueMany(client, [
            {
              userId: context.customerId,
              templateKey,
              params:
                templateKey === 'orderReady'
                  ? { orderNumber: context.orderNumber }
                  : {
                      orderNumber: context.orderNumber,
                      storeNameEn: context.storeNameEn,
                      storeNameNe: context.storeNameNe,
                    },
              dedupeKey: `order.${action}:${orderId}`,
              data: { entityType: 'order', entityId: orderId, orderId, storeId },
            },
            ...(action === 'ready' && detail.totalAdjustedAt !== null
              ? [
                  {
                    userId: context.customerId,
                    templateKey: 'orderWeightAdjusted' as const,
                    params: { orderNumber: context.orderNumber, amount: context.total },
                    dedupeKey: `order.weight_adjusted:${orderId}`,
                    data: { entityType: 'order', entityId: orderId, orderId, storeId },
                  },
                ]
              : []),
          ]);
        }
        if (action === 'ready') {
          await this.notifications.notifyLowStockCrossings(client, lowStockBefore, orderId);
        }
        return detail;
      },
      // A deadlock against a customer cancel rolls back whole;
      // the re-run re-judges under the lock, so it answers the
      // decided state instead of transitioning twice.
      { retries: 2 },
    );
  }

  /**
   * `PATCH …/items/:itemId`: set the weighed quantity, during
   * `preparing` only — before that nothing is packed, after
   * `ready` the DB locks the lines. Over-weighing is judged
   * against the tolerance (COD: the `weight_tolerance_pct`
   * setting, seeded 5%; prepaid: none) with the bounds in
   * params; under-weighing is always allowed and the total
   * follows the weighed quantity. Re-weighing a line to correct
   * it is allowed while preparing; every weigh is audited.
   */
  async weigh(
    caller: AuthenticatedUser,
    storeId: string,
    orderId: string,
    itemId: string,
    body: WeighOrderItemRequest,
    options: { ip?: string | null } = {},
  ): Promise<StoreOrderDetail> {
    this.assertStoreRole(caller);
    return this.db.withTx(
      caller.id,
      async (client) => {
        await this.assertAccessTx(client, caller, storeId, 'operate');
        if (!isOrderIdShape(orderId)) throw Errors.notFound('order');
        const locked = await this.repo.lockStoreOrder(client, storeId, orderId);
        if (locked === null) throw Errors.notFound('order');
        if (locked.status !== 'preparing') {
          throw new AppError('INVALID_ORDER_STATE', {
            fromStatus: locked.status,
            requiredStatus: 'preparing',
          });
        }
        if (!isOrderIdShape(itemId)) throw Errors.notFound('order item');
        const item = await this.repo.findItem(client, orderId, itemId);
        if (item === null) throw Errors.notFound('order item');

        const fulfilledMilli = quantityToMilli(body.quantityFulfilled);
        const orderedMilli = quantityToMilli(item.quantity);
        const tolerancePctMilli =
          locked.payment_method === 'cod'
            ? tolerancePctToMilli(await this.repo.weightToleranceSetting(client))
            : 0n;
        if (exceedsWeighingTolerance(fulfilledMilli, orderedMilli, tolerancePctMilli)) {
          throw new AppError('WEIGHT_TOLERANCE_EXCEEDED', {
            quantity: formatMilli(orderedMilli),
            quantityFulfilled: formatMilli(fulfilledMilli),
            tolerancePct: formatMilli(tolerancePctMilli),
          });
        }

        const updated = await this.repo.weighItem(
          client,
          orderId,
          itemId,
          formatMilli(fulfilledMilli),
        );
        if (updated !== 1) throw Errors.notFound('order item');
        const totalAfter = await this.repo.orderTotal(client, orderId);
        if (totalAfter !== locked.total) {
          await this.repo.markTotalAdjusted(client, orderId);
        }
        const row = await this.repo.findStoreOrderDetail(storeId, orderId, client);
        const detail = await this.readDetail(client, row!);
        await this.audit.record(client, {
          actorUserId: caller.id,
          action: AUDIT_ACTIONS.orderWeigh,
          entityType: 'order',
          entityId: orderId,
          data: {
            storeId,
            itemId,
            variantId: item.variant_id,
            quantity: item.quantity,
            quantityFulfilledBefore: item.quantity_fulfilled,
            quantityFulfilled: formatMilli(fulfilledMilli),
            totalBefore: locked.total,
            totalAfter,
          },
          ip: options.ip ?? null,
        });
        return detail;
      },
      { retries: 2 },
    );
  }

  /** The detail from its rows; items/refunds reuse the customer reads. */
  private async readDetail(
    client: TxClient | undefined,
    row: StoreOrderDetailRow,
  ): Promise<StoreOrderDetail> {
    const [items, history, refunds, summary] = await Promise.all([
      this.ordersRepo.orderItems(client, row.id),
      this.repo.statusHistory(row.id, client),
      this.ordersRepo.refunds(row.id, client),
      this.ordersRepo.paymentSummary(row.id, client),
    ]);
    return toDetail(row, items, history, refunds, summary);
  }

  /** RolesGuard already decided; repeated for internal callers. */
  private assertStoreRole(caller: AuthenticatedUser): void {
    if (caller.role !== 'admin' && caller.role !== 'store_owner' && caller.role !== 'store_staff') {
      throw Errors.forbidden();
    }
  }

  private async assertAccess(
    caller: AuthenticatedUser,
    storeId: string,
    access: StoreOrderAccess,
  ): Promise<void> {
    if (!isOrderIdShape(storeId)) ownershipFailure();
    const store = await this.repo.findStore(storeId, caller.id);
    this.decideAccess(caller, store, access);
  }

  private async assertAccessTx(
    client: TxClient,
    caller: AuthenticatedUser,
    storeId: string,
    access: StoreOrderAccess,
  ): Promise<void> {
    if (!isOrderIdShape(storeId)) ownershipFailure();
    const store = await this.repo.findStoreTx(client, storeId, caller.id);
    this.decideAccess(caller, store, access);
  }

  /**
   * Admin/owner/manager everything; plain staff read + operate,
   * 403 on reject (the store was listed to them); anyone else —
   * and a missing/deleted store, admin included — the ownership
   * 404.
   */
  private decideAccess(
    caller: AuthenticatedUser,
    store: StoreOrderStoreRow | null,
    access: StoreOrderAccess,
  ): void {
    if (store === null) ownershipFailure();
    const decision = storeOrderAccessDecision(
      {
        isAdmin: caller.role === 'admin',
        isOwner: store.owner_id === caller.id,
        staffRole: store.staff_role,
      },
      access,
    );
    if (decision === 'allow') return;
    if (decision === 'forbidden') throw Errors.forbidden();
    ownershipFailure();
  }
}

/** One queue card from its row. */
function toSummary(row: StoreOrderSummaryRow): StoreOrderSummary {
  return {
    id: row.id,
    orderNumber: row.order_number,
    status: row.status as StoreOrderSummary['status'],
    paymentMethod: row.payment_method as StoreOrderSummary['paymentMethod'],
    paymentStatus: row.payment_status as StoreOrderSummary['paymentStatus'],
    total: row.total,
    itemCount: row.item_count,
    recipientName: row.recipient_name,
    placedAt: row.placed_at,
    scheduledFor: row.scheduled_for,
  };
}

/** The store detail from its rows — snapshots as stored, no delivery code. */
function toDetail(
  row: StoreOrderDetailRow,
  items: readonly PlacedOrderItemRow[],
  history: readonly StoreOrderHistoryRow[],
  refunds: readonly OrderRefundRow[],
  summary: PaymentSummaryRow,
): StoreOrderDetail {
  return {
    id: row.id,
    orderNumber: row.order_number,
    storeId: row.store_id,
    customerId: row.customer_id,
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    status: row.status as StoreOrderDetail['status'],
    paymentMethod: row.payment_method as StoreOrderDetail['paymentMethod'],
    paymentStatus: row.payment_status as StoreOrderDetail['paymentStatus'],
    subtotal: row.subtotal,
    discount: row.discount_total,
    deliveryFee: row.delivery_fee,
    deliveryDiscount: row.delivery_discount,
    taxTotal: row.tax_total,
    packagingFee: row.packaging_fee,
    total: row.total,
    offerId: row.offer_id,
    offerCode: row.offer_code,
    items: items.map((item) => ({
      id: item.id,
      variantId: item.variant_id,
      productNameEn: item.product_name_en,
      productNameNe: item.product_name_ne,
      variantNameEn: item.variant_name_en,
      variantNameNe: item.variant_name_ne,
      unit: item.unit as StoreOrderDetail['items'][number]['unit'],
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
      fromStatus: entry.from_status as StoreOrderDetail['statusHistory'][number]['fromStatus'],
      toStatus: entry.to_status as StoreOrderDetail['statusHistory'][number]['toStatus'],
      changedBy: entry.changed_by,
      at: entry.at,
    })),
    refunds: refunds.map(toOrderRefund),
    paymentSummary: toPaymentSummary(row, summary),
    cancellationReason: row.cancellation_reason,
    cancelledBy: row.cancelled_by,
    placedAt: row.placed_at,
    scheduledFor: row.scheduled_for,
    acceptedAt: row.accepted_at,
    readyAt: row.ready_at,
    pickedUpAt: row.picked_up_at,
    deliveredAt: row.delivered_at,
    cancelledAt: row.cancelled_at,
    totalAdjustedAt: row.total_adjusted_at,
    updatedAt: row.updated_at,
  };
}
