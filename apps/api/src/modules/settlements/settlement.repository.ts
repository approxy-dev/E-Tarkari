import { Injectable } from '@nestjs/common';
import type { PaymentMethod, PaymentStatus, SettlementStatus } from '@etarkari/shared/enums';
import { DbService, type Row, type TxClient } from '../../db/db.service.js';

/**
 * The store-settlement statements (T6.09): candidates over
 * `v_order_settlement`, batch creation (header insert + item
 * inserts the DB fills from the order snapshots), the admin
 * queue, the store's own list, and the process/fail decisions.
 * Shared by the admin and store controllers (stateless, provided
 * in both modules — the money-repository pattern).
 *
 * Lock ordering, everywhere: store row first, then the
 * settlement row, then orders/items in id order. Creating a
 * batch, processing it and failing it all serialise on the store
 * row, so two admins settling overlapping orders cannot both
 * win: the loser re-reads under the lock and finds the orders
 * settled (the partial unique is the backstop, not the plan).
 *
 * Money columns are cast to two-decimal text in SQL — `pg`
 * returns NUMERIC as string, and a bare `COALESCE(SUM(...),0)`
 * would render `0` instead of `0.00` (the T6.06 trap). There are
 * no bank-account fields on `stores` to mask: `reference` is the
 * admin's own transaction reference, shown to the store.
 */

/** One settlement batch with its store facts. */
export interface SettlementRow extends Row {
  id: string;
  store_id: string;
  store_name_en: string;
  store_name_ne: string;
  store_slug: string;
  /** `YYYY-MM-DD`, null on legacy/ops rows. */
  period_start: string | null;
  period_end: string | null;
  gross_amount: string;
  commission_amount: string;
  refund_amount: string;
  adjustment: string;
  net_amount: string;
  status: SettlementStatus;
  reference: string | null;
  note: string | null;
  failure_reason: string | null;
  /** Items in the batch, released history included. */
  orders_count: number;
  created_at: Date;
  /** `created_at` at microsecond precision, for the keyset cursor. */
  created_at_cursor: string;
  processed_at: Date | null;
}

/** One order inside a batch, snapshot amounts. */
export interface SettlementItemRow extends Row {
  id: string;
  order_id: string;
  order_number: string;
  delivered_at: Date | null;
  gross_amount: string;
  commission_amount: string;
  net_amount: string;
  released_at: Date | null;
}

/** One unsettled delivered order with its breakdown and refunds. */
export interface SettlementCandidateRow extends Row {
  order_id: string;
  order_number: string;
  delivered_at: Date;
  /** `delivered_at` at microsecond precision, for the keyset cursor. */
  delivered_at_cursor: string;
  payment_method: PaymentMethod;
  payment_status: PaymentStatus;
  gross_amount: string;
  commission_amount: string;
  store_net_amount: string;
  customer_total: string;
  delivery_fee: string;
  delivery_discount: string;
  rider_fee: string;
  delivery_margin: string;
  refunded_amount: string;
  pending_refund_amount: string;
  net_after_refunds_amount: string;
}

/** Whole-filter candidate totals. */
export interface SettlementCandidatesSummaryRow extends Row {
  order_count: number;
  gross_amount: string;
  commission_amount: string;
  store_net_amount: string;
  refunded_amount: string;
  net_after_refunds_amount: string;
}

/** The order facts a create is judged against, read under lock. */
export interface SettlementOrderFactsRow extends Row {
  id: string;
  store_id: string;
  status: string;
  /** Kathmandu calendar date of delivery, `YYYY-MM-DD`. */
  delivered_date: string | null;
  gross_amount: string;
  commission_amount: string;
  /** Processed refunds against the order. */
  refunded_amount: string;
  /** An active (unreleased) settlement item already holds it. */
  already_settled: boolean;
}

/** Who the caller is to a store, for the financial-visibility rule. */
export interface StoreAccessFactsRow extends Row {
  owner_id: string;
  staff_role: 'manager' | 'staff' | null;
}

