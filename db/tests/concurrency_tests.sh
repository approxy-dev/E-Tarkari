#!/usr/bin/env bash
# =====================================================================
# E-Tarkari concurrency tests (parallel sessions) for Table_05.sql + seed_demo.sql
#   PSQL="psql -d etarkari_scratch -q -tA" ./concurrency_tests.sh
# Run on a scratch DB that has ONLY Table_05.sql + seed_demo.sql loaded.
# Each case holds a transaction open for 2 s so the two sessions truly overlap.
# =====================================================================
set -u
PSQL=${PSQL:-"psql -d etarkari_scratch -q -tA"}
D=$(mktemp -d); chmod a+rx "$D"
STORE=00000000-0000-0000-0000-000000001001; C1=00000000-0000-0000-0000-000000000011; C2=00000000-0000-0000-0000-000000000012
PT="ST_SetSRID(ST_MakePoint(80.5990,28.6870),4326)::geography"
pass=0; fail=0
say() { if [ "$1" = "$2" ]; then echo "PASS $3"; pass=$((pass+1)); else echo "FAIL $3 (got '$1', expected '$2')"; fail=$((fail+1)); fi; }
q() { $PSQL -c "$1"; }

# ---- C1: oversell race ------------------------------------------------------------------
q "INSERT INTO inventory_movements(product_id,reason,qty_change) VALUES ('00000000-0000-0000-0000-000000002006','spoilage',-95)" >/dev/null   # 5 kg cucumber left
cat > "$D/order.sql" <<SQL
BEGIN;
INSERT INTO orders(id,store_id,customer_id,recipient_name,recipient_phone,delivery_address_text,delivery_location)
 VALUES (:'oid','$STORE',:'cust','R','+9779810000011','x',$PT);
INSERT INTO order_items(order_id,variant_id,quantity) VALUES (:'oid','00000000-0000-0000-0000-000000003007',3);
SELECT pg_sleep(2);
COMMIT;
SQL
chmod a+r "$D/order.sql"
$PSQL -v oid=00000000-0000-0000-0000-00000000a001 -v cust=$C1 -f "$D/order.sql" >/dev/null 2>&1 &
sleep 0.7
$PSQL -v oid=00000000-0000-0000-0000-00000000a002 -v cust=$C2 -f "$D/order.sql" >/dev/null 2>&1 &
wait
n=$(q "SELECT count(*) FROM orders WHERE id IN ('00000000-0000-0000-0000-00000000a001','00000000-0000-0000-0000-00000000a002')")
r=$(q "SELECT reserved_qty FROM inventory WHERE product_id='00000000-0000-0000-0000-000000002006'")
say "$n" "1" "C1 oversell race: 2 buyers x 3 kg, 5 kg in stock -> exactly one order"
say "$r" "3.000" "C1 reserved stock = 3 kg (never above on-hand)"

# ---- C2: two riders accept the same order ----------------------------------------------
q "BEGIN;
INSERT INTO orders(id,store_id,customer_id,recipient_name,recipient_phone,delivery_address_text,delivery_location)
 VALUES ('00000000-0000-0000-0000-00000000b001','$STORE','$C1','R','+9779810000011','x',$PT);
INSERT INTO order_items(order_id,variant_id,quantity) VALUES ('00000000-0000-0000-0000-00000000b001','00000000-0000-0000-0000-000000003003',1);
COMMIT;
UPDATE orders SET status='accepted' WHERE id='00000000-0000-0000-0000-00000000b001';
UPDATE orders SET status='preparing' WHERE id='00000000-0000-0000-0000-00000000b001';
UPDATE order_items SET quantity_fulfilled=quantity WHERE order_id='00000000-0000-0000-0000-00000000b001';
UPDATE orders SET status='ready_for_pickup' WHERE id='00000000-0000-0000-0000-00000000b001';" >/dev/null
cat > "$D/accept.sql" <<SQL
BEGIN;
INSERT INTO rider_assignments(order_id,rider_id,status) VALUES ('00000000-0000-0000-0000-00000000b001',:'rid','accepted');
SELECT pg_sleep(2);
COMMIT;
SQL
chmod a+r "$D/accept.sql"
$PSQL -v rid=00000000-0000-0000-0000-000000000121 -f "$D/accept.sql" >/dev/null 2>&1 &
sleep 0.7
$PSQL -v rid=00000000-0000-0000-0000-000000000122 -f "$D/accept.sql" >/dev/null 2>&1 &
wait
a=$(q "SELECT count(*) FROM rider_assignments WHERE order_id='00000000-0000-0000-0000-00000000b001' AND status='accepted'")
s=$(q "SELECT status FROM orders WHERE id='00000000-0000-0000-0000-00000000b001'")
say "$a" "1" "C2 two riders accept at once -> exactly one accepted assignment"
say "$s" "rider_assigned" "C2 order is assigned to the winner"

