import { Injectable } from '@nestjs/common';
// Value imports: injected classes, decorator metadata (ADR 0002).
import { RateLimiterService } from '../../cache/rate-limiter.service.js';
import { RATE_LIMITS } from '../../cache/rate-limit.rules.js';
import { AUDIT_ACTIONS, AuditService } from '../../common/audit/audit.service.js';
import { NotificationService } from '../../common/notifications/notification.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError, Errors } from '../../common/errors/app-error.js';
import { maskPhone } from '../../common/logging/mask.js';
import { AppConfig } from '../../config/config.module.js';
import { timingSafeEqualHex } from '../../crypto/hex.js';
import { DbService, type TxClient } from '../../db/db.service.js';
import type {
  ConfirmDeliveryFailureBody,
  DropOrderBody,
  FailedDeliveryConfirmation,
  ReportDeliveryFailureBody,
  RiderCurrentOrder,
  RiderDeliveryCompletion,
  RiderOrderDropResult,
  VerifyDeliveryCodeBody,
} from '../../openapi/schemas/rider.schema.js';
import { deliveryCodeHash } from '../orders/orders.rules.js';
import { storeOrderAccessDecision } from '../orders/store-orders.rules.js';
import { ownershipFailure } from '../ownership/ownership.service.js';
import {
  codAmountToCollect,
  customerFirstName,
  isCustomerPhoneMasked,
  isDeliveryCodeLocked,
  MAX_DELIVERY_CODE_ATTEMPTS,
} from './delivery.rules.js';
import {
  DeliveryRepository,
  type CurrentOrderRow,
  type DeliveryItemRow,
  type DeliveryOrderRow,
} from './delivery.repository.js';
import type { DispatchRiderRow } from './dispatch.repository.js';
import { DispatchRepository } from './dispatch.repository.js';
import { DispatchService } from './dispatch.service.js';

