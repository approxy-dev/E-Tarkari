-- =====================================================================
-- E-Tarkari SQL tests for migration 0013 (delivery execution, T6.06).
--
-- Runs as the migration role against a database that already has
-- 0001-0013 applied. Everything runs inside a transaction that is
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

-- The three fact groups exist with the shapes the API judges:
-- cancel_reason on assignments, the attempt counter and the
-- report triple on orders.
SELECT pg_temp.chk('E1 cancel_reason column on rider_assignments',
  EXISTS (SELECT 1 FROM information_schema.columns
           WHERE table_name = 'rider_assignments'
             AND column_name = 'cancel_reason'
             AND data_type = 'text' AND is_nullable = 'YES'));
SELECT pg_temp.chk('E2 delivery_code_attempts defaults to 0, not null',
  EXISTS (SELECT 1 FROM information_schema.columns
           WHERE table_name = 'orders'
             AND column_name = 'delivery_code_attempts'
             AND data_type = 'integer' AND is_nullable = 'NO'
             AND column_default LIKE '0%'));
SELECT pg_temp.chk('E3 delivery failure report triple on orders',
  (SELECT count(*) FROM information_schema.columns
    WHERE table_name = 'orders'
      AND column_name IN ('delivery_failure_reported_at',
                          'delivery_failure_reported_by',
                          'delivery_failure_reason')) = 3);

-- The CHECKs that refuse incoherent rows — a cancel reason on a
-- live assignment or outside the two API causes, a negative
-- attempt count, a partial failure report — exist and are
-- validated against existing rows.
SELECT pg_temp.chk('E4 cancel_reason CHECK present and validated',
  EXISTS (SELECT 1 FROM pg_constraint
           WHERE conname = 'chk_assignment_cancel_reason'
             AND convalidated));
SELECT pg_temp.chk('E5 attempts + report CHECKs present and validated',
  (SELECT count(*) FROM pg_constraint
    WHERE conname IN ('chk_delivery_code_attempts',
                      'chk_delivery_failure_report')
      AND convalidated) = 2);

-- The pending-confirm scan index is partial on reported +
-- picked_up, so it never indexes order history.
SELECT pg_temp.chk('E6 idx_orders_delivery_failure_pending is partial',
  EXISTS (SELECT 1 FROM pg_indexes
           WHERE indexname = 'idx_orders_delivery_failure_pending'
             AND tablename = 'orders'
             AND indexdef LIKE '%delivery_failure_reported_at%'
             AND indexdef LIKE '%picked_up%'));

-- The atomic-work triggers delivery relies on are the 0001 ones,
-- still armed: transition guard, status effects (earning / COD /
-- rider-free) and status history on orders.
SELECT pg_temp.chk('E7 order transition/effects/history triggers armed',
  (SELECT count(*) FROM pg_trigger
    WHERE tgrelid = 'orders'::regclass
      AND tgname IN ('trg_orders_transition',
                     'trg_orders_status_effects',
                     'trg_orders_log_status')
      AND NOT tgisinternal) = 3);

-- ===================== report =====================
SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name
       || CASE WHEN ok OR detail = '' THEN '' ELSE '   <-- ' || detail END
  FROM pg_temp.results ORDER BY seq;
SELECT '----';
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed, ' || count(*) || ' total'
  FROM pg_temp.results;

ROLLBACK;
