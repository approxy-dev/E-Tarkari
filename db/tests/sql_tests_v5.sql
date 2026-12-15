-- =====================================================================
-- E-Tarkari SQL test suite for Table_05.sql  (Phase 1 exit criteria)
-- Usage (empty DB):
--   psql -d etarkari -f Table_05.sql
--   psql -d etarkari -f seed_demo.sql
--   psql -d etarkari -f sql_tests_v5.sql        -> prints PASS/FAIL lines + a summary
-- NOTE: it writes test orders/payouts into the DB. Run on a scratch database (CI).
-- =====================================================================
\set ON_ERROR_STOP off
\pset tuples_only on
\pset format unaligned
SET client_min_messages = warning;

-- 0032: the seeded tomato flash deal now really reprices orders, so
-- this suite (which asserts regular-price arithmetic throughout)
-- deactivates it first; deal pricing itself is covered by
-- 0032_flash_deal_pricing.test.sql. Scratch DB only, as above.
UPDATE flash_deals SET is_active = false;

CREATE TEMP TABLE results(seq serial, name text, ok boolean, detail text);

CREATE FUNCTION pg_temp.chk(p_name text, p_ok boolean, p_detail text DEFAULT '') RETURNS void AS $$
BEGIN INSERT INTO pg_temp.results(name, ok, detail) VALUES (p_name, COALESCE(p_ok, false), p_detail); END $$ LANGUAGE plpgsql;

-- run a statement that MUST fail with a message matching p_pat (side effects are rolled back either way)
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

CREATE FUNCTION pg_temp.u(n bigint) RETURNS uuid AS $$ SELECT ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$ LANGUAGE sql IMMUTABLE;
CREATE FUNCTION pg_temp.pt(lng float8, lat float8) RETURNS geography AS $$ SELECT ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography $$ LANGUAGE sql IMMUTABLE;
CREATE FUNCTION pg_temp.it(v bigint, q numeric) RETURNS jsonb AS $$ SELECT jsonb_build_array(jsonb_build_object('v', pg_temp.u(v), 'q', q)) $$ LANGUAGE sql IMMUTABLE;
CREATE FUNCTION pg_temp.resv(pid bigint) RETURNS numeric AS $$ SELECT reserved_qty FROM inventory WHERE product_id = pg_temp.u(pid) $$ LANGUAGE sql;
CREATE FUNCTION pg_temp.onhand(pid bigint) RETURNS numeric AS $$ SELECT quantity_on_hand FROM inventory WHERE product_id = pg_temp.u(pid) $$ LANGUAGE sql;

-- place an order the way the API will: order row, ONE multi-row items insert, optional coupon redemption
CREATE FUNCTION pg_temp.mkorder(p_id uuid, p_items jsonb, p_cust uuid DEFAULT pg_temp.u(11), p_store uuid DEFAULT pg_temp.u(1001),
  p_loc geography DEFAULT pg_temp.pt(85.3220, 27.7170), p_method payment_method DEFAULT 'cod', p_offer uuid DEFAULT NULL,
  p_disc numeric DEFAULT 0, p_ddisc numeric DEFAULT 0, p_sched timestamptz DEFAULT NULL, p_fee numeric DEFAULT 0) RETURNS void AS $$
BEGIN
  INSERT INTO orders(id, store_id, customer_id, recipient_name, recipient_phone, delivery_address_text, delivery_location,
                     payment_method, offer_id, discount_total, delivery_discount, scheduled_for, delivery_fee)
  VALUES (p_id, p_store, p_cust, 'Recipient', '+9779810000011', 'Test address', p_loc, p_method, p_offer, p_disc, p_ddisc, p_sched, p_fee);
  INSERT INTO order_items(order_id, variant_id, quantity)
  SELECT p_id, (e->>'v')::uuid, (e->>'q')::numeric FROM jsonb_array_elements(p_items) e;
  IF p_offer IS NOT NULL THEN
    INSERT INTO offer_redemptions(offer_id, customer_id, order_id, discount_amount) VALUES (p_offer, p_cust, p_id, p_disc);
  END IF;
  EXECUTE 'SET CONSTRAINTS ALL IMMEDIATE';
END $$ LANGUAGE plpgsql;

-- walk an order forward (packs everything at the ordered quantity unless already weighed)
CREATE FUNCTION pg_temp.go(p_id uuid, p_to order_status, p_rider uuid DEFAULT NULL) RETURNS void AS $$
DECLARE steps order_status[] := ARRAY['accepted','preparing','ready_for_pickup','rider_assigned','picked_up','delivered']::order_status[];
        s order_status;
BEGIN
  FOREACH s IN ARRAY steps LOOP
    IF s = 'ready_for_pickup' THEN
      UPDATE order_items SET quantity_fulfilled = quantity WHERE order_id = p_id AND quantity_fulfilled IS NULL;
    END IF;
    IF s = 'rider_assigned' THEN UPDATE orders SET rider_id = p_rider, status = s WHERE id = p_id;
    ELSE UPDATE orders SET status = s WHERE id = p_id; END IF;
    EXIT WHEN s = p_to;
  END LOOP;
END $$ LANGUAGE plpgsql;

-- ====================== A. placement happy path ======================
SELECT pg_temp.mkorder(pg_temp.u(5001), pg_temp.it(3001,1.5) || pg_temp.it(3003,2) || pg_temp.it(3008,2), p_fee => 1);
SELECT pg_temp.chk('A1 subtotal = 150 + 120 + 480', (SELECT subtotal FROM orders WHERE id=pg_temp.u(5001)) = 750, (SELECT subtotal::text FROM orders WHERE id=pg_temp.u(5001)));
SELECT pg_temp.chk('A2 delivery_fee computed by DB (client sent 1, tier gives 30)', (SELECT delivery_fee FROM orders WHERE id=pg_temp.u(5001)) = 30);
SELECT pg_temp.chk('A3 distance snapshot ~977 m', (SELECT delivery_distance_m BETWEEN 900 AND 1100 FROM orders WHERE id=pg_temp.u(5001)));
SELECT pg_temp.chk('A4 total = subtotal + fee', (SELECT total FROM orders WHERE id=pg_temp.u(5001)) = 780);
SELECT pg_temp.chk('A5 item snapshots filled by DB (name_ne, price, base_qty)',
  (SELECT product_name_ne = 'गोलभेडा' AND unit_price = 100 AND base_qty = 1 AND variant_name_ne = 'प्रति केजी'
     FROM order_items WHERE order_id=pg_temp.u(5001) AND variant_id=pg_temp.u(3001)));
