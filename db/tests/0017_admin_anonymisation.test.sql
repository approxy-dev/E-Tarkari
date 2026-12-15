-- =====================================================================
-- E-Tarkari SQL tests for migration 0017 (admin anonymisation, T7.01).
--
-- Runs as the migration role against a database that already has
-- 0001-0017 applied. Everything runs inside a transaction that is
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

-- ===================== C. revoke_user_credentials =====================
INSERT INTO users(id, phone, full_name, role, status, email) VALUES
  (pg_temp.u(17001), '+9779800017001', 'Anon Admin', 'admin', 'active', 'anon-admin@example.com'),
  (pg_temp.u(17002), '+9779800017002', 'Anon Owner', 'store_owner', 'active', 'anon-owner@example.com'),
  (pg_temp.u(17003), '+9779800017003', 'Anon Bystander', 'customer', 'active', NULL);

INSERT INTO user_mfa(user_id, secret_enc, enabled_at)
VALUES (pg_temp.u(17002), decode(repeat('ab', 40), 'hex'), now());
INSERT INTO user_recovery_codes(user_id, code_hash, used_at)
SELECT pg_temp.u(17002), 'anon-code-' || n,
       CASE WHEN n = 1 THEN now() END
  FROM generate_series(1, 4) n;

-- A non-admin actor naming somebody else is refused, deleting nothing.
SELECT set_config('app.user_id', pg_temp.u(17003)::text, true);
SELECT pg_temp.err('C1 a non-admin actor cannot revoke another user''s credentials',
  $q$SELECT revoke_user_credentials(pg_temp.u(17002))$q$,
  'only be revoked for the acting user or by an admin');
SELECT pg_temp.chk('C2 the refused revocation deleted nothing',
  EXISTS (SELECT 1 FROM user_mfa WHERE user_id = pg_temp.u(17002))
  AND (SELECT count(*) FROM user_recovery_codes
        WHERE user_id = pg_temp.u(17002) AND used_at IS NULL) = 3);

-- The admin actor (the anonymisation path) removes MFA + unused codes.
SELECT set_config('app.user_id', pg_temp.u(17001)::text, true);
SELECT pg_temp.chk('C3 an admin actor removes MFA and unused codes, reporting counts',
  revoke_user_credentials(pg_temp.u(17002))
    = '{"mfaRemoved": true, "recoveryCodesRemoved": 3}'::jsonb);
SELECT pg_temp.chk('C4 the MFA row is gone and the spent code is kept as evidence',
  NOT EXISTS (SELECT 1 FROM user_mfa WHERE user_id = pg_temp.u(17002))
  AND (SELECT count(*) FROM user_recovery_codes
        WHERE user_id = pg_temp.u(17002) AND used_at IS NOT NULL) = 1
  AND (SELECT count(*) FROM user_recovery_codes
        WHERE user_id = pg_temp.u(17002) AND used_at IS NULL) = 0);
SELECT pg_temp.chk('C5 revoking again is a no-op reporting zeroes',
  revoke_user_credentials(pg_temp.u(17002))
    = '{"mfaRemoved": false, "recoveryCodesRemoved": 0}'::jsonb);

-- A suspended admin is not an admin actor.
UPDATE users SET status = 'suspended' WHERE id = pg_temp.u(17001);
INSERT INTO user_mfa(user_id, secret_enc, enabled_at)
VALUES (pg_temp.u(17002), decode(repeat('cd', 40), 'hex'), now());
SELECT pg_temp.err('C6 a suspended admin cannot revoke credentials',
  $q$SELECT revoke_user_credentials(pg_temp.u(17002))$q$,
  'only be revoked for the acting user or by an admin');
UPDATE users SET status = 'active' WHERE id = pg_temp.u(17001);

-- The user themselves, and the no-actor owner path, still work.
SELECT set_config('app.user_id', pg_temp.u(17002)::text, true);
SELECT pg_temp.chk('C7 the acting user can revoke their own credentials',
  (revoke_user_credentials(pg_temp.u(17002)) ->> 'mfaRemoved')::boolean);
SELECT set_config('app.user_id', '', true);
SELECT pg_temp.chk('C8 revoke_user_credentials is SECURITY DEFINER with a pinned search_path',
  (SELECT prosecdef AND proconfig @> ARRAY['search_path=public, pg_temp']
     FROM pg_proc WHERE oid = 'revoke_user_credentials(uuid)'::regprocedure));
