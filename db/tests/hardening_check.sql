-- =====================================================================
-- Deploy-time hardening check (Table_05 section 14).  Run as the DB owner on a SEEDED scratch db:
--   psql -d etarkari -f hardening_check.sql
-- It creates a NOLOGIN app_backend, applies the grants, runs a real order flow AS that role,
-- and proves it cannot touch ledgers / stock / wallet balances directly.
-- =====================================================================
\set ON_ERROR_STOP off
\pset tuples_only on
\pset format unaligned
SET client_min_messages = warning;
-- The runtime role is provisioned by `pnpm db:up` (migration 0002 locks it down).
-- Create it only if it is genuinely missing: dropping it here would destroy the
-- real login role on a provisioned database.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_backend') THEN
    CREATE ROLE app_backend NOLOGIN;
  END IF;
END $$;
GRANT USAGE ON SCHEMA public TO app_backend;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_backend;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_backend;
REVOKE UPDATE, DELETE ON audit_logs, inventory_movements, order_status_history, wallet_transactions FROM app_backend;
REVOKE INSERT, UPDATE, DELETE ON inventory FROM app_backend;
REVOKE INSERT, UPDATE, DELETE ON wallets FROM app_backend;
REVOKE DELETE ON rider_earnings, rider_payouts, store_payouts, store_payout_items FROM app_backend;
-- 0003: keep this list in lockstep with db/migrations/0003_auth_additions.sql.
REVOKE UPDATE, DELETE ON user_recovery_codes FROM app_backend;
REVOKE DELETE ON user_mfa FROM app_backend;
-- 0005: keep this list in lockstep with db/migrations/0005_file_uploads.sql.
REVOKE INSERT, UPDATE, DELETE ON file_uploads FROM app_backend;
GRANT INSERT (id, owner_user_id, purpose, storage_key, content_type, size_bytes, expires_at)
  ON file_uploads TO app_backend;
GRANT UPDATE (status, confirmed_at) ON file_uploads TO app_backend;
-- 0019: keep this in lockstep with db/migrations/0019_notification_core.sql.
-- 0025-0029 (redesign Phase F): keep in lockstep with those migrations.
REVOKE DELETE ON rider_registration_drafts, rider_registration_documents,
  package_reservations, cod_deposits, commission_rules, flash_deals,
  search_synonyms FROM app_backend;
REVOKE UPDATE, DELETE ON package_claim_audit FROM app_backend;
REVOKE UPDATE ON notifications FROM app_backend;
GRANT UPDATE (status, attempts, last_error, next_attempt_at, sent_at, read_at)
  ON notifications TO app_backend;

CREATE FUNCTION public.hc_denied(p_label text, p_stmt text) RETURNS text AS $$
BEGIN
  BEGIN EXECUTE p_stmt; RETURN 'FAIL ' || p_label || ' (statement succeeded)';
  EXCEPTION WHEN insufficient_privilege THEN RETURN 'PASS ' || p_label;
            WHEN OTHERS THEN RETURN 'PASS ' || p_label || ' (blocked: ' || SQLERRM || ')'; END;
END $$ LANGUAGE plpgsql;
GRANT EXECUTE ON FUNCTION public.hc_denied(text, text) TO app_backend;

SET ROLE app_backend;
SELECT set_config('app.user_id', '00000000-0000-4000-8000-000000000011', false);
-- No BEGIN/COMMIT here: the runner (`pnpm hardening`) supplies the transaction
-- and rolls it back, so the checks leave no order, wallet balance or grant
-- behind. Committing inside the file would defeat that and make a second run
-- fail on the fixed order id below.
INSERT INTO orders(id, store_id, customer_id, recipient_name, recipient_phone, delivery_address_text, delivery_location)
VALUES ('00000000-0000-4000-8000-00000000e001', '00000000-0000-4000-8000-000000001001', '00000000-0000-4000-8000-000000000011',
        'R', '+9779810000011', 'x', ST_SetSRID(ST_MakePoint(85.3200, 27.7170), 4326)::geography);
