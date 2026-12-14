-- =====================================================================
-- E-Tarkari SQL tests for migration 0011 (review ratings, T5.08).
--
-- Runs as the migration role against a database that already has
-- 0001-0011 applied. Self-contained fixtures; everything runs
-- inside a transaction that is rolled back. Prints
-- "N passed, M failed, T total" like the other suites.
--
-- The point: store/rider rating_avg/rating_count are recomputed
-- from reviews on insert, rating update and delete — exactly,
-- including null ratings counting for neither side — and a direct
-- write of any other value is refused.
-- =====================================================================
\set ON_ERROR_STOP off
\pset tuples_only on
\pset format unaligned
SET client_min_messages = warning;

CREATE TEMP TABLE results(seq serial, name text, ok boolean, detail text);

CREATE FUNCTION pg_temp.chk(p_name text, p_ok boolean, p_detail text DEFAULT '') RETURNS void AS $$
BEGIN INSERT INTO pg_temp.results(name, ok, detail) VALUES (p_name, COALESCE(p_ok, false), p_detail); END $$ LANGUAGE plpgsql;

CREATE FUNCTION pg_temp.err(p_name text, p_stmt text, p_pat text) RETURNS void AS $$
DECLARE v_ok boolean := false; v_msg text := 'NO ERROR (expected /' || p_pat || '/)';
BEGIN
  BEGIN
    EXECUTE p_stmt;
    EXECUTE 'SET CONSTRAINTS ALL IMMEDIATE';
    RAISE EXCEPTION 'rollback_marker';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'rollback_marker' THEN v_ok := SQLERRM ~* p_pat; v_msg := SQLERRM; END IF;
  END;
  INSERT INTO pg_temp.results(name, ok, detail) VALUES (p_name, v_ok, CASE WHEN v_ok THEN '' ELSE v_msg END);
END $$ LANGUAGE plpgsql;

CREATE FUNCTION pg_temp.u(n bigint) RETURNS uuid AS $$
  SELECT ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$ LANGUAGE sql IMMUTABLE;

BEGIN;

-- Fixtures: owner, two customers, one rider, an approved open
-- store, one stocked product. Orders are 1 x 100 + 30 fee = 130.
INSERT INTO users(id, phone, full_name, role, status) VALUES
  (pg_temp.u(11101), '+9779800111011', 'Review Owner',    'store_owner', 'active'),
  (pg_temp.u(11102), '+9779800111012', 'Review Customer', 'customer',    'active'),
  (pg_temp.u(11103), '+9779800111013', 'Other Customer',  'customer',    'active'),
  (pg_temp.u(11104), '+9779800111014', 'Review Rider',    'rider',       'active');

INSERT INTO riders(id, user_id, address_text, home_location,
                   citizenship_no_enc, citizenship_no_hash,
                   license_no_enc, license_no_hash, license_expiry,
                   vehicle_type, vehicle_number, kyc_status)
VALUES (pg_temp.u(11105), pg_temp.u(11104), 'x',
        ST_SetSRID(ST_MakePoint(80.59, 28.69), 4326)::geography,
        'enc'::bytea, 'cit-11100'::bytea, 'enc2'::bytea, 'lic-11100'::bytea,
        current_date + 365, 'motorcycle', 'REV-11100', 'approved');

INSERT INTO stores(id, owner_id, name_en, name_ne, slug, phone, address_text, location,
                   status, is_open, min_order_amount)
VALUES (pg_temp.u(11111), pg_temp.u(11101), 'Review Store', 'x',
        'review-store-11100', '+9779800111011', 'x',
        ST_SetSRID(ST_MakePoint(80.59, 28.69), 4326)::geography, 'approved', true, 0);
INSERT INTO delivery_fee_tiers(store_id, up_to_distance_m, fee)
VALUES (pg_temp.u(11111), 5000, 30);
INSERT INTO products(id, store_id, name_en, name_ne, base_unit)
VALUES (pg_temp.u(11121), pg_temp.u(11111), 'Review Tomato', 'x', 'kg');
INSERT INTO product_variants(id, product_id, name_en, name_ne, unit, base_qty, price,
                             allow_fractional, qty_step, min_order_qty)
VALUES (pg_temp.u(11131), pg_temp.u(11121), 'Per kg', 'x', 'kg', 1, 100, true, 1, 1);
INSERT INTO inventory_movements(product_id, reason, qty_change)
VALUES (pg_temp.u(11121), 'restock', 100);