SELECT pg_temp.chk('C9 app_backend can execute it and PUBLIC cannot',
  has_function_privilege('app_backend', 'revoke_user_credentials(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('public', 'revoke_user_credentials(uuid)', 'EXECUTE'));

-- ===================== A. audit-trigger redaction =====================
-- A status flip on a user with PII: the trigger row carries the
-- decision facts and none of name/email/phone/password.
UPDATE users SET password_hash = 'anon-hash', status = 'suspended'
 WHERE id = pg_temp.u(17002);
SELECT pg_temp.chk('A1 users.update audit payload redacts name, email, phone, password',
  EXISTS (
    SELECT 1 FROM audit_logs
     WHERE entity_type = 'users' AND entity_id = pg_temp.u(17002)
       AND action = 'users.update'
       AND NOT (old_data ?| ARRAY['full_name', 'email', 'phone', 'password_hash'])
       AND NOT (new_data ?| ARRAY['full_name', 'email', 'phone', 'password_hash'])
       AND new_data ->> 'status' = 'suspended'
       AND old_data ->> 'status' = 'active'
  ));
SELECT pg_temp.chk('A2 no audit payload anywhere carries the fixture phone or email',
  NOT EXISTS (
    SELECT 1 FROM audit_logs
     WHERE entity_id = pg_temp.u(17002)
       AND (old_data::text LIKE '%9800017002%' OR new_data::text LIKE '%9800017002%'
            OR old_data::text LIKE '%anon-owner@example.com%'
            OR new_data::text LIKE '%anon-owner@example.com%')
  ));

-- Store insert + close: contact/premises identifiers redacted,
-- business identity (name, slug, status) retained.
INSERT INTO stores(id, owner_id, name_en, name_ne, slug, phone, email,
                   address_text, registration_number, location, status)
VALUES (pg_temp.u(17101), pg_temp.u(17002), 'Anon Store', 'Anon Store',
        'anon-store-17001', '+9779800017101', 'anon-store@example.com',
        'Secret Lane 1', 'REG-17001',
        ST_SetSRID(ST_MakePoint(85.3123, 27.7154), 4326)::geography, 'approved');
UPDATE stores SET status = 'closed' WHERE id = pg_temp.u(17101);
SELECT pg_temp.chk('A3 stores audit payloads redact phone, email, address, registration, pin',
  (SELECT count(*) FROM audit_logs
    WHERE entity_type = 'stores' AND entity_id = pg_temp.u(17101)
      AND (COALESCE(old_data, '{}'::jsonb) ?| ARRAY['phone', 'email', 'address_text', 'registration_number', 'location']
           OR new_data ?| ARRAY['phone', 'email', 'address_text', 'registration_number', 'location'])) = 0
  AND EXISTS (
    SELECT 1 FROM audit_logs
     WHERE entity_type = 'stores' AND entity_id = pg_temp.u(17101)
       AND action = 'stores.update' AND new_data ->> 'status' = 'closed'
       AND new_data ->> 'slug' = 'anon-store-17001'
  ));

-- Rider insert + KYC flip: identity, address, pins and plate redacted.
INSERT INTO users(id, phone, full_name, role, status)
VALUES (pg_temp.u(17004), '+9779800017004', 'Anon Rider', 'rider', 'active');
INSERT INTO riders(id, user_id, address_text, home_location,
                   citizenship_no_enc, citizenship_no_hash,
                   license_no_enc, license_no_hash, license_expiry,
                   vehicle_type, vehicle_number, kyc_status)
VALUES (pg_temp.u(17102), pg_temp.u(17004), 'Hidden Home 2',
        ST_SetSRID(ST_MakePoint(80.59, 28.69), 4326)::geography,
        decode(repeat('01', 32), 'hex'), decode(repeat('02', 32), 'hex'),
        decode(repeat('03', 32), 'hex'), decode(repeat('04', 32), 'hex'),
        current_date + 365, 'motorcycle', 'ANON-17001', 'pending');
UPDATE riders SET kyc_status = 'expired' WHERE id = pg_temp.u(17102);
SELECT pg_temp.chk('A4 riders audit payloads redact identity, address, pins and plate',
  (SELECT count(*) FROM audit_logs
    WHERE entity_type = 'riders' AND entity_id = pg_temp.u(17102)
      AND (COALESCE(old_data, '{}'::jsonb) ?| ARRAY['citizenship_no_enc', 'citizenship_no_hash',
              'license_no_enc', 'license_no_hash', 'address_text',
              'home_location', 'current_location', 'vehicle_number']
           OR new_data ?| ARRAY['citizenship_no_enc', 'citizenship_no_hash',
              'license_no_enc', 'license_no_hash', 'address_text',
              'home_location', 'current_location', 'vehicle_number'])) = 0
  AND EXISTS (
    SELECT 1 FROM audit_logs
     WHERE entity_type = 'riders' AND entity_id = pg_temp.u(17102)
       AND action = 'riders.update' AND new_data ->> 'kyc_status' = 'expired'
  ));

-- ===================== report =====================
SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name
       || CASE WHEN ok OR detail = '' THEN '' ELSE '   <-- ' || detail END
  FROM pg_temp.results ORDER BY seq;
SELECT '----';
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed, ' || count(*) || ' total'
  FROM pg_temp.results;

ROLLBACK;
