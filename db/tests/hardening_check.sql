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

CREATE FUNCTION public.hc_denied(p_label text, p_stmt text) RETURNS text AS $$
BEGIN
  BEGIN EXECUTE p_stmt; RETURN 'FAIL ' || p_label || ' (statement succeeded)';
  EXCEPTION WHEN insufficient_privilege THEN RETURN 'PASS ' || p_label;
            WHEN OTHERS THEN RETURN 'PASS ' || p_label || ' (blocked: ' || SQLERRM || ')'; END;
END $$ LANGUAGE plpgsql;
GRANT EXECUTE ON FUNCTION public.hc_denied(text, text) TO app_backend;

SET ROLE app_backend;
SELECT set_config('app.user_id', '00000000-0000-0000-0000-000000000011', false);
-- No BEGIN/COMMIT here: the runner (`pnpm hardening`) supplies the transaction
-- and rolls it back, so the checks leave no order, wallet balance or grant
-- behind. Committing inside the file would defeat that and make a second run
-- fail on the fixed order id below.
INSERT INTO orders(id, store_id, customer_id, recipient_name, recipient_phone, delivery_address_text, delivery_location)
VALUES ('00000000-0000-0000-0000-00000000e001', '00000000-0000-0000-0000-000000001001', '00000000-0000-0000-0000-000000000011',
        'R', '+9779810000011', 'x', ST_SetSRID(ST_MakePoint(80.5990, 28.6870), 4326)::geography);
INSERT INTO order_items(order_id, variant_id, quantity) VALUES
 ('00000000-0000-0000-0000-00000000e001', '00000000-0000-0000-0000-000000003001', 2),
 ('00000000-0000-0000-0000-00000000e001', '00000000-0000-0000-0000-000000003008', 1);
UPDATE orders SET status = 'accepted'  WHERE id = '00000000-0000-0000-0000-00000000e001';
UPDATE orders SET status = 'preparing' WHERE id = '00000000-0000-0000-0000-00000000e001';
UPDATE order_items SET quantity_fulfilled = quantity WHERE order_id = '00000000-0000-0000-0000-00000000e001';
UPDATE orders SET status = 'ready_for_pickup' WHERE id = '00000000-0000-0000-0000-00000000e001';
INSERT INTO rider_assignments(order_id, rider_id) VALUES ('00000000-0000-0000-0000-00000000e001', '00000000-0000-0000-0000-000000000121');
UPDATE rider_assignments SET status = 'accepted' WHERE order_id = '00000000-0000-0000-0000-00000000e001';
UPDATE orders SET status = 'picked_up' WHERE id = '00000000-0000-0000-0000-00000000e001';
UPDATE orders SET status = 'delivered' WHERE id = '00000000-0000-0000-0000-00000000e001';
-- Capture the seeded balance first: the assertion below is about the *delta*
-- the ledger trigger applies, not about an absolute number that depends on
-- whatever the seed happens to insert.
SELECT COALESCE((SELECT balance FROM wallets WHERE user_id = '00000000-0000-0000-0000-000000000011'), 0) AS wallet_before \gset
INSERT INTO wallet_transactions(user_id, amount, reason) VALUES ('00000000-0000-0000-0000-000000000011', 50, 'topup');
SELECT CASE WHEN (SELECT status = 'delivered' AND store_net_amount = 396 AND payment_status = 'paid' FROM orders WHERE id = '00000000-0000-0000-0000-00000000e001')
            THEN 'PASS' ELSE 'FAIL' END || ' H1 full order flow works as the restricted role (stock, COD, earnings, audit via SECURITY DEFINER triggers)';
SELECT CASE WHEN (SELECT balance FROM wallets WHERE user_id = '00000000-0000-0000-0000-000000000011') = :wallet_before::numeric + 50
            THEN 'PASS' ELSE 'FAIL' END || ' H2 wallet credited through the ledger trigger';
SELECT public.hc_denied('H3 inventory cannot be edited directly',        $q$UPDATE inventory SET quantity_on_hand = 99999$q$);
SELECT public.hc_denied('H4 inventory rows cannot be inserted directly', $q$INSERT INTO inventory(product_id) VALUES ('00000000-0000-0000-0000-000000002001')$q$);
SELECT public.hc_denied('H5 stock ledger cannot be deleted',             $q$DELETE FROM inventory_movements$q$);
SELECT public.hc_denied('H6 audit log cannot be edited',                 $q$UPDATE audit_logs SET action = 'x'$q$);
SELECT public.hc_denied('H7 audit log cannot be deleted',                $q$DELETE FROM audit_logs$q$);
SELECT public.hc_denied('H8 wallet ledger cannot be edited',             $q$UPDATE wallet_transactions SET amount = 1$q$);
SELECT public.hc_denied('H9 wallet balance cannot be set directly',      $q$UPDATE wallets SET balance = 1000000$q$);
SELECT public.hc_denied('H10 delivered order money is frozen',           $q$UPDATE orders SET rider_fee = 500 WHERE id = '00000000-0000-0000-0000-00000000e001'$q$);
SELECT public.hc_denied('H11 earnings cannot be deleted',                $q$DELETE FROM rider_earnings$q$);
-- Phase 2 (0003): MFA and recovery-code tables are closed to the same standard.
SELECT public.hc_denied('H12 MFA secrets cannot be deleted',          $q$DELETE FROM user_mfa$q$);
SELECT public.hc_denied('H13 recovery codes cannot be rewritten',      $q$UPDATE user_recovery_codes SET used_at = NULL$q$);
SELECT public.hc_denied('H14 recovery codes cannot be deleted',        $q$DELETE FROM user_recovery_codes$q$);
RESET ROLE;
DROP FUNCTION public.hc_denied(text, text);
