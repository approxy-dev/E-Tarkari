-- =====================================================================
-- E-Tarkari demo seed (pilot data, Dhangadhi).  Run AFTER Table_05.sql.
-- Fixed UUIDs so tests / docs can refer to them.  NOT for production.
-- T11.10: the fixed ids are RFC 4122 version-4-shaped
-- (00000000-0000-4000-8000-…); the old unversioned ids failed the
-- API's format_uuid validation, so the seeded store was browsable
-- but not orderable (phase8-notes §5.4).
-- =====================================================================
BEGIN;
INSERT INTO users(id, phone, full_name, role, status, preferred_language) VALUES
  ('00000000-0000-4000-8000-000000000001', '+9779800000001', 'Platform Admin',   'admin',       'active', 'en'),
  ('00000000-0000-4000-8000-000000000002', '+9779800000002', 'Ram Bahadur (store owner)', 'store_owner', 'active', 'ne'),
  ('00000000-0000-4000-8000-000000000003', '+9779800000003', 'Sita (second store owner)', 'store_owner', 'active', 'ne'),
  ('00000000-0000-4000-8000-000000000011', '+9779810000011', 'Customer One',     'customer',    'active', 'ne'),
  ('00000000-0000-4000-8000-000000000012', '+9779810000012', 'Customer Two',     'customer',    'active', 'en'),
  ('00000000-0000-4000-8000-000000000013', '+9779810000013', 'Customer Three',   'customer',    'active', 'ne'),
  ('00000000-0000-4000-8000-000000000014', '+9779810000014', 'Suspended Customer','customer',   'suspended', 'ne'),
  ('00000000-0000-4000-8000-000000000021', '+9779820000021', 'Rider One',        'rider',       'active', 'ne'),
  ('00000000-0000-4000-8000-000000000022', '+9779820000022', 'Rider Two',        'rider',       'active', 'ne'),
  ('00000000-0000-4000-8000-000000000023', '+9779820000023', 'Rider Three (KYC pending)', 'rider', 'active', 'ne');

INSERT INTO stores(id, owner_id, name_en, name_ne, slug, description_en, description_ne, phone, address_text, address_text_ne,
                   district, municipality, ward_no, location, status, is_open, commission_rate, free_delivery_above, max_delivery_distance_m,
                   logo_url, banner_url) VALUES
  ('00000000-0000-4000-8000-000000001001', '00000000-0000-4000-8000-000000000002',
   'Fresh Tarkari Dhangadhi', 'फ्रेस तरकारी धनगढी', 'fresh-tarkari-dhangadhi',
   'Farm-fresh vegetables delivered in minutes', 'ताजा तरकारी छिट्टै घरमै',
   '+9779800000002', 'Main Road, Dhangadhi', 'मुख्य सडक, धनगढी', 'Kailali', 'Dhangadhi Sub-Metropolitan City', 1,
   ST_SetSRID(ST_MakePoint(80.5890, 28.6870), 4326)::geography, 'approved', true, 10.00, 1000, 5000,
   '/api/v1/default-images/store/store-logo.webp', '/api/v1/default-images/store/store-banner.webp'),
  ('00000000-0000-4000-8000-000000001002', '00000000-0000-4000-8000-000000000003',
   'Green Basket (no delivery tiers yet)', 'ग्रीन बास्केट', 'green-basket',
   NULL, NULL, '+9779800000003', 'Attariya Road', 'अत्तरिया सडक', 'Kailali', 'Dhangadhi Sub-Metropolitan City', 3,
   ST_SetSRID(ST_MakePoint(80.6000, 28.7000), 4326)::geography, 'approved', true, 12.00, NULL, 5000, NULL, NULL),
  -- T3.10: a pending application, so the admin approval queue is never
  -- empty in dev and approve/suspend/close have a fixture to act on.
  -- Pending means closed (chk_store_open_only_when_approved) and no
  -- approved_by/approved_at yet.
  ('00000000-0000-4000-8000-000000001003', '00000000-0000-4000-8000-000000000002',
   'Pending Pasal (awaiting approval)', 'पेन्डिङ पसल', 'pending-pasal-dhangadhi',
   NULL, NULL, '+9779800000002', 'Campus Road, Dhangadhi', 'क्याम्पस सडक, धनगढी', 'Kailali', 'Dhangadhi Sub-Metropolitan City', 8,
   ST_SetSRID(ST_MakePoint(80.5750, 28.6800), 4326)::geography, 'pending', false, 10.00, NULL, 5000, NULL, NULL);

INSERT INTO delivery_fee_tiers(store_id, up_to_distance_m, fee) VALUES
  ('00000000-0000-4000-8000-000000001001', 2000, 30), ('00000000-0000-4000-8000-000000001001', 5000, 60);

