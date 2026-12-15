-- =====================================================================
-- E-Tarkari demo seed (pilot data, Kathmandu).  Run AFTER Table_05.sql.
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
   'Fresh Tarkari Thamel', 'फ्रेस तरकारी ठमेल', 'fresh-tarkari-thamel',
   'Farm-fresh vegetables delivered in minutes', 'ताजा तरकारी छिट्टै घरमै',
   '+9779800000002', 'Thamel Marg, Thamel, Kathmandu', 'ठमेल मार्ग, ठमेल, काठमाडौं', 'Kathmandu', 'Kathmandu Metropolitan City', 26,
   ST_SetSRID(ST_MakePoint(85.3123, 27.7154), 4326)::geography, 'approved', true, 10.00, 1000, 5000,
   '/api/v1/default-images/store/store-logo.webp', '/api/v1/default-images/store/store-banner.webp'),
  ('00000000-0000-4000-8000-000000001002', '00000000-0000-4000-8000-000000000003',
   'Green Basket Baneshwor', 'ग्रीन बास्केट बानेश्वर', 'green-basket-baneshwor',
   'Daily vegetables from Kalimati, packed to order', 'कालिमाटीबाट दैनिक तरकारी, अर्डरअनुसार प्याक',
   '+9779800000003', 'New Baneshwor, Kathmandu', 'नयाँ बानेश्वर, काठमाडौं', 'Kathmandu', 'Kathmandu Metropolitan City', 10,
   ST_SetSRID(ST_MakePoint(85.3350, 27.6930), 4326)::geography, 'approved', true, 12.00, 1200, 5000, '/api/v1/default-images/store/store-logo.webp', '/api/v1/default-images/store/store-banner.webp'),
  ('00000000-0000-4000-8000-000000001004', '00000000-0000-4000-8000-000000000002',
   'Fresh Tarkari Balaju', 'फ्रेस तरकारी बालाजु', 'fresh-tarkari-balaju',
   'Morning harvest, same-day delivery in Balaju', 'बिहानको तरकारी, बालाजुमा सोही दिन डेलिभरी',
   '+9779800000002', 'Balaju Chowk, Kathmandu', 'बालाजु चोक, काठमाडौं', 'Kathmandu', 'Kathmandu Metropolitan City', 16,
   ST_SetSRID(ST_MakePoint(85.3000, 27.7350), 4326)::geography, 'approved', true, 10.00, 1000, 5000, '/api/v1/default-images/store/store-logo.webp', '/api/v1/default-images/store/store-banner.webp'),
  ('00000000-0000-4000-8000-000000001005', '00000000-0000-4000-8000-000000000003',
   'Fresh Tarkari Kalanki', 'फ्रेस तरकारी कलंकी', 'fresh-tarkari-kalanki',
   'Fresh vegetables for Kalanki and nearby toles', 'कलंकी र आसपासका टोलका लागि ताजा तरकारी',
   '+9779800000003', 'Kalanki Chowk, Kathmandu', 'कलंकी चोक, काठमाडौं', 'Kathmandu', 'Kathmandu Metropolitan City', 14,
   ST_SetSRID(ST_MakePoint(85.2810, 27.6930), 4326)::geography, 'approved', true, 10.00, 1000, 5000, '/api/v1/default-images/store/store-logo.webp', '/api/v1/default-images/store/store-banner.webp'),
  -- A pending application, so the admin approval queue is never
  -- empty in dev and approve/suspend/close have a fixture to act on.
  -- Pending means closed (chk_store_open_only_when_approved) and no
  -- approved_by/approved_at yet.
  ('00000000-0000-4000-8000-000000001003', '00000000-0000-4000-8000-000000000002',
   'Pending Pasal Koteshwor (awaiting approval)', 'पेन्डिङ पसल कोटेश्वर', 'pending-pasal-koteshwor',
   NULL, NULL, '+9779800000002', 'Koteshwor Chowk, Kathmandu', 'कोटेश्वर चोक, काठमाडौं', 'Kathmandu', 'Kathmandu Metropolitan City', 32,
   ST_SetSRID(ST_MakePoint(85.3490, 27.6780), 4326)::geography, 'pending', false, 10.00, NULL, 5000, NULL, NULL);

