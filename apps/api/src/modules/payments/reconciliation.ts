import type { PaymentStatus } from '@etarkari/shared/enums';
import type { Row, TxClient } from '../../db/db.service.js';

/**
 * Money reconciliation checks (T5.09), shared by the nightly
 * `money-reconciliation` job and the admin payments report so
 * the two surfaces can never disagree about what a finding is.
 *
 * Three checks, all read-only:
 *
 *   1. **Order payment status.** The expected status is derived
 *      with exactly the arithmetic of the DB's
 *      `recompute_payment_status()` (0001): paid is the sum of
 *      payments in `paid`/`partially_refunded`/`refunded`,
 *      refunded is the sum of `processed` refunds, and the
 *      status ladder is failed/pending when nothing was paid,
 *      refunded/partially_refunded once refunds land, paid once
 *      the total is covered, pending otherwise. A row whose
 *      stored `orders.payment_status` differs means the trigger
 *      chain was bypassed (manual edit, a bug) — the money rows
 *      are the truth, the cached status is not.
 *   2. **Wallet balances.** `wallets.balance` against the sum of
 *      the append-only `wallet_transactions` ledger, full-joined
 *      so a ledger with no wallet row (the trigger creates it
 *      lazily, so this should be impossible) is also a finding.
 *   3. **Stale pending refunds.** `pending` for strictly more
 *      than {@link STALE_PENDING_REFUND_HOURS} hours: money a
 *      customer is owed that nobody has decided on.
 *
 * **Report-only, never auto-fix.** Nothing here writes. The job
 * does not call `recompute_payment_status` to heal a status and
 * never touches a balance: a discrepancy means some other path
 * is broken, and silently rewriting the cached value would
 * destroy the evidence and could paper over money that really
 * is missing. A human investigates, fixes the cause, and only
 * then corrects the row. The checks run inside the caller's
 * transaction, which both callers open read-only, so a finding
 * list is one consistent snapshot and the read-only promise is
 * enforced by PostgreSQL, not by convention.
 *
 * Findings are computed live and never persisted: they are a
 * pure function of rows that already exist, so a findings table
 * would only add a second copy to keep honest. The job alerts
 * through its log hook; the report endpoint surfaces the same
 * findings on demand. Lists are capped at
 * {@link RECONCILIATION_FINDINGS_LIMIT} entries per check with
 * the true count alongside, so a catastrophic drift cannot turn
 * the report (or a log line) into an unbounded dump.
 */

/** A pending refund older than this is stale and alerted (T5.09). */
export const STALE_PENDING_REFUND_HOURS = 48;

/** Findings returned per check; the true count rides alongside. */
export const RECONCILIATION_FINDINGS_LIMIT = 100;

/** One order whose stored payment status disagrees with its money rows. */
export interface OrderPaymentStatusMismatch {
  orderId: string;
  orderNumber: string;
  /** The status `recompute_payment_status()` would derive. */
  expectedStatus: PaymentStatus;
  /** The status actually stored on the order. */
  actualStatus: PaymentStatus;
  orderTotal: string;
  /** Sum of paid/partially_refunded/refunded payments, decimal string. */
  paidTotal: string;
  /** Sum of processed refunds, decimal string. */
  refundedTotal: string;
}

/** One wallet whose balance disagrees with its ledger sum. */
export interface WalletBalanceMismatch {
  userId: string;
  /** `wallets.balance`, or null when ledger rows exist with no wallet row. */
  balance: string | null;
  /** Sum of `wallet_transactions.amount`, decimal string. */
  ledgerSum: string;
  /** `balance - ledgerSum` (missing wallet counts as 0), signed decimal string. */
  difference: string;
}

/** One refund pending past the stale threshold. */
export interface StalePendingRefund {
  refundId: string;
  orderId: string;
  orderNumber: string;
  amount: string;
  createdAt: string;
  ageSeconds: number;
}

/** One check's findings: the true count, a capped list, and whether it was capped. */
export interface FindingList<T> {
  count: number;
  truncated: boolean;
  items: T[];
}

/** The full reconciliation result at one instant. */
export interface MoneyReconciliation {
  checkedAt: string;
  totalFindings: number;
  orderPaymentStatusMismatches: FindingList<OrderPaymentStatusMismatch>;
  walletBalanceMismatches: FindingList<WalletBalanceMismatch>;
  stalePendingRefunds: FindingList<StalePendingRefund>;
}

interface OrderMismatchRow extends Row {
  order_id: string;
  order_number: string;
  expected_status: PaymentStatus;
  actual_status: PaymentStatus;
  order_total: string;
  paid_total: string;
  refunded_total: string;
  total_count: number;
}

interface WalletMismatchRow extends Row {
  user_id: string;
  balance: string | null;
  ledger_sum: string;
  difference: string;
  total_count: number;
}

interface StaleRefundRow extends Row {
  refund_id: string;
  order_id: string;
  order_number: string;
  amount: string;
  created_at: string;
  age_seconds: number;
  total_count: number;
}

const ISO_UTC = `'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'`;

function findingList<T>(rows: Array<{ total_count: number }>, items: T[]): FindingList<T> {
  const count = rows[0]?.total_count ?? 0;
  return { count, truncated: count > items.length, items };
}

/**
 * Runs the three checks on `client` (inside the caller's
 * read-only transaction) as of `now`. The stale-refund boundary
 * is computed from the injected clock and bound as parameters —
 * the maintenance-job pattern — so the 48-hour edge is
 * unit-testable without backdating fixtures.
 */
