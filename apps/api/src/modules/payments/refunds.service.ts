import { Inject, Injectable } from '@nestjs/common';
import type { PaymentMethod, RefundStatus, ResolutionType } from '@etarkari/shared/enums';
// Value import: injected class, decorator metadata (ADR 0002).
import { AuditService } from '../../common/audit/audit.service.js';
import { NotificationService } from '../../common/notifications/notification.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError, Errors } from '../../common/errors/app-error.js';
import {
  clampLimit,
  cursorPage,
  decodeCursor,
  type CursorPage,
} from '../../common/pagination/pagination.js';
import { DbService } from '../../db/db.service.js';
import type {
  AdminRefund,
  AdminRefundListQuery,
  FailRefundBody,
} from '../../openapi/schemas/refunds.schema.js';
import { PAYMENT_PROVIDER, type PaymentProviderPort } from './payment-provider.port.js';
import { RefundsRepository, type AdminRefundRow } from './refunds.repository.js';
import { refundRoute } from './refunds.rules.js';

/**
 * Admin refund processing (T5.05): the oldest-first queue, the
 * detail, process and fail. Admin-only by the global
 * `RolesGuard` and repeated here for internal callers.
 * Weight-adjustment and cancellation refunds the DB queued
 * appear automatically — there is no create endpoint; refunds
 * are born in the DB (or by returns, T5.06) and only decided
 * here. The customer already sees their refunds on the order
 * detail (T4.08).
 *
 * Decisions where the roadmap was silent, recorded in
 * `docs/phase5-notes.md` §5:
 *
 *   1. **Routing is by the original payment method**
 *      (`refunds.rules.ts`): store-credit resolution, wallet
 *      and COD credit the wallet through the DB's
 *      `refund_effects` on the processed transition (0009
 *      added COD — the 0001 trigger credited nothing for it —
 *      and routes by the linked payment, not the order's
 *      current method); eSewa/Khalti go back through the
 *      provider adapter and the DB credits nothing.
 *   2. **The adapter is asked before the transition, inside
 *      the transaction, under the refund row lock.** The stub
 *      throws `NOT_IMPLEMENTED`, the transaction rolls back,
 *      and the refund stays `pending` with no state change and
 *      no audit row — the T5.03 initiation shape. The lock
 *      means a second admin's process waits and then answers
 *      the conflict, so the adapter is asked once per
 *      decision. A real adapter's HTTP must not hold the lock
 *      (the port records the two-phase replacement); it must
 *      also dedupe on the refund id, because a crash after
 *      the provider moved money but before commit re-asks on
 *      retry.
 *   3. **An adapter answering `pending`** (accepted, not yet
 *      settled) records its reference and leaves the refund
 *      `pending` — `processed_by`/`processed_at` stay null,
 *      nothing is credited, and the answer is the still-pending
 *      refund. Marking it processed would claim money moved
 *      that has not; failing it would free the cap for a
 *      second refund of the same money.
 *   4. **Repeat decisions conflict, never replay.** Process or
 *      fail on a decided refund is 409
 *      `REFUND_STATUS_CONFLICT` with `fromStatus`/`toStatus`
 *      params — the DB guard makes processed/failed terminal,
 *      so a double process cannot double-credit. Failing
 *      stores the failure reason on the refund (the customer
 *      sees it); the queued reason is preserved in the audit
 *      row's old data.
 *   5. **A provider refund with no provider transaction id**
 *      (a paid provider payment the webhook never stamped —
 *      legacy or hand-seeded data) cannot be asked of the
 *      adapter and refuses 409 `REFUND_STATUS_CONFLICT` with
 *      `reason: provider_txn_missing`, still pending: failing
 *      it would silently write off money the customer is owed.
 */

/** Shape check only; a malformed id is a nonexistent refund, not a 422. */
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The cursor timestamp shape `created_at_cursor` mints (microseconds, UTC). */
const CURSOR_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

/** `refunds.provider_ref` is VARCHAR(100); the audit row carries the full reference. */
const PROVIDER_REF_MAX = 100;

@Injectable()
export class RefundsService {
  constructor(
    private readonly db: DbService,
    private readonly repo: RefundsRepository,
    private readonly audit: AuditService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProviderPort,
    private readonly notifications: NotificationService,
  ) {}

