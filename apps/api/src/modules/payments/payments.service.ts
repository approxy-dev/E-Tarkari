import { Inject, Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError, Errors } from '../../common/errors/app-error.js';
// Value imports: injected classes, decorator metadata (ADR 0002).
import { AuditService } from '../../common/audit/audit.service.js';
import { DbService } from '../../db/db.service.js';
import type {
  InitiatePaymentRequest,
  OrderPayment,
  OrderPaymentsResponse,
  PaymentRedirect,
} from '../../openapi/schemas/payments.schema.js';
import { isOrderIdShape, parseIdempotencyKey } from '../orders/orders.rules.js';
import { moneyToPaisa } from '../products/variant-rules.js';
import { PAYMENT_PROVIDER, type PaymentProviderPort } from './payment-provider.port.js';
import { PaymentsRepository, type PaymentRow } from './payments.repository.js';
import { isOnlineMethod, notPayableReason } from './payments.rules.js';

/**
 * Payment initiation (T5.02), customer only by the global
 * `RolesGuard` and repeated here for internal callers.
 *
 * Decisions where the roadmap was silent, recorded in
 * `docs/phase5-notes.md` §2:
 *
 *   1. **Amount = the locked order's current total, never the
 *      client's.** The body is `{method}` only; the total is read
 *      under the order row lock inside the initiating transaction,
 *      so a weighed total is charged as weighed and a concurrent
 *      weigh/cancel/second initiation serialises on the lock.
 *   2. **Initiating switches `orders.payment_method`.** Paying a
 *      COD order by wallet/online must move the method, or the
 *      delivery trigger would record cash on top of the prepayment
 *      and the weight-adjustment refund (non-COD only) would never
 *      queue. For online it also arms the accept guard: an unpaid
 *      non-COD order cannot be accepted. There is no switch back
 *      to COD here (`cod` is refused with guidance) — initiation
 *      is a commitment away from cash; the customer can still
 *      switch between wallet and providers, or cancel while the
 *      order is cancellable.
 *   3. **Wallet pays now; providers pend — or refuse.** Wallet
 *      debits the ledger beside a `paid` payment in this
 *      transaction (the placement pattern; insufficient balance
 *      rolls everything back, supersede included).
 *      `esewa`/`khalti` write the `pending` payment and ask the
 *      provider port for the redirect inside the same
 *      transaction: the T5.03 stub adapters throw
 *      `NOT_IMPLEMENTED`, so initiation answers 501 and rolls
 *      back whole — no orphan pending row, no method switch,
 *      order unpaid (and still acceptable as the COD order it
 *      was, since nothing switched). A real adapter's HTTP call
 *      must move out of the transaction; the two-phase shape is
 *      recorded on the port.
 *   4. **Replay and reuse answer 200, creation 201.** The
 *      `Idempotency-Key` (required, payer-scoped) replays the same
 *      payment for the same order+method whatever state it has
 *      since reached; the same key for a different order, method
 *      or purpose is 409 `IDEMPOTENCY_CONFLICT`. Without a key
 *      match, a live `pending` attempt for the same method at the
 *      current total is reused as-is (the double-tap / reopened
 *      checkout case) — its key is not rewritten, the row is
 *      immutable. Any other pending attempt is superseded to
 *      `failed` by the new initiation, so two provider pages can
 *      never both capture. Replay/reuse write no audit row (the
 *      placement precedent).
 *   5. **Payable = non-terminal order, `payment_status`
 *      pending/failed, total > 0, nothing captured yet.** Delivered
 *      COD is already paid by the DB; delivered-and-owing is
 *      collections, not checkout. Money already captured against a
 *      still-pending order is refused rather than charged the full
 *      total again (split payments are out of scope).
 */

/** The initiation outcome: the payment, and whether this request created it. */
export interface InitiatePaymentResult {
  payment: OrderPayment;
  created: boolean;
}

@Injectable()
export class PaymentsService {
  constructor(
    private readonly db: DbService,
    private readonly repo: PaymentsRepository,
    private readonly audit: AuditService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProviderPort,
  ) {}

