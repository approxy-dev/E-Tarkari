-- =====================================================================
-- 0010 — Replacement orders (T5.06)
--
-- A replacement-resolution return completes by creating a
-- zero-total replacement order for the claimed quantities. The
-- roadmap planned to link it "by note" because the schema had no
-- link; verifying that against the 0001 triggers found the order
-- could not be inserted at all, note or no note:
--
--   * orders_derive_total refuses a closed store and prices a
--     delivery fee the customer must not pay again;
--   * orders_validate_money refuses a subtotal under the store
--     minimum (a zero subtotal always is) and a delivery discount
--     no offer/free-delivery threshold justifies (waiving the fee
--     always is);
--   * fill_order_item refuses a claimed quantity under the
--     variant minimum or off its step (a partial claim usually is)
--     and a variant deactivated since the original sale.
--
-- So this migration adds the link the roadmap lacked —
-- orders.replacement_return_id, unique per return — and keys the
-- three trigger relaxations on it. The delivery-instructions note
-- still names the return and original order for humans; the FK is
-- what the return detail reads and what stops a second
-- replacement for one claim. (The rating trigger becomes 0011 or
-- later; numbering has shifted before, see 0009.)
--
-- Replacement invariants, enforced here rather than trusted to
-- the service:
--   * the return is an approved (or pickup_scheduled/received)
--     replacement claim, and the new order's store/customer are
--     the original order's;
--   * no offer, no order discount, no tax/packaging, no schedule,
--     payment_method cod (total is zero; the delivered transition
--     stamps payment_status paid and writes no COD payment row);
--   * the delivery fee is quoted as usual (distance, rider fee
--     basis) and waived in full by the trigger;
--   * every line is discounted to zero by fill_order_item —
--     including after weighing, where discount_amount follows
--     quantity_fulfilled so line_total stays 0 — and the deferred
--     money validation refuses a replacement that does not total
--     zero;
--   * replacement lines snapshot is_returnable/is_refundable
--     false: free replacement goods cannot be claimed again into
--     a refund or another replacement;
--   * stock reserves exactly like a normal order
--     (reserve_item_stock is untouched): completing a replacement
--     the store cannot stock fails OUT_OF_STOCK and the return
--     stays uncompleted.
--
-- Forward-only. Do NOT add BEGIN;/COMMIT; — scripts/db.mjs applies
-- each file with `psql -1 -f`, which already wraps it in a
-- transaction.
-- =====================================================================

ALTER TABLE orders
  ADD COLUMN replacement_return_id UUID REFERENCES return_requests(id);

-- One replacement order per return claim, ever.
CREATE UNIQUE INDEX uq_orders_replacement_return
  ON orders(replacement_return_id)
  WHERE replacement_return_id IS NOT NULL;

ALTER TABLE orders
  ADD CONSTRAINT chk_replacement_order_shape CHECK (
    replacement_return_id IS NULL OR (
      offer_id IS NULL
      AND discount_total = 0
      AND tax_total = 0
      AND packaging_fee = 0
      AND scheduled_for IS NULL
      AND payment_method = 'cod'
    )
  );

