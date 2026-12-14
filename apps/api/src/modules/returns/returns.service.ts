import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type {
  ProductUnit,
  ResolutionType,
  ReturnReason,
  ReturnStatus,
} from '@etarkari/shared/enums';
// Value imports: injected classes, decorator metadata (ADR 0002).
import { AUDIT_ACTIONS, AuditService, type AuditAction } from '../../common/audit/audit.service.js';
import { NotificationService } from '../../common/notifications/notification.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError, Errors } from '../../common/errors/app-error.js';
import { clampLimit, cursorPage, type CursorPage } from '../../common/pagination/pagination.js';
import { DbService, type TxClient } from '../../db/db.service.js';
import type {
  AdminReturnListQuery,
  ApproveReturnBody,
  CreateReturnBody,
  RejectReturnBody,
  ReturnDetail,
  ReturnListQuery,
  ReturnSummary,
} from '../../openapi/schemas/returns.schema.js';
import { formatMilli, formatPaisa } from '../cart/cart.rules.js';
import { ownershipFailure } from '../ownership/ownership.service.js';
import { quantityToMilli } from '../products/variant-rules.js';
import { UploadsService } from '../uploads/uploads.service.js';
import {
  ReturnsRepository,
  type ClaimLineRow,
  type ReturnRow,
  type ReturnStoreRow,
} from './returns.repository.js';
import {
  canReturnTransition,
  claimedSharePaisa,
  decodeReturnsCursor,
  isReturnIdShape,
  resolutionAdmitted,
  returnAccessDecision,
  returnActionAccess,
  RETURN_TRANSITIONS,
  type ReturnAccess,
  type ReturnAction,
} from './returns.rules.js';

/**
 * Returns (T5.06), recorded in `docs/phase5-notes.md` §6.
 *
 * The customer claims against a delivered order inside each
 * item's frozen claim window; the store (owner/manager, admin
 * override on the same routes) reviews; completion settles —
 * a `refunds` row for refund/store-credit (money moves when an
 * admin processes it, T5.05) or a zero-total replacement order
 * (0010). Plain staff read the queue and work the physical walk
 * (schedule-pickup/receive) but never decide money, the T4.09
 * split. A cross-store or cross-customer probe is the ownership
 * 404 on every verb.
 *
 * Decisions where the roadmap was silent:
 *
 *   1. **Eligibility is judged here with params, and again by
 *      `guard_return_item`.** Undelivered order, closed window,
 *      policy-ineligible item and cumulative over-quantity are
 *      422 `RETURN_NOT_ELIGIBLE` with a `reason` param naming the
 *      refusal; the guard's prose maps to the same code as the
 *      race backstop. The claim transaction locks the order row,
 *      which is what makes the cumulative cap race-free (the
 *      guard sums prior claims without locking).
 *   2. **Money resolutions need `is_refundable`, replacement
 *      needs `is_returnable`** — stricter than the guard's
 *      neither-flag refusal, because the flags are different
 *      promises frozen at sale time.
 *   3. **The claimed amount** is the line share with the order
 *      coupon allocated pro-rata, floored to the paisa
 *      (`returns.rules.ts`); delivery/tax/packaging are not
 *      refunded. A zero amount completes without a refund row
 *      (`refunds.amount > 0`); the claim still settles.
 *   4. **Completion is the settlement decision, from any
 *      approved state.** Pickup/receive are optional tracking;
 *      spoiled produce verified by photo need not travel. A
 *      refund that would exceed the paid cap refuses completion
 *      whole (`PAYMENT_AMOUNT_MISMATCH` from the guard) and the
 *      return stays uncompleted for an admin to sort out.
 *   5. **Replacement reserves stock like a normal order** and
 *      fails `OUT_OF_STOCK` whole when the store cannot stock
 *      it; the return stays uncompleted rather than promising
 *      goods that do not exist.
 */

