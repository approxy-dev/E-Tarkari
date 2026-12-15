-- =====================================================================
-- 0028 — Commission rules + earning breakdown snapshot
-- (redesign Phase F). Boss model: rider earns 85% of the gross
-- delivery fee + Rs 15 per delivery, configurable per rider and by
-- rule (zone / distance / peak hour).
--
-- Resolution order at delivery, judged in the database
-- (`resolve_rider_commission`):
--   1. the highest-priority ACTIVE non-default rule matching the
--      store's zone name (delivery_zones covering the drop point, or
--      the store municipality/district), the delivery distance band
--      and the Kathmandu peak-hour window;
--   2. otherwise the rider's own negotiated rate/bonus;
--   3. the seeded default rule (85% + Rs 15) is the platform
--      fallback and the value new riders are seeded with
--      (`default_rider_commission_pct` moves 100 -> 85 and
--      `default_rider_per_delivery_bonus` = 15 is added; existing
--      riders keep their negotiated values).
-- Peak/distance example rules seed INACTIVE: activating one changes
-- real pay, so that is an admin decision, not a migration side
-- effect. The admin API manages rules.
--
-- Snapshot: at delivery the resolved fee/%/bonus/rule are frozen on
-- the order and copied onto the earning row, so a later rule or
-- rate change never rewrites a statement. Snapshot columns are
-- immutable once set (guard trigger), paid or not.
--
-- Forward-only; no BEGIN;/COMMIT;. DELETE revoked on rules (a rule
-- that paid someone is history; deactivate instead).
-- =====================================================================

CREATE TABLE commission_rules (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name_en             VARCHAR(120) NOT NULL,
  name_ne             VARCHAR(120) NOT NULL,
  zone_name           VARCHAR(100),
  min_distance_m      INT CHECK (min_distance_m IS NULL OR min_distance_m >= 0),
  max_distance_m      INT CHECK (max_distance_m IS NULL OR max_distance_m > 0),
  peak_start_hour     SMALLINT CHECK (peak_start_hour IS NULL OR peak_start_hour BETWEEN 0 AND 23),
  peak_end_hour       SMALLINT CHECK (peak_end_hour IS NULL OR peak_end_hour BETWEEN 1 AND 24),
  commission_pct      NUMERIC(5,2) NOT NULL CHECK (commission_pct BETWEEN 0 AND 100),
  per_delivery_bonus  NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (per_delivery_bonus >= 0),
  priority            INT NOT NULL DEFAULT 0,
  is_default          BOOLEAN NOT NULL DEFAULT false,
  is_active           BOOLEAN NOT NULL DEFAULT true,
  starts_at           TIMESTAMPTZ,
  ends_at             TIMESTAMPTZ,
  created_by          UUID REFERENCES users(id),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_commission_distance_band
    CHECK (min_distance_m IS NULL OR max_distance_m IS NULL OR max_distance_m > min_distance_m),
  CONSTRAINT chk_commission_peak_window
    CHECK ((peak_start_hour IS NULL) = (peak_end_hour IS NULL)
           AND (peak_start_hour IS NULL OR peak_end_hour > peak_start_hour)),
  CONSTRAINT chk_commission_window
    CHECK (ends_at IS NULL OR starts_at IS NULL OR ends_at > starts_at)
);
CREATE UNIQUE INDEX uq_commission_rule_default
  ON commission_rules (is_default) WHERE is_default;
CREATE INDEX idx_commission_rules_active
  ON commission_rules (priority DESC) WHERE is_active AND NOT is_default;

CREATE TRIGGER trg_commission_rules_updated
  BEFORE UPDATE ON commission_rules
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

INSERT INTO commission_rules
  (name_en, name_ne, commission_pct, per_delivery_bonus, priority, is_default, is_active)
VALUES
  ('Platform default', 'प्लेटफर्म पूर्वनिर्धारित', 85, 15, 0, true, true),
  ('Evening peak (example, inactive)', 'साँझको व्यस्त समय (उदाहरण, निष्क्रिय)',
   85, 25, 10, false, false),
  ('Long distance over 4 km (example, inactive)', '४ किमीभन्दा टाढा (उदाहरण, निष्क्रिय)',
   90, 15, 5, false, false);
-- The example rows carry their match criteria; set them explicitly
-- so the seed above stays readable.
UPDATE commission_rules SET peak_start_hour = 17, peak_end_hour = 20
 WHERE name_en LIKE 'Evening peak%';
