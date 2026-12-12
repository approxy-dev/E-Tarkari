-- =====================================================================
-- 0002 — Least privilege for the runtime role (Golden Rule R7).
--
-- The API connects as `app_backend`. It may read what it needs, but stock,
-- wallet balances, the ledgers, payouts and the audit trail are written only
-- through the SECURITY DEFINER functions and triggers the schema exposes.
-- Direct writes are denied here, so a bug in application code cannot rewrite
-- money or stock; it fails with insufficient_privilege instead.
--
-- These are exactly the grants the deploy-time check asserts
-- (db/tests/hardening_check.sql), promoted from the test into the schema.
--
-- Note for Phase 1+: `scripts/db.mjs up` sets default privileges that grant
-- INSERT/UPDATE/DELETE on newly created tables. A new table that holds money,
-- stock or an audit trail must therefore revoke those in its own migration,
-- or it silently reopens this hole. ADR 0003 records the same consequence.
-- =====================================================================

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_backend') THEN
    RAISE NOTICE 'role app_backend does not exist; skipping privilege lockdown';
    RETURN;
  END IF;

  -- Ledgers and history are append-only: readable, never rewritable.
  EXECUTE 'REVOKE UPDATE, DELETE ON audit_logs, inventory_movements, '
          'order_status_history, wallet_transactions FROM app_backend';

  -- Stock levels change only through the stock functions.
  EXECUTE 'REVOKE INSERT, UPDATE, DELETE ON inventory FROM app_backend';

  -- Wallet balances change only through apply_wallet_txn().
  EXECUTE 'REVOKE INSERT, UPDATE, DELETE ON wallets FROM app_backend';

  -- Payout records are never deleted; corrections are new rows.
  EXECUTE 'REVOKE DELETE ON rider_earnings, rider_payouts, '
          'store_payouts, store_payout_items FROM app_backend';
END $$;
