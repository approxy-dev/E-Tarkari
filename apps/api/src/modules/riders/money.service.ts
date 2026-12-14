import { Injectable } from '@nestjs/common';
// Value imports: injected classes, decorator metadata (ADR 0002).
import { AUDIT_ACTIONS, AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError, Errors } from '../../common/errors/app-error.js';
import { clampLimit, cursorPage, type CursorPage } from '../../common/pagination/pagination.js';
import { EncryptionService } from '../../crypto/crypto.module.js';
import { DbService } from '../../db/db.service.js';
import type {
  CreateRiderPayoutBody,
  RiderBalance,
  RiderEarning,
  RiderEarningsListQuery,
  RiderPayout,
  RiderPayoutDetail,
  RiderPayoutListQuery,
} from '../../openapi/schemas/rider.schema.js';
import { MoneyRepository } from './money.repository.js';
import { judgePayoutRequest, paisaToMoney, signedMoneyToPaisa } from './money.rules.js';
import {
  ACCOUNT_REF_PURPOSE,
  decryptedAccountRef,
  isPayoutIdShape,
  parseMoneyCursor,
  toEarningWire,
  toPayoutEarningWire,
  toPayoutWire,
} from './money.wire.js';

/**
 * Rider money (T6.08), recorded in `docs/phase6-notes.md` §8.
 * Rider-only by the global `RolesGuard`, repeated here for
 * internal callers. Before onboarding every operation is the
 * profile read's 404 — there is no balance without a rider row.
 * There is deliberately no KYC gate: earnings exist only for a
 * rider who was approved, and a rider whose KYC was later
 * rejected or expired must still reach their money and hand
 * back COD cash (the delivery-verbs exception's reasoning).
 *
 * Decisions:
 *
 *   1. **A payout bundles every unpaid earning** through
 *      `create_rider_payout`; the amount is never the client's.
 *      The DB guard caps the bundle at net payable (earnings
 *      minus COD cash held) minus open payouts, so a rider
 *      holding COD cash remits first, then requests — the
 *      refusal is 422 `PAYOUT_EXCEEDS_BALANCE` naming the
 *      blocking fact (`cod_cash_held`, `nothing_to_pay_out`,
 *      `open_payout_exists`) with the amounts. No minimum
 *      payout: no setting names one, and the earnings are the
 *      rider's money.
 *   2. **Idempotency is rider-scoped** (the T5.02 pattern): the
 *      body key replays the payout it created (200) for the same
 *      method/account whatever state it has since reached; the
 *      same key with a different payload is 409
 *      `IDEMPOTENCY_CONFLICT`. The check runs under the rider
 *      row lock, so two concurrent requests with one key
 *      serialise into create + replay, and two with different
 *      keys into bundle + refusal — earnings cannot double-bundle.
 *   3. **`accountRef` is encrypted at rest, masked on the wire**
 *      (AES-256-GCM, AAD `rider_payouts.account_ref`, the KYC
 *      pattern): required for bank/esewa/khalti, refused for
 *      cash, never returned, audited or logged in full.
 *   4. **Audit**: the trigger snapshots the insert as
 *      `rider_payouts.insert` (account/key redacted, 0014); the
 *      API writes `payout.request` beside it with the method and
 *      bundle facts. A replay writes nothing.
 */

/** The request outcome: the payout, and whether this request created it. */
export interface RequestPayoutResult {
  payout: RiderPayout;
  created: boolean;
}

@Injectable()
export class MoneyService {
  constructor(
    private readonly db: DbService,
    private readonly repo: MoneyRepository,
    private readonly audit: AuditService,
    private readonly encryption: EncryptionService,
  ) {}

  /** `GET /me/rider/balance`: the money position plus recent COD days. */
  async balance(caller: AuthenticatedUser): Promise<RiderBalance> {
    this.assertRider(caller);
    // One repeatable-read snapshot: the balance and the COD days
    // must agree with each other, and a read must not lock the
    // rider row against a payout in flight.
    return this.db.withTx(
      caller.id,
      async (client) => {
        const riderId = await this.repo.riderIdByUserIdInTx(client, caller.id);
        if (riderId === null) throw Errors.notFound('rider');
        const row = await this.repo.balance(client, riderId);
        if (row === null) throw Errors.notFound('rider');
        const cod = await this.repo.codDaily(client, riderId);
        const available =
          signedMoneyToPaisa(row.net_payable) - signedMoneyToPaisa(row.open_payout_amount);
        return {
          riderId,
          earningsUnpaid: row.earnings_unpaid,
          openPayoutAmount: row.open_payout_amount,
          codCollected: row.cod_collected,
          codRemitted: row.cod_remitted,
          codOutstanding: row.cod_outstanding,
          netPayable: row.net_payable,
          availableBalance: paisaToMoney(available),
          paidOutTotal: row.paid_out_total,
          codToday: {
            date: cod.today.day,
            orders: cod.today.orders,
            codCollected: cod.today.cod_collected,
          },
          codRecentDays: cod.recent.map((day) => ({
            date: day.day,
            orders: day.orders,
            codCollected: day.cod_collected,
          })),
        };
      },
      { isolation: 'repeatable read', readOnly: true },
    );
  }

