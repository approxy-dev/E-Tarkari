-- =====================================================================
-- 0009 — Refund effects routing (T5.05)
--
-- The roadmap's rating migration was also called 0008/0009 in
-- different drafts; numbering has shifted twice already (0008 is
-- payments/wallet, T5.01), so the rating trigger becomes 0010 or
-- later. This migration exists because verifying `refund_effects`
-- (0001) against the T5.05 routing policy found two gaps:
--
--   * COD refunds credited nothing. The 0001 function credits the
--     wallet only for a store-credit resolution or when the order's
--     payment_method is 'wallet'. Roadmap policy: a COD refund
--     becomes wallet credit — the cash was already collected, and
--     handing cash back through a rider is not a flow this platform
--     has. Without this change an admin processing a COD refund
--     would mark it processed, sync the payment/order to refunded,
--     and move no money at all.
--   * Routing read `orders.payment_method`, not the linked
--     payment's method. The order method is the *current* method
--     (initiation switches it, T5.02); the refund's money came from
--     the linked payment, so that payment's method is the route.
--     The order method remains the fallback for an unlinked refund
--     (one no single paid payment could cover — guard_refund_amount
--     leaves payment_id null then, T5.01).
--
-- Routing after this migration, on the pending -> processed
-- transition only (the guard makes processed terminal, so the
-- credit can fire exactly once — T5.01):
--
--   store-credit resolution  -> wallet credit, reason store_credit
--   wallet or COD payment    -> wallet credit, reason refund
--   esewa/khalti payment     -> nothing here; the provider adapter
--                               moved the money before the API
--                               transitioned the refund (T5.05)
--
-- Forward-only. Do NOT add BEGIN;/COMMIT; — scripts/db.mjs applies
-- each file with `psql -1 -f`, which already wraps it in a
-- transaction.
-- =====================================================================

CREATE OR REPLACE FUNCTION refund_effects() RETURNS trigger AS $$
DECLARE
  o orders%ROWTYPE;
  res resolution_type;
  v_method payment_method;
BEGIN
  IF NEW.status = 'processed' AND (TG_OP = 'INSERT' OR OLD.status <> 'processed') THEN
    SELECT * INTO o FROM orders WHERE id = NEW.order_id;
    IF NEW.return_request_id IS NOT NULL THEN
      SELECT resolution INTO res FROM return_requests WHERE id = NEW.return_request_id;
    END IF;
    IF res = 'store_credit' THEN
      INSERT INTO wallet_transactions(user_id, amount, reason, order_id, note)
      VALUES (o.customer_id, NEW.amount, 'store_credit', o.id,
              'refund issued as store credit');
    ELSE
      -- The linked payment is where the money came from; the
      -- order's current method only routes an unlinked refund.
      SELECT method INTO v_method FROM payments WHERE id = NEW.payment_id;
      v_method := COALESCE(v_method, o.payment_method);
      IF v_method = 'wallet' THEN
        INSERT INTO wallet_transactions(user_id, amount, reason, order_id, note)
        VALUES (o.customer_id, NEW.amount, 'refund', o.id, 'refund to wallet');
      ELSIF v_method = 'cod' THEN
        -- Cash already collected: the refund lands as wallet
        -- credit (documented policy, T5.05), never as cash back
        -- through a rider.
        INSERT INTO wallet_transactions(user_id, amount, reason, order_id, note)
        VALUES (o.customer_id, NEW.amount, 'refund', o.id,
                'COD refund issued as wallet credit');
      END IF;
      -- esewa/khalti: the provider adapter returned the money;
      -- crediting the wallet here as well would pay twice.
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Function EXECUTE lockdown restated (0004 pattern): CREATE OR
-- REPLACE preserves the ACL, but the replace must not be the thing
-- that silently reopens direct calls if a hotfix ever granted them.
-- Trigger firing does not consult EXECUTE.
REVOKE ALL ON FUNCTION refund_effects() FROM PUBLIC;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_backend') THEN
    RAISE NOTICE 'role app_backend does not exist; skipping function revokes';
    RETURN;
  END IF;
  REVOKE ALL ON FUNCTION refund_effects() FROM app_backend;
END $$;