const AUDIT_BY_ACTION: Readonly<Record<ReturnAction, AuditAction>> = {
  approve: AUDIT_ACTIONS.returnApprove,
  reject: AUDIT_ACTIONS.returnReject,
  'schedule-pickup': AUDIT_ACTIONS.returnPickupSchedule,
  receive: AUDIT_ACTIONS.returnReceive,
  complete: AUDIT_ACTIONS.returnComplete,
};

@Injectable()
export class ReturnsService {
  constructor(
    private readonly db: DbService,
    private readonly repo: ReturnsRepository,
    private readonly uploads: UploadsService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationService,
  ) {}

  /**
   * `POST /me/orders/:id/returns`: claim lines of a delivered
   * order. Answers the return detail as requested (201).
   */
  async create(
    caller: AuthenticatedUser,
    orderId: string,
    body: CreateReturnBody,
    context: { ip?: string | null } = {},
  ): Promise<ReturnDetail> {
    this.assertCustomer(caller);
    // Shape judgements that need no state, before the database:
    // duplicate lines/photos and zero quantities are 422 field
    // errors, answered the same for every caller.
    const itemIds = body.items.map((item) => item.orderItemId);
    if (new Set(itemIds).size !== itemIds.length) {
      throw Errors.validation([{ field: 'items', rule: 'duplicate_order_item' }]);
    }
    if (body.items.some((item) => quantityToMilli(item.quantity) <= 0n)) {
      throw Errors.validation([{ field: 'items.quantity', rule: 'positive' }]);
    }
    if (new Set(body.photoUploadIds).size !== body.photoUploadIds.length) {
      throw Errors.validation([{ field: 'photoUploadIds', rule: 'duplicate_upload' }]);
    }
    if (!isReturnIdShape(orderId)) throw Errors.notFound('order');

    return this.db.withTx(
      caller.id,
      async (client) => {
        const order = await this.repo.lockOwnedOrder(client, orderId, caller.id);
        if (order === null) throw Errors.notFound('order');
        if (order.status !== 'delivered' || order.delivered_at === null) {
          throw new AppError('RETURN_NOT_ELIGIBLE', {
            reason: 'order_not_delivered',
            orderStatus: order.status,
          });
        }

        const lines = await this.repo.claimableItems(client, orderId, itemIds);
        const byId = new Map(lines.map((line) => [line.id, line]));
        const now = Date.now();
        for (const item of body.items) {
          const line = byId.get(item.orderItemId);
          if (line === undefined) {
            throw new AppError('RETURN_NOT_ELIGIBLE', {
              reason: 'item_not_in_order',
              orderItemId: item.orderItemId,
            });
          }
          const windowEndsAt = order.delivered_at.getTime() + line.return_window_hours * 3_600_000;
          if (now > windowEndsAt) {
            throw new AppError('RETURN_NOT_ELIGIBLE', {
              reason: 'claim_window_closed',
              orderItemId: item.orderItemId,
              returnWindowHours: line.return_window_hours,
            });
          }
          if (!resolutionAdmitted(body.resolution, line)) {
            throw new AppError('RETURN_NOT_ELIGIBLE', {
              reason: 'item_not_eligible',
              orderItemId: item.orderItemId,
              resolution: body.resolution,
            });
          }
          const claimedMilli =
            quantityToMilli(line.already_claimed) + quantityToMilli(item.quantity);
          const fulfilledMilli = quantityToMilli(line.quantity_fulfilled);
          if (claimedMilli > fulfilledMilli) {
            throw new AppError('RETURN_NOT_ELIGIBLE', {
              reason: 'quantity_exceeds_purchased',
              orderItemId: item.orderItemId,
              claimedQuantity: formatMilli(claimedMilli),
              purchasedQuantity: formatMilli(fulfilledMilli),
            });
          }
        }

        // Evidence: the caller's own confirmed return_photo
        // uploads, judged in this transaction so check and attach
        // commit together. A foreign/unconfirmed/wrong-purpose id
        // is one 422, never an oracle.
        const photos = [];
        for (const uploadId of body.photoUploadIds) {
          photos.push(
            await this.uploads.assertOwnedConfirmedUploadById(
              caller.id,
              'return_photo',
              uploadId,
              client,
            ),
          );
        }

        const returnId = await this.repo.insertReturn(client, {
          orderId,
          customerId: caller.id,
          reason: body.reason,
          resolution: body.resolution,
          description: body.description ?? null,
        });
        await this.repo.insertReturnItems(
          client,
          returnId,
          body.items.map((item) => ({
            orderItemId: item.orderItemId,
            quantity: formatMilli(quantityToMilli(item.quantity)),
          })),
        );
        await this.repo.insertReturnPhotos(
          client,
          returnId,
          photos.map((photo) => photo.storage_key),
        );

        const detail = await this.readDetail(client, returnId, { customerId: caller.id });
        await this.audit.record(client, {
          actorUserId: caller.id,
          action: AUDIT_ACTIONS.returnRequest,
          entityType: 'return',
          entityId: returnId,
          data: {
            orderId,
            orderNumber: order.order_number,
            storeId: order.store_id,
            reason: body.reason,
            resolution: body.resolution,
            items: body.items.map((item) => ({
              orderItemId: item.orderItemId,
              quantity: formatMilli(quantityToMilli(item.quantity)),
            })),
            amount: detail.amount,
            photoCount: photos.length,
          },
          ip: context.ip ?? null,
        });
        // T7.06: the store's decision-makers hear about the claim
        // in the claiming transaction (owner + managers — a return
        // is a money decision, not bench work).
        const recipients = await this.notifications.storeUserIds(
          client,
          order.store_id,
          'managers',
        );
        await this.notifications.enqueueMany(
          client,
          recipients.map((userId) => ({
            userId,
            templateKey: 'returnRequested' as const,
            params: { orderNumber: order.order_number },
            dedupeKey: `return.requested:${returnId}`,
            data: {
              entityType: 'return',
              entityId: returnId,
              returnId,
              orderId,
              storeId: order.store_id,
            },
          })),
        );
        return detail;
      },
      // A deadlock against a concurrent claim/completion rolls
      // back whole; the re-run re-judges under the order lock.
      { retries: 2 },
    );
  }

