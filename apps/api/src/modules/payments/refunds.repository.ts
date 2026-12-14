import { Injectable } from '@nestjs/common';
import { DbService, type Row, type TxClient } from '../../db/db.service.js';

/**
 * The admin refund statements (T5.05): the oldest-first queue,
 * the detail read, and the two terminal transitions.
 *
 * Every read joins the order, customer, linked payment and
 * return in one statement — a queue page must not fan out into
 * per-refund queries. `method` is derived here exactly as
 * processing routes it: the linked payment's method (where the
 * money came from), falling back to the order's current method
 * for an unlinked refund. There is no method/destination column
 * on `refunds`; the derivation is the contract, and
 * `refund_effects` (0009) applies the same one in the DB.
 *
 * The transitions are `status = 'pending'`-predicated updates
 * stamping `processed_by`/`processed_at`: the DB guard makes
 * processed/failed terminal with every field frozen (T5.01), so
 * the predicate plus the service's row lock is what makes a
 * repeat process a 409 instead of a second wallet credit. The
 * wallet credit itself is never written here — `refund_effects`
 * writes it on the processed transition, in this transaction.
 */

/** One refund with everything the queue/detail renders and routing needs. */
export interface AdminRefundRow extends Row {
  id: string;
  order_id: string;
  order_number: string;
  store_id: string;
  customer_id: string;
  customer_full_name: string;
  customer_phone: string;
  payment_id: string | null;
  return_request_id: string | null;
  /** Linked payment's method, else the order's — the routing input. */
  method: string;
  /** The linked payment's provider transaction, for the adapter refund. */
  provider_txn_id: string | null;
  /** The return resolution, when the refund settles a return. */
  resolution: string | null;
  amount: string;
  status: string;
  reason: string | null;
  provider_ref: string | null;
  processed_by: string | null;
  created_at: string;
  processed_at: string | null;
  /** Queue age in seconds, frozen at processed_at once decided. */
  age_seconds: number;
  /** `created_at` at microsecond precision, for the keyset cursor. */
  created_at_cursor: string;
}

const ISO_UTC = `'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'`;

const REFUND_COLUMNS = `r.id, r.order_id, o.order_number::text AS order_number,
  o.store_id, o.customer_id, u.full_name AS customer_full_name,
  u.phone AS customer_phone, r.payment_id, r.return_request_id,
  COALESCE(p.method, o.payment_method)::text AS method,
  p.provider_txn_id, rr.resolution::text AS resolution,
  r.amount::text AS amount, r.status::text AS status, r.reason,
  r.provider_ref, r.processed_by,
  to_char(r.created_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS created_at,
  to_char(r.processed_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS processed_at,
  -- Capped at int4 max: an uncapped cast overflows (422) on a
  -- created_at more than ~68 years out, which seeded historical
  -- rows reach even though a real queue never does.
  LEAST(2147483647, GREATEST(0, FLOOR(EXTRACT(EPOCH FROM
    (COALESCE(r.processed_at, now()) - r.created_at)))))::int AS age_seconds,
  to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
    AS created_at_cursor`;

const REFUND_FROM = `FROM refunds r
  JOIN orders o ON o.id = r.order_id
  JOIN users u ON u.id = o.customer_id
  LEFT JOIN payments p ON p.id = r.payment_id
  LEFT JOIN return_requests rr ON rr.id = r.return_request_id`;

@Injectable()
export class RefundsRepository {
  constructor(private readonly db: DbService) {}

