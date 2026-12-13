-- =====================================================================
-- E-Tarkari SQL tests for migration 0008 (payments/wallet, T5.01, G7).
--
-- Runs as the migration role against a database that already has
-- 0001-0008 applied. Self-contained fixtures; everything runs inside
-- a transaction that is rolled back, so this file leaves nothing
-- behind. Prints "N passed, M failed, T total" like the other suites.
--
-- The point: a top-up payment has a shape, an idempotency key replays
-- as a conflict, payment/refund statuses walk only their legal edges,
-- a refunded payment status exists only behind processed refunds,
-- and processing a wallet refund twice credits the wallet once.
-- =====================================================================
\set ON_ERROR_STOP off
\pset tuples_only on
\pset format unaligned
SET client_min_messages = warning;

CREATE TEMP TABLE results(seq serial, name text, ok boolean, detail text);

CREATE FUNCTION pg_temp.chk(p_name text, p_ok boolean, p_detail text DEFAULT '') RETURNS void AS $$
BEGIN INSERT INTO pg_temp.results(name, ok, detail) VALUES (p_name, COALESCE(p_ok, false), p_detail); END $$ LANGUAGE plpgsql;

-- Runs a statement that must fail with a message matching p_pat.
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

-- Fixtures: owner, two customers, an approved open store with a fee
-- tier, one product/variant in stock. Orders are 2 x 100 + 30 = 230.
INSERT INTO users(id, phone, full_name, role, status) VALUES
  (pg_temp.u(9801), '+9779800099801', 'Pay Owner',    'store_owner', 'active'),
  (pg_temp.u(9802), '+9779800099802', 'Pay Customer', 'customer',    'active'),
  (pg_temp.u(9803), '+9779800099803', 'Pay Other',    'customer',    'active');

INSERT INTO stores(id, owner_id, name_en, name_ne, slug, phone, address_text, location, status, is_open)
VALUES (pg_temp.u(9811), pg_temp.u(9801), 'Pay Store', 'x', 'pay-store-9800',
        '+9779800099801', 'x',
        ST_SetSRID(ST_MakePoint(80.59, 28.69), 4326)::geography, 'approved', true);
INSERT INTO delivery_fee_tiers(store_id, up_to_distance_m, fee)
VALUES (pg_temp.u(9811), 5000, 30);
INSERT INTO products(id, store_id, name_en, name_ne, base_unit)
VALUES (pg_temp.u(9821), pg_temp.u(9811), 'Pay Tomato', 'x', 'pack');
INSERT INTO product_variants(id, product_id, name_en, name_ne, unit, base_qty, price)
VALUES (pg_temp.u(9831), pg_temp.u(9821), 'pack', 'x', 'pack', 1, 100);
INSERT INTO inventory_movements(product_id, reason, qty_change)
VALUES (pg_temp.u(9821), 'restock', 100);

CREATE FUNCTION pg_temp.mkorder(p_id uuid, p_method payment_method) RETURNS void AS $$
BEGIN
  INSERT INTO orders(id, store_id, customer_id, recipient_name, recipient_phone,
                     delivery_address_text, delivery_location, payment_method)
  VALUES (p_id, pg_temp.u(9811), pg_temp.u(9802), 'R', '+9779800099802', 'x',
          ST_SetSRID(ST_MakePoint(80.5990, 28.6870), 4326)::geography, p_method);
  INSERT INTO order_items(order_id, variant_id, quantity) VALUES (p_id, pg_temp.u(9831), 2);
  EXECUTE 'SET CONSTRAINTS ALL IMMEDIATE';
  EXECUTE 'SET CONSTRAINTS ALL DEFERRED';
END $$ LANGUAGE plpgsql;

