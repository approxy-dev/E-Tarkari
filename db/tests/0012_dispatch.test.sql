-- =====================================================================
-- E-Tarkari SQL tests for migration 0012 (dispatch, T6.04).
--
-- Runs as the migration role against a database that already has
-- 0001-0012 applied. Everything runs inside a transaction that is
-- rolled back, so this file leaves nothing behind — including the
-- tuned value it writes to prove the seed upsert is idempotent.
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

-- The setting exists, is a JSON number inside the API's accepted
-- bounds (100..50000 — the dispatch helper falls back to 5000
-- outside them), and carries its operator description. The exact
-- value is not asserted: an admin may have tuned it on a
-- long-lived database, and the seed must not have reset that.
SELECT pg_temp.chk('D1 dispatch_radius_m seeded as a bounded number',
  EXISTS (SELECT 1 FROM platform_settings
           WHERE key = 'dispatch_radius_m'
             AND jsonb_typeof(value) = 'number'
             AND (value #>> '{}')::numeric BETWEEN 100 AND 50000
             AND description IS NOT NULL AND description <> ''));

-- Idempotent seed: tuning the value, then re-running the
-- migration's upsert verbatim, keeps the tuned value
-- (ON CONFLICT DO NOTHING).
UPDATE platform_settings SET value = '7500' WHERE key = 'dispatch_radius_m';
INSERT INTO platform_settings (key, value, description) VALUES
  ('dispatch_radius_m', '5000',
   'Metres from the store within which online KYC riders are offered a ready order (push dispatch)')
ON CONFLICT (key) DO NOTHING;
SELECT pg_temp.chk('D2 re-seeding does not reset an admin-tuned radius',
  (SELECT (value #>> '{}')::numeric FROM platform_settings
    WHERE key = 'dispatch_radius_m') = 7500);

-- The expiry-scan index exists and is partial on offered, so the
-- 15-second job never scans accepted/rejected/expired history.
SELECT pg_temp.chk('D3 idx_assign_offered_expiry is partial on offered',
  EXISTS (SELECT 1 FROM pg_indexes
           WHERE indexname = 'idx_assign_offered_expiry'
             AND tablename = 'rider_assignments'
             AND indexdef LIKE '%expires_at%'
             AND indexdef LIKE '%WHERE%status%offered%'));

-- The atomic-work guards dispatch relies on are the 0001 ones,
-- still armed: both triggers on rider_assignments and the two
-- partial uniques that make a second winner / a duplicate open
-- offer impossible.
SELECT pg_temp.chk('D4 assignment guard + accept triggers armed',
  (SELECT count(*) FROM pg_trigger
    WHERE tgrelid = 'rider_assignments'::regclass
      AND tgname IN ('trg_assignment_guard', 'trg_assignment_accept')
      AND NOT tgisinternal) = 2);
SELECT pg_temp.chk('D5 one-accepted and one-open-offer uniques present',
  (SELECT count(*) FROM pg_indexes
    WHERE tablename = 'rider_assignments'
      AND indexname IN ('uq_one_accepted_rider', 'uq_one_open_offer')) = 2);

-- ===================== report =====================
SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name
       || CASE WHEN ok OR detail = '' THEN '' ELSE '   <-- ' || detail END
  FROM pg_temp.results ORDER BY seq;
SELECT '----';
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed, ' || count(*) || ' total'
  FROM pg_temp.results;

ROLLBACK;