INSERT INTO order_items(order_id, variant_id, quantity) VALUES
 ('00000000-0000-4000-8000-00000000e001', '00000000-0000-4000-8000-000000003001', 2),
 ('00000000-0000-4000-8000-00000000e001', '00000000-0000-4000-8000-000000003008', 1);
UPDATE orders SET status = 'accepted'  WHERE id = '00000000-0000-4000-8000-00000000e001';
UPDATE orders SET status = 'preparing' WHERE id = '00000000-0000-4000-8000-00000000e001';
UPDATE order_items SET quantity_fulfilled = quantity WHERE order_id = '00000000-0000-4000-8000-00000000e001';
UPDATE orders SET status = 'ready_for_pickup' WHERE id = '00000000-0000-4000-8000-00000000e001';
INSERT INTO rider_assignments(order_id, rider_id) VALUES ('00000000-0000-4000-8000-00000000e001', '00000000-0000-4000-8000-000000000121');
UPDATE rider_assignments SET status = 'accepted' WHERE order_id = '00000000-0000-4000-8000-00000000e001';
UPDATE orders SET status = 'picked_up' WHERE id = '00000000-0000-4000-8000-00000000e001';
UPDATE orders SET status = 'delivered' WHERE id = '00000000-0000-4000-8000-00000000e001';
-- Capture the seeded balance first: the assertion below is about the *delta*
-- the ledger trigger applies, not about an absolute number that depends on
-- whatever the seed happens to insert.
SELECT COALESCE((SELECT balance FROM wallets WHERE user_id = '00000000-0000-4000-8000-000000000011'), 0) AS wallet_before \gset
INSERT INTO wallet_transactions(user_id, amount, reason) VALUES ('00000000-0000-4000-8000-000000000011', 50, 'topup');
SELECT CASE WHEN (SELECT status = 'delivered' AND store_net_amount = 396 AND payment_status = 'paid' FROM orders WHERE id = '00000000-0000-4000-8000-00000000e001')
            THEN 'PASS' ELSE 'FAIL' END || ' H1 full order flow works as the restricted role (stock, COD, earnings, audit via SECURITY DEFINER triggers)';
SELECT CASE WHEN (SELECT balance FROM wallets WHERE user_id = '00000000-0000-4000-8000-000000000011') = :wallet_before::numeric + 50
            THEN 'PASS' ELSE 'FAIL' END || ' H2 wallet credited through the ledger trigger';
