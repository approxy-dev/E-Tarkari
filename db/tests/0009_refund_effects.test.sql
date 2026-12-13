-- =====================================================================
-- E-Tarkari SQL tests for migration 0009 (refund effects, T5.05).
--
-- Runs as the migration role against a database that already has
-- 0001-0009 applied. Self-contained fixtures; everything runs
-- inside a transaction that is rolled back. Prints
-- "N passed, M failed, T total" like the other suites.
--
-- The point: processing a refund credits the wallet exactly when
-- the routing policy says so — store-credit resolution, wallet
-- payment and COD payment (cash already collected) credit;
-- a provider payment does not (the adapter moved that money) —
-- and the linked payment's method routes, not the order's
-- current method.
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
  SELECT ('00000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid
$$ LANGUAGE sql IMMUTABLE;

BEGIN;

-- Fixtures: owner, one customer, an approved open store with a fee
-- tier, one product/variant in stock. Orders are 2 x 100 + 30 = 230.
INSERT INTO users(id, phone, full_name, role, status) VALUES
  (pg_temp.u(9901), '+9779800099901', 'Refund Owner',    'store_owner', 'active'),
  (pg_temp.u(9902), '+9779800099902', 'Refund Customer', 'customer',    'active');

INSERT INTO stores(id, owner_id, name_en, name_ne, slug, phone, address_text, location, status, is_open)
VALUES (pg_temp.u(9911), pg_temp.u(9901), 'Refund Store', 'x', 'refund-store-9900',
        '+9779800099901', 'x',
        ST_SetSRID(ST_MakePoint(80.59, 28.69), 4326)::geography, 'approved', true);
INSERT INTO delivery_fee_tiers(store_id, up_to_distance_m, fee)
VALUES (pg_temp.u(9911), 5000, 30);
INSERT INTO products(id, store_id, name_en, name_ne, base_unit)
VALUES (pg_temp.u(9921), pg_temp.u(9911), 'Refund Tomato', 'x', 'pack');
INSERT INTO product_variants(id, product_id, name_en, name_ne, unit, base_qty, price)
VALUES (pg_temp.u(9931), pg_temp.u(9921), 'pack', 'x', 'pack', 1, 100);
INSERT INTO inventory_movements(product_id, reason, qty_change)
VALUES (pg_temp.u(9921), 'restock', 100);

CREATE FUNCTION pg_temp.mkorder(p_id uuid, p_method payment_method) RETURNS void AS $$
BEGIN
  INSERT INTO orders(id, store_id, customer_id, recipient_name, recipient_phone,
                     delivery_address_text, delivery_location, payment_method)
  VALUES (p_id, pg_temp.u(9911), pg_temp.u(9902), 'R', '+9779800099902', 'x',
          ST_SetSRID(ST_MakePoint(80.5990, 28.6870), 4326)::geography, p_method);
  INSERT INTO order_items(order_id, variant_id, quantity) VALUES (p_id, pg_temp.u(9931), 2);
  EXECUTE 'SET CONSTRAINTS ALL IMMEDIATE';
  EXECUTE 'SET CONSTRAINTS ALL DEFERRED';
END $$ LANGUAGE plpgsql;

CREATE FUNCTION pg_temp.balance() RETURNS numeric AS $$
  SELECT COALESCE((SELECT balance FROM wallets WHERE user_id = pg_temp.u(9902)), 0)
$$ LANGUAGE sql;

CREATE FUNCTION pg_temp.credits(p_order uuid) RETURNS bigint AS $$
  SELECT count(*) FROM wallet_transactions
   WHERE user_id = pg_temp.u(9902) AND order_id = p_order AND amount > 0
$$ LANGUAGE sql;

-- R1: COD refund credits the wallet (the 0001 gap this migration
-- closes: it marked processed and moved no money).
SELECT pg_temp.mkorder(pg_temp.u(9941), 'cod');
INSERT INTO payments(id, order_id, method, amount, status)
VALUES (pg_temp.u(9951), pg_temp.u(9941), 'cod', 230, 'paid');
INSERT INTO refunds(id, order_id, payment_id, amount, reason)
VALUES (pg_temp.u(9961), pg_temp.u(9941), pg_temp.u(9951), 50, 'spoiled item');
UPDATE refunds SET status = 'processed' WHERE id = pg_temp.u(9961);
SELECT pg_temp.chk('R1 processed COD refund credits wallet 50 as refund',
  pg_temp.balance() = 50
  AND (SELECT count(*) FROM wallet_transactions
        WHERE order_id = pg_temp.u(9941) AND reason = 'refund' AND amount = 50) = 1
  AND (SELECT status FROM payments WHERE id = pg_temp.u(9951)) = 'partially_refunded');

-- R2: terminal — a second walk cannot credit twice.
SELECT pg_temp.err('R2 processed refund cannot walk to failed',
  $q$UPDATE refunds SET status = 'failed' WHERE id = pg_temp.u(9961)$q$,
  'Invalid refund transition');
SELECT pg_temp.chk('R2b balance still 50 after the refused walk',
  pg_temp.balance() = 50 AND pg_temp.credits(pg_temp.u(9941)) = 1);

-- R3: the linked payment routes, not the order's current method.
-- Order says cod, money came from the wallet: credit.
SELECT pg_temp.mkorder(pg_temp.u(9942), 'cod');
INSERT INTO payments(id, order_id, method, amount, status)
VALUES (pg_temp.u(9952), pg_temp.u(9942), 'wallet', 230, 'paid');
INSERT INTO refunds(id, order_id, payment_id, amount, reason)
VALUES (pg_temp.u(9962), pg_temp.u(9942), pg_temp.u(9952), 30, 'weight adjustment');
UPDATE refunds SET status = 'processed' WHERE id = pg_temp.u(9962);
SELECT pg_temp.chk('R3 wallet payment on a cod order credits the wallet',
  pg_temp.balance() = 80 AND pg_temp.credits(pg_temp.u(9942)) = 1);

-- R4: order says wallet, money came from eSewa: no wallet credit
-- (the provider adapter returns that money; crediting here too
-- would pay twice). This is the reverse of the 0001 behaviour.
SELECT pg_temp.mkorder(pg_temp.u(9943), 'wallet');
INSERT INTO payments(id, order_id, method, amount, status, provider, provider_txn_id)
VALUES (pg_temp.u(9953), pg_temp.u(9943), 'esewa', 230, 'paid', 'esewa', 'TXN-R4');
INSERT INTO refunds(id, order_id, payment_id, amount, reason)
VALUES (pg_temp.u(9963), pg_temp.u(9943), pg_temp.u(9953), 40, 'order cancelled');
UPDATE refunds SET status = 'processed', provider_ref = 'ES-REF-R4'
 WHERE id = pg_temp.u(9963);
SELECT pg_temp.chk('R4 provider payment on a wallet order credits nothing',
  pg_temp.balance() = 80 AND pg_temp.credits(pg_temp.u(9943)) = 0
  AND (SELECT status FROM payments WHERE id = pg_temp.u(9953)) = 'partially_refunded');

-- R5: store-credit resolution beats the provider route.
SELECT pg_temp.mkorder(pg_temp.u(9944), 'khalti');
INSERT INTO payments(id, order_id, method, amount, status, provider, provider_txn_id)
VALUES (pg_temp.u(9954), pg_temp.u(9944), 'khalti', 230, 'paid', 'khalti', 'TXN-R5');
INSERT INTO return_requests(id, order_id, customer_id, reason, resolution)
VALUES (pg_temp.u(9974), pg_temp.u(9944), pg_temp.u(9902), 'poor_quality', 'store_credit');
INSERT INTO refunds(id, order_id, payment_id, return_request_id, amount, reason)
VALUES (pg_temp.u(9964), pg_temp.u(9944), pg_temp.u(9954), pg_temp.u(9974), 60, 'return');
UPDATE refunds SET status = 'processed' WHERE id = pg_temp.u(9964);
SELECT pg_temp.chk('R5 store-credit resolution credits as store_credit',
  pg_temp.balance() = 140
  AND (SELECT count(*) FROM wallet_transactions
        WHERE order_id = pg_temp.u(9944) AND reason = 'store_credit' AND amount = 60) = 1);

-- R6: an unlinked refund falls back to the order method. The
-- refund exceeds any single payment's room, so the guard leaves
-- payment_id null; the order is COD, so it still credits.
SELECT pg_temp.mkorder(pg_temp.u(9945), 'cod');
INSERT INTO payments(id, order_id, method, amount, status)
VALUES (pg_temp.u(9955), pg_temp.u(9945), 'cod', 100, 'paid'),
       (pg_temp.u(9956), pg_temp.u(9945), 'cod', 130, 'paid');
INSERT INTO refunds(id, order_id, amount, reason)
VALUES (pg_temp.u(9965), pg_temp.u(9945), 200, 'order cancelled');
SELECT pg_temp.chk('R6a refund no single payment covers stays unlinked',
  (SELECT payment_id IS NULL FROM refunds WHERE id = pg_temp.u(9965)));
UPDATE refunds SET status = 'processed' WHERE id = pg_temp.u(9965);
SELECT pg_temp.chk('R6b unlinked COD refund credits via the order method',
  pg_temp.balance() = 340 AND pg_temp.credits(pg_temp.u(9945)) = 1);

-- R7: a failed refund credits nothing, whatever the route.
SELECT pg_temp.mkorder(pg_temp.u(9946), 'wallet');
INSERT INTO payments(id, order_id, method, amount, status)
VALUES (pg_temp.u(9957), pg_temp.u(9946), 'wallet', 230, 'paid');
INSERT INTO refunds(id, order_id, payment_id, amount, reason)
VALUES (pg_temp.u(9966), pg_temp.u(9946), pg_temp.u(9957), 25, 'weight adjustment');
UPDATE refunds SET status = 'failed' WHERE id = pg_temp.u(9966);
SELECT pg_temp.chk('R7 failed wallet refund credits nothing',
  pg_temp.balance() = 340 AND pg_temp.credits(pg_temp.u(9946)) = 0);

-- R8: EXECUTE lockdown restated.
SELECT pg_temp.chk('R8 refund_effects is not executable by app_backend or PUBLIC',
  NOT has_function_privilege('app_backend', 'refund_effects()', 'EXECUTE')
  AND NOT has_function_privilege('public', 'refund_effects()', 'EXECUTE'));

-- ===================== report =====================
SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name
       || CASE WHEN ok OR detail = '' THEN '' ELSE '   <-- ' || detail END
  FROM pg_temp.results ORDER BY seq;
SELECT '----';
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed, ' || count(*) || ' total'
  FROM pg_temp.results;

ROLLBACK;