SELECT pg_temp.chk('A6 eggs: 2 dozen reserve 24 pieces (base_qty conversion)',
  (SELECT SUM(qty_change) FROM inventory_movements WHERE order_id=pg_temp.u(5001) AND product_id=pg_temp.u(2007) AND reason='reservation') = 24);
SELECT pg_temp.chk('A7 reserved_qty tomato 1.5 / potato 2 / eggs 24', pg_temp.resv(2001)=1.5 AND pg_temp.resv(2002)=2 AND pg_temp.resv(2007)=24);
SELECT pg_temp.chk('A8 status history row written at placement', (SELECT count(*) FROM order_status_history WHERE order_id=pg_temp.u(5001) AND from_status IS NULL AND to_status='pending') = 1);
SELECT pg_temp.chk('A9 v_variant_stock available units (tomato per kg)', (SELECT available_units FROM v_variant_stock WHERE variant_id=pg_temp.u(3001)) = 98.5);

-- price / snapshot tampering is overridden, not trusted
SELECT pg_temp.mkorder(pg_temp.u(5002), pg_temp.it(3001,0.25));
INSERT INTO order_items(order_id, variant_id, quantity, unit_price, product_name_en) VALUES (pg_temp.u(5002), pg_temp.u(3001), 0.25, 1, 'HACK');
SELECT pg_temp.chk('A10 client-supplied price/name ignored', (SELECT bool_and(unit_price = 100 AND product_name_en = 'Tomato') FROM order_items WHERE order_id=pg_temp.u(5002)));

-- ====================== B. placement rejections ======================
SELECT pg_temp.err('B1 below minimum qty', $q$SELECT pg_temp.mkorder(pg_temp.u(5101), pg_temp.it(3001,0.1))$q$, 'minimum order');
SELECT pg_temp.err('B2 qty not a multiple of step', $q$SELECT pg_temp.mkorder(pg_temp.u(5102), pg_temp.it(3001,0.3))$q$, 'multiple of');
SELECT pg_temp.err('B3 above maximum qty', $q$SELECT pg_temp.mkorder(pg_temp.u(5103), pg_temp.it(3001,11))$q$, 'maximum order');
INSERT INTO inventory_movements(product_id, reason, qty_change, note) VALUES (pg_temp.u(2006), 'spoilage', -95, 'test: leave 5 kg');
SELECT pg_temp.err('B4 insufficient stock', $q$SELECT pg_temp.mkorder(pg_temp.u(5104), pg_temp.it(3007,6))$q$, 'insufficient stock');
UPDATE product_variants SET is_active = false WHERE id = pg_temp.u(3010);
SELECT pg_temp.err('B5 inactive variant', $q$SELECT pg_temp.mkorder(pg_temp.u(5105), pg_temp.it(3010,1))$q$, 'not available');
UPDATE product_variants SET is_active = true WHERE id = pg_temp.u(3010);
DELETE FROM delivery_zones WHERE store_id = pg_temp.u(1002);
DELETE FROM delivery_fee_tiers WHERE store_id = pg_temp.u(1002);
SELECT pg_temp.err('B6 store without fee tiers = not serviceable', $q$SELECT pg_temp.mkorder(pg_temp.u(5106), pg_temp.it(3001,1), p_store => pg_temp.u(1002))$q$, 'no_fee_tier');
INSERT INTO delivery_fee_tiers(store_id, up_to_distance_m, fee) VALUES (pg_temp.u(1002), 5000, 40);
SELECT pg_temp.err('B7 item from another store', $q$SELECT pg_temp.mkorder(pg_temp.u(5107), pg_temp.it(3001,1), p_store => pg_temp.u(1002), p_loc => pg_temp.pt(85.3360,27.6940))$q$, 'different store');
UPDATE stores SET is_open = false WHERE id = pg_temp.u(1001);
SELECT pg_temp.err('B8 closed store', $q$SELECT pg_temp.mkorder(pg_temp.u(5108), pg_temp.it(3001,1))$q$, 'closed');
UPDATE stores SET is_open = true WHERE id = pg_temp.u(1001);
SELECT pg_temp.err('B9 far away (Kathmandu -> Pokhara)', $q$SELECT pg_temp.mkorder(pg_temp.u(5109), pg_temp.it(3001,1), p_loc => pg_temp.pt(83.9856,28.2096))$q$, 'out_of_range');
SELECT pg_temp.err('B10 suspended customer', $q$SELECT pg_temp.mkorder(pg_temp.u(5110), pg_temp.it(3001,1), p_cust => pg_temp.u(14))$q$, 'not active');
SELECT pg_temp.err('B11 scheduled in the past', $q$SELECT pg_temp.mkorder(pg_temp.u(5111), pg_temp.it(3001,1), p_sched => now() - interval '1 hour')$q$, 'future');
UPDATE stores SET min_order_amount = 500 WHERE id = pg_temp.u(1001);
SELECT pg_temp.err('B12 below store minimum order', $q$SELECT pg_temp.mkorder(pg_temp.u(5112), pg_temp.it(3001,1))$q$, 'minimum order is');
UPDATE stores SET min_order_amount = 0 WHERE id = pg_temp.u(1001);
SELECT pg_temp.err('B13 discount without an offer', $q$SELECT pg_temp.mkorder(pg_temp.u(5113), pg_temp.it(3001,2), p_disc => 10)$q$, 'without an offer');
SELECT pg_temp.err('B14 unjustified free delivery', $q$SELECT pg_temp.mkorder(pg_temp.u(5114), pg_temp.it(3001,2), p_ddisc => 30)$q$, 'not justified');
INSERT INTO store_hours(store_id, day_of_week, open_time, close_time) SELECT pg_temp.u(1001), d, '00:00', '00:00:01' FROM generate_series(0,6) d;
SELECT pg_temp.err('B15 outside opening hours (store local time)', $q$SELECT pg_temp.mkorder(pg_temp.u(5115), pg_temp.it(3001,1))$q$, 'closed');
SELECT pg_temp.chk('B16 store_is_open_now false outside hours', NOT store_is_open_now(pg_temp.u(1001)));
SELECT pg_temp.mkorder(pg_temp.u(5116), pg_temp.it(3001,0.25), p_sched => now() + interval '1 day');
SELECT pg_temp.chk('B17 scheduled order allowed while closed', EXISTS (SELECT 1 FROM orders WHERE id=pg_temp.u(5116)));
DELETE FROM store_hours WHERE store_id = pg_temp.u(1001);
SELECT pg_temp.chk('B18 store_is_open_now true without hours', store_is_open_now(pg_temp.u(1001)));