SELECT public.hc_denied('H3 inventory cannot be edited directly',        $q$UPDATE inventory SET quantity_on_hand = 99999$q$);
SELECT public.hc_denied('H4 inventory rows cannot be inserted directly', $q$INSERT INTO inventory(product_id) VALUES ('00000000-0000-4000-8000-000000002001')$q$);
SELECT public.hc_denied('H5 stock ledger cannot be deleted',             $q$DELETE FROM inventory_movements$q$);
SELECT public.hc_denied('H6 audit log cannot be edited',                 $q$UPDATE audit_logs SET action = 'x'$q$);
SELECT public.hc_denied('H7 audit log cannot be deleted',                $q$DELETE FROM audit_logs$q$);
SELECT public.hc_denied('H8 wallet ledger cannot be edited',             $q$UPDATE wallet_transactions SET amount = 1$q$);
SELECT public.hc_denied('H9 wallet balance cannot be set directly',      $q$UPDATE wallets SET balance = 1000000$q$);
SELECT public.hc_denied('H10 delivered order money is frozen',           $q$UPDATE orders SET rider_fee = 500 WHERE id = '00000000-0000-4000-8000-00000000e001'$q$);
SELECT public.hc_denied('H11 earnings cannot be deleted',                $q$DELETE FROM rider_earnings$q$);
-- Phase 2 (0003): MFA and recovery-code tables are closed to the same standard.
SELECT public.hc_denied('H12 MFA secrets cannot be deleted',          $q$DELETE FROM user_mfa$q$);
SELECT public.hc_denied('H13 recovery codes cannot be rewritten',      $q$UPDATE user_recovery_codes SET used_at = NULL$q$);
SELECT public.hc_denied('H14 recovery codes cannot be deleted',        $q$DELETE FROM user_recovery_codes$q$);
-- Phase 3 T3.01 (0004): function EXECUTE lockdown. The four owner-only
-- callable functions must refuse app_backend outright (each statement below
-- would succeed if EXECUTE were still granted); H1 above proves the
-- trigger-internal path into recalc/recompute still works.
SELECT public.hc_denied('H15 partition creation is owner-only',        $q$SELECT ensure_rlh_partition((now() + interval '6 months')::date)$q$);
SELECT public.hc_denied('H16 partition retention is owner-only',       $q$SELECT drop_old_rlh_partitions(3)$q$);
SELECT public.hc_denied('H17 order subtotal recalc is not directly callable', $q$SELECT recalc_order_subtotals(ARRAY[]::uuid[])$q$);
SELECT public.hc_denied('H18 payment-status recompute is not directly callable', $q$SELECT recompute_payment_status('00000000-0000-4000-8000-00000000e001')$q$);
SELECT CASE WHEN has_function_privilege('app_backend', 'store_is_open_now(uuid)', 'EXECUTE')
             AND has_function_privilege('app_backend', 'delivery_quote(uuid, geography)', 'EXECUTE')
             AND has_function_privilege('app_backend', 'available_orders_for_rider(uuid, integer)', 'EXECUTE')
             AND has_function_privilege('app_backend', 'create_rider_payout(uuid, character varying, character varying, uuid)', 'EXECUTE')
             AND has_function_privilege('app_backend', 'setting_num(text, numeric)', 'EXECUTE')
             AND has_function_privilege('app_backend', 'consume_recovery_code(uuid, text)', 'EXECUTE')
             AND has_function_privilege('app_backend', 'revoke_recovery_codes(uuid)', 'EXECUTE')
             AND has_function_privilege('app_backend', 'delete_expired_file_uploads(timestamptz, integer)', 'EXECUTE')
             AND has_function_privilege('app_backend', 'set_low_stock_threshold(uuid, uuid, numeric)', 'EXECUTE')
            THEN 'PASS' ELSE 'FAIL' END || ' H19 the API function set stays executable by app_backend';
SELECT CASE WHEN NOT has_function_privilege('public', 'ensure_rlh_partition(date)', 'EXECUTE')
             AND NOT has_function_privilege('public', 'recalc_order_subtotals(uuid[])', 'EXECUTE')
             AND NOT has_function_privilege('public', 'revoke_recovery_codes(uuid)', 'EXECUTE')
             AND NOT has_function_privilege('public', 'set_updated_at()', 'EXECUTE')
            THEN 'PASS' ELSE 'FAIL' END || ' H20 PUBLIC holds no EXECUTE on schema functions';
-- Recovery-code revocation through the definer function: own codes yes,
-- somebody else's no (the actor is app.user_id, set to ...0011 above).
INSERT INTO user_recovery_codes(user_id, code_hash) VALUES
  ('00000000-0000-4000-8000-000000000011', 'hc-own-code'),
  ('00000000-0000-4000-8000-000000000012', 'hc-other-code');
SELECT CASE WHEN revoke_recovery_codes('00000000-0000-4000-8000-000000000011') = 1
            THEN 'PASS' ELSE 'FAIL' END || ' H21 app_backend can revoke the acting user''s recovery codes';
SELECT public.hc_denied('H22 app_backend cannot revoke another user''s recovery codes',
  $q$SELECT revoke_recovery_codes('00000000-0000-4000-8000-000000000012')$q$);
-- Phase 3 T3.02 (0005): file_uploads column privileges. The grant columns
-- are insertable and status is updatable (proved by the insert/update
-- below succeeding); everything else is refused.
INSERT INTO file_uploads(owner_user_id, purpose, storage_key, content_type, size_bytes, expires_at)
VALUES ('00000000-0000-4000-8000-000000000011', 'product_image',
        'product_image/00000000-0000-4000-8000-0000000000aa.jpg', 'image/jpeg', 1024,
        now() + interval '1 hour');
