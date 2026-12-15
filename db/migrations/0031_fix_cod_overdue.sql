-- 0031: fix rider_cod_overdue (0027) — v_rider_cod_daily exposes
-- `cod_collected`, not `collected`; plpgsql deferred the error to
-- first call with outstanding cash under the cap. Forward-only
-- replacement; 0027 is not edited.

CREATE OR REPLACE FUNCTION rider_cod_overdue(p_rider_id UUID, p_now TIMESTAMPTZ DEFAULT now())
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
  SELECT min(day) INTO v_oldest FROM (
    SELECT day,
           sum(cod_collected) OVER (ORDER BY day) AS cum_collected
      FROM v_rider_cod_daily WHERE rider_id = p_rider_id
  ) s
  WHERE s.cum_collected > COALESCE(
    (SELECT cod_remitted FROM v_rider_balance WHERE rider_id = p_rider_id), 0);
  IF v_oldest IS NULL THEN RETURN false; END IF;
  IF v_oldest < v_local::date THEN RETURN true; END IF;
  RETURN extract(hour FROM v_local)::int >= v_deadline;
END;
$$ LANGUAGE plpgsql STABLE;

REVOKE ALL ON FUNCTION rider_cod_overdue(UUID, TIMESTAMPTZ) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rider_cod_overdue(UUID, TIMESTAMPTZ) TO app_backend;
