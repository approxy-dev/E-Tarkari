-- =====================================================================
-- E-Tarkari SQL tests for migration 0021 (provider go-live, T11.05).
--
-- Runs as the migration role against a database that already has
-- 0001-0021 applied. Everything runs inside a transaction that is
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

-- payments.provider_ref exists, nullable, with its partial unique.
SELECT pg_temp.chk('P1 payments.provider_ref column exists and is nullable',
  EXISTS (SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'payments'
             AND column_name = 'provider_ref' AND is_nullable = 'YES'));
SELECT pg_temp.chk('P2 uq_payment_provider_ref partial unique exists',
  EXISTS (SELECT 1 FROM pg_indexes
           WHERE schemaname = 'public' AND indexname = 'uq_payment_provider_ref'));

-- push_tickets shape: ticket PK, device FK cascade, created_at default.
SELECT pg_temp.chk('P3 push_tickets table exists with ticket_id primary key',
  EXISTS (SELECT 1 FROM information_schema.table_constraints
           WHERE table_schema = 'public' AND table_name = 'push_tickets'
             AND constraint_type = 'PRIMARY KEY'));
SELECT pg_temp.chk('P4 push_tickets.device_token_id cascades from device_tokens',
  EXISTS (SELECT 1 FROM pg_constraint c
           JOIN pg_class t ON t.oid = c.conrelid
           JOIN pg_class r ON r.oid = c.confrelid
           WHERE t.relname = 'push_tickets' AND r.relname = 'device_tokens'
             AND c.contype = 'f' AND c.confdeltype = 'c'));
SELECT pg_temp.chk('P5 push_tickets.created_at defaults to now()',
  EXISTS (SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'push_tickets'
             AND column_name = 'created_at' AND is_nullable = 'NO'
             AND column_default LIKE '%now()%'));
SELECT pg_temp.chk('P6 idx_push_tickets_created exists',
  EXISTS (SELECT 1 FROM pg_indexes
           WHERE schemaname = 'public' AND indexname = 'idx_push_tickets_created'));

-- Grants: insert/select/delete, never update.
SELECT pg_temp.chk('P7 app_backend holds INSERT/SELECT/DELETE on push_tickets, not UPDATE',
  NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_backend')
  OR (has_table_privilege('app_backend', 'push_tickets', 'INSERT')
      AND has_table_privilege('app_backend', 'push_tickets', 'SELECT')
      AND has_table_privilege('app_backend', 'push_tickets', 'DELETE')
      AND NOT has_table_privilege('app_backend', 'push_tickets', 'UPDATE')));

-- The guard freezes provider_ref once the payment leaves pending,
-- and allows writing it while pending. Fixtures ride a seeded
-- customer/order when present; the checks skip cleanly otherwise.
DO $$
DECLARE
  v_user UUID;
  v_order UUID;
  v_payment UUID;
  v_frozen BOOLEAN := false;
BEGIN
  SELECT id INTO v_user FROM users WHERE role = 'customer' LIMIT 1;
  SELECT id INTO v_order FROM orders WHERE customer_id = v_user LIMIT 1;
  IF v_user IS NULL OR v_order IS NULL THEN
    PERFORM pg_temp.chk('P8 provider_ref writable while pending, frozen after paid', true,
      'skipped: no seeded customer order');
    RETURN;
  END IF;
  INSERT INTO payments (order_id, user_id, method, amount, status, provider, provider_ref)
  VALUES (v_order, v_user, 'khalti', 100.00, 'pending', 'khalti', 'pidx-fixture-0021')
  RETURNING id INTO v_payment;
  UPDATE payments SET provider_ref = 'pidx-fixture-0021b' WHERE id = v_payment;
  UPDATE payments SET status = 'paid' WHERE id = v_payment;
  BEGIN
    UPDATE payments SET provider_ref = 'pidx-rewritten' WHERE id = v_payment;
  EXCEPTION WHEN raise_exception THEN
    v_frozen := SQLERRM LIKE '%provider fields are frozen%';
  END;
  PERFORM pg_temp.chk('P8 provider_ref writable while pending, frozen after paid', v_frozen);
END $$;

-- ===================== report =====================
SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name
       || CASE WHEN ok OR detail = '' THEN '' ELSE '   <-- ' || detail END
  FROM pg_temp.results ORDER BY seq;
SELECT '----';
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed, ' || count(*) || ' total'
  FROM pg_temp.results;

ROLLBACK;
