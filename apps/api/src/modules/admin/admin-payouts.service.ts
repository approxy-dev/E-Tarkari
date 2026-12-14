import { Injectable } from '@nestjs/common';
// Value imports: injected classes, decorator metadata (ADR 0002).
import { AUDIT_ACTIONS, AuditService } from '../../common/audit/audit.service.js';
import { NotificationService } from '../../common/notifications/notification.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError, Errors } from '../../common/errors/app-error.js';
import { clampLimit, cursorPage, type CursorPage } from '../../common/pagination/pagination.js';
import { EncryptionService } from '../../crypto/crypto.module.js';
import { DbService } from '../../db/db.service.js';
import type {
  AdminRiderPayout,
  AdminRiderPayoutDetail,
  AdminRiderPayoutListQuery,
  CodRemittanceBody,
  ProcessRiderPayoutBody,
  RejectRiderPayoutBody,
} from '../../openapi/schemas/rider.schema.js';
import { MoneyRepository } from '../riders/money.repository.js';
import {
  judgeCodRemittance,
  judgePayoutDecision,
  paisaToMoney,
  signedMoneyToPaisa,
} from '../riders/money.rules.js';
import {
  isPayoutIdShape,
  parseMoneyCursor,
  toAdminPayoutWire,
  toPayoutEarningWire,
} from '../riders/money.wire.js';

/**
 * Admin rider payouts (T6.08), recorded in
 * `docs/phase6-notes.md` §8: the process queue, process/reject
 * decisions, and COD remittance recording. Admin-only by the
 * global `RolesGuard`, repeated here for internal callers.
 *
 * Decisions:
 *
 *   1. **Process is the payment record, not a payment rail.**
 *      `POST …/process` marks a `requested`/`processing` payout
 *      `paid` with an optional transaction `reference`; the DB
 *      guard refuses unless the amount equals the linked
 *      earnings, and `sync_payout_earnings` flips them to paid.
 *      There is no separate start-processing verb — `processing`
 *      rows (set by ops) are decidable, but the API never parks
 *      a payout there. Double-process and every other decided
 *      state are 409 `PAYOUT_STATUS_CONFLICT`, never an
 *      idempotent re-stamp (the KYC-decision precedent).
 *   2. **Reject releases the earnings.** The required reason is
 *      stored in `note` where the rider reads it;
 *      `sync_payout_earnings` unlinks the bundle back to unpaid
 *      in the same transaction, so the rider can re-request.
 *   3. **A remittance is a negative `paid` row**, method `cash`,
 *      reference required, at most the COD cash outstanding
 *      (422 `COD_REMITTANCE_EXCEEDS_OUTSTANDING` beyond it; the
 *      0014 guard is the backstop). Partial remittances are
 *      ordinary. The answer is the remittance row in the admin
 *      payout shape, so the console renders it beside payouts.
 *   4. **Lock order is rider row, then payout row** (the money
 *      repository's rule), so a decision serialises against the
 *      rider's own payout request and any remittance.
 *   5. **Audit**: the trigger snapshots inserts/status flips as
 *      `rider_payouts.insert`/`update` (account/key redacted);
 *      the API writes the decision rows — `payout.process`,
 *      `payout.reject`, `cod.remit` — beside them. The account
 *      reference is masked for admins too and never audited.
 */

@Injectable()
export class AdminPayoutsService {
  constructor(
    private readonly db: DbService,
    private readonly repo: MoneyRepository,
    private readonly audit: AuditService,
    private readonly encryption: EncryptionService,
    private readonly notifications: NotificationService,
  ) {}

  /** `GET /admin/rider-payouts`: the queue, oldest first. */
  async list(
    caller: AuthenticatedUser,
    query: AdminRiderPayoutListQuery,
  ): Promise<CursorPage<AdminRiderPayout>> {
    this.assertAdmin(caller);
    const limit = clampLimit(query.limit);
    const cursor = parseMoneyCursor(query.cursor);
    const rows = await this.repo.listAdminPayouts(
      { status: query.status, riderId: query.riderId },
      cursor,
      limit + 1,
    );
    return cursorPage(
      rows,
      limit,
      (row) => toAdminPayoutWire(this.encryption, row),
      (row) => ({ c: row.requested_at_cursor, id: row.id }),
    );
  }

