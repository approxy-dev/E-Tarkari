-- =====================================================================
-- E-Tarkari SQL tests for migration 0019 (notification core, T7.06).
--
-- Runs as the migration role against a database that already has
-- 0001-0019 applied. Everything runs inside a transaction that is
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

-- The dispatch-state columns exist with their defaults and checks.
SELECT pg_temp.chk('N1 dedupe/status/attempts/last_error/next_attempt_at columns exist',
  (SELECT count(*) FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'notifications'
      AND column_name IN ('dedupe_key', 'status', 'attempts', 'last_error', 'next_attempt_at')) = 5);
SELECT pg_temp.chk('N2 status is NOT NULL defaulting to pending',
  EXISTS (SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'notifications'
             AND column_name = 'status' AND is_nullable = 'NO'
             AND column_default LIKE '%pending%'));
SELECT pg_temp.chk('N3 attempts is NOT NULL defaulting to 0, next_attempt_at to now()',
  EXISTS (SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'notifications'
             AND column_name = 'attempts' AND is_nullable = 'NO'
             AND column_default LIKE '%0%')
  AND EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'notifications'
                 AND column_name = 'next_attempt_at' AND is_nullable = 'NO'
                 AND column_default LIKE '%now()%'));

-- The three indexes: dedupe unique partial, dispatch claim, inbox.
SELECT pg_temp.chk('N4 uq_notifications_dedupe is a partial unique on dedupe_key',
  EXISTS (SELECT 1 FROM pg_indexes
           WHERE schemaname = 'public' AND tablename = 'notifications'
             AND indexname = 'uq_notifications_dedupe'
             AND indexdef LIKE 'CREATE UNIQUE INDEX%'
             AND indexdef LIKE '%(dedupe_key)%'
             AND indexdef LIKE '%WHERE (dedupe_key IS NOT NULL)%'));
SELECT pg_temp.chk('N5 idx_notifications_dispatch claims pending push/sms in due order',
  EXISTS (SELECT 1 FROM pg_indexes
           WHERE schemaname = 'public' AND tablename = 'notifications'
             AND indexname = 'idx_notifications_dispatch'
             AND indexdef LIKE '%(next_attempt_at, created_at, id)%'
             AND indexdef LIKE '%status%''pending''%'
             AND indexdef LIKE '%channel%push%sms%'));
SELECT pg_temp.chk('N6 idx_notifications_inbox walks one user''s in-app rows newest first',
  EXISTS (SELECT 1 FROM pg_indexes
           WHERE schemaname = 'public' AND tablename = 'notifications'
             AND indexname = 'idx_notifications_inbox'
             AND indexdef LIKE '%(user_id, created_at DESC, id DESC)%'
             AND indexdef LIKE '%channel%''in_app''%'));
SELECT pg_temp.chk('N7 the 0001 user/unread indexes remain',
  (SELECT count(*) FROM pg_indexes
    WHERE schemaname = 'public' AND tablename = 'notifications'
      AND indexname IN ('idx_notifications_user', 'idx_notifications_unread')) = 2);

-- Behaviour, against a throwaway user: defaults land, the dedupe
-- conflict is a no-op, null dedupe keys never collide, and the
-- status/attempts checks refuse nonsense. Each refused statement
-- runs in a subtransaction so the suite transaction survives it.
DO $$
DECLARE
  v_user UUID;
  v_inserted INT;
  v_refused BOOLEAN;
