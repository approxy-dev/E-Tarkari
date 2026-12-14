-- =====================================================================
-- E-Tarkari SQL tests for migration 0010 (replacement orders, T5.06).
--
-- Runs as the migration role against a database that already has
-- 0001-0010 applied. Self-contained fixtures; everything runs
-- inside a transaction that is rolled back. Prints
-- "N passed, M failed, T total" like the other suites.
--
-- The point: a zero-total replacement order for an approved
-- replacement claim inserts despite the store minimum, the
-- delivery fee and the variant min/step rules — and only for
-- such a claim, only once, totalling exactly zero even after
-- weighing, with stock reserved like a normal order.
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

-- Fixtures: owner, two customers, an approved open store with a
-- 200 minimum and a 30 fee tier, one product/variant (min 2,
-- step 1) in stock. The original order is 2 x 100 + 30 = 230.
INSERT INTO users(id, phone, full_name, role, status) VALUES
  (pg_temp.u(10101), '+9779800101011', 'Replacement Owner',    'store_owner', 'active'),
  (pg_temp.u(10102), '+9779800101012', 'Replacement Customer', 'customer',    'active'),
  (pg_temp.u(10103), '+9779800101013', 'Other Customer',       'customer',    'active');

INSERT INTO stores(id, owner_id, name_en, name_ne, slug, phone, address_text, location,
                   status, is_open, min_order_amount)
VALUES (pg_temp.u(10111), pg_temp.u(10101), 'Replacement Store', 'x',
        'replacement-store-10100', '+9779800101011', 'x',
        ST_SetSRID(ST_MakePoint(80.59, 28.69), 4326)::geography, 'approved', true, 200);
INSERT INTO delivery_fee_tiers(store_id, up_to_distance_m, fee)
VALUES (pg_temp.u(10111), 5000, 30);
INSERT INTO products(id, store_id, name_en, name_ne, base_unit)
VALUES (pg_temp.u(10121), pg_temp.u(10111), 'Replacement Tomato', 'x', 'kg');
INSERT INTO product_variants(id, product_id, name_en, name_ne, unit, base_qty, price,
                             allow_fractional, qty_step, min_order_qty)
VALUES (pg_temp.u(10131), pg_temp.u(10121), 'Per kg', 'x', 'kg', 1, 100, true, 1, 2);
INSERT INTO inventory_movements(product_id, reason, qty_change)
VALUES (pg_temp.u(10121), 'restock', 100);

INSERT INTO orders(id, store_id, customer_id, recipient_name, recipient_phone,
                   delivery_address_text, delivery_location, payment_method)
VALUES (pg_temp.u(10141), pg_temp.u(10111), pg_temp.u(10102), 'R', '+9779800101012', 'x',
        ST_SetSRID(ST_MakePoint(80.5990, 28.6870), 4326)::geography, 'cod');
INSERT INTO order_items(order_id, variant_id, quantity) VALUES (pg_temp.u(10141), pg_temp.u(10131), 2);
SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;

-- An approved replacement claim and a merely-requested one.
INSERT INTO return_requests(id, order_id, customer_id, status, reason, resolution)
VALUES (pg_temp.u(10151), pg_temp.u(10141), pg_temp.u(10102), 'approved',  'damaged', 'replacement'),
       (pg_temp.u(10152), pg_temp.u(10141), pg_temp.u(10102), 'requested', 'damaged', 'replacement'),
       (pg_temp.u(10153), pg_temp.u(10141), pg_temp.u(10102), 'approved',  'damaged', 'refund');

CREATE FUNCTION pg_temp.mkreplacement(p_id uuid, p_return uuid, p_customer uuid, p_qty numeric)
RETURNS void AS $$
BEGIN
  INSERT INTO orders(id, store_id, customer_id, recipient_name, recipient_phone,
                     delivery_address_text, delivery_location, payment_method,
                     replacement_return_id)
  VALUES (p_id, pg_temp.u(10111), p_customer, 'R', '+9779800101012', 'x',
          ST_SetSRID(ST_MakePoint(80.5990, 28.6870), 4326)::geography, 'cod', p_return);
  INSERT INTO order_items(order_id, variant_id, quantity) VALUES (p_id, pg_temp.u(10131), p_qty);
  EXECUTE 'SET CONSTRAINTS ALL IMMEDIATE';
  EXECUTE 'SET CONSTRAINTS ALL DEFERRED';
END $$ LANGUAGE plpgsql;

