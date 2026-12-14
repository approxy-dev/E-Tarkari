-- =====================================================================
-- 0022 — Retention purge indexes (T11.09, data protection + ops).
--
-- The retention decisions themselves live in
-- docs/runbooks/data-protection.md §3; this migration only makes the
-- daily `retention-purge` API job's scans indexed. The job (as
-- `app_backend`, null actor) deletes:
--
--   * notifications — read rows older than 180 days, unread rows
--     older than 365 days, `status = 'pending'` never (an
--     undelivered push/SMS row is a stuck queue, not history; the
--     queue-depth alert owns it). `app_backend` already holds
--     DELETE on `notifications` (0019 kept it for anonymisation),
--     so no grant changes here.
--   * device_tokens — `last_seen_at` older than 180 days. Dead
--     tokens are already pruned on provider evidence
--     (`DeviceNotRegistered`, T11.05); this bounds tokens whose
--     device simply never came back. DELETE already held.
--
-- Deliberately NOT purged, and no index/grant added for it:
-- `audit_logs` is evidence. `app_backend` holds no UPDATE/DELETE on
-- it (0002) and the append-only trigger refuses row changes; the
-- retention decision is keep-and-archive under owner control
-- (data-protection.md §3), never a silent job delete.
-- `rider_location_history` retention stays partition DROP under the
-- owner-role cron (scripts/partition-maintenance.sh); DDL is not
-- granted to `app_backend`.
--
-- Indexes:
--   * `idx_notifications_retention` — the purge scan is global by
--     age; the existing indexes are per-user or dispatch-partial.
--     Partial on the purgeable set so pending rows never bloat it.
--   * `idx_device_tokens_last_seen` — the stale-token scan; the
--     existing index is per-user.
--
-- Forward-only. No BEGIN;/COMMIT; — scripts/db.mjs applies each
-- file with `psql -1 -f`.
-- =====================================================================

CREATE INDEX idx_notifications_retention
  ON notifications (created_at)
  WHERE status <> 'pending';

CREATE INDEX idx_device_tokens_last_seen
  ON device_tokens (last_seen_at);
