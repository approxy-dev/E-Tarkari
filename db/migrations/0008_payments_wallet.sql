-- =====================================================================
-- 0008 — Payments / wallet linkage + transition guards (T5.01, G7).
--
-- The roadmap calls this 0006; numbering shifted when 0006/0007 landed
-- for inventory threshold (T3.08) and order accept timeout (T4.10).
--
--   * Wallet top-up has somewhere to record the provider payment:
--     payments.purpose ('order' | 'wallet_topup'), payments.order_id
--     nullable, payments.user_id (the payer — always present, backfilled
--     from the order's customer, filled by trigger for legacy order
--     inserts), and wallet_transactions.payment_id linking the top-up
--     credit to the paid payment that funded it (one credit per payment).
--   * payments.idempotency_key, unique per payer, so payment initiation
--     (T5.02) and top-up initiation (T5.04) can replay safely.
--   * Transition guards: payments pending -> paid/failed, then
--     paid -> partially_refunded -> refunded only when processed refunds
--     linked to the payment justify the new status (the refund sync
--     below is the only writer that can satisfy that); refunds
--     pending -> processed/failed, terminal thereafter, so a refund
--     processed -> failed -> processed can no longer credit the wallet
--     twice through refund_effects (which already fires only on the
--     transition into 'processed').
--   * payments_sync_status() now also syncs the linked payment's own
--     status from processed refunds, not just orders.payment_status.
--
-- Forward-only. Do NOT add BEGIN;/COMMIT; — scripts/db.mjs applies each
-- file with `psql -1 -f`, which already wraps it in a transaction.
-- =====================================================================

-- 1) Purpose, payer, idempotency, top-up credit linkage ----------------

CREATE TYPE payment_purpose AS ENUM ('order', 'wallet_topup');

ALTER TABLE payments
  ADD COLUMN purpose payment_purpose NOT NULL DEFAULT 'order',
  ADD COLUMN user_id UUID REFERENCES users(id),
  ADD COLUMN idempotency_key VARCHAR(100);

ALTER TABLE wallet_transactions
  ADD COLUMN payment_id UUID REFERENCES payments(id);

-- Existing rows are all order payments (0001 made order_id NOT NULL);
-- the payer is the order's customer. Wallet payment rows written by
-- placement (T4.07) are exactly this shape and need no other change.
UPDATE payments p
   SET user_id = o.customer_id
  FROM orders o
 WHERE o.id = p.order_id
   AND p.user_id IS NULL;

-- Refunds queued before this migration may have no payment_id (the
-- weight-adjustment insert in order_status_effects never set one).
-- Link each to the earliest paid payment of its order that can cover
-- it, so the status sync below — and every future refund — has a
-- payment to mark partially_refunded/refunded. A refund no single
-- payment covers stays unlinked; orders.payment_status still syncs.
UPDATE refunds r
   SET payment_id = (
         SELECT p.id
           FROM payments p
          WHERE p.order_id = r.order_id
            AND p.status IN ('paid', 'partially_refunded', 'refunded')
            AND p.amount >= r.amount
          ORDER BY p.created_at, p.id
          LIMIT 1)
 WHERE r.payment_id IS NULL;

-- paid_at coherence backfill: paid-ish rows get a stamp (their
-- creation time is the best surviving evidence), pending/failed rows
-- lose any stray stamp. The guard below maintains this from here.
UPDATE payments
   SET paid_at = COALESCE(paid_at, created_at)
 WHERE status IN ('paid', 'partially_refunded', 'refunded');
UPDATE payments SET paid_at = NULL
 WHERE status IN ('pending', 'failed') AND paid_at IS NOT NULL;

-- Payment status backfill: a payment with processed refunds linked to
-- it is partially_refunded (or refunded when they cover it), whatever
-- it was left as before the sync existed.
UPDATE payments p
   SET status = CASE WHEN r.total >= p.amount
                     THEN 'refunded'::payment_status
                     ELSE 'partially_refunded'::payment_status END
  FROM (SELECT payment_id, SUM(amount) AS total
          FROM refunds
         WHERE status = 'processed' AND payment_id IS NOT NULL
         GROUP BY payment_id) r
 WHERE p.id = r.payment_id
   AND p.status IN ('paid', 'partially_refunded')
   AND r.total > 0
   AND p.status IS DISTINCT FROM
       CASE WHEN r.total >= p.amount
            THEN 'refunded'::payment_status
            ELSE 'partially_refunded'::payment_status END;

