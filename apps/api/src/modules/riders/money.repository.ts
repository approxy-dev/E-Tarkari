import { Injectable } from '@nestjs/common';
import type { EarningStatus, PayoutStatus, RiderPayoutMethod } from '@etarkari/shared/enums';
import { DbService, type Row, type TxClient } from '../../db/db.service.js';

/**
 * The rider-money statements (T6.08): balance reads over
 * `v_rider_balance` / `v_rider_cod_daily`, the earnings and
 * payout keyset lists, payout creation through
 * `create_rider_payout`, and the admin decision/remittance
 * writes. Shared by the rider service and the admin payout
 * service (stateless, provided in both modules — the dispatch
 * pattern).
 *
 * Lock ordering, everywhere: rider row first, then the payout
 * row, then earnings (the guard and `create_rider_payout` take
 * the rider lock themselves; taking it first here is what makes
 * the idempotency check and the balance judgement atomic with
 * the bundle). A concurrent payout request, remittance, process
 * or reject for the same rider serialises on that one row.
 *
 * `account_ref` is selected only so the service can decrypt for
 * the masked last-4 (or compare an idempotent replay); the
 * ciphertext never crosses the wire, and the plaintext exists
 * only inside the service for the length of a mask/compare.
 * Money columns are cast to two-decimal text in SQL — `pg`
 * returns NUMERIC as string, and a bare `COALESCE(SUM(...),0)`
 * would render `0` instead of `0.00` (the T6.06 trap).
 */

/** The balance facts, all two-decimal money strings. */
export interface RiderBalanceRow extends Row {
  rider_id: string;
  earnings_unpaid: string;
  cod_collected: string;
  cod_remitted: string;
  cod_outstanding: string;
  net_payable: string;
  open_payout_amount: string;
  paid_out_total: string;
  /** Unpaid earnings not yet bundled into a payout — the next bundle. */
  bundle_amount: string;
}

/** One `v_rider_cod_daily` row. */
export interface RiderCodDayRow extends Row {
  /** `YYYY-MM-DD` (Asia/Kathmandu). */
  day: string;
  orders: number;
  cod_collected: string;
}

/** One earning with its order facts. */
export interface RiderEarningRow extends Row {
  id: string;
  order_id: string;
  order_number: string;
  base_fee: string;
  distance_bonus: string;
  tip_amount: string;
  adjustment: string;
  total_amount: string;
  status: EarningStatus;
  payout_id: string | null;
  delivery_fee_snapshot: string | null;
  commission_pct_snapshot: string | null;
  commission_amount: string | null;
  bonus_amount: string | null;
  commission_rule_id: string | null;
  delivered_at: Date | null;
  created_at: Date;
  /** `created_at` at microsecond precision, for the keyset cursor. */
  created_at_cursor: string;
}

/** One payout (or remittance) row; admin reads add the rider facts. */
export interface RiderPayoutRow extends Row {
  id: string;
  rider_id: string;
  amount: string;
  method: RiderPayoutMethod | null;
  /** AES-GCM ciphertext (base64); decrypt-to-mask only, never returned. */
  account_ref: string | null;
  status: PayoutStatus;
  note: string | null;
  reference: string | null;
  earnings_count: number;
  requested_at: Date;
  processed_at: Date | null;
  /** `requested_at` at microsecond precision, for the keyset cursor. */
  requested_at_cursor: string;
  rider_user_id: string | null;
  rider_full_name: string | null;
  rider_phone: string | null;
}

/** One earning bundled into a payout (the detail read). */
export interface RiderPayoutEarningRow extends Row {
  id: string;
  order_id: string;
  order_number: string;
  total_amount: string;
  status: EarningStatus;
}

const BALANCE_SELECT = `SELECT b.rider_id,
  b.earnings_unpaid::numeric(14,2)::text AS earnings_unpaid,
  b.cod_collected::numeric(14,2)::text AS cod_collected,
  b.cod_remitted::numeric(14,2)::text AS cod_remitted,
  b.cod_outstanding::numeric(14,2)::text AS cod_outstanding,
  b.net_payable::numeric(14,2)::text AS net_payable,
  COALESCE((SELECT SUM(p.amount) FROM rider_payouts p
             WHERE p.rider_id = b.rider_id AND p.amount > 0
               AND p.status IN ('requested','processing')), 0)
    ::numeric(14,2)::text AS open_payout_amount,
  COALESCE((SELECT SUM(p.amount) FROM rider_payouts p
             WHERE p.rider_id = b.rider_id AND p.amount > 0
               AND p.status = 'paid'), 0)
    ::numeric(14,2)::text AS paid_out_total,
  COALESCE((SELECT SUM(e.total_amount) FROM rider_earnings e
             WHERE e.rider_id = b.rider_id AND e.payout_id IS NULL
               AND e.status IN ('pending','approved')), 0)
    ::numeric(14,2)::text AS bundle_amount
  FROM v_rider_balance b`;

