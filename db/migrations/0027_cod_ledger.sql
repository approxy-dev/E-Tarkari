-- =====================================================================
-- 0027 — COD ledger: deposits with proof, daily reconciliation,
-- overdue auto-offline config (redesign Phase F).
--
-- Cash truth stays where it was: collected = paid COD `payments`
-- rows, remitted = negative `rider_payouts` rows, outstanding =
-- collected - remitted (`v_rider_balance`). What was missing is the
-- DEPOSIT as a first-class, provable event: a rider deposits cash
-- (bank/eSewa/Khalti/counter) with a proof upload, an admin
-- reconciles it, and confirmation writes the remittance payout row
-- in the same transaction — so the ledger view and the balance can
-- never disagree about whether cash came back. A rejected deposit
-- moves no money. Idempotency key is rider-scoped (the payout
-- pattern) so a retried submit cannot double-deposit.
--
-- Policy (Boss): deposit by 21:00 Kathmandu, cap on cash held,
-- auto-offline when overdue. `rider_cod_overdue()` is the one
-- definition, judged in the database: outstanding cash is overdue
-- when it exceeds `cod_cap_amount` at any hour, or when any cash
-- collected on/before today (Kathmandu) is still held at/after
-- `cod_deposit_deadline_hour`, or cash from a previous day is held
-- at any hour. `cod_overdue_auto_offline` switches enforcement;
-- the API checks it on go-online / reserve / claim and a maintenance
-- job forces online riders offline (never mid-delivery: busy riders
-- finish the package in hand first).
--
-- Forward-only; no BEGIN;/COMMIT;. DELETE revoked on deposits.
-- =====================================================================

CREATE TABLE cod_deposits (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rider_id         UUID NOT NULL REFERENCES riders(id),
  amount           NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  method           VARCHAR(20) NOT NULL
                     CHECK (method IN ('cash', 'bank', 'esewa', 'khalti')),
  proof_file_key   TEXT,
  reference        VARCHAR(100),
  deposit_date     DATE NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Kathmandu')::date,
  status           VARCHAR(20) NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending', 'confirmed', 'rejected')),
  submitted_by     UUID REFERENCES users(id),
  confirmed_by     UUID REFERENCES users(id),
  confirmed_at     TIMESTAMPTZ,
  rejection_reason TEXT,
  payout_id        UUID REFERENCES rider_payouts(id),
  idempotency_key  VARCHAR(100)
                     CHECK (idempotency_key IS NULL OR length(btrim(idempotency_key)) > 0),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_cod_deposit_confirmed
    CHECK (status <> 'confirmed' OR (confirmed_by IS NOT NULL AND confirmed_at IS NOT NULL)),
  CONSTRAINT chk_cod_deposit_rejected
    CHECK (status <> 'rejected' OR rejection_reason IS NOT NULL)
);
CREATE UNIQUE INDEX uq_cod_deposit_idempotency
  ON cod_deposits (rider_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX idx_cod_deposits_rider_date
  ON cod_deposits (rider_id, deposit_date DESC, created_at DESC);
CREATE INDEX idx_cod_deposits_pending
  ON cod_deposits (created_at) WHERE status = 'pending';

CREATE TRIGGER trg_cod_deposits_updated
  BEFORE UPDATE ON cod_deposits
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Per rider per Kathmandu day: collected vs deposited (confirmed
-- deposits) vs still held from that day's collections. Deposits are
-- attributed to their deposit_date; the running outstanding is
-- v_rider_balance's job, this view is the daily reconciliation.
CREATE VIEW v_rider_cod_ledger_daily AS
SELECT COALESCE(c.rider_id, d.rider_id) AS rider_id,
       COALESCE(c.day, d.day) AS day,
       COALESCE(c.orders, 0) AS orders,
       COALESCE(c.collected, 0)::numeric(14,2) AS collected,
       COALESCE(d.deposited, 0)::numeric(14,2) AS deposited,
       COALESCE(d.pending_deposit, 0)::numeric(14,2) AS pending_deposit
  FROM (SELECT collected_by_rider AS rider_id,
               (paid_at AT TIME ZONE 'Asia/Kathmandu')::date AS day,
               count(*) AS orders, sum(amount) AS collected
          FROM payments
         WHERE method = 'cod'
           AND status IN ('paid', 'partially_refunded', 'refunded')
           AND collected_by_rider IS NOT NULL
         GROUP BY collected_by_rider, (paid_at AT TIME ZONE 'Asia/Kathmandu')::date) c
  FULL JOIN (SELECT rider_id, deposit_date AS day,
                    sum(amount) FILTER (WHERE status = 'confirmed') AS deposited,
                    sum(amount) FILTER (WHERE status = 'pending') AS pending_deposit
               FROM cod_deposits
              GROUP BY rider_id, deposit_date) d
    ON d.rider_id = c.rider_id AND d.day = c.day;

GRANT SELECT ON v_rider_cod_ledger_daily TO app_backend;

INSERT INTO platform_settings (key, value, description) VALUES
  ('cod_deposit_deadline_hour', '21',
   'Kathmandu hour by which a rider must deposit collected COD cash (21 = 9 PM)'),
  ('cod_cap_amount', '5000',
   'Maximum COD cash (NPR) a rider may hold before auto-offline, at any hour'),
  ('cod_overdue_auto_offline', 'true',
   'When true, a rider with overdue COD cash is forced offline and cannot go online or take packages')
ON CONFLICT (key) DO NOTHING;

-- The one overdue definition. p_now is injectable for tests/jobs.
CREATE FUNCTION rider_cod_overdue(p_rider_id UUID, p_now TIMESTAMPTZ DEFAULT now())
RETURNS BOOLEAN AS $$
DECLARE
  v_outstanding NUMERIC;
  v_cap NUMERIC := setting_num('cod_cap_amount', 5000);
  v_deadline INT := setting_num('cod_deposit_deadline_hour', 21)::int;
  v_local TIMESTAMP := p_now AT TIME ZONE 'Asia/Kathmandu';
  v_oldest DATE;
BEGIN
  SELECT cod_outstanding INTO v_outstanding
    FROM v_rider_balance WHERE rider_id = p_rider_id;
  IF COALESCE(v_outstanding, 0) <= 0 THEN RETURN false; END IF;
  IF v_outstanding > v_cap THEN RETURN true; END IF;
  -- Oldest day with collections not yet covered by remittances:
  -- walk days oldest-first accumulating collected vs total remitted.
  SELECT min(day) INTO v_oldest FROM (
    SELECT day,
           sum(collected) OVER (ORDER BY day) AS cum_collected
      FROM v_rider_cod_daily WHERE rider_id = p_rider_id
  ) s
  WHERE s.cum_collected > COALESCE(
    (SELECT cod_remitted FROM v_rider_balance WHERE rider_id = p_rider_id), 0);
  IF v_oldest IS NULL THEN RETURN false; END IF;
  IF v_oldest < v_local::date THEN RETURN true; END IF;
  RETURN extract(hour FROM v_local)::int >= v_deadline;
END;
$$ LANGUAGE plpgsql STABLE;

REVOKE DELETE ON cod_deposits FROM app_backend;

-- Function privileges (0004 pattern): nothing for PUBLIC; the API
-- calls rider_cod_overdue directly and through the 0030 view.
REVOKE ALL ON FUNCTION rider_cod_overdue(UUID, TIMESTAMPTZ) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rider_cod_overdue(UUID, TIMESTAMPTZ) TO app_backend;