-- riders (KYC numbers are dummy bytes here; real values are AES-GCM encrypted by the API)
INSERT INTO riders(id, user_id, address_text, home_location, citizenship_no_enc, citizenship_no_hash, license_no_enc, license_no_hash,
                   license_expiry, vehicle_type, vehicle_number, kyc_status, status, current_location, rider_commission_rate, per_delivery_bonus) VALUES
  ('00000000-0000-4000-8000-000000000121', '00000000-0000-4000-8000-000000000021', 'Dhangadhi-2', ST_SetSRID(ST_MakePoint(80.59, 28.69), 4326)::geography,
   '\x1101', '\x1101', '\x1201', '\x1201', current_date + 365, 'motorcycle', 'SU 1 PA 1111', 'approved', 'online',
   ST_SetSRID(ST_MakePoint(80.5900, 28.6880), 4326)::geography, 100, 0),
  ('00000000-0000-4000-8000-000000000122', '00000000-0000-4000-8000-000000000022', 'Dhangadhi-4', ST_SetSRID(ST_MakePoint(80.60, 28.68), 4326)::geography,
   '\x2101', '\x2101', '\x2201', '\x2201', current_date + 365, 'scooter', 'SU 1 PA 2222', 'approved', 'online',
   ST_SetSRID(ST_MakePoint(80.5950, 28.6850), 4326)::geography, 80, 5),
  ('00000000-0000-4000-8000-000000000123', '00000000-0000-4000-8000-000000000023', 'Dhangadhi-5', ST_SetSRID(ST_MakePoint(80.61, 28.69), 4326)::geography,
   '\x3101', '\x3101', '\x3201', '\x3201', current_date + 365, 'bicycle', 'NA', 'pending', 'offline', NULL, 100, 0);

