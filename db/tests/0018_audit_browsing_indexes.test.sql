-- =====================================================================
-- E-Tarkari SQL tests for migration 0018 (audit browsing, T7.05).
--
-- Runs as the migration role against a database that already has
-- 0001-0018 applied. Everything runs inside a transaction that is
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

-- The two browsing indexes exist with the keyset column order.
SELECT pg_temp.chk('I1 idx_audit_created orders (created_at DESC, id DESC)',
  EXISTS (
    SELECT 1 FROM pg_indexes
     WHERE schemaname = 'public' AND tablename = 'audit_logs'
       AND indexname = 'idx_audit_created'
       AND indexdef LIKE '%(created_at DESC, id DESC)%'
  ));
SELECT pg_temp.chk('I2 idx_audit_action_created orders (action, created_at DESC, id DESC)',
  EXISTS (
    SELECT 1 FROM pg_indexes
     WHERE schemaname = 'public' AND tablename = 'audit_logs'
       AND indexname = 'idx_audit_action_created'
       AND indexdef LIKE '%(action, created_at DESC, id DESC)%'
  ));

-- The 0001 entity/actor indexes the other filter axes ride are intact.
SELECT pg_temp.chk('I3 the 0001 entity and actor indexes remain',
  (SELECT count(*) FROM pg_indexes
    WHERE schemaname = 'public' AND tablename = 'audit_logs'
      AND indexname IN ('idx_audit_entity', 'idx_audit_actor')) = 2);

-- Browsing needed no grant widening: app_backend reads and appends,
-- never updates or deletes (0002), when the role exists in this DB.
SELECT pg_temp.chk('I4 app_backend holds SELECT+INSERT, not UPDATE/DELETE, on audit_logs',
  NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_backend')
  OR (has_table_privilege('app_backend', 'audit_logs', 'SELECT')
      AND has_table_privilege('app_backend', 'audit_logs', 'INSERT')
      AND NOT has_table_privilege('app_backend', 'audit_logs', 'UPDATE')
      AND NOT has_table_privilege('app_backend', 'audit_logs', 'DELETE')));

-- The append-only trigger still refuses rewriting history.
SELECT pg_temp.chk('I5 the append-only trigger remains on audit_logs',
  EXISTS (
    SELECT 1 FROM pg_trigger
     WHERE tgrelid = 'audit_logs'::regclass
       AND tgname = 'trg_audit_append_only'
       AND NOT tgisinternal
  ));

-- ===================== report =====================
SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name
       || CASE WHEN ok OR detail = '' THEN '' ELSE '   <-- ' || detail END
  FROM pg_temp.results ORDER BY seq;
SELECT '----';
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed, ' || count(*) || ' total'
  FROM pg_temp.results;

ROLLBACK;