ALTER TABLE payments
  ALTER COLUMN order_id DROP NOT NULL,
  ALTER COLUMN user_id SET NOT NULL,
  -- Exactly one linkage: an order payment names its order, a top-up
  -- names no order (its linkage is user_id + the wallet credit's
  -- payment_id). user_id is always present either way.
  ADD CONSTRAINT chk_payment_linkage CHECK (
    (purpose = 'order' AND order_id IS NOT NULL)
    OR (purpose = 'wallet_topup' AND order_id IS NULL)),
  -- Top-ups are provider-funded (T5.04): topping up by wallet or COD
  -- is not a thing the schema will record.
  ADD CONSTRAINT chk_payment_topup_method CHECK (
    purpose = 'order' OR method IN ('esewa', 'khalti')),
  -- The provider name, when present, is the method; a provider txn id
  -- without a provider would slip past uq_payment_provider_txn
  -- (NULLs are distinct), so it is refused outright. The unique index
  -- itself already exists from 0001.
  ADD CONSTRAINT chk_payment_provider CHECK (
    provider IS NULL OR provider = method::text),
  ADD CONSTRAINT chk_payment_provider_txn CHECK (
    provider_txn_id IS NULL OR provider IS NOT NULL),
  ADD CONSTRAINT chk_payment_collected_by CHECK (
    collected_by_rider IS NULL OR (purpose = 'order' AND method = 'cod')),
  ADD CONSTRAINT chk_payment_idempotency_key CHECK (
    idempotency_key IS NULL OR btrim(idempotency_key) <> '');

-- Idempotency is scoped to the payer: the same key replayed for a
-- different order/top-up by the same user is a conflict, not a second
-- payment (the orders uq_order_idem precedent). The name contains
-- 'idempotency' so db-error-mapper answers IDEMPOTENCY_CONFLICT.
CREATE UNIQUE INDEX uq_payment_idempotency
  ON payments(user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX idx_payments_user ON payments(user_id, created_at DESC);
CREATE INDEX idx_payments_purpose_status ON payments(purpose, status);

-- One wallet credit per top-up payment: a replayed webhook that tries
-- to credit again hits this unique, not the balance.
CREATE UNIQUE INDEX uq_wallet_txn_payment
  ON wallet_transactions(payment_id)
  WHERE payment_id IS NOT NULL;

-- The refund sync sums processed refunds per payment.
CREATE INDEX idx_refunds_payment
  ON refunds(payment_id)
  WHERE payment_id IS NOT NULL;

-- 2) Payment transition guard ------------------------------------------
--
-- INSERT: pending (provider initiation) or paid (wallet placement,
-- COD at delivery, a verified callback with no initiation row).
-- UPDATE: pending -> paid/failed; paid -> partially_refunded and
-- paid/partially_refunded -> refunded only when the processed refunds
-- linked to this payment add up to that status. That totals check is
-- what distinguishes the refund sync (which runs after the refund row
-- is processed, in the same transaction) from a direct UPDATE forging
-- a refunded payment: without processed refunds behind it, the totals
-- cannot justify the status and the update is refused.
-- Identity/money fields are immutable; provider fields freeze once
-- the payment leaves pending.
CREATE FUNCTION guard_payment_transition() RETURNS trigger AS $$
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
CREATE TRIGGER trg_payments_transition_guard
  BEFORE INSERT OR UPDATE ON payments
  FOR EACH ROW EXECUTE FUNCTION guard_payment_transition();