CREATE FUNCTION pg_temp.mkorder(p_id uuid, p_customer uuid) RETURNS void AS $$
BEGIN
  INSERT INTO orders(id, store_id, customer_id, recipient_name, recipient_phone,
                     delivery_address_text, delivery_location, payment_method)
  VALUES (p_id, pg_temp.u(11111), p_customer, 'R', '+9779800111012', 'x',
          ST_SetSRID(ST_MakePoint(80.5990, 28.6870), 4326)::geography, 'cod');
  INSERT INTO order_items(order_id, variant_id, quantity) VALUES (p_id, pg_temp.u(11131), 1);
  EXECUTE 'SET CONSTRAINTS ALL IMMEDIATE';
  EXECUTE 'SET CONSTRAINTS ALL DEFERRED';
END $$ LANGUAGE plpgsql;

CREATE FUNCTION pg_temp.deliver(p_id uuid) RETURNS void AS $$
BEGIN
  UPDATE orders SET status = 'accepted'  WHERE id = p_id;
  UPDATE orders SET status = 'preparing' WHERE id = p_id;
  UPDATE order_items SET quantity_fulfilled = quantity WHERE order_id = p_id;
  UPDATE orders SET status = 'ready_for_pickup' WHERE id = p_id;
  UPDATE orders SET rider_id = pg_temp.u(11105), status = 'rider_assigned' WHERE id = p_id;
  UPDATE orders SET status = 'picked_up' WHERE id = p_id;
  UPDATE orders SET delivery_verified_at = now() WHERE id = p_id;
  UPDATE orders SET status = 'delivered' WHERE id = p_id;
END $$ LANGUAGE plpgsql;

SELECT pg_temp.mkorder(pg_temp.u(11141), pg_temp.u(11102));
SELECT pg_temp.mkorder(pg_temp.u(11142), pg_temp.u(11103));
SELECT pg_temp.mkorder(pg_temp.u(11143), pg_temp.u(11102));
SELECT pg_temp.mkorder(pg_temp.u(11144), pg_temp.u(11103));
SELECT pg_temp.deliver(pg_temp.u(11141));
SELECT pg_temp.deliver(pg_temp.u(11142));
SELECT pg_temp.deliver(pg_temp.u(11144));
-- 11143 stays pending: the undelivered case.

-- R1: first review sets both aggregates exactly.
INSERT INTO reviews(id, order_id, customer_id, store_rating, rider_rating, comment)
VALUES (pg_temp.u(11151), pg_temp.u(11141), pg_temp.u(11102), 5, 4, 'fresh');
SELECT pg_temp.chk('R1 first review sets store 5.00/1 and rider 4.00/1',
  (SELECT rating_avg = 5.00 AND rating_count = 1 FROM stores WHERE id = pg_temp.u(11111))
  AND (SELECT rating_avg = 4.00 AND rating_count = 1 FROM riders WHERE id = pg_temp.u(11105)));

-- R2: a second review averages; a null rider rating dilutes neither
-- the rider average nor its count.
INSERT INTO reviews(id, order_id, customer_id, store_rating, rider_rating)
VALUES (pg_temp.u(11152), pg_temp.u(11142), pg_temp.u(11103), 4, NULL);
SELECT pg_temp.chk('R2 second review averages store to 4.50/2, rider untouched',
  (SELECT rating_avg = 4.50 AND rating_count = 2 FROM stores WHERE id = pg_temp.u(11111))
  AND (SELECT rating_avg = 4.00 AND rating_count = 1 FROM riders WHERE id = pg_temp.u(11105)));

-- R3: a rider-only review (null store rating) moves only the rider.
INSERT INTO reviews(id, order_id, customer_id, store_rating, rider_rating)
VALUES (pg_temp.u(11153), pg_temp.u(11144), pg_temp.u(11103), NULL, 2);
SELECT pg_temp.chk('R3 rider-only review moves rider to 3.00/2, store untouched',
  (SELECT rating_avg = 4.50 AND rating_count = 2 FROM stores WHERE id = pg_temp.u(11111))
  AND (SELECT rating_avg = 3.00 AND rating_count = 2 FROM riders WHERE id = pg_temp.u(11105)));

-- R4: editing a rating recomputes (5 -> 2: store (2+4)/2).
UPDATE reviews SET store_rating = 2 WHERE id = pg_temp.u(11151);
SELECT pg_temp.chk('R4 rating update recomputes store to 3.00/2',
  (SELECT rating_avg = 3.00 AND rating_count = 2 FROM stores WHERE id = pg_temp.u(11111)));

