import { Inject, Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError, Errors } from '../../common/errors/app-error.js';
// Value imports: injected classes, decorator metadata (ADR 0002).
import { AuditService } from '../../common/audit/audit.service.js';
import { clampLimit, cursorPage, decodeCursor } from '../../common/pagination/pagination.js';
import { DbService } from '../../db/db.service.js';
import type {
  WalletQuery,
  WalletResponse,
  WalletTopup,
  WalletTopupRequest,
} from '../../openapi/schemas/wallet.schema.js';
import { parseIdempotencyKey } from '../orders/orders.rules.js';
import { moneyToPaisa } from '../products/variant-rules.js';
import { PAYMENT_PROVIDER, type PaymentProviderPort } from './payment-provider.port.js';
import { PaymentsRepository, type PaymentRow } from './payments.repository.js';
import { WalletRepository } from './wallet.repository.js';
import { topupAmountVerdict } from './wallet.rules.js';

/**
 * The customer wallet surface (T5.04): balance + ledger read,
 * and top-up initiation. Paying an order by wallet already
 * exists (placement T4.07, initiation T5.02) and is not
 * duplicated here. Customer only by the global `RolesGuard`
 * and repeated here for internal callers.
 *
 * Decisions where the roadmap was silent, recorded in
 * `docs/phase5-notes.md` §4:
 *
 *   1. **A first read creates nothing.** Wallet rows are
 *      auto-created by the `apply_wallet_txn` trigger on the
 *      first ledger entry; the app role cannot insert one
 *      (0002 revokes it), and a GET must not mint state
 *      anyway. No row reads as balance `0.00`, empty ledger.
 *      The balance only ever moves through the ledger trigger.
 *   2. **Top-up amount is the client's, bounded NPR 10–
 *      100,000** (`wallet.rules.ts`), refused with a field
 *      rule naming the bound. Method is `esewa`/`khalti` only
 *      by schema and DB CHECK alike.
 *   3. **Initiation pends; only the verified callback
 *      credits.** The `pending` `wallet_topup` payment is
 *      written and the provider port asked inside one
 *      transaction (the T5.02/T5.03 shape): the stub adapters
 *      throw `NOT_IMPLEMENTED`, so until T11.05 a top-up
 *      answers 501 and rolls back whole — no orphan pending
 *      row, no audit row, balance untouched. Crediting is the
 *      webhook's half: mark paid, then the linked ledger
 *      credit, one transaction, exactly once.
 *   4. **No reuse, no supersede.** Unlike an order payment
 *      (one obligation, one live attempt), top-ups are
 *      independent: several may pend at once and each credits
 *      if its callback verifies. Superseding one could strand
 *      money already captured against it. The
 *      `Idempotency-Key` (required, payer-scoped, shared with
 *      order payments) is the only dedupe: same key + same
 *      amount + same method replays the same top-up (200,
 *      redirect re-asked while still `pending` because it is
 *      never stored — the order-payment reuse shape); the
 *      same key for a different amount, method or purpose is
 *      409 `IDEMPOTENCY_CONFLICT`.
 *   5. **A suspended/deleted payer is judged before replay**,
 *      as initiation judges it: `ACCOUNT_UNAVAILABLE`/401.
 *      The read has no such gate — a suspended customer may
 *      still see their balance and history.
 */

/** The top-up outcome: the attempt, and whether this request created it. */
export interface InitiateTopupResult {
  topup: WalletTopup;
  created: boolean;
}

/** Ledger ids are BIGSERIAL; a cursor naming anything else is not ours. */
const LEDGER_ID_SHAPE = /^[1-9]\d{0,18}$/;

@Injectable()
export class WalletService {
  constructor(
    private readonly db: DbService,
    private readonly repo: WalletRepository,
    private readonly payments: PaymentsRepository,
    private readonly audit: AuditService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProviderPort,
  ) {}