const SETTLEMENT_COLUMNS = `p.id, p.store_id,
  s.name_en AS store_name_en, s.name_ne AS store_name_ne, s.slug AS store_slug,
  p.period_start::text AS period_start, p.period_end::text AS period_end,
  p.gross_amount::text AS gross_amount,
  p.commission_amount::text AS commission_amount,
  p.refund_amount::text AS refund_amount,
  p.adjustment::text AS adjustment,
  p.net_amount::text AS net_amount,
  p.status, p.reference, p.note, p.failure_reason,
  (SELECT count(*)::int FROM store_payout_items i WHERE i.payout_id = p.id)
    AS orders_count,
  p.created_at,
  to_char(p.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
    AS created_at_cursor,
  p.processed_at`;

const SETTLEMENT_FROM = `FROM store_payouts p JOIN stores s ON s.id = p.store_id`;

/**
 * Candidates: delivered, not actively settled, optionally
 * delivered inside a Kathmandu period. The refund sums ride
 * along per order — processed is what creation deducts by
 * default, pending is what the admin must not be surprised by.
 */
const CANDIDATE_WHERE = `v.store_id = $1 AND NOT v.is_settled
  AND ($2::date IS NULL
       OR (v.delivered_at AT TIME ZONE 'Asia/Kathmandu')::date BETWEEN $2::date AND $3::date)`;

const REFUNDED_SUM = `COALESCE((SELECT SUM(r.amount) FROM refunds r
             WHERE r.order_id = v.order_id AND r.status = 'processed'), 0)`;

@Injectable()
export class SettlementRepository {
  constructor(private readonly db: DbService) {}

  /** Whether a live store with this id exists (admin reads 404 otherwise). */
  async storeExists(storeId: string): Promise<boolean> {
    const row = await this.db.queryOne<{ id: string }>(
      'SELECT id FROM stores WHERE id = $1 AND deleted_at IS NULL',
      [storeId],
    );
    return row !== null;
  }

  /** One keyset page of candidates, oldest delivery first. */
  async listCandidates(
    storeId: string,
    period: { periodStart: string; periodEnd: string } | null,
    cursor: { c: string; id: string } | null,
    fetchLimit: number,
  ): Promise<SettlementCandidateRow[]> {
    return this.db.query<SettlementCandidateRow>(
      `SELECT v.order_id, o.order_number::text AS order_number,
              v.delivered_at,
              to_char(v.delivered_at AT TIME ZONE 'UTC',
                      'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS delivered_at_cursor,
              o.payment_method, o.payment_status,
              v.store_gross_amount::text AS gross_amount,
              v.commission_amount::text AS commission_amount,
              v.store_net_amount::text AS store_net_amount,
              v.customer_total::text AS customer_total,
              v.delivery_fee::text AS delivery_fee,
              v.delivery_discount::text AS delivery_discount,
              v.rider_fee::text AS rider_fee,
              v.delivery_margin::numeric(14,2)::text AS delivery_margin,
              ${REFUNDED_SUM}::numeric(14,2)::text AS refunded_amount,
              COALESCE((SELECT SUM(r.amount) FROM refunds r
                         WHERE r.order_id = v.order_id AND r.status = 'pending'), 0)
                ::numeric(14,2)::text AS pending_refund_amount,
              (v.store_net_amount - ${REFUNDED_SUM})
                ::numeric(14,2)::text AS net_after_refunds_amount
         FROM v_order_settlement v
         JOIN orders o ON o.id = v.order_id
        WHERE ${CANDIDATE_WHERE}
          AND ($4::timestamptz IS NULL
               OR (v.delivered_at, v.order_id) > ($4::timestamptz, $5::uuid))
        ORDER BY v.delivered_at ASC, v.order_id ASC
        LIMIT $6`,
      [
        storeId,
        period?.periodStart ?? null,
        period?.periodEnd ?? null,
        cursor?.c ?? null,
        cursor?.id ?? null,
        fetchLimit,
      ],
    );
  }