UPDATE commission_rules SET min_distance_m = 4000
 WHERE name_en LIKE 'Long distance%';

-- Boss model becomes the onboarding seed. Only the setting moves;
-- existing riders keep their negotiated rate/bonus.
UPDATE platform_settings SET value = '85'::jsonb
 WHERE key = 'default_rider_commission_pct';
INSERT INTO platform_settings (key, value, description) VALUES
  ('default_rider_per_delivery_bonus', '15',
   'Per-delivery bonus (NPR) seeded onto a rider profile at onboarding; Boss model is 85% of the delivery fee + Rs 15')
ON CONFLICT (key) DO NOTHING;

-- Frozen breakdown on the order (set at delivery) and the earning.
ALTER TABLE orders
  ADD COLUMN rider_commission_pct_snapshot NUMERIC(5,2),
  ADD COLUMN rider_bonus_snapshot NUMERIC(12,2),
  ADD COLUMN commission_rule_id UUID REFERENCES commission_rules(id);
ALTER TABLE rider_earnings
  ADD COLUMN delivery_fee_snapshot NUMERIC(12,2),
  ADD COLUMN commission_pct_snapshot NUMERIC(5,2),
  ADD COLUMN commission_amount NUMERIC(12,2),
  ADD COLUMN bonus_amount NUMERIC(12,2),
  ADD COLUMN distance_m_snapshot INT,
  ADD COLUMN commission_rule_id UUID REFERENCES commission_rules(id),
  ADD COLUMN breakdown JSONB;

-- Resolve the effective commission for one delivery. Zone matches a
-- delivery_zones name covering the drop point, or the store's
-- municipality/district (case-insensitive); NULL zone matches any.
CREATE FUNCTION resolve_rider_commission(
  p_rider_id UUID, p_store_id UUID, p_delivery_location GEOGRAPHY,
  p_distance_m INT, p_at TIMESTAMPTZ DEFAULT now())
RETURNS TABLE (commission_pct NUMERIC, per_delivery_bonus NUMERIC, rule_id UUID) AS $$
DECLARE
  v_hour INT := extract(hour FROM p_at AT TIME ZONE 'Asia/Kathmandu')::int;
BEGIN
  RETURN QUERY
  SELECT r.commission_pct, r.per_delivery_bonus, r.id
    FROM commission_rules r
    JOIN stores s ON s.id = p_store_id
   WHERE r.is_active AND NOT r.is_default
     AND (r.starts_at IS NULL OR r.starts_at <= p_at)
     AND (r.ends_at IS NULL OR r.ends_at > p_at)
     AND (r.min_distance_m IS NULL OR COALESCE(p_distance_m, 0) >= r.min_distance_m)
     AND (r.max_distance_m IS NULL OR COALESCE(p_distance_m, 0) < r.max_distance_m)
     AND (r.peak_start_hour IS NULL
          OR (v_hour >= r.peak_start_hour AND v_hour < r.peak_end_hour))
     AND (r.zone_name IS NULL
          OR lower(r.zone_name) IN (lower(s.municipality), lower(s.district))
          OR EXISTS (SELECT 1 FROM delivery_zones dz
                      WHERE dz.store_id = s.id AND dz.is_active
                        AND lower(dz.name) = lower(r.zone_name)
                        AND ST_Covers(dz.area, p_delivery_location)))
   ORDER BY r.priority DESC, r.created_at
   LIMIT 1;
  IF FOUND THEN RETURN; END IF;
  RETURN QUERY
  SELECT rd.rider_commission_rate, rd.per_delivery_bonus, NULL::uuid
    FROM riders rd WHERE rd.id = p_rider_id;
  IF FOUND THEN RETURN; END IF;
  RETURN QUERY
  SELECT r.commission_pct, r.per_delivery_bonus, r.id
    FROM commission_rules r WHERE r.is_default AND r.is_active LIMIT 1;
END;
$$ LANGUAGE plpgsql STABLE;

