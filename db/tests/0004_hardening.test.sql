-- =====================================================================
-- E-Tarkari SQL tests for migration 0004 (recovery-code revocation,
-- function EXECUTE lockdown).
--
-- Runs as the migration role against a database that already has
-- 0001-0004 applied. Everything runs inside a transaction that is rolled
-- back, so this file leaves nothing behind.
--
-- Direct "app_backend cannot execute X" proof lives in
-- db/tests/hardening_check.sql (H15+), which runs as the superuser and can
-- SET ROLE app_backend. Here the same facts are asserted through
-- has_function_privilege(), which needs no role switch.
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

-- Runs a statement that must fail with a message matching p_pat.
CREATE FUNCTION pg_temp.err(p_name text, p_stmt text, p_pat text) RETURNS void AS $$
DECLARE v_ok boolean := false; v_msg text := 'NO ERROR (expected /' || p_pat || '/)';
BEGIN
  BEGIN
    EXECUTE p_stmt;
    EXECUTE 'SET CONSTRAINTS ALL IMMEDIATE';
    RAISE EXCEPTION 'rollback_marker';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'rollback_marker' THEN v_ok := SQLERRM ~* p_pat; v_msg := SQLERRM; END IF;
  END;
  INSERT INTO pg_temp.results(name, ok, detail) VALUES (p_name, v_ok, CASE WHEN v_ok THEN '' ELSE v_msg END);
END $$ LANGUAGE plpgsql;

CREATE FUNCTION pg_temp.u(n bigint) RETURNS uuid AS $$
  SELECT ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$ LANGUAGE sql IMMUTABLE;

BEGIN;

-- ===================== V. revoke_recovery_codes =====================
INSERT INTO users(id, phone, full_name, role, status) VALUES
  (pg_temp.u(9001), '+9779800099001', 'Revoke Test User', 'admin', 'active'),
  (pg_temp.u(9002), '+9779800099002', 'Revoke Bystander', 'admin', 'active');

INSERT INTO user_recovery_codes(user_id, code_hash, used_at)
SELECT pg_temp.u(9001), 'revoke-code-' || n,
       CASE WHEN n = 1 THEN now() END
  FROM generate_series(1, 10) n;
INSERT INTO user_recovery_codes(user_id, code_hash)
VALUES (pg_temp.u(9002), 'bystander-code');

-- No actor declared (owner/ops path): revocation is allowed.
SELECT set_config('app.user_id', '', true);
SELECT pg_temp.chk('V1 revoke removes exactly the unused codes and reports the count',
  revoke_recovery_codes(pg_temp.u(9001)) = 9);

SELECT pg_temp.chk('V2 the spent code row is kept as evidence',
  (SELECT count(*) FROM user_recovery_codes
    WHERE user_id = pg_temp.u(9001) AND used_at IS NOT NULL) = 1);

SELECT pg_temp.chk('V3 no unused code survives revocation',
  (SELECT count(*) FROM user_recovery_codes
    WHERE user_id = pg_temp.u(9001) AND used_at IS NULL) = 0);

SELECT pg_temp.chk('V4 another user''s codes are untouched',
  (SELECT count(*) FROM user_recovery_codes WHERE user_id = pg_temp.u(9002)) = 1);

SELECT pg_temp.chk('V5 revoking again is a no-op returning zero',
  revoke_recovery_codes(pg_temp.u(9001)) = 0);

SELECT pg_temp.chk('V6 a revoked code can no longer be consumed',
  NOT consume_recovery_code(pg_temp.u(9001), 'revoke-code-2'));

-- Actor guard: a transaction acting for one user cannot revoke another's.
INSERT INTO user_recovery_codes(user_id, code_hash)
VALUES (pg_temp.u(9001), 'revoke-code-fresh');
SELECT set_config('app.user_id', pg_temp.u(9002)::text, true);
SELECT pg_temp.err('V7 actor mismatch is refused',
  $q$SELECT revoke_recovery_codes(pg_temp.u(9001))$q$,
  'only be revoked for the acting user');
SELECT pg_temp.chk('V8 the refused revocation deleted nothing',
  (SELECT count(*) FROM user_recovery_codes
    WHERE user_id = pg_temp.u(9001) AND code_hash = 'revoke-code-fresh') = 1);

SELECT set_config('app.user_id', pg_temp.u(9001)::text, true);
SELECT pg_temp.chk('V9 the acting user can revoke their own codes',
  revoke_recovery_codes(pg_temp.u(9001)) = 1);
SELECT set_config('app.user_id', '', true);

