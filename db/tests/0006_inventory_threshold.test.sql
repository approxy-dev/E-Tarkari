-- =====================================================================
-- E-Tarkari SQL tests for migration 0006 (inventory threshold, T3.08).
--
-- Runs as the migration role against a database that already has
-- 0001-0006 applied. Everything runs inside a transaction that is
-- rolled back, so this file leaves nothing behind.
--
-- The definer function's actor guard is the point: app.user_id must
-- name an active admin, the store's owner, or a manager of the
-- store. Privilege facts are asserted through has_*_privilege();
-- db/tests/hardening_check.sql H27-H31 proves the same refusals live
-- as app_backend.
--
-- Prints "N passed, M failed, T total", the same summary format as
-- sql_tests_v5.sql, so db:test can aggregate both.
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

-- Fixtures: two stores, their owners, a manager, plain staff, a
-- suspended manager, a customer, an admin; one live product per
-- store plus a soft-deleted one in store A.
INSERT INTO users(id, phone, full_name, role, status) VALUES
  (pg_temp.u(9601), '+9779800099601', 'Inv Admin',           'admin',       'active'),
  (pg_temp.u(9602), '+9779800099602', 'Inv Owner A',         'store_owner', 'active'),
  (pg_temp.u(9603), '+9779800099603', 'Inv Owner B',         'store_owner', 'active'),
  (pg_temp.u(9604), '+9779800099604', 'Inv Manager',         'store_staff', 'active'),
  (pg_temp.u(9605), '+9779800099605', 'Inv Staff',           'store_staff', 'active'),
  (pg_temp.u(9606), '+9779800099606', 'Inv Suspended Mgr',   'store_staff', 'suspended'),
  (pg_temp.u(9607), '+9779800099607', 'Inv Customer',        'customer',    'active');

INSERT INTO stores(id, owner_id, name_en, name_ne, slug, phone, address_text, location, status)
VALUES
  (pg_temp.u(9611), pg_temp.u(9602), 'Inv Store A', 'x', 'inv-store-a-9600',
   '+9779800099602', 'x', ST_SetSRID(ST_MakePoint(80.59, 28.69), 4326)::geography, 'approved'),
  (pg_temp.u(9612), pg_temp.u(9603), 'Inv Store B', 'x', 'inv-store-b-9600',
   '+9779800099603', 'x', ST_SetSRID(ST_MakePoint(80.60, 28.70), 4326)::geography, 'approved');

INSERT INTO store_staff(store_id, user_id, role) VALUES
  (pg_temp.u(9611), pg_temp.u(9604), 'manager'),
  (pg_temp.u(9611), pg_temp.u(9605), 'staff'),
  (pg_temp.u(9611), pg_temp.u(9606), 'manager');

INSERT INTO products(id, store_id, name_en, name_ne, base_unit) VALUES
  (pg_temp.u(9621), pg_temp.u(9611), 'Inv Tomato', 'x', 'kg'),
  (pg_temp.u(9622), pg_temp.u(9611), 'Inv Deleted', 'x', 'kg'),
  (pg_temp.u(9623), pg_temp.u(9612), 'Inv Potato', 'x', 'kg');
UPDATE products SET deleted_at = now() WHERE id = pg_temp.u(9622);

-- Stock: 10 on hand, 3 reserved. The threshold function must not
-- touch either quantity.
INSERT INTO inventory_movements(product_id, reason, qty_change) VALUES
  (pg_temp.u(9621), 'restock', 10),
  (pg_temp.u(9621), 'reservation', 3);

-- ===================== I. the threshold setter =====================
SELECT set_config('app.user_id', pg_temp.u(9602)::text, false);
-- Materialize the call first: AND does not guarantee evaluation
-- order, so an inline chk could read inventory before the update.
CREATE TEMP TABLE i1_result AS
  SELECT * FROM set_low_stock_threshold(pg_temp.u(9611), pg_temp.u(9621), 4);
SELECT pg_temp.chk('I1 the owner sets the threshold; previous/new returned, quantities untouched',
  (SELECT previous_threshold = 0 AND low_stock_threshold = 4 FROM i1_result)
  AND (SELECT low_stock_threshold = 4 AND quantity_on_hand = 10 AND reserved_qty = 3
         FROM inventory WHERE product_id = pg_temp.u(9621)));