-- 3) Refund guard: cap (0001) + linkage + transitions ------------------
--
-- Replaces guard_refund_amount(): the order-level cap and its prose
-- are unchanged ('refunds (%) would exceed the amount paid (%)' —
-- mapped to PAYMENT_AMOUNT_MISMATCH in db-error-mapper, T5.01).
-- Added: refunds start pending (a directly-inserted processed refund
-- would credit the wallet without ever queueing), payment_id is
-- validated/filled, and processed/failed are terminal — every field
-- freezes, so processed -> failed -> processed (the double-credit
-- path through refund_effects) is refused at the first step.
CREATE OR REPLACE FUNCTION guard_refund_amount() RETURNS trigger AS $$
DECLARE
  cap NUMERIC;
  used NUMERIC;
  v_total NUMERIC;
  v_payment payments%ROWTYPE;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.order_id IS DISTINCT FROM OLD.order_id
       OR NEW.payment_id IS DISTINCT FROM OLD.payment_id
       OR NEW.return_request_id IS DISTINCT FROM OLD.return_request_id
       OR NEW.amount IS DISTINCT FROM OLD.amount
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'refund identity and amount fields are immutable';
    END IF;
    IF OLD.status IN ('processed', 'failed') THEN
      IF NEW.status IS DISTINCT FROM OLD.status
         OR NEW.provider_ref IS DISTINCT FROM OLD.provider_ref
         OR NEW.reason IS DISTINCT FROM OLD.reason
         OR NEW.processed_by IS DISTINCT FROM OLD.processed_by
         OR NEW.processed_at IS DISTINCT FROM OLD.processed_at THEN
        RAISE EXCEPTION 'Invalid refund transition: % -> % (refunds are terminal)',
          OLD.status, NEW.status;
      END IF;
      RETURN NEW;
    END IF;
    -- OLD is pending.
    IF NEW.status IN ('processed', 'failed') THEN
      NEW.processed_at := COALESCE(NEW.processed_at, now());
      RETURN NEW;
    END IF;
    IF NEW.processed_at IS NOT NULL THEN
      RAISE EXCEPTION 'pending refund cannot have processed_at';
    END IF;
    RETURN NEW;
  END IF;

  -- INSERT.
  IF NEW.status <> 'pending' THEN
    RAISE EXCEPTION 'Invalid refund transition: new -> % (refunds start pending)',
      NEW.status;
  END IF;
  IF NEW.processed_at IS NOT NULL THEN
    RAISE EXCEPTION 'pending refund cannot have processed_at';
  END IF;

  SELECT total INTO v_total FROM orders WHERE id = NEW.order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NEW;  -- let the FK refuse it properly
  END IF;
  SELECT COALESCE(SUM(amount), 0) INTO cap FROM payments
   WHERE order_id = NEW.order_id AND status IN ('paid', 'partially_refunded', 'refunded');
  cap := CASE WHEN cap > 0 THEN cap ELSE v_total END;
  SELECT COALESCE(SUM(amount), 0) INTO used FROM refunds
   WHERE order_id = NEW.order_id AND status <> 'failed';
  IF used + NEW.amount > cap THEN
    RAISE EXCEPTION 'refunds (%) would exceed the amount paid (%)', used + NEW.amount, cap;
  END IF;

  IF NEW.payment_id IS NOT NULL THEN
    SELECT * INTO v_payment FROM payments WHERE id = NEW.payment_id;
    IF FOUND AND (v_payment.purpose <> 'order'
                  OR v_payment.order_id IS DISTINCT FROM NEW.order_id
                  OR v_payment.status NOT IN ('paid', 'partially_refunded')) THEN
      RAISE EXCEPTION 'refund payment does not match a paid payment for this order';
    END IF;
    -- No per-payment amount cap: the cancellation trigger links the
    -- whole paid-minus-refunded total to the earliest payment, which
    -- may be smaller than the refund when an order was paid in parts.
    -- The order-level cap above bounds the money; the sync saturates
    -- the linked payment at 'refunded'.
  ELSE
    -- Fill the linkage the weight-adjustment/return inserts omit:
    -- earliest paid payment with enough unrefunded room.
    SELECT p.id INTO NEW.payment_id
      FROM payments p
     WHERE p.order_id = NEW.order_id
       AND p.status IN ('paid', 'partially_refunded')
       AND p.amount - COALESCE((
             SELECT SUM(r.amount) FROM refunds r
              WHERE r.payment_id = p.id AND r.status <> 'failed'), 0)
           >= NEW.amount
     ORDER BY p.created_at, p.id
     LIMIT 1;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER trg_refund_guard ON refunds;
CREATE TRIGGER trg_refund_guard
  BEFORE INSERT OR UPDATE ON refunds
  FOR EACH ROW EXECUTE FUNCTION guard_refund_amount();

