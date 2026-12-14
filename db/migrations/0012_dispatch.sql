-- =====================================================================
-- 0012 — Dispatch radius setting + stale-offer scan index (T6.04).
--
-- The push dispatch model itself needs no new table or guard:
-- `rider_assignments`, `guard_rider_assignment` and
-- `apply_assignment_accept` (0001) already do the atomic work —
-- an accept assigns the order, busies the rider and cancels the
-- other open offers in the accepting transaction, and the
-- `uq_one_accepted_rider` partial unique makes a second winner
-- impossible. What was missing is the tuning knob the roadmap
-- names and the index the expiry job scans:
--
--   * `dispatch_radius_m` seeded at 5000 — the same radius
--     `available_orders_for_rider` defaults to (0001), so the
--     push offers and the T6.05 pull listing cover the same
--     ground until an operator tunes one. ON CONFLICT DO NOTHING
--     (the 0007 pattern): re-applying the seed, or applying it
--     where an admin already tuned the value, never resets the
--     operator's choice. The API validates the stored JSON on
--     every dispatch (integer metres, 100..50000) and falls back
--     to 5000 for anything malformed, so a bad console write
--     cannot offer work across the district or to nobody.
--   * A partial index on the offered assignments' expiry, so the
--     assignment-expiry job (every 15 seconds; offers live 30)
--     scans only open offers, oldest expiry first, instead of
--     the whole assignment history. `idx_assign_rider` (0001)
--     already serves the rider's own open-offer list.
--
-- No grant changes: `app_backend` already holds SELECT/INSERT/
-- UPDATE on `rider_assignments` and SELECT on `platform_settings`
-- (0002 revokes only the ledgers, stock and wallets), and the
-- dispatch writes are ordinary row writes under the 0001 guards.
--
-- Forward-only. Do NOT add BEGIN;/COMMIT; — scripts/db.mjs applies
-- each file with `psql -1 -f`, which already wraps it in a
-- transaction.
-- =====================================================================

INSERT INTO platform_settings (key, value, description) VALUES
  ('dispatch_radius_m', '5000',
   'Metres from the store within which online KYC riders are offered a ready order (push dispatch)')
ON CONFLICT (key) DO NOTHING;

CREATE INDEX idx_assign_offered_expiry
  ON rider_assignments(expires_at)
  WHERE status = 'offered';