-- orders_derive_total: replacement branch on INSERT, link
-- immutability on UPDATE. The rest is 0001 verbatim.
CREATE OR REPLACE FUNCTION orders_derive_total() RETURNS trigger AS $$
DECLARE q RECORD; st stores%ROWTYPE; cu users%ROWTYPE;
        rr return_requests%ROWTYPE; oo orders%ROWTYPE;
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.replacement_return_id IS DISTINCT FROM OLD.replacement_return_id THEN
    RAISE EXCEPTION 'replacement order link is immutable';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' THEN RAISE EXCEPTION 'new orders must start as pending'; END IF;
    -- who / where -----------------------------------------------------
    SELECT * INTO cu FROM users WHERE id = NEW.customer_id;
    IF cu.status <> 'active' OR cu.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'customer account is not active';
    END IF;
    SELECT * INTO st FROM stores WHERE id = NEW.store_id;
    IF NEW.replacement_return_id IS NOT NULL THEN
      -- A replacement is queued for the store to work like any
      -- order, but it is not a sale: no open-now gate (the store
      -- accepts when it opens; the accept-timeout job still
      -- applies), the store must still be approved, and the claim
      -- it settles must be an approved replacement for this
      -- store/customer. The fee is quoted (rider pay is on the
      -- gross fee) and waived in full.
      SELECT * INTO rr FROM return_requests WHERE id = NEW.replacement_return_id;
      SELECT * INTO oo FROM orders WHERE id = rr.order_id;
      IF rr.resolution <> 'replacement'
         OR rr.status NOT IN ('approved', 'pickup_scheduled', 'received')
         OR rr.customer_id <> NEW.customer_id
         OR oo.store_id <> NEW.store_id
         OR oo.customer_id <> NEW.customer_id THEN
        RAISE EXCEPTION 'replacement order does not match an approved return for this order';
      END IF;
      IF st.status <> 'approved' OR st.deleted_at IS NOT NULL THEN
        RAISE EXCEPTION 'store is not available';
      END IF;
      SELECT * INTO q FROM delivery_quote(NEW.store_id, NEW.delivery_location);
      IF NOT q.serviceable THEN RAISE EXCEPTION 'delivery not available (%)', q.reason; END IF;
      NEW.delivery_fee        := q.fee;
      NEW.delivery_discount   := q.fee;
      NEW.delivery_distance_m := round(q.distance_m)::int;
    ELSE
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
  END IF;
  NEW.total := NEW.subtotal - NEW.discount_total + NEW.delivery_fee
               - NEW.delivery_discount + NEW.tax_total + NEW.packaging_fee;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- orders_validate_money: a replacement must total exactly zero and
-- is exempt from the store minimum and the delivery-discount
-- justification (its discount is the waived fee, justified by the
-- claim). Everything else is 0001 verbatim. Note the return's
-- status is not re-judged here: by COMMIT the completing
-- transaction has marked it completed.
CREATE OR REPLACE FUNCTION orders_validate_money() RETURNS trigger AS $$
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

  IF o.replacement_return_id IS NOT NULL THEN
    IF o.subtotal <> 0 OR o.total <> 0 OR o.delivery_discount <> o.delivery_fee THEN
      RAISE EXCEPTION 'replacement order must total zero';
    END IF;
    RETURN NULL;
  END IF;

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

-- fill_order_item: replacement lines skip the sellability rules
-- (active variant, min/max/step — the claimed quantity is what it
-- is), snapshot as usual, discount to zero, and are not claimable
-- again. On UPDATE (weighing) the discount follows the fulfilled
-- quantity so the line stays zero. The rest is 0001 verbatim.
CREATE OR REPLACE FUNCTION fill_order_item() RETURNS trigger AS $$
DECLARE v product_variants%ROWTYPE; p products%ROWTYPE; o orders%ROWTYPE; tol NUMERIC;
        v_replacement BOOLEAN;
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
    IF COALESCE(v_replacement, false) THEN
      NEW.discount_amount := round(NEW.unit_price * NEW.quantity, 2);
      NEW.is_returnable := false;
      NEW.is_refundable := false;
      NEW.return_window_hours := 0;
    END IF;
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
      IF o.replacement_return_id IS NOT NULL THEN
        NEW.discount_amount := round(NEW.unit_price * NEW.quantity_fulfilled, 2);
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Function EXECUTE lockdown restated (0004 pattern): CREATE OR
-- REPLACE preserves the ACL, but the replace must not be the thing
-- that silently reopens direct calls if a hotfix ever granted them.
-- Trigger firing does not consult EXECUTE.
REVOKE ALL ON FUNCTION orders_derive_total() FROM PUBLIC;
REVOKE ALL ON FUNCTION orders_validate_money() FROM PUBLIC;
REVOKE ALL ON FUNCTION fill_order_item() FROM PUBLIC;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_backend') THEN
    RAISE NOTICE 'role app_backend does not exist; skipping function revokes';
    RETURN;
  END IF;
  REVOKE ALL ON FUNCTION orders_derive_total() FROM app_backend;
  REVOKE ALL ON FUNCTION orders_validate_money() FROM app_backend;
  REVOKE ALL ON FUNCTION fill_order_item() FROM app_backend;
END $$;