-- 4) Wallet top-up credit linkage ---------------------------------------
--
-- payment_id on a wallet transaction means exactly one thing: this
-- credit is the wallet top-up funded by that payment. It must be a
-- paid wallet_topup payment of the same user for the same amount
-- (credit only on a verified callback, T5.04 — mark the payment paid
-- first, then credit, in one transaction). Unlinked ledger rows
-- (manual top-up, order_payment, refund, store_credit) are unchanged.
CREATE FUNCTION guard_wallet_txn_payment() RETURNS trigger AS $$
DECLARE
  v_payment payments%ROWTYPE;
BEGIN
  IF NEW.payment_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT * INTO v_payment FROM payments WHERE id = NEW.payment_id;
  IF NOT FOUND THEN
    RETURN NEW;  -- let the FK refuse it properly
  END IF;
  IF NEW.reason = 'topup' AND NEW.order_id IS NULL
     AND v_payment.purpose = 'wallet_topup'
     AND v_payment.user_id = NEW.user_id
     AND v_payment.status = 'paid'
     AND NEW.amount <> v_payment.amount THEN
    RAISE EXCEPTION 'wallet top-up credit (%) does not match payment amount (%)',
      NEW.amount, v_payment.amount;
  END IF;
  IF NEW.reason <> 'topup'
     OR NEW.order_id IS NOT NULL
     OR v_payment.purpose <> 'wallet_topup'
     OR v_payment.user_id <> NEW.user_id
     OR v_payment.status <> 'paid'
     OR NEW.amount <> v_payment.amount THEN
    RAISE EXCEPTION 'wallet transaction does not match a paid wallet top-up payment';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_wallet_txn_payment_guard
  BEFORE INSERT ON wallet_transactions
  FOR EACH ROW EXECUTE FUNCTION guard_wallet_txn_payment();

-- 5) Refund sync: payment status + order payment_status -----------------
--
-- Replaces payments_sync_status() (triggers unchanged). A refund
-- reaching 'processed' now also moves its linked payment to
-- partially_refunded/refunded by the processed total — the update the
-- payment guard's totals check is designed to let through, and the
-- only path that can make it. Top-up payments have no order, so the
-- payments branch skips the order recompute for them.
-- SECURITY DEFINER + pinned search_path restated: 0004 made this
-- function a definer so recompute_payment_status() could stay
-- owner-only; CREATE OR REPLACE must not silently drop that.
CREATE OR REPLACE FUNCTION payments_sync_status() RETURNS trigger AS $$
DECLARE
  v_refunded NUMERIC;
  v_amount NUMERIC;
  v_status payment_status;
BEGIN
  IF TG_TABLE_NAME = 'refunds' THEN
    IF NEW.payment_id IS NOT NULL AND NEW.status = 'processed'
       AND (TG_OP = 'INSERT' OR OLD.status <> 'processed') THEN
      SELECT COALESCE(SUM(amount), 0) INTO v_refunded
        FROM refunds
       WHERE payment_id = NEW.payment_id AND status = 'processed';
      SELECT amount INTO v_amount FROM payments WHERE id = NEW.payment_id;
      v_status := CASE WHEN v_refunded >= v_amount
                       THEN 'refunded'::payment_status
                       ELSE 'partially_refunded'::payment_status END;
      UPDATE payments
         SET status = v_status
       WHERE id = NEW.payment_id
         AND status IN ('paid', 'partially_refunded')
         AND status IS DISTINCT FROM v_status;
    END IF;
    PERFORM recompute_payment_status(NEW.order_id);
  ELSIF NEW.order_id IS NOT NULL THEN
    PERFORM recompute_payment_status(NEW.order_id);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- 6) Function EXECUTE lockdown (0004 pattern) ----------------------------
--
-- The new guard functions are trigger-internal: fired by the trigger
-- machinery, which does not consult EXECUTE. Direct calls are
-- meaningless and refused, for PUBLIC and app_backend alike.
REVOKE ALL ON FUNCTION
  guard_payment_transition(),
  guard_wallet_txn_payment(),
  guard_refund_amount(),
  payments_sync_status()
FROM PUBLIC;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_backend') THEN
    RAISE NOTICE 'role app_backend does not exist; skipping function revokes';
    RETURN;
  END IF;
  REVOKE ALL ON FUNCTION
    guard_payment_transition(),
    guard_wallet_txn_payment(),
    guard_refund_amount(),
    payments_sync_status()
  FROM app_backend;
END $$;
