-- =====================================================================
-- 0014 — Rider money: payout idempotency, account-ref protection,
-- COD remittance bound (T6.08).
--
-- The money machinery itself is 0001's and stays: `v_rider_balance`
-- (unpaid earnings - COD cash held = net_payable),
-- `v_rider_cod_daily`, `create_rider_payout()` bundling every
-- unpaid earning under the rider row lock, `guard_rider_payout`
-- refusing a positive payout above net_payable minus open payouts
-- and a paid payout that does not equal its linked earnings, and
-- `sync_payout_earnings` marking earnings paid / releasing them on
-- reject. What the schema could not yet say:
--
--   * That a payout request is idempotent. The rider client
--     retries; without a key a retry after a lost response either
--     double-bundles (impossible — the earnings are linked) or
--     answers "nothing to pay out" for a request that succeeded.
--     `idempotency_key` is scoped to the rider (the payments
--     pattern, T5.02: `uq_payment_idempotency` is payer-scoped),
--     so two riders may use the same key. NULL for rows the API
--     did not create (COD remittances, ops inserts).
--
--   * That `account_ref` is financial PII, not a label. The API
--     stores AES-256-GCM ciphertext (base64, the EncryptionService
--     format the KYC numbers use, AAD purpose
--     `rider_payouts.account_ref`) and answers masked last-4 only,
--     so the column widens past VARCHAR(100) for the ciphertext.
--     The audit triggers snapshot the whole row, so they are
--     recreated redacting `account_ref` and `idempotency_key` —
--     neither belongs in a trail read by more roles and kept far
--     longer (the riders identity-column precedent).
--
--   * That a COD remittance (a negative payout row) cannot exceed
--     the cash the rider still holds. 0001's guard bounds only
--     positive payouts; an over-remittance would drive
--     `cod_outstanding` negative and inflate `net_payable` past
--     the earnings — money from nowhere. The guard now judges a
--     negative INSERT against `v_rider_balance.cod_outstanding`
--     under the same rider row lock it already takes, so two
--     admins remitting at once serialise and the second sees the
--     first's row. Only a `paid` remittance moves the view, so
--     the bound is judged for every negative insert regardless of
--     status: a negative row is a remittance record, never a
--     request.
--
--   * Which methods exist. `method` is a VARCHAR whose 0001
--     comment names bank/khalti/esewa/cash; the CHECK makes that
--     the rule (NULL stays allowed for ops rows that predate a
--     method decision). The API allowlist is the same four
--     (`RIDER_PAYOUT_METHODS` in shared enums).
--
-- No grant changes: `app_backend` already holds SELECT/INSERT/
-- UPDATE on `rider_payouts` and `rider_earnings` (0002 revokes
-- only DELETE on the payout tables), SELECT on both views, and
-- EXECUTE on `create_rider_payout` (0004) — verified against the
-- hardening check, which already asserts the function grant.
-- `guard_rider_payout` is replaced in place; its trigger, the
-- earnings-sync trigger and the function grants are untouched
-- (CREATE OR REPLACE keeps them).
--
-- Forward-only. Do NOT add BEGIN;/COMMIT; — scripts/db.mjs applies
-- each file with `psql -1 -f`, which already wraps it in a
-- transaction.
-- =====================================================================

ALTER TABLE rider_payouts
  ADD COLUMN idempotency_key VARCHAR(100),
  ALTER COLUMN account_ref TYPE VARCHAR(512),
  ADD CONSTRAINT chk_rider_payout_method
    CHECK (method IS NULL OR method IN ('bank', 'esewa', 'khalti', 'cash')),
  ADD CONSTRAINT chk_rider_payout_idempotency_key
    CHECK (idempotency_key IS NULL OR length(btrim(idempotency_key)) > 0);

CREATE UNIQUE INDEX uq_rider_payout_idempotency
  ON rider_payouts (rider_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- The payout queue is worked oldest-first by status; the rider's
-- own list is newest-first. One index serves both walks.
CREATE INDEX idx_rider_payouts_status_requested
  ON rider_payouts (status, requested_at, id);

-- guard_rider_payout, with the remittance bound added. Everything
-- else is 0001 verbatim: zero refused, rider row locked to
-- serialise per rider, positive payouts capped at net_payable
-- minus open payouts, terminal statuses final, paid only when
-- the linked earnings equal the amount.
CREATE OR REPLACE FUNCTION guard_rider_payout() RETURNS trigger AS $$
DECLARE bal NUMERIC; open_amt NUMERIC; linked NUMERIC; cod_due NUMERIC;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.amount = 0 THEN RAISE EXCEPTION 'payout amount cannot be zero'; END IF;
    PERFORM 1 FROM riders WHERE id = NEW.rider_id FOR UPDATE;                 -- serialise per rider
    IF NEW.amount > 0 THEN
      SELECT net_payable INTO bal FROM v_rider_balance WHERE rider_id = NEW.rider_id;
      SELECT COALESCE(SUM(amount), 0) INTO open_amt FROM rider_payouts
       WHERE rider_id = NEW.rider_id AND amount > 0 AND status IN ('requested','processing');
      IF NEW.amount > COALESCE(bal, 0) - open_amt THEN
        RAISE EXCEPTION 'payout % exceeds the available balance % (earnings minus COD cash held minus open payouts)',
                        NEW.amount, COALESCE(bal, 0) - open_amt;
      END IF;
    ELSE
      -- A negative row is a COD remittance: the rider handing cash
      -- back. It may not exceed the cash still held, or
      -- cod_outstanding goes negative and net_payable invents money.
      SELECT cod_outstanding INTO cod_due FROM v_rider_balance WHERE rider_id = NEW.rider_id;
      IF -NEW.amount > GREATEST(COALESCE(cod_due, 0), 0) THEN
        RAISE EXCEPTION 'cod remittance % exceeds the COD cash outstanding %',
                        -NEW.amount, GREATEST(COALESCE(cod_due, 0), 0);
      END IF;
    END IF;
  ELSE
    IF OLD.status IN ('paid','rejected','cancelled') AND NEW.status <> OLD.status THEN
      RAISE EXCEPTION 'payout is already %', OLD.status;
    END IF;
    IF NEW.status = 'paid' AND OLD.status <> 'paid' THEN
      IF NEW.amount > 0 THEN
        SELECT COALESCE(SUM(total_amount), 0) INTO linked FROM rider_earnings WHERE payout_id = NEW.id;
        IF linked <> NEW.amount THEN
          RAISE EXCEPTION 'payout % does not match the earnings linked to it (%); use create_rider_payout()', NEW.amount, linked;
        END IF;
      END IF;
      NEW.processed_at := COALESCE(NEW.processed_at, now());
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- The audit snapshot must not carry the account reference (even as
-- ciphertext it is needless) or the idempotency key.
DROP TRIGGER trg_audit_rider_payouts_i ON rider_payouts;
CREATE TRIGGER trg_audit_rider_payouts_i AFTER INSERT ON rider_payouts FOR EACH ROW
  EXECUTE FUNCTION audit_row_change('account_ref,idempotency_key');
DROP TRIGGER trg_audit_rider_payouts_u ON rider_payouts;
CREATE TRIGGER trg_audit_rider_payouts_u AFTER UPDATE ON rider_payouts FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION audit_row_change('account_ref,idempotency_key');