  /** `GET /me/returns`: the customer's claims, newest first. */
  async listCustomer(
    caller: AuthenticatedUser,
    query: ReturnListQuery,
  ): Promise<CursorPage<ReturnSummary>> {
    this.assertCustomer(caller);
    const cursor = query.cursor === undefined ? null : decodeReturnsCursor(query.cursor);
    const limit = clampLimit(query.limit);
    const rows = await this.repo.listCustomer(caller.id, query.status, cursor, limit + 1);
    return this.page(rows, limit);
  }

  /** `GET /me/returns/:id`: the customer's claim in full, or the 404. */
  async getCustomer(caller: AuthenticatedUser, returnId: string): Promise<ReturnDetail> {
    this.assertCustomer(caller);
    if (!isReturnIdShape(returnId)) throw Errors.notFound('return');
    return this.readDetail(undefined, returnId, { customerId: caller.id });
  }

  /** `GET /stores/:id/returns`: the review queue, oldest first. */
  async listStore(
    caller: AuthenticatedUser,
    storeId: string,
    query: ReturnListQuery,
  ): Promise<CursorPage<ReturnSummary>> {
    this.assertStoreRole(caller);
    const cursor = query.cursor === undefined ? null : decodeReturnsCursor(query.cursor);
    await this.assertAccess(caller, storeId, 'read');
    const limit = clampLimit(query.limit);
    const rows = await this.repo.listStore(storeId, query.status, cursor, limit + 1);
    return this.page(rows, limit);
  }

  /**
   * `GET /admin/returns` (T7.04): the global review queue,
   * oldest first — the drill-down behind the `returns` count
   * in `GET /admin/queues`. Read-only; decisions stay on the
   * store routes where the admin override already lives.
   */
  async listAdmin(
    caller: AuthenticatedUser,
    query: AdminReturnListQuery,
  ): Promise<CursorPage<ReturnSummary>> {
    if (caller.role !== 'admin') throw Errors.forbidden();
    const cursor = query.cursor === undefined ? null : decodeReturnsCursor(query.cursor);
    const limit = clampLimit(query.limit);
    const rows = await this.repo.listAdmin(
      { status: query.status, storeId: query.storeId },
      cursor,
      limit + 1,
    );
    return this.page(rows, limit);
  }