/**
 * Delivery execution (T6.06), recorded in
 * `docs/phase6-notes.md` §6.
 *
 * The DB does the consequential work; this service orchestrates
 * policy around it:
 *
 *   1. **Ownership is the 404.** Every rider verb judges the
 *      order under its row lock (order -> assignment -> rider,
 *      the dispatch lock order); another rider's order and a
 *      missing one are the same `NOT_FOUND`, so order ids are
 *      not an oracle. No KYC/online gate: a rider forced
 *      offline mid-delivery (KYC revoked, licence expired) must
 *      still finish, drop or report the order in hand — the
 *      location-ping exception's reasoning (T6.03).
 *   2. **Phone masked until pickup.** The current order carries
 *      the drop address and the customer's first name from
 *      assignment, but the phone is masked until `picked_up`
 *      (roadmap policy). The delivery code is in no response:
 *      only its HMAC exists (phase4-notes §7.2).
 *   3. **Verify only after pickup, attempts bounded in the
 *      DB.** The code is judged at the door, so `rider_assigned`
 *      refuses; re-verifying is an idempotent success. A wrong
 *      code increments `delivery_code_attempts` and audits the
 *      failure in a transaction that commits before the error
 *      answers — the count is the lockout authority (0013),
 *      with the per-order rate bucket slowing tries in front of
 *      it. Past the bound even the correct code is
 *      `DELIVERY_CODE_LOCKED`; the failed-delivery path is the
 *      human exit.
 *   4. **Delivered/drop/confirm are transitions, not effects.**
 *      The earning, paid COD payment, prepaid refund, coupon
 *      release and rider-free flip are `order_status_effects`';
 *      this service pre-checks state for param-carrying codes,
 *      flips the status, and reads the money facts back. The
 *      rider lands `online` again unless they were forced
 *      offline mid-delivery, which finishing does not undo.
 *   5. **Drop is before pickup only.** After pickup the goods
 *      are with the rider, so the exit is the failed-delivery
 *      report + admin/store confirm (the order stays
 *      `picked_up`, report stamped, until a human cancels it —
 *      there is no `delivery_failed` status to invent). A drop
 *      re-dispatches synchronously, excluding the dropper by
 *      the never-re-ask rule and, for pull, by the recorded
 *      `cancel_reason = 'rider_drop'` (0013).
 *   6. **Audit beside history.** `orders` has no audit trigger;
 *      `order_status_history` records each transition and actor,
 *      and the API rows (`order.pickup/deliver/drop`,
 *      `order.delivery_code_verify`,
 *      `order.delivery_failure_report/confirm`) carry what
 *      history cannot. Never the code, never the phone.
 *      Idempotent retries write no second row.
 */

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class DeliveryService {
  constructor(
    private readonly db: DbService,
    private readonly repo: DeliveryRepository,
    private readonly dispatchRepo: DispatchRepository,
    private readonly dispatch: DispatchService,
    private readonly audit: AuditService,
    private readonly config: AppConfig,
    private readonly limiter: RateLimiterService,
    private readonly notifications: NotificationService,
  ) {}

  /** `GET /me/rider/orders/current`: the active delivery, or the 404. */
  async current(caller: AuthenticatedUser): Promise<RiderCurrentOrder> {
    this.requireRider(caller);
    return this.db.withTx(caller.id, async (client) => {
      const rider = await this.requireRiderProfile(client, caller);
      const row = await this.repo.currentOrder(client, rider.id);
      if (row === null) throw Errors.notFound('current order');
      return this.renderCurrent(client, row);
    });
  }

  /**
   * `POST /me/rider/orders/:id/picked-up`:
   * `rider_assigned -> picked_up`, unmasking the customer
   * phone. A repeat while `picked_up` is an idempotent success
   * (client retry), writing no second audit row.
   */
  async pickedUp(
    caller: AuthenticatedUser,
    orderId: string,
    context: { ip?: string | null } = {},
  ): Promise<RiderCurrentOrder> {
    this.requireRider(caller);
    if (!UUID_SHAPE.test(orderId)) throw Errors.notFound('order');
    return this.db.withTx(
      caller.id,
      async (client) => {
        const { rider, order } = await this.lockOwnOrder(client, caller, orderId);
        if (order.status === 'picked_up') return this.renderCurrentById(client, orderId);
        if (order.status !== 'rider_assigned') {
          throw invalidState(order, 'picked_up');
        }
        await this.lockAssignmentAndRider(client, order, rider.id);
        await this.transition(client, order, 'picked_up', caller.id, null);
        await this.audit.record(client, {
          actorUserId: caller.id,
          action: AUDIT_ACTIONS.orderPickup,
          entityType: 'order',
          entityId: orderId,
          oldData: { status: order.status },
          data: {
            orderId,
            orderNumber: order.order_number,
            storeId: order.store_id,
            riderId: rider.id,
            fromStatus: order.status,
            toStatus: 'picked_up',
          },
          ip: context.ip ?? null,
        });
        await this.notifyCustomer(client, orderId, 'orderPickedUp');
        return this.renderCurrentById(client, orderId);
      },
      { retries: 2 },
    );
  }

  /**
   * `POST /me/rider/orders/:id/verify-code`: judge the handover
   * code against `HMAC(HMAC_KEY, "delivery-code|<orderId>|<code>")`
   * (phase4-notes §7.2), constant-time. Decision 3 above: only
   * after pickup, idempotent once verified, wrong codes spend
   * a DB attempt that commits with its audit row before the
   * `DELIVERY_CODE_INVALID` answers.
   */
  async verifyCode(
    caller: AuthenticatedUser,
    orderId: string,
    body: VerifyDeliveryCodeBody,
    context: { ip?: string | null } = {},
  ): Promise<RiderCurrentOrder> {
    this.requireRider(caller);
    if (!UUID_SHAPE.test(orderId)) throw Errors.notFound('order');
    const outcome = await this.db.withTx(
      caller.id,
      async (
        client,
      ): Promise<
        { kind: 'verified'; order: RiderCurrentOrder } | { kind: 'invalid'; attempts: number }
      > => {
        const { rider, order } = await this.lockOwnOrder(client, caller, orderId);
        if (order.status !== 'picked_up') {
          throw invalidState(order, 'picked_up', { requiredStatus: 'picked_up' });
        }
        if (order.delivery_verified_at !== null) {
          return { kind: 'verified', order: await this.renderCurrentById(client, orderId) };
        }
        if (order.delivery_code_hash === null) {
          // A legacy/seed order with no code: delivery needs no
          // verification (the DB guard agrees), so there is
          // nothing to verify against.
          throw invalidState(order, 'picked_up', { reason: 'no_delivery_code' });
        }
        if (isDeliveryCodeLocked(order.delivery_code_attempts)) {
          throw new AppError('DELIVERY_CODE_LOCKED', {
            maxAttempts: MAX_DELIVERY_CODE_ATTEMPTS,
          });
        }
        // The per-order guessing bound, service-enforced where
        // the order id is known. Inside the transaction so only
        // a judged code spends it; a deadlock retry re-hitting
        // the bucket is the accepted cost (decision 3).
        const decision = await this.limiter.hit(
          `delivery-code-verify:${orderId}:${caller.id}`,
          RATE_LIMITS.deliveryCodeVerifyAttempts,
        );
        if (!decision.allowed) throw Errors.rateLimited(decision.retryAfterSeconds);

        const candidate = deliveryCodeHash(
          this.config.requireSecret('HMAC_KEY'),
          orderId,
          body.code,
        );
        if (timingSafeEqualHex(candidate, order.delivery_code_hash)) {
          await this.repo.stampVerified(client, orderId);
          await this.audit.record(client, {
            actorUserId: caller.id,
            action: AUDIT_ACTIONS.orderDeliveryCodeVerify,
            entityType: 'order',
            entityId: orderId,
            data: {
              orderId,
              orderNumber: order.order_number,
              storeId: order.store_id,
              riderId: rider.id,
              outcome: 'verified',
              attempts: order.delivery_code_attempts,
            },
            ip: context.ip ?? null,
          });
          return { kind: 'verified', order: await this.renderCurrentById(client, orderId) };
        }

        const attempts = await this.repo.incrementCodeAttempts(client, orderId);
        await this.audit.record(client, {
          actorUserId: caller.id,
          action: AUDIT_ACTIONS.orderDeliveryCodeVerify,
          entityType: 'order',
          entityId: orderId,
          data: {
            orderId,
            orderNumber: order.order_number,
            storeId: order.store_id,
            riderId: rider.id,
            outcome: 'invalid',
            attempts,
          },
          ip: context.ip ?? null,
        });
        return { kind: 'invalid', attempts };
      },
      { retries: 2 },
    );
    if (outcome.kind === 'invalid') {
      throw new AppError('DELIVERY_CODE_INVALID', {
        attemptsRemaining: Math.max(0, MAX_DELIVERY_CODE_ATTEMPTS - outcome.attempts),
      });
    }
    return outcome.order;
  }

  /**
   * `POST /me/rider/orders/:id/delivered`: `picked_up ->
   * delivered`, refused unverified with
   * `DELIVERY_CODE_NOT_VERIFIED` (the DB guard's prose maps to
   * the same code). Earning, COD payment and rider-free are
   * the trigger's; the answer reads them back. A repeat is an
   * idempotent success.
   */
  async delivered(
    caller: AuthenticatedUser,
    orderId: string,
    context: { ip?: string | null } = {},
  ): Promise<RiderDeliveryCompletion> {
    this.requireRider(caller);
    if (!UUID_SHAPE.test(orderId)) throw Errors.notFound('order');
    return this.db.withTx(
      caller.id,
      async (client) => {
        const { rider, order } = await this.lockOwnOrder(client, caller, orderId);
        if (order.status === 'delivered') {
          return this.completion(client, order, rider.id);
        }
        if (order.status !== 'picked_up') {
          throw invalidState(order, 'delivered');
        }
        if (order.delivery_code_hash !== null && order.delivery_verified_at === null) {
          throw new AppError('DELIVERY_CODE_NOT_VERIFIED', {
            fromStatus: order.status,
            toStatus: 'delivered',
          });
        }
        await this.lockAssignmentAndRider(client, order, rider.id);
        await this.transition(client, order, 'delivered', caller.id, null);
        const completion = await this.completion(client, order, rider.id);
        await this.audit.record(client, {
          actorUserId: caller.id,
          action: AUDIT_ACTIONS.orderDeliver,
          entityType: 'order',
          entityId: orderId,
          oldData: { status: order.status },
          data: {
            orderId,
            orderNumber: order.order_number,
            storeId: order.store_id,
            riderId: rider.id,
            fromStatus: order.status,
            toStatus: 'delivered',
            paymentMethod: order.payment_method,
            paymentStatus: completion.paymentStatus,
            total: completion.orderTotal,
            codCollectedAmount: completion.codCollectedAmount,
            riderFee: completion.riderFee,
          },
          ip: context.ip ?? null,
        });
        await this.notifyCustomer(client, orderId, 'orderDelivered');
        return completion;
      },
      { retries: 2 },
    );
  }

  /**
   * `POST /me/rider/orders/:id/drop`: `rider_assigned ->
   * ready_for_pickup` before pickup only, re-dispatching to
   * other riders in the same transaction. The assignment's
   * `cancel_reason = 'rider_drop'` keeps the order out of the
   * dropper's pull listing and claim (decision 5). A retry
   * while the order still waits is an idempotent success.
   */
  async drop(
    caller: AuthenticatedUser,
    orderId: string,
    body: DropOrderBody,
    context: { ip?: string | null } = {},
  ): Promise<RiderOrderDropResult> {
    this.requireRider(caller);
    if (!UUID_SHAPE.test(orderId)) throw Errors.notFound('order');
    const reason = body.reason?.trim() || null;
    return this.db.withTx(
      caller.id,
      async (client) => {
        const rider = await this.requireRiderProfile(client, caller);
        const order = await this.repo.lockOrder(client, orderId);
        if (order === null) throw Errors.notFound('order');
        const assignment = await this.repo.lockOwnAssignment(client, orderId, rider.id);
        if (order.rider_id !== rider.id) {
          // A retry of a drop that already landed, while the
          // order still waits: answer it again, re-dispatch
          // nothing. Once another rider holds it, it is simply
          // not the caller's order — the ownership 404.
          if (
            assignment?.status === 'cancelled' &&
            assignment.cancel_reason === 'rider_drop' &&
            order.status === 'ready_for_pickup' &&
            order.rider_id === null
          ) {
            return {
              orderId,
              orderNumber: order.order_number,
              status: 'ready_for_pickup' as const,
              riderStatus: (await this.repo.riderStatus(client, rider.id)) ?? rider.status,
              reofferedCount: 0,
            };
          }
          throw Errors.notFound('order');
        }
        if (order.status !== 'rider_assigned') {
          throw invalidState(order, 'ready_for_pickup', {
            ...(order.status === 'picked_up' ? { reason: 'drop_after_pickup' } : {}),
          });
        }
        await this.repo.lockRider(client, rider.id);
        await this.transition(client, order, 'ready_for_pickup', caller.id, null);
        if (assignment !== null) {
          await this.repo.markAssignmentCancelReason(client, assignment.id, 'rider_drop');
        }
        const reofferedCount = await this.dispatch.offerReadyOrder(client, orderId, {
          actorUserId: caller.id,
          via: 'drop_redispatch',
          ip: context.ip ?? null,
        });
        const riderStatus = (await this.repo.riderStatus(client, rider.id)) ?? rider.status;
        await this.audit.record(client, {
          actorUserId: caller.id,
          action: AUDIT_ACTIONS.orderDrop,
          entityType: 'order',
          entityId: orderId,
          oldData: { status: order.status },
          data: {
            orderId,
            orderNumber: order.order_number,
            storeId: order.store_id,
            riderId: rider.id,
            fromStatus: order.status,
            toStatus: 'ready_for_pickup',
            reason,
            reofferedCount,
          },
          ip: context.ip ?? null,
        });
        return {
          orderId,
          orderNumber: order.order_number,
          status: 'ready_for_pickup' as const,
          riderStatus,
          reofferedCount,
        };
      },
      { retries: 2 },
    );
  }

  /**
   * `POST /me/rider/orders/:id/failed`: report a failed
   * delivery after pickup. The order stays `picked_up` with
   * the report stamped (0013) until the confirm cancels it;
   * reporting again updates the reason and re-audits.
   */
  async reportFailure(
    caller: AuthenticatedUser,
    orderId: string,
    body: ReportDeliveryFailureBody,
    context: { ip?: string | null } = {},
  ): Promise<RiderCurrentOrder> {
    this.requireRider(caller);
    if (!UUID_SHAPE.test(orderId)) throw Errors.notFound('order');
    const reason = body.reason.trim();
    return this.db.withTx(
      caller.id,
      async (client) => {
        const { rider, order } = await this.lockOwnOrder(client, caller, orderId);
        if (order.status !== 'picked_up') {
          throw invalidState(order, 'picked_up', { requiredStatus: 'picked_up' });
        }
        await this.repo.stampFailureReport(client, orderId, caller.id, reason);
        await this.audit.record(client, {
          actorUserId: caller.id,
          action: AUDIT_ACTIONS.orderDeliveryFailureReport,
          entityType: 'order',
          entityId: orderId,
          data: {
            orderId,
            orderNumber: order.order_number,
            storeId: order.store_id,
            riderId: rider.id,
            reason,
          },
          ip: context.ip ?? null,
        });
        return this.renderCurrentById(client, orderId);
      },
      { retries: 2 },
    );
  }

  /**
   * `POST /stores/:id/orders/:orderId/failed-delivery/confirm`:
   * an admin, the owner or a store manager confirms the
   * rider's report, cancelling from `picked_up` (plain staff
   * are the reject-level 403; a cross-store probe is the
   * ownership 404). The DB queues the prepaid refund, releases
   * the coupon and frees the rider; the assignment is
   * cancelled with `cancel_reason = 'delivery_failed'`. A
   * repeat confirm answers the same cancellation.
   */
  async confirmFailure(
    caller: AuthenticatedUser,
    storeId: string,
    orderId: string,
    body: ConfirmDeliveryFailureBody,
    context: { ip?: string | null } = {},
  ): Promise<FailedDeliveryConfirmation> {
    if (caller.role !== 'admin' && caller.role !== 'store_owner' && caller.role !== 'store_staff') {
      throw Errors.forbidden();
    }
    if (!UUID_SHAPE.test(storeId)) ownershipFailure();
    if (!UUID_SHAPE.test(orderId)) throw Errors.notFound('order');
    const confirmReason = body.reason?.trim() || null;
    return this.db.withTx(
      caller.id,
      async (client) => {
        const store = await this.repo.findStoreTx(client, storeId, caller.id);
        if (store === null) ownershipFailure();
        const decision = storeOrderAccessDecision(
          {
            isAdmin: caller.role === 'admin',
            isOwner: store.owner_id === caller.id,
            staffRole: store.staff_role,
          },
          'reject',
        );
        if (decision === 'forbidden') throw Errors.forbidden();
        if (decision !== 'allow') ownershipFailure();

        const order = await this.repo.lockOrder(client, orderId);
        if (order === null || order.store_id !== storeId) throw Errors.notFound('order');
        await this.repo.lockAcceptedAssignment(client, orderId);
        if (order.rider_id !== null) await this.repo.lockRider(client, order.rider_id);

        if (order.status === 'cancelled' && order.delivery_failure_reported_at !== null) {
          return this.confirmation(client, order);
        }
        if (order.status !== 'picked_up') {
          throw invalidState(order, 'cancelled');
        }
        if (order.delivery_failure_reported_at === null || order.delivery_failure_reason === null) {
          throw invalidState(order, 'cancelled', {
            reason: 'delivery_failure_not_reported',
          });
        }
        const cancellationReason = confirmReason ?? order.delivery_failure_reason;
        await this.transition(client, order, 'cancelled', caller.id, cancellationReason);
        await this.repo.cancelAcceptedAssignment(client, orderId, 'delivery_failed');
        const confirmation = await this.confirmation(client, {
          ...order,
          status: 'cancelled',
          cancellation_reason: cancellationReason,
        });
        await this.audit.record(client, {
          actorUserId: caller.id,
          action: AUDIT_ACTIONS.orderDeliveryFailureConfirm,
          entityType: 'order',
          entityId: orderId,
          oldData: { status: order.status },
          data: {
            orderId,
            orderNumber: order.order_number,
            storeId: order.store_id,
            riderId: order.rider_id,
            reportedBy: order.delivery_failure_reported_by,
            reportReason: order.delivery_failure_reason,
            cancellationReason,
            fromStatus: order.status,
            toStatus: 'cancelled',
            paymentMethod: order.payment_method,
            total: order.total,
            refundQueued: confirmation.refundQueuedAmount,
          },
          ip: context.ip ?? null,
        });
        // T7.06: a failed delivery is a cancellation to the
        // customer and the store, notified in this transaction
        // under the same dedupe keys a plain cancel uses — the
        // order can only be cancelled once, so neither side can
        // be told twice.
        const notifyContext = await this.notifications.orderContext(client, orderId);
        if (notifyContext !== null) {
          const storeRecipients = await this.notifications.storeUserIds(
            client,
            notifyContext.storeId,
            'all',
          );
          await this.notifications.enqueueMany(client, [
            {
              userId: notifyContext.customerId,
              templateKey: 'orderCancelled',
              params: {
                orderNumber: notifyContext.orderNumber,
                storeNameEn: notifyContext.storeNameEn,
                storeNameNe: notifyContext.storeNameNe,
              },
              dedupeKey: `order.cancelled:${orderId}`,
              data: {
                entityType: 'order',
                entityId: orderId,
                orderId,
                storeId: notifyContext.storeId,
              },
            },
            ...storeRecipients.map((userId) => ({
              userId,
              templateKey: 'storeOrderCancelled' as const,
              params: { orderNumber: notifyContext.orderNumber },
              dedupeKey: `order.cancelled_store:${orderId}`,
              data: {
                entityType: 'order',
                entityId: orderId,
                orderId,
                storeId: notifyContext.storeId,
              },
            })),
          ]);
        }
        return confirmation;
      },
      { retries: 2 },
    );
  }

  /**
   * T7.06: the customer's picked-up/delivered notice, in the
   * transition's transaction. Idempotent retries return before
   * here; the dedupe key is the backstop.
   */
  private async notifyCustomer(
    client: TxClient,
    orderId: string,
    templateKey: 'orderPickedUp' | 'orderDelivered',
  ): Promise<void> {
    const context = await this.notifications.orderContext(client, orderId);
    if (context === null) return;
    if (templateKey === 'orderPickedUp' && context.riderFirstName === null) return;
    await this.notifications.enqueue(client, {
      userId: context.customerId,
      templateKey,
      params:
        templateKey === 'orderPickedUp'
          ? { orderNumber: context.orderNumber, riderName: context.riderFirstName! }
          : { orderNumber: context.orderNumber },
      dedupeKey: `order.${templateKey === 'orderPickedUp' ? 'picked_up' : 'delivered'}:${orderId}`,
      data: { entityType: 'order', entityId: orderId, orderId, storeId: context.storeId },
    });
  }

  /** The caller's rider profile, or the not-onboarded 404. */
  private async requireRiderProfile(
    client: TxClient,
    caller: AuthenticatedUser,
  ): Promise<DispatchRiderRow> {
    const rider = await this.dispatchRepo.riderByUserId(client, caller.id);
    if (rider === null) throw Errors.notFound('rider');
    return rider;
  }

  /**
   * The caller's order, locked: profile first (not-onboarded
   * 404), then the order row, then ownership — another rider's
   * order is the missing-order 404.
   */
  private async lockOwnOrder(
    client: TxClient,
    caller: AuthenticatedUser,
    orderId: string,
  ): Promise<{ rider: DispatchRiderRow; order: DeliveryOrderRow }> {
    const rider = await this.requireRiderProfile(client, caller);
    const order = await this.repo.lockOrder(client, orderId);
    if (order === null || order.rider_id !== rider.id) throw Errors.notFound('order');
    return { rider, order };
  }

  /** Assignment then rider locks, completing the lock order. */
  private async lockAssignmentAndRider(
    client: TxClient,
    order: DeliveryOrderRow,
    riderId: string,
  ): Promise<void> {
    await this.repo.lockOwnAssignment(client, order.id, riderId);
    await this.repo.lockRider(client, riderId);
  }

  /** One status flip under the locks; the DB does the rest. */
  private async transition(
    client: TxClient,
    order: DeliveryOrderRow,
    toStatus: DeliveryOrderRow['status'],
    actorId: string,
    cancellationReason: string | null,
  ): Promise<void> {
    const updated = await this.repo.transition(client, {
      orderId: order.id,
      fromStatus: order.status,
      toStatus,
      actorId,
      cancellationReason,
    });
    if (updated !== 1) throw invalidState(order, toStatus);
  }

  /** The completion answer from the DB-recorded money facts. */
  private async completion(
    client: TxClient,
    order: DeliveryOrderRow,
    riderId: string,
  ): Promise<RiderDeliveryCompletion> {
    const facts = await this.repo.completionFacts(client, order.id);
    if (facts === null || facts.delivered_at === null) throw Errors.notFound('order');
    return {
      orderId: order.id,
      orderNumber: order.order_number,
      status: 'delivered',
      deliveredAt: facts.delivered_at.toISOString(),
      paymentMethod: order.payment_method,
      paymentStatus: facts.payment_status,
      orderTotal: facts.order_total,
      codCollectedAmount: facts.cod_collected,
      riderFee: facts.rider_fee,
      riderStatus: (await this.repo.riderStatus(client, riderId)) ?? 'offline',
    };
  }

  /** The confirm answer, refund and rider state read back. */
  private async confirmation(
    client: TxClient,
    order: DeliveryOrderRow,
  ): Promise<FailedDeliveryConfirmation> {
    // Re-read for the post-transition payment status (a prepaid
    // order's refund queueing does not move it until processed,
    // but the row is the authority either way).
    const fresh = await this.repo.lockOrder(client, order.id);
    const row = fresh ?? order;
    return {
      orderId: order.id,
      orderNumber: order.order_number,
      status: 'cancelled',
      cancellationReason: row.cancellation_reason ?? order.cancellation_reason ?? '',
      paymentMethod: order.payment_method,
      paymentStatus: row.payment_status,
      orderTotal: order.total,
      refundQueuedAmount: await this.repo.cancellationRefundAmount(client, order.id),
      riderStatus:
        order.rider_id === null ? null : await this.repo.riderStatus(client, order.rider_id),
    };
  }

  private async renderCurrentById(client: TxClient, orderId: string): Promise<RiderCurrentOrder> {
    const row = await this.repo.currentOrderById(client, orderId);
    if (row === null) throw Errors.notFound('order');
    return this.renderCurrent(client, row);
  }

  /** One current-order answer; the phone masks until pickup. */
  private async renderCurrent(client: TxClient, row: CurrentOrderRow): Promise<RiderCurrentOrder> {
    const items = await this.repo.orderItems(client, row.order_id);
    const masked = isCustomerPhoneMasked(row.status);
    return {
      orderId: row.order_id,
      orderNumber: row.order_number,
      status: row.status as RiderCurrentOrder['status'],
      store: {
        id: row.store_id,
        nameEn: row.store_name_en,
        nameNe: row.store_name_ne,
        addressText: row.store_address_text,
        latitude: row.store_latitude,
        longitude: row.store_longitude,
        phone: row.store_phone,
      },
      dropOff: {
        customerFirstName: customerFirstName(row.recipient_name),
        customerPhone: masked ? maskPhone(row.recipient_phone) : row.recipient_phone,
        customerPhoneMasked: masked,
        addressText: row.delivery_address_text,
        latitude: row.delivery_latitude,
        longitude: row.delivery_longitude,
        instructions: row.delivery_instructions,
        distanceM: row.delivery_distance_m,
      },
      items: items.map(toItem),
      itemCount: items.length,
      paymentMethod: row.payment_method,
      paymentStatus: row.payment_status,
      orderTotal: row.order_total,
      codAmountToCollect: codAmountToCollect(row.payment_method, row.order_total),
      riderFeeEstimate: row.rider_fee_estimate,
      readyAt: row.ready_at?.toISOString() ?? null,
      pickedUpAt: row.picked_up_at?.toISOString() ?? null,
      deliveryVerifiedAt: row.delivery_verified_at?.toISOString() ?? null,
      deliveryFailure:
        row.delivery_failure_reported_at === null || row.delivery_failure_reason === null
          ? null
          : {
              reportedAt: row.delivery_failure_reported_at.toISOString(),
              reason: row.delivery_failure_reason,
            },
    };
  }

  private requireRider(caller: AuthenticatedUser): void {
    if (caller.role !== 'rider') throw Errors.forbidden();
  }
}

/** The one 409 a wrong-state delivery verb answers, params naming why. */
function invalidState(
  order: DeliveryOrderRow,
  toStatus: string,
  extra: Record<string, string> = {},
): AppError {
  return new AppError('INVALID_ORDER_STATE', {
    fromStatus: order.status,
    toStatus,
    ...extra,
  });
}

function toItem(row: DeliveryItemRow): RiderCurrentOrder['items'][number] {
  return {
    productNameEn: row.product_name_en,
    productNameNe: row.product_name_ne,
    variantNameEn: row.variant_name_en,
    variantNameNe: row.variant_name_ne,
    unit: row.unit,
    quantity: row.quantity,
    quantityFulfilled: row.quantity_fulfilled,
  };
}
