import { Injectable } from '@nestjs/common';
import type {
  AssignmentStatus,
  KycStatus,
  OrderStatus,
  PaymentMethod,
  RiderStatus,
} from '@etarkari/shared/enums';
import type { Row, TxClient } from '../../db/db.service.js';

/**
 * The dispatch statements (T6.04), recorded in
 * `docs/phase6-notes.md` §4.
 *
 * Lock order is the design: **order row first**, then the
 * assignment row, then rider rows. Every dispatch writer takes
 * it — the ready transition (order already locked by the store
 * service), accept/reject, admin assign, the expiry job — so
 * the accept race serialises on the order row instead of
 * deadlocking on each other's assignments: the loser blocks on
 * the order lock, then re-reads its offer as `cancelled` (the
 * winner's `apply_assignment_accept` trigger cancelled it) and
 * answers `ASSIGNMENT_NOT_AVAILABLE`. The DB guards remain the
 * backstop for any writer outside this order.
 *
 * No statement here selects a customer name, phone, address or
 * drop location: the offer list is built without them, so they
 * cannot leak through a rendering mistake.
 */

/** The order facts dispatch judges, under the order row lock. */
export interface DispatchOrderRow extends Row {
  id: string;
  order_number: string;
  store_id: string;
  status: OrderStatus;
  rider_id: string | null;
}

/** The rider facts dispatch judges. No identity columns, no pin. */
export interface DispatchRiderRow extends Row {
  id: string;
  user_id: string;
  kyc_status: KycStatus;
  status: RiderStatus;
  /** `YYYY-MM-DD` (the DATE column rendered as text). */
  license_expiry: string;
  /** When the pin was last recorded; the pull listing judges its age. */
  location_updated_at: Date | null;
  /** Whether a pin exists at all (the pin itself never leaves SQL). */
  has_location: boolean;
  /** Stage-1 deletion marker on the account (0035); optional for test fakes. */
  temporary_deleted?: boolean;
}

/** One candidate rider, nearest first; the row is locked. */
export interface DispatchCandidateRow extends Row {
  rider_id: string;
  /** The account to notify about the offer (T7.06). */
  user_id: string;
  distance_m: number;
}

/** An inserted assignment's stamps, as the DB wrote them. */
export interface InsertedAssignmentRow extends Row {
  id: string;
  offered_at: Date;
  expires_at: Date;
  responded_at: Date | null;
}

/** One assignment joined to its order, for judging and rendering. */
export interface AssignmentRow extends Row {
  id: string;
  order_id: string;
  order_number: string;
  store_id: string;
  rider_id: string;
  status: AssignmentStatus;
  offered_at: Date;
  expires_at: Date;
  responded_at: Date | null;
  order_status: OrderStatus;
  order_rider_id: string | null;
  /** Judged by the DB clock, the same clock the guard compares. */
  is_expired: boolean;
}

/** One open offer as the rider list renders it. No customer facts. */
export interface OfferRow extends Row {
  id: string;
  order_id: string;
  order_number: string;
  status: AssignmentStatus;
  offered_at: Date;
  expires_at: Date;
  store_id: string;
  store_name_en: string;
  store_name_ne: string;
  store_address_text: string;
  store_latitude: number;
  store_longitude: number;
  pickup_distance_m: number;
  delivery_distance_m: number | null;
  rider_fee_estimate: string;
  order_total: string;
  payment_method: PaymentMethod;
  item_count: number;
  ready_at: Date | null;
}

/** One ready order as the pull listing renders it. No customer facts. */
export interface AvailableOrderRow extends Row {
  order_id: string;
  order_number: string;
  store_id: string;
  store_name_en: string;
  store_name_ne: string;
  store_address_text: string;
  store_latitude: number;
  store_longitude: number;
  pickup_distance_m: number;
  delivery_distance_m: number | null;
  rider_fee_estimate: string;
  order_total: string;
  payment_method: PaymentMethod;
  item_count: number;
  ready_at: Date | null;
  ready_age_seconds: number | null;
}