  /** `GET /me/wallet`: balance plus one newest-first ledger page. */
  async get(caller: AuthenticatedUser, query: WalletQuery): Promise<WalletResponse> {
    if (caller.role !== 'customer') throw Errors.forbidden();
    const limit = clampLimit(query.limit);
    const cursor =
      query.cursor === undefined
        ? null
        : decodeCursor<{ id: string }>(query.cursor, { id: 'string' });
    if (cursor !== null && !LEDGER_ID_SHAPE.test(cursor.id)) {
      throw Errors.validation([{ field: 'cursor', rule: 'cursor_invalid' }]);
    }
    const rows = await this.repo.balanceAndLedger(caller.id, cursor?.id ?? null, limit + 1);
    const entries = rows.filter((row) => row.id !== null);
    const page = cursorPage(
      entries,
      limit,
      (row) => ({
        id: row.id!,
        reason: row.reason as WalletResponse['ledger']['items'][number]['reason'],
        amount: row.amount!,
        balanceAfter: row.balance_after!,
        orderId: row.order_id,
        paymentId: row.payment_id,
        createdAt: row.created_at!,
      }),
      (row) => ({ id: row.id! }),
    );
    return { balance: rows[0]!.balance, currency: 'NPR', ledger: page };
  }

  /** `POST /me/wallet/topup`: initiate, or replay the key's top-up. */
  async topup(
    caller: AuthenticatedUser,
    body: WalletTopupRequest,
    idempotencyKeyHeader: string | string[] | undefined,
    options: { ip?: string | null } = {},
  ): Promise<InitiateTopupResult> {
    if (caller.role !== 'customer') throw Errors.forbidden();
    const idempotencyKey = parseIdempotencyKey(idempotencyKeyHeader);
    const verdict = topupAmountVerdict(body.amount);
    if (verdict !== null) {
      throw Errors.validation([{ field: 'amount', rule: verdict }]);
    }

    return this.db.withTx(
      caller.id,
      async (client) => {
        const customer = await this.payments.lockCustomer(client, caller.id);
        if (customer === null || customer.deleted_at !== null) throw Errors.unauthorized();
        if (customer.status !== 'active') throw Errors.accountUnavailable();

        // Replay before any new state (the placement rule).
        // The key is payer-scoped across purposes, so a match
        // naming an order payment, another method or another
        // amount is this payer reusing their own key — a
        // conflict that leaks nothing about anyone else.
        const existing = await this.payments.findByIdempotencyKey(
          client,
          caller.id,
          idempotencyKey,
        );
        if (existing !== null) {
          if (
            existing.purpose !== 'wallet_topup' ||
            existing.method !== body.method ||
            moneyToPaisa(existing.amount) !== moneyToPaisa(body.amount)
          ) {
            throw new AppError('IDEMPOTENCY_CONFLICT');
          }
          // Still pending: re-ask the provider for the handoff
          // (never stored), so a retry after a lost redirect
          // can still pay. A decided top-up replays as-is.
          const redirect =
            existing.status === 'pending'
              ? (
                  await this.provider.initiate({
                    paymentId: existing.id,
                    orderId: null,
                    userId: caller.id,
                    purpose: 'wallet_topup',
                    method: body.method,
                    amount: existing.amount,
                  })
                ).redirect
              : null;
          return { topup: toWire(existing, redirect), created: false };
        }

        const payment = await this.repo.insertTopupPayment(client, {
          userId: caller.id,
          method: body.method,
          amount: body.amount,
          idempotencyKey,
        });
        // Inside the transaction: a throwing adapter (the
        // T5.03 fail-loud stub) rolls the initiation back
        // whole — no orphan pending row, no audit row, balance
        // untouched. A real adapter's network call moves out
        // of the transaction at T11.05 (see the port).
        const { redirect } = await this.provider.initiate({
          paymentId: payment.id,
          orderId: null,
          userId: caller.id,
          purpose: 'wallet_topup',
          method: body.method,
          amount: payment.amount,
        });

        await this.audit.record(client, {
          actorUserId: caller.id,
          action: 'wallet.topup_initiate',
          entityType: 'payment',
          entityId: payment.id,
          data: { method: body.method, amount: payment.amount, status: payment.status },
          ip: options.ip ?? null,
        });

        return { topup: toWire(payment, redirect), created: true };
      },
      // Deadlock/serialization retries are safe: the transaction
      // rolled back whole, and the idempotency check inside
      // makes a re-run answer the top-up instead of minting two.
      { retries: 2 },
    );
  }
}

/** One top-up payment row on the wire. The redirect is initiation-only; it is never stored. */
function toWire(row: PaymentRow, redirect: WalletTopup['redirect']): WalletTopup {
  return {
    id: row.id,
    purpose: 'wallet_topup',
    method: row.method as WalletTopup['method'],
    status: row.status as WalletTopup['status'],
    amount: row.amount,
    provider: row.provider!,
    redirect,
    createdAt: row.created_at,
    paidAt: row.paid_at,
  };
}