  /** `GET /stores/:id/returns/:returnId`: the claim in full for the reviewer. */
  async getStore(
    caller: AuthenticatedUser,
    storeId: string,
    returnId: string,
  ): Promise<ReturnDetail> {
    this.assertStoreRole(caller);
    await this.assertAccess(caller, storeId, 'read');
    if (!isReturnIdShape(returnId)) throw Errors.notFound('return');
    return this.readDetail(undefined, returnId, { storeId });
  }

  /**
   * `POST /stores/:id/returns/:returnId/approve|reject|
   * schedule-pickup|receive|complete`: the one transition each
   * operation names, under the return row lock. Completion
   * settles (refund row or replacement order) in the same
   * transaction; any refusal — cap, stock, closed store — rolls
   * the whole decision back and the return keeps its status.
   */
  async transition(
    caller: AuthenticatedUser,
    storeId: string,
    returnId: string,
    action: ReturnAction,
    body: ApproveReturnBody | RejectReturnBody | undefined,
    context: { ip?: string | null } = {},
  ): Promise<ReturnDetail> {
    this.assertStoreRole(caller);
    return this.db.withTx(
      caller.id,
      async (client) => {
        await this.assertAccessTx(client, caller, storeId, returnActionAccess(action));
        if (!isReturnIdShape(returnId)) throw Errors.notFound('return');
        const locked = await this.repo.lockForStore(client, returnId, storeId);
        if (locked === null) throw Errors.notFound('return');
        const rule = RETURN_TRANSITIONS[action];
        if (!canReturnTransition(action, locked.status)) {
          throw new AppError('RETURN_STATUS_CONFLICT', {
            fromStatus: locked.status,
            toStatus: rule.to,
          });
        }

        const lines = await this.repo.claimLines([returnId], client);
        const amount = formatPaisa(totalClaimedPaisa(locked, lines));
        let refundId: string | null = null;
        let replacementOrderId: string | null = null;

        if (action === 'complete') {
          if (locked.resolution === 'replacement') {
            replacementOrderId = randomUUID();
            await this.repo.insertReplacementOrder(client, {
              id: replacementOrderId,
              returnId,
              storeId: locked.store_id,
              customerId: locked.customer_id,
              addressId: locked.delivery_address_id,
              recipientName: locked.recipient_name,
              recipientPhone: locked.recipient_phone,
              deliveryAddressText: locked.delivery_address_text,
              latitude: locked.latitude,
              longitude: locked.longitude,
              deliveryInstructions: replacementNote(locked, returnId),
            });
            // Product-sorted: concurrent completions lock
            // inventory rows in the same order (placement pattern).
            const items = [...lines]
              .sort((a, b) => a.product_id.localeCompare(b.product_id))
              .map((line) => ({ variantId: line.variant_id, quantity: line.quantity }));
            await this.repo.insertReplacementItems(client, replacementOrderId, items);
          } else if (amount !== '0.00') {
            refundId = await this.repo.insertRefund(client, {
              orderId: locked.order_id,
              returnId,
              amount,
              reason:
                locked.resolution === 'store_credit' ? 'return store credit' : 'return refund',
            });
          }
        }

        const moved =
          action === 'approve' || action === 'reject'
            ? await this.repo.reviewTransition(client, {
                returnId,
                fromStatuses: rule.from,
                toStatus: rule.to,
                reviewedBy: caller.id,
                reviewNote:
                  action === 'reject'
                    ? (body as RejectReturnBody).reason
                    : ((body as ApproveReturnBody | undefined)?.note ?? null),
              })
            : await this.repo.statusTransition(client, returnId, rule.from, rule.to);
        if (!moved) {
          throw new AppError('RETURN_STATUS_CONFLICT', {
            fromStatus: locked.status,
            toStatus: rule.to,
          });
        }

        const detail = await this.readDetail(client, returnId, { storeId });
        await this.audit.record(client, {
          actorUserId: caller.id,
          action: AUDIT_BY_ACTION[action],
          entityType: 'return',
          entityId: returnId,
          oldData: { status: locked.status },
          data: {
            orderId: locked.order_id,
            orderNumber: locked.order_number,
            storeId: locked.store_id,
            customerId: locked.customer_id,
            resolution: locked.resolution,
            amount,
            ...(action === 'approve'
              ? { note: (body as ApproveReturnBody | undefined)?.note ?? null }
              : {}),
            ...(action === 'reject' ? { reason: (body as RejectReturnBody).reason } : {}),
            ...(action === 'complete'
              ? {
                  refundId,
                  replacementOrderId,
                  replacementOrderNumber: detail.replacementOrderNumber,
                }
              : {}),
          },
          ip: context.ip ?? null,
        });
        // T7.06: the customer hears each decision in its
        // transaction. Pickup/receive are tracking steps the
        // return detail already shows; approve/reject/complete
        // are the decisions. A completed replacement is also a
        // new order the whole store must fulfil, alerted under
        // the placement dedupe key.
        if (action === 'approve' || action === 'reject' || action === 'complete') {
          const templateKey =
            action === 'approve'
              ? 'returnApproved'
              : action === 'reject'
                ? 'returnRejected'
                : 'returnCompleted';
          await this.notifications.enqueue(client, {
            userId: locked.customer_id,
            templateKey,
            params:
              action === 'complete'
                ? { orderNumber: locked.order_number, amount }
                : { orderNumber: locked.order_number },
            dedupeKey: `return.${action}:${returnId}`,
            data: {
              entityType: 'return',
              entityId: returnId,
              returnId,
              orderId: locked.order_id,
              storeId: locked.store_id,
            },
          });
        }
        if (replacementOrderId !== null && detail.replacementOrderNumber !== null) {
          const recipients = await this.notifications.storeUserIds(client, locked.store_id, 'all');
          await this.notifications.enqueueMany(
            client,
            recipients.map((userId) => ({
              userId,
              templateKey: 'storeNewOrder' as const,
              params: { orderNumber: detail.replacementOrderNumber!, amount: '0.00' },
              dedupeKey: `order.placed_store:${replacementOrderId}`,
              data: {
                entityType: 'order',
                entityId: replacementOrderId!,
                orderId: replacementOrderId!,
                storeId: locked.store_id,
              },
            })),
          );
        }
        return detail;
      },
      { retries: 2 },
    );
  }

