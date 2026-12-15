-- 0029 home feed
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

SELECT pg_temp.chk('F1 seeded flash deal is live on the showcase tomato',
  EXISTS (SELECT 1 FROM flash_deals
           WHERE store_id = '00000000-0000-4000-8000-000000001001'
             AND is_active AND starts_at <= now() AND ends_at > now()
             AND deal_price < original_price));
SELECT pg_temp.err('F2 deal price must stay below original',
  $q$INSERT INTO flash_deals(store_id, product_id, variant_id, title_en, title_ne,
       original_price, deal_price, starts_at, ends_at)
     VALUES ('00000000-0000-4000-8000-000000001001',
             '00000000-0000-4000-8000-000000002001',
             '00000000-0000-4000-8000-000000003001', 'x', 'x', 100, 100,
             now(), now() + interval '1 day')$q$, 'chk_flash_deal_price');
SELECT claim_flash_deal_stock('00000000-0000-4000-8000-000000000701', 50) AS f3_first \gset
SELECT claim_flash_deal_stock('00000000-0000-4000-8000-000000000701', 1) AS f3_second \gset
SELECT pg_temp.chk('F3 claim_flash_deal_stock takes stock atomically, cap refuses',
  :'f3_first'::boolean AND NOT :'f3_second'::boolean
  AND (SELECT sold_count = 50 FROM flash_deals
        WHERE id = '00000000-0000-4000-8000-000000000701'));
SELECT pg_temp.chk('F4 banner targeting columns + seeded Kathmandu banner',
  EXISTS (SELECT 1 FROM banners WHERE target_district = 'Kathmandu'
            AND placement = 'home_top' AND target_audience = 'all'));
SELECT pg_temp.chk('F5 top categories featured on home with ordering',
  (SELECT count(*) FROM categories
    WHERE parent_id IS NULL AND is_featured_home) >= 8);
SELECT pg_temp.chk('F6 search synonyms seeded (golbheda -> tomato)',
  EXISTS (SELECT 1 FROM search_synonyms WHERE term = 'golbheda' AND synonym = 'tomato'));

SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name
       || CASE WHEN ok OR detail = '' THEN '' ELSE '   <-- ' || detail END
  FROM pg_temp.results ORDER BY seq;
SELECT '----';
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed, ' || count(*) || ' total'
  FROM pg_temp.results;

ROLLBACK;
