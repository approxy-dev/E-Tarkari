import { Injectable } from '@nestjs/common';
import { DbService, type Row } from '../../db/db.service.js';

/**
 * The customer live-tracking read (T6.07): one statement, so the
 * status, the rider pin and the distances are one snapshot — a
 * poll can never render `picked_up` beside a pre-pickup pin from
 * a second query. No transaction: a single statement is already
 * atomic, and the read writes nothing for a read-only tx to
 * forbid (the detail read's pool pattern, minus its four-query
 * skew).
 *
 * Privacy is enforced here, not only in the service: the rider's
 * name, vehicle, rating, pin and pin-derived distances are
 * `CASE`-gated on `rider_assigned`/`picked_up`, so outside that
 * window the values are null before they leave the database
 * layer. The phone, plate, home pin and address are never
 * selected. Distances are `ST_Distance` on geography (metres,
 * straight-line), rounded to whole metres like dispatch's.
 *
 * `preparing_at` / `rider_assigned_at` have no column on
 * `orders`; they come from `order_status_history` (first
 * preparing, latest assignment). The assignment stamp is nulled
 * while `ready_for_pickup` so a dropped order waiting for its
 * next rider does not render the previous assignment as a
 * completed timeline step.
 */
export interface OrderTrackingRow extends Row {
  id: string;
  order_number: string;
  status: string;
  is_replacement: boolean;
  scheduled_for: string | null;
  cancellation_reason: string | null;
  placed_at: string;
  accepted_at: string | null;
  preparing_at: string | null;
  ready_at: string | null;
  rider_assigned_at: string | null;
  picked_up_at: string | null;
  delivered_at: string | null;
  cancelled_at: string | null;
  store_id: string;
  store_name_en: string;
  store_name_ne: string;
  store_phone: string;
  store_latitude: number;
  store_longitude: number;
  avg_prep_minutes: number;
  delivery_address_text: string;
  delivery_latitude: number;
  delivery_longitude: number;
  store_to_customer_m: number;
  /** Full name, gated; the service derives the first name only. */
  rider_full_name: string | null;
  rider_vehicle_type: string | null;
  rider_rating_avg: string | null;
  rider_rating_count: number | null;
  rider_latitude: number | null;
  rider_longitude: number | null;
  rider_location_updated_at: string | null;
  rider_to_store_m: number | null;
  rider_to_customer_m: number | null;
}

const ISO_UTC = `'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'`;
const RIDER_VISIBLE = `o.status IN ('rider_assigned', 'picked_up')`;

@Injectable()
export class TrackingRepository {
  constructor(private readonly db: DbService) {}

  /**
   * The caller's order as tracking renders it, or null — another
   * customer's order and a missing id are the one ownership 404.
   */
  async findOwnedOrderTracking(
    customerId: string,
    orderId: string,
  ): Promise<OrderTrackingRow | null> {
    return this.db.queryOne<OrderTrackingRow>(
      `SELECT o.id, o.order_number::text AS order_number, o.status,
              (o.replacement_return_id IS NOT NULL) AS is_replacement,
              to_char(o.scheduled_for AT TIME ZONE 'UTC', ${ISO_UTC}) AS scheduled_for,
              o.cancellation_reason,
              to_char(o.placed_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS placed_at,
              to_char(o.accepted_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS accepted_at,
              (SELECT to_char(min(h.created_at) AT TIME ZONE 'UTC', ${ISO_UTC})
                 FROM order_status_history h
                WHERE h.order_id = o.id AND h.to_status = 'preparing')
                AS preparing_at,
              to_char(o.ready_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS ready_at,
              CASE WHEN o.status = 'ready_for_pickup' THEN NULL
                   ELSE (SELECT to_char(max(h.created_at) AT TIME ZONE 'UTC', ${ISO_UTC})
                           FROM order_status_history h
                          WHERE h.order_id = o.id
                            AND h.to_status = 'rider_assigned')
              END AS rider_assigned_at,
              to_char(o.picked_up_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS picked_up_at,
              to_char(o.delivered_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS delivered_at,
              to_char(o.cancelled_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS cancelled_at,
              s.id AS store_id, s.name_en AS store_name_en,
              s.name_ne AS store_name_ne, s.phone AS store_phone,
              ST_Y(s.location::geometry) AS store_latitude,
              ST_X(s.location::geometry) AS store_longitude,
              s.avg_prep_minutes,
              o.delivery_address_text,
              ST_Y(o.delivery_location::geometry) AS delivery_latitude,
              ST_X(o.delivery_location::geometry) AS delivery_longitude,
              round(ST_Distance(s.location, o.delivery_location))::int
                AS store_to_customer_m,
              CASE WHEN ${RIDER_VISIBLE} THEN ru.full_name END AS rider_full_name,
              CASE WHEN ${RIDER_VISIBLE} THEN r.vehicle_type::text END
                AS rider_vehicle_type,
              CASE WHEN ${RIDER_VISIBLE} THEN r.rating_avg::text END
                AS rider_rating_avg,
              CASE WHEN ${RIDER_VISIBLE} THEN r.rating_count END
                AS rider_rating_count,
              CASE WHEN ${RIDER_VISIBLE} AND r.current_location IS NOT NULL
                   THEN ST_Y(r.current_location::geometry) END AS rider_latitude,
              CASE WHEN ${RIDER_VISIBLE} AND r.current_location IS NOT NULL
                   THEN ST_X(r.current_location::geometry) END AS rider_longitude,
              CASE WHEN ${RIDER_VISIBLE}
                   THEN to_char(r.location_updated_at AT TIME ZONE 'UTC', ${ISO_UTC})
              END AS rider_location_updated_at,
              CASE WHEN ${RIDER_VISIBLE} AND r.current_location IS NOT NULL
                   THEN round(ST_Distance(r.current_location, s.location))::int
              END AS rider_to_store_m,
              CASE WHEN ${RIDER_VISIBLE} AND r.current_location IS NOT NULL
                   THEN round(ST_Distance(r.current_location, o.delivery_location))::int
              END AS rider_to_customer_m
         FROM orders o
         JOIN stores s ON s.id = o.store_id
         LEFT JOIN riders r ON r.id = o.rider_id
         LEFT JOIN users ru ON ru.id = r.user_id
        WHERE o.id = $1 AND o.customer_id = $2`,
      [orderId, customerId],
    );
  }
}
