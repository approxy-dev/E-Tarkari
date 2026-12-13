-- =====================================================================
-- E-Tarkari SQL tests for migration 0007 (order accept timeout, T4.10).
--
-- Runs as the migration role against a database that already has
-- 0001-0007 applied. Everything runs inside a transaction that is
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

-- The setting exists, is a JSON number inside the job's accepted
-- bounds (5..1440 — the API helper falls back to 30 outside them),
-- and carries its operator description. The exact value is not
-- asserted: an admin may have tuned it on a long-lived database,
-- and the seed must not have reset that choice.
SELECT pg_temp.chk('S1 order_accept_timeout_minutes seeded as a bounded number',
  EXISTS (SELECT 1 FROM platform_settings
           WHERE key = 'order_accept_timeout_minutes'
             AND jsonb_typeof(value) = 'number'
             AND (value #>> '{}')::numeric BETWEEN 5 AND 1440
             AND description IS NOT NULL AND description <> ''));

-- Idempotent seed: tuning the value, then re-running the migration's
-- upsert verbatim, keeps the tuned value (ON CONFLICT DO NOTHING).
UPDATE platform_settings SET value = '45' WHERE key = 'order_accept_timeout_minutes';
INSERT INTO platform_settings (key, value, description) VALUES
  ('order_accept_timeout_minutes', '30',
   'Minutes a store has to accept a pending order before the order-expiry job auto-cancels it (store_timeout)')
ON CONFLICT (key) DO NOTHING;
SELECT pg_temp.chk('S2 re-seeding does not reset an admin-tuned timeout',
  (SELECT (value #>> '{}')::numeric FROM platform_settings
    WHERE key = 'order_accept_timeout_minutes') = 45);

-- The candidate-scan index exists and is partial on pending, so the
-- every-minute job never scans delivered/cancelled history.
SELECT pg_temp.chk('S3 idx_orders_pending_placed is partial on pending',
  EXISTS (SELECT 1 FROM pg_indexes
           WHERE indexname = 'idx_orders_pending_placed'
             AND tablename = 'orders'
             AND indexdef LIKE '%WHERE%status%pending%'));

-- ===================== report =====================
SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name
       || CASE WHEN ok OR detail = '' THEN '' ELSE '   <-- ' || detail END
  FROM pg_temp.results ORDER BY seq;
SELECT '----';
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed, ' || count(*) || ' total'
  FROM pg_temp.results;

ROLLBACK;