const EARNING_COLUMNS = `e.id, e.order_id, o.order_number,
  e.base_fee::text AS base_fee,
  e.distance_bonus::text AS distance_bonus,
  e.tip_amount::text AS tip_amount,
  e.adjustment::text AS adjustment,
  e.total_amount::text AS total_amount,
  e.status, e.payout_id,
  e.delivery_fee_snapshot::numeric(12,2)::text AS delivery_fee_snapshot,
  e.commission_pct_snapshot::text AS commission_pct_snapshot,
  e.commission_amount::numeric(12,2)::text AS commission_amount,
  e.bonus_amount::numeric(12,2)::text AS bonus_amount,
  e.commission_rule_id,
  o.delivered_at, e.created_at,
  to_char(e.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
    AS created_at_cursor`;

const PAYOUT_COLUMNS = `p.id, p.rider_id,
  p.amount::text AS amount, p.method, p.account_ref, p.status,
  p.note, p.reference,
  (SELECT count(*)::int FROM rider_earnings e WHERE e.payout_id = p.id)
    AS earnings_count,
  p.requested_at, p.processed_at,
  to_char(p.requested_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
    AS requested_at_cursor`;

const ADMIN_RIDER_COLUMNS = `r.user_id AS rider_user_id,
  u.full_name AS rider_full_name, u.phone AS rider_phone`;

const NO_RIDER_COLUMNS = `NULL::uuid AS rider_user_id,
  NULL::text AS rider_full_name, NULL::text AS rider_phone`;

@Injectable()
export class MoneyRepository {
  constructor(private readonly db: DbService) {}

  /** The caller's rider id, or null before onboarding. */
  async riderIdByUserId(userId: string): Promise<string | null> {
    const row = await this.db.queryOne<{ id: string }>('SELECT id FROM riders WHERE user_id = $1', [
      userId,
    ]);
    return row?.id ?? null;
  }

  /** The caller's rider id inside a transaction (no lock: snapshot reads). */
  async riderIdByUserIdInTx(client: TxClient, userId: string): Promise<string | null> {
    const { rows } = await client.query<{ id: string }>(
      'SELECT id FROM riders WHERE user_id = $1',
      [userId],
    );
    return rows[0]?.id ?? null;
  }

  /** Locks the caller's rider row (the money serialisation point). */
  async lockRiderByUserId(client: TxClient, userId: string): Promise<string | null> {
    const { rows } = await client.query<{ id: string }>(
      'SELECT id FROM riders WHERE user_id = $1 FOR UPDATE',
      [userId],
    );
    return rows[0]?.id ?? null;
  }

  /** Locks one rider row by profile id; false when there is no such rider. */
  async lockRiderById(client: TxClient, riderId: string): Promise<boolean> {
    const { rows } = await client.query<{ id: string }>(
      'SELECT id FROM riders WHERE id = $1 FOR UPDATE',
      [riderId],
    );
    return rows.length > 0;
  }

  /** The balance facts inside the caller's transaction (judged under the rider lock). */
  async balance(client: TxClient, riderId: string): Promise<RiderBalanceRow | null> {
    const { rows } = await client.query<RiderBalanceRow>(
      `${BALANCE_SELECT} WHERE b.rider_id = $1`,
      [riderId],
    );
    return rows[0] ?? null;
  }

  /**
   * COD collection for the last seven Kathmandu days that have
   * any, newest first, plus today's row judged in the same
   * statement so the two cannot disagree about which day today is.
   */
  async codDaily(
    client: TxClient,
    riderId: string,
  ): Promise<{ today: RiderCodDayRow; recent: RiderCodDayRow[] }> {
    const { rows } = await client.query<RiderCodDayRow & { is_today: boolean }>(
      `WITH ktm AS (
         SELECT (now() AT TIME ZONE 'Asia/Kathmandu')::date AS today
       )
       SELECT d.day::text AS day, d.orders::int AS orders,
              d.cod_collected::numeric(14,2)::text AS cod_collected,
              (d.day = (SELECT today FROM ktm)) AS is_today
         FROM v_rider_cod_daily d
        WHERE d.rider_id = $1
          AND d.day > (SELECT today FROM ktm) - 7
        ORDER BY d.day DESC`,
      [riderId],
    );
    const { rows: todayRows } = await client.query<{ today: string }>(
      `SELECT (now() AT TIME ZONE 'Asia/Kathmandu')::date::text AS today`,
    );
    const todayDate = todayRows[0]?.today as string;
    const todayRow = rows.find((row) => row.is_today);
    return {
      today: todayRow ?? { day: todayDate, orders: 0, cod_collected: '0.00' },
      recent: rows.map(({ day, orders, cod_collected }) => ({ day, orders, cod_collected })),
    };
  }

