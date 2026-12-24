-- 0034 WhatsApp OTP channel (dormant)
-- Runs on a migrated + demo-seeded DB (db:verify order); rolled back.
\set ON_ERROR_STOP off
\pset tuples_only on
\pset format unaligned
SET client_min_messages = warning;

CREATE TEMP TABLE results(seq serial, name text, ok boolean, detail text);

CREATE FUNCTION pg_temp.chk(p_name text, p_ok boolean, p_detail text DEFAULT '') RETURNS void AS $$
BEGIN INSERT INTO pg_temp.results(name, ok, detail) VALUES (p_name, COALESCE(p_ok, false), p_detail); END $$ LANGUAGE plpgsql;

CREATE FUNCTION pg_temp.err(p_name text, p_sql text, p_match text) RETURNS void AS $$
BEGIN
  BEGIN EXECUTE p_sql;
    INSERT INTO pg_temp.results(name, ok, detail) VALUES (p_name, false, 'NO ERROR (expected /' || p_match || '/)');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO pg_temp.results(name, ok, detail)
    VALUES (p_name, SQLERRM ILIKE '%' || p_match || '%', SQLERRM);
  END;
END $$ LANGUAGE plpgsql;

BEGIN;

-- WhatsApp OTP rows address a phone, never an email.
INSERT INTO otp_codes(phone, email, channel, purpose, code_hash, expires_at)
VALUES ('+9779800033402', NULL, 'whatsapp', 'login', 'hash', now() + interval '5 minutes');
SELECT pg_temp.chk('W1 whatsapp otp row accepted for a phone',
  EXISTS (SELECT 1 FROM otp_codes WHERE channel = 'whatsapp' AND phone = '+9779800033402'));

SELECT pg_temp.err('W2 whatsapp otp row with an email refused',
  $q$INSERT INTO otp_codes(phone, email, channel, purpose, code_hash, expires_at)
     VALUES (NULL, 'wa@example.com', 'whatsapp', 'login', 'hash', now() + interval '5 minutes')$q$,
  'chk_otp_identifier');

SELECT pg_temp.err('W3 whatsapp otp row without a phone refused',
  $q$INSERT INTO otp_codes(phone, email, channel, purpose, code_hash, expires_at)
     VALUES (NULL, NULL, 'whatsapp', 'login', 'hash', now() + interval '5 minutes')$q$,
  'chk_otp_identifier');

SELECT pg_temp.err('W4 unknown otp channel refused',
  $q$INSERT INTO otp_codes(phone, channel, purpose, code_hash, expires_at)
     VALUES ('+9779800033402', 'telegram', 'login', 'hash', now() + interval '5 minutes')$q$,
  'otp_codes_channel_check');

-- Registration always collects the phone: users.phone stays NOT NULL.
SELECT pg_temp.chk('W5 users.phone is still NOT NULL',
  (SELECT is_nullable = 'NO' FROM information_schema.columns
    WHERE table_name = 'users' AND column_name = 'phone'));

SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name
       || CASE WHEN ok OR detail = '' THEN '' ELSE '   <-- ' || detail END
  FROM pg_temp.results ORDER BY seq;
SELECT '----';
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed, ' || count(*) || ' total'
  FROM pg_temp.results;
ROLLBACK;