SELECT pg_temp.chk('V10 revoke_recovery_codes is SECURITY DEFINER with a pinned search_path',
  (SELECT prosecdef AND proconfig @> ARRAY['search_path=public, pg_temp']
     FROM pg_proc WHERE oid = 'revoke_recovery_codes(uuid)'::regprocedure));

-- ===================== F. function EXECUTE lockdown =====================
-- The API set: exactly these are executable by app_backend (seven from
-- 0004, plus delete_expired_file_uploads from 0005).
SELECT pg_temp.chk('F1 app_backend can execute the API function set',
  has_function_privilege('app_backend', 'store_is_open_now(uuid)', 'EXECUTE')
  AND has_function_privilege('app_backend', 'delivery_quote(uuid, geography)', 'EXECUTE')
  AND has_function_privilege('app_backend', 'available_orders_for_rider(uuid, integer)', 'EXECUTE')
  AND has_function_privilege('app_backend', 'create_rider_payout(uuid, character varying, character varying, uuid)', 'EXECUTE')
  AND has_function_privilege('app_backend', 'setting_num(text, numeric)', 'EXECUTE')
  AND has_function_privilege('app_backend', 'consume_recovery_code(uuid, text)', 'EXECUTE')
  AND has_function_privilege('app_backend', 'revoke_recovery_codes(uuid)', 'EXECUTE')
  -- 0005 (T3.02) joined the API set after this file was written.
  AND has_function_privilege('app_backend', 'delete_expired_file_uploads(timestamptz, integer)', 'EXECUTE'));

SELECT pg_temp.chk('F2 app_backend cannot execute the partition DDL helpers',
  NOT has_function_privilege('app_backend', 'ensure_rlh_partition(date)', 'EXECUTE')
  AND NOT has_function_privilege('app_backend', 'drop_old_rlh_partitions(integer)', 'EXECUTE'));

SELECT pg_temp.chk('F3 app_backend cannot execute the recompute helpers directly',
  NOT has_function_privilege('app_backend', 'recalc_order_subtotals(uuid[])', 'EXECUTE')
  AND NOT has_function_privilege('app_backend', 'recompute_payment_status(uuid)', 'EXECUTE'));

-- No schema-owned function is left executable by PUBLIC, and none outside
-- the API set is executable by app_backend. Scoped to functions owned by
-- the migration role so extension functions (PostGIS et al.) are excluded.
SELECT pg_temp.chk('F4 PUBLIC can execute no schema-owned function',
  (SELECT count(*) FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proowner = (SELECT oid FROM pg_roles WHERE rolname = current_user)
      AND has_function_privilege('public', p.oid, 'EXECUTE')) = 0);

SELECT pg_temp.chk('F5 app_backend can execute no schema-owned function outside the API set',
  (SELECT count(*) FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proowner = (SELECT oid FROM pg_roles WHERE rolname = current_user)
      AND has_function_privilege('app_backend', p.oid, 'EXECUTE')
      AND p.proname NOT IN ('store_is_open_now', 'delivery_quote',
                            'available_orders_for_rider', 'create_rider_payout',
                            'setting_num', 'consume_recovery_code',
                            'revoke_recovery_codes',
                            'delete_expired_file_uploads',
                            -- 0006 (T3.08): the threshold setter joins the API set.
                            'set_low_stock_threshold',
                            -- 0017 (T7.01): credential removal for
                            -- admin anonymisation joins the API set.
                            'revoke_user_credentials',
                            -- 0027-0029 (redesign Phase F): COD overdue,
                            -- commission resolution, flash-deal stock.
                            'rider_cod_overdue', 'resolve_rider_commission',
                            'claim_flash_deal_stock')) = 0);

-- The trigger functions that call the owner-only helpers run as the owner,
-- so order-item/payment writes by app_backend keep working (proved live by
-- hardening H1) even though the helpers themselves are locked down.
SELECT pg_temp.chk('F6 items/payment sync triggers are SECURITY DEFINER with pinned search_path',
  (SELECT count(*) FROM pg_proc
    WHERE oid IN ('items_sync_ins()'::regprocedure, 'items_sync_upd()'::regprocedure,
                  'items_sync_del()'::regprocedure, 'payments_sync_status()'::regprocedure)
      AND prosecdef
      AND proconfig @> ARRAY['search_path=public, pg_temp']) = 4);

-- ===================== report =====================
SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name
       || CASE WHEN ok OR detail = '' THEN '' ELSE '   <-- ' || detail END
  FROM pg_temp.results ORDER BY seq;
SELECT '----';
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed, ' || count(*) || ' total'
  FROM pg_temp.results;

ROLLBACK;