-- ====================== C. item immutability ======================
SELECT pg_temp.err('C1 cannot edit ordered quantity', $q$UPDATE order_items SET quantity = 5 WHERE order_id = pg_temp.u(5001) AND variant_id = pg_temp.u(3001)$q$, 'immutable');
SELECT pg_temp.err('C2 cannot edit unit price', $q$UPDATE order_items SET unit_price = 1 WHERE order_id = pg_temp.u(5001) AND variant_id = pg_temp.u(3001)$q$, 'immutable');

-- ====================== D. offers ======================
SELECT pg_temp.err('D1 customer cannot create an offer', $q$INSERT INTO offers(scope, store_id, created_by, title_en, title_ne, discount_type, discount_value, starts_at, ends_at)
  VALUES ('store', pg_temp.u(1001), pg_temp.u(11), 'x', 'x', 'fixed_amount', 10, now(), now() + interval '1 day')$q$, 'store owner or an admin');
SELECT pg_temp.err('D2 other store owner cannot create offer for my store', $q$INSERT INTO offers(scope, store_id, created_by, title_en, title_ne, discount_type, discount_value, starts_at, ends_at)
  VALUES ('store', pg_temp.u(1001), pg_temp.u(3), 'x', 'x', 'fixed_amount', 10, now(), now() + interval '1 day')$q$, 'store owner or an admin');
SELECT pg_temp.err('D3 store owner cannot create a PLATFORM offer', $q$INSERT INTO offers(scope, created_by, title_en, title_ne, discount_type, discount_value, starts_at, ends_at)
  VALUES ('platform', pg_temp.u(2), 'x', 'x', 'fixed_amount', 10, now(), now() + interval '1 day')$q$, 'only be created by an admin');
INSERT INTO offers(id, scope, store_id, created_by, code, title_en, title_ne, discount_type, discount_value, starts_at, ends_at, usage_limit_total, usage_limit_per_user)
VALUES (pg_temp.u(7001), 'store', pg_temp.u(1001), pg_temp.u(2), 'SAVE20', 'Save Rs 20', 'रु २० छुट', 'fixed_amount', 20, now() - interval '1 hour', now() + interval '30 days', 5, 1);
SELECT pg_temp.chk('D4 store owner offer starts PENDING', (SELECT approval FROM offers WHERE id=pg_temp.u(7001)) = 'pending');
SELECT pg_temp.err('D5 pending offer cannot be redeemed', $q$SELECT pg_temp.mkorder(pg_temp.u(5201), pg_temp.it(3001,2), p_offer => pg_temp.u(7001), p_disc => 20)$q$, 'not redeemable');
SELECT pg_temp.err('D6 owner cannot approve own offer', $q$UPDATE offers SET approval = 'approved' WHERE id = pg_temp.u(7001)$q$, 'requires approved_by');
SELECT pg_temp.err('D7 non-admin approver rejected', $q$UPDATE offers SET approval = 'approved', approved_by = pg_temp.u(2) WHERE id = pg_temp.u(7001)$q$, 'only an admin');
UPDATE offers SET approval = 'approved', approved_by = pg_temp.u(1) WHERE id = pg_temp.u(7001);
SELECT pg_temp.chk('D8 admin approves', (SELECT approval FROM offers WHERE id=pg_temp.u(7001)) = 'approved');
SELECT pg_temp.mkorder(pg_temp.u(5202), pg_temp.it(3001,2), p_offer => pg_temp.u(7001), p_disc => 20);
SELECT pg_temp.chk('D9 coupon order: discount 20, total = 200 - 20 + 30', (SELECT discount_total = 20 AND total = 210 AND offer_funded_by = 'store' FROM orders WHERE id=pg_temp.u(5202)));
SELECT pg_temp.chk('D10 used_count incremented', (SELECT used_count FROM offers WHERE id=pg_temp.u(7001)) = 1);
SELECT pg_temp.err('D11 per-user limit (1)', $q$SELECT pg_temp.mkorder(pg_temp.u(5203), pg_temp.it(3001,2), p_offer => pg_temp.u(7001), p_disc => 20)$q$, 'maximum times');
SELECT pg_temp.err('D12 discount above what the fixed offer allows', $q$SELECT pg_temp.mkorder(pg_temp.u(5204), pg_temp.it(3001,2), p_cust => pg_temp.u(12), p_offer => pg_temp.u(7001), p_disc => 25)$q$, 'exceeds what the offer allows');
UPDATE orders SET status = 'cancelled', cancellation_reason = 'test' WHERE id = pg_temp.u(5202);
SELECT pg_temp.chk('D13 cancel releases the coupon (released_at set, used_count back to 0)',
  (SELECT released_at IS NOT NULL FROM offer_redemptions WHERE order_id=pg_temp.u(5202)) AND (SELECT used_count FROM offers WHERE id=pg_temp.u(7001)) = 0);
