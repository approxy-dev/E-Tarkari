-- =====================================================================
-- 0016 — Dispatch ops jobs: stale-ready threshold + scan indexes
-- (T6.10).
--
-- The two jobs themselves need no new table or guard:
--
--   * `stale-ready-order-alert` reads `orders` /
--     `rider_assignments` and re-offers through the existing
--     dispatch path (0001 guards, 0012 radius setting);
--   * `rider-location-staleness` flips `riders.status` and
--     cancels open offers, the same writes the rider's own
--     offline transition makes (T6.03).
--
-- What was missing is the tuning knob and the scan indexes:
--
--   * `stale_ready_order_alert_minutes` seeded at 15 — how long
--     an order may sit `ready_for_pickup` with no accepted
--     assignment before operations is alerted. ON CONFLICT DO
--     NOTHING (the 0007/0012 pattern): re-applying the seed, or
--     applying it where an admin already tuned the value, never
--     resets the operator's choice. The API validates the stored
--     JSON on every run (integer minutes, 5..240) and falls back
--     to 15 for anything malformed, so a bad console write cannot
--     alert on every fresh order or silence the alert for a day.
--     The rider-location threshold is deliberately not a
--     setting: the roadmap fixes it at 10 minutes, like the
--     30-second offer TTL is a dispatch constant, not a knob.
--   * A partial index on ready orders' `ready_at`, so the
--     five-minute stale scan reads only orders waiting for a
--     rider, oldest ready first, instead of the whole order
--     history.
--   * A partial index on online riders' `location_updated_at`,
--     so the every-minute staleness scan reads only online
--     riders, longest-silent first. `idx_riders_online_location`
--     (0001) serves the geographic candidate search; it cannot
--     answer "who has not pinged".
--
-- No grant changes: `app_backend` already holds SELECT on
-- `platform_settings`/`orders` and SELECT/UPDATE on `riders` /
-- `rider_assignments` (0002 revokes only the ledgers, stock and
-- wallets), and both jobs write ordinary rows under the 0001
-- guards.
--
-- Forward-only. Do NOT add BEGIN;/COMMIT; — scripts/db.mjs applies
-- each file with `psql -1 -f`, which already wraps it in a
-- transaction.
-- =====================================================================

INSERT INTO platform_settings (key, value, description) VALUES
  ('stale_ready_order_alert_minutes', '15',
   'Minutes an order may sit ready_for_pickup with no accepted rider assignment before the stale-ready-order-alert job alerts operations and re-dispatches')
ON CONFLICT (key) DO NOTHING;

CREATE INDEX idx_orders_ready_pickup_ready_at
  ON orders(ready_at)
  WHERE status = 'ready_for_pickup';

CREATE INDEX idx_riders_online_location_updated
  ON riders(location_updated_at)
  WHERE status = 'online';