/** One offer the expiry job flipped, for its audit row. */
export interface ExpiredOfferRow extends Row {
  id: string;
  rider_id: string;
  order_id: string;
  order_number: string;
  store_id: string;
  expires_at: Date;
}

const ASSIGNMENT_COLUMNS = `a.id, a.order_id, o.order_number::text AS order_number,
  o.store_id, a.rider_id, a.status, a.offered_at, a.expires_at, a.responded_at,
  o.status AS order_status, o.rider_id AS order_rider_id,
  (a.expires_at <= now()) AS is_expired`;

@Injectable()
export class DispatchRepository {
  /** The raw `dispatch_radius_m` JSON value, or null when unseeded. */
  async dispatchRadiusSetting(client: TxClient): Promise<unknown> {
    const { rows } = await client.query<{ value: unknown }>(
      `SELECT value FROM platform_settings WHERE key = 'dispatch_radius_m'`,
    );
    return rows[0]?.value ?? null;
  }

  /** The order, locked `FOR UPDATE` — dispatch's serialisation point. */
  async lockOrder(client: TxClient, orderId: string): Promise<DispatchOrderRow | null> {
    const { rows } = await client.query<DispatchOrderRow>(
      `SELECT id, order_number::text AS order_number, store_id, status, rider_id
         FROM orders WHERE id = $1 FOR UPDATE`,
      [orderId],
    );
    return rows[0] ?? null;
  }

  /** How many offers this order holds open, and has ever made. */
  async offerCounts(
    client: TxClient,
    orderId: string,
  ): Promise<{ openOffers: number; totalOffers: number }> {
    const { rows } = await client.query<{ open_offers: number; total_offers: number }>(
      `SELECT count(*) FILTER (WHERE status = 'offered')::int AS open_offers,
              count(*)::int AS total_offers
         FROM rider_assignments WHERE order_id = $1`,
      [orderId],
    );
    return {
      openOffers: rows[0]?.open_offers ?? 0,
      totalOffers: rows[0]?.total_offers ?? 0,
    };
  }

  /**
   * The nearest riders a dispatch may offer to, locked so the
   * insert guard (`guard_rider_assignment`: KYC-approved and
   * online) cannot be raced by an offline/KYC flip between the
   * judgement and the insert — that flip waits for this
   * transaction, then cancels the offer it finds.
   *
   * A candidate is KYC-approved with an unexpired licence (the
   * T6.03 line: expiry on/before today is already unusable),
   * `online` on an active, non-temporary-deleted account (0035),
   * holding a pin no older than the staleness cutoff,
   * within the radius of the store (`ST_DWithin` on geography,
   * served by `idx_riders_online_location`), carrying no active
   * delivery (the `busy` status is the judge; the order check
   * is the belt for an inconsistent row), and never previously
   * assigned this order in any status — offered, rejected,
   * expired and cancelled riders are not re-asked, which is
   * what bounds the re-dispatch loop.
   */
  async candidates(
    client: TxClient,
    input: {
      orderId: string;
      radiusM: number;
      locationFreshSince: Date;
      todayKathmandu: string;
      limit: number;
    },
  ): Promise<DispatchCandidateRow[]> {
    const { rows } = await client.query<DispatchCandidateRow>(
      `SELECT r.id AS rider_id, r.user_id,
              round(ST_Distance(r.current_location, s.location))::int AS distance_m
         FROM orders o
         JOIN stores s ON s.id = o.store_id
         JOIN riders r
           ON r.kyc_status = 'approved'
          AND r.status = 'online'
         JOIN users u
           ON u.id = r.user_id
          AND u.status = 'active'
          AND u.deleted_at IS NULL
          AND u.temporary_deleted_at IS NULL
          AND r.license_expiry > $4::date
          AND r.current_location IS NOT NULL
          AND r.location_updated_at >= $3
          AND ST_DWithin(r.current_location, s.location, $2)
        WHERE o.id = $1
          AND NOT EXISTS (
            SELECT 1 FROM rider_assignments a
             WHERE a.order_id = o.id AND a.rider_id = r.id
          )
          AND NOT EXISTS (
            SELECT 1 FROM orders active
             WHERE active.rider_id = r.id
               AND active.status IN ('rider_assigned', 'picked_up')
          )
        ORDER BY ST_Distance(r.current_location, s.location), r.id
        LIMIT $5
        FOR UPDATE OF r`,
      [input.orderId, input.radiusM, input.locationFreshSince, input.todayKathmandu, input.limit],
    );
    return rows;
  }