-- Kathmandu delivery fees: Rs 30 within 2 km, Rs 60 within 5 km.
INSERT INTO delivery_fee_tiers(store_id, up_to_distance_m, fee) VALUES
  ('00000000-0000-4000-8000-000000001001', 2000, 30), ('00000000-0000-4000-8000-000000001001', 5000, 60),
  ('00000000-0000-4000-8000-000000001002', 2000, 30), ('00000000-0000-4000-8000-000000001002', 5000, 60),
  ('00000000-0000-4000-8000-000000001004', 2000, 30), ('00000000-0000-4000-8000-000000001004', 5000, 60),
  ('00000000-0000-4000-8000-000000001005', 2000, 30), ('00000000-0000-4000-8000-000000001005', 5000, 60);

-- Named Kathmandu delivery zones (core area of each approved store);
-- the zone fee matches the first distance tier so quotes agree.
INSERT INTO delivery_zones(store_id, name, area, fee, min_order_amount) VALUES
  ('00000000-0000-4000-8000-000000001001', 'Thamel',
   ST_SetSRID(ST_MakePolygon(ST_GeomFromText('LINESTRING(85.3023 27.7054, 85.3223 27.7054, 85.3223 27.7254, 85.3023 27.7254, 85.3023 27.7054)')), 4326)::geography, 30, 0),
  ('00000000-0000-4000-8000-000000001002', 'Baneshwor',
   ST_SetSRID(ST_MakePolygon(ST_GeomFromText('LINESTRING(85.3250 27.6830, 85.3450 27.6830, 85.3450 27.7030, 85.3250 27.7030, 85.3250 27.6830)')), 4326)::geography, 30, 0),
  ('00000000-0000-4000-8000-000000001004', 'Balaju',
   ST_SetSRID(ST_MakePolygon(ST_GeomFromText('LINESTRING(85.2900 27.7250, 85.3100 27.7250, 85.3100 27.7450, 85.2900 27.7450, 85.2900 27.7250)')), 4326)::geography, 30, 0),
  ('00000000-0000-4000-8000-000000001005', 'Kalanki',
   ST_SetSRID(ST_MakePolygon(ST_GeomFromText('LINESTRING(85.2710 27.6830, 85.2910 27.6830, 85.2910 27.7030, 85.2710 27.7030, 85.2710 27.6830)')), 4326)::geography, 30, 0);

-- Demo customer addresses across Kathmandu (Thamel / Baneshwor / Koteshwor).
INSERT INTO addresses(id, user_id, label, recipient_name, recipient_phone, address_text, landmark,
                      district, municipality, ward_no, tole, location, is_default) VALUES
  ('00000000-0000-4000-8000-000000000511', '00000000-0000-4000-8000-000000000011', 'Home', 'Customer One', '+9779810000011',
   'Thamel Marg, Thamel', 'Near Thamel Chowk', 'Kathmandu', 'Kathmandu Metropolitan City', 26, 'Thamel',
   ST_SetSRID(ST_MakePoint(85.3130, 27.7160), 4326)::geography, true),
  ('00000000-0000-4000-8000-000000000512', '00000000-0000-4000-8000-000000000012', 'Home', 'Customer Two', '+9779810000012',
   'New Baneshwor', 'Near Baneshwor Chowk', 'Kathmandu', 'Kathmandu Metropolitan City', 10, 'Baneshwor',
   ST_SetSRID(ST_MakePoint(85.3340, 27.6940), 4326)::geography, true),
  ('00000000-0000-4000-8000-000000000513', '00000000-0000-4000-8000-000000000013', 'Home', 'Customer Three', '+9779810000013',
   'Koteshwor Chowk', 'Near Koteshwor Chowk', 'Kathmandu', 'Kathmandu Metropolitan City', 32, 'Koteshwor',
   ST_SetSRID(ST_MakePoint(85.3480, 27.6790), 4326)::geography, true);