  /** `GET /me/rider/earnings`: keyset page, newest first. */
  async listEarnings(
    caller: AuthenticatedUser,
    query: RiderEarningsListQuery,
  ): Promise<CursorPage<RiderEarning>> {
    this.assertRider(caller);
    const riderId = await this.requireRiderId(caller);
    const limit = clampLimit(query.limit);
    const cursor = parseMoneyCursor(query.cursor);
    const rows = await this.repo.listEarnings(riderId, query.status, cursor, limit + 1);
    return cursorPage(rows, limit, toEarningWire, (row) => ({
      c: row.created_at_cursor,
      id: row.id,
    }));
  }

  /** `POST /me/rider/payouts`: bundle, replay, or refuse. */
  async requestPayout(
    caller: AuthenticatedUser,
    body: CreateRiderPayoutBody,
    options: { ip?: string | null } = {},
  ): Promise<RequestPayoutResult> {
    this.assertRider(caller);
    const accountRef = body.accountRef ?? null;
    return this.db.withTx(
      caller.id,
      async (client) => {
        const riderId = await this.repo.lockRiderByUserId(client, caller.id);
        if (riderId === null) throw Errors.notFound('rider');

        // Replay before every state judgement (the payments
        // rule): a retry after the payout was processed or
        // rejected still answers the payout the key created.
        const existing = await this.repo.payoutByIdempotencyKey(
          client,
          riderId,
          body.idempotencyKey,
        );
        if (existing !== null) {
          if (
            existing.method !== body.method ||
            decryptedAccountRef(this.encryption, existing) !== accountRef
          ) {
            throw new AppError('IDEMPOTENCY_CONFLICT');
          }
          return { payout: toPayoutWire(this.encryption, existing), created: false };
        }

        const balance = await this.repo.balance(client, riderId);
        if (balance === null) throw Errors.notFound('rider');
        const bundlePaisa = signedMoneyToPaisa(balance.bundle_amount);
        const verdict = judgePayoutRequest({
          bundlePaisa,
          netPayablePaisa: signedMoneyToPaisa(balance.net_payable),
          openPayoutPaisa: signedMoneyToPaisa(balance.open_payout_amount),
          codOutstandingPaisa: signedMoneyToPaisa(balance.cod_outstanding),
        });
        if (!verdict.ok) {
          throw new AppError('PAYOUT_EXCEEDS_BALANCE', {
            reason: verdict.reason,
            bundleAmount: balance.bundle_amount,
            availableBalance: paisaToMoney(verdict.availablePaisa),
            codOutstanding: balance.cod_outstanding,
            openPayoutAmount: balance.open_payout_amount,
          });
        }

        const payoutId = await this.repo.createPayout(client, {
          riderId,
          method: body.method,
          accountRefCipher:
            accountRef === null
              ? null
              : this.encryption.encrypt(ACCOUNT_REF_PURPOSE, accountRef).toString('base64'),
          idempotencyKey: body.idempotencyKey,
          requestedBy: caller.id,
        });
        const row = await this.repo.payoutInTx(client, payoutId, false);
        if (row === null) throw new Error('Created payout could not be re-read');

        await this.audit.record(client, {
          actorUserId: caller.id,
          action: AUDIT_ACTIONS.payoutRequest,
          entityType: 'payout',
          entityId: row.id,
          data: {
            riderId,
            amount: row.amount,
            method: row.method,
            earningsCount: row.earnings_count,
          },
          ip: options.ip ?? null,
        });

        return { payout: toPayoutWire(this.encryption, row), created: true };
      },
      // Deadlock/serialization retries are safe: the transaction
      // rolled back whole, and the idempotency check inside makes
      // a re-run answer the payout instead of bundling twice.
      { retries: 2 },
    );
  }

  /** `GET /me/rider/payouts`: keyset page, newest first, remittances included. */
  async listPayouts(
    caller: AuthenticatedUser,
    query: RiderPayoutListQuery,
  ): Promise<CursorPage<RiderPayout>> {
    this.assertRider(caller);
    const riderId = await this.requireRiderId(caller);
    const limit = clampLimit(query.limit);
    const cursor = parseMoneyCursor(query.cursor);
    const rows = await this.repo.listOwnPayouts(riderId, query.status, cursor, limit + 1);
    return cursorPage(
      rows,
      limit,
      (row) => toPayoutWire(this.encryption, row),
      (row) => ({ c: row.requested_at_cursor, id: row.id }),
    );
  }

  /** `GET /me/rider/payouts/:id`: own payout with bundled earnings, or the 404. */
  async getPayout(caller: AuthenticatedUser, payoutId: string): Promise<RiderPayoutDetail> {
    this.assertRider(caller);
    if (!isPayoutIdShape(payoutId)) throw Errors.notFound('payout');
    const riderId = await this.requireRiderId(caller);
    const row = await this.repo.ownPayout(riderId, payoutId);
    if (row === null) throw Errors.notFound('payout');
    const earnings = await this.repo.payoutEarnings(payoutId);
    return {
      ...toPayoutWire(this.encryption, row),
      earnings: earnings.map(toPayoutEarningWire),
    };
  }

  private assertRider(caller: AuthenticatedUser): void {
    if (caller.role !== 'rider') throw Errors.forbidden();
  }

  private async requireRiderId(caller: AuthenticatedUser): Promise<string> {
    const riderId = await this.repo.riderIdByUserId(caller.id);
    if (riderId === null) throw Errors.notFound('rider');
    return riderId;
  }
}