SELECT CASE WHEN (SELECT status = 'pending' FROM file_uploads
                   WHERE storage_key = 'product_image/00000000-0000-4000-8000-0000000000aa.jpg')
            THEN 'PASS' ELSE 'FAIL' END || ' H23 app_backend can create a pending upload grant';
SELECT public.hc_denied('H24 upload grants cannot be deleted directly',
  $q$DELETE FROM file_uploads$q$);
SELECT public.hc_denied('H25 upload grant owner cannot be rewritten',
  $q$UPDATE file_uploads SET owner_user_id = '00000000-0000-4000-8000-000000000012'$q$);
SELECT public.hc_denied('H26 a pre-confirmed upload cannot be inserted',
  $q$INSERT INTO file_uploads(owner_user_id, purpose, storage_key, content_type, size_bytes, expires_at, status, confirmed_at)
     VALUES ('00000000-0000-4000-8000-000000000011', 'product_image',
             'product_image/00000000-0000-4000-8000-0000000000ab.jpg', 'image/jpeg', 1024,
             now() + interval '1 hour', 'confirmed', now())$q$);
-- Phase 3 T3.08 (0006): the low-stock threshold definer function.
-- Direct inventory writes stay denied (H3, and H27 for the threshold
-- column itself); the function works only for an acting user who is
-- the store's owner or a manager of it — naming another store, or
-- declaring no actor at all, is refused inside the function.
SELECT public.hc_denied('H27 low-stock threshold cannot be edited directly',
  $q$UPDATE inventory SET low_stock_threshold = 1$q$);
SELECT set_config('app.user_id', '00000000-0000-4000-8000-000000000002', false);
SELECT CASE WHEN (SELECT low_stock_threshold
                    FROM set_low_stock_threshold('00000000-0000-4000-8000-000000001001',
                                                 '00000000-0000-4000-8000-000000002001', 7)) = 7
            THEN 'PASS' ELSE 'FAIL' END || ' H28 app_backend sets the threshold for the acting owner''s store';
SELECT set_config('app.user_id', '00000000-0000-4000-8000-000000000003', false);
SELECT public.hc_denied('H29 app_backend cannot set another store''s threshold',
  $q$SELECT * FROM set_low_stock_threshold('00000000-0000-4000-8000-000000001001',
                                           '00000000-0000-4000-8000-000000002001', 1)$q$);
SELECT set_config('app.user_id', '', false);
SELECT public.hc_denied('H30 app_backend cannot set a threshold with no acting user',
  $q$SELECT * FROM set_low_stock_threshold('00000000-0000-4000-8000-000000001001',
                                           '00000000-0000-4000-8000-000000002001', 1)$q$);
INSERT INTO users(id, phone, full_name, role, status) VALUES
  ('00000000-0000-4000-8000-0000000000f1', '+9779800000091', 'HC Manager', 'store_staff', 'active'),
  ('00000000-0000-4000-8000-0000000000f2', '+9779800000092', 'HC Staff',   'store_staff', 'active');
INSERT INTO store_staff(store_id, user_id, role) VALUES
  ('00000000-0000-4000-8000-000000001001', '00000000-0000-4000-8000-0000000000f1', 'manager'),
  ('00000000-0000-4000-8000-000000001001', '00000000-0000-4000-8000-0000000000f2', 'staff');
SELECT set_config('app.user_id', '00000000-0000-4000-8000-0000000000f1', false);
SELECT CASE WHEN (SELECT low_stock_threshold
                    FROM set_low_stock_threshold('00000000-0000-4000-8000-000000001001',
                                                 '00000000-0000-4000-8000-000000002001', 8)) = 8
            THEN 'PASS' ELSE 'FAIL' END || ' H31 app_backend sets the threshold for the acting manager''s store';
SELECT set_config('app.user_id', '00000000-0000-4000-8000-0000000000f2', false);
SELECT public.hc_denied('H32 plain staff cannot set the threshold through the function',
  $q$SELECT * FROM set_low_stock_threshold('00000000-0000-4000-8000-000000001001',
                                           '00000000-0000-4000-8000-000000002001', 1)$q$);
