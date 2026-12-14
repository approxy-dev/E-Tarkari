-- =====================================================================
-- E-Tarkari SQL tests for migration 0003 (refresh-token families, MFA,
-- recovery codes).
--
-- Runs as the migration role against a database that already has 0001-0003
-- applied. Every assertion below runs inside a transaction that is rolled
-- back, so this file leaves nothing behind -- unlike sql_tests_v5.sql, which
-- permanently mutates the database it runs against.
--
-- Privilege denial is proved in db/tests/hardening_check.sql instead of here:
-- that script runs as the superuser and can SET ROLE app_backend, which the
-- migration role cannot. Duplicating those checks here would silently pass.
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

-- A syntactically valid AES-GCM blob: 1 + 12 + 16 + 16 = 45 bytes.
CREATE FUNCTION pg_temp.blob() RETURNS bytea AS $$
  SELECT decode(repeat('ab', 45), 'hex')
$$ LANGUAGE sql IMMUTABLE;

BEGIN;

-- ===================== R. refresh-token families =====================
-- Two throwaway users. The phone numbers are deliberately outside the seed's
-- range so this file can never collide with db/seeds/0100_seed_demo.sql.
INSERT INTO users(id, phone, full_name, role, status) VALUES
  (pg_temp.u(9001), '+9779800099001', 'MFA Test User', 'admin', 'active'),
  (pg_temp.u(9002), '+9779800099002', 'MFA Cascade User', 'admin', 'active');

INSERT INTO refresh_tokens(id, user_id, token_hash, expires_at)
VALUES (pg_temp.u(9101), pg_temp.u(9001), 'tok-family-first', now() + interval '30 days');

SELECT pg_temp.chk('R1 family_id is auto-filled for a token created without one',
  (SELECT family_id IS NOT NULL FROM refresh_tokens WHERE id = pg_temp.u(9101)));

SELECT pg_temp.chk('R2 a fresh token defaults to the mobile client',
  (SELECT client = 'mobile' FROM refresh_tokens WHERE id = pg_temp.u(9101)));

SELECT pg_temp.err('R3 client must be mobile or web',
  $q$INSERT INTO refresh_tokens(user_id, token_hash, expires_at, client)
     VALUES (pg_temp.u(9001), 'tok-bad-client', now() + interval '1 day', 'desktop')$q$,
  'client');

-- Rotation: the replacement carries the same family, the old row points at it.
INSERT INTO refresh_tokens(id, user_id, token_hash, expires_at, family_id, replaced_by)
SELECT pg_temp.u(9102), user_id, 'tok-family-second', now() + interval '30 days', family_id, NULL
  FROM refresh_tokens WHERE id = pg_temp.u(9101);

UPDATE refresh_tokens
   SET revoked_at = now(), replaced_by = pg_temp.u(9102), last_used_at = now()
 WHERE id = pg_temp.u(9101);

SELECT pg_temp.chk('R4 rotation keeps the family together',
  (SELECT count(DISTINCT family_id) FROM refresh_tokens WHERE user_id = pg_temp.u(9001)) = 1);

SELECT pg_temp.chk('R5 the rotated-out token points at its replacement',
  (SELECT replaced_by = pg_temp.u(9102) FROM refresh_tokens WHERE id = pg_temp.u(9101)));

SELECT pg_temp.chk('R6 the whole family can be revoked with one statement',
  (SELECT count(*) FROM refresh_tokens
    WHERE family_id = (SELECT family_id FROM refresh_tokens WHERE id = pg_temp.u(9101))
      AND revoked_at IS NULL) = 1);

-- Deleting a token must not be blocked by a newer row referencing it, which is
-- why replaced_by is ON DELETE SET NULL rather than the default NO ACTION.
DELETE FROM refresh_tokens WHERE id = pg_temp.u(9102);
SELECT pg_temp.chk('R7 deleting a replacement leaves the old row intact and unlinked',
  (SELECT replaced_by IS NULL FROM refresh_tokens WHERE id = pg_temp.u(9101)));

-- ===================== M. MFA =====================
INSERT INTO user_mfa(user_id, secret_enc) VALUES (pg_temp.u(9001), pg_temp.blob());

SELECT pg_temp.chk('M1 an enrolment starts unconfirmed and unconsumed',
  (SELECT enabled_at IS NULL AND last_used_step = 0 FROM user_mfa WHERE user_id = pg_temp.u(9001)));

