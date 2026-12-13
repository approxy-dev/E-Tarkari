-- =====================================================================
-- 0007 — Order accept timeout setting + pending scan index (T4.10).
--
-- The order-expiry job auto-cancels `pending` orders the store did
-- not accept within `order_accept_timeout_minutes`. The setting is
-- seeded here (30 minutes) with ON CONFLICT DO NOTHING: re-applying
-- the seed — or applying it to a database where an admin already
-- tuned the value — must never reset the operator's choice back to
-- the default. The job validates the stored JSON on every run
-- (integer minutes, 5..1440) and falls back to 30 for anything
-- malformed, so a bad console write cannot mass-cancel orders.
--
-- The partial index serves the job's candidate scan: only pending
-- orders, oldest placed first. The deadline itself is computed in
-- the job's SQL (scheduled orders get a later deadline than
-- placed_at + timeout; see maintenance-jobs.ts), but every
-- deadline is at least placed_at + timeout, so placed_at order is
-- the scan order and the index bounds the work to live pendings.
--
-- Forward-only. Do NOT add BEGIN;/COMMIT; — scripts/db.mjs applies
-- each file with `psql -1 -f`, which already wraps it in a
-- transaction.
-- =====================================================================

INSERT INTO platform_settings (key, value, description) VALUES
  ('order_accept_timeout_minutes', '30',
   'Minutes a store has to accept a pending order before the order-expiry job auto-cancels it (store_timeout)')
ON CONFLICT (key) DO NOTHING;

CREATE INDEX idx_orders_pending_placed
  ON orders(placed_at)
  WHERE status = 'pending';
