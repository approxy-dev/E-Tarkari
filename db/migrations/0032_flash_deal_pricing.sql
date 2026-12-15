-- =====================================================================
-- 0032 — Flash-deal pricing is real end to end (overnight fix 1).
--
-- Before this, a live deal only changed the home-feed display: the
-- catalog, cart, checkout and order all charged the variant's
-- regular price and `sold_count` never moved. Now the money rule
-- lives in the database, where order snapshots are filled:
--
--   * `sold_count` is NUMERIC(10,3): deals sit on fractional
--     variants (tomato per kg, 0.25 steps), so the cap counts the
--     same units the customer orders, not whole items.
--   * `fill_order_item` claims deal stock atomically on INSERT
--     (row-locked UPDATE, so concurrent checkouts cannot oversell
--     the cap) and snapshots the deal onto the line:
--     `flash_deal_id`, `flash_deal_qty` (the quantity actually
--     priced at the deal), `original_unit_price` (the regular
--     price at sale). A line fully inside the cap snapshots
--     `unit_price = deal_price`; a line that straddles the cap
--     keeps `unit_price = regular` and carries the deal saving in
--     `discount_amount`, so `line_total` (generated) is the exact
--     blended total the quote showed. Expired/exhausted/inactive
--     deals simply do not apply — the regular price stands.
--   * Weighing (quantity_fulfilled) recomputes the straddle
--     discount against the packed quantity, capped at the claimed
--     deal quantity: packing less never keeps a saving on food
--     that was not packed, packing more (COD tolerance) prices the
--     extra at the regular price.
--   * Cancelling/rejecting an order returns its claimed deal
--     quantity to `sold_count` exactly once.
--   * Replacement orders never claim deal stock (they are already
--     discounted to zero).
--
-- Forward-only; no BEGIN;/COMMIT;.
-- =====================================================================

ALTER TABLE flash_deals
  ALTER COLUMN sold_count TYPE NUMERIC(10,3) USING sold_count::numeric(10,3);
ALTER TABLE flash_deals
  ALTER COLUMN stock_limit TYPE NUMERIC(10,3) USING stock_limit::numeric(10,3);

-- Live-deal lookup by variant (catalog/cart/checkout lateral joins).
CREATE INDEX idx_flash_deals_variant_live
  ON flash_deals (variant_id, deal_price, ends_at) WHERE is_active;

ALTER TABLE order_items
  ADD COLUMN flash_deal_id UUID REFERENCES flash_deals(id),
  ADD COLUMN flash_deal_qty NUMERIC(10,3) CHECK (flash_deal_qty IS NULL OR flash_deal_qty > 0),
  ADD COLUMN original_unit_price NUMERIC(12,2) CHECK (original_unit_price IS NULL OR original_unit_price >= 0),
  ADD CONSTRAINT chk_order_item_flash_deal CHECK (
    (flash_deal_id IS NULL AND flash_deal_qty IS NULL AND original_unit_price IS NULL)
    OR (flash_deal_id IS NOT NULL AND flash_deal_qty IS NOT NULL
        AND original_unit_price IS NOT NULL AND flash_deal_qty <= quantity)
  );
CREATE INDEX idx_order_items_flash_deal ON order_items(flash_deal_id)
  WHERE flash_deal_id IS NOT NULL;

-- Claim takes a NUMERIC quantity now (fractional variants). The
-- int overload goes so calls cannot silently truncate 0.5 kg to 0.
DROP FUNCTION claim_flash_deal_stock(UUID, INT);
CREATE FUNCTION claim_flash_deal_stock(p_deal_id UUID, p_qty NUMERIC DEFAULT 1)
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
REVOKE ALL ON FUNCTION claim_flash_deal_stock(UUID, NUMERIC) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION claim_flash_deal_stock(UUID, NUMERIC) TO app_backend;

