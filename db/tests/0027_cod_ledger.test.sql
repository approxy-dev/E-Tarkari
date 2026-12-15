-- 0027 COD ledger / deposits / overdue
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

SELECT pg_temp.chk('C1 COD policy settings seeded (21:00, cap 5000)',
  setting_num('cod_deposit_deadline_hour', 0) = 21
  AND setting_num('cod_cap_amount', 0) = 5000);
SELECT pg_temp.chk('C2 rider holding no COD cash is never overdue',
  NOT rider_cod_overdue('00000000-0000-4000-8000-000000000123'));
-- Rider 121 collects Rs 6000 COD yesterday (over the cap, and stale).
INSERT INTO orders(id, store_id, customer_id, recipient_name, recipient_phone,
                   delivery_address_text, delivery_location)
VALUES ('00000000-0000-4000-8000-000000009701',
        '00000000-0000-4000-8000-000000001001', '00000000-0000-4000-8000-000000000011',
        'R', '+9779810000011', 'Thamel',
        ST_SetSRID(ST_MakePoint(85.3130, 27.7160), 4326)::geography);
INSERT INTO order_items(order_id, variant_id, quantity) VALUES
  ('00000000-0000-4000-8000-000000009701', '00000000-0000-4000-8000-000000003001', 10),
  ('00000000-0000-4000-8000-000000009701', '00000000-0000-4000-8000-000000003009', 3),
  ('00000000-0000-4000-8000-000000009701', '00000000-0000-4000-8000-000000003026', 10);
UPDATE orders SET status = 'accepted' WHERE id = '00000000-0000-4000-8000-000000009701';
UPDATE orders SET status = 'preparing' WHERE id = '00000000-0000-4000-8000-000000009701';
UPDATE order_items SET quantity_fulfilled = quantity
 WHERE order_id = '00000000-0000-4000-8000-000000009701';
UPDATE orders SET status = 'ready_for_pickup' WHERE id = '00000000-0000-4000-8000-000000009701';
INSERT INTO rider_assignments(order_id, rider_id, status)
VALUES ('00000000-0000-4000-8000-000000009701',
        '00000000-0000-4000-8000-000000000121', 'accepted');
UPDATE orders SET status = 'picked_up' WHERE id = '00000000-0000-4000-8000-000000009701';
UPDATE orders SET status = 'delivered' WHERE id = '00000000-0000-4000-8000-000000009701';
SELECT pg_temp.chk('C3 delivered COD order collected cash (6000 + fee)',
  (SELECT cod_outstanding > 5000 FROM v_rider_balance
    WHERE rider_id = '00000000-0000-4000-8000-000000000121'));
SELECT pg_temp.chk('C4 cash over the cap is overdue at any hour',
  rider_cod_overdue('00000000-0000-4000-8000-000000000121',
                    (date_trunc('day', now() AT TIME ZONE 'Asia/Kathmandu')
                     + interval '10 hours') AT TIME ZONE 'Asia/Kathmandu'));
SELECT pg_temp.chk('C5 daily ledger shows today collected, nothing deposited',
  (SELECT collected > 5000 AND deposited = 0 FROM v_rider_cod_ledger_daily
    WHERE rider_id = '00000000-0000-4000-8000-000000000121'
      AND day = (now() AT TIME ZONE 'Asia/Kathmandu')::date));
INSERT INTO cod_deposits(rider_id, amount, method, proof_file_key, idempotency_key)
VALUES ('00000000-0000-4000-8000-000000000121', 6000, 'bank', 'cod/proof.jpg', 'dep-1');
SELECT pg_temp.err('C6 duplicate deposit idempotency key refused',
  $q$INSERT INTO cod_deposits(rider_id, amount, method, idempotency_key)
     VALUES ('00000000-0000-4000-8000-000000000121', 6000, 'bank', 'dep-1')$q$,
  'uq_cod_deposit_idempotency');
SELECT pg_temp.err('C7 confirmed deposit needs confirmer + stamp',
  $q$UPDATE cod_deposits SET status = 'confirmed' WHERE idempotency_key = 'dep-1'$q$,
  'chk_cod_deposit_confirmed');
SELECT pg_temp.err('C8 non-positive deposit refused',
  $q$INSERT INTO cod_deposits(rider_id, amount, method)
     VALUES ('00000000-0000-4000-8000-000000000121', 0, 'cash')$q$, 'amount');

-- Remit down to Rs 100 held: under the cap, so only the deadline
-- judges overdue (0031 regression: cod_collected column name).
INSERT INTO rider_payouts(rider_id, amount, status, method, processed_at)
SELECT '00000000-0000-4000-8000-000000000121', -(cod_outstanding - 100),
       'paid', 'bank', now()
  FROM v_rider_balance WHERE rider_id = '00000000-0000-4000-8000-000000000121';
SELECT pg_temp.chk('C9 under-cap cash is overdue only at/after the 21:00 deadline',
  rider_cod_overdue('00000000-0000-4000-8000-000000000121',
                    (date_trunc('day', now() AT TIME ZONE 'Asia/Kathmandu')
                     + interval '22 hours') AT TIME ZONE 'Asia/Kathmandu')
  AND NOT rider_cod_overdue('00000000-0000-4000-8000-000000000121',
                    (date_trunc('day', now() AT TIME ZONE 'Asia/Kathmandu')
                     + interval '10 hours') AT TIME ZONE 'Asia/Kathmandu'));

SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name
       || CASE WHEN ok OR detail = '' THEN '' ELSE '   <-- ' || detail END
  FROM pg_temp.results ORDER BY seq;
SELECT '----';
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed, ' || count(*) || ' total'
  FROM pg_temp.results;

ROLLBACK;