INSERT INTO offers(id, scope, created_by, funded_by, code, title_en, title_ne, discount_type, discount_value, max_discount_amount, starts_at, ends_at)
VALUES (pg_temp.u(7002), 'platform', pg_temp.u(1), 'platform', 'PCT10', '10% off', '१०% छुट', 'percentage', 10, 15, now() - interval '1 hour', now() + interval '30 days');
SELECT pg_temp.chk('D14 platform offer by admin is approved immediately', (SELECT approval FROM offers WHERE id=pg_temp.u(7002)) = 'approved');
SELECT pg_temp.err('D15 percentage discount above the cap (10% of 300 = 30, cap 15)', $q$SELECT pg_temp.mkorder(pg_temp.u(5205), pg_temp.it(3001,3), p_offer => pg_temp.u(7002), p_disc => 16)$q$, 'exceeds what the offer allows');
SELECT pg_temp.mkorder(pg_temp.u(5206), pg_temp.it(3001,3), p_offer => pg_temp.u(7002), p_disc => 15);
SELECT pg_temp.chk('D16 percentage discount at the cap accepted, platform-funded snapshot', (SELECT discount_total = 15 AND offer_funded_by = 'platform' FROM orders WHERE id=pg_temp.u(5206)));
INSERT INTO offers(id, scope, created_by, code, title_en, title_ne, discount_type, discount_value, first_order_only, starts_at, ends_at)
VALUES (pg_temp.u(7003), 'platform', pg_temp.u(1), 'WELCOME', 'Welcome', 'स्वागत छ', 'fixed_amount', 10, true, now() - interval '1 hour', now() + interval '30 days');
SELECT pg_temp.err('D17 first-order-only rejects a returning customer', $q$SELECT pg_temp.mkorder(pg_temp.u(5207), pg_temp.it(3001,1), p_offer => pg_temp.u(7003), p_disc => 10)$q$, 'first orders only');
SELECT pg_temp.mkorder(pg_temp.u(5208), pg_temp.it(3001,1), p_cust => pg_temp.u(13), p_offer => pg_temp.u(7003), p_disc => 10);
SELECT pg_temp.chk('D18 first-order-only accepts a new customer', EXISTS (SELECT 1 FROM orders WHERE id=pg_temp.u(5208)));

-- ====================== E. packing, tolerance, stock conversion, settlement ======================
SELECT pg_temp.mkorder(pg_temp.u(5301), pg_temp.it(3001,2) || pg_temp.it(3008,1));
SELECT pg_temp.go(pg_temp.u(5301), 'preparing');
SELECT pg_temp.err('E1 cannot be ready before every item is weighed', $q$UPDATE orders SET status = 'ready_for_pickup' WHERE id = pg_temp.u(5301)$q$, 'weigh every item');
SELECT pg_temp.err('E2 COD weight above +5% tolerance (2.2 > 2.1)', $q$UPDATE order_items SET quantity_fulfilled = 2.2 WHERE order_id = pg_temp.u(5301) AND variant_id = pg_temp.u(3001)$q$, 'exceeds ordered');
UPDATE order_items SET quantity_fulfilled = 2.1 WHERE order_id = pg_temp.u(5301) AND variant_id = pg_temp.u(3001);
UPDATE order_items SET quantity_fulfilled = 1.9 WHERE order_id = pg_temp.u(5301) AND variant_id = pg_temp.u(3001);
UPDATE order_items SET quantity_fulfilled = 1   WHERE order_id = pg_temp.u(5301) AND variant_id = pg_temp.u(3008);
SELECT pg_temp.chk('E3 weighing recalculates subtotal/total (190 + 240, +30 fee)', (SELECT subtotal = 430 AND total = 460 FROM orders WHERE id=pg_temp.u(5301)));
SELECT resv_before FROM (SELECT pg_temp.resv(2001) AS resv_before) s \gset
SELECT onhand_before FROM (SELECT pg_temp.onhand(2001) AS onhand_before) s \gset
SELECT eggs_before FROM (SELECT pg_temp.onhand(2007) AS eggs_before) s \gset
UPDATE orders SET status = 'ready_for_pickup' WHERE id = pg_temp.u(5301);
SELECT pg_temp.chk('E4 reservation released (2 kg) and real sale booked (1.9 kg on hand)',
  pg_temp.resv(2001) = :resv_before - 2 AND pg_temp.onhand(2001) = :onhand_before - 1.9);
SELECT pg_temp.chk('E5 eggs: 1 dozen sold = 12 pieces', pg_temp.onhand(2007) = :eggs_before - 12);
SELECT pg_temp.err('E6 items locked once the order is ready', $q$UPDATE order_items SET quantity_fulfilled = 1 WHERE order_id = pg_temp.u(5301) AND variant_id = pg_temp.u(3001)$q$, 'locked');
SELECT pg_temp.chk('E7 invariant reserved <= on hand everywhere', NOT EXISTS (SELECT 1 FROM inventory WHERE reserved_qty > quantity_on_hand));

-- dispatch: offer -> accept assigns the order atomically
INSERT INTO rider_assignments(id, order_id, rider_id) VALUES (pg_temp.u(8001), pg_temp.u(5301), pg_temp.u(121)), (pg_temp.u(8002), pg_temp.u(5301), pg_temp.u(122));
UPDATE rider_assignments SET status = 'accepted' WHERE id = pg_temp.u(8002);
SELECT pg_temp.chk('E8 accept -> order rider_assigned to rider 2, rider busy',
  (SELECT status = 'rider_assigned' AND rider_id = pg_temp.u(122) FROM orders WHERE id=pg_temp.u(5301))
  AND (SELECT status = 'busy' FROM riders WHERE id=pg_temp.u(122)));
SELECT pg_temp.chk('E9 the other open offer was cancelled', (SELECT status = 'cancelled' FROM rider_assignments WHERE id=pg_temp.u(8001)));
SELECT pg_temp.err('E10 late accept of a cancelled offer', $q$UPDATE rider_assignments SET status = 'accepted' WHERE id = pg_temp.u(8001)$q$, 'already cancelled');
UPDATE orders SET status = 'picked_up' WHERE id = pg_temp.u(5301);
UPDATE orders SET delivery_code_hash = 'hash-of-1234' WHERE id = pg_temp.u(5301);
SELECT pg_temp.err('E11 cannot deliver before the handover code is verified', $q$UPDATE orders SET status = 'delivered' WHERE id = pg_temp.u(5301)$q$, 'not been verified');
UPDATE orders SET delivery_verified_at = now() WHERE id = pg_temp.u(5301);
UPDATE orders SET status = 'delivered' WHERE id = pg_temp.u(5301);
SELECT pg_temp.chk('E12 settlement snapshot: store gross 430, commission 43, net 387 (delivery fee NOT included)',
  (SELECT store_gross_amount = 430 AND commission_amount = 43 AND store_net_amount = 387 FROM orders WHERE id=pg_temp.u(5301)));