  /** Totals over every candidate matching the filter. */
  async candidatesSummary(
    storeId: string,
    period: { periodStart: string; periodEnd: string } | null,
  ): Promise<SettlementCandidatesSummaryRow> {
    const row = await this.db.queryOne<SettlementCandidatesSummaryRow>(
      `SELECT count(*)::int AS order_count,
              COALESCE(SUM(v.store_gross_amount), 0)::numeric(14,2)::text AS gross_amount,
              COALESCE(SUM(v.commission_amount), 0)::numeric(14,2)::text AS commission_amount,
              COALESCE(SUM(v.store_net_amount), 0)::numeric(14,2)::text AS store_net_amount,
              COALESCE(SUM(${REFUNDED_SUM}), 0)::numeric(14,2)::text AS refunded_amount,
              (COALESCE(SUM(v.store_net_amount), 0) - COALESCE(SUM(${REFUNDED_SUM}), 0))
                ::numeric(14,2)::text AS net_after_refunds_amount
         FROM v_order_settlement v
        WHERE ${CANDIDATE_WHERE}`,
      [storeId, period?.periodStart ?? null, period?.periodEnd ?? null],
    );
    // An aggregate without GROUP BY always answers one row.
    return row as SettlementCandidatesSummaryRow;
  }

  /** Locks one live store row (the settlement serialisation point). */
  async lockStore(client: TxClient, storeId: string): Promise<boolean> {
    const { rows } = await client.query<{ id: string }>(
      'SELECT id FROM stores WHERE id = $1 AND deleted_at IS NULL FOR UPDATE',
      [storeId],
    );
    return rows.length > 0;
  }

  /** Today in Asia/Kathmandu, `YYYY-MM-DD` (the period future bound). */
  async kathmanduToday(client: TxClient): Promise<string> {
    const { rows } = await client.query<{ today: string }>(
      `SELECT (now() AT TIME ZONE 'Asia/Kathmandu')::date::text AS today`,
    );
    return rows[0]?.today as string;
  }

  /** The settlement a store's idempotency key already created, if any. */
  async settlementByIdempotencyKey(
    client: TxClient,
    storeId: string,
    idempotencyKey: string,
  ): Promise<SettlementRow | null> {
    const { rows } = await client.query<SettlementRow>(
      `SELECT ${SETTLEMENT_COLUMNS} ${SETTLEMENT_FROM}
        WHERE p.store_id = $1 AND p.idempotency_key = $2`,
      [storeId, idempotencyKey],
    );
    return rows[0] ?? null;
  }

  /** Every order id in a batch, released history included (replay compare). */
  async itemOrderIds(client: TxClient, settlementId: string): Promise<string[]> {
    const { rows } = await client.query<{ order_id: string }>(
      'SELECT order_id FROM store_payout_items WHERE payout_id = $1 ORDER BY order_id',
      [settlementId],
    );
    return rows.map((row) => row.order_id);
  }

  /**
   * Locks the named orders in id order and reads the facts the
   * create is judged against. Missing ids are simply absent from
   * the answer — the service names them.
   */
  async lockOrders(client: TxClient, orderIds: string[]): Promise<SettlementOrderFactsRow[]> {
    const { rows } = await client.query<SettlementOrderFactsRow>(
      `SELECT o.id, o.store_id, o.status::text AS status,
              (o.delivered_at AT TIME ZONE 'Asia/Kathmandu')::date::text
                AS delivered_date,
              o.store_gross_amount::text AS gross_amount,
              o.commission_amount::text AS commission_amount,
              COALESCE((SELECT SUM(r.amount) FROM refunds r
                         WHERE r.order_id = o.id AND r.status = 'processed'), 0)
                ::numeric(14,2)::text AS refunded_amount,
              EXISTS (SELECT 1 FROM store_payout_items i
                       WHERE i.order_id = o.id AND i.released_at IS NULL)
                AS already_settled
         FROM orders o
        WHERE o.id = ANY($1::uuid[])
        ORDER BY o.id
        FOR UPDATE OF o`,
      [orderIds],
    );
    return rows;
  }