-- Runs after trg_orders_transition (name sorts last among the
-- BEFORE UPDATE triggers) so the resolved snapshot is the final
-- rider_fee; the transition trigger's rider-rate computation is the
-- fallback this refines, never a second source of truth.
CREATE FUNCTION snapshot_rider_commission() RETURNS trigger AS $$
DECLARE v RECORD;
BEGIN
  IF NEW.status = 'delivered' AND OLD.status <> 'delivered'
     AND NEW.rider_id IS NOT NULL THEN
    SELECT * INTO v FROM resolve_rider_commission(
      NEW.rider_id, NEW.store_id, NEW.delivery_location,
      NEW.delivery_distance_m, now());
    IF FOUND THEN
      NEW.rider_commission_pct_snapshot := v.commission_pct;
      NEW.rider_bonus_snapshot := v.per_delivery_bonus;
      NEW.commission_rule_id := v.rule_id;
      -- GROSS fee, as before: free-delivery promos are platform cost.
      NEW.rider_fee := round(NEW.delivery_fee * v.commission_pct / 100, 2)
                       + v.per_delivery_bonus;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_orders_z_commission_snapshot
  BEFORE UPDATE OF status ON orders
  FOR EACH ROW EXECUTE FUNCTION snapshot_rider_commission();

-- Copy the frozen breakdown onto the earning row the delivery
-- trigger inserts, in the same transaction.
CREATE FUNCTION fill_earning_breakdown() RETURNS trigger AS $$
DECLARE o orders%ROWTYPE;
BEGIN
  SELECT * INTO o FROM orders WHERE id = NEW.order_id;
  IF FOUND AND o.rider_commission_pct_snapshot IS NOT NULL THEN
    NEW.delivery_fee_snapshot := o.delivery_fee;
    NEW.commission_pct_snapshot := o.rider_commission_pct_snapshot;
    NEW.commission_amount := round(o.delivery_fee * o.rider_commission_pct_snapshot / 100, 2);
    NEW.bonus_amount := COALESCE(o.rider_bonus_snapshot, 0);
    NEW.distance_m_snapshot := o.delivery_distance_m;
    NEW.commission_rule_id := o.commission_rule_id;
    NEW.breakdown := jsonb_build_object(
      'deliveryFee', o.delivery_fee,
      'commissionPct', o.rider_commission_pct_snapshot,
      'commissionAmount', NEW.commission_amount,
      'bonusAmount', NEW.bonus_amount,
      'ruleId', o.commission_rule_id);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_rider_earning_breakdown
  BEFORE INSERT ON rider_earnings
  FOR EACH ROW EXECUTE FUNCTION fill_earning_breakdown();

-- Snapshot immutability joins the paid-earning freeze: once a
-- breakdown is frozen it never changes, whatever the status.
CREATE OR REPLACE FUNCTION guard_earning_immutable() RETURNS trigger AS $$
BEGIN
  IF OLD.breakdown IS NOT NULL AND (
       NEW.delivery_fee_snapshot IS DISTINCT FROM OLD.delivery_fee_snapshot
    OR NEW.commission_pct_snapshot IS DISTINCT FROM OLD.commission_pct_snapshot
    OR NEW.commission_amount IS DISTINCT FROM OLD.commission_amount
    OR NEW.bonus_amount IS DISTINCT FROM OLD.bonus_amount
    OR NEW.distance_m_snapshot IS DISTINCT FROM OLD.distance_m_snapshot
    OR NEW.commission_rule_id IS DISTINCT FROM OLD.commission_rule_id
    OR NEW.breakdown IS DISTINCT FROM OLD.breakdown) THEN
    RAISE EXCEPTION 'rider earning breakdown snapshot is immutable';
  END IF;
  IF OLD.status = 'paid' AND (
       NEW.status         <> 'paid'
    OR NEW.rider_id       <> OLD.rider_id
    OR NEW.order_id       <> OLD.order_id
    OR NEW.base_fee       <> OLD.base_fee
    OR NEW.distance_bonus <> OLD.distance_bonus
    OR NEW.tip_amount     <> OLD.tip_amount
    OR NEW.adjustment     <> OLD.adjustment
    OR NEW.payout_id IS DISTINCT FROM OLD.payout_id) THEN
    RAISE EXCEPTION 'paid rider earnings are immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

REVOKE DELETE ON commission_rules FROM app_backend;

-- Function privileges (0004 pattern): trigger functions are nobody's
-- API; resolve_rider_commission is called by the API for estimates.
REVOKE ALL ON FUNCTION resolve_rider_commission(UUID, UUID, GEOGRAPHY, INT, TIMESTAMPTZ),
  snapshot_rider_commission(), fill_earning_breakdown() FROM PUBLIC;
REVOKE ALL ON FUNCTION snapshot_rider_commission(), fill_earning_breakdown() FROM app_backend;
GRANT EXECUTE ON FUNCTION resolve_rider_commission(UUID, UUID, GEOGRAPHY, INT, TIMESTAMPTZ)
  TO app_backend;
