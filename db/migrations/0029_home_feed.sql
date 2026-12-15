-- =====================================================================
-- 0029 — Home feed: flash deals, banner targeting, category
-- ordering, search synonyms (redesign Phase F).
--
-- Flash deals are time-windowed price cuts on one variant at one
-- store, with their own stock cap (`stock_limit`/`sold_count` — the
-- deal cannot sell past its cap even if the shelf has more; the
-- sold count moves only through `claim_flash_deal_stock`, which
-- locks the row so concurrent checkouts cannot oversell the deal).
-- Deal price is a snapshot column checked below the variant's
-- regular price at creation time by the API; the DB check keeps
-- deal < original forever.
--
-- Banners gain placement + targeting (audience all/new/returning,
-- optional district) so the home feed can show Kathmandu riders a
-- different hero than a first-time customer. Categories gain an
-- explicit home ordering + featured flag separate from catalogue
-- sort. Search synonyms map romanised/Nepali terms to catalogue
-- terms (golbheda -> tomato) for search expansion; seeded with the
-- vegetable vocabulary the default images already use.
--
-- Forward-only; no BEGIN;/COMMIT;.
-- =====================================================================

CREATE TABLE flash_deals (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id       UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  product_id     UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  variant_id     UUID NOT NULL REFERENCES product_variants(id) ON DELETE CASCADE,
  title_en       VARCHAR(150) NOT NULL,
  title_ne       VARCHAR(150) NOT NULL,
  original_price NUMERIC(12,2) NOT NULL CHECK (original_price > 0),
  deal_price     NUMERIC(12,2) NOT NULL CHECK (deal_price >= 0),
  stock_limit    INT CHECK (stock_limit IS NULL OR stock_limit > 0),
  sold_count     INT NOT NULL DEFAULT 0 CHECK (sold_count >= 0),
  starts_at      TIMESTAMPTZ NOT NULL,
  ends_at        TIMESTAMPTZ NOT NULL,
  sort_order     INT NOT NULL DEFAULT 0,
  is_active      BOOLEAN NOT NULL DEFAULT true,
  created_by     UUID REFERENCES users(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_flash_deal_price CHECK (deal_price < original_price),
  CONSTRAINT chk_flash_deal_window CHECK (ends_at > starts_at),
  CONSTRAINT chk_flash_deal_stock CHECK (stock_limit IS NULL OR sold_count <= stock_limit)
);
CREATE INDEX idx_flash_deals_live
  ON flash_deals (sort_order, ends_at) WHERE is_active;
CREATE INDEX idx_flash_deals_store ON flash_deals (store_id) WHERE is_active;

CREATE TRIGGER trg_flash_deals_updated
  BEFORE UPDATE ON flash_deals
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Atomically take deal stock; false when the cap/window refuses.
CREATE FUNCTION claim_flash_deal_stock(p_deal_id UUID, p_qty INT DEFAULT 1)
RETURNS BOOLEAN AS $$
DECLARE v_updated INT;
BEGIN
  IF p_qty <= 0 THEN RAISE EXCEPTION 'flash deal quantity must be positive'; END IF;
  UPDATE flash_deals
     SET sold_count = sold_count + p_qty
   WHERE id = p_deal_id AND is_active
     AND starts_at <= now() AND ends_at > now()
     AND (stock_limit IS NULL OR sold_count + p_qty <= stock_limit);
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated = 1;
END;
$$ LANGUAGE plpgsql;

ALTER TABLE banners
  ADD COLUMN placement VARCHAR(30) NOT NULL DEFAULT 'home_top'
    CHECK (placement IN ('home_top', 'home_mid', 'category', 'store')),
  ADD COLUMN target_audience VARCHAR(20) NOT NULL DEFAULT 'all'
    CHECK (target_audience IN ('all', 'new', 'returning')),
  ADD COLUMN target_district VARCHAR(100);
CREATE INDEX idx_banners_feed
  ON banners (placement, sort_order) WHERE is_active;

ALTER TABLE categories
  ADD COLUMN home_sort_order INT NOT NULL DEFAULT 0,
  ADD COLUMN is_featured_home BOOLEAN NOT NULL DEFAULT false;
UPDATE categories SET home_sort_order = sort_order, is_featured_home = true
 WHERE parent_id IS NULL;

CREATE TABLE search_synonyms (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  term       VARCHAR(80) NOT NULL,
  synonym    VARCHAR(80) NOT NULL,
  language   VARCHAR(5) NOT NULL DEFAULT 'ne' CHECK (language IN ('en', 'ne')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (term, synonym)
);
CREATE INDEX idx_search_synonyms_term ON search_synonyms (lower(term));

INSERT INTO search_synonyms (term, synonym, language) VALUES
  ('golbheda', 'tomato', 'ne'), ('tamatar', 'tomato', 'ne'),
  ('aalu', 'potato', 'ne'), ('alu', 'potato', 'ne'),
  ('pyaj', 'onion', 'ne'), ('pyaz', 'onion', 'ne'),
  ('palungo', 'spinach', 'ne'), ('saag', 'leafy greens', 'ne'),
  ('kauli', 'cauliflower', 'ne'), ('cauli', 'cauliflower', 'ne'),
  ('bandakopi', 'cabbage', 'ne'), ('banda', 'cabbage', 'ne'),
  ('kakro', 'cucumber', 'ne'), ('gajar', 'carrot', 'ne'),
  ('bhanta', 'eggplant', 'ne'), ('baingan', 'eggplant', 'ne'),
  ('bhindi', 'okra', 'ne'), ('ramtoriya', 'okra', 'ne'),
  ('simi', 'green beans', 'ne'), ('kerau', 'green peas', 'ne'),
  ('matar', 'green peas', 'ne'), ('khursani', 'chili', 'ne'),
  ('mircha', 'chili', 'ne'), ('lasun', 'garlic', 'ne'),
  ('aduwa', 'ginger', 'ne'), ('pharsi', 'pumpkin', 'ne'),
  ('lauka', 'bottle gourd', 'ne'), ('lauki', 'bottle gourd', 'ne'),
  ('karela', 'bitter gourd', 'ne'), ('mula', 'radish', 'ne'),
  ('dhaniya', 'coriander', 'ne'), ('kagati', 'lemon', 'ne'),
  ('nimbu', 'lemon', 'ne'), ('syau', 'apple', 'ne'),
  ('seb', 'apple', 'ne'), ('kera', 'banana', 'ne'),
  ('anda', 'eggs', 'ne')
ON CONFLICT (term, synonym) DO NOTHING;

REVOKE DELETE ON flash_deals, search_synonyms FROM app_backend;

-- Function privileges (0004 pattern).
REVOKE ALL ON FUNCTION claim_flash_deal_stock(UUID, INT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION claim_flash_deal_stock(UUID, INT) TO app_backend;