-- Phase 5 T5.01 (0008): payment/refund transition guards. The delivered
-- order above carries a paid COD payment; app_backend may walk legal
-- edges (top-up initiation, refund queueing/processing below) but
-- cannot forge a refunded payment, a born-processed refund, or a
-- second processing of a terminal refund.
SELECT public.hc_denied('H33 a refunded payment cannot be forged directly',
  $q$UPDATE payments SET status = 'refunded'
      WHERE order_id = '00000000-0000-4000-8000-00000000e001'$q$);
SELECT public.hc_denied('H34 a refund cannot be inserted already processed',
  $q$INSERT INTO refunds(order_id, amount, status)
     VALUES ('00000000-0000-4000-8000-00000000e001', 1, 'processed')$q$);
SELECT public.hc_denied('H35 payment amount cannot be rewritten',
  $q$UPDATE payments SET amount = 1
      WHERE order_id = '00000000-0000-4000-8000-00000000e001'$q$);
SELECT public.hc_denied('H36 payment guard functions are not directly callable',
  $q$SELECT guard_payment_transition()$q$);
INSERT INTO payments(user_id, purpose, method, amount, idempotency_key)
VALUES ('00000000-0000-4000-8000-000000000011', 'wallet_topup', 'esewa', 10, 'hc-topup-1');
SELECT CASE WHEN EXISTS (SELECT 1 FROM payments
                          WHERE idempotency_key = 'hc-topup-1'
                            AND purpose = 'wallet_topup' AND order_id IS NULL
                            AND status = 'pending')
            THEN 'PASS' ELSE 'FAIL' END || ' H37 app_backend can initiate a wallet top-up payment';
SELECT public.hc_denied('H38 top-up idempotency key cannot be replayed as a new payment',
  $q$INSERT INTO payments(user_id, purpose, method, amount, idempotency_key)
     VALUES ('00000000-0000-4000-8000-000000000011', 'wallet_topup', 'esewa', 10, 'hc-topup-1')$q$);
INSERT INTO refunds(id, order_id, amount, reason)
VALUES ('00000000-0000-4000-8000-00000000e002',
        '00000000-0000-4000-8000-00000000e001', 10, 'hardening refund');
UPDATE refunds SET status = 'processed'
 WHERE id = '00000000-0000-4000-8000-00000000e002';
SELECT public.hc_denied('H39 a processed refund cannot be walked to failed',
  $q$UPDATE refunds SET status = 'failed'
      WHERE id = '00000000-0000-4000-8000-00000000e002'$q$);
SELECT CASE WHEN (SELECT status = 'processed' FROM refunds
                   WHERE id = '00000000-0000-4000-8000-00000000e002')
             AND (SELECT status = 'partially_refunded' FROM payments
                   WHERE order_id = '00000000-0000-4000-8000-00000000e001')
            THEN 'PASS' ELSE 'FAIL' END || ' H40 refund processing syncs the payment status once';
-- Phase 5 T5.08 (0011): rating columns are trigger-owned. app_backend
-- may insert the review (the delivered order above, its customer)
-- and the definer trigger maintains both aggregates; writing a
-- rating directly, or calling the trigger functions, is refused.
SELECT rating_count AS store_rating_count_before FROM stores
 WHERE id = '00000000-0000-4000-8000-000000001001' \gset
INSERT INTO reviews(order_id, customer_id, store_rating, rider_rating)
VALUES ('00000000-0000-4000-8000-00000000e001',
        '00000000-0000-4000-8000-000000000011', 5, 4);
SELECT CASE WHEN (SELECT rating_count FROM stores
                   WHERE id = '00000000-0000-4000-8000-000000001001')
                  = :store_rating_count_before + 1
             AND (SELECT rating_avg FROM stores
                   WHERE id = '00000000-0000-4000-8000-000000001001')
                  = (SELECT COALESCE(round(avg(r.store_rating), 2), 0)
                       FROM reviews r JOIN orders o ON o.id = r.order_id
                      WHERE o.store_id = '00000000-0000-4000-8000-000000001001')
            THEN 'PASS' ELSE 'FAIL' END || ' H41 review insert maintains the store rating as app_backend';
