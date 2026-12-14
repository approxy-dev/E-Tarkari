import { Injectable } from '@nestjs/common';
// Value imports: injected classes, decorator metadata (ADR 0002).
import { AUDIT_ACTIONS, AuditService } from '../../common/audit/audit.service.js';
import { NotificationService } from '../../common/notifications/notification.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError, Errors } from '../../common/errors/app-error.js';
import { clampLimit, cursorPage, type CursorPage } from '../../common/pagination/pagination.js';
import { DbService, type TxClient } from '../../db/db.service.js';
import type {
  AdminSettlementListQuery,
  CreateSettlementBody,
  FailSettlementBody,
  ProcessSettlementBody,
  Settlement,
  SettlementCandidatesQuery,
  SettlementCandidatesResponse,
  SettlementDetail,
  StoreSettlementListQuery,
} from '../../openapi/schemas/settlement.schema.js';
import { OwnershipService, ownershipFailure } from '../ownership/ownership.service.js';
import { paisaToMoney, signedMoneyToPaisa } from '../riders/money.rules.js';
import { SettlementRepository, type SettlementRow } from './settlement.repository.js';
import {
  isSameSettlementPayload,
  judgeSettlementAmounts,
  judgeSettlementDecision,
} from './settlement.rules.js';
import {
  isSettlementIdShape,
  parseSettlementCursor,
  toCandidateWire,
  toCandidatesSummaryWire,
  toSettlementItemWire,
  toSettlementWire,
} from './settlement.wire.js';

/**
 * Store settlement (T6.09), recorded in `docs/phase6-notes.md`
 * §9: admin candidates/create/queue/process/fail, and the
 * store's own read. Admin-only writes by the global `RolesGuard`,
 * repeated here for internal callers.
 *
 * Decisions:
 *
 *   1. **The DB derives every total.** Creation inserts the
 *      header (refund/adjustment/note/key) and the items;
 *      `fill_store_payout_item` copies each order snapshot and
 *      `sync_store_payout_totals` derives gross/commission, net
 *      in the derive trigger. The service sums the locked order
 *      snapshots only to judge the amounts before inserting —
 *      the answer is always read back from the derived row.
 *   2. **The whole batch stands or falls together.** Any order
 *      missing, another store's, undelivered or delivered
 *      outside the period refuses the create (422 naming the
 *      orders); an already-settled order is 409
 *      `SETTLEMENT_CONFLICT` naming them, so the console can
 *      drop those and retry the rest. Nothing is partially
 *      settled.
 *   3. **`refundAmount` defaults to the processed refunds** of
 *      the selected orders; explicit overrides. The net may
 *      reach zero, never below — no carry-forward ledger exists
 *      for a store to owe against. The adjustment is bounded by
 *      the batch gross.
 *   4. **Idempotency is store-scoped** (the T6.08 pattern): the
 *      body key replays the batch it created (200) for the same
 *      payload whatever state it has since reached; a different
 *      payload is 409 `IDEMPOTENCY_CONFLICT`. Judged under the
 *      store row lock, so concurrent creates serialise: same key
 *      into create + replay, overlapping orders into one batch +
 *      `SETTLEMENT_CONFLICT`.
 *   5. **Fail releases the orders** (0015): the batch stays as
 *      history with its reason shown to the store, its items
 *      stamp `released_at`, and the orders return to candidates
 *      for re-settlement. Process/fail on a paid or failed batch
 *      is 409 `SETTLEMENT_STATUS_CONFLICT` — paid is immutable,
 *      never re-stamped. No start-processing verb (T6.08).
 *   6. **Financial visibility is owner + manager.** Plain staff
 *      answer 403 on the store reads (the store was listed to
 *      them); another store's owner/staff answer the ownership
 *      404. Admins may use the store reads too, as with
 *      `GET /stores/:id`.
 *   7. **Audit**: the triggers snapshot inserts/status flips as
 *      `store_payouts.insert`/`update` (key redacted, 0015); the
 *      API writes `settlement.create`/`process`/`fail` beside
 *      them. A replay writes nothing.
 *   8. **Lock order is store row, then settlement row, then
 *      orders/items in id order**, everywhere.
 */