  /**
   * Inserts one `offered` assignment. `expires_at` is computed
   * from the DB clock (`now()`), the same clock the guard
   * compares an accept against — an app-clock skew cannot mint
   * an offer that is born expired or lives too long.
   */
  async insertOffer(
    client: TxClient,
    orderId: string,
    riderId: string,
    ttlSeconds: number,
  ): Promise<InsertedAssignmentRow> {
    const { rows } = await client.query<InsertedAssignmentRow>(
      `INSERT INTO rider_assignments (order_id, rider_id, status, expires_at)
       VALUES ($1, $2, 'offered', now() + make_interval(secs => $3))
       RETURNING id, offered_at, expires_at, responded_at`,
      [orderId, riderId, ttlSeconds],
    );
    const row = rows[0];
    if (!row) throw new Error('INSERT into rider_assignments returned no row');
    return row;
  }

  /**
   * Inserts an already-`accepted` assignment (admin manual
   * assign): the insert guard judges KYC/online and the accept
   * trigger assigns the order, busies the rider and cancels the
   * open offers, all in this statement's transaction.
   */
  async insertAccepted(
    client: TxClient,
    orderId: string,
    riderId: string,
    ttlSeconds: number,
  ): Promise<InsertedAssignmentRow> {
    const { rows } = await client.query<InsertedAssignmentRow>(
      `INSERT INTO rider_assignments
              (order_id, rider_id, status, expires_at, responded_at)
       VALUES ($1, $2, 'accepted', now() + make_interval(secs => $3), now())
       RETURNING id, offered_at, expires_at, responded_at`,
      [orderId, riderId, ttlSeconds],
    );
    const row = rows[0];
    if (!row) throw new Error('INSERT into rider_assignments returned no row');
    return row;
  }

  /** The caller's rider profile facts, or null before onboarding. */
  async riderByUserId(
    client: TxClient,
    userId: string,
    forUpdate = false,
  ): Promise<DispatchRiderRow | null> {
    const { rows } = await client.query<DispatchRiderRow>(
      `SELECT id, user_id, kyc_status, status,
              license_expiry::text AS license_expiry,
              location_updated_at,
              (current_location IS NOT NULL) AS has_location,
              EXISTS (SELECT 1 FROM users u
                       WHERE u.id = riders.user_id
                         AND u.temporary_deleted_at IS NOT NULL)
                AS temporary_deleted
         FROM riders WHERE user_id = $1${forUpdate ? ' FOR UPDATE' : ''}`,
      [userId],
    );
    return rows[0] ?? null;
  }

  /** One rider by profile id (admin assign), optionally locked. */
  async riderById(
    client: TxClient,
    riderId: string,
    forUpdate = false,
  ): Promise<DispatchRiderRow | null> {
    const { rows } = await client.query<DispatchRiderRow>(
      `SELECT id, user_id, kyc_status, status,
              license_expiry::text AS license_expiry,
              location_updated_at,
              (current_location IS NOT NULL) AS has_location,
              EXISTS (SELECT 1 FROM users u
                       WHERE u.id = riders.user_id
                         AND u.temporary_deleted_at IS NOT NULL)
                AS temporary_deleted
         FROM riders WHERE id = $1${forUpdate ? ' FOR UPDATE' : ''}`,
      [riderId],
    );
    return rows[0] ?? null;
  }

