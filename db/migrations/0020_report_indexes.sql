-- =====================================================================
-- 0020 — Report range indexes (T7.08).
--
-- The three T7.08 reports aggregate over whole Asia/Kathmandu
-- days, capped at 366 days, but every axis they range over was
-- unindexed, so each report sorted/scanned whole append-heavy
-- tables:
--
--   * orders by `placed_at` — the overview's orders-by-status
--     cohort and the store sales daily placed counts. The 0007
--     pending-placed index is partial on `status = 'pending'`
--     and cannot serve a placed cohort of every status.
--   * delivered orders by `delivered_at` — GMV, commission and
--     delivery margin read `v_order_settlement` (delivered
--     only), store revenue and rider deliveries likewise; the
--     partial index matches the view's own predicate.
--   * users/stores/riders by `created_at` — the overview's
--     new-registrations counts (`role` rides along for the
--     by-role grouping).
--   * processed refunds by `processed_at` — refunds processed
--     in range, partial on the one status that has the stamp.
--   * COD payments by collecting rider — the riders report
--     reads every rider's current COD outstanding from
--     `v_rider_balance`, whose collected-COD leg grouped
--     payments by `collected_by_rider` with no index (the
--     remittance leg already rides `idx_rider_payouts_rider`).
--
-- Write cost is one index entry per row on tables that already
-- carry several; the range cap bounds the read, these bound
-- the scan that finds the range. Plain CREATE INDEX (not
-- CONCURRENTLY): migrations run in one transaction via
-- `psql -1` (the 0018 precedent), and the pilot tables are
-- small; revisit if they outgrow a maintenance window.
--
-- No grant change: `app_backend` already holds SELECT on
-- orders, users, stores, riders, refunds, payments and both
-- views (0002 revokes writes, not reads) — reports need
-- nothing widened, and their transaction is read-only besides.
--
-- Forward-only. No BEGIN;/COMMIT; — scripts/db.mjs applies
-- each file with `psql -1 -f`.
-- =====================================================================

CREATE INDEX idx_orders_placed_at
  ON orders (placed_at);

CREATE INDEX idx_orders_delivered_at
  ON orders (delivered_at)
  WHERE status = 'delivered';

CREATE INDEX idx_users_created_at
  ON users (created_at, role);

CREATE INDEX idx_stores_created_at
  ON stores (created_at);

CREATE INDEX idx_riders_created_at
  ON riders (created_at);

CREATE INDEX idx_refunds_processed_at
  ON refunds (processed_at)
  WHERE status = 'processed';

CREATE INDEX idx_payments_cod_collector
  ON payments (collected_by_rider)
  WHERE method = 'cod' AND collected_by_rider IS NOT NULL;