SELECT set_config('app.user_id', pg_temp.u(9604)::text, false);
SELECT pg_temp.chk('I2 a manager of the store sets the threshold',
  (SELECT previous_threshold = 4 AND low_stock_threshold = 6
     FROM set_low_stock_threshold(pg_temp.u(9611), pg_temp.u(9621), 6)));

SELECT set_config('app.user_id', pg_temp.u(9601)::text, false);
SELECT pg_temp.chk('I3 an admin sets another store''s threshold',
  (SELECT low_stock_threshold = 2
     FROM set_low_stock_threshold(pg_temp.u(9612), pg_temp.u(9623), 2)));

SELECT set_config('app.user_id', pg_temp.u(9605)::text, false);
SELECT pg_temp.err('I4 plain staff may not set the threshold',
  $q$SELECT * FROM set_low_stock_threshold(pg_temp.u(9611), pg_temp.u(9621), 1)$q$,
  'FORBIDDEN');

SELECT set_config('app.user_id', pg_temp.u(9603)::text, false);
SELECT pg_temp.err('I5 another store''s owner may not set the threshold',
  $q$SELECT * FROM set_low_stock_threshold(pg_temp.u(9611), pg_temp.u(9621), 1)$q$,
  'FORBIDDEN');

SELECT set_config('app.user_id', pg_temp.u(9604)::text, false);
SELECT pg_temp.err('I6 a manager of store A may not set store B''s threshold',
  $q$SELECT * FROM set_low_stock_threshold(pg_temp.u(9612), pg_temp.u(9623), 1)$q$,
  'FORBIDDEN');

SELECT set_config('app.user_id', pg_temp.u(9602)::text, false);
SELECT pg_temp.err('I7 a product of another store named under this store is refused',
  $q$SELECT * FROM set_low_stock_threshold(pg_temp.u(9611), pg_temp.u(9623), 1)$q$,
  'FORBIDDEN');
SELECT pg_temp.err('I8 a soft-deleted product is refused',
  $q$SELECT * FROM set_low_stock_threshold(pg_temp.u(9611), pg_temp.u(9622), 1)$q$,
  'FORBIDDEN');

SELECT set_config('app.user_id', '', false);
SELECT pg_temp.err('I9 no acting user is refused (app_backend cannot skip set_config)',
  $q$SELECT * FROM set_low_stock_threshold(pg_temp.u(9611), pg_temp.u(9621), 1)$q$,
  'FORBIDDEN');
SELECT set_config('app.user_id', 'not-a-uuid', false);
SELECT pg_temp.err('I10 a malformed acting user is refused',
  $q$SELECT * FROM set_low_stock_threshold(pg_temp.u(9611), pg_temp.u(9621), 1)$q$,
  'FORBIDDEN');

SELECT set_config('app.user_id', pg_temp.u(9607)::text, false);
SELECT pg_temp.err('I11 a customer actor is refused',
  $q$SELECT * FROM set_low_stock_threshold(pg_temp.u(9611), pg_temp.u(9621), 1)$q$,
  'FORBIDDEN');
SELECT set_config('app.user_id', pg_temp.u(9606)::text, false);
SELECT pg_temp.err('I12 a suspended manager is refused',
  $q$SELECT * FROM set_low_stock_threshold(pg_temp.u(9611), pg_temp.u(9621), 1)$q$,
  'FORBIDDEN');

SELECT set_config('app.user_id', pg_temp.u(9602)::text, false);
SELECT pg_temp.err('I13 a negative threshold is a check violation',
  $q$SELECT * FROM set_low_stock_threshold(pg_temp.u(9611), pg_temp.u(9621), -1)$q$,
  'zero or more');
SELECT pg_temp.err('I14 a null threshold is a check violation',
  $q$SELECT * FROM set_low_stock_threshold(pg_temp.u(9611), pg_temp.u(9621), NULL)$q$,
  'zero or more');

-- ===================== P. privileges and indexes =====================
SELECT pg_temp.chk('P1 threshold function: app_backend executes, PUBLIC does not, definer pinned',
  has_function_privilege('app_backend', 'set_low_stock_threshold(uuid, uuid, numeric)', 'EXECUTE')
  AND NOT has_function_privilege('public', 'set_low_stock_threshold(uuid, uuid, numeric)', 'EXECUTE')
  AND (SELECT prosecdef AND proconfig @> ARRAY['search_path=public, pg_temp']
         FROM pg_proc
        WHERE oid = 'set_low_stock_threshold(uuid, uuid, numeric)'::regprocedure));