  /**
   * One keyset page of refunds, oldest first — the queue is
   * worked front to back, so the refund waiting longest is
   * first. The cursor is the `(created_at, id)` row comparison;
   * `created_at_cursor` round-trips at microsecond precision so
   * same-millisecond refunds cannot skip or repeat.
   */
  async list(
    status: string | undefined,
    cursor: { c: string; id: string } | null,
    fetchLimit: number,
  ): Promise<AdminRefundRow[]> {
    return this.db.query<AdminRefundRow>(
      `SELECT ${REFUND_COLUMNS} ${REFUND_FROM}
        WHERE ($1::refund_status IS NULL OR r.status = $1)
          AND ($2::timestamptz IS NULL OR (r.created_at, r.id) > ($2::timestamptz, $3::uuid))
        ORDER BY r.created_at ASC, r.id ASC
        LIMIT $4`,
      [status ?? null, cursor?.c ?? null, cursor?.id ?? null, fetchLimit],
    );
  }

  /** One refund with its order/customer/payment facts, or null. */
  async findById(refundId: string): Promise<AdminRefundRow | null> {
    return this.db.queryOne<AdminRefundRow>(
      `SELECT ${REFUND_COLUMNS} ${REFUND_FROM} WHERE r.id = $1`,
      [refundId],
    );
  }

  /**
   * One refund, locked for the transaction. Process/fail
   * serialize on this row: a second admin waits, then reads the
   * decided status and answers the conflict — the provider
   * adapter is asked at most once per decision.
   */
  async lockById(client: TxClient, refundId: string): Promise<AdminRefundRow | null> {
    const { rows } = await client.query<AdminRefundRow>(
      `SELECT ${REFUND_COLUMNS} ${REFUND_FROM} WHERE r.id = $1 FOR UPDATE OF r`,
      [refundId],
    );
    return rows[0] ?? null;
  }

  /**
   * `pending -> processed`, stamping who and when (and the
   * provider's refund reference when the adapter issued one).
   * The DB does the rest in this transaction: `refund_effects`
   * credits the wallet for wallet/COD/store-credit routes and
   * the sync moves the payment and order payment status. Null
   * when the pending predicate refused — the race backstop
   * behind the service's locked-row check.
   */
  async markProcessed(
    client: TxClient,
    refundId: string,
    adminId: string,
    providerRef: string | null,
  ): Promise<AdminRefundRow | null> {
    const { rows } = await client.query<{ id: string }>(
      `UPDATE refunds
          SET status = 'processed', processed_by = $2,
              processed_at = now(), provider_ref = $3
        WHERE id = $1 AND status = 'pending'
        RETURNING id`,
      [refundId, adminId, providerRef],
    );
    if (rows.length === 0) return null;
    return this.lockById(client, refundId);
  }

  /**
   * Records a provider-accepted-but-not-yet-processed refund
   * reference while the refund stays `pending` (the adapter
   * answered `pending`): the queue still shows it, a retry
   * re-asks the adapter — which must dedupe on the refund id —
   * and `processed_by`/`processed_at` stay null because nothing
   * has been processed yet.
   */
  async recordProviderRef(
    client: TxClient,
    refundId: string,
    providerRef: string | null,
  ): Promise<AdminRefundRow | null> {
    const { rows } = await client.query<{ id: string }>(
      `UPDATE refunds SET provider_ref = $2
        WHERE id = $1 AND status = 'pending'
        RETURNING id`,
      [refundId, providerRef],
    );
    if (rows.length === 0) return null;
    return this.lockById(client, refundId);
  }

  /**
   * `pending -> failed`, terminal. The failure reason replaces
   * the queued reason on the row (the customer sees why on the
   * order detail); the service preserves the queued reason in
   * the audit row. A failed refund frees its amount under the
   * cap (`guard_refund_amount` sums non-failed), so a corrected
   * refund can be queued after it.
   */
  async markFailed(
    client: TxClient,
    refundId: string,
    adminId: string,
    reason: string,
  ): Promise<AdminRefundRow | null> {
    const { rows } = await client.query<{ id: string }>(
      `UPDATE refunds
          SET status = 'failed', processed_by = $2,
              processed_at = now(), reason = $3
        WHERE id = $1 AND status = 'pending'
        RETURNING id`,
      [refundId, adminId, reason],
    );
    if (rows.length === 0) return null;
    return this.lockById(client, refundId);
  }
}
