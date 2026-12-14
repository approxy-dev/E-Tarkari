import { Injectable } from '@nestjs/common';
import { DEFAULT_TIMEZONE } from '@etarkari/shared/constants';
import type { Row, TxClient } from '../../db/db.service.js';
import type { ReportDateRange } from './payments-report.rules.js';

/**
 * The payments-report aggregates (T5.09): read-only GROUP BYs
 * over payments, refunds and the wallet ledger, run inside the
 * service's read-only repeatable-read transaction so every
 * section — and the reconciliation findings beside them — is
 * one snapshot.
 *
 * Timestamp basis, one per section and documented on the wire:
 *
 *   - **payments** count in the range they were *created*
 *     (initiated), grouped by method/purpose/current status.
 *     A payment initiated in range and paid after it still
 *     appears, as `paid`; the alternative (paid_at for paid,
 *     created_at for the rest) would move rows between periods
 *     as their status changes and no two reports would agree.
 *   - **refunds** group by status on *created_at* (when the
 *     money was queued as owed), while the summary's processed
 *     total is on *processed_at* (when money actually left) —
 *     the queue view and the cash view, labelled as such.
 *   - **wallet movements** are ledger rows in range by reason,
 *     credits and debits split so top-ups, refund credits and
 *     store credit are visible without netting them away.
 *
 * Bounds are Kathmandu days: `[from 00:00, to+1 00:00)` in
 * `Asia/Kathmandu`, computed in SQL from the bound date
 * parameters. Money stays decimal strings end to end; counts
 * are ints. Only combinations that occur are returned — the
 * caller zero-fills nothing, because a missing row *is* zero
 * and forty mostly-impossible method/status/purpose rows would
 * bury the ones that moved.
 */

export interface PaymentAggregateRow extends Row {
  method: string;
  purpose: string;
  status: string;
  count: number;
  amount: string;
}

export interface RefundAggregateRow extends Row {
  status: string;
  count: number;
  amount: string;
}

export interface WalletMovementRow extends Row {
  reason: string;
  count: number;
  credits: string;
  debits: string;
  net: string;
}

export interface PaymentsReportSummaryRow extends Row {
  order_payments_collected: string;
  wallet_topups_collected: string;
  refunds_processed: string;
  net_collected: string;
  pending_refund_count: number;
  pending_refund_amount: string;
  wallet_balance_total: string;
  wallet_count: number;
}

/** The half-open Kathmandu-day bounds every aggregate shares. */
const BOUNDS = `WITH bounds AS (
  SELECT ($1::date::timestamp AT TIME ZONE $3) AS start_at,
         (($2::date + 1)::timestamp AT TIME ZONE $3) AS end_at
)`;

@Injectable()
export class PaymentsReportRepository {
  /** Payments created in range, by method, purpose and current status. */
  async paymentsByMethodStatus(
    client: TxClient,
    range: ReportDateRange,
  ): Promise<PaymentAggregateRow[]> {
    const { rows } = await client.query<PaymentAggregateRow>(
      `${BOUNDS}
       SELECT p.method::text AS method, p.purpose::text AS purpose,
              p.status::text AS status, count(*)::int AS count,
              SUM(p.amount)::text AS amount
         FROM payments p, bounds b
        WHERE p.created_at >= b.start_at AND p.created_at < b.end_at
        GROUP BY p.method, p.purpose, p.status
        ORDER BY p.method::text, p.purpose::text, p.status::text`,
      [range.from, range.to, DEFAULT_TIMEZONE],
    );
    return rows;
  }

  /** Refunds queued in range, by current status. */
  async refundsByStatus(client: TxClient, range: ReportDateRange): Promise<RefundAggregateRow[]> {
    const { rows } = await client.query<RefundAggregateRow>(
      `${BOUNDS}
       SELECT r.status::text AS status, count(*)::int AS count,
              SUM(r.amount)::text AS amount
         FROM refunds r, bounds b
        WHERE r.created_at >= b.start_at AND r.created_at < b.end_at
        GROUP BY r.status
        ORDER BY r.status::text`,
      [range.from, range.to, DEFAULT_TIMEZONE],
    );
    return rows;
  }

  /** Wallet ledger rows in range, by reason, credits/debits split. */
  async walletMovements(client: TxClient, range: ReportDateRange): Promise<WalletMovementRow[]> {
    const { rows } = await client.query<WalletMovementRow>(
      `${BOUNDS}
       SELECT w.reason::text AS reason, count(*)::int AS count,
              COALESCE(SUM(w.amount) FILTER (WHERE w.amount > 0), 0.00)::text AS credits,
              COALESCE(-SUM(w.amount) FILTER (WHERE w.amount < 0), 0.00)::text AS debits,
              SUM(w.amount)::text AS net
         FROM wallet_transactions w, bounds b
        WHERE w.created_at >= b.start_at AND w.created_at < b.end_at
        GROUP BY w.reason
        ORDER BY w.reason::text`,
      [range.from, range.to, DEFAULT_TIMEZONE],
    );
    return rows;
  }

  /**
   * The summary scalars. Collected is payments created in range
   * whose money was actually taken (`paid`, `partially_refunded`,
   * `refunded`), split order vs wallet top-up; refunds processed
   * is on `processed_at`; net is collected minus processed and
   * may be negative when a refund settles in range for a payment
   * created before it. The pending-refund queue and wallet
   * liability are *current* values, not range values — they are
   * the reconciliation context an admin reads beside the range.
   */
  async summary(client: TxClient, range: ReportDateRange): Promise<PaymentsReportSummaryRow> {
    const { rows } = await client.query<PaymentsReportSummaryRow>(
      `${BOUNDS},
       collected AS (
         SELECT
           COALESCE(SUM(p.amount) FILTER (WHERE p.purpose = 'order'), 0.00)
             AS order_collected,
           COALESCE(SUM(p.amount) FILTER (WHERE p.purpose = 'wallet_topup'), 0.00)
             AS topup_collected
           FROM payments p, bounds b
          WHERE p.created_at >= b.start_at AND p.created_at < b.end_at
            AND p.status IN ('paid', 'partially_refunded', 'refunded')
       ), processed AS (
         SELECT COALESCE(SUM(r.amount), 0.00) AS refunded
           FROM refunds r, bounds b
          WHERE r.status = 'processed'
            AND r.processed_at >= b.start_at AND r.processed_at < b.end_at
       )
       SELECT c.order_collected::text AS order_payments_collected,
              c.topup_collected::text AS wallet_topups_collected,
              pr.refunded::text AS refunds_processed,
              (c.order_collected + c.topup_collected - pr.refunded)::text
                AS net_collected,
              (SELECT count(*)::int FROM refunds WHERE status = 'pending')
                AS pending_refund_count,
              (SELECT COALESCE(SUM(amount), 0.00)::text FROM refunds
                WHERE status = 'pending') AS pending_refund_amount,
              (SELECT COALESCE(SUM(balance), 0.00)::text FROM wallets)
                AS wallet_balance_total,
              (SELECT count(*)::int FROM wallets) AS wallet_count
         FROM collected c, processed pr`,
      [range.from, range.to, DEFAULT_TIMEZONE],
    );
    const row = rows[0];
    if (row === undefined) throw new Error('payments report summary returned no row');
    return row;
  }
}
