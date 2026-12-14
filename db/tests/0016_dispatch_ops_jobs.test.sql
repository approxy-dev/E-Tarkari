-- =====================================================================
-- E-Tarkari SQL tests for migration 0016 (dispatch ops jobs, T6.10).
--
-- Runs as the migration role against a database that already has
-- 0001-0016 applied. Everything runs inside a transaction that is
-- rolled back, so this file leaves nothing behind — including the
-- tuned value it writes to prove the seed upsert is idempotent.
--
-- Prints "N passed, M failed, T total", the same summary format as
-- sql_tests_v5.sql, so db:test can aggregate both.
-- =====================================================================
\set ON_ERROR_STOP off
\pset tuples_only on
\pset format unaligned
SET client_min_messages = warning;

CREATE TEMP TABLE results(seq serial, name text, ok boolean, detail text);

CREATE FUNCTION pg_temp.chk(p_name text, p_ok boolean, p_detail text DEFAULT '') RETURNS void AS $$
BEGIN INSERT INTO pg_temp.results(name, ok, detail) VALUES (p_name, COALESCE(p_ok, false), p_detail); END $$ LANGUAGE plpgsql;

BEGIN;

-- The setting exists, is a JSON number inside the API's accepted
-- bounds (5..240 — the job falls back to 15 outside them), and
-- carries its operator description. The exact value is not
-- asserted: an admin may have tuned it on a long-lived database,
-- and the seed must not have reset that.
SELECT pg_temp.chk('O1 stale_ready_order_alert_minutes seeded as a bounded number',
  EXISTS (SELECT 1 FROM platform_settings
           WHERE key = 'stale_ready_order_alert_minutes'
             AND jsonb_typeof(value) = 'number'
             AND (value #>> '{}')::numeric BETWEEN 5 AND 240
             AND description IS NOT NULL AND description <> ''));

-- Idempotent seed: tuning the value, then re-running the
-- migration's upsert verbatim, keeps the tuned value
-- (ON CONFLICT DO NOTHING).
UPDATE platform_settings SET value = '20' WHERE key = 'stale_ready_order_alert_minutes';
INSERT INTO platform_settings (key, value, description) VALUES
  ('stale_ready_order_alert_minutes', '15',
   'Minutes an order may sit ready_for_pickup with no accepted rider assignment before the stale-ready-order-alert job alerts operations and re-dispatches')
ON CONFLICT (key) DO NOTHING;
SELECT pg_temp.chk('O2 re-seeding does not reset an admin-tuned threshold',
  (SELECT (value #>> '{}')::numeric FROM platform_settings
    WHERE key = 'stale_ready_order_alert_minutes') = 20);

-- The stale-ready scan index exists and is partial on
-- ready_for_pickup, so the five-minute job never scans delivered
-- or cancelled history.
SELECT pg_temp.chk('O3 idx_orders_ready_pickup_ready_at is partial on ready_for_pickup',
  EXISTS (SELECT 1 FROM pg_indexes
           WHERE indexname = 'idx_orders_ready_pickup_ready_at'
             AND tablename = 'orders'
             AND indexdef LIKE '%ready_at%'
             AND indexdef LIKE '%WHERE%status%ready_for_pickup%'));

-- The rider-staleness scan index exists and is partial on
-- online, so the every-minute job never scans offline/busy
-- riders (busy is mid-delivery and never forced offline).
SELECT pg_temp.chk('O4 idx_riders_online_location_updated is partial on online',
  EXISTS (SELECT 1 FROM pg_indexes
           WHERE indexname = 'idx_riders_online_location_updated'
             AND tablename = 'riders'
             AND indexdef LIKE '%location_updated_at%'
             AND indexdef LIKE '%WHERE%status%online%'));

-- ===================== report =====================
SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name
       || CASE WHEN ok OR detail = '' THEN '' ELSE '   <-- ' || detail END
  FROM pg_temp.results ORDER BY seq;
SELECT '----';
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed, ' || count(*) || ' total'
  FROM pg_temp.results;

ROLLBACK;