export async function runMoneyReconciliation(
  client: TxClient,
  now: Date,
  limit: number = RECONCILIATION_FINDINGS_LIMIT,
): Promise<MoneyReconciliation> {
  // The expected-status ladder mirrors recompute_payment_status()
  // (0001) branch for branch; if that function ever changes, this
  // CASE must change with it or every order becomes a finding.
  const orders = await client.query<OrderMismatchRow>(
    `WITH per_order AS (
       SELECT o.id, o.order_number, o.total, o.payment_status AS actual_status,
              COALESCE(SUM(p.amount) FILTER (
                WHERE p.status IN ('paid', 'partially_refunded', 'refunded')), 0)
                AS paid_total,
              COALESCE(BOOL_OR(p.status = 'failed'), false) AS has_failed,
              COALESCE(BOOL_OR(p.status = 'pending'), false) AS has_pending
         FROM orders o
         LEFT JOIN payments p ON p.order_id = o.id
        GROUP BY o.id, o.order_number, o.total, o.payment_status
     ), refunded AS (
       SELECT order_id, SUM(amount) AS refunded_total
         FROM refunds WHERE status = 'processed' GROUP BY order_id
     ), judged AS (
       SELECT po.id, po.order_number, po.total, po.actual_status,
              po.paid_total, COALESCE(r.refunded_total, 0) AS refunded_total,
              CASE
                WHEN po.paid_total = 0 THEN
                  CASE WHEN po.has_failed AND NOT po.has_pending
                       THEN 'failed' ELSE 'pending' END
                WHEN COALESCE(r.refunded_total, 0) >= po.paid_total THEN 'refunded'
                WHEN COALESCE(r.refunded_total, 0) > 0 THEN 'partially_refunded'
                WHEN po.paid_total >= po.total THEN 'paid'
                ELSE 'pending'
              END AS expected_status
         FROM per_order po
         LEFT JOIN refunded r ON r.order_id = po.id
     )
     SELECT id AS order_id, order_number::text AS order_number,
            expected_status, actual_status::text AS actual_status,
            total::text AS order_total, paid_total::text AS paid_total,
            refunded_total::text AS refunded_total,
            count(*) OVER ()::int AS total_count
       FROM judged
      WHERE expected_status <> actual_status::text
      ORDER BY order_number ASC
      LIMIT $1`,
    [limit],
  );

  const wallets = await client.query<WalletMismatchRow>(
    `WITH ledger AS (
       SELECT user_id, SUM(amount) AS ledger_sum
         FROM wallet_transactions GROUP BY user_id
     )
     SELECT COALESCE(w.user_id, l.user_id) AS user_id,
            w.balance::text AS balance,
            COALESCE(l.ledger_sum, 0.00)::text AS ledger_sum,
            (COALESCE(w.balance, 0) - COALESCE(l.ledger_sum, 0))::text AS difference,
            count(*) OVER ()::int AS total_count
       FROM wallets w
       FULL JOIN ledger l ON l.user_id = w.user_id
      WHERE w.balance IS NULL OR w.balance <> COALESCE(l.ledger_sum, 0)
      ORDER BY COALESCE(w.user_id, l.user_id) ASC
      LIMIT $1`,
    [limit],
  );

  const staleRefunds = await client.query<StaleRefundRow>(
    `SELECT r.id AS refund_id, r.order_id,
            o.order_number::text AS order_number,
            r.amount::text AS amount,
            to_char(r.created_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS created_at,
            -- Capped like the refund queue's age_seconds: the
            -- uncapped int4 cast overflows on historical rows.
            LEAST(2147483647,
              FLOOR(EXTRACT(EPOCH FROM ($1::timestamptz - r.created_at))))::int
              AS age_seconds,
            count(*) OVER ()::int AS total_count
       FROM refunds r
       JOIN orders o ON o.id = r.order_id
      WHERE r.status = 'pending'
        AND r.created_at < $1::timestamptz - make_interval(hours => $2)
      ORDER BY r.created_at ASC, r.id ASC
      LIMIT $3`,
    [now, STALE_PENDING_REFUND_HOURS, limit],
  );

  const orderMismatches = findingList(
    orders.rows,
    orders.rows.map((row) => ({
      orderId: row.order_id,
      orderNumber: row.order_number,
      expectedStatus: row.expected_status,
      actualStatus: row.actual_status,
      orderTotal: row.order_total,
      paidTotal: row.paid_total,
      refundedTotal: row.refunded_total,
    })),
  );
  const walletMismatches = findingList(
    wallets.rows,
    wallets.rows.map((row) => ({
      userId: row.user_id,
      balance: row.balance,
      ledgerSum: row.ledger_sum,
      difference: row.difference,
    })),
  );
  const stale = findingList(
    staleRefunds.rows,
    staleRefunds.rows.map((row) => ({
      refundId: row.refund_id,
      orderId: row.order_id,
      orderNumber: row.order_number,
      amount: row.amount,
      createdAt: row.created_at,
      ageSeconds: row.age_seconds,
    })),
  );

  return {
    checkedAt: now.toISOString(),
    totalFindings: orderMismatches.count + walletMismatches.count + stale.count,
    orderPaymentStatusMismatches: orderMismatches,
    walletBalanceMismatches: walletMismatches,
    stalePendingRefunds: stale,
  };
}