/** The create outcome: the settlement, and whether this request created it. */
export interface CreateSettlementResult {
  settlement: Settlement;
  created: boolean;
}

@Injectable()
export class SettlementService {
  constructor(
    private readonly db: DbService,
    private readonly repo: SettlementRepository,
    private readonly ownership: OwnershipService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationService,
  ) {}

  /** `GET /admin/settlements/candidates`: unsettled delivered orders for a store. */
  async candidates(
    caller: AuthenticatedUser,
    query: SettlementCandidatesQuery,
  ): Promise<SettlementCandidatesResponse> {
    this.assertAdmin(caller);
    if (!(await this.repo.storeExists(query.storeId))) throw Errors.notFound('store');
    const limit = clampLimit(query.limit);
    const cursor = parseSettlementCursor(query.cursor);
    const period =
      query.periodStart !== undefined && query.periodEnd !== undefined
        ? { periodStart: query.periodStart, periodEnd: query.periodEnd }
        : null;
    const [rows, summary] = await Promise.all([
      this.repo.listCandidates(query.storeId, period, cursor, limit + 1),
      this.repo.candidatesSummary(query.storeId, period),
    ]);
    const page = cursorPage(
      rows,
      limit,
      (row) => toCandidateWire(row),
      (row) => ({ c: row.delivered_at_cursor, id: row.order_id }),
    );
    return { ...page, summary: toCandidatesSummaryWire(summary) };
  }

