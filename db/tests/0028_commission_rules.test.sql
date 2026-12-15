-- 0028 commission rules / snapshot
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

SELECT pg_temp.chk('M1 default rule is Boss model 85% + Rs 15',
  (SELECT commission_pct = 85 AND per_delivery_bonus = 15
     FROM commission_rules WHERE is_default));
SELECT pg_temp.chk('M2 onboarding settings seeded 85 / 15',
  setting_num('default_rider_commission_pct', 0) = 85
  AND setting_num('default_rider_per_delivery_bonus', 0) = 15);
SELECT pg_temp.chk('M3 example peak/distance rules seed inactive',
  (SELECT count(*) FROM commission_rules WHERE NOT is_default AND NOT is_active) = 2);
-- Rider 122 is negotiated 80% + 5: no rule matches, rider rate wins.
SELECT pg_temp.chk('M4 rider negotiated rate resolves when no rule matches',
  (SELECT commission_pct = 80 AND per_delivery_bonus = 5 AND rule_id IS NULL
     FROM resolve_rider_commission('00000000-0000-4000-8000-000000000122',
       '00000000-0000-4000-8000-000000001001',
       ST_SetSRID(ST_MakePoint(85.3130, 27.7160), 4326)::geography, 900)));
-- Activate a Thamel zone rule: it must win over the rider rate.
INSERT INTO commission_rules(name_en, name_ne, zone_name, commission_pct,
                             per_delivery_bonus, priority, is_active)
VALUES ('Thamel zone', 'ठमेल क्षेत्र', 'Thamel', 90, 20, 20, true);
SELECT pg_temp.chk('M5 active zone rule wins over rider rate',
  (SELECT commission_pct = 90 AND per_delivery_bonus = 20 AND rule_id IS NOT NULL
     FROM resolve_rider_commission('00000000-0000-4000-8000-000000000122',
       '00000000-0000-4000-8000-000000001001',
       ST_SetSRID(ST_MakePoint(85.3130, 27.7160), 4326)::geography, 900)));
SELECT pg_temp.err('M6 second default rule refused',
  $q$INSERT INTO commission_rules(name_en, name_ne, commission_pct, is_default)
     VALUES ('x', 'x', 50, true)$q$, 'uq_commission_rule_default');
-- Deliver an order for rider 121 (85+15): snapshot freezes on order+earning.
INSERT INTO orders(id, store_id, customer_id, recipient_name, recipient_phone,
                   delivery_address_text, delivery_location)
VALUES ('00000000-0000-4000-8000-000000009801',
        '00000000-0000-4000-8000-000000001001', '00000000-0000-4000-8000-000000000011',
        'R', '+9779810000011', 'Thamel',
        ST_SetSRID(ST_MakePoint(85.3130, 27.7160), 4326)::geography);
INSERT INTO order_items(order_id, variant_id, quantity)
VALUES ('00000000-0000-4000-8000-000000009801', '00000000-0000-4000-8000-000000003001', 1);
UPDATE orders SET status = 'accepted' WHERE id = '00000000-0000-4000-8000-000000009801';
UPDATE orders SET status = 'preparing' WHERE id = '00000000-0000-4000-8000-000000009801';
UPDATE order_items SET quantity_fulfilled = quantity
 WHERE order_id = '00000000-0000-4000-8000-000000009801';
UPDATE orders SET status = 'ready_for_pickup' WHERE id = '00000000-0000-4000-8000-000000009801';
INSERT INTO rider_assignments(order_id, rider_id, status)
VALUES ('00000000-0000-4000-8000-000000009801',
        '00000000-0000-4000-8000-000000000121', 'accepted');
UPDATE orders SET status = 'picked_up' WHERE id = '00000000-0000-4000-8000-000000009801';
UPDATE orders SET status = 'delivered' WHERE id = '00000000-0000-4000-8000-000000009801';
SELECT pg_temp.chk('M7 order snapshot: Thamel rule 90% + 20 on Rs 30 fee = 47',
  (SELECT rider_fee = 47 AND rider_commission_pct_snapshot = 90
          AND rider_bonus_snapshot = 20 AND commission_rule_id IS NOT NULL
     FROM orders WHERE id = '00000000-0000-4000-8000-000000009801'));
SELECT pg_temp.chk('M8 earning breakdown copied + frozen',
  (SELECT base_fee = 47 AND commission_amount = 27 AND bonus_amount = 20
          AND delivery_fee_snapshot = 30 AND breakdown IS NOT NULL
     FROM rider_earnings WHERE order_id = '00000000-0000-4000-8000-000000009801'));
SELECT pg_temp.err('M9 breakdown snapshot is immutable',
  $q$UPDATE rider_earnings SET bonus_amount = 999
      WHERE order_id = '00000000-0000-4000-8000-000000009801'$q$, 'immutable');

SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name
       || CASE WHEN ok OR detail = '' THEN '' ELSE '   <-- ' || detail END
  FROM pg_temp.results ORDER BY seq;
SELECT '----';
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed, ' || count(*) || ' total'
  FROM pg_temp.results;

ROLLBACK;