-- riders (KYC ciphertext here is a placeholder; db:seed overwrites it with
-- real AES-GCM ciphertext via scripts/seed-rider-kyc.mjs — overnight fix 2)
INSERT INTO riders(id, user_id, address_text, home_location, citizenship_no_enc, citizenship_no_hash, license_no_enc, license_no_hash,
                   license_expiry, vehicle_type, vehicle_number, kyc_status, status, current_location, location_updated_at, rider_commission_rate, per_delivery_bonus) VALUES
  ('00000000-0000-4000-8000-000000000121', '00000000-0000-4000-8000-000000000021', 'Thamel, Kathmandu-26', ST_SetSRID(ST_MakePoint(85.3123, 27.7154), 4326)::geography,
   '\x1101', '\x1101', '\x1201', '\x1201', current_date + 365, 'motorcycle', 'BA 1 PA 1111', 'approved', 'online',
   ST_SetSRID(ST_MakePoint(85.3130, 27.7160), 4326)::geography, now(), 85, 15),
  ('00000000-0000-4000-8000-000000000122', '00000000-0000-4000-8000-000000000022', 'Baneshwor, Kathmandu-10', ST_SetSRID(ST_MakePoint(85.3350, 27.6930), 4326)::geography,
   '\x2101', '\x2101', '\x2201', '\x2201', current_date + 365, 'scooter', 'BA 2 PA 2222', 'approved', 'online',
   ST_SetSRID(ST_MakePoint(85.3340, 27.6940), 4326)::geography, now(), 80, 5),
  ('00000000-0000-4000-8000-000000000123', '00000000-0000-4000-8000-000000000023', 'Koteshwor, Kathmandu-32', ST_SetSRID(ST_MakePoint(85.3490, 27.6780), 4326)::geography,
   '\x3101', '\x3101', '\x3201', '\x3201', current_date + 365, 'bicycle', 'NA', 'pending', 'offline', NULL, NULL, 85, 15);

