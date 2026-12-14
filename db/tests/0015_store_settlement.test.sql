-- =====================================================================
-- E-Tarkari SQL tests for migration 0015 (store settlement, T6.09).
--
-- Runs as the migration role against a database that already has
-- 0001-0015 applied. Everything runs inside a transaction that is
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

-- The create note, failure reason and idempotency key exist; the
-- key is scoped to the store by a partial unique index (NULL keys
-- — ops rows — never collide).
SELECT pg_temp.chk('S1 note/failure_reason/idempotency_key columns on store_payouts',
  (SELECT count(*) FROM information_schema.columns
    WHERE table_name = 'store_payouts'
      AND column_name IN ('note', 'failure_reason', 'idempotency_key')
      AND data_type = 'character varying' AND is_nullable = 'YES') = 3);
SELECT pg_temp.chk('S2 uq_store_payout_idempotency is partial on the key',
  EXISTS (SELECT 1 FROM pg_indexes
           WHERE indexname = 'uq_store_payout_idempotency'
             AND tablename = 'store_payouts'
             AND indexdef LIKE '%store_id%'
             AND indexdef LIKE '%idempotency_key IS NOT NULL%'));
SELECT pg_temp.chk('S3 non-blank key CHECK present and validated',
  EXISTS (SELECT 1 FROM pg_constraint
           WHERE conname = 'chk_store_payout_idempotency_key' AND convalidated));

-- One ACTIVE item per order: released_at exists, the 0001 column
-- UNIQUE is gone, and the partial unique holds the rule instead.
SELECT pg_temp.chk('S4 released_at column on store_payout_items',
  EXISTS (SELECT 1 FROM information_schema.columns
           WHERE table_name = 'store_payout_items'
             AND column_name = 'released_at'
             AND data_type = 'timestamp with time zone'
             AND is_nullable = 'YES'));
SELECT pg_temp.chk('S5 uq_store_payout_item_order_active is partial on released_at',
  EXISTS (SELECT 1 FROM pg_indexes
           WHERE indexname = 'uq_store_payout_item_order_active'
             AND tablename = 'store_payout_items'
             AND indexdef LIKE '%released_at IS NULL%')
  AND NOT EXISTS (SELECT 1 FROM pg_constraint
                   WHERE conname = 'store_payout_items_order_id_key'));

-- The view ignores released items: is_settled joins on
-- released_at IS NULL.
SELECT pg_temp.chk('S6 v_order_settlement ignores released items',
  (SELECT pg_get_viewdef('v_order_settlement'::regclass)
          LIKE '%released_at IS NULL%'));

-- The queue/store list indexes exist.
SELECT pg_temp.chk('S7 settlement list indexes exist',
  (SELECT count(*) FROM pg_indexes
    WHERE tablename = 'store_payouts'
      AND indexname IN ('idx_store_payouts_status_created',
                        'idx_store_payouts_store_created')) = 2);

-- The item guard: snapshot amounts immutable, release only from a
-- failed payout.
SELECT pg_temp.chk('S8 item update guard armed with both refusals',
  EXISTS (SELECT 1 FROM pg_trigger
           WHERE tgrelid = 'store_payout_items'::regclass
             AND tgname = 'trg_payout_item_update_guard'
             AND NOT tgisinternal)
  AND (SELECT pg_get_functiondef(oid)
              LIKE '%store payout item amounts are immutable%'
              AND pg_get_functiondef(oid)
              LIKE '%can only be released from a failed payout%'
         FROM pg_proc WHERE proname = 'guard_store_payout_item_update'));

-- The derive-net trigger carries the completed state machine
-- beside 0001's net derivation.
SELECT pg_temp.chk('S9 derive-net refuses terminal edits and bad transitions',
  (SELECT pg_get_functiondef(oid) LIKE '%store payouts are immutable%'
          AND pg_get_functiondef(oid)
              LIKE '%invalid store payout transition%'
          AND pg_get_functiondef(oid) LIKE '%net_amount :=%'
     FROM pg_proc WHERE proname = 'store_payouts_derive_net'));

-- The audit triggers redact the idempotency key.
SELECT pg_temp.chk('S10 settlement audit triggers redact idempotency_key',
  (SELECT count(*) FROM pg_trigger
    WHERE tgrelid = 'store_payouts'::regclass
      AND tgname IN ('trg_audit_store_payouts_i', 'trg_audit_store_payouts_u')
      AND pg_get_triggerdef(oid) LIKE '%idempotency_key%') = 2);

-- The 0001 machinery settlement relies on is still armed: item
-- fill (snapshot copy), totals sync, item delete guard.
SELECT pg_temp.chk('S11 fill/sync/delete-guard triggers armed',
  (SELECT count(*) FROM pg_trigger
    WHERE tgrelid = 'store_payout_items'::regclass
      AND tgname IN ('trg_payout_item_fill', 'trg_payout_items_sync',
                     'trg_payout_item_delete')
      AND NOT tgisinternal) = 3);

-- ===================== report =====================
SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name
       || CASE WHEN ok OR detail = '' THEN '' ELSE '   <-- ' || detail END
  FROM pg_temp.results ORDER BY seq;
SELECT '----';
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed, ' || count(*) || ' total'
  FROM pg_temp.results;

ROLLBACK;
