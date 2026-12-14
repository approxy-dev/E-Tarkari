-- =====================================================================
-- E-Tarkari SQL tests for migration 0020 (reports, T7.08).
--
-- Runs as the migration role against a database that already has
-- 0001-0020 applied. Everything runs inside a transaction that is
-- rolled back, so this file leaves nothing behind.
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

-- The seven report-range indexes exist on their axes.
SELECT pg_temp.chk('R1 idx_orders_placed_at on orders (placed_at)',
  EXISTS (
    SELECT 1 FROM pg_indexes
     WHERE schemaname = 'public' AND tablename = 'orders'
       AND indexname = 'idx_orders_placed_at'
       AND indexdef LIKE '%(placed_at)%'
  ));
SELECT pg_temp.chk('R2 idx_orders_delivered_at is partial on delivered',
  EXISTS (
    SELECT 1 FROM pg_indexes
     WHERE schemaname = 'public' AND tablename = 'orders'
       AND indexname = 'idx_orders_delivered_at'
       AND indexdef LIKE '%(delivered_at)%'
       AND indexdef LIKE '%status = ''delivered''%'
  ));
SELECT pg_temp.chk('R3 idx_users_created_at carries (created_at, role)',
  EXISTS (
    SELECT 1 FROM pg_indexes
     WHERE schemaname = 'public' AND tablename = 'users'
       AND indexname = 'idx_users_created_at'
       AND indexdef LIKE '%(created_at, role)%'
  ));
SELECT pg_temp.chk('R4 stores and riders created_at indexes exist',
  (SELECT count(*) FROM pg_indexes
    WHERE schemaname = 'public'
      AND indexname IN ('idx_stores_created_at', 'idx_riders_created_at')
      AND indexdef LIKE '%(created_at)%') = 2);
SELECT pg_temp.chk('R5 idx_refunds_processed_at is partial on processed',
  EXISTS (
    SELECT 1 FROM pg_indexes
     WHERE schemaname = 'public' AND tablename = 'refunds'
       AND indexname = 'idx_refunds_processed_at'
       AND indexdef LIKE '%(processed_at)%'
       AND indexdef LIKE '%status = ''processed''%'
  ));
SELECT pg_temp.chk('R6 idx_payments_cod_collector is partial on COD collector',
  EXISTS (
    SELECT 1 FROM pg_indexes
     WHERE schemaname = 'public' AND tablename = 'payments'
       AND indexname = 'idx_payments_cod_collector'
       AND indexdef LIKE '%(collected_by_rider)%'
       AND indexdef LIKE '%method = ''cod''%'
  ));

-- Reports needed no grant widening: app_backend reads the report
-- tables and views, when the role exists in this DB.
SELECT pg_temp.chk('R7 app_backend holds SELECT on report tables and views',
  NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_backend')
  OR (has_table_privilege('app_backend', 'orders', 'SELECT')
      AND has_table_privilege('app_backend', 'users', 'SELECT')
      AND has_table_privilege('app_backend', 'stores', 'SELECT')
      AND has_table_privilege('app_backend', 'riders', 'SELECT')
      AND has_table_privilege('app_backend', 'refunds', 'SELECT')
      AND has_table_privilege('app_backend', 'v_order_settlement', 'SELECT')
      AND has_table_privilege('app_backend', 'v_rider_balance', 'SELECT')));

-- ===================== report =====================
SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name
       || CASE WHEN ok OR detail = '' THEN '' ELSE '   <-- ' || detail END
  FROM pg_temp.results ORDER BY seq;
SELECT '----';
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed, ' || count(*) || ' total'
  FROM pg_temp.results;

ROLLBACK;
