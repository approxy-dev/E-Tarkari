-- =====================================================================
-- 0018 — Audit browsing indexes (T7.05).
--
-- `GET /admin/audit` and `GET /stores/:id/audit` walk
-- `audit_logs` newest first, `(created_at, id)` descending,
-- optionally filtered by entity, actor, action and a time
-- window. 0001 already indexes two of those axes:
-- `idx_audit_entity (entity_type, entity_id, created_at DESC)`
-- and `idx_audit_actor (actor_user_id, created_at DESC)`.
-- The other walks had no index but the primary key:
--
--   * unfiltered and `from`/`to`-bounded pages — the console's
--     default view and every incident window — sorted the
--     whole append-only table per page;
--   * `action`-filtered pages (`action=store.approve`) — the
--     headline forensic filter — likewise.
--
-- Two indexes close that, both ending in the `id` tiebreaker
-- the keyset cursor orders by, so a page is an index range
-- scan in order with no sort:
--
--   * `idx_audit_created (created_at DESC, id DESC)`
--   * `idx_audit_action_created (action, created_at DESC, id DESC)`
--
-- The store-scoped read rides `idx_audit_created` and judges
-- scope per row through the entity tables' primary keys; a
-- dedicated store index would need a store column the trail
-- deliberately does not carry (entity ownership is judged by
-- current rows, phase7-notes §5).
--
-- Write cost is one more index entry per audit row on an
-- append-only table — the same trade `idx_audit_entity` and
-- `idx_audit_actor` already made, for the read surface the
-- trail exists to serve. Plain CREATE INDEX (not
-- CONCURRENTLY): migrations run in one transaction via
-- `psql -1` (the 0002 precedent), and the pilot table is
-- small; revisit if the trail outgrows a maintenance window.
--
-- No grant change: `app_backend` already holds SELECT (and
-- INSERT for the writers) on `audit_logs`, with UPDATE/DELETE
-- revoked by 0002 — browsing needs nothing widened.
--
-- Forward-only. No BEGIN;/COMMIT; — scripts/db.mjs applies
-- each file with `psql -1 -f`.
-- =====================================================================

CREATE INDEX idx_audit_created
  ON audit_logs (created_at DESC, id DESC);

CREATE INDEX idx_audit_action_created
  ON audit_logs (action, created_at DESC, id DESC);
