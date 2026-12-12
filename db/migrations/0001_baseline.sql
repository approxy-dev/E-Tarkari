-- =====================================================================
-- E-Tarkari — Vegetable Marketplace + Instant Delivery
-- FINAL SCHEMA v5  (PostgreSQL 15+ / PostGIS 3)      reviewed + tested
--
-- What changed from v4 (Table_04.txt) — every item below was reproduced
-- as a bug on a real PostgreSQL 16 + PostGIS 3.4 instance before fixing:
--
--  MONEY
--   * Store settlement overpaid the store: it included the DELIVERY FEE.
--     Now orders snapshot store_gross_amount / commission_amount /
--     store_net_amount at delivery (goods + packaging - store-funded discount).
--     Platform-funded coupons no longer reduce what the store is owed.
--   * Free-delivery orders paid the rider Rs 0. rider_fee is now computed
--     on the GROSS delivery fee; the promotion is a platform cost.
--   * A fixed coupon bigger than the re-weighed subtotal blocked packing at
--     COMMIT. discount_total is now clamped to the new subtotal.
--   * COD cash was never recorded. At delivery the DB now writes the COD
--     payment (collected_by_rider) and marks the order paid; v_rider_balance
--     and v_rider_cod_daily show cash owed per rider/day.
--   * Rider payouts must equal the earnings linked to them; paid earnings
--     stay frozen; create_rider_payout() links earnings atomically.
--   * Store payout items copy the order snapshot (cannot be typed in);
--     payout totals are derived from the items.
--
--  ORDER INTEGRITY (previously app-only, now DB-enforced)
--   * order_items: snapshots (names, unit, price, policy) are FILLED by the
--     DB from the variant; qty min/max/step rules; inactive items rejected;
--     ordered qty/price are immutable; weighed qty limited by a tolerance.
--   * Stock is reserved automatically per item; packing converts
--     reservation -> sale (actual weight); cancel/reject releases stock,
--     releases coupon usage and queues refunds for paid online payments.
--   * orders: store must be approved+open (hours + timezone), customer must
--     be active, delivery_fee/distance are computed by delivery_quote()
--     (zones -> tiers, max distance), min order, justified delivery discount,
--     coupon amount checked against the offer rules.
--   * Online-paid orders cannot be accepted until payment is confirmed;
--     every item must be weighed before 'ready'; delivered requires the
--     handover code to be verified (when one exists).
--   * Rider accept (rider_assignments) now assigns the order atomically,
--     marks the rider busy, cancels other offers; rider freed on finish.
--   * payments / refunds recompute orders.payment_status automatically.
--
--  BILINGUAL / NEPAL
--   * stores, product notes (storage / return policy) are now en + ne.
--   * products.search_keywords (romanized: 'golbheda') + trigram index.
--   * addresses/stores: district, municipality, ward_no, tole.
--   * notifications keep template_key + params (re-render on language switch).
--
--  OPERATIONS
--   * platform_settings (admin console "platform settings") + banners.
--   * Offers created by store owners start 'pending'; only an admin can approve.
--   * Deleted users no longer block re-registration (partial unique phone/email).
--   * rider_location_history is PARTITIONED by month (retention = drop a
--     partition; row DELETE stays blocked). ensure_rlh_partition() helper.
--   * Generic row audit trigger on stores, riders (KYC/commission only,
--     ID numbers redacted), offers, variant prices, settings, payouts, users.
--
-- Conventions
--   Money      NUMERIC(12,2)  (NPR)
--   Quantities NUMERIC(10,3)  (0.250 kg = 250 g)
--   Locations  GEOGRAPHY(POINT, 4326) stored as (lng, lat)
--
-- Stock model
--   * Stock is counted per PRODUCT in products.base_unit (kg, piece, ...).
--   * A variant is a way of SELLING that stock (per kg / 500g pack / dozen).
--     Stock used by an order line = quantity * base_qty.
--   * inventory is changed ONLY through inventory_movements. For orders the
--     DB writes the movements itself (reserve on item insert, release+sale on
--     'ready', release on cancel). Restock / spoilage / adjustment / return
--     are written by the store console.
--
-- Money flow (who owes whom)
--   customer pays orders.total = subtotal - discount + delivery_fee - delivery_discount + tax + packaging
--   store is owed   store_net_amount = (subtotal + packaging - store-funded discount) - commission
--   rider earns     rider_fee        = delivery_fee * rider_commission_rate/100 + per_delivery_bonus
--   platform keeps  commission + (delivery_fee - delivery_discount - rider_fee) - platform-funded discount
--   COD: rider collects total in cash -> payments row (auto) -> remitted by a NEGATIVE rider_payout.
-- =====================================================================
BEGIN;

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS citext;      -- case-insensitive email
CREATE EXTENSION IF NOT EXISTS pg_trgm;     -- fuzzy product search

-- =====================================================================
-- 1. ENUMS
-- =====================================================================
CREATE TYPE user_role         AS ENUM ('admin','store_owner','store_staff','customer','rider');
CREATE TYPE account_status    AS ENUM ('pending_verification','active','suspended','deleted');
CREATE TYPE kyc_status        AS ENUM ('pending','approved','rejected','expired');
CREATE TYPE store_status      AS ENUM ('pending','approved','suspended','closed');
CREATE TYPE product_unit      AS ENUM ('kg','g','piece','dozen','bunch','litre','pack');
CREATE TYPE order_status      AS ENUM ('pending','accepted','rejected','preparing','ready_for_pickup',
                                       'rider_assigned','picked_up','delivered','cancelled');
CREATE TYPE payment_method    AS ENUM ('cod','esewa','khalti','wallet');
CREATE TYPE payment_status    AS ENUM ('pending','paid','failed','refunded','partially_refunded');
CREATE TYPE rider_status      AS ENUM ('offline','online','busy');
CREATE TYPE vehicle_type      AS ENUM ('bicycle','motorcycle','scooter','electric_bike');
CREATE TYPE rider_doc_type    AS ENUM ('nid_front','nid_back','license','vehicle_registration','selfie');
CREATE TYPE assignment_status AS ENUM ('offered','accepted','rejected','expired','cancelled');
CREATE TYPE discount_type     AS ENUM ('percentage','fixed_amount','free_delivery');
CREATE TYPE offer_scope       AS ENUM ('platform','store');
CREATE TYPE offer_target      AS ENUM ('all_products','categories','products');
CREATE TYPE offer_funder      AS ENUM ('platform','store');
CREATE TYPE approval_status   AS ENUM ('pending','approved','rejected');
CREATE TYPE cart_status       AS ENUM ('active','converted','abandoned');
CREATE TYPE inventory_reason  AS ENUM ('restock','sale','reservation','reservation_release',
                                       'spoilage','return','adjustment');
CREATE TYPE batch_status      AS ENUM ('available','depleted','expired','discarded');
CREATE TYPE return_status     AS ENUM ('requested','approved','rejected','pickup_scheduled',
                                       'received','completed','cancelled');
CREATE TYPE return_reason     AS ENUM ('damaged','poor_quality','not_fresh','wrong_item','missing_item','other');
CREATE TYPE resolution_type   AS ENUM ('refund','replacement','store_credit');
CREATE TYPE refund_status     AS ENUM ('pending','processed','failed');
CREATE TYPE earning_status    AS ENUM ('pending','approved','paid','voided');
CREATE TYPE payout_status     AS ENUM ('requested','processing','paid','rejected','cancelled');
CREATE TYPE settlement_status AS ENUM ('pending','processing','paid','failed');
CREATE TYPE wallet_txn_reason AS ENUM ('topup','order_payment','refund','store_credit','payout','adjustment');

-- =====================================================================
-- 2. USERS & AUTH
-- =====================================================================
CREATE TABLE users (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone              VARCHAR(20)  NOT NULL,                  -- REQUIRED, normalized E.164 (unique among live users)
  email              CITEXT,                                 -- optional (unique among live users)
  password_hash      TEXT,                                   -- argon2id; NULL if OTP-only
  full_name          VARCHAR(255) NOT NULL,
  role               user_role    NOT NULL,                  -- immutable (trigger below)
  status             account_status NOT NULL DEFAULT 'pending_verification',
  preferred_language VARCHAR(5)   NOT NULL DEFAULT 'ne' CHECK (preferred_language IN ('en','ne')),
  phone_verified_at  TIMESTAMPTZ,
  email_verified_at  TIMESTAMPTZ,
  failed_login_count INT          NOT NULL DEFAULT 0 CHECK (failed_login_count >= 0),
  locked_until       TIMESTAMPTZ,
  last_login_at      TIMESTAMPTZ,
  created_at         TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ  NOT NULL DEFAULT now(),
  deleted_at         TIMESTAMPTZ,
  CONSTRAINT chk_phone_format CHECK (phone ~ '^\+?[0-9]{7,15}$')
);
CREATE INDEX idx_users_role ON users(role) WHERE deleted_at IS NULL;
-- v5: partial unique, so a deleted account does not block the same phone from signing up again.
-- Auth lookups MUST filter deleted_at IS NULL.
CREATE UNIQUE INDEX uq_users_phone ON users(phone) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX uq_users_email ON users(email) WHERE deleted_at IS NULL AND email IS NOT NULL;