  /** One keyset page of the rider's earnings, newest first. */
  async listEarnings(
    riderId: string,
    status: EarningStatus | undefined,
    cursor: { c: string; id: string } | null,
    fetchLimit: number,
  ): Promise<RiderEarningRow[]> {
    return this.db.query<RiderEarningRow>(
      `SELECT ${EARNING_COLUMNS}
         FROM rider_earnings e
         JOIN orders o ON o.id = e.order_id
        WHERE e.rider_id = $1
          AND ($2::earning_status IS NULL OR e.status = $2)
          AND ($3::timestamptz IS NULL OR (e.created_at, e.id) < ($3::timestamptz, $4::uuid))
        ORDER BY e.created_at DESC, e.id DESC
        LIMIT $5`,
      [riderId, status ?? null, cursor?.c ?? null, cursor?.id ?? null, fetchLimit],
    );
  }

  /** The payout a rider's idempotency key already created, if any. */
  async payoutByIdempotencyKey(
    client: TxClient,
    riderId: string,
    idempotencyKey: string,
  ): Promise<RiderPayoutRow | null> {
    const { rows } = await client.query<RiderPayoutRow>(
      `SELECT ${PAYOUT_COLUMNS}, ${NO_RIDER_COLUMNS}
         FROM rider_payouts p
        WHERE p.rider_id = $1 AND p.idempotency_key = $2`,
      [riderId, idempotencyKey],
    );
    return rows[0] ?? null;
  }

  /**
   * Bundles every unpaid earning into a payout request through
   * `create_rider_payout` (which re-locks the rider row and
   * links the earnings atomically), then stamps the idempotency
   * key on the row it made — same transaction, so the key and
   * the bundle commit or roll back together. The account
   * reference arrives already encrypted.
   */
  async createPayout(
    client: TxClient,
    payout: {
      riderId: string;
      method: RiderPayoutMethod;
      accountRefCipher: string | null;
      idempotencyKey: string;
      requestedBy: string;
    },
  ): Promise<string> {
    const { rows } = await client.query<{ id: string }>(
      'SELECT create_rider_payout($1, $2, $3, $4) AS id',
      [payout.riderId, payout.method, payout.accountRefCipher, payout.requestedBy],
    );
    const id = rows[0]?.id as string;
    await client.query('UPDATE rider_payouts SET idempotency_key = $2 WHERE id = $1', [
      id,
      payout.idempotencyKey,
    ]);
    return id;
  }

  /** One of the rider's own payouts (another rider's is absent: the 404 rule). */
  async ownPayout(riderId: string, payoutId: string): Promise<RiderPayoutRow | null> {
    return this.db.queryOne<RiderPayoutRow>(
      `SELECT ${PAYOUT_COLUMNS}, ${NO_RIDER_COLUMNS}
         FROM rider_payouts p
        WHERE p.id = $1 AND p.rider_id = $2`,
      [payoutId, riderId],
    );
  }

  /** One payout with rider facts, for admins. */
  async adminPayout(payoutId: string): Promise<RiderPayoutRow | null> {
    return this.db.queryOne<RiderPayoutRow>(
      `SELECT ${PAYOUT_COLUMNS}, ${ADMIN_RIDER_COLUMNS}
         FROM rider_payouts p
         JOIN riders r ON r.id = p.rider_id
         JOIN users u ON u.id = r.user_id
        WHERE p.id = $1`,
      [payoutId],
    );
  }

  /** Re-reads a payout inside a transaction (after a write). */
  async payoutInTx(
    client: TxClient,
    payoutId: string,
    withRider: boolean,
  ): Promise<RiderPayoutRow | null> {
    const { rows } = await client.query<RiderPayoutRow>(
      withRider
        ? `SELECT ${PAYOUT_COLUMNS}, ${ADMIN_RIDER_COLUMNS}
             FROM rider_payouts p
             JOIN riders r ON r.id = p.rider_id
             JOIN users u ON u.id = r.user_id
            WHERE p.id = $1`
        : `SELECT ${PAYOUT_COLUMNS}, ${NO_RIDER_COLUMNS}
             FROM rider_payouts p WHERE p.id = $1`,
      [payoutId],
    );
    return rows[0] ?? null;
  }

  /** One keyset page of the rider's payouts/remittances, newest first. */
  async listOwnPayouts(
    riderId: string,
    status: PayoutStatus | undefined,
    cursor: { c: string; id: string } | null,
    fetchLimit: number,
  ): Promise<RiderPayoutRow[]> {
    return this.db.query<RiderPayoutRow>(
      `SELECT ${PAYOUT_COLUMNS}, ${NO_RIDER_COLUMNS}
         FROM rider_payouts p
        WHERE p.rider_id = $1
          AND ($2::payout_status IS NULL OR p.status = $2)
          AND ($3::timestamptz IS NULL OR (p.requested_at, p.id) < ($3::timestamptz, $4::uuid))
        ORDER BY p.requested_at DESC, p.id DESC
        LIMIT $5`,
      [riderId, status ?? null, cursor?.c ?? null, cursor?.id ?? null, fetchLimit],
    );
  }