  /**
   * The order an assignment belongs to, without locking — the
   * first step of accept/reject, so the order row can be locked
   * before the assignment row (the lock order above). Scoped to
   * the caller's rider: another rider's assignment is the 404.
   */
  async assignmentOrderId(
    client: TxClient,
    assignmentId: string,
    riderId: string,
  ): Promise<string | null> {
    const { rows } = await client.query<{ order_id: string }>(
      `SELECT order_id FROM rider_assignments WHERE id = $1 AND rider_id = $2`,
      [assignmentId, riderId],
    );
    return rows[0]?.order_id ?? null;
  }

  /** The caller's assignment, locked, joined to its order. */
  async lockAssignmentForRider(
    client: TxClient,
    assignmentId: string,
    riderId: string,
  ): Promise<AssignmentRow | null> {
    const { rows } = await client.query<AssignmentRow>(
      `SELECT ${ASSIGNMENT_COLUMNS}
         FROM rider_assignments a
         JOIN orders o ON o.id = a.order_id
        WHERE a.id = $1 AND a.rider_id = $2
        FOR UPDATE OF a`,
      [assignmentId, riderId],
    );
    return rows[0] ?? null;
  }

  /** One assignment joined to its order, for rendering an answer. */
  async assignmentById(client: TxClient, assignmentId: string): Promise<AssignmentRow | null> {
    const { rows } = await client.query<AssignmentRow>(
      `SELECT ${ASSIGNMENT_COLUMNS}
         FROM rider_assignments a
         JOIN orders o ON o.id = a.order_id
        WHERE a.id = $1`,
      [assignmentId],
    );
    return rows[0] ?? null;
  }

  /**
   * The rider's open offers: `offered`, unexpired by the DB
   * clock, on an order still waiting for a rider. The fee
   * estimate is the delivery snapshot's formula verbatim
   * (`round(delivery_fee * rate / 100, 2) + bonus` on the gross
   * fee, the `available_orders_for_rider` expression), so the
   * estimate and the eventual `rider_fee` cannot drift apart
   * unless the rider's rate itself is edited in between.
   */
  async listOffers(client: TxClient, riderId: string, limit: number): Promise<OfferRow[]> {
    const { rows } = await client.query<OfferRow>(
      `SELECT a.id, a.order_id, o.order_number::text AS order_number,
              a.status, a.offered_at, a.expires_at,
              s.id AS store_id, s.name_en AS store_name_en, s.name_ne AS store_name_ne,
              s.address_text AS store_address_text,
              ST_Y(s.location::geometry) AS store_latitude,
              ST_X(s.location::geometry) AS store_longitude,
              round(ST_Distance(r.current_location, s.location))::int
                AS pickup_distance_m,
              o.delivery_distance_m,
              (round(o.delivery_fee * r.rider_commission_rate / 100, 2)
                + r.per_delivery_bonus)::text AS rider_fee_estimate,
              o.total::text AS order_total, o.payment_method,
              (SELECT count(*)::int FROM order_items i WHERE i.order_id = o.id)
                AS item_count,
              o.ready_at
         FROM rider_assignments a
         JOIN orders o ON o.id = a.order_id
         JOIN stores s ON s.id = o.store_id
         JOIN riders r ON r.id = a.rider_id
        WHERE a.rider_id = $1
          AND a.status = 'offered'
          AND a.expires_at > now()
          AND o.status = 'ready_for_pickup'
          AND o.rider_id IS NULL
        ORDER BY a.expires_at, a.id
        LIMIT $2`,
      [riderId, limit],
    );
    return rows;
  }