SELECT pg_temp.mkorder(pg_temp.u(9841), 'esewa');   -- order 1: provider flow
SELECT pg_temp.mkorder(pg_temp.u(9842), 'wallet');  -- order 2: wallet + refunds
SELECT pg_temp.mkorder(pg_temp.u(9843), 'khalti');  -- order 3: failed refund
SELECT pg_temp.chk('P0 fixture orders total 230',
  (SELECT count(*) FROM orders WHERE id IN (pg_temp.u(9841), pg_temp.u(9842), pg_temp.u(9843))
     AND total = 230) = 3);

-- ===================== linkage shapes =====================
INSERT INTO payments(id, user_id, purpose, method, amount, idempotency_key)
VALUES (pg_temp.u(9851), pg_temp.u(9802), 'wallet_topup', 'esewa', 500, 'topup-key-1');
SELECT pg_temp.chk('P1 top-up payment inserts pending with no order',
  (SELECT purpose = 'wallet_topup' AND order_id IS NULL AND status = 'pending'
          AND user_id = pg_temp.u(9802) AND paid_at IS NULL
     FROM payments WHERE id = pg_temp.u(9851)));

SELECT pg_temp.err('P2 top-up payment cannot also name an order',
  $q$INSERT INTO payments(user_id, purpose, order_id, method, amount)
     VALUES (pg_temp.u(9802), 'wallet_topup', pg_temp.u(9841), 'esewa', 10)$q$,
  'chk_payment_linkage');
SELECT pg_temp.err('P3 order payment must name its order',
  $q$INSERT INTO payments(user_id, purpose, method, amount)
     VALUES (pg_temp.u(9802), 'order', 'esewa', 10)$q$,
  'chk_payment_linkage');
SELECT pg_temp.err('P4 top-up cannot be funded by wallet or COD',
  $q$INSERT INTO payments(user_id, purpose, method, amount)
     VALUES (pg_temp.u(9802), 'wallet_topup', 'wallet', 10)$q$,
  'chk_payment_topup_method');
SELECT pg_temp.err('P5 top-up payment requires a user',
  $q$INSERT INTO payments(purpose, method, amount)
     VALUES ('wallet_topup', 'esewa', 10)$q$,
  'wallet top-up payment requires a user');
SELECT pg_temp.err('P6 provider must match the method',
  $q$INSERT INTO payments(user_id, purpose, method, amount, provider)
     VALUES (pg_temp.u(9802), 'wallet_topup', 'esewa', 10, 'khalti')$q$,
  'chk_payment_provider');
SELECT pg_temp.err('P7 provider txn id without a provider is refused',
  $q$INSERT INTO payments(user_id, purpose, method, amount, provider_txn_id)
     VALUES (pg_temp.u(9802), 'wallet_topup', 'esewa', 10, 'TXN-ORPHAN')$q$,
  'chk_payment_provider_txn');

-- Legacy order-payment shape (no user_id/purpose, as the COD trigger
-- and pre-0008 callers write it): payer filled from the order.
INSERT INTO payments(id, order_id, method, amount, status)
VALUES (pg_temp.u(9852), pg_temp.u(9842), 'wallet', 230, 'paid');
SELECT pg_temp.chk('P8 legacy wallet payment gains purpose and payer',
  (SELECT purpose = 'order' AND user_id = pg_temp.u(9802) AND paid_at IS NOT NULL
     FROM payments WHERE id = pg_temp.u(9852)));
SELECT pg_temp.err('P9 order payment payer must be the order customer',
  $q$INSERT INTO payments(order_id, user_id, method, amount)
     VALUES (pg_temp.u(9841), pg_temp.u(9803), 'esewa', 10)$q$,
  'payment user does not match');

-- ===================== idempotency =====================
SELECT pg_temp.err('P10 same payer replaying a key conflicts, even for another purpose',
  $q$INSERT INTO payments(order_id, user_id, method, amount, idempotency_key)
     VALUES (pg_temp.u(9841), pg_temp.u(9802), 'esewa', 230, 'topup-key-1')$q$,
  'uq_payment_idempotency');
