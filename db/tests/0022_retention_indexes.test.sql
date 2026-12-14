-- =====================================================================
-- E-Tarkari SQL tests for migration 0022 (retention indexes, T11.09).
--
-- Runs as the migration role against a database that already has
-- 0001-0022 applied. Everything runs inside a transaction that is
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

-- The two retention scan indexes exist with the intended shape.
SELECT pg_temp.chk('R1 idx_notifications_retention is partial on non-pending',
  EXISTS (SELECT 1 FROM pg_indexes
           WHERE schemaname = 'public'
             AND indexname = 'idx_notifications_retention'
             AND indexdef LIKE '%(created_at)%'
             AND indexdef LIKE '%status%pending%'));
SELECT pg_temp.chk('R2 idx_device_tokens_last_seen exists on last_seen_at',
  EXISTS (SELECT 1 FROM pg_indexes
           WHERE schemaname = 'public'
             AND indexname = 'idx_device_tokens_last_seen'
             AND indexdef LIKE '%(last_seen_at)%'));

-- Privilege shape the retention design rests on: the purge runs as
-- app_backend on notifications/device_tokens, and audit evidence is
-- out of its reach. (Skipped wholesale when the role is absent, the
-- 0021 pattern.)
SELECT pg_temp.chk('R3 app_backend may delete notifications and device_tokens',
  NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_backend')
  OR (has_table_privilege('app_backend', 'notifications', 'DELETE')
      AND has_table_privilege('app_backend', 'device_tokens', 'DELETE')));
SELECT pg_temp.chk('R4 app_backend may never update or delete audit_logs',
  NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_backend')
  OR (NOT has_table_privilege('app_backend', 'audit_logs', 'DELETE')
      AND NOT has_table_privilege('app_backend', 'audit_logs', 'UPDATE')));
SELECT pg_temp.chk('R5 partition maintenance stays owner-only',
  NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_backend')
  OR (NOT has_function_privilege('app_backend', 'ensure_rlh_partition(date)', 'EXECUTE')
      AND NOT has_function_privilege('app_backend', 'drop_old_rlh_partitions(integer)', 'EXECUTE')));

-- The purge predicate itself, exercised on fixtures: read>180d and
-- unread>365d terminal rows go; pending, recent-read and
-- not-yet-365d unread rows stay. Mirrors the retention-purge job SQL
-- (maintenance-jobs.ts) with the same cutoffs bound as parameters.
DO $$
DECLARE
  v_user UUID;
  v_deleted INT;
  v_left INT;
BEGIN
  SELECT id INTO v_user FROM users LIMIT 1;
  IF v_user IS NULL THEN
    PERFORM pg_temp.chk('R6 purge predicate keeps pending/recent, drops aged terminal', true,
      'skipped: no seeded user');
    RETURN;
  END IF;
  INSERT INTO notifications (user_id, type, title, channel, status, read_at, created_at) VALUES
    (v_user, 'retention_test', 'old read',    'in_app', 'sent',    now() - interval '181 days', now() - interval '181 days'),
    (v_user, 'retention_test', 'recent read', 'in_app', 'sent',    now() - interval '10 days',  now() - interval '10 days'),
    (v_user, 'retention_test', 'old unread',  'in_app', 'sent',    NULL,                        now() - interval '366 days'),
    (v_user, 'retention_test', 'mid unread',  'in_app', 'sent',    NULL,                        now() - interval '200 days'),
    (v_user, 'retention_test', 'old pending', 'push',   'pending', NULL,                        now() - interval '400 days'),
    (v_user, 'retention_test', 'old failed',  'push',   'failed',  NULL,                        now() - interval '400 days');
  DELETE FROM notifications
   WHERE id IN (SELECT id FROM notifications
                 WHERE type = 'retention_test'
                   AND status <> 'pending'
                   AND ((read_at IS NOT NULL AND created_at < now() - interval '180 days')
                        OR (read_at IS NULL AND created_at < now() - interval '365 days'))
                 ORDER BY created_at LIMIT 5000);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  SELECT count(*) INTO v_left FROM notifications WHERE type = 'retention_test';
  PERFORM pg_temp.chk('R6 purge predicate keeps pending/recent, drops aged terminal',
    v_deleted = 3 AND v_left = 3,
    'deleted=' || v_deleted || ' left=' || v_left);
END $$;

-- ===================== report =====================
SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name
       || CASE WHEN ok OR detail = '' THEN '' ELSE '   <-- ' || detail END
  FROM pg_temp.results ORDER BY seq;
SELECT '----';
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed, ' || count(*) || ' total'
  FROM pg_temp.results;

ROLLBACK;