  /** One keyset page of the admin payout queue, oldest first. */
  async listAdminPayouts(
    filters: { status?: PayoutStatus; riderId?: string },
    cursor: { c: string; id: string } | null,
    fetchLimit: number,
  ): Promise<RiderPayoutRow[]> {
    return this.db.query<RiderPayoutRow>(
      `SELECT ${PAYOUT_COLUMNS}, ${ADMIN_RIDER_COLUMNS}
         FROM rider_payouts p
         JOIN riders r ON r.id = p.rider_id
         JOIN users u ON u.id = r.user_id
        WHERE ($1::payout_status IS NULL OR p.status = $1)
          AND ($2::uuid IS NULL OR p.rider_id = $2)
          AND ($3::timestamptz IS NULL OR (p.requested_at, p.id) > ($3::timestamptz, $4::uuid))
        ORDER BY p.requested_at ASC, p.id ASC
        LIMIT $5`,
      [
        filters.status ?? null,
        filters.riderId ?? null,
        cursor?.c ?? null,
        cursor?.id ?? null,
        fetchLimit,
      ],
    );
  }

  /** The earnings bundled into a payout, oldest first. */
  async payoutEarnings(payoutId: string): Promise<RiderPayoutEarningRow[]> {
    return this.db.query<RiderPayoutEarningRow>(
      `SELECT e.id, e.order_id, o.order_number,
              e.total_amount::text AS total_amount, e.status
         FROM rider_earnings e
         JOIN orders o ON o.id = e.order_id
        WHERE e.payout_id = $1
        ORDER BY e.created_at ASC, e.id ASC`,
      [payoutId],
    );
  }

  /** Which rider a payout belongs to (read before the rider lock is taken). */
  async payoutRiderId(client: TxClient, payoutId: string): Promise<string | null> {
    const { rows } = await client.query<{ rider_id: string }>(
      'SELECT rider_id FROM rider_payouts WHERE id = $1',
      [payoutId],
    );
    return rows[0]?.rider_id ?? null;
  }

  /** Locks one payout row (after its rider row) and returns it. */
  async lockPayout(client: TxClient, payoutId: string): Promise<RiderPayoutRow | null> {
    const { rows } = await client.query<RiderPayoutRow>(
      `SELECT ${PAYOUT_COLUMNS}, ${NO_RIDER_COLUMNS}
         FROM rider_payouts p
        WHERE p.id = $1
        FOR UPDATE OF p`,
      [payoutId],
    );
    return rows[0] ?? null;
  }

  /**
   * Marks a payout paid. The guard judges the linked-earnings
   * match and stamps `processed_at`; the earnings flip to paid
   * through `sync_payout_earnings`.
   */
  async processPayout(
    client: TxClient,
    payoutId: string,
    adminId: string,
    reference: string | null,
  ): Promise<void> {
    await client.query(
      `UPDATE rider_payouts
          SET status = 'paid', processed_by = $2,
              reference = COALESCE($3, reference)
        WHERE id = $1`,
      [payoutId, adminId, reference],
    );
  }

  /**
   * Rejects a payout with the rider-visible reason in `note`.
   * `sync_payout_earnings` releases the bundled earnings back
   * to unpaid in the same statement's trigger.
   */
  async rejectPayout(
    client: TxClient,
    payoutId: string,
    adminId: string,
    reason: string,
  ): Promise<void> {
    await client.query(
      `UPDATE rider_payouts
          SET status = 'rejected', processed_by = $2,
              processed_at = now(), note = $3
        WHERE id = $1`,
      [payoutId, adminId, reason],
    );
  }

  /**
   * Records a COD remittance: a negative row, born `paid`,
   * method `cash`. The 0014 guard bounds it at the COD cash
   * outstanding under the rider lock.
   */
  async insertRemittance(
    client: TxClient,
    remittance: {
      riderId: string;
      /** Negative two-decimal string, e.g. `'-150.00'`. */
      amount: string;
      reference: string;
      note: string | null;
      adminId: string;
    },
  ): Promise<string> {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO rider_payouts
         (rider_id, amount, method, status, note, requested_by,
          processed_by, reference, processed_at)
       VALUES ($1, $2::numeric, 'cash', 'paid', $3, $4, $4, $5, now())
       RETURNING id`,
      [
        remittance.riderId,
        remittance.amount,
        remittance.note,
        remittance.adminId,
        remittance.reference,
      ],
    );
    return rows[0]?.id as string;
  }
}