-- products (bilingual) --------------------------------------------------------------------------
-- Showcase store (Boss, 2026-12-15): every product carries its system
-- default image (docs/default-images.md); owners can replace any of
-- them with their own captured/uploaded photo in the console.
INSERT INTO products(id, store_id, category_id, name_en, name_ne, search_keywords, base_unit, is_organic, origin, shelf_life_days,
                     is_refundable, is_returnable, return_window_hours, image_url) VALUES
 ('00000000-0000-4000-8000-000000002001','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='tomato-chili'),   'Tomato','गोलभेडा','golbheda tamatar tomato','kg',false,'Kailali',5,true,false,24,'/api/v1/default-images/products/tomato.webp'),
 ('00000000-0000-4000-8000-000000002002','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='root-vegetables'),'Potato','आलु','aalu alu potato','kg',false,'Kailali',20,true,false,24,'/api/v1/default-images/products/potato.webp'),
 ('00000000-0000-4000-8000-000000002003','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='leafy-greens'),   'Spinach','पालुङ्गो','palungo spinach saag','bunch',true,'Kailali',2,true,false,12,'/api/v1/default-images/products/spinach.webp'),
 ('00000000-0000-4000-8000-000000002004','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='leafy-greens'),   'Cauliflower','काउली','cauli kauli cauliflower','piece',false,'Kailali',4,true,false,24,'/api/v1/default-images/products/cauliflower.webp'),
 ('00000000-0000-4000-8000-000000002005','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='root-vegetables'),'Onion','प्याज','pyaj pyaz onion','kg',false,'India',30,true,false,24,'/api/v1/default-images/products/onion.webp'),
 ('00000000-0000-4000-8000-000000002006','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='gourds-squash'),  'Cucumber','काँक्रो','kakro cucumber','kg',false,'Kailali',5,true,false,24,'/api/v1/default-images/products/cucumber.webp'),
 ('00000000-0000-4000-8000-000000002007','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='eggs-dairy'),     'Eggs','अण्डा','anda egg eggs','piece',false,'Kailali',14,true,true,24,'/api/v1/default-images/products/eggs.webp'),
 ('00000000-0000-4000-8000-000000002008','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='fruits'),         'Banana','केरा','kera banana','kg',false,'Kailali',4,true,false,12,'/api/v1/default-images/products/banana.webp'),

 ('00000000-0000-4000-8000-000000002009','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='leafy-greens'),   'Cabbage','बन्दाकोपी','bandakopi banda cabbage','piece',false,'Kailali',7,true,false,24,'/api/v1/default-images/products/cabbage.webp'),
 ('00000000-0000-4000-8000-000000002010','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='root-vegetables'),'Carrot','गाजर','gajar carrot','kg',false,'Kailali',10,true,false,24,'/api/v1/default-images/products/carrot.webp'),
 ('00000000-0000-4000-8000-000000002011','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='tomato-chili'),   'Eggplant','भान्टा','bhanta baingan brinjal eggplant','kg',false,'Kailali',5,true,false,24,'/api/v1/default-images/products/eggplant.webp'),
 ('00000000-0000-4000-8000-000000002012','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='beans-peas'),     'Okra','भिन्डी','bhindi ramtoriya okra','kg',false,'Kailali',4,true,false,24,'/api/v1/default-images/products/okra.webp'),
 ('00000000-0000-4000-8000-000000002013','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='beans-peas'),     'Green Beans','सिमी','simi beans','kg',false,'Kailali',5,true,false,24,'/api/v1/default-images/products/green-beans.webp'),
 ('00000000-0000-4000-8000-000000002014','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='beans-peas'),     'Green Peas','केराउ','kerau matar peas','kg',false,'Kailali',5,true,false,24,'/api/v1/default-images/products/green-peas.webp'),
 ('00000000-0000-4000-8000-000000002015','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='tomato-chili'),   'Chili','खुर्सानी','khursani mircha chili','kg',false,'Kailali',7,true,false,24,'/api/v1/default-images/products/chili.webp'),
 ('00000000-0000-4000-8000-000000002016','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='herbs-spices'),   'Garlic','लसुन','lasun garlic','kg',false,'Kailali',60,true,false,24,'/api/v1/default-images/products/garlic.webp'),
 ('00000000-0000-4000-8000-000000002017','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='herbs-spices'),   'Ginger','अदुवा','aduwa ginger','kg',false,'Kailali',30,true,false,24,'/api/v1/default-images/products/ginger.webp'),
 ('00000000-0000-4000-8000-000000002018','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='gourds-squash'),  'Pumpkin','फर्सी','pharsi farsi pumpkin','kg',false,'Kailali',30,true,false,24,'/api/v1/default-images/products/pumpkin.webp'),
 ('00000000-0000-4000-8000-000000002019','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='gourds-squash'),  'Bottle Gourd','लौका','lauka lauki bottle gourd','piece',false,'Kailali',7,true,false,24,'/api/v1/default-images/products/bottle-gourd.webp'),
 ('00000000-0000-4000-8000-000000002020','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='gourds-squash'),  'Bitter Gourd','तिते करेला','tite karela bitter gourd','kg',false,'Kailali',5,true,false,24,'/api/v1/default-images/products/bitter-gourd.webp'),
 ('00000000-0000-4000-8000-000000002021','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='root-vegetables'),'Radish','मुला','mula radish','kg',false,'Kailali',7,true,false,24,'/api/v1/default-images/products/radish.webp'),
 ('00000000-0000-4000-8000-000000002022','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='herbs-spices'),   'Coriander','धनियाँ','dhaniya coriander','bunch',true,'Kailali',2,true,false,12,'/api/v1/default-images/products/coriander.webp'),
 ('00000000-0000-4000-8000-000000002023','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='fruits'),         'Lemon','कागती','kagati nimbu lemon','piece',false,'Kailali',14,true,false,24,'/api/v1/default-images/products/lemon.webp'),
 ('00000000-0000-4000-8000-000000002024','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='fruits'),         'Apple','स्याउ','syau seb apple','kg',false,'Mustang',21,true,false,24,'/api/v1/default-images/products/apple.webp');

INSERT INTO product_variants(id, product_id, name_en, name_ne, unit, base_qty, price, allow_fractional, qty_step, min_order_qty, max_order_qty) VALUES
 ('00000000-0000-4000-8000-000000003001','00000000-0000-4000-8000-000000002001','Per kg',    'प्रति केजी',   'kg',    1,    100, true, 0.25, 0.25, 10),
 ('00000000-0000-4000-8000-000000003002','00000000-0000-4000-8000-000000002001','500 g pack','५०० ग्राम प्याक','pack', 0.5,   55, false, 1,   1,    10),
 ('00000000-0000-4000-8000-000000003003','00000000-0000-4000-8000-000000002002','Per kg',    'प्रति केजी',   'kg',    1,     60, true, 0.5,  0.5,  20),
 ('00000000-0000-4000-8000-000000003004','00000000-0000-4000-8000-000000002003','1 bunch',   '१ मुठा',       'bunch', 1,     25, false, 1,   1,    10),
 ('00000000-0000-4000-8000-000000003005','00000000-0000-4000-8000-000000002004','1 piece',   '१ गोटा',       'piece', 1,     70, false, 1,   1,    5),
 ('00000000-0000-4000-8000-000000003006','00000000-0000-4000-8000-000000002005','Per kg',    'प्रति केजी',   'kg',    1,     80, true, 0.5,  0.5,  20),
 ('00000000-0000-4000-8000-000000003007','00000000-0000-4000-8000-000000002006','Per kg',    'प्रति केजी',   'kg',    1,     90, true, 0.25, 0.25, 10),
 ('00000000-0000-4000-8000-000000003008','00000000-0000-4000-8000-000000002007','Dozen',     'दर्जन',        'dozen', 12,   240, false, 1,   1,    10),
 ('00000000-0000-4000-8000-000000003009','00000000-0000-4000-8000-000000002007','Tray of 30','३० वटाको ट्रे','pack',  30,   580, false, 1,   1,    3),
 ('00000000-0000-4000-8000-000000003010','00000000-0000-4000-8000-000000002008','Per kg',    'प्रति केजी',   'kg',    1,    120, true, 0.5,  0.5,  10);


INSERT INTO product_variants(id, product_id, name_en, name_ne, unit, base_qty, price, allow_fractional, qty_step, min_order_qty, max_order_qty) VALUES
 ('00000000-0000-4000-8000-000000003011','00000000-0000-4000-8000-000000002009','1 piece',   '१ गोटा',       'piece', 1,     60, false, 1,   1,    5),
 ('00000000-0000-4000-8000-000000003012','00000000-0000-4000-8000-000000002010','Per kg',    'प्रति केजी',   'kg',    1,     90, true, 0.25, 0.25, 10),
 ('00000000-0000-4000-8000-000000003013','00000000-0000-4000-8000-000000002011','Per kg',    'प्रति केजी',   'kg',    1,     80, true, 0.25, 0.25, 10),
 ('00000000-0000-4000-8000-000000003014','00000000-0000-4000-8000-000000002012','Per kg',    'प्रति केजी',   'kg',    1,    110, true, 0.25, 0.25, 10),
 ('00000000-0000-4000-8000-000000003015','00000000-0000-4000-8000-000000002013','Per kg',    'प्रति केजी',   'kg',    1,    120, true, 0.25, 0.25, 10),
 ('00000000-0000-4000-8000-000000003016','00000000-0000-4000-8000-000000002014','Per kg',    'प्रति केजी',   'kg',    1,    180, true, 0.25, 0.25, 10),
 ('00000000-0000-4000-8000-000000003017','00000000-0000-4000-8000-000000002015','250 g pack','२५० ग्राम प्याक','pack', 0.25,  60, false, 1,   1,    10),
 ('00000000-0000-4000-8000-000000003018','00000000-0000-4000-8000-000000002016','Per kg',    'प्रति केजी',   'kg',    1,    350, true, 0.1,  0.1,  5),
 ('00000000-0000-4000-8000-000000003019','00000000-0000-4000-8000-000000002017','Per kg',    'प्रति केजी',   'kg',    1,    200, true, 0.1,  0.1,  5),
 ('00000000-0000-4000-8000-000000003020','00000000-0000-4000-8000-000000002018','Per kg',    'प्रति केजी',   'kg',    1,     70, true, 0.5,  0.5,  20),
 ('00000000-0000-4000-8000-000000003021','00000000-0000-4000-8000-000000002019','1 piece',   '१ गोटा',       'piece', 1,     80, false, 1,   1,    5),
 ('00000000-0000-4000-8000-000000003022','00000000-0000-4000-8000-000000002020','Per kg',    'प्रति केजी',   'kg',    1,    130, true, 0.25, 0.25, 10),
 ('00000000-0000-4000-8000-000000003023','00000000-0000-4000-8000-000000002021','Per kg',    'प्रति केजी',   'kg',    1,     60, true, 0.5,  0.5,  20),
 ('00000000-0000-4000-8000-000000003024','00000000-0000-4000-8000-000000002022','1 bunch',   '१ मुठा',       'bunch', 1,     20, false, 1,   1,    10),
 ('00000000-0000-4000-8000-000000003025','00000000-0000-4000-8000-000000002023','10 pieces', '१० गोटा',      'pack',  10,   100, false, 1,   1,    10),
 ('00000000-0000-4000-8000-000000003026','00000000-0000-4000-8000-000000002024','Per kg',    'प्रति केजी',   'kg',    1,    280, true, 0.5,  0.5,  10);

-- opening stock through the ledger (quantities in each product's base_unit)
INSERT INTO inventory_movements(product_id, reason, qty_change, note)
SELECT id, 'restock', CASE base_unit WHEN 'piece' THEN 300 WHEN 'bunch' THEN 60 ELSE 100 END, 'demo opening stock' FROM products;
UPDATE inventory SET low_stock_threshold = 10;
COMMIT;