-- X1: the replacement inserts at zero despite the 200 minimum,
-- the 30 fee, and a 0.5 claim under the variant min/step. The fee
-- is quoted and waived; the line discounts to zero and is not
-- claimable again; stock reserves.
SELECT pg_temp.mkreplacement(pg_temp.u(10161), pg_temp.u(10151), pg_temp.u(10102), 0.5);
SELECT pg_temp.chk('X1 replacement totals zero with the fee waived',
  (SELECT total = 0 AND subtotal = 0 AND delivery_fee = 30 AND delivery_discount = 30
     FROM orders WHERE id = pg_temp.u(10161))
  AND (SELECT line_total = 0 AND discount_amount = 50
              AND NOT is_returnable AND NOT is_refundable
         FROM order_items WHERE order_id = pg_temp.u(10161))
  AND (SELECT count(*) FROM inventory_movements
        WHERE order_id = pg_temp.u(10161) AND reason = 'reservation'
          AND qty_change = 0.5) = 1);

-- X2: weighing the replacement line keeps it at zero (the
-- discount follows the fulfilled quantity).
UPDATE order_items SET quantity_fulfilled = 0.4 WHERE order_id = pg_temp.u(10161);
SELECT pg_temp.chk('X2 weighed replacement line still totals zero',
  (SELECT line_total = 0 AND discount_amount = 40
     FROM order_items WHERE order_id = pg_temp.u(10161))
  AND (SELECT total = 0 AND subtotal = 0 FROM orders WHERE id = pg_temp.u(10161)));

-- X3: one replacement per claim — the unique link refuses a second.
SELECT pg_temp.err('X3 second replacement for one claim refused',
  $q$SELECT pg_temp.mkreplacement(pg_temp.u(10162), pg_temp.u(10151), pg_temp.u(10102), 0.5)$q$,
  'uq_orders_replacement_return');

-- X4: a merely-requested claim cannot mint a replacement.
SELECT pg_temp.err('X4 requested claim cannot mint a replacement',
  $q$SELECT pg_temp.mkreplacement(pg_temp.u(10163), pg_temp.u(10152), pg_temp.u(10102), 0.5)$q$,
  'replacement order does not match an approved return');

-- X5: a refund-resolution claim cannot mint a replacement.
SELECT pg_temp.err('X5 refund claim cannot mint a replacement',
  $q$SELECT pg_temp.mkreplacement(pg_temp.u(10164), pg_temp.u(10153), pg_temp.u(10102), 0.5)$q$,
  'replacement order does not match an approved return');

-- X6: the replacement customer must be the claim's customer.
INSERT INTO return_requests(id, order_id, customer_id, status, reason, resolution)
VALUES (pg_temp.u(10154), pg_temp.u(10141), pg_temp.u(10102), 'received', 'damaged', 'replacement');
SELECT pg_temp.err('X6 replacement for another customer refused',
  $q$SELECT pg_temp.mkreplacement(pg_temp.u(10165), pg_temp.u(10154), pg_temp.u(10103), 0.5)$q$,
  'replacement order does not match an approved return');

-- X7: the link is immutable once written.
SELECT pg_temp.err('X7 replacement link is immutable',
  $q$UPDATE orders SET replacement_return_id = NULL WHERE id = pg_temp.u(10161)$q$,
  'replacement order link is immutable');

-- X8: a normal order still pays the minimum — the relaxation is
-- keyed on the link, not a general hole. (Price cut so 2 units
-- fall under the 200 minimum.)
UPDATE product_variants SET price = 90 WHERE id = pg_temp.u(10131);
SELECT pg_temp.err('X8 normal order under the minimum refused',
  $q$INSERT INTO orders(id, store_id, customer_id, recipient_name, recipient_phone,
                        delivery_address_text, delivery_location, payment_method)
     VALUES (pg_temp.u(10167), pg_temp.u(10111), pg_temp.u(10102), 'R', '+9779800101012', 'x',
             ST_SetSRID(ST_MakePoint(80.5990, 28.6870), 4326)::geography, 'cod');
     INSERT INTO order_items(order_id, variant_id, quantity)
     VALUES (pg_temp.u(10167), pg_temp.u(10131), 2)$q$,
  'minimum order is');
UPDATE product_variants SET price = 100 WHERE id = pg_temp.u(10131);

-- X9: EXECUTE lockdown restated for the three replaced functions.
SELECT pg_temp.chk('X9 replaced trigger functions are not executable by app_backend or PUBLIC',
  NOT has_function_privilege('app_backend', 'orders_derive_total()', 'EXECUTE')
  AND NOT has_function_privilege('public', 'orders_derive_total()', 'EXECUTE')
  AND NOT has_function_privilege('app_backend', 'orders_validate_money()', 'EXECUTE')
  AND NOT has_function_privilege('public', 'orders_validate_money()', 'EXECUTE')
  AND NOT has_function_privilege('app_backend', 'fill_order_item()', 'EXECUTE')
  AND NOT has_function_privilege('public', 'fill_order_item()', 'EXECUTE'));

-- ===================== report =====================
SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name
       || CASE WHEN ok OR detail = '' THEN '' ELSE '   <-- ' || detail END
  FROM pg_temp.results ORDER BY seq;
SELECT '----';
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed, ' || count(*) || ' total'
  FROM pg_temp.results;

ROLLBACK;