-- R5: deleting a review recomputes (rider back to the one 4).
DELETE FROM reviews WHERE id = pg_temp.u(11153);
SELECT pg_temp.chk('R5 review delete recomputes rider to 4.00/1',
  (SELECT rating_avg = 4.00 AND rating_count = 1 FROM riders WHERE id = pg_temp.u(11105)));

-- R6: rounding is to two places, not truncation ({2,4,5} -> 3.67).
INSERT INTO reviews(id, order_id, customer_id, store_rating, rider_rating)
VALUES (pg_temp.u(11154), pg_temp.u(11144), pg_temp.u(11103), 5, NULL);
SELECT pg_temp.chk('R6 average rounds to 3.67/3',
  (SELECT rating_avg = 3.67 AND rating_count = 3 FROM stores WHERE id = pg_temp.u(11111)));

-- R7/R8: the rating columns refuse any value the reviews do not
-- justify, on stores and riders alike.
SELECT pg_temp.err('R7 fake store rating refused',
  $q$UPDATE stores SET rating_avg = 5.00, rating_count = 99 WHERE id = pg_temp.u(11111)$q$,
  'store rating is maintained by reviews');
SELECT pg_temp.err('R8 fake rider rating refused',
  $q$UPDATE riders SET rating_avg = 5.00 WHERE id = pg_temp.u(11105)$q$,
  'rider rating is maintained by reviews');

-- R9: writing the true value is allowed (the trigger's own write
-- shape), so the guard is a value check, not a write ban.
UPDATE stores SET rating_avg = 3.67, rating_count = 3 WHERE id = pg_temp.u(11111);
SELECT pg_temp.chk('R9 true-value rating write passes the guard',
  (SELECT rating_avg = 3.67 AND rating_count = 3 FROM stores WHERE id = pg_temp.u(11111)));

-- R10: one review per order, whatever the ratings.
SELECT pg_temp.err('R10 second review of one order refused',
  $q$INSERT INTO reviews(order_id, customer_id, store_rating)
     VALUES (pg_temp.u(11141), pg_temp.u(11102), 1)$q$,
  'reviews_order_id_key');

-- R11: only delivered orders can be reviewed.
SELECT pg_temp.err('R11 undelivered order review refused',
  $q$INSERT INTO reviews(order_id, customer_id, store_rating)
     VALUES (pg_temp.u(11143), pg_temp.u(11102), 5)$q$,
  'only delivered orders can be reviewed');

-- R12: only the order's customer can review it.
SELECT pg_temp.err('R12 foreign customer review refused',
  $q$INSERT INTO reviews(order_id, customer_id, store_rating)
     VALUES (pg_temp.u(11143), pg_temp.u(11103), 5)$q$,
  'review must be written by the order');

-- R13: guard_review judges updates too — repointing a review at an
-- undelivered order is refused, and the aggregates stay put.
SELECT pg_temp.err('R13 repointing a review at an undelivered order refused',
  $q$UPDATE reviews SET order_id = pg_temp.u(11143) WHERE id = pg_temp.u(11151)$q$,
  'only delivered orders can be reviewed');
SELECT pg_temp.chk('R14 aggregates unchanged after refused repoint',
  (SELECT rating_avg = 3.67 AND rating_count = 3 FROM stores WHERE id = pg_temp.u(11111)));

-- R15: EXECUTE lockdown — neither PUBLIC nor app_backend may call
-- the trigger functions directly.
SELECT pg_temp.chk('R15 rating functions are not directly callable',
  NOT has_function_privilege('public', 'maintain_review_ratings()', 'EXECUTE')
  AND NOT has_function_privilege('public', 'guard_store_rating()', 'EXECUTE')
  AND NOT has_function_privilege('public', 'guard_rider_rating()', 'EXECUTE')
  AND (NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_backend')
       OR (NOT has_function_privilege('app_backend', 'maintain_review_ratings()', 'EXECUTE')
           AND NOT has_function_privilege('app_backend', 'guard_store_rating()', 'EXECUTE')
           AND NOT has_function_privilege('app_backend', 'guard_rider_rating()', 'EXECUTE'))));

-- R16: the list indexes exist.
SELECT pg_temp.chk('R16 review list indexes exist',
  EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'idx_reviews_customer_created')
  AND EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'idx_reviews_created'));

-- ===================== report =====================
SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name
       || CASE WHEN ok OR detail = '' THEN '' ELSE '   <-- ' || detail END
  FROM pg_temp.results ORDER BY seq;
SELECT '----';
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed, ' || count(*) || ' total'
  FROM pg_temp.results;

ROLLBACK;