SELECT public.hc_denied('H42 store rating cannot be set directly',
  $q$UPDATE stores SET rating_avg = 5.00, rating_count = 99
      WHERE id = '00000000-0000-4000-8000-000000001001'$q$);
SELECT public.hc_denied('H43 rider rating cannot be set directly',
  $q$UPDATE riders SET rating_avg = 5.00
      WHERE id = '00000000-0000-4000-8000-000000000121'$q$);
SELECT public.hc_denied('H44 rating trigger functions are not directly callable',
  $q$SELECT maintain_review_ratings()$q$);
-- Phase 7 T7.01 (0017): credential removal for anonymisation. The
-- actor is put back to ...0011 (a customer): somebody else's
-- credentials are refused, their own go, and the function joins
-- the API set (H19's list predates it; PUBLIC stays locked out,
-- H20's shape).
SELECT set_config('app.user_id', '00000000-0000-4000-8000-000000000011', false);
INSERT INTO user_mfa(user_id, secret_enc, enabled_at) VALUES
  ('00000000-0000-4000-8000-000000000011', decode(repeat('ab', 40), 'hex'), now()),
  ('00000000-0000-4000-8000-000000000012', decode(repeat('cd', 40), 'hex'), now());
SELECT public.hc_denied('H45 app_backend cannot revoke another user''s credentials',
  $q$SELECT revoke_user_credentials('00000000-0000-4000-8000-000000000012')$q$);
-- The revoke runs as its own statement first: inside one CASE the
-- planner is free to judge the EXISTS halves before calling the
-- function, and would see the MFA row still present.
SELECT (revoke_user_credentials('00000000-0000-4000-8000-000000000011') ->> 'mfaRemoved') AS hc_mfa_removed \gset
SELECT CASE WHEN :'hc_mfa_removed'::boolean
             AND NOT EXISTS (SELECT 1 FROM user_mfa
                              WHERE user_id = '00000000-0000-4000-8000-000000000011')
             AND EXISTS (SELECT 1 FROM user_mfa
                          WHERE user_id = '00000000-0000-4000-8000-000000000012')
            THEN 'PASS' ELSE 'FAIL' END || ' H46 app_backend can revoke the acting user''s credentials (MFA row removed)';
SELECT CASE WHEN has_function_privilege('app_backend', 'revoke_user_credentials(uuid)', 'EXECUTE')
             AND NOT has_function_privilege('public', 'revoke_user_credentials(uuid)', 'EXECUTE')
            THEN 'PASS' ELSE 'FAIL' END || ' H47 revoke_user_credentials is in the API set, PUBLIC locked out';
-- Phase 7 T7.06 (0019): notification rows are rendered at enqueue
-- and addressed to one user; app_backend may advance dispatch
-- state and mark read, but never rewrite the text or re-address
-- the row. The denied UPDATE matches no rows — column privilege
-- is judged before row visibility, so it still refuses.
SELECT public.hc_denied('H48 notification title/body cannot be rewritten',
  $q$UPDATE notifications SET title = 'forged', body = 'forged'$q$);
SELECT public.hc_denied('H49 notification cannot be re-addressed to another user',
  $q$UPDATE notifications SET user_id = '00000000-0000-4000-8000-000000000011'$q$);
-- Redesign Phase F (0025-0029): money/claim/registration records are
-- append-and-decide, never deletable by the runtime role.
SELECT public.hc_denied('H50 COD deposits cannot be deleted',
  $q$DELETE FROM cod_deposits$q$);
SELECT public.hc_denied('H51 package claim audit cannot be edited',
  $q$UPDATE package_claim_audit SET action = 'released'$q$);
SELECT public.hc_denied('H52 commission rules cannot be deleted',
  $q$DELETE FROM commission_rules$q$);
RESET ROLE;
DROP FUNCTION public.hc_denied(text, text);