SELECT pg_temp.chk('E13 v_order_settlement matches (old view gave 417)', (SELECT store_net_amount = 387 AND NOT is_settled FROM v_order_settlement WHERE order_id=pg_temp.u(5301)));
SELECT pg_temp.chk('E14 rider 2 fee = 30 x 80% + 5 bonus = 29', (SELECT rider_fee = 29 FROM orders WHERE id=pg_temp.u(5301)));
SELECT pg_temp.chk('E15 COD payment auto-recorded, order marked paid',
  (SELECT amount = 460 AND status = 'paid' AND collected_by_rider = pg_temp.u(122) FROM payments WHERE order_id=pg_temp.u(5301) AND method='cod')
  AND (SELECT payment_status = 'paid' FROM orders WHERE id=pg_temp.u(5301)));
SELECT pg_temp.chk('E16 rider earning row + stats + rider free again',
  (SELECT base_fee = 29 FROM rider_earnings WHERE order_id=pg_temp.u(5301))
  AND (SELECT total_deliveries = 1 AND status = 'online' FROM riders WHERE id=pg_temp.u(122)));
SELECT pg_temp.chk('E17 v_rider_balance: COD held 460, earnings 29', (SELECT cod_outstanding = 460 AND earnings_unpaid = 29 FROM v_rider_balance WHERE rider_id=pg_temp.u(122)));
SELECT pg_temp.chk('E18 v_rider_cod_daily has today', (SELECT cod_collected FROM v_rider_cod_daily WHERE rider_id=pg_temp.u(122) AND day = (now() AT TIME ZONE 'Asia/Kathmandu')::date) = 460);

-- free delivery must not cut the rider's pay
SELECT pg_temp.mkorder(pg_temp.u(5302), pg_temp.it(3001,10), p_ddisc => 30);
SELECT pg_temp.chk('E19 free delivery justified by threshold (>= 1000): total = 1000', (SELECT total = 1000 AND delivery_fee = 30 FROM orders WHERE id=pg_temp.u(5302)));
SELECT pg_temp.go(pg_temp.u(5302), 'delivered', pg_temp.u(121));
SELECT pg_temp.chk('E20 rider 1 (85% + Rs 15) still earns on the gross fee 30 on a free-delivery order (old bug: 0)', (SELECT rider_fee = 40.50 FROM orders WHERE id=pg_temp.u(5302)));

-- fixed coupon vs re-weighed subtotal (used to block packing)
INSERT INTO offers(id, scope, created_by, code, title_en, title_ne, discount_type, discount_value, starts_at, ends_at)
VALUES (pg_temp.u(7004), 'platform', pg_temp.u(1), 'BIG100', 'Rs 100 off', 'रु १०० छुट', 'fixed_amount', 100, now() - interval '1 hour', now() + interval '30 days');
SELECT pg_temp.mkorder(pg_temp.u(5303), pg_temp.it(3001,1.5), p_cust => pg_temp.u(12), p_offer => pg_temp.u(7004), p_disc => 100);
SELECT pg_temp.go(pg_temp.u(5303), 'preparing');
UPDATE order_items SET quantity_fulfilled = 0.5 WHERE order_id = pg_temp.u(5303);
SELECT pg_temp.chk('E21 coupon clamped to the new subtotal (50), total = 50 - 50 + 30, redemption synced',
  (SELECT subtotal = 50 AND discount_total = 50 AND total = 30 FROM orders WHERE id=pg_temp.u(5303))
  AND (SELECT discount_amount = 50 FROM offer_redemptions WHERE order_id=pg_temp.u(5303)));

-- cancel before packing releases stock
SELECT pg_temp.resv(2001) AS r0 \gset
SELECT pg_temp.mkorder(pg_temp.u(5304), pg_temp.it(3001,3));
SELECT pg_temp.chk('E22 reserved +3 after placing', pg_temp.resv(2001) = :r0 + 3);
UPDATE orders SET status = 'cancelled', cancellation_reason = 'customer changed mind' WHERE id = pg_temp.u(5304);
SELECT pg_temp.chk('E23 cancel releases reserved stock (old bug: stayed locked)', pg_temp.resv(2001) = :r0);

-- ====================== F. prepaid (eSewa) flow ======================
SELECT pg_temp.mkorder(pg_temp.u(5401), pg_temp.it(3001,2), p_method => 'esewa');
SELECT pg_temp.err('F1 online order cannot be accepted before payment', $q$UPDATE orders SET status = 'accepted' WHERE id = pg_temp.u(5401)$q$, 'payment is not confirmed');
INSERT INTO payments(id, order_id, method, amount, status, provider, provider_txn_id) VALUES (pg_temp.u(9001), pg_temp.u(5401), 'esewa', 230, 'pending', 'esewa', 'TXN-1');
SELECT pg_temp.chk('F2 pending payment keeps order pending', (SELECT payment_status = 'pending' FROM orders WHERE id=pg_temp.u(5401)));
UPDATE payments SET status = 'paid', paid_at = now() WHERE id = pg_temp.u(9001);
SELECT pg_temp.chk('F3 webhook marks payment paid -> order paid', (SELECT payment_status = 'paid' FROM orders WHERE id=pg_temp.u(5401)));
SELECT pg_temp.err('F4 duplicate webhook txn id rejected', $q$INSERT INTO payments(order_id, method, amount, status, provider, provider_txn_id) VALUES (pg_temp.u(5401), 'esewa', 230, 'paid', 'esewa', 'TXN-1')$q$, 'duplicate key');
SELECT pg_temp.go(pg_temp.u(5401), 'preparing');
SELECT pg_temp.err('F5 prepaid: no tolerance above the ordered weight', $q$UPDATE order_items SET quantity_fulfilled = 2.05 WHERE order_id = pg_temp.u(5401)$q$, 'exceeds ordered');
UPDATE order_items SET quantity_fulfilled = 1.5 WHERE order_id = pg_temp.u(5401);
UPDATE orders SET status = 'ready_for_pickup' WHERE id = pg_temp.u(5401);
SELECT pg_temp.chk('F6 weight shortfall queues a 50 refund for the prepaid customer (230 paid, now 180)',
  (SELECT amount = 50 AND status = 'pending' AND reason = 'weight adjustment' FROM refunds WHERE order_id=pg_temp.u(5401)));