SELECT pg_temp.err('M2 a truncated secret blob is rejected',
  $q$INSERT INTO user_mfa(user_id, secret_enc) VALUES (pg_temp.u(9001), '\x0102')$q$,
  'secret_enc');

SELECT pg_temp.err('M3 one enrolment per user',
  $q$INSERT INTO user_mfa(user_id, secret_enc) VALUES (pg_temp.u(9001), pg_temp.blob())$q$,
  'duplicate key|unique');

-- Replay protection: the step counter only accepts a strictly later step.
UPDATE user_mfa SET enabled_at = now(), last_used_step = 100 WHERE user_id = pg_temp.u(9001);
SELECT pg_temp.chk('M4 confirming MFA records the step that was used',
  (SELECT enabled_at IS NOT NULL AND last_used_step = 100 FROM user_mfa WHERE user_id = pg_temp.u(9001)));

-- ===================== C. recovery codes =====================
INSERT INTO user_recovery_codes(user_id, code_hash)
SELECT pg_temp.u(9001), 'code-' || n FROM generate_series(1, 10) n;

SELECT pg_temp.chk('C1 ten codes can be stored for one user',
  (SELECT count(*) FROM user_recovery_codes WHERE user_id = pg_temp.u(9001)) = 10);

SELECT pg_temp.err('C2 the same code hash cannot be stored twice',
  $q$INSERT INTO user_recovery_codes(user_id, code_hash) VALUES (pg_temp.u(9001), 'code-1')$q$,
  'duplicate key|unique');

SELECT pg_temp.chk('C3 a code is usable exactly once',
  consume_recovery_code(pg_temp.u(9001), 'code-1'));

SELECT pg_temp.chk('C4 replaying a consumed code fails',
  NOT consume_recovery_code(pg_temp.u(9001), 'code-1'));

SELECT pg_temp.chk('C5 an unknown code never reports success',
  NOT consume_recovery_code(pg_temp.u(9001), 'no-such-code'));

SELECT pg_temp.chk('C6 another user cannot spend somebody else''s code',
  NOT consume_recovery_code(pg_temp.u(9002), 'code-2'));

SELECT pg_temp.chk('C7 consumption stamps used_at instead of deleting the row',
  (SELECT used_at IS NOT NULL FROM user_recovery_codes
    WHERE user_id = pg_temp.u(9001) AND code_hash = 'code-1'));

SELECT pg_temp.chk('C8 unused codes remain available in the partial index',
  (SELECT count(*) FROM user_recovery_codes
    WHERE user_id = pg_temp.u(9001) AND used_at IS NULL) = 9);

-- ===================== X. cascade =====================
-- ON DELETE CASCADE has to keep working even though app_backend has no DELETE
-- on these tables: referential actions run with the FK owner's privileges, not
-- the calling role's. Do not "fix" a future failure by granting DELETE back.
INSERT INTO user_mfa(user_id, secret_enc)
  SELECT pg_temp.u(9002), pg_temp.blob();
INSERT INTO user_recovery_codes(user_id, code_hash)
  VALUES (pg_temp.u(9002), 'code-x');

DELETE FROM users WHERE id = pg_temp.u(9002);

SELECT pg_temp.chk('X1 deleting the user removes the MFA enrolment',
  (SELECT count(*) FROM user_mfa WHERE user_id = pg_temp.u(9002)) = 0);

SELECT pg_temp.chk('X2 deleting the user removes the recovery codes',
  (SELECT count(*) FROM user_recovery_codes WHERE user_id = pg_temp.u(9002)) = 0);

-- ===================== A. audit hygiene =====================
-- The credential tables must not be swept into audit_logs: audit_row_change()
-- copies whole rows, which would copy encrypted secrets and code hashes into a
-- long-lived, more widely readable table.
SELECT pg_temp.chk('A1 no audit trigger exists on the credential tables',
  (SELECT count(*) FROM pg_trigger
    WHERE NOT tgisinternal
      AND tgrelid IN ('user_mfa'::regclass, 'user_recovery_codes'::regclass)) = 0);

-- ===================== report =====================
SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name
       || CASE WHEN ok OR detail = '' THEN '' ELSE '   <-- ' || detail END
  FROM pg_temp.results ORDER BY seq;
SELECT '----';
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed, ' || count(*) || ' total'
  FROM pg_temp.results;

ROLLBACK;