INSERT INTO payments(user_id, purpose, method, amount, idempotency_key)
VALUES (pg_temp.u(9803), 'wallet_topup', 'khalti', 500, 'topup-key-1');
SELECT pg_temp.chk('P11 the same key under another payer is a different payment',
  (SELECT count(*) FROM payments WHERE idempotency_key = 'topup-key-1') = 2);
INSERT INTO payments(user_id, purpose, method, amount) VALUES
  (pg_temp.u(9802), 'wallet_topup', 'esewa', 10),
  (pg_temp.u(9802), 'wallet_topup', 'esewa', 10);
SELECT pg_temp.chk('P12 keyless payments never collide',
  (SELECT count(*) FROM payments
    WHERE user_id = pg_temp.u(9802) AND purpose = 'wallet_topup'
      AND idempotency_key IS NULL AND amount = 10) = 2);

-- ===================== payment transitions =====================
SELECT pg_temp.err('P13 a payment cannot be born refunded',
  $q$INSERT INTO payments(order_id, method, amount, status)
     VALUES (pg_temp.u(9841), 'esewa', 230, 'refunded')$q$,
  'Invalid payment transition: new -> refunded');
INSERT INTO payments(id, order_id, method, amount, provider, idempotency_key)
VALUES (pg_temp.u(9853), pg_temp.u(9841), 'esewa', 230, 'esewa', 'order-key-1');
UPDATE payments SET status = 'paid', provider_txn_id = 'ES-1' WHERE id = pg_temp.u(9853);
SELECT pg_temp.chk('P14 pending -> paid stamps paid_at and pays the order',
  (SELECT paid_at IS NOT NULL FROM payments WHERE id = pg_temp.u(9853))
  AND (SELECT payment_status = 'paid' FROM orders WHERE id = pg_temp.u(9841)));
SELECT pg_temp.err('P15 paid cannot go back to pending',
  $q$UPDATE payments SET status = 'pending' WHERE id = pg_temp.u(9853)$q$,
  'Invalid payment transition: paid -> pending');
SELECT pg_temp.err('P16 paid cannot fail',
  $q$UPDATE payments SET status = 'failed' WHERE id = pg_temp.u(9853)$q$,
  'Invalid payment transition: paid -> failed');
SELECT pg_temp.err('P17 paid -> refunded cannot be forged without processed refunds',
  $q$UPDATE payments SET status = 'refunded' WHERE id = pg_temp.u(9853)$q$,
  'Invalid payment transition: paid -> refunded');
SELECT pg_temp.err('P18 payment amount is immutable',
  $q$UPDATE payments SET amount = 1 WHERE id = pg_temp.u(9853)$q$,
  'immutable');
SELECT pg_temp.err('P19 provider fields freeze once paid',
  $q$UPDATE payments SET provider_payload = '{"forged":true}' WHERE id = pg_temp.u(9853)$q$,
  'provider fields are frozen');

INSERT INTO payments(id, user_id, purpose, method, amount)
VALUES (pg_temp.u(9854), pg_temp.u(9802), 'wallet_topup', 'khalti', 75);
UPDATE payments SET status = 'failed' WHERE id = pg_temp.u(9854);
SELECT pg_temp.err('P20 failed is terminal for payments',
  $q$UPDATE payments SET status = 'paid' WHERE id = pg_temp.u(9854)$q$,
  'Invalid payment transition: failed -> paid');

-- ===================== refunds, sync, double credit =====================
-- Wallet balance starts at 1000 (unlinked manual top-up, unchanged).
INSERT INTO wallet_transactions(user_id, amount, reason)
VALUES (pg_temp.u(9802), 1000, 'topup');
SELECT pg_temp.err('P21 a refund cannot be born processed',
  $q$INSERT INTO refunds(order_id, amount, status) VALUES (pg_temp.u(9842), 10, 'processed')$q$,
  'Invalid refund transition: new -> processed');
SELECT pg_temp.err('P22 refund cap prose is the 0001 sentence',
  $q$INSERT INTO refunds(order_id, amount) VALUES (pg_temp.u(9842), 231)$q$,
  'would exceed the amount paid');