SELECT pg_temp.err('F7 refund cannot exceed what was paid', $q$INSERT INTO refunds(order_id, amount, reason) VALUES (pg_temp.u(5401), 500, 'x')$q$, 'exceed the amount paid');
UPDATE refunds SET status = 'processed', processed_at = now() WHERE order_id = pg_temp.u(5401);
SELECT pg_temp.chk('F8 processed refund -> payment_status partially_refunded', (SELECT payment_status = 'partially_refunded' FROM orders WHERE id=pg_temp.u(5401)));
SELECT pg_temp.mkorder(pg_temp.u(5402), pg_temp.it(3001,1), p_method => 'khalti');
INSERT INTO payments(order_id, method, amount, status, provider, provider_txn_id, paid_at) VALUES (pg_temp.u(5402), 'khalti', 130, 'paid', 'khalti', 'KH-1', now());
UPDATE orders SET status = 'cancelled', cancellation_reason = 'store out of stock' WHERE id = pg_temp.u(5402);
SELECT pg_temp.chk('F9 cancelling a paid online order queues a full refund (130)', (SELECT amount = 130 AND status = 'pending' AND payment_id IS NOT NULL FROM refunds WHERE order_id=pg_temp.u(5402)));

-- ====================== G. rider dispatch details ======================
SELECT pg_temp.mkorder(pg_temp.u(5501), pg_temp.it(3003,1));
SELECT pg_temp.go(pg_temp.u(5501), 'ready_for_pickup');
SELECT pg_temp.err('G1 KYC-pending offline rider cannot be offered a job', $q$INSERT INTO rider_assignments(order_id, rider_id) VALUES (pg_temp.u(5501), pg_temp.u(123))$q$, 'not available');
SELECT pg_temp.chk('G2 rider 1 sees the job in "available orders"', (SELECT count(*) FROM available_orders_for_rider(pg_temp.u(121), 5000) WHERE order_id = pg_temp.u(5501)) = 1);
SELECT pg_temp.chk('G3 KYC-pending rider sees nothing', (SELECT count(*) FROM available_orders_for_rider(pg_temp.u(123), 5000)) = 0);
INSERT INTO rider_assignments(id, order_id, rider_id, status) VALUES (pg_temp.u(8101), pg_temp.u(5501), pg_temp.u(121), 'accepted');
SELECT pg_temp.chk('G4 pull-model accept assigns the order', (SELECT rider_id = pg_temp.u(121) AND status = 'rider_assigned' FROM orders WHERE id=pg_temp.u(5501)));
SELECT pg_temp.err('G5 second rider cannot take an assigned order', $q$INSERT INTO rider_assignments(order_id, rider_id, status) VALUES (pg_temp.u(5501), pg_temp.u(122), 'accepted')$q$, 'not waiting for a rider');
UPDATE orders SET status = 'ready_for_pickup' WHERE id = pg_temp.u(5501);
SELECT pg_temp.chk('G6 rider drops the job -> order unassigned, rider free, assignment cancelled',
  (SELECT rider_id IS NULL FROM orders WHERE id=pg_temp.u(5501))
  AND (SELECT status = 'online' FROM riders WHERE id=pg_temp.u(121))
  AND (SELECT status = 'cancelled' FROM rider_assignments WHERE id=pg_temp.u(8101)));
INSERT INTO rider_assignments(id, order_id, rider_id, status, expires_at) VALUES (pg_temp.u(8102), pg_temp.u(5501), pg_temp.u(121), 'offered', now() - interval '5 seconds');
SELECT pg_temp.err('G7 expired offer cannot be accepted', $q$UPDATE rider_assignments SET status = 'accepted' WHERE id = pg_temp.u(8102)$q$, 'expired');
SELECT pg_temp.err('G8 rider not KYC-approved cannot be assigned manually', $q$UPDATE orders SET rider_id = pg_temp.u(123), status = 'rider_assigned' WHERE id = pg_temp.u(5501)$q$, 'not KYC-approved');
SELECT pg_temp.err('G9 rider cannot go online while KYC pending (existing rule)', $q$UPDATE riders SET status = 'online', current_location = pg_temp.pt(80.6,28.7) WHERE id = pg_temp.u(123)$q$, 'chk_online_requires_kyc');

-- ====================== H. rider money ======================
SELECT pg_temp.chk('H1 rider 2 owes cash (net_payable negative)', (SELECT net_payable < 0 FROM v_rider_balance WHERE rider_id=pg_temp.u(122)));
SELECT pg_temp.err('H2 payout blocked while the rider holds more COD cash than earnings', $q$SELECT create_rider_payout(pg_temp.u(122), 'khalti', '9800000000', pg_temp.u(1))$q$, 'available balance');
INSERT INTO rider_payouts(rider_id, amount, method, status, requested_by, note) VALUES (pg_temp.u(122), -460, 'cash', 'paid', pg_temp.u(1), 'COD cash handed in');
SELECT pg_temp.chk('H3 negative payout remits the COD cash', (SELECT cod_outstanding = 0 AND net_payable = 29 FROM v_rider_balance WHERE rider_id=pg_temp.u(122)));
SELECT create_rider_payout(pg_temp.u(122), 'khalti', '9800000000', pg_temp.u(1)) AS pid \gset
SELECT pg_temp.chk('H4 payout bundles the earning (29) and links it', (SELECT amount = 29 FROM rider_payouts WHERE id = :'pid') AND (SELECT payout_id = :'pid' FROM rider_earnings WHERE order_id=pg_temp.u(5301)));
SELECT pg_temp.err('H5 nothing left to pay out', $q$SELECT create_rider_payout(pg_temp.u(122), 'khalti', '9800000000', pg_temp.u(1))$q$, 'nothing to pay out');
UPDATE rider_payouts SET status = 'paid', processed_by = pg_temp.u(1) WHERE id = :'pid';
SELECT pg_temp.chk('H6 paid payout marks earnings paid', (SELECT status = 'paid' FROM rider_earnings WHERE order_id=pg_temp.u(5301)));
SELECT pg_temp.err('H7 paid earnings are immutable', $q$UPDATE rider_earnings SET base_fee = 500 WHERE order_id = pg_temp.u(5301)$q$, 'immutable');
SELECT pg_temp.err('H8 paid payout is final', $q$UPDATE rider_payouts SET status = 'rejected' WHERE id = (SELECT id FROM rider_payouts WHERE amount = 29 LIMIT 1)$q$, 'already paid');

