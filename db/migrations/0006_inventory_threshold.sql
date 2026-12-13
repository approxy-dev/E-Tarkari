-- =====================================================================
-- 0006 — Inventory low-stock threshold (T3.08, ADR 0021).
--
-- Stock quantities change only through inventory_movements (0001
-- trigger) and app_backend holds no INSERT/UPDATE/DELETE on
-- `inventory` at all (0002). That lockdown also blocks the one
-- inventory column that is configuration rather than stock:
-- low_stock_threshold. This migration adds the narrow escape hatch:
--
--   * set_low_stock_threshold(store, product, threshold): a
--     SECURITY DEFINER function that updates exactly that one column
--     of exactly one product, and only for an acting user
--     (app.user_id) who is an admin, the store's owner, or a manager
--     of the store — the same write audience the API enforces, checked
--     again inside the function so a direct call as app_backend
--     cannot set an arbitrary store's threshold by naming it.
--   * Two indexes the T3.08 read surfaces keyset on: the store shelf
--     order for the inventory list, and (product_id, id DESC) for a
--     product's movement history in ledger order.
--
-- Forward-only. Do NOT add BEGIN;/COMMIT; — scripts/db.mjs applies each
-- file with `psql -1 -f`, which already wraps it in a transaction.
-- =====================================================================

-- 1) The threshold setter -----------------------------------------------------
--
-- Actor guard, deliberately stricter than revoke_recovery_codes()
-- (0004): there an empty app.user_id is allowed for owner-role ops,
-- because the argument names the very user whose codes die and the
-- guard only compares the two. Here the arguments name a store the
-- caller may have no relation to, so an absent actor proves nothing
-- and is refused — otherwise app_backend could skip set_config and
-- write any store's threshold, which is the hole this function must
-- not reopen. Owner-role maintenance must therefore declare an
-- authorized actor (set_config('app.user_id', <owner-or-admin-id>))
-- exactly as the API's withTx does. As with 0004, this is not a
-- defence against SQL injection: raw SQL as app_backend could
-- set_config a victim's id first. The boundary is that application
-- code paths which never set an actor, or set the wrong one, fail
-- loudly instead of silently crossing stores.
--
-- Membership is read from the live tables, not asserted by the
-- caller: the actor must be an active, non-deleted user who is an
-- admin, the store's owner (role store_owner), or a manager in
-- store_staff (role store_staff). Plain staff may read inventory
-- but not configure it, matching the API write audience. The product
-- must be a live product of that store and the store itself live;
-- a product of another store is refused with the same error as a
-- non-member, so the function is not an existence oracle either.
--
-- Only low_stock_threshold is written. quantity_on_hand and
-- reserved_qty are unreachable through this function — they remain
-- ledger-only. Returns the previous and new threshold so the API can
-- write its audit row (inventory.threshold_update) in the same
-- transaction without a racy pre-read. The inventory row is locked
-- FOR UPDATE, so concurrent threshold writes serialize on it (the
-- same row the movement trigger locks).
CREATE FUNCTION set_low_stock_threshold(
  p_store_id   UUID,
  p_product_id UUID,
  p_threshold  NUMERIC
)
RETURNS TABLE (previous_threshold NUMERIC, low_stock_threshold NUMERIC)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_text TEXT := current_setting('app.user_id', true);
  v_actor      UUID;
  v_previous   NUMERIC;
BEGIN
  IF p_threshold IS NULL OR p_threshold < 0 THEN
    RAISE EXCEPTION 'low stock threshold must be zero or more'
      USING ERRCODE = 'check_violation';
  END IF;

  IF v_actor_text IS NULL
     OR v_actor_text !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
    RAISE EXCEPTION 'FORBIDDEN: low-stock threshold needs an acting user'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  v_actor := v_actor_text::uuid;

  IF NOT EXISTS (
    SELECT 1
      FROM stores s
      JOIN products p
        ON p.id = p_product_id AND p.store_id = s.id AND p.deleted_at IS NULL
      JOIN users u
        ON u.id = v_actor AND u.deleted_at IS NULL AND u.status = 'active'
     WHERE s.id = p_store_id
       AND s.deleted_at IS NULL
       AND (u.role = 'admin'
            OR (u.role = 'store_owner' AND s.owner_id = v_actor)
            OR (u.role = 'store_staff' AND EXISTS (
                  SELECT 1 FROM store_staff ss
                   WHERE ss.store_id = s.id
                     AND ss.user_id = v_actor
                     AND ss.role = 'manager')))
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN: acting user may not configure this store''s inventory'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT i.low_stock_threshold INTO v_previous
    FROM inventory i
   WHERE i.product_id = p_product_id
     FOR UPDATE;
  IF NOT FOUND THEN
    -- The product-insert trigger creates this row; its absence is
    -- corruption, not a caller error, so it is not dressed as one.
    RAISE EXCEPTION 'no stock row for product %', p_product_id;
  END IF;

  UPDATE inventory i
     SET low_stock_threshold = p_threshold
   WHERE i.product_id = p_product_id;

  RETURN QUERY SELECT v_previous, p_threshold;
END;
$$;

-- EXECUTE is revoked from PUBLIC and granted only to app_backend,
-- keeping the 0004 rule that PUBLIC executes no schema-owned function.
REVOKE ALL ON FUNCTION set_low_stock_threshold(UUID, UUID, NUMERIC) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_backend') THEN
    GRANT EXECUTE ON FUNCTION set_low_stock_threshold(UUID, UUID, NUMERIC)
      TO app_backend;
  END IF;
END $$;

-- 2) Read indexes -------------------------------------------------------------
--
-- The inventory list is the store's live products in shelf order
-- (sort_order, name_en, id) — the products list order (T3.06) — but
-- including inactive products, which idx_products_store_cat (partial
-- on is_active) cannot serve. This partial index matches the list
-- predicate exactly and also serves the management product list.
CREATE INDEX idx_products_store_shelf
  ON products(store_id, sort_order, name_en, id)
  WHERE deleted_at IS NULL;

-- Movement history is ledger order (id DESC — the BIGSERIAL is the
-- append order, and an id cursor round-trips exactly where a
-- timestamptz cursor would need microsecond care). The 0001 index
-- (product_id, created_at DESC) cannot serve that ordering for one
-- product's history; this one can. Store-wide history joins through
-- products and scans the ledger newest-first, bounded by LIMIT.
CREATE INDEX idx_inv_mov_product_id
  ON inventory_movements(product_id, id DESC);