  /**
   * Flips one `offered` assignment to `accepted`/`rejected`.
   * The status predicate repeats the service's judgement as the
   * backstop; the guard stamps `responded_at` and refuses an
   * accept past expiry. On accept the trigger does the rest.
   */
  async respondToOffer(
    client: TxClient,
    assignmentId: string,
    status: 'accepted' | 'rejected',
  ): Promise<number> {
    const result = await client.query(
      `UPDATE rider_assignments SET status = $2
        WHERE id = $1 AND status = 'offered'`,
      [assignmentId, status],
    );
    return result.rowCount ?? 0;
  }

  /**
   * The pull listing (T6.05): ready, unassigned orders near the
   * rider, nearest first, through `available_orders_for_rider`
   * — the DB function owns the ready/unassigned/online/KYC/
   * radius judgement and the fee-estimate formula, so push and
   * pull cannot drift. The joins add only what the function
   * does not return (store address/pin, item count, ready age);
   * no customer column is selected. Orders already offered to
   * this rider (open and unexpired) are excluded: they are on
   * the assignments list with a countdown, and listing them
   * here too would present one job as two. A prior rejected/
   * expired/cancelled assignment does **not** exclude — pull
   * is rider-initiated, so a change of mind is claimable even
   * though push never re-asks (the loop bound is push's). The
   * one exception is an order this rider **dropped** (T6.06,
   * `cancel_reason = 'rider_drop'`, 0013): they accepted the
   * job and handed it back, and pull must not hand it straight
   * back — the exclusion lasts the order's life, and only an
   * admin assign overrides it.
   */
  async listAvailableOrders(
    client: TxClient,
    riderId: string,
    radiusM: number,
    limit: number,
  ): Promise<AvailableOrderRow[]> {
    const { rows } = await client.query<AvailableOrderRow>(
      `SELECT a.order_id, a.order_number::text AS order_number,
              a.store_id, a.store_name_en, a.store_name_ne,
              s.address_text AS store_address_text,
              ST_Y(s.location::geometry) AS store_latitude,
              ST_X(s.location::geometry) AS store_longitude,
              round(a.pickup_distance_m)::int AS pickup_distance_m,
              a.delivery_distance_m,
              a.rider_fee_estimate::text AS rider_fee_estimate,
              a.order_total::text AS order_total,
              a.pay_method AS payment_method,
              (SELECT count(*)::int FROM order_items i WHERE i.order_id = o.id)
                AS item_count,
              o.ready_at,
              CASE WHEN o.ready_at IS NULL THEN NULL
                   ELSE GREATEST(0, floor(extract(epoch FROM (now() - o.ready_at)))::int)
              END AS ready_age_seconds
         FROM available_orders_for_rider($1, $2) a
         JOIN orders o ON o.id = a.order_id
         JOIN stores s ON s.id = a.store_id
        WHERE NOT EXISTS (
                SELECT 1 FROM rider_assignments mine
                 WHERE mine.order_id = a.order_id
                   AND mine.rider_id = $1
                   AND ((mine.status = 'offered' AND mine.expires_at > now())
                        OR mine.cancel_reason = 'rider_drop')
              )
        ORDER BY a.pickup_distance_m, a.order_id
        LIMIT $3`,
      [riderId, radiusM, limit],
    );
    return rows;
  }

  /**
   * The caller's live assignment on one order, locked: an
   * accepted row (a claim retry) or an open unexpired offer
   * (claiming it accepts that offer). Decided rows — rejected,
   * expired, cancelled — are history the claim writes past,
   * so they are not returned.
   */
  async lockOwnLiveAssignmentForOrder(
    client: TxClient,
    orderId: string,
    riderId: string,
  ): Promise<AssignmentRow | null> {
    const { rows } = await client.query<AssignmentRow>(
      `SELECT ${ASSIGNMENT_COLUMNS}
         FROM rider_assignments a
         JOIN orders o ON o.id = a.order_id
        WHERE a.order_id = $1 AND a.rider_id = $2
          AND (a.status = 'accepted'
               OR (a.status = 'offered' AND a.expires_at > now()))
        ORDER BY a.offered_at DESC, a.id DESC
        LIMIT 1
        FOR UPDATE OF a`,
      [orderId, riderId],
    );
    return rows[0] ?? null;
  }