-- ====================== I. store settlement ======================
INSERT INTO store_payouts(id, store_id, period_start, period_end) VALUES (pg_temp.u(9501), pg_temp.u(1001), current_date - 7, current_date);
INSERT INTO store_payout_items(payout_id, order_id) SELECT pg_temp.u(9501), order_id FROM v_order_settlement WHERE store_id = pg_temp.u(1001) AND NOT is_settled;
SELECT pg_temp.chk('I1 payout header derived from items; net = gross - commission',
  (SELECT gross_amount = 430 + 1000 AND commission_amount = 43 + 100 AND net_amount = 1287 FROM store_payouts WHERE id=pg_temp.u(9501)),
  (SELECT gross_amount||'/'||commission_amount||'/'||net_amount FROM store_payouts WHERE id=pg_temp.u(9501)));
SELECT pg_temp.err('I2 an order can be settled only once', $q$INSERT INTO store_payout_items(payout_id, order_id) VALUES (pg_temp.u(9501), pg_temp.u(5301))$q$, 'duplicate key');
SELECT pg_temp.err('I3 undelivered order cannot be settled', $q$INSERT INTO store_payout_items(payout_id, order_id) VALUES (pg_temp.u(9501), pg_temp.u(5001))$q$, 'only delivered');
INSERT INTO store_payouts(id, store_id) VALUES (pg_temp.u(9502), pg_temp.u(1002));
SELECT pg_temp.err('I4 order of another store cannot be added', $q$INSERT INTO store_payout_items(payout_id, order_id) VALUES (pg_temp.u(9502), pg_temp.u(5301))$q$, 'another store');
SELECT pg_temp.chk('I5 settled flag flips in the view', (SELECT bool_and(is_settled) FROM v_order_settlement WHERE store_id = pg_temp.u(1001)));
UPDATE store_payouts SET status = 'paid' WHERE id = pg_temp.u(9501);
SELECT pg_temp.err('I6 paid payout is locked (no new items)', $q$INSERT INTO store_payout_items(payout_id, order_id) VALUES (pg_temp.u(9501), pg_temp.u(5001))$q$, 'locked|only delivered');
SELECT pg_temp.err('I7 paid payout is immutable', $q$UPDATE store_payouts SET adjustment = 5 WHERE id = pg_temp.u(9501)$q$, 'immutable');

-- ====================== J. returns, wallet ======================
SELECT pg_temp.err('J0 customer can only claim items of a delivered order',
  $q$INSERT INTO return_requests(id, order_id, customer_id, reason) VALUES (pg_temp.u(9601), pg_temp.u(5001), pg_temp.u(11), 'not_fresh'); INSERT INTO return_request_items(return_request_id, order_item_id, quantity) SELECT pg_temp.u(9601), id, 1 FROM order_items WHERE order_id = pg_temp.u(5001) LIMIT 1$q$, 'only delivered');
INSERT INTO return_requests(id, order_id, customer_id, reason, resolution) VALUES (pg_temp.u(9602), pg_temp.u(5301), pg_temp.u(11), 'not_fresh', 'store_credit');
INSERT INTO return_request_items(return_request_id, order_item_id, quantity)
SELECT pg_temp.u(9602), id, 1 FROM order_items WHERE order_id = pg_temp.u(5301) AND variant_id = pg_temp.u(3001);
SELECT pg_temp.chk('J1 valid claim accepted (1 of 1.9 kg)', EXISTS (SELECT 1 FROM return_request_items WHERE return_request_id = pg_temp.u(9602)));
INSERT INTO return_requests(id, order_id, customer_id, reason) VALUES (pg_temp.u(9603), pg_temp.u(5301), pg_temp.u(11), 'damaged');
SELECT pg_temp.err('J2 cannot claim more than bought (1 + 1.5 > 1.9)', $q$INSERT INTO return_request_items(return_request_id, order_item_id, quantity) SELECT pg_temp.u(9603), id, 1.5 FROM order_items WHERE order_id = pg_temp.u(5301) AND variant_id = pg_temp.u(3001)$q$, 'exceeds purchased');
-- 0008 (T5.01): refunds start pending; processing is the transition
-- that credits the wallet, so queue then process.
INSERT INTO refunds(order_id, return_request_id, amount, reason) VALUES (pg_temp.u(5301), pg_temp.u(9602), 100, 'not fresh');
UPDATE refunds SET status = 'processed' WHERE order_id = pg_temp.u(5301) AND return_request_id = pg_temp.u(9602);
SELECT pg_temp.chk('J3 store_credit refund credits the wallet', (SELECT balance = 100 FROM wallets WHERE user_id = pg_temp.u(11)));
SELECT pg_temp.err('J4 wallet cannot go negative', $q$INSERT INTO wallet_transactions(user_id, amount, reason) VALUES (pg_temp.u(11), -150, 'order_payment')$q$, 'negative|wallets_balance_check');
UPDATE orders SET delivered_at = now() - interval '3 days' WHERE id = pg_temp.u(5301);
SELECT pg_temp.err('J5 claim after the window (24 h)', $q$INSERT INTO return_request_items(return_request_id, order_item_id, quantity) SELECT pg_temp.u(9603), id, 0.5 FROM order_items WHERE order_id = pg_temp.u(5301) AND variant_id = pg_temp.u(3001)$q$, 'window closed');

-- ====================== K. users / roles / retention / audit ======================
INSERT INTO users(id, phone, full_name, role) VALUES (pg_temp.u(31), '+9779899999999', 'Leaver', 'customer');
UPDATE users SET deleted_at = now(), status = 'deleted' WHERE id = pg_temp.u(31);
INSERT INTO users(id, phone, full_name, role) VALUES (pg_temp.u(32), '+9779899999999', 'Same person, new account', 'customer');
SELECT pg_temp.chk('K1 deleted user can re-register with the same phone (old bug: duplicate key)', EXISTS (SELECT 1 FROM users WHERE id = pg_temp.u(32)));
SELECT pg_temp.err('K2 two LIVE users cannot share a phone', $q$INSERT INTO users(phone, full_name, role) VALUES ('+9779899999999', 'dup', 'customer')$q$, 'duplicate key');
SELECT pg_temp.err('K3 role is immutable', $q$UPDATE users SET role = 'admin' WHERE id = pg_temp.u(11)$q$, 'cannot be changed');
SELECT pg_temp.err('K4 store owner must have the store_owner role', $q$INSERT INTO stores(owner_id, name_en, name_ne, slug, phone, address_text, location) VALUES (pg_temp.u(11), 'a', 'a', 'a', '+9779800000009', 'x', pg_temp.pt(80.6, 28.7))$q$, 'store_owner');