  /** `POST /admin/settlements`: create a batch (201), or replay it (200). */
  async create(
    caller: AuthenticatedUser,
    body: CreateSettlementBody,
    options: { ip?: string | null } = {},
  ): Promise<CreateSettlementResult> {
    this.assertAdmin(caller);
    return this.db.withTx(
      caller.id,
      async (client) => {
        if (!(await this.repo.lockStore(client, body.storeId))) {
          throw Errors.notFound('store');
        }
        if (body.periodEnd > (await this.repo.kathmanduToday(client))) {
          throw new AppError('VALIDATION_ERROR', {
            fields: [{ field: 'periodEnd', rule: 'period_in_future' }],
            reason: 'period_in_future',
            periodEnd: body.periodEnd,
          });
        }

        const requestedRefundPaisa =
          body.refundAmount === undefined ? null : signedMoneyToPaisa(body.refundAmount);
        const adjustmentPaisa =
          body.adjustment === undefined ? 0n : signedMoneyToPaisa(body.adjustment);

        // Idempotency first, under the store lock: a replay is
        // judged against what the key created, not against the
        // orders' current state (they are settled — by that batch).
        const existing = await this.repo.settlementByIdempotencyKey(
          client,
          body.storeId,
          body.idempotencyKey,
        );
        if (existing !== null) {
          const same = isSameSettlementPayload(
            {
              orderIds: await this.repo.itemOrderIds(client, existing.id),
              periodStart: existing.period_start,
              periodEnd: existing.period_end,
              refundPaisa: signedMoneyToPaisa(existing.refund_amount),
              requestedRefundPaisa: null,
              adjustmentPaisa: signedMoneyToPaisa(existing.adjustment),
              note: existing.note,
            },
            {
              orderIds: body.orderIds,
              periodStart: body.periodStart,
              periodEnd: body.periodEnd,
              refundPaisa: requestedRefundPaisa ?? 0n,
              requestedRefundPaisa,
              adjustmentPaisa,
              note: body.note ?? null,
            },
          );
          if (!same) throw new AppError('IDEMPOTENCY_CONFLICT');
          return { settlement: toSettlementWire(existing), created: false };
        }

        const facts = await this.repo.lockOrders(client, body.orderIds);
        const byId = new Map(facts.map((fact) => [fact.id, fact]));
        const missing = body.orderIds.filter((orderId) => !byId.has(orderId));
        this.refuseIneligible('order_not_found', missing);
        this.refuseIneligible(
          'order_other_store',
          facts.filter((fact) => fact.store_id !== body.storeId).map((fact) => fact.id),
        );
        this.refuseIneligible(
          'order_not_delivered',
          facts.filter((fact) => fact.status !== 'delivered').map((fact) => fact.id),
        );
        const settled = facts.filter((fact) => fact.already_settled).map((fact) => fact.id);
        if (settled.length > 0) {
          throw new AppError('SETTLEMENT_CONFLICT', {
            reason: 'already_settled',
            orderIds: settled.join(','),
            orderCount: settled.length,
          });
        }
        this.refuseIneligible(
          'order_outside_period',
          facts
            .filter(
              (fact) =>
                fact.delivered_date === null ||
                fact.delivered_date < body.periodStart ||
                fact.delivered_date > body.periodEnd,
            )
            .map((fact) => fact.id),
        );

        const grossPaisa = sumPaisa(facts.map((fact) => fact.gross_amount));
        const commissionPaisa = sumPaisa(facts.map((fact) => fact.commission_amount));
        const derivedRefundPaisa = sumPaisa(facts.map((fact) => fact.refunded_amount));
        const refundPaisa = requestedRefundPaisa ?? derivedRefundPaisa;
        const verdict = judgeSettlementAmounts({
          grossPaisa,
          commissionPaisa,
          refundPaisa,
          adjustmentPaisa,
        });
        if (!verdict.ok) {
          const field =
            verdict.reason === 'adjustment_exceeds_gross' ? 'adjustment' : 'refundAmount';
          throw new AppError('VALIDATION_ERROR', {
            fields: [{ field, rule: verdict.reason }],
            reason: verdict.reason,
            grossAmount: paisaToMoney(grossPaisa),
            commissionAmount: paisaToMoney(commissionPaisa),
            refundAmount: paisaToMoney(refundPaisa),
            adjustment: paisaToMoney(adjustmentPaisa),
            netAmount: paisaToMoney(grossPaisa - commissionPaisa - refundPaisa + adjustmentPaisa),
          });
        }

        const settlementId = await this.repo.insertSettlement(client, {
          storeId: body.storeId,
          periodStart: body.periodStart,
          periodEnd: body.periodEnd,
          refundAmount: paisaToMoney(refundPaisa),
          adjustment: paisaToMoney(adjustmentPaisa),
          note: body.note ?? null,
          idempotencyKey: body.idempotencyKey,
        });
        await this.repo.insertItems(client, settlementId, body.orderIds);
        const row = await this.repo.settlementInTx(client, settlementId);
        if (row === null) throw new Error('Created settlement could not be re-read');
        await this.audit.record(client, {
          actorUserId: caller.id,
          action: AUDIT_ACTIONS.settlementCreate,
          entityType: 'settlement',
          entityId: row.id,
          data: {
            storeId: row.store_id,
            periodStart: row.period_start,
            periodEnd: row.period_end,
            grossAmount: row.gross_amount,
            commissionAmount: row.commission_amount,
            refundAmount: row.refund_amount,
            refundDerived: requestedRefundPaisa === null,
            adjustment: row.adjustment,
            netAmount: row.net_amount,
            ordersCount: row.orders_count,
            note: row.note,
          },
          ip: options.ip ?? null,
        });
        return { settlement: toSettlementWire(row), created: true };
      },
      { retries: 2 },
    );
  }

  /** `GET /admin/settlements`: the queue, oldest first. */
  async listAdmin(
    caller: AuthenticatedUser,
    query: AdminSettlementListQuery,
  ): Promise<CursorPage<Settlement>> {
    this.assertAdmin(caller);
    const limit = clampLimit(query.limit);
    const cursor = parseSettlementCursor(query.cursor);
    const rows = await this.repo.listAdminSettlements(
      { status: query.status, storeId: query.storeId },
      cursor,
      limit + 1,
    );
    return cursorPage(
      rows,
      limit,
      (row) => toSettlementWire(row),
      (row) => ({ c: row.created_at_cursor, id: row.id }),
    );
  }

