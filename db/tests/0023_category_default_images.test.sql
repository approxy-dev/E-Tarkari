-- =====================================================================
-- E-Tarkari SQL tests for migration 0023 (category default images).
-- Runs against a database with 0001-0023 applied + demo seed (the
-- db:verify order); rolled back, leaves nothing behind.
-- =====================================================================
\set ON_ERROR_STOP off
\pset tuples_only on
\pset format unaligned
SET client_min_messages = warning;

CREATE TEMP TABLE results(seq serial, name text, ok boolean, detail text);

CREATE FUNCTION pg_temp.chk(p_name text, p_ok boolean, p_detail text DEFAULT '') RETURNS void AS $$
BEGIN INSERT INTO pg_temp.results(name, ok, detail) VALUES (p_name, COALESCE(p_ok, false), p_detail); END $$ LANGUAGE plpgsql;

BEGIN;

SELECT pg_temp.chk('D1 all eight platform categories carry their system default image',
  (SELECT count(*) FROM categories
    WHERE slug IN ('leafy-greens','root-vegetables','gourds-squash','beans-peas',
                   'tomato-chili','fruits','herbs-spices','eggs-dairy')
      AND image_url = '/api/v1/default-images/categories/' || slug || '.webp') = 8);

SELECT pg_temp.chk('D2 showcase store has logo + banner defaults',
  EXISTS (SELECT 1 FROM stores
           WHERE slug = 'fresh-tarkari-dhangadhi'
             AND logo_url = '/api/v1/default-images/store/store-logo.webp'
             AND banner_url = '/api/v1/default-images/store/store-banner.webp'));

SELECT pg_temp.chk('D3 showcase store has 24 imaged products',
  (SELECT count(*) FROM products p JOIN stores s ON s.id = p.store_id
    WHERE s.slug = 'fresh-tarkari-dhangadhi'
      AND p.image_url LIKE '/api/v1/default-images/products/%.webp') = 24);

SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name
       || CASE WHEN ok OR detail = '' THEN '' ELSE '   <-- ' || detail END
  FROM pg_temp.results ORDER BY seq;
SELECT '----';
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed, ' || count(*) || ' total'
  FROM pg_temp.results;

ROLLBACK;
