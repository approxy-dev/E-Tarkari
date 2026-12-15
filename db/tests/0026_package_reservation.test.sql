-- 0026 package reservation / claim audit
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

-- A ready order on the seeded Thamel store.
INSERT INTO orders(id, store_id, customer_id, recipient_name, recipient_phone,
                   delivery_address_text, delivery_location)
VALUES ('00000000-0000-4000-8000-000000009601',
        '00000000-0000-4000-8000-000000001001', '00000000-0000-4000-8000-000000000011',
        'R', '+9779810000011', 'Thamel',
        ST_SetSRID(ST_MakePoint(85.3130, 27.7160), 4326)::geography);
INSERT INTO order_items(order_id, variant_id, quantity)
VALUES ('00000000-0000-4000-8000-000000009601', '00000000-0000-4000-8000-000000003001', 1);
UPDATE orders SET status = 'accepted' WHERE id = '00000000-0000-4000-8000-000000009601';
UPDATE orders SET status = 'preparing' WHERE id = '00000000-0000-4000-8000-000000009601';
UPDATE order_items SET quantity_fulfilled = quantity
 WHERE order_id = '00000000-0000-4000-8000-000000009601';
UPDATE orders SET status = 'ready_for_pickup' WHERE id = '00000000-0000-4000-8000-000000009601';

INSERT INTO package_reservations(order_id, rider_id, expires_at)
VALUES ('00000000-0000-4000-8000-000000009601',
        '00000000-0000-4000-8000-000000000121', now() + interval '15 minutes');
SELECT pg_temp.err('P1 second live reservation for one package refused (claim race)',
  $q$INSERT INTO package_reservations(order_id, rider_id, expires_at)
     VALUES ('00000000-0000-4000-8000-000000009601',
             '00000000-0000-4000-8000-000000000122', now() + interval '15 minutes')$q$,
  'uq_package_reservation_live');
UPDATE package_reservations SET status = 'expired'
 WHERE order_id = '00000000-0000-4000-8000-000000009601';
INSERT INTO package_reservations(order_id, rider_id, expires_at)
VALUES ('00000000-0000-4000-8000-000000009601',
        '00000000-0000-4000-8000-000000000122', now() + interval '15 minutes');
SELECT pg_temp.chk('P2 expired hold releases the package to another rider',
  (SELECT rider_id = '00000000-0000-4000-8000-000000000122'
     FROM package_reservations
    WHERE order_id = '00000000-0000-4000-8000-000000009601' AND status = 'reserved'));
SELECT pg_temp.err('P3 confirmed without a stamp refused',
  $q$UPDATE package_reservations SET status = 'confirmed'
      WHERE order_id = '00000000-0000-4000-8000-000000009601' AND status = 'reserved'$q$,
  'chk_reservation_confirmed_stamp');
INSERT INTO package_claim_audit(order_id, rider_id, action)
VALUES ('00000000-0000-4000-8000-000000009601',
        '00000000-0000-4000-8000-000000000122', 'reserved');
SELECT pg_temp.chk('P4 claim audit records the reservation',
  EXISTS (SELECT 1 FROM package_claim_audit WHERE action = 'reserved'));
SELECT pg_temp.chk('P5 reservation + hoarding settings seeded (15 min / 2)',
  setting_num('package_reservation_minutes', 0) = 15
  AND setting_num('rider_max_active_packages', 0) = 2);

SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name
       || CASE WHEN ok OR detail = '' THEN '' ELSE '   <-- ' || detail END
  FROM pg_temp.results ORDER BY seq;
SELECT '----';
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed, ' || count(*) || ' total'
  FROM pg_temp.results;

ROLLBACK;