# ---- C3: coupon usage_limit_total = 1 --------------------------------------------------
q "INSERT INTO offers(id,scope,created_by,code,title_en,title_ne,discount_type,discount_value,starts_at,ends_at,usage_limit_total)
   VALUES ('00000000-0000-0000-0000-00000000c001','platform','00000000-0000-0000-0000-000000000001','ONLY1','x','x','fixed_amount',10,now()-interval '1 h',now()+interval '1 d',1)" >/dev/null
cat > "$D/coupon.sql" <<SQL
BEGIN;
INSERT INTO orders(id,store_id,customer_id,recipient_name,recipient_phone,delivery_address_text,delivery_location,offer_id,discount_total)
 VALUES (:'oid','$STORE',:'cust','R','+9779810000011','x',$PT,'00000000-0000-0000-0000-00000000c001',10);
INSERT INTO order_items(order_id,variant_id,quantity) VALUES (:'oid','00000000-0000-0000-0000-000000003003',1);
INSERT INTO offer_redemptions(offer_id,customer_id,order_id,discount_amount) VALUES ('00000000-0000-0000-0000-00000000c001',:'cust',:'oid',10);
SELECT pg_sleep(2);
COMMIT;
SQL
chmod a+r "$D/coupon.sql"
$PSQL -v oid=00000000-0000-0000-0000-00000000c101 -v cust=$C1 -f "$D/coupon.sql" >/dev/null 2>&1 &
sleep 0.7
$PSQL -v oid=00000000-0000-0000-0000-00000000c102 -v cust=$C2 -f "$D/coupon.sql" >/dev/null 2>&1 &
wait
say "$(q "SELECT count(*) FROM offer_redemptions WHERE offer_id='00000000-0000-0000-0000-00000000c001'")" "1" "C3 coupon with total limit 1 redeemed by two customers at once -> one redemption"
say "$(q "SELECT used_count FROM offers WHERE id='00000000-0000-0000-0000-00000000c001'")" "1" "C3 used_count = 1"

# ---- C4/C5: checks that only fire at COMMIT (no SET CONSTRAINTS trick) -------------------
$PSQL >/dev/null 2>&1 <<SQL
BEGIN;
INSERT INTO orders(id,store_id,customer_id,recipient_name,recipient_phone,delivery_address_text,delivery_location,discount_total)
 VALUES ('00000000-0000-0000-0000-00000000d001','$STORE','$C1','R','+9779810000011','x',$PT,10);
INSERT INTO order_items(order_id,variant_id,quantity) VALUES ('00000000-0000-0000-0000-00000000d001','00000000-0000-0000-0000-000000003003',1);
COMMIT;
SQL
say "$(q "SELECT count(*) FROM orders WHERE id='00000000-0000-0000-0000-00000000d001'")" "0" "C4 discount without an offer is rejected at COMMIT"
$PSQL >/dev/null 2>&1 <<SQL
BEGIN;
INSERT INTO orders(id,store_id,customer_id,recipient_name,recipient_phone,delivery_address_text,delivery_location)
 VALUES ('00000000-0000-0000-0000-00000000d002','$STORE','$C1','R','+9779810000011','x',$PT);
COMMIT;
SQL
say "$(q "SELECT count(*) FROM orders WHERE id='00000000-0000-0000-0000-00000000d002'")" "0" "C5 an order without items cannot be committed"
# ---- C6: parallel spoilage against one product (T3.08) ----------------------------------
q "INSERT INTO products(id,store_id,name_en,name_ne,base_unit) VALUES ('00000000-0000-0000-0000-00000000f001','$STORE','Spoilage Race','x','kg')" >/dev/null
q "INSERT INTO inventory_movements(product_id,reason,qty_change) VALUES ('00000000-0000-0000-0000-00000000f001','restock',10)" >/dev/null
cat > "$D/spoilage.sql" <<SQL
BEGIN;
INSERT INTO inventory_movements(product_id,reason,qty_change)
 VALUES ('00000000-0000-0000-0000-00000000f001','spoilage',-6);
SELECT pg_sleep(2);
COMMIT;
SQL
chmod a+r "$D/spoilage.sql"
$PSQL -f "$D/spoilage.sql" >/dev/null 2>&1 &
sleep 0.7
$PSQL -f "$D/spoilage.sql" >/dev/null 2>&1 &
wait
say "$(q "SELECT count(*) FROM inventory_movements WHERE product_id='00000000-0000-0000-0000-00000000f001' AND reason='spoilage'")" "1" "C6 parallel spoilage 2 x 6 kg, 10 kg in stock -> exactly one movement"
say "$(q "SELECT quantity_on_hand FROM inventory WHERE product_id='00000000-0000-0000-0000-00000000f001'")" "4.000" "C6 on-hand = 4 kg after the race (never negative)"
say "$(q "SELECT count(*) FROM v_inventory_drift")" "0" "C7 stock still matches the ledger after the races"

rm -rf "$D"; echo "-- $pass passed, $fail failed"; [ "$fail" -eq 0 ]