-- products (bilingual) --------------------------------------------------------------------------
-- Showcase store (Boss, 2026-12-15): every product carries its system
-- default image (docs/default-images.md); owners can replace any of
-- them with their own captured/uploaded photo in the console.
INSERT INTO products(id, store_id, category_id, name_en, name_ne, search_keywords, base_unit, is_organic, origin, shelf_life_days,
                     is_refundable, is_returnable, return_window_hours, image_url) VALUES
 ('00000000-0000-4000-8000-000000002001','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='tomato-chili'),   'Tomato','गोलभेडा','golbheda tamatar tomato','kg',false,'Bhaktapur',5,true,false,24,'/api/v1/default-images/products/tomato.webp'),
 ('00000000-0000-4000-8000-000000002002','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='root-vegetables'),'Potato','आलु','aalu alu potato','kg',false,'Bhaktapur',20,true,false,24,'/api/v1/default-images/products/potato.webp'),
 ('00000000-0000-4000-8000-000000002003','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='leafy-greens'),   'Spinach','पालुङ्गो','palungo spinach saag','bunch',true,'Bhaktapur',2,true,false,12,'/api/v1/default-images/products/spinach.webp'),
 ('00000000-0000-4000-8000-000000002004','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='leafy-greens'),   'Cauliflower','काउली','cauli kauli cauliflower','piece',false,'Bhaktapur',4,true,false,24,'/api/v1/default-images/products/cauliflower.webp'),
 ('00000000-0000-4000-8000-000000002005','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='root-vegetables'),'Onion','प्याज','pyaj pyaz onion','kg',false,'India',30,true,false,24,'/api/v1/default-images/products/onion.webp'),
 ('00000000-0000-4000-8000-000000002006','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='gourds-squash'),  'Cucumber','काँक्रो','kakro cucumber','kg',false,'Bhaktapur',5,true,false,24,'/api/v1/default-images/products/cucumber.webp'),
 ('00000000-0000-4000-8000-000000002007','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='eggs-dairy'),     'Eggs','अण्डा','anda egg eggs','piece',false,'Bhaktapur',14,true,true,24,'/api/v1/default-images/products/eggs.webp'),
 ('00000000-0000-4000-8000-000000002008','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='fruits'),         'Banana','केरा','kera banana','kg',false,'Bhaktapur',4,true,false,12,'/api/v1/default-images/products/banana.webp'),

 ('00000000-0000-4000-8000-000000002009','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='leafy-greens'),   'Cabbage','बन्दाकोपी','bandakopi banda cabbage','piece',false,'Bhaktapur',7,true,false,24,'/api/v1/default-images/products/cabbage.webp'),
 ('00000000-0000-4000-8000-000000002010','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='root-vegetables'),'Carrot','गाजर','gajar carrot','kg',false,'Bhaktapur',10,true,false,24,'/api/v1/default-images/products/carrot.webp'),
 ('00000000-0000-4000-8000-000000002011','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='tomato-chili'),   'Eggplant','भान्टा','bhanta baingan brinjal eggplant','kg',false,'Bhaktapur',5,true,false,24,'/api/v1/default-images/products/eggplant.webp'),
 ('00000000-0000-4000-8000-000000002012','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='beans-peas'),     'Okra','भिन्डी','bhindi ramtoriya okra','kg',false,'Bhaktapur',4,true,false,24,'/api/v1/default-images/products/okra.webp'),
 ('00000000-0000-4000-8000-000000002013','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='beans-peas'),     'Green Beans','सिमी','simi beans','kg',false,'Bhaktapur',5,true,false,24,'/api/v1/default-images/products/green-beans.webp'),
 ('00000000-0000-4000-8000-000000002014','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='beans-peas'),     'Green Peas','केराउ','kerau matar peas','kg',false,'Bhaktapur',5,true,false,24,'/api/v1/default-images/products/green-peas.webp'),
 ('00000000-0000-4000-8000-000000002015','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='tomato-chili'),   'Chili','खुर्सानी','khursani mircha chili','kg',false,'Bhaktapur',7,true,false,24,'/api/v1/default-images/products/chili.webp'),
 ('00000000-0000-4000-8000-000000002016','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='herbs-spices'),   'Garlic','लसुन','lasun garlic','kg',false,'Bhaktapur',60,true,false,24,'/api/v1/default-images/products/garlic.webp'),
 ('00000000-0000-4000-8000-000000002017','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='herbs-spices'),   'Ginger','अदुवा','aduwa ginger','kg',false,'Bhaktapur',30,true,false,24,'/api/v1/default-images/products/ginger.webp'),
 ('00000000-0000-4000-8000-000000002018','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='gourds-squash'),  'Pumpkin','फर्सी','pharsi farsi pumpkin','kg',false,'Bhaktapur',30,true,false,24,'/api/v1/default-images/products/pumpkin.webp'),
 ('00000000-0000-4000-8000-000000002019','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='gourds-squash'),  'Bottle Gourd','लौका','lauka lauki bottle gourd','piece',false,'Bhaktapur',7,true,false,24,'/api/v1/default-images/products/bottle-gourd.webp'),
 ('00000000-0000-4000-8000-000000002020','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='gourds-squash'),  'Bitter Gourd','तिते करेला','tite karela bitter gourd','kg',false,'Bhaktapur',5,true,false,24,'/api/v1/default-images/products/bitter-gourd.webp'),
 ('00000000-0000-4000-8000-000000002021','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='root-vegetables'),'Radish','मुला','mula radish','kg',false,'Bhaktapur',7,true,false,24,'/api/v1/default-images/products/radish.webp'),
 ('00000000-0000-4000-8000-000000002022','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='herbs-spices'),   'Coriander','धनियाँ','dhaniya coriander','bunch',true,'Bhaktapur',2,true,false,12,'/api/v1/default-images/products/coriander.webp'),
 ('00000000-0000-4000-8000-000000002023','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='fruits'),         'Lemon','कागती','kagati nimbu lemon','piece',false,'Bhaktapur',14,true,false,24,'/api/v1/default-images/products/lemon.webp'),
 ('00000000-0000-4000-8000-000000002024','00000000-0000-4000-8000-000000001001',(SELECT id FROM categories WHERE slug='fruits'),         'Apple','स्याउ','syau seb apple','kg',false,'Mustang',21,true,false,24,'/api/v1/default-images/products/apple.webp');

-- Bilingual descriptions for the showcase catalogue (overnight fix 20):
-- honest, origin-aware copy instead of the empty-description state.
UPDATE products SET
  description_en = 'Fresh ' || lower(name_en) || ' from ' || coalesce(origin, 'local farms') ||
    ', hand-checked and packed to order. Store in a cool, dry place and wash before use.',
  description_ne = coalesce(origin, 'स्थानीय') || 'बाट आएको ताजा ' || name_ne ||
    ', छानेर अर्डरअनुसार प्याक गरिन्छ। चिसो, सुख्खा ठाउँमा राख्नुहोस् र प्रयोगअघि धुनुहोस्।'
 WHERE store_id = '00000000-0000-4000-8000-000000001001';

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

-- The other approved Kathmandu stores carry a starter catalogue too.
INSERT INTO products(id, store_id, category_id, name_en, name_ne, description_en, description_ne, search_keywords, base_unit, is_organic, origin, shelf_life_days,
                     is_refundable, is_returnable, return_window_hours, image_url)
SELECT ('00000000-0000-4000-8000-0000000021' || lpad((row_number() OVER ())::text, 2, '0'))::uuid,
       store.id, p.category_id, p.name_en, p.name_ne, p.description_en, p.description_ne, p.search_keywords, p.base_unit, p.is_organic,
       p.origin, p.shelf_life_days, p.is_refundable, p.is_returnable, p.return_window_hours, p.image_url
  FROM (VALUES ('00000000-0000-4000-8000-000000001002'::uuid),
               ('00000000-0000-4000-8000-000000001004'::uuid),
               ('00000000-0000-4000-8000-000000001005'::uuid)) AS store(id)
  CROSS JOIN products p
 WHERE p.store_id = '00000000-0000-4000-8000-000000001001'
   AND p.name_en IN ('Tomato', 'Potato', 'Spinach', 'Onion', 'Eggs', 'Banana');
INSERT INTO product_variants(id, product_id, name_en, name_ne, unit, base_qty, price, allow_fractional, qty_step, min_order_qty, max_order_qty)
SELECT ('00000000-0000-4000-8000-0000000031' || lpad((row_number() OVER ())::text, 2, '0'))::uuid,
       np.id, v.name_en, v.name_ne, v.unit, v.base_qty, v.price, v.allow_fractional, v.qty_step, v.min_order_qty, v.max_order_qty
  FROM products np
  JOIN products op ON op.store_id = '00000000-0000-4000-8000-000000001001' AND op.name_en = np.name_en
  JOIN product_variants v ON v.product_id = op.id
 WHERE np.store_id <> '00000000-0000-4000-8000-000000001001';

-- opening stock through the ledger (quantities in each product's base_unit)
INSERT INTO inventory_movements(product_id, reason, qty_change, note)
SELECT id, 'restock', CASE base_unit WHEN 'piece' THEN 300 WHEN 'bunch' THEN 60 ELSE 100 END, 'demo opening stock' FROM products;
UPDATE inventory SET low_stock_threshold = 10;

-- Home feed demo content (0029): a Kathmandu-targeted banner and a
-- live flash deal on the showcase store's tomato.
INSERT INTO banners(id, title_en, title_ne, image_url, link_type, link_target, sort_order,
                    starts_at, ends_at, is_active, placement, target_audience, target_district) VALUES
  ('00000000-0000-4000-8000-000000000601', 'Fresh from Kalimati, delivered in Thamel',
   'कालिमाटीबाट ताजा, ठमेलमा डेलिभरी', '/api/v1/default-images/store/store-banner.webp',
   'store', 'fresh-tarkari-thamel', 1, now() - interval '1 day', now() + interval '30 days',
   true, 'home_top', 'all', 'Kathmandu');
INSERT INTO flash_deals(id, store_id, product_id, variant_id, title_en, title_ne,
                        original_price, deal_price, stock_limit, starts_at, ends_at, sort_order) VALUES
  ('00000000-0000-4000-8000-000000000701',
   '00000000-0000-4000-8000-000000001001', '00000000-0000-4000-8000-000000002001',
   '00000000-0000-4000-8000-000000003001', 'Tomato flash deal', 'गोलभेडा फ्ल्यास डिल',
   100, 79, 50, now() - interval '1 hour', now() + interval '2 days', 1);
COMMIT;
