-- 0032 flash-deal pricing end to end
-- Runs on a migrated + demo-seeded DB (db:verify order); rolled back.
\set ON_ERROR_STOP off
\pset tuples_only on
\pset format unaligned
SET client_min_messages = warning;

CREATE TEMP TABLE results(seq serial, name text, ok boolean, detail text);
CREATE FUNCTION pg_temp.chk(p_name text, p_ok boolean, p_detail text DEFAULT '') RETURNS void AS $$
BEGIN INSERT INTO pg_temp.results(name, ok, detail) VALUES (p_name, COALESCE(p_ok, false), p_detail); END $$ LANGUAGE plpgsql;
CREATE FUNCTION pg_temp.mkorder(p_id uuid, p_qty numeric) RETURNS void AS $$
BEGIN
  INSERT INTO orders(id, store_id, customer_id, recipient_name, recipient_phone,
                     delivery_address_text, delivery_location, payment_method)
  VALUES (p_id, '00000000-0000-4000-8000-000000001001',
          '00000000-0000-4000-8000-000000000011', 'R', '+9779810000011',
          'Thamel Marg, Thamel, Kathmandu',
          ST_SetSRID(ST_MakePoint(85.3130, 27.7160), 4326)::geography, 'cod');
  INSERT INTO order_items(order_id, variant_id, quantity)
  VALUES (p_id, '00000000-0000-4000-8000-000000003001', p_qty);
  EXECUTE 'SET CONSTRAINTS ALL IMMEDIATE';
  EXECUTE 'SET CONSTRAINTS ALL DEFERRED';
END $$ LANGUAGE plpgsql;

BEGIN;
-- Seeded deal: tomato Rs100 -> Rs79, cap 50, sold 0.
SELECT pg_temp.mkorder('00000000-0000-4000-8000-000000009001', 2);
SELECT pg_temp.chk('D1 order inside cap charges deal price, sold_count moves',
  (SELECT unit_price = 79 AND original_unit_price = 100 AND flash_deal_qty = 2
          AND line_total = 158 AND discount_amount = 0
     FROM order_items WHERE order_id = '00000000-0000-4000-8000-000000009001')
  AND (SELECT subtotal = 158 FROM orders WHERE id = '00000000-0000-4000-8000-000000009001')
  AND (SELECT sold_count = 2 FROM flash_deals
        WHERE id = '00000000-0000-4000-8000-000000000701'));

-- Fractional claim: 0.5 kg more.
SELECT pg_temp.mkorder('00000000-0000-4000-8000-000000009002', 0.5);
SELECT pg_temp.chk('D2 fractional quantity claims fractional deal stock',
  (SELECT line_total = 39.50 AND flash_deal_qty = 0.5
     FROM order_items WHERE order_id = '00000000-0000-4000-8000-000000009002')
  AND (SELECT sold_count = 2.5 FROM flash_deals
        WHERE id = '00000000-0000-4000-8000-000000000701'));

-- Straddle the cap: only 0.5 kg of deal left, order 2 kg.
UPDATE flash_deals SET sold_count = 49.5
 WHERE id = '00000000-0000-4000-8000-000000000701';
SELECT pg_temp.mkorder('00000000-0000-4000-8000-000000009003', 2);
SELECT pg_temp.chk('D3 cap-straddling line blends deal + regular',
  (SELECT unit_price = 100 AND flash_deal_qty = 0.5
          AND discount_amount = 10.50 AND line_total = 189.50
     FROM order_items WHERE order_id = '00000000-0000-4000-8000-000000009003')
  AND (SELECT sold_count = 50 FROM flash_deals
        WHERE id = '00000000-0000-4000-8000-000000000701'));

-- Exhausted cap: regular price, no deal snapshot.
SELECT pg_temp.mkorder('00000000-0000-4000-8000-000000009004', 1);
SELECT pg_temp.chk('D4 exhausted deal charges regular price',
  (SELECT unit_price = 100 AND flash_deal_id IS NULL AND line_total = 100
     FROM order_items WHERE order_id = '00000000-0000-4000-8000-000000009004'));

-- Cancellation returns the claimed quantity exactly once.
UPDATE orders SET status = 'cancelled', cancellation_reason = 'test'
 WHERE id = '00000000-0000-4000-8000-000000009003';
SELECT pg_temp.chk('D5 cancelling returns claimed deal stock',
  (SELECT sold_count = 49.5 FROM flash_deals
    WHERE id = '00000000-0000-4000-8000-000000000701'));

-- Expired deal never applies.
UPDATE flash_deals SET ends_at = now() - interval '1 minute',
       starts_at = now() - interval '2 days', sold_count = 0
 WHERE id = '00000000-0000-4000-8000-000000000701';
SELECT pg_temp.mkorder('00000000-0000-4000-8000-000000009005', 1);
SELECT pg_temp.chk('D6 expired deal charges regular price, claims nothing',
  (SELECT unit_price = 100 AND flash_deal_id IS NULL AND line_total = 100
     FROM order_items WHERE order_id = '00000000-0000-4000-8000-000000009005')
  AND (SELECT sold_count = 0 FROM flash_deals
        WHERE id = '00000000-0000-4000-8000-000000000701'));

SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name
       || CASE WHEN ok OR detail = '' THEN '' ELSE '   <-- ' || detail END
  FROM pg_temp.results ORDER BY seq;
SELECT '----';
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed, ' || count(*) || ' total'
  FROM pg_temp.results;
ROLLBACK;
