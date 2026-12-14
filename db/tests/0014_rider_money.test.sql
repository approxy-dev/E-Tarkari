-- =====================================================================
-- E-Tarkari SQL tests for migration 0014 (rider money, T6.08).
--
-- Runs as the migration role against a database that already has
-- 0001-0014 applied. Everything runs inside a transaction that is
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

-- The idempotency key exists, scoped to the rider by a partial
-- unique index (NULL keys — remittances, ops rows — never collide).
SELECT pg_temp.chk('M1 idempotency_key column on rider_payouts',
  EXISTS (SELECT 1 FROM information_schema.columns
           WHERE table_name = 'rider_payouts'
             AND column_name = 'idempotency_key'
             AND data_type = 'character varying' AND is_nullable = 'YES'));
SELECT pg_temp.chk('M2 uq_rider_payout_idempotency is partial on the key',
  EXISTS (SELECT 1 FROM pg_indexes
           WHERE indexname = 'uq_rider_payout_idempotency'
             AND tablename = 'rider_payouts'
             AND indexdef LIKE '%rider_id%'
             AND indexdef LIKE '%idempotency_key IS NOT NULL%'));

-- account_ref holds AES-GCM ciphertext (base64) now, wider than
-- the plaintext VARCHAR(100) it was.
SELECT pg_temp.chk('M3 account_ref widened for ciphertext',
  EXISTS (SELECT 1 FROM information_schema.columns
           WHERE table_name = 'rider_payouts'
             AND column_name = 'account_ref'
             AND character_maximum_length >= 512));

-- The method allowlist and the non-blank key CHECK exist and are
-- validated against existing rows.
SELECT pg_temp.chk('M4 method + idempotency CHECKs present and validated',
  (SELECT count(*) FROM pg_constraint
    WHERE conname IN ('chk_rider_payout_method',
                      'chk_rider_payout_idempotency_key')
      AND convalidated) = 2);

-- The queue index walks (status, requested_at, id).
SELECT pg_temp.chk('M5 idx_rider_payouts_status_requested exists',
  EXISTS (SELECT 1 FROM pg_indexes
           WHERE indexname = 'idx_rider_payouts_status_requested'
             AND tablename = 'rider_payouts'));

-- The guard carries the remittance bound beside 0001's positive
-- bound and paid-matches-linked rule.
SELECT pg_temp.chk('M6 guard_rider_payout bounds remittances',
  (SELECT pg_get_functiondef(oid) LIKE '%cod remittance % exceeds the COD cash outstanding%'
     FROM pg_proc WHERE proname = 'guard_rider_payout'));
SELECT pg_temp.chk('M7 guard_rider_payout keeps the 0001 bounds',
  (SELECT pg_get_functiondef(oid) LIKE '%exceeds the available balance%'
      AND pg_get_functiondef(oid) LIKE '%does not match the earnings linked to it%'
     FROM pg_proc WHERE proname = 'guard_rider_payout'));

-- The audit triggers redact account_ref and idempotency_key: the
-- snapshot must never carry either.
SELECT pg_temp.chk('M8 payout audit triggers redact account_ref + key',
  (SELECT count(*) FROM pg_trigger
    WHERE tgrelid = 'rider_payouts'::regclass
      AND tgname IN ('trg_audit_rider_payouts_i', 'trg_audit_rider_payouts_u')
      AND pg_get_triggerdef(oid) LIKE '%account_ref,idempotency_key%') = 2);

-- The atomic-work triggers money relies on are still armed: the
-- guard, the earnings sync (paid marks paid, reject releases).
SELECT pg_temp.chk('M9 payout guard + earnings-sync triggers armed',
  (SELECT count(*) FROM pg_trigger
    WHERE tgrelid = 'rider_payouts'::regclass
      AND tgname IN ('trg_rider_payout_guard', 'trg_payout_earnings')
      AND NOT tgisinternal) = 2);

-- ===================== report =====================
SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name
       || CASE WHEN ok OR detail = '' THEN '' ELSE '   <-- ' || detail END
  FROM pg_temp.results ORDER BY seq;
SELECT '----';
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed, ' || count(*) || ' total'
  FROM pg_temp.results;

ROLLBACK;