  /**
   * Whether this rider previously dropped this order (T6.06):
   * an accepted assignment cancelled with
   * `cancel_reason = 'rider_drop'` (0013). The claim refuses it
   * with the listing's exclusion, so a learned order id cannot
   * bypass the pull listing's judgement.
   */
  async hasDroppedOrder(client: TxClient, orderId: string, riderId: string): Promise<boolean> {
    const { rows } = await client.query<{ dropped: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM rider_assignments
          WHERE order_id = $1 AND rider_id = $2
            AND cancel_reason = 'rider_drop'
       ) AS dropped`,
      [orderId, riderId],
    );
    return rows[0]?.dropped ?? false;
  }

  /** Whether the rider already carries an order (the busy belt, §3.2). */
  async hasActiveDelivery(client: TxClient, riderId: string): Promise<boolean> {
    const { rows } = await client.query<{ active: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM orders
          WHERE rider_id = $1 AND status IN ('rider_assigned', 'picked_up')
       ) AS active`,
      [riderId],
    );
    return rows[0]?.active ?? false;
  }

  /**
   * Metres from the rider's pin to the order's store, rounded,
   * or null when the rider has no pin. The claim's outer bound
   * is judged on this; the pin itself never leaves SQL.
   */
  async pickupDistanceM(
    client: TxClient,
    orderId: string,
    riderId: string,
  ): Promise<number | null> {
    const { rows } = await client.query<{ distance_m: number | null }>(
      `SELECT round(ST_Distance(r.current_location, s.location))::int AS distance_m
         FROM orders o
         JOIN stores s ON s.id = o.store_id
         JOIN riders r ON r.id = $2
        WHERE o.id = $1`,
      [orderId, riderId],
    );
    return rows[0]?.distance_m ?? null;
  }

  /**
   * Orders holding at least one stale open offer, oldest expiry
   * first — the expiry job's candidate scan, served by
   * `idx_assign_offered_expiry` (0012). Unlocked on purpose:
   * each order is re-judged under its row lock in its own
   * transaction (the order-expiry pattern, T4.10).
   */
  async staleOfferOrderIds(client: TxClient, now: Date, limit: number): Promise<string[]> {
    const { rows } = await client.query<{ order_id: string }>(
      `SELECT order_id
         FROM rider_assignments
        WHERE status = 'offered' AND expires_at <= $1
        GROUP BY order_id
        ORDER BY min(expires_at), order_id
        LIMIT $2`,
      [now, limit],
    );
    return rows.map((row) => row.order_id);
  }

  /**
   * Flips one order's stale open offers to `expired`, returning
   * them for the audit rows. Only `offered` rows past expiry
   * match, which is the job's idempotence: a rerun flips
   * nothing the first run took. `responded_at` stamps the flip,
   * as the offline/cancel paths stamp theirs.
   */
  async expireStaleOffers(
    client: TxClient,
    orderId: string,
    now: Date,
  ): Promise<ExpiredOfferRow[]> {
    const { rows } = await client.query<ExpiredOfferRow>(
      `WITH flipped AS (
         UPDATE rider_assignments
            SET status = 'expired', responded_at = now()
          WHERE order_id = $1 AND status = 'offered' AND expires_at <= $2
          RETURNING id, rider_id, order_id, expires_at
       )
       SELECT f.id, f.rider_id, f.order_id,
              o.order_number::text AS order_number, o.store_id, f.expires_at
         FROM flipped f
         JOIN orders o ON o.id = f.order_id
        ORDER BY f.expires_at, f.id`,
      [orderId, now],
    );
    return rows;
  }
}