BEGIN
  INSERT INTO users (phone, full_name, role, status)
  VALUES ('+9779800000019', 'Notification Test', 'customer', 'active')
  RETURNING id INTO v_user;

  INSERT INTO notifications (user_id, type, title, body, template_key, channel, dedupe_key, status, sent_at)
  VALUES (v_user, 'orderPlaced', 'Order received', 'Body', 'orderPlaced', 'in_app',
          'order.placed:test:' || v_user || ':in_app', 'sent', now());
  PERFORM pg_temp.chk('N8 a fresh row defaults attempts 0 and next_attempt_at set',
    EXISTS (SELECT 1 FROM notifications
             WHERE user_id = v_user AND attempts = 0
               AND next_attempt_at IS NOT NULL AND last_error IS NULL));

  INSERT INTO notifications (user_id, type, title, body, template_key, channel, dedupe_key, status, sent_at)
  VALUES (v_user, 'orderPlaced', 'Order received', 'Body', 'orderPlaced', 'in_app',
          'order.placed:test:' || v_user || ':in_app', 'sent', now())
  ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  PERFORM pg_temp.chk('N9 replayed dedupe key inserts nothing',
    v_inserted = 0
    AND (SELECT count(*) FROM notifications WHERE user_id = v_user) = 1);

  INSERT INTO notifications (user_id, type, title, channel) VALUES (v_user, 'adhoc', 'One', 'in_app');
  INSERT INTO notifications (user_id, type, title, channel) VALUES (v_user, 'adhoc', 'Two', 'in_app');
  PERFORM pg_temp.chk('N10 null dedupe keys never collide',
    (SELECT count(*) FROM notifications WHERE user_id = v_user AND dedupe_key IS NULL) = 2);

  v_refused := false;
  BEGIN
    INSERT INTO notifications (user_id, type, title, channel, status)
    VALUES (v_user, 'adhoc', 'Bad', 'push', 'queued');
  EXCEPTION WHEN check_violation THEN v_refused := true;
  END;
  PERFORM pg_temp.chk('N11 an unknown status is refused', v_refused);

  v_refused := false;
  BEGIN
    INSERT INTO notifications (user_id, type, title, channel, attempts)
    VALUES (v_user, 'adhoc', 'Bad', 'push', -1);
  EXCEPTION WHEN check_violation THEN v_refused := true;
  END;
  PERFORM pg_temp.chk('N12 negative attempts are refused', v_refused);
END $$;

-- Grants: app_backend inserts/selects/deletes (anonymisation) and
-- updates only the dispatch columns — never the rendered text or
-- the addressing columns.
SELECT pg_temp.chk('N13 app_backend holds INSERT/SELECT/DELETE on notifications',
  NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_backend')
  OR (has_table_privilege('app_backend', 'notifications', 'INSERT')
      AND has_table_privilege('app_backend', 'notifications', 'SELECT')
      AND has_table_privilege('app_backend', 'notifications', 'DELETE')));
SELECT pg_temp.chk('N14 app_backend updates dispatch columns only',
  NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_backend')
  OR (has_column_privilege('app_backend', 'notifications', 'status', 'UPDATE')
      AND has_column_privilege('app_backend', 'notifications', 'attempts', 'UPDATE')
      AND has_column_privilege('app_backend', 'notifications', 'last_error', 'UPDATE')
      AND has_column_privilege('app_backend', 'notifications', 'next_attempt_at', 'UPDATE')
      AND has_column_privilege('app_backend', 'notifications', 'sent_at', 'UPDATE')
      AND has_column_privilege('app_backend', 'notifications', 'read_at', 'UPDATE')
      AND NOT has_column_privilege('app_backend', 'notifications', 'title', 'UPDATE')
      AND NOT has_column_privilege('app_backend', 'notifications', 'body', 'UPDATE')
      AND NOT has_column_privilege('app_backend', 'notifications', 'user_id', 'UPDATE')
      AND NOT has_column_privilege('app_backend', 'notifications', 'dedupe_key', 'UPDATE')
      AND NOT has_column_privilege('app_backend', 'notifications', 'params', 'UPDATE')));

-- ===================== report =====================
SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name
       || CASE WHEN ok OR detail = '' THEN '' ELSE '   <-- ' || detail END
  FROM pg_temp.results ORDER BY seq;
SELECT '----';
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed, ' || count(*) || ' total'
  FROM pg_temp.results;

ROLLBACK;
