-- =====================================================================
-- 0019 — Notification core (T7.06, gap G6).
--
-- `notifications` (0001) carries `template_key` + `params` beside a
-- rendered `title`/`body`, but had no dedupe key, no attempt count
-- and no retry state — a dispatcher (T7.07) could neither claim
-- work safely nor tell a delivered row from a queued one. This
-- migration adds the dispatch state and nothing else; the writers
-- are `NotificationService.enqueue` (in the caller's transaction),
-- the reader/dispatcher is T7.07.
--
-- Columns:
--   * `dedupe_key` — one row per event + entity + user + channel,
--     composed by the service (`<event>:<entity>:<user>:<channel>`).
--     Nullable: rows written outside the service (none today) and
--     any future ad-hoc notice stay insertable; the unique index is
--     partial so nulls never collide. A replayed enqueue is
--     `ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL
--     DO NOTHING`, so idempotent retries cannot double-notify.
--   * `status` — `pending` (queued for push/sms dispatch), `sent`
--     (in-app rows are born `sent`: inserting the row IS delivery
--     to the inbox; push/sms flip when the provider accepts),
--     `failed` (attempts exhausted, T7.07), `skipped` (nothing to
--     send to — e.g. no device token, T7.07). Existing rows (none
--     in any seeded database; the table had no writer before this
--     task) default to `pending`, the safe reading: unknown rows
--     are treated as undelivered rather than silently delivered.
--   * `attempts` / `last_error` / `next_attempt_at` — the retry
--     state the dispatcher advances with backoff. `next_attempt_at`
--     defaults to `now()` so a fresh push/sms row is claimable at
--     once; `last_error` is the provider failure summary, never a
--     rendered body (bodies can carry names/amounts).
--
-- Indexes:
--   * `uq_notifications_dedupe` — the partial unique above.
--   * `idx_notifications_dispatch` — the T7.07 claim scan:
--     pending push/sms rows in due order. Partial on the claimable
--     set so sent history never bloats the scan; `created_at, id`
--     break ties oldest-first.
--   * `idx_notifications_inbox` — the T7.07 inbox keyset walk
--     (one user's in-app rows, newest first, id tiebreaker). The
--     0001 `idx_notifications_user` mixes channels, so an inbox
--     page would filter push/sms rows out of every scan;
--     `idx_notifications_unread` stays for the badge count.
--
-- Grants: `app_backend` held blanket INSERT/SELECT/UPDATE/DELETE
-- from the default privileges. UPDATE is tightened to the dispatch
-- columns only — a bug (or a compromised query path) must not be
-- able to rewrite a rendered title/body, re-address a row to
-- another user, or forge `read_at` history beyond marking read.
-- INSERT/SELECT stay (the enqueue writer and the inbox reader);
-- DELETE stays for anonymisation (T7.01 deletes a user's rows).
-- Column-level UPDATE still allows the dispatcher's claim/advance
-- and the inbox's mark-read, which is the whole update surface.
--
-- Forward-only. No BEGIN;/COMMIT; — scripts/db.mjs applies each
-- file with `psql -1 -f`.
-- =====================================================================

ALTER TABLE notifications
  ADD COLUMN dedupe_key VARCHAR(200),
  ADD COLUMN status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sent', 'failed', 'skipped')),
  ADD COLUMN attempts INT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  ADD COLUMN last_error TEXT,
  ADD COLUMN next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE UNIQUE INDEX uq_notifications_dedupe
  ON notifications (dedupe_key)
  WHERE dedupe_key IS NOT NULL;

CREATE INDEX idx_notifications_dispatch
  ON notifications (next_attempt_at, created_at, id)
  WHERE status = 'pending' AND channel IN ('push', 'sms');

CREATE INDEX idx_notifications_inbox
  ON notifications (user_id, created_at DESC, id DESC)
  WHERE channel = 'in_app';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_backend') THEN
    RAISE NOTICE 'role app_backend does not exist; skipping notification grant tightening';
    RETURN;
  END IF;

  EXECUTE 'REVOKE UPDATE ON notifications FROM app_backend';
  EXECUTE 'GRANT UPDATE (status, attempts, last_error, next_attempt_at, sent_at, read_at)
             ON notifications TO app_backend';
END $$;