CREATE TABLE otp_codes (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone       VARCHAR(20) NOT NULL,
  purpose     VARCHAR(30) NOT NULL CHECK (purpose IN ('signup','login','reset_password','change_phone')),
  code_hash   TEXT        NOT NULL,                          -- never store raw OTP
  attempts    SMALLINT    NOT NULL DEFAULT 0 CHECK (attempts <= 10),
  expires_at  TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_otp_phone ON otp_codes(phone, created_at DESC);

CREATE TABLE refresh_tokens (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,                          -- rotate on every use
  device_info VARCHAR(255),
  ip_address  INET,
  expires_at  TIMESTAMPTZ NOT NULL,
  revoked_at  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_refresh_user ON refresh_tokens(user_id) WHERE revoked_at IS NULL;

CREATE TABLE device_tokens (                                 -- push notifications
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  push_token   TEXT NOT NULL UNIQUE,
  platform     VARCHAR(10) NOT NULL CHECK (platform IN ('ios','android','web')),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_device_tokens_user ON device_tokens(user_id);

-- Saved addresses (address + location REQUIRED)
CREATE TABLE addresses (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label           VARCHAR(50),
  recipient_name  VARCHAR(255),
  recipient_phone VARCHAR(20),
  address_text    VARCHAR(500) NOT NULL,
  landmark        VARCHAR(255),
  district        VARCHAR(100),                              -- Nepal: district / municipality / ward / tole
  municipality    VARCHAR(150),
  ward_no         SMALLINT CHECK (ward_no BETWEEN 1 AND 35),
  tole            VARCHAR(150),
  location        GEOGRAPHY(POINT, 4326) NOT NULL,
  is_default      BOOLEAN NOT NULL DEFAULT false,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at      TIMESTAMPTZ
);
CREATE INDEX idx_addresses_location ON addresses USING GIST (location);
CREATE INDEX idx_addresses_user     ON addresses(user_id) WHERE deleted_at IS NULL;
-- One default per user. Change default in ONE transaction: unset old, then set new.
CREATE UNIQUE INDEX uq_default_address
  ON addresses(user_id) WHERE is_default AND deleted_at IS NULL;

-- =====================================================================
-- 3. STORES
-- =====================================================================
CREATE TABLE stores (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id                UUID NOT NULL REFERENCES users(id),
  name_en                 VARCHAR(255) NOT NULL,             -- v5: stores are shown to customers -> bilingual
  name_ne                 VARCHAR(255) NOT NULL,
  slug                    VARCHAR(255) NOT NULL,
  description_en          TEXT,
  description_ne          TEXT,
  phone                   VARCHAR(20)  NOT NULL,             -- REQUIRED
  email                   CITEXT,                            -- optional
  address_text            VARCHAR(500) NOT NULL,             -- REQUIRED
  address_text_ne         VARCHAR(500),
  district                VARCHAR(100),
  municipality            VARCHAR(150),
  ward_no                 SMALLINT CHECK (ward_no BETWEEN 1 AND 35),
  location                GEOGRAPHY(POINT, 4326) NOT NULL,   -- REQUIRED
  logo_url                TEXT,
  banner_url              TEXT,
  registration_number     VARCHAR(50),
  status                  store_status NOT NULL DEFAULT 'pending',
  approved_by             UUID REFERENCES users(id),
  approved_at             TIMESTAMPTZ,
  is_open                 BOOLEAN NOT NULL DEFAULT false,
  min_order_amount        NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (min_order_amount >= 0),
  free_delivery_above     NUMERIC(12,2) CHECK (free_delivery_above >= 0),
  max_delivery_distance_m INT NOT NULL DEFAULT 5000 CHECK (max_delivery_distance_m > 0),
  avg_prep_minutes        SMALLINT NOT NULL DEFAULT 20 CHECK (avg_prep_minutes > 0),
  timezone                VARCHAR(50) NOT NULL DEFAULT 'Asia/Kathmandu',   -- store_hours are local time
  commission_rate         NUMERIC(5,2) NOT NULL DEFAULT 10.00 CHECK (commission_rate BETWEEN 0 AND 100),
  rating_avg              NUMERIC(3,2) NOT NULL DEFAULT 0 CHECK (rating_avg BETWEEN 0 AND 5),
  rating_count            INT NOT NULL DEFAULT 0 CHECK (rating_count >= 0),
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at              TIMESTAMPTZ,
  -- Only an approved store can be open (suspended/closed/pending stores cannot).
  CONSTRAINT chk_store_open_only_when_approved CHECK (is_open = false OR status = 'approved')
);
CREATE UNIQUE INDEX uq_stores_slug ON stores(slug) WHERE deleted_at IS NULL;
CREATE INDEX idx_stores_location   ON stores USING GIST (location);
CREATE INDEX idx_stores_owner      ON stores(owner_id);
CREATE INDEX idx_stores_active     ON stores(status, is_open) WHERE deleted_at IS NULL;

CREATE TABLE store_staff (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id   UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  user_id    UUID NOT NULL REFERENCES users(id),
  role       VARCHAR(20) NOT NULL DEFAULT 'staff' CHECK (role IN ('manager','staff')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (store_id, user_id)
);
CREATE INDEX idx_store_staff_user ON store_staff(user_id);

CREATE TABLE store_hours (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id    UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  day_of_week SMALLINT NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),   -- 0 = Sunday
  open_time   TIME NOT NULL,
  close_time  TIME NOT NULL,
  UNIQUE (store_id, day_of_week, open_time),
  CHECK (close_time > open_time)
);

CREATE TABLE delivery_fee_tiers (                            -- distance-based fee per store
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id          UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  up_to_distance_m  INT NOT NULL CHECK (up_to_distance_m > 0),
  fee               NUMERIC(12,2) NOT NULL CHECK (fee >= 0),
  UNIQUE (store_id, up_to_distance_m)
);

CREATE TABLE delivery_zones (                                -- optional polygon zones override tiers
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id         UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  name             VARCHAR(100) NOT NULL,
  area             GEOGRAPHY(POLYGON, 4326) NOT NULL,
  fee              NUMERIC(12,2) NOT NULL CHECK (fee >= 0),
  min_order_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (min_order_amount >= 0),
  is_active        BOOLEAN NOT NULL DEFAULT true,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_delivery_zones_area ON delivery_zones USING GIST (area);

-- =====================================================================
-- 4. RIDERS (KYC required + commission config)
-- =====================================================================
CREATE TABLE riders (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id               UUID NOT NULL UNIQUE REFERENCES users(id),
  address_text          VARCHAR(500) NOT NULL,               -- REQUIRED
  home_location         GEOGRAPHY(POINT, 4326) NOT NULL,     -- REQUIRED
  -- Encrypt in the app (AES-256-GCM) before insert; *_hash = HMAC-SHA256(secret, value)
  -- so duplicates are rejected without decrypting.
  citizenship_no_enc    BYTEA NOT NULL,                      -- REQUIRED
  citizenship_no_hash   BYTEA NOT NULL UNIQUE,
  license_no_enc        BYTEA NOT NULL,                      -- REQUIRED
  license_no_hash       BYTEA NOT NULL UNIQUE,
  license_expiry        DATE  NOT NULL,                      -- a nightly job must set offline + 'expired'
  vehicle_type          vehicle_type NOT NULL,               -- REQUIRED
  vehicle_number        VARCHAR(30)  NOT NULL UNIQUE,        -- REQUIRED
  kyc_status            kyc_status NOT NULL DEFAULT 'pending',
  kyc_reviewed_by       UUID REFERENCES users(id),
  kyc_reviewed_at       TIMESTAMPTZ,
  kyc_rejection_reason  TEXT,
  status                rider_status NOT NULL DEFAULT 'offline',
  current_location      GEOGRAPHY(POINT, 4326),
  location_updated_at   TIMESTAMPTZ,
  -- commission config: rider keeps this % of the net delivery fee + flat bonus
  rider_commission_rate NUMERIC(5,2) NOT NULL DEFAULT 100.00
                        CHECK (rider_commission_rate BETWEEN 0 AND 100),
  per_delivery_bonus    NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (per_delivery_bonus >= 0),
  rating_avg            NUMERIC(3,2) NOT NULL DEFAULT 0 CHECK (rating_avg BETWEEN 0 AND 5),
  rating_count          INT NOT NULL DEFAULT 0 CHECK (rating_count >= 0),
  total_deliveries      INT NOT NULL DEFAULT 0 CHECK (total_deliveries >= 0),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Must be KYC-approved to leave 'offline'. Set offline BEFORE changing kyc_status away from approved.
  CONSTRAINT chk_online_requires_kyc CHECK (status = 'offline' OR kyc_status = 'approved'),
  CONSTRAINT chk_online_has_location CHECK (status = 'offline' OR current_location IS NOT NULL)
);
CREATE INDEX idx_riders_home_location   ON riders USING GIST (home_location);
CREATE INDEX idx_riders_online_location ON riders USING GIST (current_location) WHERE status = 'online';

CREATE TABLE rider_documents (                               -- files live in PRIVATE storage
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rider_id    UUID NOT NULL REFERENCES riders(id) ON DELETE CASCADE,
  doc_type    rider_doc_type NOT NULL,
  file_key    TEXT NOT NULL,                                 -- storage key, NOT a public URL
  status      kyc_status NOT NULL DEFAULT 'pending',
  reviewed_by UUID REFERENCES users(id),
  reviewed_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (rider_id, doc_type)
);

-- Append-only, PARTITIONED BY MONTH (v5). Retention = DROP an old partition
-- (DDL does not fire the row triggers); row DELETE/UPDATE stays blocked.
CREATE TABLE rider_location_history (
  id          BIGSERIAL,
  rider_id    UUID NOT NULL REFERENCES riders(id) ON DELETE CASCADE,
  location    GEOGRAPHY(POINT, 4326) NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (id, recorded_at)
) PARTITION BY RANGE (recorded_at);
CREATE TABLE rider_location_history_default PARTITION OF rider_location_history DEFAULT;
CREATE INDEX idx_rlh_rider_time ON rider_location_history(rider_id, recorded_at DESC);
CREATE INDEX idx_rlh_time_brin  ON rider_location_history USING BRIN (recorded_at);

CREATE FUNCTION ensure_rlh_partition(p_month DATE) RETURNS TEXT AS $$
DECLARE
  v_start DATE := date_trunc('month', p_month)::date;
  v_name  TEXT := 'rider_location_history_' || to_char(v_start, 'YYYY_MM');
BEGIN
  IF to_regclass('public.' || v_name) IS NULL THEN
    EXECUTE format('CREATE TABLE %I PARTITION OF rider_location_history FOR VALUES FROM (%L) TO (%L)',
                   v_name, v_start, (v_start + INTERVAL '1 month')::date);
  END IF;
  RETURN v_name;
END;
$$ LANGUAGE plpgsql;

CREATE FUNCTION drop_old_rlh_partitions(p_keep_months INT DEFAULT 3) RETURNS INT AS $$
DECLARE r RECORD; n INT := 0; v_cut DATE := (date_trunc('month', now()) - make_interval(months => p_keep_months))::date;
BEGIN
  FOR r IN SELECT c.relname FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
            WHERE i.inhparent = 'rider_location_history'::regclass
              AND c.relname ~ '^rider_location_history_[0-9]{4}_[0-9]{2}$'
              AND to_date(right(c.relname, 7), 'YYYY_MM') < v_cut
  LOOP EXECUTE format('DROP TABLE %I', r.relname); n := n + 1; END LOOP;
  RETURN n;
END;
$$ LANGUAGE plpgsql;
-- Run monthly (cron / app job):  SELECT ensure_rlh_partition((now() + interval '1 month')::date);
DO $$ BEGIN
  PERFORM ensure_rlh_partition(now()::date);
  PERFORM ensure_rlh_partition((now() + INTERVAL '1 month')::date);
  PERFORM ensure_rlh_partition((now() + INTERVAL '2 months')::date);
END $$;

-- =====================================================================
-- 5. CATALOG & STOCK   (BILINGUAL: every display name exists in en + ne)
-- =====================================================================
CREATE TABLE categories (                                    -- platform-level, admin-managed
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id  UUID REFERENCES categories(id),
  name_en    VARCHAR(100) NOT NULL,
  name_ne    VARCHAR(100) NOT NULL,
  slug       VARCHAR(120) NOT NULL UNIQUE,
  image_url  TEXT,
  sort_order INT NOT NULL DEFAULT 0,
  is_active  BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE products (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id            UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  category_id         UUID REFERENCES categories(id),
  name_en             VARCHAR(255) NOT NULL,                 -- e.g. 'Tomato'
  name_ne             VARCHAR(255) NOT NULL,                 -- e.g. 'गोलभेडा'
  description_en      TEXT,
  description_ne      TEXT,
  search_keywords     TEXT,                                  -- v5: romanized/aliases ('golbheda tamatar tomato')
  image_url           TEXT,
  extra_images        JSONB NOT NULL DEFAULT '[]',
  base_unit           product_unit NOT NULL,                 -- unit the stock is counted in
  -- freshness
  is_organic          BOOLEAN NOT NULL DEFAULT false,
  origin              VARCHAR(100),
  is_perishable       BOOLEAN NOT NULL DEFAULT true,
  shelf_life_days     SMALLINT,
  storage_note_en     TEXT,
  storage_note_ne     TEXT,
  -- return / refund policy
  is_returnable       BOOLEAN NOT NULL DEFAULT false,        -- goods physically picked up again
  is_refundable       BOOLEAN NOT NULL DEFAULT true,         -- money back for quality complaints
  return_window_hours SMALLINT NOT NULL DEFAULT 24 CHECK (return_window_hours >= 0),
  return_policy_note_en TEXT,
  return_policy_note_ne TEXT,
  is_active           BOOLEAN NOT NULL DEFAULT true,
  sort_order          INT NOT NULL DEFAULT 0,                -- store shelf ordering
  attributes          JSONB NOT NULL DEFAULT '{}',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at          TIMESTAMPTZ,
  CONSTRAINT chk_claim_window
    CHECK ((NOT is_returnable AND NOT is_refundable) OR return_window_hours > 0)
);
CREATE INDEX idx_products_store_cat
  ON products(store_id, category_id) WHERE is_active AND deleted_at IS NULL;
CREATE INDEX idx_products_name_en_trgm ON products USING GIN (name_en gin_trgm_ops);
CREATE INDEX idx_products_name_ne_trgm ON products USING GIN (name_ne gin_trgm_ops);
CREATE INDEX idx_products_keywords_trgm ON products USING GIN (search_keywords gin_trgm_ops);
CREATE INDEX idx_products_attrs        ON products USING GIN (attributes);
CREATE UNIQUE INDEX uq_product_name_per_store
  ON products(store_id, lower(name_en)) WHERE deleted_at IS NULL;

-- Sellable options of a product: "per kg", "500g pack", "1 bunch", "dozen"
CREATE TABLE product_variants (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id       UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  name_en          VARCHAR(100) NOT NULL,                    -- '500g pack'
  name_ne          VARCHAR(100) NOT NULL,                    -- '५०० ग्राम प्याक'
  unit             product_unit NOT NULL,                    -- what the customer buys (kg/pack/bunch/dozen)
  base_qty         NUMERIC(10,3) NOT NULL CHECK (base_qty > 0),   -- stock used per 1 sold unit (in base_unit)
  price            NUMERIC(12,2) NOT NULL CHECK (price >= 0),     -- price per 1 sold unit
  mrp              NUMERIC(12,2),
  allow_fractional BOOLEAN NOT NULL DEFAULT false,           -- may order 0.5 / 1.25 of this unit
  min_order_qty    NUMERIC(10,3) NOT NULL DEFAULT 1 CHECK (min_order_qty > 0),
  qty_step         NUMERIC(10,3) NOT NULL DEFAULT 1 CHECK (qty_step > 0),
  max_order_qty    NUMERIC(10,3),
  sku              VARCHAR(100),
  barcode          VARCHAR(100),
  weight_grams     INT CHECK (weight_grams > 0),
  is_active        BOOLEAN NOT NULL DEFAULT true,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (product_id, name_en),
  UNIQUE (product_id, sku),
  CONSTRAINT chk_mrp        CHECK (mrp IS NULL OR mrp >= price),
  CONSTRAINT chk_max_qty    CHECK (max_order_qty IS NULL OR max_order_qty >= min_order_qty),
  CONSTRAINT chk_whole_only CHECK (allow_fractional
                                   OR (min_order_qty = trunc(min_order_qty) AND qty_step = trunc(qty_step)))
);
CREATE INDEX idx_variants_product ON product_variants(product_id) WHERE is_active;

-- Live stock per PRODUCT (in base_unit). available = quantity_on_hand - reserved_qty.
-- Row is auto-created with the product; changed only by inventory_movements (see trigger).
CREATE TABLE inventory (
  product_id          UUID PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE,
  quantity_on_hand    NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (quantity_on_hand >= 0),
  reserved_qty        NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (reserved_qty >= 0),
  low_stock_threshold NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (low_stock_threshold >= 0),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_reserved_le_onhand CHECK (reserved_qty <= quantity_on_hand)
);
-- v4 fix: threshold 0 means "no alert"; new products (0 on hand) no longer spam low stock.
CREATE INDEX idx_inventory_low_stock
  ON inventory(product_id) WHERE low_stock_threshold > 0 AND quantity_on_hand <= low_stock_threshold;

-- Batch tracking for FEFO picking (first-expiry-first-out) and spoilage accounting.
CREATE TABLE stock_batches (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id    UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  batch_number  VARCHAR(100),
  quantity      NUMERIC(12,3) NOT NULL CHECK (quantity > 0),
  remaining_qty NUMERIC(12,3) NOT NULL CHECK (remaining_qty >= 0),
  cost_price    NUMERIC(12,2) CHECK (cost_price >= 0),       -- per base_unit
  harvest_date  DATE,
  expiry_date   DATE,
  status        batch_status NOT NULL DEFAULT 'available',
  supplier_name VARCHAR(255),
  received_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_remaining_le_quantity CHECK (remaining_qty <= quantity),
  CONSTRAINT chk_batch_dates CHECK (expiry_date IS NULL OR harvest_date IS NULL OR expiry_date >= harvest_date)
);
CREATE INDEX idx_batches_product ON stock_batches(product_id, status);
CREATE INDEX idx_batches_expiry  ON stock_batches(expiry_date) WHERE status = 'available';

-- =====================================================================
-- 6. OFFERS (admin = platform-wide, store_owner = own store only) — bilingual
-- =====================================================================
CREATE TABLE offers (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scope                 offer_scope NOT NULL,
  store_id              UUID REFERENCES stores(id) ON DELETE CASCADE,
  created_by            UUID NOT NULL REFERENCES users(id),
  funded_by             offer_funder NOT NULL DEFAULT 'store',
  code                  VARCHAR(40),                         -- NULL = auto-applied sale
  title_en              VARCHAR(150) NOT NULL,
  title_ne              VARCHAR(150) NOT NULL,
  description_en        TEXT,
  description_ne        TEXT,
  banner_url            TEXT,
  discount_type         discount_type NOT NULL,
  discount_value        NUMERIC(12,2) NOT NULL DEFAULT 0,
  max_discount_amount   NUMERIC(12,2) CHECK (max_discount_amount > 0),
  min_order_amount      NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (min_order_amount >= 0),
  applies_to            offer_target NOT NULL DEFAULT 'all_products',
  starts_at             TIMESTAMPTZ NOT NULL,
  ends_at               TIMESTAMPTZ NOT NULL,
  usage_limit_total     INT CHECK (usage_limit_total > 0),
  usage_limit_per_user  INT DEFAULT 1 CHECK (usage_limit_per_user > 0),
  used_count            INT NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  first_order_only      BOOLEAN NOT NULL DEFAULT false,
  approval              approval_status NOT NULL DEFAULT 'approved',
  approved_by           UUID REFERENCES users(id),
  is_active             BOOLEAN NOT NULL DEFAULT true,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_offer_dates CHECK (ends_at > starts_at),
  CONSTRAINT chk_offer_scope CHECK (
    (scope = 'platform' AND store_id IS NULL) OR (scope = 'store' AND store_id IS NOT NULL)
  ),
  CONSTRAINT chk_offer_value CHECK (
    (discount_type = 'free_delivery' AND discount_value = 0)
    OR (discount_type = 'percentage'   AND discount_value > 0 AND discount_value <= 100)
    OR (discount_type = 'fixed_amount' AND discount_value > 0)
  )
);
CREATE UNIQUE INDEX uq_offer_code ON offers(upper(code)) WHERE code IS NOT NULL;
CREATE INDEX idx_offers_active
  ON offers(store_id, starts_at, ends_at) WHERE is_active AND approval = 'approved';

CREATE TABLE offer_targets (                                 -- when applies_to != 'all_products'
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  offer_id    UUID NOT NULL REFERENCES offers(id) ON DELETE CASCADE,
  category_id UUID REFERENCES categories(id),
  product_id  UUID REFERENCES products(id) ON DELETE CASCADE,
  CONSTRAINT chk_one_target
    CHECK ((category_id IS NOT NULL)::int + (product_id IS NOT NULL)::int = 1)
);
CREATE UNIQUE INDEX uq_offer_target_cat  ON offer_targets(offer_id, category_id) WHERE category_id IS NOT NULL;
CREATE UNIQUE INDEX uq_offer_target_prod ON offer_targets(offer_id, product_id)  WHERE product_id  IS NOT NULL;

-- =====================================================================
-- 7. CART & FAVORITES
-- =====================================================================
CREATE TABLE carts (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  store_id    UUID NOT NULL REFERENCES stores(id),           -- one store per cart
  status      cart_status NOT NULL DEFAULT 'active',
  offer_id    UUID REFERENCES offers(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_active_cart ON carts(customer_id, store_id) WHERE status = 'active';

CREATE TABLE cart_items (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cart_id           UUID NOT NULL REFERENCES carts(id) ON DELETE CASCADE,
  variant_id        UUID NOT NULL REFERENCES product_variants(id) ON DELETE CASCADE,
  quantity          NUMERIC(10,3) NOT NULL CHECK (quantity > 0),
  unit_price_at_add NUMERIC(12,2) NOT NULL CHECK (unit_price_at_add >= 0),   -- show "price changed"
  added_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (cart_id, variant_id)
);

CREATE TABLE favorites (                                     -- saved list / wishlist
  customer_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id  UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (customer_id, product_id)
);

-- =====================================================================
-- 8. ORDERS
-- =====================================================================
CREATE SEQUENCE order_number_seq START 100000;

-- Money columns: subtotal is maintained from order_items, total is DERIVED by trigger.
-- commission_* and rider_fee are snapshotted by trigger AT DELIVERY (history-safe).
-- Never write subtotal/total from the app. Insert the order and its items in ONE transaction.
CREATE TABLE orders (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number          BIGINT NOT NULL UNIQUE DEFAULT nextval('order_number_seq'),
  store_id              UUID NOT NULL REFERENCES stores(id),
  customer_id           UUID NOT NULL REFERENCES users(id),
  rider_id              UUID REFERENCES riders(id),
  status                order_status NOT NULL DEFAULT 'pending',
  -- delivery snapshot (correct even if the address is edited/deleted later)
  delivery_address_id   UUID REFERENCES addresses(id),
  recipient_name        VARCHAR(255) NOT NULL,
  recipient_phone       VARCHAR(20)  NOT NULL,
  delivery_address_text VARCHAR(500) NOT NULL,
  delivery_location     GEOGRAPHY(POINT, 4326) NOT NULL,
  delivery_instructions TEXT,
  scheduled_for         TIMESTAMPTZ,
  -- money (customer-facing)
  offer_id              UUID REFERENCES offers(id),
  subtotal              NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),           -- trigger-maintained
  discount_total        NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (discount_total >= 0),     -- order-level coupon discount
  delivery_fee          NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (delivery_fee >= 0),
  delivery_discount     NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (delivery_discount >= 0),
  tax_total             NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (tax_total >= 0),
  packaging_fee         NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (packaging_fee >= 0),
  total                 NUMERIC(12,2) NOT NULL DEFAULT 0,                                 -- trigger-derived
  -- money (settlement, snapshotted when status -> 'delivered')
  commission_rate       NUMERIC(5,2),                        -- stores.commission_rate at delivery
  commission_amount     NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (commission_amount >= 0),
  rider_fee             NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (rider_fee >= 0),          -- what the rider earns (on the GROSS delivery fee)
  store_gross_amount    NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (store_gross_amount >= 0), -- goods (+packaging) the store is owed before commission
  store_net_amount      NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (store_net_amount >= 0),   -- store_gross - commission
  offer_funded_by       offer_funder,                        -- snapshot of offers.funded_by at placement
  delivery_distance_m   INT,                                 -- DB-computed at placement
  delivery_verified_at  TIMESTAMPTZ,                         -- handover code verified by rider (required to deliver)
  payment_method        payment_method NOT NULL DEFAULT 'cod',
  payment_status        payment_status NOT NULL DEFAULT 'pending',
  delivery_code_hash    TEXT,                                -- handover OTP, verified by rider
  cancelled_by          UUID REFERENCES users(id),
  cancellation_reason   TEXT,
  idempotency_key       VARCHAR(100),                        -- blocks double-orders on retries
  placed_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  accepted_at           TIMESTAMPTZ,                         -- stamped by trigger
  ready_at              TIMESTAMPTZ,
  picked_up_at          TIMESTAMPTZ,
  delivered_at          TIMESTAMPTZ,
  cancelled_at          TIMESTAMPTZ,                         -- stamped on cancelled / rejected
  total_adjusted_at     TIMESTAMPTZ,                         -- set when actual weights changed the total
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_rider_present    CHECK (status NOT IN ('rider_assigned','picked_up','delivered') OR rider_id IS NOT NULL),
  CONSTRAINT chk_reason_present   CHECK (status NOT IN ('cancelled','rejected') OR cancellation_reason IS NOT NULL),
  CONSTRAINT chk_delivered_stamp  CHECK (status <> 'delivered' OR delivered_at IS NOT NULL)
);
CREATE INDEX idx_orders_store_status ON orders(store_id, status);
CREATE INDEX idx_orders_customer     ON orders(customer_id, placed_at DESC);
CREATE INDEX idx_orders_rider        ON orders(rider_id) WHERE rider_id IS NOT NULL;
CREATE INDEX idx_orders_open         ON orders(status) WHERE status NOT IN ('delivered','cancelled','rejected');
CREATE UNIQUE INDEX uq_order_idem    ON orders(customer_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE TABLE order_items (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id            UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  variant_id          UUID NOT NULL REFERENCES product_variants(id),
  -- snapshots (BOTH languages): history never changes when the product is edited later
  product_name_en     VARCHAR(255) NOT NULL,
  product_name_ne     VARCHAR(255) NOT NULL,
  variant_name_en     VARCHAR(100) NOT NULL,
  variant_name_ne     VARCHAR(100) NOT NULL,
  unit                product_unit NOT NULL,
  base_qty            NUMERIC(10,3) NOT NULL CHECK (base_qty > 0),        -- stock per sold unit (snapshot)
  unit_price          NUMERIC(12,2) NOT NULL CHECK (unit_price >= 0),
  quantity            NUMERIC(10,3) NOT NULL CHECK (quantity > 0),        -- ordered
  quantity_fulfilled  NUMERIC(10,3) CHECK (quantity_fulfilled >= 0),      -- actually weighed/packed
  discount_amount     NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),  -- line-level sale discount
  line_total          NUMERIC(12,2) GENERATED ALWAYS AS (
                        round(unit_price * COALESCE(quantity_fulfilled, quantity), 2) - discount_amount
                      ) STORED,
  -- policy frozen at time of sale
  is_returnable       BOOLEAN NOT NULL,
  is_refundable       BOOLEAN NOT NULL,
  return_window_hours SMALLINT NOT NULL CHECK (return_window_hours >= 0),
  CONSTRAINT chk_line_total_nonneg CHECK (line_total >= 0)
);
CREATE INDEX idx_order_items_order   ON order_items(order_id);
CREATE INDEX idx_order_items_variant ON order_items(variant_id);

CREATE TABLE order_status_history (                          -- append-only, auto-filled by trigger
  id          BIGSERIAL PRIMARY KEY,
  order_id    UUID NOT NULL REFERENCES orders(id),
  from_status order_status,
  to_status   order_status NOT NULL,
  changed_by  UUID REFERENCES users(id),
  note        TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_osh_order ON order_status_history(order_id, created_at);

CREATE TABLE rider_assignments (                             -- offer -> accept/reject dispatch
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id     UUID NOT NULL REFERENCES orders(id),
  rider_id     UUID NOT NULL REFERENCES riders(id),
  status       assignment_status NOT NULL DEFAULT 'offered',
  offered_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL DEFAULT (now() + INTERVAL '30 seconds'),
  responded_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX uq_one_accepted_rider ON rider_assignments(order_id) WHERE status = 'accepted';
CREATE UNIQUE INDEX uq_one_open_offer     ON rider_assignments(order_id, rider_id) WHERE status = 'offered';
CREATE INDEX idx_assign_rider ON rider_assignments(rider_id, status);

-- =====================================================================
-- 9. INVENTORY LEDGER, PAYMENTS, WALLET, EARNINGS, SETTLEMENTS, RETURNS, REFUNDS
-- =====================================================================
CREATE TABLE inventory_movements (                           -- append-only ledger (qty in base_unit)
  id         BIGSERIAL PRIMARY KEY,
  product_id UUID NOT NULL REFERENCES products(id),
  reason     inventory_reason NOT NULL,
  qty_change NUMERIC(12,3) NOT NULL CHECK (qty_change <> 0),
  order_id   UUID REFERENCES orders(id),
  batch_id   UUID REFERENCES stock_batches(id),
  note       TEXT,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_movement_sign CHECK (
       (reason IN ('restock','return','reservation')       AND qty_change > 0)
    OR (reason IN ('sale','spoilage','reservation_release') AND qty_change < 0)
    OR  reason = 'adjustment'
  )
);
CREATE INDEX idx_inv_mov_product ON inventory_movements(product_id, created_at DESC);
CREATE INDEX idx_inv_mov_order   ON inventory_movements(order_id) WHERE order_id IS NOT NULL;

CREATE TABLE payments (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id           UUID NOT NULL REFERENCES orders(id),
  method             payment_method NOT NULL,
  amount             NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  status             payment_status NOT NULL DEFAULT 'pending',
  provider           VARCHAR(30),                            -- esewa / khalti
  provider_txn_id    VARCHAR(100),
  provider_payload   JSONB,                                  -- raw webhook for disputes
  collected_by_rider UUID REFERENCES riders(id),             -- COD cash collection
  paid_at            TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_payment_provider_txn ON payments(provider, provider_txn_id) WHERE provider_txn_id IS NOT NULL;
CREATE INDEX idx_payments_order ON payments(order_id);

-- Wallet: supports payment_method 'wallet' and resolution_type 'store_credit'.
-- Row is created lazily (trigger inserts with ON CONFLICT). Balance can never go negative.
CREATE TABLE wallets (
  user_id    UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  balance    NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (balance >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE wallet_transactions (                           -- append-only ledger
  id         BIGSERIAL PRIMARY KEY,
  user_id    UUID NOT NULL REFERENCES users(id),
  amount     NUMERIC(12,2) NOT NULL CHECK (amount <> 0),     -- + credit / - debit
  reason     wallet_txn_reason NOT NULL,
  order_id   UUID REFERENCES orders(id),
  note       TEXT,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_wallet_txn_user ON wallet_transactions(user_id, created_at DESC);

-- ---- rider earnings & payouts (commission management) ---------------
CREATE TABLE rider_payouts (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rider_id     UUID NOT NULL REFERENCES riders(id),
  amount       NUMERIC(12,2) NOT NULL,                       -- NEGATIVE = rider owes cash (COD recovery)
  method       VARCHAR(30),                                  -- bank / khalti / esewa / cash
  account_ref  VARCHAR(100),
  status       payout_status NOT NULL DEFAULT 'requested',
  note         TEXT,
  requested_by UUID REFERENCES users(id),
  processed_by UUID REFERENCES users(id),
  reference    VARCHAR(100),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at TIMESTAMPTZ
);
CREATE INDEX idx_rider_payouts_rider ON rider_payouts(rider_id, status);

CREATE TABLE rider_earnings (                                -- ledger, one row per delivered order
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rider_id       UUID NOT NULL REFERENCES riders(id),
  order_id       UUID NOT NULL REFERENCES orders(id),
  base_fee       NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (base_fee >= 0),
  distance_bonus NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (distance_bonus >= 0),
  tip_amount     NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (tip_amount >= 0),
  adjustment     NUMERIC(12,2) NOT NULL DEFAULT 0,           -- may be negative (deduction)
  total_amount   NUMERIC(12,2) GENERATED ALWAYS AS
                 (base_fee + distance_bonus + tip_amount + adjustment) STORED,
  status         earning_status NOT NULL DEFAULT 'pending',
  payout_id      UUID REFERENCES rider_payouts(id),          -- set when included in a payout
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (order_id)                                          -- one earning per order
);
CREATE INDEX idx_rider_earnings_rider  ON rider_earnings(rider_id, status);
CREATE INDEX idx_rider_earnings_payout ON rider_earnings(payout_id) WHERE payout_id IS NOT NULL;

-- ---- store settlements (delivered orders -> payout batches) ----------
CREATE TABLE store_payouts (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id          UUID NOT NULL REFERENCES stores(id),
  period_start      DATE,
  period_end        DATE,
  gross_amount      NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (gross_amount >= 0),
  commission_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (commission_amount >= 0),
  refund_amount     NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (refund_amount >= 0),
  adjustment        NUMERIC(12,2) NOT NULL DEFAULT 0,
  net_amount        NUMERIC(12,2) NOT NULL DEFAULT 0,
  status            settlement_status NOT NULL DEFAULT 'pending',
  reference         VARCHAR(100),
  processed_by      UUID REFERENCES users(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at      TIMESTAMPTZ,
  CONSTRAINT chk_payout_net
    CHECK (net_amount = gross_amount - commission_amount - refund_amount + adjustment),
  CONSTRAINT chk_payout_period CHECK (period_end IS NULL OR period_start IS NULL OR period_end >= period_start)
);
CREATE INDEX idx_store_payouts_store ON store_payouts(store_id, status);

CREATE TABLE store_payout_items (                            -- which orders went into a payout
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payout_id         UUID NOT NULL REFERENCES store_payouts(id) ON DELETE CASCADE,
  order_id          UUID NOT NULL REFERENCES orders(id),
  gross_amount      NUMERIC(12,2) NOT NULL,
  commission_amount NUMERIC(12,2) NOT NULL CHECK (commission_amount >= 0),
  net_amount        NUMERIC(12,2) NOT NULL,
  CONSTRAINT chk_item_net CHECK (net_amount = gross_amount - commission_amount),
  UNIQUE (order_id)                                          -- an order is settled exactly once
);
CREATE INDEX idx_store_payout_items_payout ON store_payout_items(payout_id);

CREATE TABLE offer_redemptions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  offer_id        UUID NOT NULL REFERENCES offers(id),
  customer_id     UUID NOT NULL REFERENCES users(id),
  order_id        UUID NOT NULL REFERENCES orders(id),
  discount_amount NUMERIC(12,2) NOT NULL CHECK (discount_amount >= 0),
  released_at     TIMESTAMPTZ,                               -- set when the order is cancelled -> usage given back
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (offer_id, order_id)
);
CREATE INDEX idx_redemptions_user ON offer_redemptions(offer_id, customer_id) WHERE released_at IS NULL;

CREATE TABLE return_requests (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id     UUID NOT NULL REFERENCES orders(id),
  customer_id  UUID NOT NULL REFERENCES users(id),
  status       return_status NOT NULL DEFAULT 'requested',
  reason       return_reason NOT NULL,
  description  TEXT,
  resolution   resolution_type NOT NULL DEFAULT 'refund',
  reviewed_by  UUID REFERENCES users(id),
  reviewed_at  TIMESTAMPTZ,
  review_note  TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_returns_order  ON return_requests(order_id);
CREATE INDEX idx_returns_status ON return_requests(status);

CREATE TABLE return_request_items (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  return_request_id UUID NOT NULL REFERENCES return_requests(id) ON DELETE CASCADE,
  order_item_id     UUID NOT NULL REFERENCES order_items(id),
  quantity          NUMERIC(10,3) NOT NULL CHECK (quantity > 0),
  UNIQUE (return_request_id, order_item_id)
);

CREATE TABLE return_request_photos (                         -- evidence (spoiled/damaged produce)
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  return_request_id UUID NOT NULL REFERENCES return_requests(id) ON DELETE CASCADE,
  file_key          TEXT NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE refunds (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id          UUID NOT NULL REFERENCES orders(id),
  payment_id        UUID REFERENCES payments(id),
  return_request_id UUID REFERENCES return_requests(id),
  amount            NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  status            refund_status NOT NULL DEFAULT 'pending',
  provider_ref      VARCHAR(100),
  reason            TEXT,
  processed_by      UUID REFERENCES users(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at      TIMESTAMPTZ
);
CREATE INDEX idx_refunds_order ON refunds(order_id);

-- =====================================================================
-- 10. REVIEWS, NOTIFICATIONS, AUDIT
-- =====================================================================
CREATE TABLE reviews (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id      UUID NOT NULL UNIQUE REFERENCES orders(id),
  customer_id   UUID NOT NULL REFERENCES users(id),
  store_rating  SMALLINT CHECK (store_rating BETWEEN 1 AND 5),
  rider_rating  SMALLINT CHECK (rider_rating BETWEEN 1 AND 5),
  comment       TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE notifications (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       VARCHAR(50) NOT NULL,
  title      VARCHAR(200) NOT NULL,
  body       TEXT,
  template_key VARCHAR(80),                                  -- v5: i18n key + params so the list re-renders when the user switches language
  params     JSONB NOT NULL DEFAULT '{}',
  channel    VARCHAR(20) NOT NULL DEFAULT 'in_app' CHECK (channel IN ('in_app','push','sms','email')),
  data       JSONB NOT NULL DEFAULT '{}',
  sent_at    TIMESTAMPTZ,
  read_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_notifications_user   ON notifications(user_id, created_at DESC);
CREATE INDEX idx_notifications_unread ON notifications(user_id) WHERE read_at IS NULL;

CREATE TABLE audit_logs (                                    -- append-only: who did what
  id            BIGSERIAL PRIMARY KEY,
  actor_user_id UUID REFERENCES users(id),
  action        VARCHAR(60) NOT NULL,                        -- e.g. 'store.approve', 'rider.kyc_approve'
  entity_type   VARCHAR(40) NOT NULL,
  entity_id     UUID,
  old_data      JSONB,
  new_data      JSONB,
  ip_address    INET,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_audit_entity ON audit_logs(entity_type, entity_id, created_at DESC);
CREATE INDEX idx_audit_actor  ON audit_logs(actor_user_id, created_at DESC);

-- Admin-console "platform settings" (Phase 6). The DB itself reads weight_tolerance_pct.
CREATE TABLE platform_settings (
  key         VARCHAR(80) PRIMARY KEY,
  value       JSONB NOT NULL,
  description TEXT,
  updated_by  UUID REFERENCES users(id),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Home-screen carousel, admin-managed, bilingual.
CREATE TABLE banners (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title_en    VARCHAR(150) NOT NULL,
  title_ne    VARCHAR(150) NOT NULL,
  image_url   TEXT NOT NULL,
  link_type   VARCHAR(20) NOT NULL DEFAULT 'none' CHECK (link_type IN ('none','product','category','store','offer','url')),
  link_target TEXT,
  sort_order  INT NOT NULL DEFAULT 0,
  starts_at   TIMESTAMPTZ,
  ends_at     TIMESTAMPTZ,
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_by  UUID REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_banner_dates CHECK (ends_at IS NULL OR starts_at IS NULL OR ends_at > starts_at)
);
CREATE INDEX idx_banners_active ON banners(sort_order) WHERE is_active;

-- =====================================================================
-- 11. VIEWS
-- =====================================================================
-- What can be sold right now (only active products / variants are exposed).
CREATE VIEW v_variant_stock AS
SELECT pv.id                                         AS variant_id,
       pv.product_id,
       i.quantity_on_hand,
       i.reserved_qty,
       (i.quantity_on_hand - i.reserved_qty)         AS available_base_qty,
       -- how many sold-units can still be ordered, rounded down to qty_step
       floor(((i.quantity_on_hand - i.reserved_qty) / pv.base_qty) / pv.qty_step) * pv.qty_step
                                                     AS available_units
  FROM product_variants pv
  JOIN products  p ON p.id = pv.product_id
  JOIN inventory i ON i.product_id = pv.product_id
 WHERE pv.is_active
   AND p.is_active
   AND p.deleted_at IS NULL;

-- Per-order settlement snapshot (v5: the store's money EXCLUDES delivery fee and tax).
CREATE VIEW v_order_settlement AS
SELECT o.id                                              AS order_id,
       o.store_id,
       o.store_gross_amount,
       o.commission_amount,
       o.store_net_amount,
       o.total                                           AS customer_total,
       o.delivery_fee,
       o.delivery_discount,
       o.rider_fee,
       (o.delivery_fee - o.delivery_discount - o.rider_fee) AS delivery_margin,
       o.delivered_at,
       (i.order_id IS NOT NULL)                          AS is_settled
  FROM orders o
  LEFT JOIN store_payout_items i ON i.order_id = o.id
 WHERE o.status = 'delivered';

-- Rider money position. net_payable = unpaid earnings - COD cash still held.
CREATE VIEW v_rider_balance AS
SELECT r.id                                                    AS rider_id,
       COALESCE(e.unpaid, 0)                                   AS earnings_unpaid,
       COALESCE(c.collected, 0)                                AS cod_collected,
       COALESCE(m.remitted, 0)                                 AS cod_remitted,
       COALESCE(c.collected, 0) - COALESCE(m.remitted, 0)      AS cod_outstanding,
       COALESCE(e.unpaid, 0) - (COALESCE(c.collected, 0) - COALESCE(m.remitted, 0)) AS net_payable
  FROM riders r
  LEFT JOIN (SELECT rider_id, SUM(total_amount) AS unpaid
               FROM rider_earnings WHERE status IN ('pending','approved') GROUP BY rider_id) e ON e.rider_id = r.id
  LEFT JOIN (SELECT collected_by_rider AS rider_id, SUM(amount) AS collected
               FROM payments WHERE method = 'cod' AND status IN ('paid','partially_refunded','refunded')
                AND collected_by_rider IS NOT NULL GROUP BY collected_by_rider) c ON c.rider_id = r.id
  LEFT JOIN (SELECT rider_id, SUM(-amount) AS remitted
               FROM rider_payouts WHERE amount < 0 AND status = 'paid' GROUP BY rider_id) m ON m.rider_id = r.id;

-- COD cash collected per rider per local day ("COD amount due per day" in the rider app).
CREATE VIEW v_rider_cod_daily AS
SELECT collected_by_rider                                   AS rider_id,
       (paid_at AT TIME ZONE 'Asia/Kathmandu')::date        AS day,
       count(*)                                             AS orders,
       SUM(amount)                                          AS cod_collected
  FROM payments
 WHERE method = 'cod' AND status IN ('paid','partially_refunded','refunded') AND collected_by_rider IS NOT NULL
 GROUP BY collected_by_rider, (paid_at AT TIME ZONE 'Asia/Kathmandu')::date;

-- Nightly reconciliation: must return ZERO rows (stock vs the ledger that is supposed to explain it).
CREATE VIEW v_inventory_drift AS
SELECT i.product_id, i.quantity_on_hand, i.reserved_qty,
       COALESCE(m.on_hand, 0)  AS ledger_on_hand,
       COALESCE(m.reserved, 0) AS ledger_reserved
  FROM inventory i
  LEFT JOIN (SELECT product_id,
                    SUM(qty_change) FILTER (WHERE reason NOT IN ('reservation','reservation_release')) AS on_hand,
                    SUM(qty_change) FILTER (WHERE reason IN ('reservation','reservation_release'))     AS reserved
               FROM inventory_movements GROUP BY product_id) m ON m.product_id = i.product_id
 WHERE i.quantity_on_hand <> COALESCE(m.on_hand, 0) OR i.reserved_qty <> COALESCE(m.reserved, 0);

-- =====================================================================
-- 12. TRIGGERS  (rules the DB enforces even if app code has a bug)
-- =====================================================================

-- 12.1 updated_at -----------------------------------------------------
CREATE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END;
$$ LANGUAGE plpgsql;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['users','addresses','stores','delivery_zones','riders','products',
                           'product_variants','inventory','offers','carts','orders','return_requests']
  LOOP
    EXECUTE format('CREATE TRIGGER trg_%1$s_updated BEFORE UPDATE ON %1$I
                    FOR EACH ROW EXECUTE FUNCTION set_updated_at()', t);
  END LOOP;
END $$;

-- 12.2 append-only / no-delete tables --------------------------------
CREATE FUNCTION prevent_modification() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_audit_append_only BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION prevent_modification();
CREATE TRIGGER trg_invmov_append_only BEFORE UPDATE OR DELETE ON inventory_movements
  FOR EACH ROW EXECUTE FUNCTION prevent_modification();
CREATE TRIGGER trg_osh_append_only BEFORE UPDATE OR DELETE ON order_status_history
  FOR EACH ROW EXECUTE FUNCTION prevent_modification();
CREATE TRIGGER trg_rlh_append_only BEFORE UPDATE OR DELETE ON rider_location_history
  FOR EACH ROW EXECUTE FUNCTION prevent_modification();
CREATE TRIGGER trg_wallettxn_append_only BEFORE UPDATE OR DELETE ON wallet_transactions
  FOR EACH ROW EXECUTE FUNCTION prevent_modification();

CREATE FUNCTION prevent_delete() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION '% rows cannot be deleted (cancel/void instead)', TG_TABLE_NAME; END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_orders_no_delete   BEFORE DELETE ON orders   FOR EACH ROW EXECUTE FUNCTION prevent_delete();
CREATE TRIGGER trg_payments_no_delete BEFORE DELETE ON payments FOR EACH ROW EXECUTE FUNCTION prevent_delete();
CREATE TRIGGER trg_refunds_no_delete  BEFORE DELETE ON refunds  FOR EACH ROW EXECUTE FUNCTION prevent_delete();

-- 12.3 roles: references must point at the right kind of user ---------
CREATE FUNCTION assert_user_role() RETURNS trigger AS $$
DECLARE
  col  TEXT      := TG_ARGV[0];
  want user_role := TG_ARGV[1]::user_role;
  uid  UUID      := (to_jsonb(NEW) ->> TG_ARGV[0])::uuid;
  got  user_role;
BEGIN
  IF uid IS NULL THEN RETURN NEW; END IF;
  SELECT role INTO got FROM users WHERE id = uid;
  IF got IS DISTINCT FROM want THEN
    RAISE EXCEPTION '%.% must reference a % user', TG_TABLE_NAME, col, want;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_stores_owner_role      BEFORE INSERT OR UPDATE OF owner_id    ON stores
  FOR EACH ROW EXECUTE FUNCTION assert_user_role('owner_id','store_owner');
CREATE TRIGGER trg_store_staff_role       BEFORE INSERT OR UPDATE OF user_id     ON store_staff
  FOR EACH ROW EXECUTE FUNCTION assert_user_role('user_id','store_staff');
CREATE TRIGGER trg_riders_role            BEFORE INSERT OR UPDATE OF user_id     ON riders
  FOR EACH ROW EXECUTE FUNCTION assert_user_role('user_id','rider');
CREATE TRIGGER trg_carts_role             BEFORE INSERT OR UPDATE OF customer_id ON carts
  FOR EACH ROW EXECUTE FUNCTION assert_user_role('customer_id','customer');
CREATE TRIGGER trg_orders_customer_role   BEFORE INSERT OR UPDATE OF customer_id ON orders
  FOR EACH ROW EXECUTE FUNCTION assert_user_role('customer_id','customer');
CREATE TRIGGER trg_returns_customer_role  BEFORE INSERT OR UPDATE OF customer_id ON return_requests
  FOR EACH ROW EXECUTE FUNCTION assert_user_role('customer_id','customer');
CREATE TRIGGER trg_reviews_customer_role  BEFORE INSERT OR UPDATE OF customer_id ON reviews
  FOR EACH ROW EXECUTE FUNCTION assert_user_role('customer_id','customer');
CREATE TRIGGER trg_redeem_customer_role   BEFORE INSERT OR UPDATE OF customer_id ON offer_redemptions
  FOR EACH ROW EXECUTE FUNCTION assert_user_role('customer_id','customer');

CREATE FUNCTION users_role_immutable() RETURNS trigger AS $$
BEGIN
  IF NEW.role <> OLD.role THEN RAISE EXCEPTION 'user role cannot be changed'; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_users_role_immutable BEFORE UPDATE OF role ON users
  FOR EACH ROW EXECUTE FUNCTION users_role_immutable();

-- 12.4 stock: inventory row auto-created, changed only via the ledger -
CREATE FUNCTION create_inventory_row() RETURNS trigger AS $$
BEGIN
  INSERT INTO inventory(product_id) VALUES (NEW.id);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;
CREATE TRIGGER trg_products_inventory AFTER INSERT ON products
  FOR EACH ROW EXECUTE FUNCTION create_inventory_row();

CREATE FUNCTION apply_inventory_movement() RETURNS trigger AS $$
BEGIN
  IF NEW.reason IN ('reservation','reservation_release') THEN
    UPDATE inventory SET reserved_qty = reserved_qty + NEW.qty_change
     WHERE product_id = NEW.product_id;
  ELSE
    UPDATE inventory SET quantity_on_hand = quantity_on_hand + NEW.qty_change
     WHERE product_id = NEW.product_id;
  END IF;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no inventory row for product %', NEW.product_id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;
CREATE TRIGGER trg_invmov_apply AFTER INSERT ON inventory_movements
  FOR EACH ROW EXECUTE FUNCTION apply_inventory_movement();

-- 12.5 wallet: apply ledger entry, never allow a negative balance -----
CREATE FUNCTION apply_wallet_txn() RETURNS trigger AS $$
DECLARE bal NUMERIC(12,2);
BEGIN
  INSERT INTO wallets(user_id) VALUES (NEW.user_id) ON CONFLICT (user_id) DO NOTHING;
  UPDATE wallets SET balance = balance + NEW.amount, updated_at = now()
   WHERE user_id = NEW.user_id
  RETURNING balance INTO bal;
  IF bal < 0 THEN
    RAISE EXCEPTION 'wallet balance cannot go negative (user %)', NEW.user_id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;
CREATE TRIGGER trg_wallet_txn_apply AFTER INSERT ON wallet_transactions
  FOR EACH ROW EXECUTE FUNCTION apply_wallet_txn();

-- 12.6 cross-store safety: an item must belong to the cart/order's store
CREATE FUNCTION guard_item_store() RETURNS trigger AS $$
DECLARE v_store UUID; t_store UUID;
BEGIN
  SELECT p.store_id INTO v_store
    FROM product_variants pv JOIN products p ON p.id = pv.product_id
   WHERE pv.id = NEW.variant_id;
  IF TG_TABLE_NAME = 'cart_items' THEN
    SELECT store_id INTO t_store FROM carts  WHERE id = NEW.cart_id;
  ELSE
    SELECT store_id INTO t_store FROM orders WHERE id = NEW.order_id;
  END IF;
  IF v_store IS DISTINCT FROM t_store THEN
    RAISE EXCEPTION 'variant % belongs to a different store', NEW.variant_id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_cart_items_store  BEFORE INSERT OR UPDATE OF variant_id ON cart_items
  FOR EACH ROW EXECUTE FUNCTION guard_item_store();
CREATE TRIGGER trg_order_items_store BEFORE INSERT OR UPDATE OF variant_id ON order_items
  FOR EACH ROW EXECUTE FUNCTION guard_item_store();

-- 12.7 order state machine + automatic timestamps + settlement snapshot
CREATE FUNCTION enforce_order_transition() RETURNS trigger AS $$
DECLARE
  v_rate        NUMERIC(5,2);
  v_rider_rate  NUMERIC(5,2);
  v_bonus       NUMERIC(12,2);
  v_store_disc  NUMERIC(12,2);
  v_goods       NUMERIC(12,2);
  v_kyc         kyc_status;
BEGIN
  IF NEW.status = OLD.status THEN RETURN NEW; END IF;
  IF NOT (
    (OLD.status = 'pending'          AND NEW.status IN ('accepted','rejected','cancelled')) OR
    (OLD.status = 'accepted'         AND NEW.status IN ('preparing','cancelled')) OR
    (OLD.status = 'preparing'        AND NEW.status IN ('ready_for_pickup','cancelled')) OR
    (OLD.status = 'ready_for_pickup' AND NEW.status IN ('rider_assigned','cancelled')) OR
    (OLD.status = 'rider_assigned'   AND NEW.status IN ('picked_up','ready_for_pickup','cancelled')) OR
    (OLD.status = 'picked_up'        AND NEW.status IN ('delivered','cancelled'))   -- cancelled = failed delivery
  ) THEN
    RAISE EXCEPTION 'Invalid order transition: % -> %', OLD.status, NEW.status;
  END IF;

  -- v5 guards ------------------------------------------------------
  IF OLD.status = 'pending' AND NEW.status = 'accepted'
     AND NEW.payment_method <> 'cod' AND NEW.payment_status <> 'paid' THEN
    RAISE EXCEPTION 'online payment is not confirmed yet';
  END IF;
  IF OLD.status = 'preparing' AND NEW.status = 'ready_for_pickup'
     AND EXISTS (SELECT 1 FROM order_items WHERE order_id = NEW.id AND quantity_fulfilled IS NULL) THEN
    RAISE EXCEPTION 'confirm/weigh every item (quantity_fulfilled) before marking the order ready';
  END IF;
  IF NEW.status = 'rider_assigned' THEN
    SELECT r.kyc_status INTO v_kyc FROM riders r WHERE r.id = NEW.rider_id;
    IF v_kyc IS DISTINCT FROM 'approved' THEN RAISE EXCEPTION 'rider is not KYC-approved'; END IF;
  END IF;
  IF OLD.status = 'rider_assigned' AND NEW.status = 'ready_for_pickup' THEN
    NEW.rider_id := NULL;                                  -- rider dropped the job
  END IF;
  IF NEW.status = 'delivered' AND NEW.delivery_code_hash IS NOT NULL AND NEW.delivery_verified_at IS NULL THEN
    RAISE EXCEPTION 'handover code has not been verified';
  END IF;

  CASE NEW.status
    WHEN 'accepted'         THEN NEW.accepted_at  := COALESCE(NEW.accepted_at,  now());
    WHEN 'ready_for_pickup' THEN NEW.ready_at     := COALESCE(NEW.ready_at,     now());
    WHEN 'picked_up'        THEN NEW.picked_up_at := COALESCE(NEW.picked_up_at, now());
    WHEN 'delivered'        THEN NEW.delivered_at := COALESCE(NEW.delivered_at, now());
    WHEN 'cancelled'        THEN NEW.cancelled_at := COALESCE(NEW.cancelled_at, now());
    WHEN 'rejected'         THEN NEW.cancelled_at := COALESCE(NEW.cancelled_at, now());
    ELSE NULL;
  END CASE;

  -- settle the money at delivery (snapshots survive later rate changes) ----
  IF NEW.status = 'delivered' THEN
    IF NEW.payment_method = 'cod' THEN NEW.payment_status := 'paid'; END IF;   -- cash taken at the door
    SELECT s.commission_rate INTO v_rate FROM stores s WHERE s.id = NEW.store_id;
    v_store_disc := CASE WHEN NEW.offer_funded_by = 'platform' THEN 0 ELSE NEW.discount_total END;
    v_goods      := GREATEST(NEW.subtotal - v_store_disc, 0);
    NEW.commission_rate    := COALESCE(v_rate, 0);
    NEW.commission_amount  := round(v_goods * COALESCE(v_rate, 0) / 100, 2);
    NEW.store_gross_amount := v_goods + NEW.packaging_fee;           -- delivery fee & tax are NOT the store's money
    NEW.store_net_amount   := NEW.store_gross_amount - NEW.commission_amount;
    IF NEW.rider_id IS NOT NULL THEN
      SELECT r.rider_commission_rate, r.per_delivery_bonus INTO v_rider_rate, v_bonus
        FROM riders r WHERE r.id = NEW.rider_id;
      -- GROSS fee: a free-delivery promotion is the platform's cost, not the rider's
      NEW.rider_fee := round(NEW.delivery_fee * COALESCE(v_rider_rate, 100) / 100, 2) + COALESCE(v_bonus, 0);
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_orders_transition BEFORE UPDATE OF status ON orders
  FOR EACH ROW EXECUTE FUNCTION enforce_order_transition();

-- (v5) rider earning / COD payment / stock / refunds on status change: see order_status_effects() in section 12.12

-- Paid rider earnings are frozen.
CREATE FUNCTION guard_earning_immutable() RETURNS trigger AS $$
BEGIN
  IF OLD.status = 'paid' AND (
       NEW.status         <> 'paid'
    OR NEW.rider_id       <> OLD.rider_id
    OR NEW.order_id       <> OLD.order_id
    OR NEW.base_fee       <> OLD.base_fee
    OR NEW.distance_bonus <> OLD.distance_bonus
    OR NEW.tip_amount     <> OLD.tip_amount
    OR NEW.adjustment     <> OLD.adjustment
    OR NEW.payout_id IS DISTINCT FROM OLD.payout_id) THEN
    RAISE EXCEPTION 'paid rider earnings are immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_rider_earning_immutable BEFORE UPDATE ON rider_earnings
  FOR EACH ROW EXECUTE FUNCTION guard_earning_immutable();

-- Backend sets the actor per transaction:  SELECT set_config('app.user_id', '<uuid>', true);
CREATE FUNCTION log_order_status() RETURNS trigger AS $$
DECLARE actor UUID := NULLIF(current_setting('app.user_id', true), '')::uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO order_status_history(order_id, from_status, to_status, changed_by)
    VALUES (NEW.id, NULL, NEW.status, actor);
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO order_status_history(order_id, from_status, to_status, changed_by)
    VALUES (NEW.id, OLD.status, NEW.status, actor);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_orders_log_status AFTER INSERT OR UPDATE OF status ON orders
  FOR EACH ROW EXECUTE FUNCTION log_order_status();

-- 12.8 order money: total derived, validated at COMMIT ----------------
-- New orders must start as 'pending'; total is always recomputed from its parts.
CREATE FUNCTION orders_derive_total() RETURNS trigger AS $$
DECLARE q RECORD; st stores%ROWTYPE; cu users%ROWTYPE;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' THEN RAISE EXCEPTION 'new orders must start as pending'; END IF;
    -- who / where -----------------------------------------------------
    SELECT * INTO cu FROM users WHERE id = NEW.customer_id;
    IF cu.status <> 'active' OR cu.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'customer account is not active';
    END IF;
    SELECT * INTO st FROM stores WHERE id = NEW.store_id;
    IF NEW.scheduled_for IS NULL THEN
      IF NOT store_is_open_now(NEW.store_id) THEN RAISE EXCEPTION 'store is closed right now'; END IF;
    ELSE
      IF NEW.scheduled_for <= now() THEN RAISE EXCEPTION 'scheduled_for must be in the future'; END IF;
      IF st.status <> 'approved' OR st.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'store is not available'; END IF;
    END IF;
    -- delivery: fee + distance are computed by the DB, never trusted from the client
    SELECT * INTO q FROM delivery_quote(NEW.store_id, NEW.delivery_location);
    IF NOT q.serviceable THEN RAISE EXCEPTION 'delivery not available (%)', q.reason; END IF;
    NEW.delivery_fee        := q.fee;
    NEW.delivery_distance_m := round(q.distance_m)::int;
    IF NEW.offer_id IS NOT NULL THEN
      SELECT funded_by INTO NEW.offer_funded_by FROM offers WHERE id = NEW.offer_id;
    END IF;
  END IF;
  NEW.total := NEW.subtotal - NEW.discount_total + NEW.delivery_fee
               - NEW.delivery_discount + NEW.tax_total + NEW.packaging_fee;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_orders_derive_total BEFORE INSERT OR UPDATE ON orders
  FOR EACH ROW EXECUTE FUNCTION orders_derive_total();

-- Items are inserted AFTER the order row, so totals are checked once, at COMMIT.
CREATE FUNCTION orders_validate_money() RETURNS trigger AS $$
DECLARE o orders%ROWTYPE; s stores%ROWTYPE; q RECORD; f offers%ROWTYPE; max_d NUMERIC;
BEGIN
  SELECT * INTO o FROM orders WHERE id = NEW.id;      -- re-read: validate the FINAL state
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM order_items WHERE order_id = o.id) THEN
    RAISE EXCEPTION 'order % has no items', o.id;
  END IF;
  IF o.discount_total    > o.subtotal     THEN RAISE EXCEPTION 'order %: discount exceeds subtotal', o.id; END IF;
  IF o.delivery_discount > o.delivery_fee THEN RAISE EXCEPTION 'order %: delivery discount exceeds fee', o.id; END IF;
  IF o.total < 0                          THEN RAISE EXCEPTION 'order %: negative total', o.id; END IF;

  IF TG_OP = 'INSERT' THEN
    SELECT * INTO s FROM stores WHERE id = o.store_id;
    SELECT * INTO q FROM delivery_quote(o.store_id, o.delivery_location);
    IF o.subtotal < COALESCE(q.min_order, 0) THEN
      RAISE EXCEPTION 'order %: minimum order is %', o.id, q.min_order;
    END IF;
    IF o.offer_id IS NOT NULL THEN
      SELECT * INTO f FROM offers WHERE id = o.offer_id;
      IF f.scope = 'store' AND f.store_id <> o.store_id THEN RAISE EXCEPTION 'offer belongs to another store'; END IF;
      IF o.subtotal < f.min_order_amount THEN RAISE EXCEPTION 'order below the offer minimum (%)', f.min_order_amount; END IF;
    END IF;
    IF o.discount_total > 0 THEN
      IF o.offer_id IS NULL THEN RAISE EXCEPTION 'discount without an offer'; END IF;
      IF NOT EXISTS (SELECT 1 FROM offer_redemptions r
                      WHERE r.order_id = o.id AND r.released_at IS NULL AND r.discount_amount = o.discount_total) THEN
        RAISE EXCEPTION 'discount must match a redeemed offer';
      END IF;
      max_d := CASE f.discount_type
                 WHEN 'percentage'   THEN LEAST(round(o.subtotal * f.discount_value / 100, 2),
                                                COALESCE(f.max_discount_amount, 1e12))
                 WHEN 'fixed_amount' THEN f.discount_value
                 ELSE 0 END;
      IF o.discount_total > max_d THEN RAISE EXCEPTION 'discount % exceeds what the offer allows (%)', o.discount_total, max_d; END IF;
    END IF;
    IF o.delivery_discount > 0 THEN
      IF NOT ( o.delivery_discount = o.delivery_fee AND (
                 (s.free_delivery_above IS NOT NULL AND o.subtotal >= s.free_delivery_above)
              OR EXISTS (SELECT 1 FROM offers x WHERE x.id = o.offer_id AND x.discount_type = 'free_delivery') ) ) THEN
        RAISE EXCEPTION 'delivery discount is not justified';
      END IF;
    END IF;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE CONSTRAINT TRIGGER trg_orders_validate_money AFTER INSERT OR UPDATE ON orders
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION orders_validate_money();

-- Keep orders.subtotal in sync with order_items. Statement-level + transition tables:
-- a multi-row INSERT of all items recalculates ONCE, after every row exists.
CREATE FUNCTION recalc_order_subtotals(p_ids UUID[]) RETURNS void AS $$
  -- discount_total is clamped: a coupon can never exceed the (re-weighed) goods value
  UPDATE orders o
     SET subtotal       = s.sub,
         discount_total = LEAST(o.discount_total, s.sub)
    FROM (SELECT o2.id, COALESCE(SUM(oi.line_total), 0) AS sub
            FROM orders o2
            LEFT JOIN order_items oi ON oi.order_id = o2.id
           WHERE o2.id = ANY(p_ids)
           GROUP BY o2.id) s
   WHERE o.id = s.id
     AND (o.subtotal IS DISTINCT FROM s.sub OR o.discount_total > s.sub);
$$ LANGUAGE sql;

CREATE FUNCTION items_sync_ins() RETURNS trigger AS $$
BEGIN PERFORM recalc_order_subtotals(ARRAY(SELECT DISTINCT order_id FROM new_items)); RETURN NULL; END;
$$ LANGUAGE plpgsql;
CREATE FUNCTION items_sync_upd() RETURNS trigger AS $$
BEGIN
  PERFORM recalc_order_subtotals(ARRAY(SELECT order_id FROM new_items UNION SELECT order_id FROM old_items));
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE FUNCTION items_sync_del() RETURNS trigger AS $$
BEGIN PERFORM recalc_order_subtotals(ARRAY(SELECT DISTINCT order_id FROM old_items)); RETURN NULL; END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_items_sync_ins AFTER INSERT ON order_items
  REFERENCING NEW TABLE AS new_items FOR EACH STATEMENT EXECUTE FUNCTION items_sync_ins();
CREATE TRIGGER trg_items_sync_upd AFTER UPDATE ON order_items
  REFERENCING OLD TABLE AS old_items NEW TABLE AS new_items FOR EACH STATEMENT EXECUTE FUNCTION items_sync_upd();
CREATE TRIGGER trg_items_sync_del AFTER DELETE ON order_items
  REFERENCING OLD TABLE AS old_items FOR EACH STATEMENT EXECUTE FUNCTION items_sync_del();

-- Items are frozen once the order is packed (ready) or beyond.
CREATE FUNCTION guard_order_items() RETURNS trigger AS $$
DECLARE st order_status;
BEGIN
  SELECT status INTO st FROM orders WHERE id = COALESCE(NEW.order_id, OLD.order_id);
  IF st IN ('ready_for_pickup','rider_assigned','picked_up','delivered','cancelled','rejected') THEN
    RAISE EXCEPTION 'order items are locked once the order is %', st;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_order_items_lock BEFORE INSERT OR UPDATE OR DELETE ON order_items
  FOR EACH ROW EXECUTE FUNCTION guard_order_items();

-- 12.9 offers ---------------------------------------------------------
-- platform offers: admin only. store offers: that store's owner (or admin).
CREATE FUNCTION guard_offer_creator() RETURNS trigger AS $$
DECLARE r user_role; a user_role;
BEGIN
  SELECT role INTO r FROM users WHERE id = NEW.created_by;
  IF NEW.scope = 'platform' THEN
    IF r IS DISTINCT FROM 'admin' THEN RAISE EXCEPTION 'platform offers can only be created by an admin'; END IF;
  ELSIF r IS DISTINCT FROM 'admin' THEN
    IF NOT EXISTS (SELECT 1 FROM stores s WHERE s.id = NEW.store_id AND s.owner_id = NEW.created_by) THEN
      RAISE EXCEPTION 'store offers can only be created by the store owner or an admin';
    END IF;
    -- v5: a store owner's offer always starts pending; only an admin can approve it
    IF TG_OP = 'INSERT' THEN NEW.approval := 'pending'; NEW.approved_by := NULL; END IF;
  END IF;
  IF NEW.approval = 'approved' AND NEW.approved_by IS NOT NULL THEN
    SELECT role INTO a FROM users WHERE id = NEW.approved_by;
    IF a IS DISTINCT FROM 'admin' THEN RAISE EXCEPTION 'only an admin can approve offers'; END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.approval = 'approved' AND OLD.approval <> 'approved' AND NEW.approved_by IS NULL
     AND r IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'approving an offer requires approved_by (admin)';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_offers_creator BEFORE INSERT OR UPDATE OF scope, store_id, created_by, approval, approved_by ON offers
  FOR EACH ROW EXECUTE FUNCTION guard_offer_creator();

-- store offers may only target that store's own products
CREATE FUNCTION guard_offer_target() RETURNS trigger AS $$
DECLARE o offers%ROWTYPE; p_store UUID;
BEGIN
  IF NEW.product_id IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO o FROM offers WHERE id = NEW.offer_id;
  IF o.scope = 'store' THEN
    SELECT store_id INTO p_store FROM products WHERE id = NEW.product_id;
    IF p_store IS DISTINCT FROM o.store_id THEN
      RAISE EXCEPTION 'a store offer can only target its own products';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_offer_targets_store BEFORE INSERT OR UPDATE OF product_id ON offer_targets
  FOR EACH ROW EXECUTE FUNCTION guard_offer_target();

-- Redemption: validate window + usage limits under a row lock, then count it.
CREATE FUNCTION guard_offer_redemption() RETURNS trigger AS $$
DECLARE o offers%ROWTYPE; n INT;
BEGIN
  SELECT * INTO o FROM offers WHERE id = NEW.offer_id FOR UPDATE;
  IF NOT FOUND OR NOT o.is_active OR o.approval <> 'approved'
     OR now() < o.starts_at OR now() > o.ends_at THEN
    RAISE EXCEPTION 'offer % is not redeemable', NEW.offer_id;
  END IF;
  IF o.usage_limit_total IS NOT NULL AND o.used_count >= o.usage_limit_total THEN
    RAISE EXCEPTION 'offer % has reached its usage limit', NEW.offer_id;
  END IF;
  IF o.usage_limit_per_user IS NOT NULL THEN
    SELECT count(*) INTO n FROM offer_redemptions
     WHERE offer_id = NEW.offer_id AND customer_id = NEW.customer_id AND released_at IS NULL;
    IF n >= o.usage_limit_per_user THEN
      RAISE EXCEPTION 'offer % already used the maximum times by this customer', NEW.offer_id;
    END IF;
  END IF;
  IF o.first_order_only AND EXISTS (
       SELECT 1 FROM orders WHERE customer_id = NEW.customer_id AND id <> NEW.order_id
          AND status NOT IN ('cancelled','rejected')) THEN
    RAISE EXCEPTION 'offer % is for first orders only', NEW.offer_id;
  END IF;
  UPDATE offers SET used_count = used_count + 1 WHERE id = NEW.offer_id;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_redemption_guard BEFORE INSERT ON offer_redemptions
  FOR EACH ROW EXECUTE FUNCTION guard_offer_redemption();

-- Give the usage back when a redemption is released (e.g., order cancelled).
CREATE FUNCTION release_offer_redemption() RETURNS trigger AS $$
BEGIN
  IF OLD.released_at IS NULL AND NEW.released_at IS NOT NULL THEN
    UPDATE offers SET used_count = used_count - 1 WHERE id = NEW.offer_id AND used_count > 0;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_redemption_release AFTER UPDATE OF released_at ON offer_redemptions
  FOR EACH ROW EXECUTE FUNCTION release_offer_redemption();

-- 12.10 returns, refunds, reviews -------------------------------------
-- A claim must be: for this order, order delivered, inside the item's claim window,
-- item refundable or returnable, and never more than was actually bought.
CREATE FUNCTION guard_return_item() RETURNS trigger AS $$
DECLARE rr return_requests%ROWTYPE; oi order_items%ROWTYPE; o orders%ROWTYPE; already NUMERIC;
BEGIN
  SELECT * INTO rr FROM return_requests WHERE id = NEW.return_request_id;
  SELECT * INTO oi FROM order_items     WHERE id = NEW.order_item_id;
  SELECT * INTO o  FROM orders          WHERE id = oi.order_id;
  IF oi.order_id <> rr.order_id THEN RAISE EXCEPTION 'item does not belong to this order'; END IF;
  IF o.status <> 'delivered'    THEN RAISE EXCEPTION 'only delivered orders can be claimed'; END IF;
  IF now() > o.delivered_at + make_interval(hours => oi.return_window_hours) THEN
    RAISE EXCEPTION 'claim window closed for item %', oi.product_name_en;
  END IF;
  IF NOT oi.is_refundable AND NOT oi.is_returnable THEN
    RAISE EXCEPTION 'item % is not eligible for return or refund', oi.product_name_en;
  END IF;
  SELECT COALESCE(SUM(x.quantity), 0) INTO already
    FROM return_request_items x JOIN return_requests r ON r.id = x.return_request_id
   WHERE x.order_item_id = NEW.order_item_id
     AND r.status NOT IN ('rejected','cancelled')
     AND x.id <> NEW.id;
  IF already + NEW.quantity > COALESCE(oi.quantity_fulfilled, oi.quantity) THEN
    RAISE EXCEPTION 'claimed quantity exceeds purchased quantity for %', oi.product_name_en;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_return_item_guard BEFORE INSERT OR UPDATE OF quantity ON return_request_items
  FOR EACH ROW EXECUTE FUNCTION guard_return_item();

-- Refunds can never exceed the order total (order row is locked to serialise concurrent refunds).
CREATE FUNCTION guard_refund_amount() RETURNS trigger AS $$
DECLARE cap NUMERIC; used NUMERIC; v_total NUMERIC;
BEGIN
  SELECT total INTO v_total FROM orders WHERE id = NEW.order_id FOR UPDATE;   -- serialise concurrent refunds
  SELECT COALESCE(SUM(amount), 0) INTO cap FROM payments
   WHERE order_id = NEW.order_id AND status IN ('paid','partially_refunded','refunded');
  cap := CASE WHEN cap > 0 THEN cap ELSE v_total END;                          -- v5: cap = what was actually paid
  SELECT COALESCE(SUM(amount), 0) INTO used FROM refunds
   WHERE order_id = NEW.order_id AND status <> 'failed';
  IF used + NEW.amount > cap THEN
    RAISE EXCEPTION 'refunds (%) would exceed the amount paid (%)', used + NEW.amount, cap;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_refund_guard BEFORE INSERT ON refunds
  FOR EACH ROW EXECUTE FUNCTION guard_refund_amount();

-- Only the customer of a delivered order can review it.
CREATE FUNCTION guard_review() RETURNS trigger AS $$
DECLARE o orders%ROWTYPE;
BEGIN
  SELECT * INTO o FROM orders WHERE id = NEW.order_id;
  IF o.customer_id <> NEW.customer_id THEN RAISE EXCEPTION 'review must be written by the order''s customer'; END IF;
  IF o.status <> 'delivered'          THEN RAISE EXCEPTION 'only delivered orders can be reviewed'; END IF;
  IF NEW.rider_rating IS NOT NULL AND o.rider_id IS NULL THEN RAISE EXCEPTION 'order had no rider to rate'; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_review_guard BEFORE INSERT ON reviews
  FOR EACH ROW EXECUTE FUNCTION guard_review();

-- =====================================================================
-- 12.11 (v5) helpers: settings, store hours, delivery quote, rider job list
-- =====================================================================
CREATE FUNCTION setting_num(p_key TEXT, p_default NUMERIC) RETURNS NUMERIC AS $$
  SELECT COALESCE((SELECT (value #>> '{}')::numeric FROM platform_settings WHERE key = p_key), p_default);
$$ LANGUAGE sql STABLE;

CREATE TRIGGER trg_platform_settings_updated BEFORE UPDATE ON platform_settings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Open = approved + switched on + (no hours configured OR inside today's hours, store local time).
-- Hours do not cross midnight (close_time > open_time is enforced).
CREATE FUNCTION store_is_open_now(p_store UUID) RETURNS BOOLEAN AS $$
DECLARE s stores%ROWTYPE; local_ts TIMESTAMP; dow SMALLINT;
BEGIN
  SELECT * INTO s FROM stores st WHERE st.id = p_store;
  IF NOT FOUND OR s.status <> 'approved' OR NOT s.is_open OR s.deleted_at IS NOT NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM store_hours h WHERE h.store_id = p_store) THEN RETURN true; END IF;
  local_ts := now() AT TIME ZONE s.timezone;
  dow := EXTRACT(dow FROM local_ts)::smallint;
  RETURN EXISTS (SELECT 1 FROM store_hours h
                  WHERE h.store_id = p_store AND h.day_of_week = dow
                    AND local_ts::time >= h.open_time AND local_ts::time < h.close_time);
END;
$$ LANGUAGE plpgsql STABLE;

-- Serviceability + fee + minimum order for a store and a customer point.
-- Active polygon zone wins; otherwise distance tiers; beyond max_delivery_distance_m = not serviceable.
-- (Distance is straight-line; road distance is a later upgrade.)
CREATE FUNCTION delivery_quote(p_store UUID, p_point GEOGRAPHY)
RETURNS TABLE (serviceable BOOLEAN, distance_m NUMERIC, fee NUMERIC, min_order NUMERIC, reason TEXT) AS $$
DECLARE s stores%ROWTYPE; d NUMERIC; v_fee NUMERIC; z RECORD;
BEGIN
  SELECT * INTO s FROM stores st WHERE st.id = p_store AND st.deleted_at IS NULL;
  IF NOT FOUND THEN
    RETURN QUERY SELECT false, NULL::numeric, NULL::numeric, NULL::numeric, 'store_not_found'::text; RETURN;
  END IF;
  d := ST_Distance(s.location, p_point)::numeric;
  IF d > s.max_delivery_distance_m THEN
    RETURN QUERY SELECT false, d, NULL::numeric, NULL::numeric, 'out_of_range'::text; RETURN;
  END IF;
  SELECT dz.fee AS zfee, dz.min_order_amount AS zmin INTO z
    FROM delivery_zones dz
   WHERE dz.store_id = p_store AND dz.is_active AND ST_Covers(dz.area, p_point)
   ORDER BY dz.fee LIMIT 1;
  IF FOUND THEN
    RETURN QUERY SELECT true, d, z.zfee, GREATEST(z.zmin, s.min_order_amount), NULL::text; RETURN;
  END IF;
  SELECT t.fee INTO v_fee FROM delivery_fee_tiers t
   WHERE t.store_id = p_store AND t.up_to_distance_m >= d ORDER BY t.up_to_distance_m LIMIT 1;
  IF v_fee IS NULL THEN
    RETURN QUERY SELECT false, d, NULL::numeric, NULL::numeric, 'no_fee_tier'::text; RETURN;
  END IF;
  RETURN QUERY SELECT true, d, v_fee, s.min_order_amount, NULL::text;
END;
$$ LANGUAGE plpgsql STABLE;

-- Rider app: "packages available for delivery" near the rider (pull model; the push model is rider_assignments).
CREATE FUNCTION available_orders_for_rider(p_rider UUID, p_radius_m INT DEFAULT 5000)
RETURNS TABLE (order_id UUID, order_number BIGINT, store_id UUID, store_name_en VARCHAR, store_name_ne VARCHAR,
               pickup_distance_m NUMERIC, delivery_distance_m INT, rider_fee_estimate NUMERIC,
               order_total NUMERIC, pay_method payment_method) AS $$
  SELECT o.id, o.order_number, o.store_id, s.name_en, s.name_ne,
         ST_Distance(r.current_location, s.location)::numeric,
         o.delivery_distance_m,
         round(o.delivery_fee * r.rider_commission_rate / 100, 2) + r.per_delivery_bonus,
         o.total, o.payment_method
    FROM riders r
    JOIN orders o ON o.status = 'ready_for_pickup' AND o.rider_id IS NULL
    JOIN stores s ON s.id = o.store_id
   WHERE r.id = p_rider AND r.kyc_status = 'approved' AND r.status = 'online' AND r.current_location IS NOT NULL
     AND ST_DWithin(r.current_location, s.location, p_radius_m)
   ORDER BY ST_Distance(r.current_location, s.location);
$$ LANGUAGE sql STABLE;

-- =====================================================================
-- 12.12 (v5) order items: DB fills snapshots, validates rules, reserves stock
-- =====================================================================
CREATE FUNCTION fill_order_item() RETURNS trigger AS $$
DECLARE v product_variants%ROWTYPE; p products%ROWTYPE; o orders%ROWTYPE; tol NUMERIC;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT * INTO v FROM product_variants WHERE id = NEW.variant_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'variant % not found', NEW.variant_id; END IF;
    SELECT * INTO p FROM products WHERE id = v.product_id;
    IF NOT v.is_active OR NOT p.is_active OR p.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION '% is not available', p.name_en;
    END IF;
    IF NEW.quantity < v.min_order_qty THEN
      RAISE EXCEPTION 'minimum order for % is % %', p.name_en, v.min_order_qty, v.unit;
    END IF;
    IF v.max_order_qty IS NOT NULL AND NEW.quantity > v.max_order_qty THEN
      RAISE EXCEPTION 'maximum order for % is % %', p.name_en, v.max_order_qty, v.unit;
    END IF;
    IF (NEW.quantity / v.qty_step) <> trunc(NEW.quantity / v.qty_step) THEN
      RAISE EXCEPTION 'quantity of % must be a multiple of %', p.name_en, v.qty_step;
    END IF;
    -- the app supplies only order_id, variant_id, quantity (+ optional discount_amount)
    NEW.product_name_en := p.name_en;  NEW.product_name_ne := p.name_ne;
    NEW.variant_name_en := v.name_en;  NEW.variant_name_ne := v.name_ne;
    NEW.unit := v.unit;  NEW.base_qty := v.base_qty;  NEW.unit_price := v.price;
    NEW.is_returnable := p.is_returnable;  NEW.is_refundable := p.is_refundable;
    NEW.return_window_hours := p.return_window_hours;
    NEW.quantity_fulfilled := NULL;                       -- always starts un-weighed
  ELSE
    IF NEW.order_id <> OLD.order_id OR NEW.variant_id <> OLD.variant_id OR NEW.quantity <> OLD.quantity
       OR NEW.unit_price <> OLD.unit_price OR NEW.base_qty <> OLD.base_qty THEN
      RAISE EXCEPTION 'ordered quantity / price / variant are immutable; set quantity_fulfilled instead';
    END IF;
    IF NEW.quantity_fulfilled IS NOT NULL THEN
      SELECT * INTO o FROM orders WHERE id = NEW.order_id;
      tol := CASE WHEN o.payment_method = 'cod' THEN setting_num('weight_tolerance_pct', 5) ELSE 0 END;
      IF NEW.quantity_fulfilled > NEW.quantity * (1 + tol / 100) THEN
        RAISE EXCEPTION 'packed quantity % exceeds ordered % (tolerance % %%)', NEW.quantity_fulfilled, NEW.quantity, tol;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_order_items_fill BEFORE INSERT OR UPDATE ON order_items
  FOR EACH ROW EXECUTE FUNCTION fill_order_item();

CREATE FUNCTION reserve_item_stock() RETURNS trigger AS $$
DECLARE v_pid UUID; need NUMERIC; avail NUMERIC;
BEGIN
  SELECT pv.product_id INTO v_pid FROM product_variants pv WHERE pv.id = NEW.variant_id;
  need := NEW.quantity * NEW.base_qty;
  SELECT i.quantity_on_hand - i.reserved_qty INTO avail FROM inventory i WHERE i.product_id = v_pid FOR UPDATE;
  IF avail IS NULL OR avail < need THEN
    RAISE EXCEPTION 'insufficient stock for % (available %, needed %)', NEW.product_name_en, COALESCE(avail, 0), need;
  END IF;
  INSERT INTO inventory_movements(product_id, reason, qty_change, order_id, note)
  VALUES (v_pid, 'reservation', need, NEW.order_id, 'auto: order placed');
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;
CREATE TRIGGER trg_order_items_reserve AFTER INSERT ON order_items
  FOR EACH ROW EXECUTE FUNCTION reserve_item_stock();

-- coupon amount follows the (clamped) discount_total
CREATE FUNCTION sync_redemption_amount() RETURNS trigger AS $$
BEGIN
  UPDATE offer_redemptions SET discount_amount = NEW.discount_total
   WHERE order_id = NEW.id AND released_at IS NULL AND discount_amount <> NEW.discount_total;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_orders_sync_redemption AFTER UPDATE OF discount_total ON orders
  FOR EACH ROW WHEN (OLD.discount_total IS DISTINCT FROM NEW.discount_total)
  EXECUTE FUNCTION sync_redemption_amount();

-- =====================================================================
-- 12.13 (v5) everything that must happen when an order changes status
-- =====================================================================
CREATE FUNCTION order_status_effects() RETURNS trigger AS $$
DECLARE it RECORD; paid NUMERIC; refunded NUMERIC; v_pay UUID;
BEGIN
  IF NEW.status = OLD.status THEN RETURN NEW; END IF;

  -- packed: reservation -> real sale (actual weight); prepaid customers get the difference back
  IF OLD.status = 'preparing' AND NEW.status = 'ready_for_pickup' THEN
    FOR it IN SELECT pv.product_id,
                     oi.quantity * oi.base_qty                                AS reserved,
                     COALESCE(oi.quantity_fulfilled, oi.quantity) * oi.base_qty AS sold
                FROM order_items oi JOIN product_variants pv ON pv.id = oi.variant_id
               WHERE oi.order_id = NEW.id
    LOOP
      INSERT INTO inventory_movements(product_id, reason, qty_change, order_id, note)
      VALUES (it.product_id, 'reservation_release', -it.reserved, NEW.id, 'auto: order packed');
      IF it.sold > 0 THEN
        INSERT INTO inventory_movements(product_id, reason, qty_change, order_id, note)
        VALUES (it.product_id, 'sale', -it.sold, NEW.id, 'auto: order packed (actual quantity)');
      END IF;
    END LOOP;
    IF NEW.payment_method <> 'cod' THEN
      SELECT COALESCE(SUM(amount), 0) INTO paid FROM payments
       WHERE order_id = NEW.id AND status IN ('paid','partially_refunded');
      SELECT COALESCE(SUM(amount), 0) INTO refunded FROM refunds WHERE order_id = NEW.id AND status <> 'failed';
      IF paid - refunded > NEW.total THEN
        INSERT INTO refunds(order_id, amount, reason) VALUES (NEW.id, paid - refunded - NEW.total, 'weight adjustment');
      END IF;
    END IF;
  END IF;

  -- cancelled / rejected: give back stock, coupon usage and prepaid money
  IF NEW.status IN ('cancelled','rejected') THEN
    FOR it IN SELECT product_id, SUM(qty_change) AS net FROM inventory_movements
               WHERE order_id = NEW.id AND reason IN ('reservation','reservation_release')
               GROUP BY product_id HAVING SUM(qty_change) > 0
    LOOP
      INSERT INTO inventory_movements(product_id, reason, qty_change, order_id, note)
      VALUES (it.product_id, 'reservation_release', -it.net, NEW.id, 'auto: order ' || NEW.status);
    END LOOP;
    UPDATE offer_redemptions SET released_at = now() WHERE order_id = NEW.id AND released_at IS NULL;
    SELECT COALESCE(SUM(amount), 0) INTO paid FROM payments
     WHERE order_id = NEW.id AND method <> 'cod' AND status IN ('paid','partially_refunded');
    SELECT COALESCE(SUM(amount), 0) INTO refunded FROM refunds WHERE order_id = NEW.id AND status <> 'failed';
    IF paid - refunded > 0 THEN
      SELECT id INTO v_pay FROM payments WHERE order_id = NEW.id AND method <> 'cod' AND status IN ('paid','partially_refunded')
       ORDER BY created_at LIMIT 1;
      INSERT INTO refunds(order_id, payment_id, amount, reason) VALUES (NEW.id, v_pay, paid - refunded, 'order ' || NEW.status);
    END IF;
  END IF;

  -- delivered: rider earning, COD cash collected, rider stats
  IF NEW.status = 'delivered' THEN
    IF NEW.rider_id IS NOT NULL THEN
      INSERT INTO rider_earnings(rider_id, order_id, base_fee) VALUES (NEW.rider_id, NEW.id, NEW.rider_fee)
      ON CONFLICT (order_id) DO NOTHING;
      UPDATE riders SET total_deliveries = total_deliveries + 1 WHERE id = NEW.rider_id;
    END IF;
    IF NEW.payment_method = 'cod' AND NEW.total > 0
       AND NOT EXISTS (SELECT 1 FROM payments WHERE order_id = NEW.id AND method = 'cod' AND status = 'paid') THEN
      INSERT INTO payments(order_id, method, amount, status, collected_by_rider, paid_at)
      VALUES (NEW.id, 'cod', NEW.total, 'paid', NEW.rider_id, now());
    END IF;
  END IF;

  -- rider is free again when the job ends (or he drops it)
  IF OLD.rider_id IS NOT NULL AND (NEW.status IN ('delivered','cancelled')
     OR (OLD.status = 'rider_assigned' AND NEW.status = 'ready_for_pickup')) THEN
    IF NEW.status = 'ready_for_pickup' THEN
      UPDATE rider_assignments SET status = 'cancelled', responded_at = now()
       WHERE order_id = NEW.id AND status = 'accepted';
    END IF;
    UPDATE riders SET status = 'online'
     WHERE id = OLD.rider_id AND status = 'busy'
       AND NOT EXISTS (SELECT 1 FROM orders o2 WHERE o2.rider_id = OLD.rider_id AND o2.id <> NEW.id
                          AND o2.status IN ('rider_assigned','picked_up'));
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_orders_status_effects AFTER UPDATE OF status ON orders
  FOR EACH ROW EXECUTE FUNCTION order_status_effects();

-- =====================================================================
-- 12.14 (v5) payments / refunds keep orders.payment_status honest
-- =====================================================================
CREATE FUNCTION recompute_payment_status(p_order UUID) RETURNS void AS $$
DECLARE paid NUMERIC; refunded NUMERIC; tot NUMERIC; st payment_status;
BEGIN
  SELECT COALESCE(SUM(amount) FILTER (WHERE status IN ('paid','partially_refunded','refunded')), 0)
    INTO paid FROM payments WHERE order_id = p_order;
  SELECT COALESCE(SUM(amount), 0) INTO refunded FROM refunds WHERE order_id = p_order AND status = 'processed';
  SELECT total INTO tot FROM orders WHERE id = p_order;
  IF paid = 0 THEN
    IF EXISTS (SELECT 1 FROM payments WHERE order_id = p_order AND status = 'failed')
       AND NOT EXISTS (SELECT 1 FROM payments WHERE order_id = p_order AND status = 'pending') THEN
      st := 'failed';
    ELSE st := 'pending'; END IF;
  ELSIF refunded >= paid THEN st := 'refunded';
  ELSIF refunded > 0     THEN st := 'partially_refunded';
  ELSIF paid >= tot      THEN st := 'paid';
  ELSE st := 'pending';
  END IF;
  UPDATE orders SET payment_status = st WHERE id = p_order AND payment_status IS DISTINCT FROM st;
END;
$$ LANGUAGE plpgsql;

CREATE FUNCTION payments_sync_status() RETURNS trigger AS $$
BEGIN PERFORM recompute_payment_status(NEW.order_id); RETURN NEW; END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_payments_sync AFTER INSERT OR UPDATE OF status, amount ON payments
  FOR EACH ROW EXECUTE FUNCTION payments_sync_status();
CREATE TRIGGER trg_refunds_sync AFTER INSERT OR UPDATE OF status ON refunds
  FOR EACH ROW EXECUTE FUNCTION payments_sync_status();

-- a processed refund of a wallet payment (or a store_credit resolution) credits the wallet
CREATE FUNCTION refund_effects() RETURNS trigger AS $$
DECLARE o orders%ROWTYPE; res resolution_type;
BEGIN
  IF NEW.status = 'processed' AND (TG_OP = 'INSERT' OR OLD.status <> 'processed') THEN
    SELECT * INTO o FROM orders WHERE id = NEW.order_id;
    IF NEW.return_request_id IS NOT NULL THEN
      SELECT resolution INTO res FROM return_requests WHERE id = NEW.return_request_id;
    END IF;
    IF res = 'store_credit' THEN
      INSERT INTO wallet_transactions(user_id, amount, reason, order_id, note)
      VALUES (o.customer_id, NEW.amount, 'store_credit', o.id, 'refund issued as store credit');
    ELSIF o.payment_method = 'wallet' THEN
      INSERT INTO wallet_transactions(user_id, amount, reason, order_id, note)
      VALUES (o.customer_id, NEW.amount, 'refund', o.id, 'refund to wallet');
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_refunds_effects AFTER INSERT OR UPDATE OF status ON refunds
  FOR EACH ROW EXECUTE FUNCTION refund_effects();

-- =====================================================================
-- 12.15 (v5) rider dispatch: accepting an assignment assigns the order
-- =====================================================================
CREATE FUNCTION guard_rider_assignment() RETURNS trigger AS $$
DECLARE o orders%ROWTYPE; r riders%ROWTYPE;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT * INTO o FROM orders WHERE id = NEW.order_id;
    IF o.status <> 'ready_for_pickup' OR o.rider_id IS NOT NULL THEN
      RAISE EXCEPTION 'order % is not waiting for a rider', NEW.order_id;
    END IF;
    SELECT * INTO r FROM riders WHERE id = NEW.rider_id;
    IF r.kyc_status <> 'approved' OR r.status <> 'online' THEN
      RAISE EXCEPTION 'rider is not available (must be KYC-approved and online)';
    END IF;
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    IF OLD.status IN ('rejected','expired','cancelled') THEN RAISE EXCEPTION 'assignment is already %', OLD.status; END IF;
    IF OLD.status = 'accepted' AND NEW.status <> 'cancelled' THEN RAISE EXCEPTION 'an accepted assignment can only be cancelled'; END IF;
    IF OLD.status = 'offered' AND NEW.status = 'accepted' AND now() > OLD.expires_at THEN
      RAISE EXCEPTION 'the offer has expired';
    END IF;
    IF NEW.status IN ('accepted','rejected') THEN NEW.responded_at := COALESCE(NEW.responded_at, now()); END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_assignment_guard BEFORE INSERT OR UPDATE OF status ON rider_assignments
  FOR EACH ROW EXECUTE FUNCTION guard_rider_assignment();

CREATE FUNCTION apply_assignment_accept() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status = 'accepted' THEN RETURN NULL; END IF;
  UPDATE orders SET rider_id = NEW.rider_id, status = 'rider_assigned'
   WHERE id = NEW.order_id AND status = 'ready_for_pickup' AND rider_id IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'order % is no longer available', NEW.order_id; END IF;
  UPDATE riders SET status = 'busy' WHERE id = NEW.rider_id AND status = 'online';
  UPDATE rider_assignments SET status = 'cancelled', responded_at = now()
   WHERE order_id = NEW.order_id AND id <> NEW.id AND status = 'offered';
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_assignment_accept AFTER INSERT OR UPDATE OF status ON rider_assignments
  FOR EACH ROW WHEN (NEW.status = 'accepted') EXECUTE FUNCTION apply_assignment_accept();

-- =====================================================================
-- 12.16 (v5) payouts: riders and stores
-- =====================================================================
CREATE FUNCTION guard_rider_payout() RETURNS trigger AS $$
DECLARE bal NUMERIC; open_amt NUMERIC; linked NUMERIC;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.amount = 0 THEN RAISE EXCEPTION 'payout amount cannot be zero'; END IF;
    PERFORM 1 FROM riders WHERE id = NEW.rider_id FOR UPDATE;                 -- serialise per rider
    IF NEW.amount > 0 THEN
      SELECT net_payable INTO bal FROM v_rider_balance WHERE rider_id = NEW.rider_id;
      SELECT COALESCE(SUM(amount), 0) INTO open_amt FROM rider_payouts
       WHERE rider_id = NEW.rider_id AND amount > 0 AND status IN ('requested','processing');
      IF NEW.amount > COALESCE(bal, 0) - open_amt THEN
        RAISE EXCEPTION 'payout % exceeds the available balance % (earnings minus COD cash held minus open payouts)',
                        NEW.amount, COALESCE(bal, 0) - open_amt;
      END IF;
    END IF;
  ELSE
    IF OLD.status IN ('paid','rejected','cancelled') AND NEW.status <> OLD.status THEN
      RAISE EXCEPTION 'payout is already %', OLD.status;
    END IF;
    IF NEW.status = 'paid' AND OLD.status <> 'paid' THEN
      IF NEW.amount > 0 THEN
        SELECT COALESCE(SUM(total_amount), 0) INTO linked FROM rider_earnings WHERE payout_id = NEW.id;
        IF linked <> NEW.amount THEN
          RAISE EXCEPTION 'payout % does not match the earnings linked to it (%); use create_rider_payout()', NEW.amount, linked;
        END IF;
      END IF;
      NEW.processed_at := COALESCE(NEW.processed_at, now());
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_rider_payout_guard BEFORE INSERT OR UPDATE OF status ON rider_payouts
  FOR EACH ROW EXECUTE FUNCTION guard_rider_payout();

CREATE FUNCTION sync_payout_earnings() RETURNS trigger AS $$
BEGIN
  IF NEW.status = 'paid' AND OLD.status <> 'paid' THEN
    UPDATE rider_earnings SET status = 'paid' WHERE payout_id = NEW.id;
  ELSIF NEW.status IN ('rejected','cancelled') AND OLD.status NOT IN ('rejected','cancelled') THEN
    UPDATE rider_earnings SET payout_id = NULL WHERE payout_id = NEW.id AND status <> 'paid';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_payout_earnings AFTER UPDATE OF status ON rider_payouts
  FOR EACH ROW EXECUTE FUNCTION sync_payout_earnings();

-- One call: bundle every unpaid earning of a rider into a payout request.
CREATE FUNCTION create_rider_payout(p_rider UUID, p_method VARCHAR, p_account_ref VARCHAR, p_requested_by UUID)
RETURNS UUID AS $$
DECLARE pid UUID; amt NUMERIC;
BEGIN
  PERFORM 1 FROM riders WHERE id = p_rider FOR UPDATE;
  SELECT COALESCE(SUM(total_amount), 0) INTO amt FROM rider_earnings
   WHERE rider_id = p_rider AND payout_id IS NULL AND status IN ('pending','approved');
  IF amt <= 0 THEN RAISE EXCEPTION 'nothing to pay out'; END IF;
  INSERT INTO rider_payouts(rider_id, amount, method, account_ref, requested_by)
  VALUES (p_rider, amt, p_method, p_account_ref, p_requested_by) RETURNING id INTO pid;
  UPDATE rider_earnings SET payout_id = pid
   WHERE rider_id = p_rider AND payout_id IS NULL AND status IN ('pending','approved');
  RETURN pid;
END;
$$ LANGUAGE plpgsql;

-- store settlement: items copy the order snapshot; header totals derive from items
CREATE FUNCTION fill_store_payout_item() RETURNS trigger AS $$
DECLARE o orders%ROWTYPE; p store_payouts%ROWTYPE;
BEGIN
  SELECT * INTO o FROM orders WHERE id = NEW.order_id;
  SELECT * INTO p FROM store_payouts WHERE id = NEW.payout_id;
  IF o.status <> 'delivered'  THEN RAISE EXCEPTION 'only delivered orders can be settled'; END IF;
  IF o.store_id <> p.store_id THEN RAISE EXCEPTION 'order belongs to another store'; END IF;
  IF p.status <> 'pending'    THEN RAISE EXCEPTION 'payout is locked (status %)', p.status; END IF;
  NEW.gross_amount      := o.store_gross_amount;
  NEW.commission_amount := o.commission_amount;
  NEW.net_amount        := o.store_net_amount;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_payout_item_fill BEFORE INSERT ON store_payout_items
  FOR EACH ROW EXECUTE FUNCTION fill_store_payout_item();

CREATE FUNCTION guard_store_payout_item_delete() RETURNS trigger AS $$
DECLARE st settlement_status;
BEGIN
  SELECT status INTO st FROM store_payouts WHERE id = OLD.payout_id;
  IF st IS NOT NULL AND st <> 'pending' THEN RAISE EXCEPTION 'payout is locked (status %)', st; END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_payout_item_delete BEFORE DELETE ON store_payout_items
  FOR EACH ROW EXECUTE FUNCTION guard_store_payout_item_delete();

CREATE FUNCTION sync_store_payout_totals() RETURNS trigger AS $$
DECLARE pid UUID := COALESCE(NEW.payout_id, OLD.payout_id);
BEGIN
  UPDATE store_payouts p SET gross_amount = x.g, commission_amount = x.c
    FROM (SELECT COALESCE(SUM(gross_amount), 0) AS g, COALESCE(SUM(commission_amount), 0) AS c
            FROM store_payout_items WHERE payout_id = pid) x
   WHERE p.id = pid;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_payout_items_sync AFTER INSERT OR DELETE ON store_payout_items
  FOR EACH ROW EXECUTE FUNCTION sync_store_payout_totals();

CREATE FUNCTION store_payouts_derive_net() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status = 'paid' AND (NEW.status <> OLD.status OR NEW.adjustment <> OLD.adjustment
       OR NEW.refund_amount <> OLD.refund_amount OR NEW.store_id <> OLD.store_id) THEN
    RAISE EXCEPTION 'paid store payouts are immutable';
  END IF;
  NEW.net_amount := NEW.gross_amount - NEW.commission_amount - NEW.refund_amount + NEW.adjustment;
  IF NEW.status = 'paid' THEN NEW.processed_at := COALESCE(NEW.processed_at, now()); END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_store_payouts_net BEFORE INSERT OR UPDATE ON store_payouts
  FOR EACH ROW EXECUTE FUNCTION store_payouts_derive_net();

-- =====================================================================
-- 12.17 (v5) DB-level audit of the changes that matter (sensitive columns redacted)
-- =====================================================================
CREATE FUNCTION audit_row_change() RETURNS trigger AS $$
DECLARE
  redact TEXT[] := string_to_array(COALESCE(TG_ARGV[0], ''), ',');
  o JSONB; n JSONB;
  actor UUID := NULLIF(current_setting('app.user_id', true), '')::uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN n := to_jsonb(NEW) - redact;
  ELSE o := to_jsonb(OLD) - redact; n := to_jsonb(NEW) - redact; END IF;
  INSERT INTO audit_logs(actor_user_id, action, entity_type, entity_id, old_data, new_data)
  VALUES (actor, TG_TABLE_NAME || '.' || lower(TG_OP), TG_TABLE_NAME, (COALESCE(n, o) ->> 'id')::uuid, o, n);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

CREATE TRIGGER trg_audit_stores_i AFTER INSERT ON stores FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER trg_audit_stores_u AFTER UPDATE ON stores FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status OR OLD.commission_rate IS DISTINCT FROM NEW.commission_rate
     OR OLD.is_open IS DISTINCT FROM NEW.is_open OR OLD.deleted_at IS DISTINCT FROM NEW.deleted_at
     OR OLD.min_order_amount IS DISTINCT FROM NEW.min_order_amount)
  EXECUTE FUNCTION audit_row_change();

CREATE TRIGGER trg_audit_riders_i AFTER INSERT ON riders FOR EACH ROW
  EXECUTE FUNCTION audit_row_change('citizenship_no_enc,citizenship_no_hash,license_no_enc,license_no_hash');
CREATE TRIGGER trg_audit_riders_u AFTER UPDATE ON riders FOR EACH ROW
  WHEN (OLD.kyc_status IS DISTINCT FROM NEW.kyc_status OR OLD.rider_commission_rate IS DISTINCT FROM NEW.rider_commission_rate
     OR OLD.per_delivery_bonus IS DISTINCT FROM NEW.per_delivery_bonus OR OLD.license_expiry IS DISTINCT FROM NEW.license_expiry
     OR OLD.vehicle_number IS DISTINCT FROM NEW.vehicle_number)
  EXECUTE FUNCTION audit_row_change('citizenship_no_enc,citizenship_no_hash,license_no_enc,license_no_hash');

CREATE TRIGGER trg_audit_offers_i AFTER INSERT ON offers FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER trg_audit_offers_u AFTER UPDATE ON offers FOR EACH ROW
  WHEN (OLD.approval IS DISTINCT FROM NEW.approval OR OLD.is_active IS DISTINCT FROM NEW.is_active
     OR OLD.discount_value IS DISTINCT FROM NEW.discount_value OR OLD.ends_at IS DISTINCT FROM NEW.ends_at
     OR OLD.usage_limit_total IS DISTINCT FROM NEW.usage_limit_total)
  EXECUTE FUNCTION audit_row_change();

CREATE TRIGGER trg_audit_variants_u AFTER UPDATE ON product_variants FOR EACH ROW
  WHEN (OLD.price IS DISTINCT FROM NEW.price OR OLD.mrp IS DISTINCT FROM NEW.mrp OR OLD.is_active IS DISTINCT FROM NEW.is_active)
  EXECUTE FUNCTION audit_row_change();

CREATE TRIGGER trg_audit_settings_i AFTER INSERT ON platform_settings FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER trg_audit_settings_u AFTER UPDATE ON platform_settings FOR EACH ROW
  WHEN (OLD.value IS DISTINCT FROM NEW.value) EXECUTE FUNCTION audit_row_change();

CREATE TRIGGER trg_audit_rider_payouts_i AFTER INSERT ON rider_payouts FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER trg_audit_rider_payouts_u AFTER UPDATE ON rider_payouts FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER trg_audit_store_payouts_i AFTER INSERT ON store_payouts FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER trg_audit_store_payouts_u AFTER UPDATE ON store_payouts FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status OR OLD.adjustment IS DISTINCT FROM NEW.adjustment)
  EXECUTE FUNCTION audit_row_change();

CREATE TRIGGER trg_audit_users_u AFTER UPDATE ON users FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status OR OLD.phone IS DISTINCT FROM NEW.phone OR OLD.deleted_at IS DISTINCT FROM NEW.deleted_at)
  EXECUTE FUNCTION audit_row_change('password_hash');

-- =====================================================================
-- 12.18 (v5) a delivered order is financially frozen (found by the hardening test)
-- =====================================================================
CREATE FUNCTION freeze_delivered_order() RETURNS trigger AS $$
BEGIN
  IF OLD.status = 'delivered' AND (
        NEW.subtotal <> OLD.subtotal OR NEW.discount_total <> OLD.discount_total OR NEW.delivery_fee <> OLD.delivery_fee
     OR NEW.delivery_discount <> OLD.delivery_discount OR NEW.tax_total <> OLD.tax_total OR NEW.packaging_fee <> OLD.packaging_fee
     OR NEW.total <> OLD.total OR NEW.commission_rate IS DISTINCT FROM OLD.commission_rate
     OR NEW.commission_amount <> OLD.commission_amount OR NEW.rider_fee <> OLD.rider_fee
     OR NEW.store_gross_amount <> OLD.store_gross_amount OR NEW.store_net_amount <> OLD.store_net_amount
     OR NEW.store_id <> OLD.store_id OR NEW.customer_id <> OLD.customer_id OR NEW.rider_id IS DISTINCT FROM OLD.rider_id
     OR NEW.status <> OLD.status) THEN
    RAISE EXCEPTION 'delivered orders are financially frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_orders_freeze BEFORE UPDATE ON orders
  FOR EACH ROW EXECUTE FUNCTION freeze_delivered_order();

-- =====================================================================
-- 13. SEED (bilingual)
-- =====================================================================
INSERT INTO categories (name_en, name_ne, slug, sort_order) VALUES
  ('Leafy Greens',    'पाते सागसब्जी',   'leafy-greens',    1),
  ('Root Vegetables', 'जरा तरकारी',      'root-vegetables', 2),
  ('Gourds & Squash', 'लौका र फर्सी',    'gourds-squash',   3),
  ('Beans & Peas',    'सिमी र केराउ',    'beans-peas',      4),
  ('Tomato & Chili',  'गोलभेडा र खुर्सानी','tomato-chili',   5),
  ('Fruits',          'फलफूल',           'fruits',          6),
  ('Herbs & Spices',  'जडीबुटी र मसला',  'herbs-spices',    7),
  ('Eggs & Dairy',    'अण्डा र दुध',     'eggs-dairy',      8);

INSERT INTO platform_settings (key, value, description) VALUES
  ('default_store_commission_pct', '10',    'Default commission % copied to new stores'),
  ('default_rider_commission_pct', '100',   'Default % of the delivery fee a new rider keeps'),
  ('weight_tolerance_pct',         '5',     'COD items may be packed up to this % above the ordered quantity (prepaid: 0)'),
  ('cod_enabled',                  'true',  'Cash on delivery available'),
  ('maintenance_mode',             'false', 'Apps show a maintenance screen'),
  ('min_app_version',              '{"android":"1.0.0","ios":"1.0.0"}', 'Force-update gate for the mobile apps'),
  ('support_phone',                '""',    'Shown in the apps'),
  ('default_language',             '"ne"',  'Language for new users');

COMMIT;

-- =====================================================================
-- 14. DEPLOY-TIME HARDENING (run separately, NOT part of the migration)
-- =====================================================================
-- Least-privilege app role (no SUPERUSER / CREATEDB / CREATE):
--   CREATE ROLE app_backend LOGIN PASSWORD '<from secret manager>';
--   GRANT USAGE ON SCHEMA public TO app_backend;
--   GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_backend;
--   GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_backend;
--   -- ledgers: insert/select only
--   REVOKE UPDATE, DELETE ON audit_logs, inventory_movements, order_status_history,
--                            wallet_transactions FROM app_backend;   -- (rider_location_history is partitioned; same rule via triggers)
--   -- stock changes ONLY through inventory_movements (trigger runs as owner)
--   REVOKE INSERT, UPDATE, DELETE ON inventory FROM app_backend;
--   -- wallet balance changes ONLY through wallet_transactions (trigger runs as owner)
--   REVOKE INSERT, UPDATE, DELETE ON wallets FROM app_backend;
--   -- settlements/earnings are written by back-office jobs only (use a separate role)
--   REVOKE DELETE ON rider_earnings, rider_payouts, store_payouts, store_payout_items FROM app_backend;
-- Use a separate owner role for migrations. Force SSL (sslmode=require). Daily backups + PITR.
-- Optional RLS for store-scoped tables:
--   ALTER TABLE products ENABLE ROW LEVEL SECURITY;
--   CREATE POLICY store_isolation ON products
--     USING (store_id = NULLIF(current_setting('app.store_id', true), '')::uuid);
-- App rules the DB cannot know (everything else is enforced above):
--   * Every write transaction:  SELECT set_config('app.user_id', '<uuid>', true);   -- audit + status history actor
--   * Place an order in ONE transaction:
--       1. INSERT orders (customer, store, delivery snapshot, optional offer_id / discount_total / delivery_discount).
--          The DB computes delivery_fee + distance, checks store open/hours/customer/min order.
--       2. INSERT order_items (order_id, variant_id, quantity [, discount_amount]) as ONE multi-row statement.
--          The DB fills names/unit/price/policy, validates qty rules and RESERVES stock.
--       3. If a coupon is used: INSERT offer_redemptions (limits are checked under a row lock).
--   * Packing: set order_items.quantity_fulfilled for EVERY item, then status -> ready_for_pickup.
--     The DB converts reservation -> sale (actual weight) and queues a refund for any prepaid difference.
--   * Handover: verify the customer's code in the API, set orders.delivery_verified_at, then status -> delivered.
--   * Rider payout: SELECT create_rider_payout(rider, method, account_ref, admin_user); admin later sets status 'paid'.
--     COD cash: admin inserts a NEGATIVE rider_payout (status 'paid') when the rider hands cash in.
--   * Store settlement: INSERT store_payouts, then store_payout_items (order_id, payout_id) from v_order_settlement WHERE NOT is_settled.
--   * Cancel after packing: goods are physically back at the store -> store writes 'return' or 'spoilage' movements.
--   * Encrypt NID/license numbers (AES-256-GCM); keys live in a secret manager, not the DB.
--   * KYC and evidence images: private bucket + short-lived signed URLs.
--   * Auth lookups filter deleted_at IS NULL (phone/email are unique among live users only).
--   * Percentage coupons are NOT re-scaled after weighing (customer keeps the amount granted); fixed coupons are clamped.
-- Nightly / monthly jobs:
--   * licence expiry -> rider offline THEN kyc_status 'expired';  expire stale offers / batches / rider_assignments ('offered' past expires_at)
--   * SELECT ensure_rlh_partition((now() + interval '1 month')::date);  SELECT drop_old_rlh_partitions(3);
--   * inventory reconciliation: SELECT * FROM v_inventory_drift;  -- must return 0 rows, alert otherwise
-- Not in the schema yet (post-pilot backlog): support tickets/chat, loyalty points, subscriptions, delivery time-slots, multi-order rider batching.
-- =====================================================================