  /** `GET /admin/settlements/:id`: one batch with its orders. */
  async getAdmin(caller: AuthenticatedUser, settlementId: string): Promise<SettlementDetail> {
    this.assertAdmin(caller);
    if (!isSettlementIdShape(settlementId)) throw Errors.notFound('settlement');
    const row = await this.repo.settlement(settlementId);
    if (row === null) throw Errors.notFound('settlement');
    return this.detail(row);
  }

  /** `POST /admin/settlements/:id/process`: mark paid, reference recorded. */
  async process(
    caller: AuthenticatedUser,
    settlementId: string,
    body: ProcessSettlementBody,
    options: { ip?: string | null } = {},
  ): Promise<Settlement> {
    this.assertAdmin(caller);
    if (!isSettlementIdShape(settlementId)) throw Errors.notFound('settlement');
    return this.db.withTx(
      caller.id,
      async (client) => {
        const current = await this.lockForDecision(client, settlementId);
        await this.repo.processSettlement(client, settlementId, caller.id, body.reference ?? null);
        const row = await this.repo.settlementInTx(client, settlementId);
        if (row === null) throw new Error('Processed settlement could not be re-read');
        await this.audit.record(client, {
          actorUserId: caller.id,
          action: AUDIT_ACTIONS.settlementProcess,
          entityType: 'settlement',
          entityId: row.id,
          oldData: { status: current.status },
          data: {
            storeId: row.store_id,
            netAmount: row.net_amount,
            status: row.status,
            reference: row.reference,
            ordersCount: row.orders_count,
          },
          ip: options.ip ?? null,
        });
        await this.notifyStore(client, row, 'settlementProcessed');
        return toSettlementWire(row);
      },
      { retries: 2 },
    );
  }

  /** `POST /admin/settlements/:id/fail`: release the orders, reason shown. */
  async fail(
    caller: AuthenticatedUser,
    settlementId: string,
    body: FailSettlementBody,
    options: { ip?: string | null } = {},
  ): Promise<Settlement> {
    this.assertAdmin(caller);
    if (!isSettlementIdShape(settlementId)) throw Errors.notFound('settlement');
    return this.db.withTx(
      caller.id,
      async (client) => {
        const current = await this.lockForDecision(client, settlementId);
        const released = await this.repo.failSettlement(
          client,
          settlementId,
          caller.id,
          body.reason,
        );
        const row = await this.repo.settlementInTx(client, settlementId);
        if (row === null) throw new Error('Failed settlement could not be re-read');
        await this.audit.record(client, {
          actorUserId: caller.id,
          action: AUDIT_ACTIONS.settlementFail,
          entityType: 'settlement',
          entityId: row.id,
          oldData: { status: current.status },
          data: {
            storeId: row.store_id,
            netAmount: row.net_amount,
            status: row.status,
            reason: body.reason,
            ordersReleased: released,
          },
          ip: options.ip ?? null,
        });
        await this.notifyStore(client, row, 'settlementFailed');
        return toSettlementWire(row);
      },
      { retries: 2 },
    );
  }

  /**
   * T7.06: settlement outcomes go to the owner + managers (the
   * settlement-visibility split) as an in-app record in the
   * deciding transaction — console money, not a push.
   */
  private async notifyStore(
    client: TxClient,
    row: SettlementRow,
    templateKey: 'settlementProcessed' | 'settlementFailed',
  ): Promise<void> {
    const [context, recipients] = await Promise.all([
      this.notifications.storeContext(client, row.store_id),
      this.notifications.storeUserIds(client, row.store_id, 'managers'),
    ]);
    if (context === null) return;
    await this.notifications.enqueueMany(
      client,
      recipients.map((userId) => ({
        userId,
        templateKey,
        params: {
          amount: row.net_amount,
          storeNameEn: context.storeNameEn,
          storeNameNe: context.storeNameNe,
        },
        dedupeKey:
          `settlement.${templateKey === 'settlementProcessed' ? 'processed' : 'failed'}:` +
          `${row.id}`,
        data: {
          entityType: 'settlement',
          entityId: row.id,
          settlementId: row.id,
          storeId: row.store_id,
        },
      })),
    );
  }