INSERT INTO rider_location_history(rider_id, location) VALUES (pg_temp.u(121), pg_temp.pt(80.59, 28.688));
SELECT pg_temp.chk('K5 location history insert lands in the monthly partition',
  (SELECT count(*) FROM rider_location_history_default) = 0 AND (SELECT count(*) FROM rider_location_history) = 1);
INSERT INTO rider_location_history(rider_id, location, recorded_at) VALUES (pg_temp.u(121), pg_temp.pt(80.59, 28.688), '2020-05-05');
SELECT pg_temp.err('K6 location history rows cannot be deleted', $q$DELETE FROM rider_location_history WHERE recorded_at < '2021-01-01'$q$, 'append-only');
SELECT ensure_rlh_partition('2019-01-01');
SELECT pg_temp.chk('K7 retention = drop old partitions', drop_old_rlh_partitions(3) >= 1 AND to_regclass('public.rider_location_history_2019_01') IS NULL);

SELECT set_config('app.user_id', pg_temp.u(1)::text, false);
UPDATE stores SET is_open = false WHERE id = pg_temp.u(1002);
UPDATE stores SET status = 'suspended' WHERE id = pg_temp.u(1002);
SELECT pg_temp.chk('K8 store suspension audited with the acting admin',
  (SELECT count(*) FROM audit_logs WHERE entity_type = 'stores' AND entity_id = pg_temp.u(1002) AND actor_user_id = pg_temp.u(1) AND new_data->>'status' = 'suspended') = 1);
SELECT count(*) AS audits_before FROM audit_logs \gset
UPDATE riders SET current_location = pg_temp.pt(80.5901, 28.6881), location_updated_at = now() WHERE id = pg_temp.u(121);
SELECT pg_temp.chk('K9 GPS pings are NOT audited (no noise)', (SELECT count(*) FROM audit_logs) = :audits_before);
UPDATE riders SET kyc_status = 'approved', kyc_reviewed_by = pg_temp.u(1) WHERE id = pg_temp.u(123);
SELECT pg_temp.chk('K10 KYC approval audited and ID numbers are redacted',
  (SELECT count(*) FROM audit_logs WHERE entity_type = 'riders' AND entity_id = pg_temp.u(123) AND new_data->>'kyc_status' = 'approved'
      AND NOT (new_data ? 'citizenship_no_enc') AND NOT (new_data ? 'license_no_hash')) = 1);
UPDATE orders SET status = 'cancelled', cancellation_reason = 'k11: actor test' WHERE id = pg_temp.u(5501);
SELECT pg_temp.chk('K11 order status history carries the actor', (SELECT count(*) FROM order_status_history WHERE changed_by = pg_temp.u(1)) > 0);

SELECT pg_temp.err('K12 delivered order: rider fee cannot be edited afterwards', $q$UPDATE orders SET rider_fee = 500 WHERE id = pg_temp.u(5301)$q$, 'financially frozen');
SELECT pg_temp.err('K13 delivered order: store net cannot be edited afterwards', $q$UPDATE orders SET store_net_amount = 999 WHERE id = pg_temp.u(5301)$q$, 'financially frozen');
SELECT pg_temp.err('K14 delivered order: total cannot be edited afterwards', $q$UPDATE orders SET delivery_fee = 0 WHERE id = pg_temp.u(5301)$q$, 'financially frozen');

-- ====================== L. bilingual + misc ======================
SELECT pg_temp.err('L1 product needs a Nepali name', $q$INSERT INTO products(store_id, name_en, base_unit) VALUES (pg_temp.u(1001), 'Carrot', 'kg')$q$, 'name_ne');
SELECT pg_temp.err('L2 store needs a Nepali name', $q$INSERT INTO stores(owner_id, name_en, slug, phone, address_text, location) VALUES (pg_temp.u(2), 'Z', 'z', '+9779800000008', 'x', pg_temp.pt(80.6,28.7))$q$, 'name_ne');
SELECT pg_temp.err('L3 offer needs a Nepali title', $q$INSERT INTO offers(scope, created_by, title_en, discount_type, discount_value, starts_at, ends_at) VALUES ('platform', pg_temp.u(1), 'x', 'fixed_amount', 5, now(), now() + interval '1 day')$q$, 'title_ne');
SELECT pg_temp.chk('L4 romanized search finds Nepali products ("golbheda" -> Tomato)', (SELECT count(*) FROM products WHERE search_keywords ILIKE '%golbheda%') = 4);
SELECT pg_temp.chk('L5 Nepali name search (trigram) works', (SELECT count(*) FROM products WHERE name_ne ILIKE '%गोलभे%') = 4);
SELECT pg_temp.chk('L6 platform settings seeded', (SELECT count(*) FROM platform_settings) >= 8 AND setting_num('weight_tolerance_pct', 0) = 5);
SELECT pg_temp.err('L7 orders cannot be deleted', $q$DELETE FROM orders WHERE id = pg_temp.u(5001)$q$, 'cannot be deleted');
SELECT pg_temp.err('L8 order total cannot be forced', $q$UPDATE orders SET status = 'delivered' WHERE id = pg_temp.u(5001)$q$, 'Invalid order transition');
SELECT pg_temp.chk('L9 invariant: on_hand never negative, reserved <= on_hand', NOT EXISTS (SELECT 1 FROM inventory WHERE quantity_on_hand < 0 OR reserved_qty > quantity_on_hand));
SELECT pg_temp.chk('L10 every non-final order still has its reservation',
  NOT EXISTS (SELECT 1 FROM orders o WHERE o.status IN ('pending','accepted','preparing')
                AND NOT EXISTS (SELECT 1 FROM inventory_movements m WHERE m.order_id = o.id AND m.reason = 'reservation')));

SELECT pg_temp.chk('L11 stock matches the ledger after every scenario (v_inventory_drift is empty)', (SELECT count(*) FROM v_inventory_drift) = 0,
  (SELECT string_agg(product_id::text, ',') FROM v_inventory_drift));

-- ====================== report ======================
SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name || CASE WHEN ok OR detail = '' THEN '' ELSE '   <-- ' || detail END FROM pg_temp.results ORDER BY seq;
SELECT '----';
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed, ' || count(*) || ' total' FROM pg_temp.results;
