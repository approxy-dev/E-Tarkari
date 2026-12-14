-- =====================================================================
-- 0013 — Delivery execution facts (T6.06).
--
-- The delivery walk itself needs no new state machine:
-- `enforce_order_transition` (0001) already judges
-- rider_assigned -> picked_up -> delivered, rider_assigned ->
-- ready_for_pickup (the drop, clearing rider_id) and picked_up ->
-- cancelled (the failed delivery — there is deliberately no
-- `delivery_failed` status), refuses delivery before
-- `delivery_verified_at` when a code hash exists, and
-- `order_status_effects` writes the rider earning, the paid COD
-- payment, the prepaid refund and the rider-free flip. What the
-- schema could not yet say:
--
--   * WHY an accepted assignment was cancelled. A rider who
--     dropped an order (accepted row cancelled by the drop
--     trigger) was indistinguishable from a cancelled offer, so
--     the T6.05 pull listing could hand the order straight back
--     to the rider who just dropped it (phase6-notes §5.3, the
--     revisit owed here). `cancel_reason` records the two
--     API-driven cancellations of an accepted assignment —
--     'rider_drop' and 'delivery_failed' — and stays NULL for
--     every trigger-side cancellation (winner accepted, rider
--     went offline), which is exactly the distinction pull
--     needs: a dropped order is excluded from the dropper's
--     listing and claim; push already never re-asks (any prior
--     assignment row excludes), and an admin assign may still
--     override. The CHECK keeps the reason on cancelled rows
--     only, so a live assignment can never carry one.
--
--   * That a rider REPORTED a failed delivery, pending the
--     admin/store confirm the roadmap requires. The order stays
--     `picked_up` (goods are with the rider; no status invents
--     itself), and the report triple — when, by whom, why — is
--     the flag the confirm endpoint judges. All three columns
--     move together (CHECK): a reason without a reporter, or a
--     stamp without a reason, is a row nobody can act on. The
--     partial index serves the pending-confirm scan (reported,
--     still picked up) without indexing order history.
--
--   * How many wrong delivery codes were tried. The code is 4
--     digits (10,000 values, phase4-notes §7.2); the API rate
--     bucket is cache-backed and deliberately fail-open, so the
--     attempt count that locks verification lives in the
--     database, incremented in the same transaction that audits
--     the failed attempt. The API locks at its policy bound
--     (delivery.rules.ts); the CHECK only keeps the count sane.
--
-- No grant changes: `app_backend` already holds SELECT/UPDATE on
-- `orders` and `rider_assignments` (0002 revokes only the
-- ledgers, stock and wallets), and these are ordinary columns on
-- those rows under the existing guards.
--
-- Forward-only. Do NOT add BEGIN;/COMMIT; — scripts/db.mjs applies
-- each file with `psql -1 -f`, which already wraps it in a
-- transaction.
-- =====================================================================

ALTER TABLE rider_assignments
  ADD COLUMN cancel_reason TEXT,
  ADD CONSTRAINT chk_assignment_cancel_reason CHECK (
    cancel_reason IS NULL
    OR (status = 'cancelled'
        AND cancel_reason IN ('rider_drop', 'delivery_failed'))
  );

ALTER TABLE orders
  ADD COLUMN delivery_code_attempts INT NOT NULL DEFAULT 0
    CONSTRAINT chk_delivery_code_attempts CHECK (delivery_code_attempts >= 0),
  ADD COLUMN delivery_failure_reported_at TIMESTAMPTZ,
  ADD COLUMN delivery_failure_reported_by UUID REFERENCES users(id),
  ADD COLUMN delivery_failure_reason TEXT,
  ADD CONSTRAINT chk_delivery_failure_report CHECK (
    (delivery_failure_reported_at IS NULL
     AND delivery_failure_reported_by IS NULL
     AND delivery_failure_reason IS NULL)
    OR (delivery_failure_reported_at IS NOT NULL
        AND delivery_failure_reported_by IS NOT NULL
        AND delivery_failure_reason IS NOT NULL
        AND btrim(delivery_failure_reason) <> ''
        AND length(delivery_failure_reason) <= 500)
  );

CREATE INDEX idx_orders_delivery_failure_pending
  ON orders(delivery_failure_reported_at)
  WHERE delivery_failure_reported_at IS NOT NULL
    AND status = 'picked_up';