  /** `GET /admin/rider-payouts/:id`: one payout with bundled earnings. */
  async get(caller: AuthenticatedUser, payoutId: string): Promise<AdminRiderPayoutDetail> {
    this.assertAdmin(caller);
    if (!isPayoutIdShape(payoutId)) throw Errors.notFound('payout');
    const row = await this.repo.adminPayout(payoutId);
    if (row === null) throw Errors.notFound('payout');
    const earnings = await this.repo.payoutEarnings(payoutId);
    return {
      ...toAdminPayoutWire(this.encryption, row),
      earnings: earnings.map(toPayoutEarningWire),
    };
  }

  /** `POST /admin/rider-payouts/:id/process`: mark paid, reference recorded. */
  async process(
    caller: AuthenticatedUser,
    payoutId: string,
    body: ProcessRiderPayoutBody,
    options: { ip?: string | null } = {},
  ): Promise<AdminRiderPayout> {
    this.assertAdmin(caller);
    if (!isPayoutIdShape(payoutId)) throw Errors.notFound('payout');
    return this.db.withTx(
      caller.id,
      async (client) => {
        const current = await this.lockPayoutForDecision(client, payoutId);
        await this.repo.processPayout(client, payoutId, caller.id, body.reference ?? null);
        const row = await this.repo.payoutInTx(client, payoutId, true);
        if (row === null) throw new Error('Processed payout could not be re-read');
        await this.audit.record(client, {
          actorUserId: caller.id,
          action: AUDIT_ACTIONS.payoutProcess,
          entityType: 'payout',
          entityId: row.id,
          oldData: { status: current.status },
          data: {
            riderId: row.rider_id,
            amount: row.amount,
            method: row.method,
            status: row.status,
            reference: row.reference,
            earningsCount: row.earnings_count,
          },
          ip: options.ip ?? null,
        });
        await this.notifyRider(client, row.rider_id, 'payoutProcessed', row.amount, row.id);
        return toAdminPayoutWire(this.encryption, row);
      },
      { retries: 2 },
    );
  }

  /** `POST /admin/rider-payouts/:id/reject`: release the bundle, reason shown. */
  async reject(
    caller: AuthenticatedUser,
    payoutId: string,
    body: RejectRiderPayoutBody,
    options: { ip?: string | null } = {},
  ): Promise<AdminRiderPayout> {
    this.assertAdmin(caller);
    if (!isPayoutIdShape(payoutId)) throw Errors.notFound('payout');
    return this.db.withTx(
      caller.id,
      async (client) => {
        const current = await this.lockPayoutForDecision(client, payoutId);
        await this.repo.rejectPayout(client, payoutId, caller.id, body.reason);
        const row = await this.repo.payoutInTx(client, payoutId, true);
        if (row === null) throw new Error('Rejected payout could not be re-read');
        await this.audit.record(client, {
          actorUserId: caller.id,
          action: AUDIT_ACTIONS.payoutReject,
          entityType: 'payout',
          entityId: row.id,
          oldData: { status: current.status },
          data: {
            riderId: row.rider_id,
            amount: row.amount,
            method: row.method,
            status: row.status,
            reason: body.reason,
            earningsReleased: current.earnings_count,
          },
          ip: options.ip ?? null,
        });
        await this.notifyRider(client, row.rider_id, 'payoutRejected', row.amount, row.id);
        return toAdminPayoutWire(this.encryption, row);
      },
      { retries: 2 },
    );
  }