  /** One page of summaries with derived amounts, cursor minted from the last row returned. */
  private async page(rows: ReturnRow[], limit: number): Promise<CursorPage<ReturnSummary>> {
    const lines = await this.repo.claimLines(rows.map((row) => row.id));
    const byReturn = groupLines(lines);
    return cursorPage(
      rows,
      limit,
      (row) => toSummary(row, byReturn.get(row.id) ?? []),
      (row) => ({ c: row.created_at_cursor, id: row.id }),
    );
  }

  /** The detail from its rows, scoped to the customer or the store. */
  private async readDetail(
    client: TxClient | undefined,
    returnId: string,
    scope: { customerId: string } | { storeId: string },
  ): Promise<ReturnDetail> {
    const row =
      'customerId' in scope
        ? await this.repo.findForCustomer(returnId, scope.customerId, client)
        : await this.repo.findForStore(returnId, scope.storeId, client);
    if (row === null) throw Errors.notFound('return');
    const [lines, photos] = await Promise.all([
      this.repo.claimLines([returnId], client),
      this.repo.photos(returnId, client),
    ]);
    const { itemCount: _itemCount, photoCount: _photoCount, ...summary } = toSummary(row, lines);
    return {
      ...summary,
      items: lines.map((line) => ({
        orderItemId: line.order_item_id,
        variantId: line.variant_id,
        productNameEn: line.product_name_en,
        productNameNe: line.product_name_ne,
        variantNameEn: line.variant_name_en,
        variantNameNe: line.variant_name_ne,
        unit: line.unit as ProductUnit,
        quantity: line.quantity,
        quantityFulfilled: line.quantity_fulfilled,
        unitPrice: line.unit_price,
        lineTotal: line.line_total,
        amount: formatPaisa(lineClaimedPaisa(row, line)),
      })),
      photos: photos.map((photo) => ({ uploadId: photo.upload_id })),
    };
  }