  /** `GET /stores/:id/settlements`: the store's own batches, newest first. */
  async listStore(
    caller: AuthenticatedUser,
    storeId: string,
    query: StoreSettlementListQuery,
  ): Promise<CursorPage<Settlement>> {
    await this.assertFinancialAccess(caller, storeId);
    const limit = clampLimit(query.limit);
    const cursor = parseSettlementCursor(query.cursor);
    const rows = await this.repo.listStoreSettlements(storeId, query.status, cursor, limit + 1);
    return cursorPage(
      rows,
      limit,
      (row) => toSettlementWire(row),
      (row) => ({ c: row.created_at_cursor, id: row.id }),
    );
  }

  /** `GET /stores/:id/settlements/:settlementId`: one own batch with orders. */
  async getStore(
    caller: AuthenticatedUser,
    storeId: string,
    settlementId: string,
  ): Promise<SettlementDetail> {
    await this.assertFinancialAccess(caller, storeId);
    if (!isSettlementIdShape(settlementId)) throw Errors.notFound('settlement');
    const row = await this.repo.settlement(settlementId);
    if (row === null || row.store_id !== storeId) throw Errors.notFound('settlement');
    return this.detail(row);
  }

  private async detail(row: SettlementRow): Promise<SettlementDetail> {
    const items = await this.repo.items(row.id);
    return { ...toSettlementWire(row), items: items.map(toSettlementItemWire) };
  }

  /**
   * Locks store-then-settlement and judges the decision state:
   * a missing batch is 404, a decided one is 409
   * `SETTLEMENT_STATUS_CONFLICT` with the state that refused it.
   */
  private async lockForDecision(client: TxClient, settlementId: string): Promise<SettlementRow> {
    const storeId = await this.repo.settlementStoreId(client, settlementId);
    if (storeId === null) throw Errors.notFound('settlement');
    await this.repo.lockStore(client, storeId);
    const current = await this.repo.lockSettlement(client, settlementId);
    if (current === null) throw Errors.notFound('settlement');
    const verdict = judgeSettlementDecision(current.status);
    if (!verdict.ok) {
      throw new AppError('SETTLEMENT_STATUS_CONFLICT', {
        reason: verdict.reason,
        fromStatus: current.status,
      });
    }
    return current;
  }

  /**
   * Owner + manager financial visibility: `assertStoreAccess`
   * decides the cross-store/missing 404, then plain staff (who
   * legitimately know the store) answer the clearer 403. Admins
   * pass, with the store's existence still judged.
   */
  private async assertFinancialAccess(caller: AuthenticatedUser, storeId: string): Promise<void> {
    if (caller.role === 'admin') {
      if (!isSettlementIdShape(storeId) || !(await this.repo.storeExists(storeId))) {
        throw Errors.notFound('store');
      }
      return;
    }
    if (caller.role !== 'store_owner' && caller.role !== 'store_staff') {
      throw Errors.forbidden();
    }
    await this.ownership.assertStoreAccess(caller, storeId);
    const facts = await this.repo.storeAccessFacts(storeId, caller.id);
    if (facts === null) ownershipFailure();
    if (facts.owner_id === caller.id || facts.staff_role === 'manager') return;
    throw Errors.forbidden();
  }

  /** One ineligible category refuses the whole batch, naming its orders. */
  private refuseIneligible(reason: string, orderIds: string[]): void {
    if (orderIds.length === 0) return;
    throw new AppError('VALIDATION_ERROR', {
      fields: [{ field: 'orderIds', rule: reason }],
      reason,
      orderIds: orderIds.join(','),
      orderCount: orderIds.length,
    });
  }

  private assertAdmin(caller: AuthenticatedUser): void {
    if (caller.role !== 'admin') throw Errors.forbidden();
  }
}

/** Sums decimal-string money as BigInt paisa. */
function sumPaisa(values: string[]): bigint {
  return values.reduce((total, value) => total + signedMoneyToPaisa(value), 0n);
}