  /** `POST /me/orders/:id/payments`: initiate, replay, or reuse. */
  async initiate(
    caller: AuthenticatedUser,
    orderId: string,
    body: InitiatePaymentRequest,
    idempotencyKeyHeader: string | string[] | undefined,
    options: { ip?: string | null } = {},
  ): Promise<InitiatePaymentResult> {
    if (caller.role !== 'customer') throw Errors.forbidden();
    if (!isOrderIdShape(orderId)) throw Errors.notFound('order');
    const idempotencyKey = parseIdempotencyKey(idempotencyKeyHeader);
    const method = body.method;

    return this.db.withTx(
      caller.id,
      async (client) => {
        const customer = await this.repo.lockCustomer(client, caller.id);
        if (customer === null || customer.deleted_at !== null) throw Errors.unauthorized();
        if (customer.status !== 'active') throw Errors.accountUnavailable();

        // Replay before every state judgement (the placement
        // rule): a retry after the order was paid, cancelled or
        // delivered still answers the payment the key created. The
        // key is payer-scoped, so a match naming another order or
        // method is this payer reusing their own key — a conflict,
        // and it leaks nothing about anyone else's order.
        const existing = await this.repo.findByIdempotencyKey(client, caller.id, idempotencyKey);
        if (existing !== null) {
          if (
            existing.purpose !== 'order' ||
            existing.order_id !== orderId ||
            existing.method !== method
          ) {
            throw new AppError('IDEMPOTENCY_CONFLICT');
          }
          return { payment: toWire(existing, null), created: false };
        }

        const order = await this.repo.lockOwnedOrder(client, caller.id, orderId);
        if (order === null) throw Errors.notFound('order');

        const totalPaisa = moneyToPaisa(order.total);
        const paidPaisa = moneyToPaisa(await this.repo.paidTotal(client, orderId));
        const reason = notPayableReason(
          {
            status: order.status,
            paymentStatus: order.payment_status,
            totalPaisa,
            paidPaisa,
          },
          method,
        );
        if (reason !== null) {
          throw new AppError('ORDER_NOT_PAYABLE', {
            reason,
            paymentMethod: method,
            orderStatus: order.status,
            paymentStatus: order.payment_status,
          });
        }

        // Reuse a live attempt for the same method at the current
        // total — reopening checkout must not mint a second
        // pending payment or fail the page the customer may
        // already have open at the provider. The redirect is not
        // stored, so reuse re-asks the provider for the handoff
        // for the existing payment: with the stub adapters that
        // throw is the same honest 501 as a fresh initiation (a
        // legacy pending row must not become a way around it),
        // and the rollback leaves the pending attempt untouched.
        if (isOnlineMethod(method)) {
          const pending = await this.repo.pendingPayments(client, orderId);
          const reusable = pending.find(
            (payment) => payment.method === method && moneyToPaisa(payment.amount) === totalPaisa,
          );
          if (reusable !== undefined) {
            const { redirect } = await this.provider.initiate({
              paymentId: reusable.id,
              orderId,
              userId: caller.id,
              purpose: 'order',
              method,
              amount: reusable.amount,
            });
            return { payment: toWire(reusable, redirect), created: false };
          }
        }

        if (method === 'wallet') {
          const balance = await this.repo.walletBalance(client, caller.id);
          if (moneyToPaisa(balance) < totalPaisa) {
            throw new AppError('INSUFFICIENT_WALLET_BALANCE', {
              total: order.total,
              balance,
            });
          }
        }

        const superseded = await this.repo.supersedePending(client, orderId);
        let payment: PaymentRow;
        let redirect: PaymentRedirect | null = null;
        if (method === 'wallet') {
          await this.repo.debitWallet(client, {
            customerId: caller.id,
            orderId,
            amount: order.total,
          });
          payment = await this.repo.insertPayment(client, {
            orderId,
            userId: caller.id,
            method,
            amount: order.total,
            status: 'paid',
            provider: null,
            idempotencyKey,
          });
        } else {
          // `cod` never reaches here — notPayableReason refused it.
          const onlineMethod = method as 'esewa' | 'khalti';
          payment = await this.repo.insertPayment(client, {
            orderId,
            userId: caller.id,
            method: onlineMethod,
            amount: order.total,
            status: 'pending',
            provider: onlineMethod,
            idempotencyKey,
          });
          // Inside the transaction: a throwing adapter (the
          // T5.03 fail-loud stub) rolls the initiation back whole
          // — no orphan pending row, no supersede, no method
          // switch, order unpaid. A real adapter's network call
          // moves out of the transaction at T11.05 (see the port).
          redirect = (
            await this.provider.initiate({
              paymentId: payment.id,
              orderId,
              userId: caller.id,
              purpose: 'order',
              method: onlineMethod,
              amount: order.total,
            })
          ).redirect;
        }
        await this.repo.setOrderPaymentMethod(client, orderId, method);

        await this.audit.record(client, {
          actorUserId: caller.id,
          action: 'payment.initiate',
          entityType: 'payment',
          entityId: payment.id,
          data: {
            orderId,
            orderNumber: order.order_number,
            storeId: order.store_id,
            method,
            amount: order.total,
            status: payment.status,
            previousPaymentMethod: order.payment_method,
            supersededPaymentIds: superseded,
          },
          ip: options.ip ?? null,
        });

        return { payment: toWire(payment, redirect), created: true };
      },
      // Deadlock/serialization retries are safe: the transaction
      // rolled back whole, and the idempotency check inside makes
      // a re-run answer the payment instead of initiating twice.
      { retries: 2 },
    );
  }

  /** `GET /me/orders/:id/payments`: every attempt, oldest first, or the ownership 404. */
  async list(caller: AuthenticatedUser, orderId: string): Promise<OrderPaymentsResponse> {
    if (caller.role !== 'customer') throw Errors.forbidden();
    if (!isOrderIdShape(orderId)) throw Errors.notFound('order');
    if (!(await this.repo.ownsOrder(caller.id, orderId))) throw Errors.notFound('order');
    const rows = await this.repo.listPayments(orderId);
    return { items: rows.map((row) => toWire(row, null)) };
  }
}

/** One payment row on the wire. The redirect is initiation-only; it is never stored. */
function toWire(row: PaymentRow, redirect: PaymentRedirect | null): OrderPayment {
  return {
    id: row.id,
    orderId: row.order_id!,
    purpose: row.purpose as OrderPayment['purpose'],
    method: row.method as OrderPayment['method'],
    status: row.status as OrderPayment['status'],
    amount: row.amount,
    provider: row.provider,
    redirect,
    createdAt: row.created_at,
    paidAt: row.paid_at,
  };
}
