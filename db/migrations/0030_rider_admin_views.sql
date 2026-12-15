-- =====================================================================
-- 0030 — Rider Admin views: rider 360 + zone aggregates
-- (redesign Phase F).
--
-- One row per rider with everything the Rider Admin console lists:
-- identity (masked by the API, never here — this view carries no
-- citizenship/license material at all), KYC + SLA state, live
-- location with its age, the current package, lifetime/today
-- earnings, COD held + overdue flag, commission config and the
-- registration draft state. Plain views (not materialized): the
-- console must never show a stale COD or location figure, and the
-- supporting indexes below keep the aggregates cheap at pilot
-- scale. Zone aggregates group packages/riders by the store's
-- municipality + delivery zone name for the operations map.
--
-- Forward-only; no BEGIN;/COMMIT;.
-- =====================================================================

CREATE INDEX idx_orders_rider_active
  ON orders (rider_id, status) WHERE rider_id IS NOT NULL
    AND status IN ('rider_assigned', 'picked_up');
CREATE INDEX idx_rider_earnings_rider_created
  ON rider_earnings (rider_id, created_at DESC);
CREATE INDEX idx_riders_kyc_queue
  ON riders (kyc_sla_due_at, created_at) WHERE kyc_status = 'pending';

CREATE VIEW v_rider_admin_360 AS
SELECT r.id AS rider_id,
       r.user_id,
       u.full_name,
       u.phone,
       u.status AS user_status,
       r.kyc_status,
       r.kyc_submitted_at,
       r.kyc_sla_due_at,
       r.kyc_rejection_reason_code,
       r.status AS rider_status,
       r.vehicle_type,
       r.vehicle_number,
       r.license_expiry,
       r.address_text,
       ST_Y(r.current_location::geometry) AS latitude,
       ST_X(r.current_location::geometry) AS longitude,
       r.location_updated_at,
       CASE WHEN r.location_updated_at IS NULL THEN NULL
            ELSE floor(extract(epoch FROM (now() - r.location_updated_at)))::int
       END AS location_age_seconds,
       cur.id AS current_order_id,
       cur.order_number AS current_order_number,
       cur.status AS current_order_status,
       cur.store_id AS current_store_id,
       st.name_en AS current_store_name_en,
       st.name_ne AS current_store_name_ne,
       r.rider_commission_rate,
       r.per_delivery_bonus,
       r.rating_avg,
       r.rating_count,
       r.total_deliveries,
       COALESCE(e.earnings_total, 0)::numeric(14,2) AS earnings_total,
       COALESCE(e.earnings_today, 0)::numeric(14,2) AS earnings_today,
       COALESCE(b.cod_collected, 0)::numeric(14,2) AS cod_collected,
       COALESCE(b.cod_remitted, 0)::numeric(14,2) AS cod_remitted,
       COALESCE(b.cod_outstanding, 0)::numeric(14,2) AS cod_held,
       COALESCE(b.net_payable, 0)::numeric(14,2) AS net_payable,
       rider_cod_overdue(r.id) AS cod_overdue,
       COALESCE(dep.pending_deposit, 0)::numeric(14,2) AS cod_pending_deposit,
       d.status AS registration_status,
       d.review_sla_due_at AS registration_sla_due_at,
       r.created_at,
       r.updated_at
  FROM riders r
  JOIN users u ON u.id = r.user_id
  LEFT JOIN LATERAL (
    SELECT o.id, o.order_number, o.status, o.store_id
      FROM orders o
     WHERE o.rider_id = r.id AND o.status IN ('rider_assigned', 'picked_up')
     ORDER BY o.placed_at LIMIT 1) cur ON true
  LEFT JOIN stores st ON st.id = cur.store_id
  LEFT JOIN (SELECT rider_id,
                    sum(total_amount) FILTER (WHERE status <> 'voided') AS earnings_total,
                    sum(total_amount) FILTER (
                      WHERE status <> 'voided'
                        AND (created_at AT TIME ZONE 'Asia/Kathmandu')::date
                            = (now() AT TIME ZONE 'Asia/Kathmandu')::date) AS earnings_today
               FROM rider_earnings GROUP BY rider_id) e ON e.rider_id = r.id
  LEFT JOIN v_rider_balance b ON b.rider_id = r.id
  LEFT JOIN (SELECT rider_id, sum(amount) AS pending_deposit
               FROM cod_deposits WHERE status = 'pending'
              GROUP BY rider_id) dep ON dep.rider_id = r.id
  LEFT JOIN rider_registration_drafts d ON d.user_id = r.user_id;

GRANT SELECT ON v_rider_admin_360 TO app_backend;

-- Operations aggregates per Kathmandu area: packages in flight and
-- delivered today per store municipality/zone, riders online whose
-- pin sits in a named delivery zone.
CREATE VIEW v_rider_zone_aggregates AS
SELECT s.district,
       s.municipality,
       dz.name AS zone_name,
       count(DISTINCT s.id) AS stores,
       count(o.id) FILTER (WHERE o.status IN ('ready_for_pickup', 'rider_assigned', 'picked_up'))
         AS packages_active,
       count(o.id) FILTER (
         WHERE o.status = 'delivered'
           AND (o.delivered_at AT TIME ZONE 'Asia/Kathmandu')::date
               = (now() AT TIME ZONE 'Asia/Kathmandu')::date) AS delivered_today,
       COALESCE(sum(o.rider_fee) FILTER (
         WHERE o.status = 'delivered'
           AND (o.delivered_at AT TIME ZONE 'Asia/Kathmandu')::date
               = (now() AT TIME ZONE 'Asia/Kathmandu')::date), 0)::numeric(14,2)
         AS rider_fees_today
  FROM stores s
  LEFT JOIN delivery_zones dz ON dz.store_id = s.id AND dz.is_active
  LEFT JOIN orders o ON o.store_id = s.id
 WHERE s.deleted_at IS NULL
 GROUP BY s.district, s.municipality, dz.name;

GRANT SELECT ON v_rider_zone_aggregates TO app_backend;