  /** RolesGuard already decided; repeated for internal callers. */
  private assertCustomer(caller: AuthenticatedUser): void {
    if (caller.role !== 'customer') throw Errors.forbidden();
  }

  private assertStoreRole(caller: AuthenticatedUser): void {
    if (caller.role !== 'admin' && caller.role !== 'store_owner' && caller.role !== 'store_staff') {
      throw Errors.forbidden();
    }
  }

  private async assertAccess(
    caller: AuthenticatedUser,
    storeId: string,
    access: ReturnAccess,
  ): Promise<void> {
    if (!isReturnIdShape(storeId)) ownershipFailure();
    const store = await this.repo.findStore(storeId, caller.id);
    this.decideAccess(caller, store, access);
  }

  private async assertAccessTx(
    client: TxClient,
    caller: AuthenticatedUser,
    storeId: string,
    access: ReturnAccess,
  ): Promise<void> {
    if (!isReturnIdShape(storeId)) ownershipFailure();
    const store = await this.repo.findStoreTx(client, storeId, caller.id);
    this.decideAccess(caller, store, access);
  }

  /**
   * Admin/owner/manager everything; plain staff read + operate,
   * 403 on decisions (the store was listed to them); anyone else
   * — and a missing/deleted store, admin included — the
   * ownership 404.
   */
  private decideAccess(
    caller: AuthenticatedUser,
    store: ReturnStoreRow | null,
    access: ReturnAccess,
  ): void {
    if (store === null) ownershipFailure();
    const decision = returnAccessDecision(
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

/** The human link on the replacement order; the FK is the machine link (0010). */
function replacementNote(row: ReturnRow, returnId: string): string {
  const note = `Replacement for return ${returnId} (original order #${row.order_number})`;
  return row.delivery_instructions ? `${note}. ${row.delivery_instructions}` : note;
}

function groupLines(lines: readonly ClaimLineRow[]): Map<string, ClaimLineRow[]> {
  const byReturn = new Map<string, ClaimLineRow[]>();
  for (const line of lines) {
    const group = byReturn.get(line.return_request_id) ?? [];
    group.push(line);
    byReturn.set(line.return_request_id, group);
  }
  return byReturn;
}

function lineClaimedPaisa(row: ReturnRow, line: ClaimLineRow): bigint {
  return claimedSharePaisa({
    lineTotal: line.line_total,
    subtotal: row.subtotal,
    discountTotal: row.discount_total,
    claimedQuantity: line.quantity,
    fulfilledQuantity: line.quantity_fulfilled,
  });
}

function totalClaimedPaisa(row: ReturnRow, lines: readonly ClaimLineRow[]): bigint {
  return lines.reduce((sum, line) => sum + lineClaimedPaisa(row, line), 0n);
}

/** One return summary from its row and claim lines. */
function toSummary(row: ReturnRow, lines: readonly ClaimLineRow[]): ReturnSummary {
  return {
    id: row.id,
    orderId: row.order_id,
    orderNumber: row.order_number,
    storeId: row.store_id,
    customer: {
      id: row.customer_id,
      fullName: row.customer_full_name,
      phone: row.customer_phone,
    },
    status: row.status as ReturnStatus,
    reason: row.reason as ReturnReason,
    description: row.description,
    resolution: row.resolution as ResolutionType,
    amount: formatPaisa(totalClaimedPaisa(row, lines)),
    refundId: row.refund_id,
    replacementOrderId: row.replacement_order_id,
    replacementOrderNumber: row.replacement_order_number,
    reviewedBy: row.reviewed_by,
    reviewedAt: row.reviewed_at,
    reviewNote: row.review_note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    itemCount: row.item_count,
    photoCount: row.photo_count,
  };
}