INSERT INTO refunds(id, order_id, amount, reason)
VALUES (pg_temp.u(9861), pg_temp.u(9842), 100, 'partial');
SELECT pg_temp.chk('P23 refund payment_id is filled from the paid payment',
  (SELECT payment_id = pg_temp.u(9852) AND status = 'pending'
     FROM refunds WHERE id = pg_temp.u(9861)));
UPDATE refunds SET status = 'processed' WHERE id = pg_temp.u(9861);
SELECT pg_temp.chk('P24 processing syncs payment and order to partially_refunded',
  (SELECT status = 'partially_refunded' FROM payments WHERE id = pg_temp.u(9852))
  AND (SELECT payment_status = 'partially_refunded' FROM orders WHERE id = pg_temp.u(9842))
  AND (SELECT processed_at IS NOT NULL FROM refunds WHERE id = pg_temp.u(9861)));
SELECT pg_temp.chk('P25 wallet refund credited exactly once (1000 + 100)',
  (SELECT balance = 1100 FROM wallets WHERE user_id = pg_temp.u(9802)));
SELECT pg_temp.err('P26 processed refund cannot fail (double-credit path, step 1)',
  $q$UPDATE refunds SET status = 'failed' WHERE id = pg_temp.u(9861)$q$,
  'refunds are terminal');
SELECT pg_temp.err('P27 processed refund cannot be re-processed with new fields',
  $q$UPDATE refunds SET status = 'processed', provider_ref = 'again'
      WHERE id = pg_temp.u(9861)$q$,
  'refunds are terminal');
SELECT pg_temp.chk('P28 balance unchanged after double-process attempts',
  (SELECT balance = 1100 FROM wallets WHERE user_id = pg_temp.u(9802)));

INSERT INTO refunds(id, order_id, amount, reason)
VALUES (pg_temp.u(9862), pg_temp.u(9842), 130, 'rest');
UPDATE refunds SET status = 'processed' WHERE id = pg_temp.u(9862);
SELECT pg_temp.chk('P29 final partial refund refunds payment and order in full',
  (SELECT status = 'refunded' FROM payments WHERE id = pg_temp.u(9852))
  AND (SELECT payment_status = 'refunded' FROM orders WHERE id = pg_temp.u(9842))
  AND (SELECT balance = 1230 FROM wallets WHERE user_id = pg_temp.u(9802)));
SELECT pg_temp.err('P30 refunded payment cannot walk back',
  $q$UPDATE payments SET status = 'partially_refunded' WHERE id = pg_temp.u(9852)$q$,
  'Invalid payment transition: refunded -> partially_refunded');

-- Failed refund: payment and order stay paid; failed is terminal.
INSERT INTO payments(id, order_id, method, amount, status, provider, provider_txn_id)
VALUES (pg_temp.u(9855), pg_temp.u(9843), 'khalti', 230, 'paid', 'khalti', 'KH-9800');
SELECT pg_temp.err('P31 refund cannot link another order''s payment',
  $q$INSERT INTO refunds(order_id, payment_id, amount)
     VALUES (pg_temp.u(9843), pg_temp.u(9853), 10)$q$,
  'does not match a paid payment');
INSERT INTO refunds(id, order_id, amount) VALUES (pg_temp.u(9863), pg_temp.u(9843), 50);
UPDATE refunds SET status = 'failed' WHERE id = pg_temp.u(9863);
SELECT pg_temp.chk('P32 failed refund leaves payment and order paid',
  (SELECT status = 'paid' FROM payments WHERE id = pg_temp.u(9855))
  AND (SELECT payment_status = 'paid' FROM orders WHERE id = pg_temp.u(9843))
  AND (SELECT processed_at IS NOT NULL FROM refunds WHERE id = pg_temp.u(9863)));
SELECT pg_temp.err('P33 failed refund cannot be processed afterwards',
  $q$UPDATE refunds SET status = 'processed' WHERE id = pg_temp.u(9863)$q$,
  'refunds are terminal');