  /** `POST /admin/riders/:id/cod-remittance`: record cash handed back. */
  async remitCod(
    caller: AuthenticatedUser,
    riderId: string,
    body: CodRemittanceBody,
    options: { ip?: string | null } = {},
  ): Promise<AdminRiderPayout> {
    this.assertAdmin(caller);
    if (!isPayoutIdShape(riderId)) throw Errors.notFound('rider');
    const amountPaisa = signedMoneyToPaisa(body.amount);
    return this.db.withTx(
      caller.id,
      async (client) => {
        const locked = await this.repo.lockRiderById(client, riderId);
        if (!locked) throw Errors.notFound('rider');
        const balance = await this.repo.balance(client, riderId);
        if (balance === null) throw Errors.notFound('rider');
        const outstandingPaisa = signedMoneyToPaisa(balance.cod_outstanding);
        const verdict = judgeCodRemittance(amountPaisa, outstandingPaisa);
        if (!verdict.ok) {
          if (verdict.reason === 'amount_not_positive') {
            throw Errors.validation([{ field: 'amount', rule: 'amount_positive' }]);
          }
          throw new AppError('COD_REMITTANCE_EXCEEDS_OUTSTANDING', {
            amount: paisaToMoney(amountPaisa),
            codOutstanding: balance.cod_outstanding,
          });
        }
        const remittanceId = await this.repo.insertRemittance(client, {
          riderId,
          amount: paisaToMoney(-amountPaisa),
          reference: body.reference,
          note: body.note ?? null,
          adminId: caller.id,
        });
        const row = await this.repo.payoutInTx(client, remittanceId, true);
        if (row === null) throw new Error('Recorded remittance could not be re-read');
        await this.audit.record(client, {
          actorUserId: caller.id,
          action: AUDIT_ACTIONS.codRemit,
          entityType: 'payout',
          entityId: row.id,
          data: {
            riderId,
            amount: paisaToMoney(amountPaisa),
            reference: body.reference,
            codOutstandingAfter: paisaToMoney(outstandingPaisa - amountPaisa),
          },
          ip: options.ip ?? null,
        });
        return toAdminPayoutWire(this.encryption, row);
      },
      { retries: 2 },
    );
  }

  /**
   * Locks rider-then-payout and judges the decision state: a
   * missing payout is 404, a decided or remittance row is 409
   * `PAYOUT_STATUS_CONFLICT` with the state that refused it.
   */
  private async lockPayoutForDecision(
    client: Parameters<MoneyRepository['lockPayout']>[0],
    payoutId: string,
  ) {
    const riderId = await this.repo.payoutRiderId(client, payoutId);
    if (riderId === null) throw Errors.notFound('payout');
    await this.repo.lockRiderById(client, riderId);
    const current = await this.repo.lockPayout(client, payoutId);
    if (current === null) throw Errors.notFound('payout');
    const verdict = judgePayoutDecision(current.status, signedMoneyToPaisa(current.amount));
    if (!verdict.ok) {
      throw new AppError('PAYOUT_STATUS_CONFLICT', {
        reason: verdict.reason,
        fromStatus: current.status,
      });
    }
    return current;
  }

  /**
   * T7.06: the rider hears the payout decision in its
   * transaction. Amount only — the reference/account details stay
   * in the app, never in a pushed body.
   */
  private async notifyRider(
    client: Parameters<MoneyRepository['lockPayout']>[0],
    riderId: string,
    templateKey: 'payoutProcessed' | 'payoutRejected',
    amount: string,
    payoutId: string,
  ): Promise<void> {
    const userId = await this.notifications.riderUserId(client, riderId);
    if (userId === null) return;
    await this.notifications.enqueue(client, {
      userId,
      templateKey,
      params: { amount },
      dedupeKey: `payout.${templateKey === 'payoutProcessed' ? 'processed' : 'rejected'}:${payoutId}`,
      data: { entityType: 'payout', entityId: payoutId, payoutId, riderId },
    });
  }

  private assertAdmin(caller: AuthenticatedUser): void {
    if (caller.role !== 'admin') throw Errors.forbidden();
  }
}