  /**
   * Inserts the batch header. Gross/commission start at the
   * column defaults and derive from the items as they land
   * (`sync_store_payout_totals`); net derives in the same
   * trigger family. The API never writes a total it can read back.
   */
  async insertSettlement(
    client: TxClient,
    settlement: {
      storeId: string;
      periodStart: string;
      periodEnd: string;
      refundAmount: string;
      adjustment: string;
      note: string | null;
      idempotencyKey: string;
    },
  ): Promise<string> {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO store_payouts
         (store_id, period_start, period_end, refund_amount, adjustment,
          note, idempotency_key)
       VALUES ($1, $2::date, $3::date, $4::numeric, $5::numeric, $6, $7)
       RETURNING id`,
      [
        settlement.storeId,
        settlement.periodStart,
        settlement.periodEnd,
        settlement.refundAmount,
        settlement.adjustment,
        settlement.note,
        settlement.idempotencyKey,
      ],
    );
    return rows[0]?.id as string;
  }

  /**
   * Inserts the batch items; `fill_store_payout_item` copies each
   * order's snapshot over whatever the caller sent (the amounts
   * here are placeholders the trigger overwrites — the columns
   * are NOT NULL) and refuses undelivered/cross-store orders.
   */
  async insertItems(client: TxClient, settlementId: string, orderIds: string[]): Promise<void> {
    await client.query(
      `INSERT INTO store_payout_items (payout_id, order_id, gross_amount, commission_amount, net_amount)
       SELECT $1, unnest($2::uuid[]), 0, 0, 0`,
      [settlementId, orderIds],
    );
  }

  /** One settlement with store facts, for admins and the owning store. */
  async settlement(settlementId: string): Promise<SettlementRow | null> {
    return this.db.queryOne<SettlementRow>(
      `SELECT ${SETTLEMENT_COLUMNS} ${SETTLEMENT_FROM} WHERE p.id = $1`,
      [settlementId],
    );
  }

  /** Re-reads a settlement inside a transaction (after a write). */
  async settlementInTx(client: TxClient, settlementId: string): Promise<SettlementRow | null> {
    const { rows } = await client.query<SettlementRow>(
      `SELECT ${SETTLEMENT_COLUMNS} ${SETTLEMENT_FROM} WHERE p.id = $1`,
      [settlementId],
    );
    return rows[0] ?? null;
  }

  /** One keyset page of the admin queue, oldest first. */
  async listAdminSettlements(
    filters: { status?: SettlementStatus; storeId?: string },
    cursor: { c: string; id: string } | null,
    fetchLimit: number,
  ): Promise<SettlementRow[]> {
    return this.db.query<SettlementRow>(
      `SELECT ${SETTLEMENT_COLUMNS} ${SETTLEMENT_FROM}
        WHERE ($1::settlement_status IS NULL OR p.status = $1)
          AND ($2::uuid IS NULL OR p.store_id = $2)
          AND ($3::timestamptz IS NULL OR (p.created_at, p.id) > ($3::timestamptz, $4::uuid))
        ORDER BY p.created_at ASC, p.id ASC
        LIMIT $5`,
      [
        filters.status ?? null,
        filters.storeId ?? null,
        cursor?.c ?? null,
        cursor?.id ?? null,
        fetchLimit,
      ],
    );
  }

  /** One keyset page of a store's own settlements, newest first. */
  async listStoreSettlements(
    storeId: string,
    status: SettlementStatus | undefined,
    cursor: { c: string; id: string } | null,
    fetchLimit: number,
  ): Promise<SettlementRow[]> {
    return this.db.query<SettlementRow>(
      `SELECT ${SETTLEMENT_COLUMNS} ${SETTLEMENT_FROM}
        WHERE p.store_id = $1
          AND ($2::settlement_status IS NULL OR p.status = $2)
          AND ($3::timestamptz IS NULL OR (p.created_at, p.id) < ($3::timestamptz, $4::uuid))
        ORDER BY p.created_at DESC, p.id DESC
        LIMIT $5`,
      [storeId, status ?? null, cursor?.c ?? null, cursor?.id ?? null, fetchLimit],
    );
  }

  /** The batched orders, oldest delivery first, released history included. */
  async items(settlementId: string): Promise<SettlementItemRow[]> {
    return this.db.query<SettlementItemRow>(
      `SELECT i.id, i.order_id, o.order_number::text AS order_number,
              o.delivered_at,
              i.gross_amount::text AS gross_amount,
              i.commission_amount::text AS commission_amount,
              i.net_amount::text AS net_amount,
              i.released_at
         FROM store_payout_items i
         JOIN orders o ON o.id = i.order_id
        WHERE i.payout_id = $1
        ORDER BY o.delivered_at ASC, i.order_id ASC`,
      [settlementId],
    );
  }

  /** Which store a settlement belongs to (read before the store lock). */
  async settlementStoreId(client: TxClient, settlementId: string): Promise<string | null> {
    const { rows } = await client.query<{ store_id: string }>(
      'SELECT store_id FROM store_payouts WHERE id = $1',
      [settlementId],
    );
    return rows[0]?.store_id ?? null;
  }

  /** Locks one settlement row (after its store row) and returns it. */
  async lockSettlement(client: TxClient, settlementId: string): Promise<SettlementRow | null> {
    const { rows } = await client.query<SettlementRow>(
      `SELECT ${SETTLEMENT_COLUMNS} ${SETTLEMENT_FROM}
        WHERE p.id = $1
        FOR UPDATE OF p`,
      [settlementId],
    );
    return rows[0] ?? null;
  }

  /**
   * Marks a batch paid. The derive-net trigger stamps
   * `processed_at`; paid is immutable from here (0015 guard).
   */
  async processSettlement(
    client: TxClient,
    settlementId: string,
    adminId: string,
    reference: string | null,
  ): Promise<void> {
    await client.query(
      `UPDATE store_payouts
          SET status = 'paid', processed_by = $2,
              reference = COALESCE($3, reference)
        WHERE id = $1`,
      [settlementId, adminId, reference],
    );
  }

  /**
   * Fails a batch and releases its orders in the same
   * transaction: status first (the 0015 item guard only releases
   * from a failed payout), then the items stamp `released_at`
   * and return to the candidates view. The header totals stay —
   * the batch remains as history of what failed. Returns how
   * many orders were released.
   */
  async failSettlement(
    client: TxClient,
    settlementId: string,
    adminId: string,
    reason: string,
  ): Promise<number> {
    await client.query(
      `UPDATE store_payouts
          SET status = 'failed', processed_by = $2, failure_reason = $3
        WHERE id = $1`,
      [settlementId, adminId, reason],
    );
    const released = await client.query(
      `UPDATE store_payout_items SET released_at = now()
        WHERE payout_id = $1 AND released_at IS NULL`,
      [settlementId],
    );
    return released.rowCount ?? 0;
  }

  /**
   * The caller's relationship to a live store: owner id and staff
   * role in one read, null when the store does not exist (or is
   * deleted). The service pairs it with `assertStoreAccess`,
   * which decides the 404 shape; this decides owner/manager vs
   * plain staff.
   */
  async storeAccessFacts(storeId: string, userId: string): Promise<StoreAccessFactsRow | null> {
    return this.db.queryOne<StoreAccessFactsRow>(
      `SELECT s.owner_id, ss.role AS staff_role
         FROM stores s
         LEFT JOIN store_staff ss ON ss.store_id = s.id AND ss.user_id = $2
        WHERE s.id = $1 AND s.deleted_at IS NULL`,
      [storeId, userId],
    );
  }
}