-- ===================== top-up credit linkage =====================
SELECT pg_temp.err('P34 wallet cannot be credited by a pending top-up payment',
  $q$INSERT INTO wallet_transactions(user_id, amount, reason, payment_id)
     VALUES (pg_temp.u(9802), 500, 'topup', pg_temp.u(9851))$q$,
  'does not match a paid wallet top-up payment');
UPDATE payments SET status = 'paid', provider = 'esewa', provider_txn_id = 'ES-TOPUP-1'
 WHERE id = pg_temp.u(9851);
INSERT INTO wallet_transactions(user_id, amount, reason, payment_id)
VALUES (pg_temp.u(9802), 500, 'topup', pg_temp.u(9851));
SELECT pg_temp.chk('P35 paid top-up credits the wallet once, linked',
  (SELECT balance = 1730 FROM wallets WHERE user_id = pg_temp.u(9802))
  AND EXISTS (SELECT 1 FROM wallet_transactions
               WHERE payment_id = pg_temp.u(9851) AND reason = 'topup' AND amount = 500));
SELECT pg_temp.err('P36 the same top-up payment cannot credit twice',
  $q$INSERT INTO wallet_transactions(user_id, amount, reason, payment_id)
     VALUES (pg_temp.u(9802), 500, 'topup', pg_temp.u(9851))$q$,
  'uq_wallet_txn_payment');
INSERT INTO payments(id, user_id, purpose, method, amount, status, provider, provider_txn_id)
VALUES (pg_temp.u(9856), pg_temp.u(9802), 'wallet_topup', 'esewa', 200, 'paid', 'esewa', 'ES-TOPUP-2');
SELECT pg_temp.err('P37 top-up credit amount must equal the payment amount',
  $q$INSERT INTO wallet_transactions(user_id, amount, reason, payment_id)
     VALUES (pg_temp.u(9802), 150, 'topup', pg_temp.u(9856))$q$,
  'does not match payment amount');
SELECT pg_temp.err('P38 top-up credit cannot land in another user''s wallet',
  $q$INSERT INTO wallet_transactions(user_id, amount, reason, payment_id)
     VALUES (pg_temp.u(9803), 200, 'topup', pg_temp.u(9856))$q$,
  'does not match a paid wallet top-up payment');

-- ===================== schema + privileges =====================
SELECT pg_temp.chk('P39 order_id nullable, user_id/purpose not null',
  (SELECT is_nullable = 'YES' FROM information_schema.columns
    WHERE table_name = 'payments' AND column_name = 'order_id')
  AND (SELECT is_nullable = 'NO' FROM information_schema.columns
    WHERE table_name = 'payments' AND column_name = 'user_id')
  AND (SELECT is_nullable = 'NO' FROM information_schema.columns
    WHERE table_name = 'payments' AND column_name = 'purpose'));
SELECT pg_temp.chk('P40 new guard functions are not executable by app_backend or PUBLIC',
  NOT has_function_privilege('app_backend', 'guard_payment_transition()', 'EXECUTE')
  AND NOT has_function_privilege('app_backend', 'guard_wallet_txn_payment()', 'EXECUTE')
  AND NOT has_function_privilege('public', 'guard_payment_transition()', 'EXECUTE')
  AND NOT has_function_privilege('public', 'guard_wallet_txn_payment()', 'EXECUTE'));
SELECT pg_temp.chk('P41 payments_sync_status stays SECURITY DEFINER, pinned search_path',
  (SELECT prosecdef AND proconfig @> ARRAY['search_path=public, pg_temp']
     FROM pg_proc WHERE oid = 'payments_sync_status()'::regprocedure));

-- ===================== report =====================
SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name
       || CASE WHEN ok OR detail = '' THEN '' ELSE '   <-- ' || detail END
  FROM pg_temp.results ORDER BY seq;
SELECT '----';
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed, ' || count(*) || ' total'
  FROM pg_temp.results;

ROLLBACK;