  /** The queue (or any status slice), oldest first, keyset-paginated. */
  async list(
    caller: AuthenticatedUser,
    query: AdminRefundListQuery,
  ): Promise<CursorPage<AdminRefund>> {
    this.assertAdmin(caller);
    const limit = clampLimit(query.limit);
    const cursor =
      query.cursor === undefined
        ? null
        : decodeCursor<{ c: string; id: string }>(query.cursor, { c: 'string', id: 'string' });
    if (cursor !== null && !(CURSOR_TIMESTAMP.test(cursor.c) && UUID_SHAPE.test(cursor.id))) {
      throw Errors.validation([{ field: 'cursor', rule: 'cursor_invalid' }]);
    }
    const rows = await this.repo.list(query.status, cursor, limit + 1);
    return cursorPage(
      rows,
      limit,
      (row) => toWire(row),
      (row) => ({ c: row.created_at_cursor, id: row.id }),
    );
  }

  async get(caller: AuthenticatedUser, refundId: string): Promise<AdminRefund> {
    this.assertAdmin(caller);
    const row = UUID_SHAPE.test(refundId) ? await this.repo.findById(refundId) : null;
    if (row === null) throw Errors.notFound('refund');
    return toWire(row);
  }

  /**
   * Processes a pending refund by its route: wallet/store-credit/
   * COD transition and let `refund_effects` credit; provider
   * asks the adapter first and transitions only on its
   * `processed` answer. Answers the refund as decided (or still
   * pending, when the provider accepted without settling).
   */
  async process(
    caller: AuthenticatedUser,
    refundId: string,
    context: { ip?: string | null } = {},
  ): Promise<AdminRefund> {
    this.assertAdmin(caller);
    if (!UUID_SHAPE.test(refundId)) throw Errors.notFound('refund');
    const row = await this.db.withTx(caller.id, async (client) => {
      const current = await this.repo.lockById(client, refundId);
      if (current === null) throw Errors.notFound('refund');
      if (current.status !== 'pending') {
        throw new AppError('REFUND_STATUS_CONFLICT', {
          fromStatus: current.status,
          toStatus: 'processed',
        });
      }
      const route = refundRoute({
        method: current.method as PaymentMethod,
        resolution: current.resolution as ResolutionType | null,
      });

      let providerRef: string | null = null;
      if (route.destination === 'provider') {
        if (current.payment_id === null || current.provider_txn_id === null) {
          throw new AppError('REFUND_STATUS_CONFLICT', {
            fromStatus: current.status,
            toStatus: 'processed',
            reason: 'provider_txn_missing',
          });
        }
        // Before the transition, under the row lock: a throwing
        // adapter (the stub's 501) rolls the transaction back
        // whole — refund still pending, no audit row, nothing
        // credited. See decision 2 above.
        const result = await this.provider.refund({
          provider: route.provider!,
          refundId: current.id,
          paymentId: current.payment_id,
          providerTxnId: current.provider_txn_id,
          amount: current.amount,
          ...(current.reason === null ? {} : { reason: current.reason }),
        });
        providerRef = result.providerRefundId?.slice(0, PROVIDER_REF_MAX) ?? null;
        if (result.status === 'pending') {
          const recorded = await this.repo.recordProviderRef(client, refundId, providerRef);
          if (recorded === null) throw conflict(current.status, 'processed');
          await this.audit.record(client, {
            actorUserId: caller.id,
            action: 'refund.process',
            entityType: 'refund',
            entityId: refundId,
            oldData: { status: current.status },
            data: {
              ...auditData(current, route.destination),
              outcome: 'provider_pending',
              providerRefundId: result.providerRefundId,
            },
            ip: context.ip ?? null,
          });
          return recorded;
        }
        await this.audit.record(client, {
          actorUserId: caller.id,
          action: 'refund.process',
          entityType: 'refund',
          entityId: refundId,
          oldData: { status: current.status },
          data: {
            ...auditData(current, route.destination),
            outcome: 'processed',
            providerRefundId: result.providerRefundId,
          },
          ip: context.ip ?? null,
        });
      } else {
        await this.audit.record(client, {
          actorUserId: caller.id,
          action: 'refund.process',
          entityType: 'refund',
          entityId: refundId,
          oldData: { status: current.status },
          data: { ...auditData(current, route.destination), outcome: 'processed' },
          ip: context.ip ?? null,
        });
      }

      const updated = await this.repo.markProcessed(client, refundId, caller.id, providerRef);
      if (updated === null) throw conflict(current.status, 'processed');
      // T7.06: money back is notified in the processing
      // transaction — never on the provider-pending answer above,
      // where nothing has moved yet.
      await this.notifications.enqueue(client, {
        userId: current.customer_id,
        templateKey: 'refundProcessed',
        params: { orderNumber: current.order_number, amount: current.amount },
        dedupeKey: `refund.processed:${refundId}`,
        data: {
          entityType: 'refund',
          entityId: refundId,
          refundId,
          orderId: current.order_id,
          storeId: current.store_id,
        },
      });
      return updated;
    });
    return toWire(row);
  }

