-- =====================================================================
-- 0015 — Store settlement: fail releases orders, idempotent create,
-- note/failure reason (T6.09).
--
-- The money machinery itself is 0001's and stays:
-- `v_order_settlement` (delivered orders, `is_settled` flag),
-- `fill_store_payout_item` copying the order snapshot into the item
-- (delivered-only, same-store, pending payout), `sync_store_payout_
-- totals` deriving header gross/commission from the items, and
-- `store_payouts_derive_net` deriving net and refusing paid edits.
-- What the schema could not yet say:
--
--   * That a FAILED settlement gives its orders back. 0001's
--     UNIQUE(order_id) on store_payout_items plus the 0002 DELETE
--     revoke mean a failed batch would lock its orders forever:
--     the store could never be paid for them. Items now carry
--     `released_at`; the unique becomes partial (one ACTIVE item
--     per order — an order settles exactly once, a released item
--     is history), and `v_order_settlement.is_settled` ignores
--     released items. Releasing is an UPDATE (which app_backend
--     already holds), never a DELETE (0002's "payout records are
--     never deleted; corrections are new rows" stands), and a new
--     guard trigger allows it only NULL -> timestamp on a FAILED
--     payout, with the snapshot amounts immutable — a bug cannot
--     quietly un-settle a pending or paid batch. The failed
--     header keeps its totals (sync runs on item INSERT/DELETE
--     only), so the batch still shows what failed, items and all.
--
--   * That settlement creation is idempotent (roadmap §3 rule 11:
--     payout creation gets the payments treatment). The admin
--     console retries; without a key a retry after a lost response
--     answers "already settled" for a batch that succeeded.
--     `idempotency_key` is scoped to the store (the rider-payout
--     pattern, T6.08), NULL for ops rows. The audit triggers are
--     recreated redacting it (the 0014 precedent).
--
--   * Why a batch was created / why it failed. `note` (the admin's
--     create note) and `failure_reason` (shown to the store, the
--     rider-payout reject-note precedent) — 0001 had neither, so a
--     fail reason would have lived only in the audit trail.
--
--   * The settlement state machine in full. 0001's derive-net
--     trigger refused paid edits but let `failed -> paid` (or
--     `processing -> pending`) through, and a failed batch's
--     amounts could still be edited. The replaced function keeps
--     0001's net derivation and paid stamp, adds the failed stamp,
--     refuses any edit of a paid/failed batch's money or store,
--     and refuses transitions outside pending -> processing ->
--     paid/failed (same-state updates stay allowed: the totals
--     sync and the reference stamp are same-state writes).
--
-- No table/view grant changes: `app_backend` already holds
-- SELECT/INSERT/UPDATE on both payout tables and SELECT on the
-- view (0002 revokes only DELETE) — verified against the
-- hardening check. The one new function is trigger-internal, so
-- its default PUBLIC EXECUTE is revoked (the 0004/0011 pattern;
-- a trigger needs no grant to fire).
--
-- Forward-only. Do NOT add BEGIN;/COMMIT; — scripts/db.mjs applies
-- each file with `psql -1 -f`, which already wraps it in a
-- transaction.
-- =====================================================================

ALTER TABLE store_payouts
  ADD COLUMN note VARCHAR(500),
  ADD COLUMN failure_reason VARCHAR(500),
  ADD COLUMN idempotency_key VARCHAR(100),
  ADD CONSTRAINT chk_store_payout_idempotency_key
    CHECK (idempotency_key IS NULL OR length(btrim(idempotency_key)) > 0);

CREATE UNIQUE INDEX uq_store_payout_idempotency
  ON store_payouts (store_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- The admin queue is worked oldest-first by status; the store's
-- own list is newest-first. One index each.
CREATE INDEX idx_store_payouts_status_created
  ON store_payouts (status, created_at, id);
CREATE INDEX idx_store_payouts_store_created
  ON store_payouts (store_id, created_at, id);

-- One ACTIVE item per order. The 0001 column UNIQUE becomes a
-- partial unique so a failed batch's released items stay as
-- history beside the re-settlement's new items.
ALTER TABLE store_payout_items
  ADD COLUMN released_at TIMESTAMPTZ;
ALTER TABLE store_payout_items
  DROP CONSTRAINT store_payout_items_order_id_key;
CREATE UNIQUE INDEX uq_store_payout_item_order_active
  ON store_payout_items (order_id)
  WHERE released_at IS NULL;

-- is_settled now means "in a batch that still holds the order":
-- a released item (its batch failed) does not settle the order.
CREATE OR REPLACE VIEW v_order_settlement AS
SELECT o.id                                              AS order_id,
       o.store_id,
       o.store_gross_amount,
       o.commission_amount,
       o.store_net_amount,
       o.total                                           AS customer_total,
       o.delivery_fee,
       o.delivery_discount,
       o.rider_fee,
       (o.delivery_fee - o.delivery_discount - o.rider_fee) AS delivery_margin,
       o.delivered_at,
       (i.order_id IS NOT NULL)                          AS is_settled
  FROM orders o
  LEFT JOIN store_payout_items i
         ON i.order_id = o.id AND i.released_at IS NULL
 WHERE o.status = 'delivered';

-- Items are snapshot history: amounts, payout and order never
-- change, and the only write after insert is releasing the item
-- from a failed payout (NULL -> timestamp, once).
CREATE FUNCTION guard_store_payout_item_update() RETURNS trigger AS $$
DECLARE st settlement_status;
BEGIN
  IF NEW.payout_id <> OLD.payout_id OR NEW.order_id <> OLD.order_id
     OR NEW.gross_amount <> OLD.gross_amount
     OR NEW.commission_amount <> OLD.commission_amount
     OR NEW.net_amount <> OLD.net_amount THEN
    RAISE EXCEPTION 'store payout item amounts are immutable';
  END IF;
  IF NEW.released_at IS DISTINCT FROM OLD.released_at THEN
    SELECT status INTO st FROM store_payouts WHERE id = OLD.payout_id;
    IF OLD.released_at IS NOT NULL OR NEW.released_at IS NULL OR st <> 'failed' THEN
      RAISE EXCEPTION 'store payout items can only be released from a failed payout';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_payout_item_update_guard BEFORE UPDATE ON store_payout_items
  FOR EACH ROW EXECUTE FUNCTION guard_store_payout_item_update();

-- store_payouts_derive_net, with the state machine completed.
-- 0001 verbatim: net derives, paid stamps processed_at, paid
-- money/store edits refused. Added: failed is equally final and
-- immutable, failed stamps processed_at, and no transition walks
-- backwards or out of a terminal state.
CREATE OR REPLACE FUNCTION store_payouts_derive_net() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status IN ('paid', 'failed')
       AND (NEW.status <> OLD.status OR NEW.adjustment <> OLD.adjustment
            OR NEW.refund_amount <> OLD.refund_amount
            OR NEW.gross_amount <> OLD.gross_amount
            OR NEW.commission_amount <> OLD.commission_amount
            OR NEW.store_id <> OLD.store_id) THEN
      RAISE EXCEPTION '% store payouts are immutable', OLD.status;
    END IF;
    IF NEW.status <> OLD.status
       AND NOT (OLD.status = 'pending' AND NEW.status IN ('processing', 'paid', 'failed'))
       AND NOT (OLD.status = 'processing' AND NEW.status IN ('paid', 'failed')) THEN
      RAISE EXCEPTION 'invalid store payout transition: % -> %', OLD.status, NEW.status;
    END IF;
  END IF;
  NEW.net_amount := NEW.gross_amount - NEW.commission_amount - NEW.refund_amount + NEW.adjustment;
  IF NEW.status IN ('paid', 'failed') THEN
    NEW.processed_at := COALESCE(NEW.processed_at, now());
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- The audit snapshot must not carry the idempotency key (the
-- 0014 precedent). Note and failure_reason stay: they are the
-- admin's own words, shown to the store.
DROP TRIGGER trg_audit_store_payouts_i ON store_payouts;
CREATE TRIGGER trg_audit_store_payouts_i AFTER INSERT ON store_payouts FOR EACH ROW
  EXECUTE FUNCTION audit_row_change('idempotency_key');
DROP TRIGGER trg_audit_store_payouts_u ON store_payouts;
CREATE TRIGGER trg_audit_store_payouts_u AFTER UPDATE ON store_payouts FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status OR OLD.adjustment IS DISTINCT FROM NEW.adjustment)
  EXECUTE FUNCTION audit_row_change('idempotency_key');

-- EXECUTE lockdown for the one new function (0004 pattern).
REVOKE ALL ON FUNCTION guard_store_payout_item_update() FROM PUBLIC;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_backend') THEN
    RAISE NOTICE 'role app_backend does not exist; skipping function revokes';
    RETURN;
  END IF;
  REVOKE ALL ON FUNCTION guard_store_payout_item_update() FROM app_backend;
END $$;
