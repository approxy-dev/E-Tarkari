-- 0030 rider admin views
-- Runs on a migrated + demo-seeded DB (db:verify order); rolled back.
\set ON_ERROR_STOP off
\pset tuples_only on
\pset format unaligned
SET client_min_messages = warning;

CREATE TEMP TABLE results(seq serial, name text, ok boolean, detail text);

CREATE FUNCTION pg_temp.chk(p_name text, p_ok boolean, p_detail text DEFAULT '') RETURNS void AS $$
BEGIN INSERT INTO pg_temp.results(name, ok, detail) VALUES (p_name, COALESCE(p_ok, false), p_detail); END $$ LANGUAGE plpgsql;

CREATE FUNCTION pg_temp.err(p_name text, p_sql text, p_match text) RETURNS void AS $$
BEGIN
  BEGIN EXECUTE p_sql;
    INSERT INTO pg_temp.results(name, ok, detail) VALUES (p_name, false, 'NO ERROR (expected /' || p_match || '/)');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO pg_temp.results(name, ok, detail)
    VALUES (p_name, SQLERRM ILIKE '%' || p_match || '%', SQLERRM);
  END;
END $$ LANGUAGE plpgsql;

BEGIN;

SELECT pg_temp.chk('V1 rider 360 has one row per seeded rider',
  (SELECT count(*) FROM v_rider_admin_360) >= 3);
SELECT pg_temp.chk('V2 rider 360 carries location age, earnings, COD, commission',
  (SELECT latitude IS NOT NULL AND location_age_seconds IS NOT NULL
          AND rider_commission_rate = 85 AND per_delivery_bonus = 15
          AND cod_held IS NOT NULL AND earnings_total IS NOT NULL
     FROM v_rider_admin_360
    WHERE rider_id = '00000000-0000-4000-8000-000000000121'));
SELECT pg_temp.chk('V3 rider 360 exposes no identity material',
  NOT EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_name = 'v_rider_admin_360'
                 AND (column_name ILIKE '%citizenship%' OR column_name ILIKE '%license_no%')));
SELECT pg_temp.chk('V4 zone aggregates cover the Kathmandu stores',
  EXISTS (SELECT 1 FROM v_rider_zone_aggregates
           WHERE district = 'Kathmandu' AND zone_name = 'Thamel' AND stores >= 1));

SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name
       || CASE WHEN ok OR detail = '' THEN '' ELSE '   <-- ' || detail END
  FROM pg_temp.results ORDER BY seq;
SELECT '----';
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed, ' || count(*) || ' total'
  FROM pg_temp.results;

ROLLBACK;