  /** Fails a pending refund, terminally, with the reason stored on it. */
  async fail(
    caller: AuthenticatedUser,
    refundId: string,
    body: FailRefundBody,
    context: { ip?: string | null } = {},
  ): Promise<AdminRefund> {
    this.assertAdmin(caller);
    if (!UUID_SHAPE.test(refundId)) throw Errors.notFound('refund');
    const row = await this.db.withTx(caller.id, async (client) => {
      const current = await this.repo.lockById(client, refundId);
      if (current === null) throw Errors.notFound('refund');
      if (current.status !== 'pending') {
        throw new AppError('REFUND_STATUS_CONFLICT', {
          fromStatus: current.status,
          toStatus: 'failed',
        });
      }
      const route = refundRoute({
        method: current.method as PaymentMethod,
        resolution: current.resolution as ResolutionType | null,
      });
      const updated = await this.repo.markFailed(client, refundId, caller.id, body.reason);
      if (updated === null) throw conflict(current.status, 'failed');
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: 'refund.fail',
        entityType: 'refund',
        entityId: refundId,
        // The queued reason is overwritten on the row by the
        // failure reason; old data is where it survives.
        oldData: { status: current.status, reason: current.reason },
        data: { ...auditData(current, route.destination), reason: body.reason },
        ip: context.ip ?? null,
      });
      // T7.06: a failed refund is the customer's problem to chase,
      // so they are told in the failing transaction. The reason
      // itself stays on the refund row, not in a pushed body.
      await this.notifications.enqueue(client, {
        userId: current.customer_id,
        templateKey: 'refundFailed',
        params: { orderNumber: current.order_number, amount: current.amount },
        dedupeKey: `refund.failed:${refundId}`,
        data: {
          entityType: 'refund',
          entityId: refundId,
          refundId,
          orderId: current.order_id,
          storeId: current.store_id,
        },
      });
      return updated;
    });
    return toWire(row);
  }

  /** Defence in depth: the global RolesGuard already said admin-only. */
  private assertAdmin(caller: AuthenticatedUser): void {
    if (caller.role !== 'admin') throw Errors.forbidden();
  }
}

function conflict(fromStatus: string, toStatus: RefundStatus): AppError {
  // The locked check passed but the UPDATE predicate refused:
  // the row moved under us anyway. Same answer as deciding an
  // already-decided refund.
  return new AppError('REFUND_STATUS_CONFLICT', { fromStatus, toStatus });
}

/** What both decision audit rows carry: which money, which route. Never a secret. */
function auditData(row: AdminRefundRow, destination: string): Record<string, unknown> {
  return {
    orderId: row.order_id,
    orderNumber: row.order_number,
    customerId: row.customer_id,
    paymentId: row.payment_id,
    method: row.method,
    destination,
    amount: row.amount,
  };
}

/** One refund row on the wire; destination derived by the same route processing uses. */
function toWire(row: AdminRefundRow): AdminRefund {
  const route = refundRoute({
    method: row.method as PaymentMethod,
    resolution: row.resolution as ResolutionType | null,
  });
  return {
    id: row.id,
    orderId: row.order_id,
    orderNumber: row.order_number,
    storeId: row.store_id,
    customer: { id: row.customer_id, fullName: row.customer_full_name, phone: row.customer_phone },
    paymentId: row.payment_id,
    returnRequestId: row.return_request_id,
    method: row.method as PaymentMethod,
    destination: route.destination,
    amount: row.amount,
    status: row.status as RefundStatus,
    reason: row.reason,
    providerRef: row.provider_ref,
    processedBy: row.processed_by,
    createdAt: row.created_at,
    processedAt: row.processed_at,
    ageSeconds: row.age_seconds,
  };
}
