-- =====================================================================
-- 0021 — Provider go-live (T11.05): payment provider reference +
-- push receipt tickets.
--
-- Two additions, both for binding a provider-side identifier to
-- our row before money or pruning decisions trust it:
--
--   * `payments.provider_ref` — the provider's initiation
--     reference: Khalti's `pidx` (lookup accepts only the pidx,
--     and the return callback's pidx must match the one stored
--     at initiation, or a replayed callback could mark the
--     wrong payment paid) and eSewa's `transaction_uuid` (our
--     payment id, stored so the same binding check applies to
--     both providers). Nullable: wallet/COD payments and
--     attempts whose provider call has not completed have none.
--     Written by the initiation flow after the provider answers,
--     while the payment is still `pending`; the transition guard
--     below freezes it with the other provider fields once the
--     payment leaves `pending`, so a decided payment's binding
--     cannot be rewritten.
--
--   * `push_tickets` — one row per accepted Expo push ticket,
--     so the receipt job can read receipts back (~15 min later,
--     cleared by Expo after 24 h) and prune `device_tokens`
--     rows Expo reports `DeviceNotRegistered`. The ticket id is
--     the primary key (Expo issues it; a duplicate insert is a
--     replayed dispatch and `ON CONFLICT DO NOTHING` absorbs
--     it). `device_token_id` cascades on delete: pruning the
--     device — by receipt, by send-time verdict, or by account
--     anonymisation — takes its outstanding tickets with it.
--     No token text is copied here: the row names the device
--     row, and a value never stored cannot leak.
--
-- Grants: `app_backend` holds blanket table privileges from the
-- default privileges (0003) for tables created by the owner
-- role; the explicit grants below follow the 0019 pattern so
-- the table is usable even where default privileges were not
-- set up. UPDATE is not granted on `push_tickets`: a ticket is
-- inserted, judged by deletion, and swept by deletion — there
-- is no legitimate update.
--
-- Forward-only. No BEGIN;/COMMIT; — scripts/db.mjs applies each
-- file with `psql -1 -f`.
-- =====================================================================

ALTER TABLE payments
  ADD COLUMN provider_ref VARCHAR(100);

-- The callback binding lookup: one live reference per provider.
CREATE UNIQUE INDEX uq_payment_provider_ref
  ON payments (provider, provider_ref)
  WHERE provider_ref IS NOT NULL;

CREATE TABLE push_tickets (
  ticket_id       TEXT PRIMARY KEY,
  device_token_id UUID NOT NULL REFERENCES device_tokens(id) ON DELETE CASCADE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The receipt job's due scan, oldest first.
CREATE INDEX idx_push_tickets_created ON push_tickets (created_at, ticket_id);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_backend') THEN
    RAISE NOTICE 'role app_backend does not exist; skipping push_tickets grants';
    RETURN;
  END IF;
  EXECUTE 'GRANT SELECT, INSERT, DELETE ON push_tickets TO app_backend';
  EXECUTE 'REVOKE UPDATE ON push_tickets FROM app_backend';
END $$;

-- Freeze provider_ref with the other provider fields once the
-- payment leaves pending (0008 guard, one column added).
CREATE OR REPLACE FUNCTION guard_payment_transition() RETURNS trigger AS $$
DECLARE
  v_customer UUID;
  v_refunded NUMERIC;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.purpose = 'order' THEN
      SELECT customer_id INTO v_customer FROM orders WHERE id = NEW.order_id;
      IF FOUND THEN
        IF NEW.user_id IS NULL THEN
          -- Legacy shape (COD trigger, pre-0008 callers): the payer
          -- is the order's customer.
          NEW.user_id := v_customer;
        ELSIF NEW.user_id <> v_customer THEN
          RAISE EXCEPTION 'payment user does not match the order customer';
        END IF;
      END IF;
      -- Order not found: return and let the FK refuse it properly.
    ELSIF NEW.user_id IS NULL THEN
      RAISE EXCEPTION 'wallet top-up payment requires a user';
    END IF;
    IF NEW.status NOT IN ('pending', 'paid') THEN
      RAISE EXCEPTION 'Invalid payment transition: new -> % (payments start pending or paid)',
        NEW.status;
    END IF;
    IF NEW.status = 'paid' THEN
      NEW.paid_at := COALESCE(NEW.paid_at, now());
    ELSIF NEW.paid_at IS NOT NULL THEN
      RAISE EXCEPTION 'pending payment cannot have paid_at';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.purpose IS DISTINCT FROM OLD.purpose
     OR NEW.order_id IS DISTINCT FROM OLD.order_id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.method IS DISTINCT FROM OLD.method
     OR NEW.amount IS DISTINCT FROM OLD.amount
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'payment identity and amount fields are immutable';
  END IF;

  IF OLD.status <> 'pending'
     AND (NEW.provider IS DISTINCT FROM OLD.provider
       OR NEW.provider_ref IS DISTINCT FROM OLD.provider_ref
       OR NEW.provider_txn_id IS DISTINCT FROM OLD.provider_txn_id
       OR NEW.provider_payload IS DISTINCT FROM OLD.provider_payload
       OR NEW.collected_by_rider IS DISTINCT FROM OLD.collected_by_rider
       OR NEW.paid_at IS DISTINCT FROM OLD.paid_at) THEN
    RAISE EXCEPTION 'payment is % and its provider fields are frozen', OLD.status;
  END IF;

  IF NEW.status = OLD.status THEN
    RETURN NEW;
  END IF;

  IF OLD.status = 'pending' AND NEW.status = 'paid' THEN
    NEW.paid_at := COALESCE(NEW.paid_at, now());
    RETURN NEW;
  END IF;
  IF OLD.status = 'pending' AND NEW.status = 'failed' THEN
    IF NEW.paid_at IS NOT NULL THEN
      RAISE EXCEPTION 'failed payment cannot have paid_at';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status IN ('paid', 'partially_refunded')
     AND NEW.status IN ('partially_refunded', 'refunded') THEN
    SELECT COALESCE(SUM(amount), 0) INTO v_refunded
      FROM refunds
     WHERE payment_id = NEW.id AND status = 'processed';
    IF (NEW.status = 'partially_refunded' AND v_refunded > 0 AND v_refunded < NEW.amount)
       OR (NEW.status = 'refunded' AND v_refunded >= NEW.amount) THEN
      RETURN NEW;
    END IF;
  END IF;

  RAISE EXCEPTION 'Invalid payment transition: % -> %', OLD.status, NEW.status;
END;
$$ LANGUAGE plpgsql;