SELECT pg_temp.chk('P2 app_backend still cannot write inventory directly, but can read it',
  NOT has_table_privilege('app_backend', 'inventory', 'INSERT')
  AND NOT has_table_privilege('app_backend', 'inventory', 'UPDATE')
  AND NOT has_table_privilege('app_backend', 'inventory', 'DELETE')
  AND has_table_privilege('app_backend', 'inventory', 'SELECT'));

SELECT pg_temp.chk('P3 the T3.08 read indexes exist',
  EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'idx_products_store_shelf')
  AND EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'idx_inv_mov_product_id'));

-- ===================== M. movement sign and balance CHECKs =====================
-- The API validates signs first; chk_movement_sign is the backstop.
SELECT pg_temp.err('M1 a negative restock breaks chk_movement_sign',
  $q$INSERT INTO inventory_movements(product_id, reason, qty_change)
     VALUES (pg_temp.u(9621), 'restock', -1)$q$,
  'chk_movement_sign');
SELECT pg_temp.err('M2 a positive spoilage breaks chk_movement_sign',
  $q$INSERT INTO inventory_movements(product_id, reason, qty_change)
     VALUES (pg_temp.u(9621), 'spoilage', 1)$q$,
  'chk_movement_sign');
SELECT pg_temp.err('M3 a zero movement is refused',
  $q$INSERT INTO inventory_movements(product_id, reason, qty_change)
     VALUES (pg_temp.u(9621), 'adjustment', 0)$q$,
  'check constraint');

INSERT INTO inventory_movements(product_id, reason, qty_change) VALUES
  (pg_temp.u(9621), 'adjustment', 2),
  (pg_temp.u(9621), 'adjustment', -2),
  (pg_temp.u(9621), 'return', 1),
  (pg_temp.u(9621), 'spoilage', -1);
SELECT pg_temp.chk('M4 adjustment either sign, return and spoilage move on-hand only',
  (SELECT quantity_on_hand = 10 AND reserved_qty = 3
     FROM inventory WHERE product_id = pg_temp.u(9621)));

-- Below zero, and below reserved: the two CHECKs the API maps to
-- OUT_OF_STOCK. Reserved is 3, on-hand 10.
SELECT pg_temp.err('M5 spoilage below the reserved quantity breaks chk_reserved_le_onhand',
  $q$INSERT INTO inventory_movements(product_id, reason, qty_change)
     VALUES (pg_temp.u(9621), 'spoilage', -8)$q$,
  'chk_reserved_le_onhand');
-- Release the reservation for the below-zero case. Both balance
-- CHECKs fail there (reserved >= 0 is always above a negative
-- on-hand), so PostgreSQL may report either name; the API mapper
-- sends both to OUT_OF_STOCK, which is the contract that matters.
INSERT INTO inventory_movements(product_id, reason, qty_change)
VALUES (pg_temp.u(9621), 'reservation_release', -3);
SELECT pg_temp.err('M6 spoilage below zero breaks a balance CHECK',
  $q$INSERT INTO inventory_movements(product_id, reason, qty_change)
     VALUES (pg_temp.u(9621), 'spoilage', -11)$q$,
  'inventory_quantity_on_hand_check|chk_reserved_le_onhand');
INSERT INTO inventory_movements(product_id, reason, qty_change)
VALUES (pg_temp.u(9621), 'reservation', 3);
SELECT pg_temp.chk('M7 refused movements left balances and ledger untouched',
  (SELECT quantity_on_hand = 10 AND reserved_qty = 3
     FROM inventory WHERE product_id = pg_temp.u(9621))
  AND NOT EXISTS (SELECT 1 FROM v_inventory_drift
                   WHERE product_id IN (pg_temp.u(9621), pg_temp.u(9622), pg_temp.u(9623))));

-- ===================== report =====================
SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name
       || CASE WHEN ok OR detail = '' THEN '' ELSE '   <-- ' || detail END
  FROM pg_temp.results ORDER BY seq;
SELECT '----';
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed, ' || count(*) || ' total'
  FROM pg_temp.results;

ROLLBACK;