-- fill_order_item: 0010 verbatim plus the flash-deal claim/snapshot.
CREATE OR REPLACE FUNCTION fill_order_item() RETURNS trigger AS $$
DECLARE v product_variants%ROWTYPE; p products%ROWTYPE; o orders%ROWTYPE; tol NUMERIC;
        v_replacement BOOLEAN;
        fd flash_deals%ROWTYPE; v_deal_qty NUMERIC; v_claimed NUMERIC;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT * INTO v FROM product_variants WHERE id = NEW.variant_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'variant % not found', NEW.variant_id; END IF;
    SELECT * INTO p FROM products WHERE id = v.product_id;
    SELECT replacement_return_id IS NOT NULL INTO v_replacement
      FROM orders WHERE id = NEW.order_id;
    IF NOT COALESCE(v_replacement, false) THEN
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
    END IF;
    -- the app supplies only order_id, variant_id, quantity (+ optional discount_amount)
    NEW.product_name_en := p.name_en;  NEW.product_name_ne := p.name_ne;
    NEW.variant_name_en := v.name_en;  NEW.variant_name_ne := v.name_ne;
    NEW.unit := v.unit;  NEW.base_qty := v.base_qty;  NEW.unit_price := v.price;
    NEW.is_returnable := p.is_returnable;  NEW.is_refundable := p.is_refundable;
    NEW.return_window_hours := p.return_window_hours;
    NEW.quantity_fulfilled := NULL;                       -- always starts un-weighed
    NEW.flash_deal_id := NULL; NEW.flash_deal_qty := NULL;
    NEW.original_unit_price := NULL;
    IF COALESCE(v_replacement, false) THEN
      NEW.discount_amount := round(NEW.unit_price * NEW.quantity, 2);
      NEW.is_returnable := false;
      NEW.is_refundable := false;
      NEW.return_window_hours := 0;
    ELSE
      -- The live deal for this variant at this store, cheapest
      -- first. FOR UPDATE serialises concurrent placements on the
      -- deal row: the cap check below then reads a sold_count no
      -- other transaction is mid-claim on.
      SELECT * INTO fd FROM flash_deals
       WHERE variant_id = v.id AND store_id = p.store_id AND is_active
         AND starts_at <= now() AND ends_at > now()
         AND deal_price < v.price
         AND (stock_limit IS NULL OR sold_count < stock_limit)
       ORDER BY deal_price ASC, ends_at ASC, id ASC
       LIMIT 1
       FOR UPDATE;
      IF FOUND THEN
        v_deal_qty := CASE WHEN fd.stock_limit IS NULL THEN NEW.quantity
                           ELSE LEAST(NEW.quantity, fd.stock_limit - fd.sold_count) END;
        IF v_deal_qty > 0 THEN
          UPDATE flash_deals SET sold_count = sold_count + v_deal_qty
           WHERE id = fd.id
          RETURNING sold_count INTO v_claimed;
          NEW.flash_deal_id := fd.id;
          NEW.flash_deal_qty := v_deal_qty;
          NEW.original_unit_price := v.price;
          IF v_deal_qty >= NEW.quantity THEN
            NEW.unit_price := fd.deal_price;
            NEW.discount_amount := 0;
          ELSE
            NEW.unit_price := v.price;
            NEW.discount_amount := round((v.price - fd.deal_price) * v_deal_qty, 2);
          END IF;
        END IF;
      END IF;
    END IF;
  ELSE
    IF NEW.order_id <> OLD.order_id OR NEW.variant_id <> OLD.variant_id OR NEW.quantity <> OLD.quantity
       OR NEW.unit_price <> OLD.unit_price OR NEW.base_qty <> OLD.base_qty
       OR NEW.flash_deal_id IS DISTINCT FROM OLD.flash_deal_id
       OR NEW.flash_deal_qty IS DISTINCT FROM OLD.flash_deal_qty
       OR NEW.original_unit_price IS DISTINCT FROM OLD.original_unit_price THEN
      RAISE EXCEPTION 'ordered quantity / price / variant are immutable; set quantity_fulfilled instead';
    END IF;
    IF NEW.quantity_fulfilled IS NOT NULL THEN
      SELECT * INTO o FROM orders WHERE id = NEW.order_id;
      tol := CASE WHEN o.payment_method = 'cod' THEN setting_num('weight_tolerance_pct', 5) ELSE 0 END;
      IF NEW.quantity_fulfilled > NEW.quantity * (1 + tol / 100) THEN
        RAISE EXCEPTION 'packed quantity % exceeds ordered % (tolerance % %%)', NEW.quantity_fulfilled, NEW.quantity, tol;
      END IF;
      IF o.replacement_return_id IS NOT NULL THEN
        NEW.discount_amount := round(NEW.unit_price * NEW.quantity_fulfilled, 2);
      ELSIF OLD.flash_deal_id IS NOT NULL AND OLD.flash_deal_qty < OLD.quantity THEN
        -- Straddle line: the saving follows the packed quantity,
        -- never past the claimed deal quantity.
        SELECT deal_price INTO fd.deal_price FROM flash_deals WHERE id = OLD.flash_deal_id;
        NEW.discount_amount := round(
          (OLD.original_unit_price - fd.deal_price)
          * LEAST(NEW.quantity_fulfilled, OLD.flash_deal_qty), 2);
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Give claimed deal stock back when an order dies unsold. The
-- OLD-status guard makes the release exactly-once: cancelled and
-- rejected are terminal, so no later transition re-fires it.
CREATE FUNCTION release_flash_deal_stock() RETURNS trigger AS $$
BEGIN
  IF NEW.status IN ('cancelled', 'rejected')
     AND OLD.status NOT IN ('cancelled', 'rejected') THEN
    UPDATE flash_deals fd
       SET sold_count = GREATEST(0, fd.sold_count - claim.qty)
      FROM (SELECT flash_deal_id, sum(flash_deal_qty) AS qty
              FROM order_items
             WHERE order_id = NEW.id AND flash_deal_id IS NOT NULL
             GROUP BY flash_deal_id) claim
     WHERE fd.id = claim.flash_deal_id;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_orders_release_flash_deal
  AFTER UPDATE OF status ON orders
  FOR EACH ROW EXECUTE FUNCTION release_flash_deal_stock();

REVOKE ALL ON FUNCTION fill_order_item() FROM PUBLIC;
REVOKE ALL ON FUNCTION release_flash_deal_stock() FROM PUBLIC;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_backend') THEN
    RAISE NOTICE 'role app_backend does not exist; skipping function revokes';
    RETURN;
  END IF;
  REVOKE ALL ON FUNCTION fill_order_item() FROM app_backend;
  REVOKE ALL ON FUNCTION release_flash_deal_stock() FROM app_backend;
END $$;
