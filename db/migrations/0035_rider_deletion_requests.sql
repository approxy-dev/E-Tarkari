-- =====================================================================
-- 0035 — Rider account-deletion requests (admin-mediated erasure).
--
-- Policy: a rider cannot self-delete (`DELETE /me` is customer-only).
-- A rider asks for deletion; only an admin may approve it, and
-- approval (or an admin-initiated delete) is TWO-STAGE:
--
--   1. Temporary delete (the trash section): the rider is moved
--      out of the working platform — account `suspended`, rider
--      forced offline, sessions revoked, login/refresh blocked —
--      but nothing is erased, so an admin can restore them.
--      A WORKING rider cannot even move to temporary delete:
--      online/busy, an active delivery or a live package
--      reservation blocks stage 1. Remaining COD, unpaid
--      earnings or an open payout do NOT block stage 1.
--   2. Permanent delete: only from temporary-deleted, and only
--      once no work or money is open (COD outstanding,
--      online/busy, active delivery, live package reservation,
--      unpaid earnings, open payout — judged in the API, the
--      anonymisation blocker set). This is the existing
--      anonymisation scrub; history is retained anonymised.
--
-- While a rider is merely suspended (not temporary-deleted) the
-- reversible tool is the status PATCH, which forces the rider
-- offline and revokes sessions without erasing anything.
--
-- One row per request; history is kept (approved/rejected/cancelled
-- rows stay, so "the rider asked, the admin decided" is provable
-- after the account itself is anonymised — `rider_user_id` points at
-- the retained, scrubbed `users` row). The partial unique index is
-- the race guard for "at most one pending request per rider": two
-- concurrent creates cannot both land, whatever the API checked.
--
-- Forward-only; no BEGIN;/COMMIT; (scripts/db.mjs applies each file
-- with `psql -1 -f`, the 0002 precedent). DELETE is revoked from
-- `app_backend`: requests are decided or cancelled, never erased.
-- =====================================================================

CREATE TABLE rider_deletion_requests (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rider_user_id UUID NOT NULL REFERENCES users(id),
  reason        VARCHAR(500),
  status        VARCHAR(20) NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  reviewed_by   UUID REFERENCES users(id),
  review_reason VARCHAR(500),
  reviewed_at   TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_rider_deletion_reason
    CHECK (reason IS NULL OR length(btrim(reason)) > 0),
  -- The decision stamp matches the status: pending is undecided,
  -- cancelled is the rider's own withdrawal (stamped, no reviewer),
  -- approved/rejected are an admin's decision (stamped, reviewed).
  CONSTRAINT chk_rider_deletion_review_stamp CHECK (
    (status = 'pending' AND reviewed_at IS NULL AND reviewed_by IS NULL)
    OR (status = 'cancelled' AND reviewed_at IS NOT NULL AND reviewed_by IS NULL)
    OR (status IN ('approved', 'rejected')
        AND reviewed_at IS NOT NULL AND reviewed_by IS NOT NULL)
  ),
  -- A rejection must say why; no other status carries a review
  -- reason (an approval's record is the `user.anonymise` audit row).
  CONSTRAINT chk_rider_deletion_review_reason CHECK (
    (status = 'rejected' AND review_reason IS NOT NULL
      AND length(btrim(review_reason)) > 0)
    OR (status <> 'rejected' AND review_reason IS NULL)
  )
);

-- At most one pending request per rider — the idempotent-create race
-- guard (the API returns the existing pending row on a repeat ask).
CREATE UNIQUE INDEX uq_rider_deletion_request_pending
  ON rider_deletion_requests (rider_user_id) WHERE status = 'pending';
-- The admin queue: one status, newest first.
CREATE INDEX idx_rider_deletion_requests_status_created
  ON rider_deletion_requests (status, created_at DESC, id DESC);
-- The rider's own latest request.
CREATE INDEX idx_rider_deletion_requests_rider_created
  ON rider_deletion_requests (rider_user_id, created_at DESC, id DESC);

CREATE TRIGGER trg_rider_deletion_requests_updated
  BEFORE UPDATE ON rider_deletion_requests
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Grants: local default privileges (db/init) already give
-- `app_backend` full CRUD on new tables, but a managed database
-- (Neon) may not carry those defaults for the role that applies
-- this migration, so state the grant explicitly — SELECT/INSERT/
-- UPDATE only, DELETE revoked either way (history, see header).
REVOKE ALL ON TABLE rider_deletion_requests FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_backend') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE rider_deletion_requests TO app_backend;
    REVOKE DELETE ON TABLE rider_deletion_requests FROM app_backend;
  END IF;
END $$;

-- =====================================================================
-- Temporary-delete state on the account row.
--
-- Not a new `account_status` enum value: `temporarily_deleted` in
-- the enum would need every status check in auth/session/admin to
-- learn it, and a missed one would let a trashed rider sign in.
-- Instead the account is `suspended` (every existing gate already
-- refuses login, refresh and session issue for suspended) and the
-- three columns below mark WHY — the trash section is
-- `temporary_deleted_at IS NOT NULL`, restore clears them and
-- reactivates, permanent delete anonymises and clears them. The
-- constraint keeps the marker and the status from drifting apart:
-- a temporary-deleted account is always suspended, and the
-- by/reason stamps are all-or-nothing.
-- =====================================================================

ALTER TABLE users
  ADD COLUMN temporary_deleted_at TIMESTAMPTZ,
  ADD COLUMN temporary_deleted_by UUID REFERENCES users(id),
  ADD COLUMN temporary_deleted_reason VARCHAR(500),
  ADD CONSTRAINT chk_users_temporary_deleted CHECK (
    (temporary_deleted_at IS NULL
      AND temporary_deleted_by IS NULL
      AND temporary_deleted_reason IS NULL)
    OR (temporary_deleted_at IS NOT NULL
      AND temporary_deleted_by IS NOT NULL
      AND temporary_deleted_reason IS NOT NULL
      AND length(btrim(temporary_deleted_reason)) > 0
      AND status = 'suspended'
      AND deleted_at IS NULL)
  );

-- The Temporary Deleted section: trashed riders, newest first.
CREATE INDEX idx_users_temporary_deleted
  ON users (temporary_deleted_at DESC, id DESC)
  WHERE temporary_deleted_at IS NOT NULL AND deleted_at IS NULL;

-- The admin's temporary-delete reason must not be copied into the
-- audit trail by the row-change trigger (0017 redaction pattern):
-- permanent delete clears it, and the trigger would otherwise
-- preserve it in `old_data` exactly when it is erased.
DROP TRIGGER trg_audit_users_u ON users;
CREATE TRIGGER trg_audit_users_u AFTER UPDATE ON users FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status OR OLD.phone IS DISTINCT FROM NEW.phone OR OLD.deleted_at IS DISTINCT FROM NEW.deleted_at)
  EXECUTE FUNCTION audit_row_change('password_hash,phone,email,full_name,temporary_deleted_reason');

-- =====================================================================
-- Work gates for a temporary-deleted rider (database backstop).
--
-- The API refuses first (login/refresh via `suspended`, go-online,
-- package list/reserve/confirm, dispatch candidates, admin
-- assign); these triggers are the floor under an API bug or a
-- hand-run update: a trashed rider cannot flip online/busy,
-- cannot be inserted an assignment, cannot accept an offer made
-- before the trash move, and cannot reserve a package.
-- =====================================================================

CREATE FUNCTION guard_rider_not_temporary_deleted() RETURNS trigger AS $$
BEGIN
  IF NEW.status <> 'offline' AND EXISTS (
    SELECT 1 FROM users
     WHERE id = NEW.user_id AND temporary_deleted_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'rider is temporary-deleted and cannot go online';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_riders_temporary_deleted
  BEFORE INSERT OR UPDATE OF status ON riders
  FOR EACH ROW EXECUTE FUNCTION guard_rider_not_temporary_deleted();

CREATE FUNCTION guard_package_reservation_rider() RETURNS trigger AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM riders r
    JOIN users u ON u.id = r.user_id
     WHERE r.id = NEW.rider_id AND u.temporary_deleted_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'rider is temporary-deleted and cannot reserve packages';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_package_reservation_rider_guard
  BEFORE INSERT ON package_reservations
  FOR EACH ROW EXECUTE FUNCTION guard_package_reservation_rider();

-- `guard_rider_assignment` (0001), verbatim plus the
-- temporary-deleted refusal on insert and on accept.
CREATE OR REPLACE FUNCTION guard_rider_assignment() RETURNS trigger AS $$
DECLARE o orders%ROWTYPE; r riders%ROWTYPE;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT * INTO o FROM orders WHERE id = NEW.order_id;
    IF o.status <> 'ready_for_pickup' OR o.rider_id IS NOT NULL THEN
      RAISE EXCEPTION 'order % is not waiting for a rider', NEW.order_id;
    END IF;
    SELECT * INTO r FROM riders WHERE id = NEW.rider_id;
    IF EXISTS (SELECT 1 FROM users
                WHERE id = r.user_id AND temporary_deleted_at IS NOT NULL) THEN
      RAISE EXCEPTION 'rider is temporary-deleted and cannot be assigned';
    END IF;
    IF r.kyc_status <> 'approved' OR r.status <> 'online' THEN
      RAISE EXCEPTION 'rider is not available (must be KYC-approved and online)';
    END IF;
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    IF OLD.status IN ('rejected','expired','cancelled') THEN RAISE EXCEPTION 'assignment is already %', OLD.status; END IF;
    IF OLD.status = 'accepted' AND NEW.status <> 'cancelled' THEN RAISE EXCEPTION 'an accepted assignment can only be cancelled'; END IF;
    IF OLD.status = 'offered' AND NEW.status = 'accepted' AND now() > OLD.expires_at THEN
      RAISE EXCEPTION 'the offer has expired';
    END IF;
    IF OLD.status = 'offered' AND NEW.status = 'accepted' AND EXISTS (
      SELECT 1 FROM riders r
      JOIN users u ON u.id = r.user_id
       WHERE r.id = NEW.rider_id AND u.temporary_deleted_at IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'rider is temporary-deleted and cannot accept assignments';
    END IF;
    IF NEW.status IN ('accepted','rejected') THEN NEW.responded_at := COALESCE(NEW.responded_at, now()); END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Trigger functions are not API-callable (0004 pattern).
REVOKE ALL ON FUNCTION guard_rider_not_temporary_deleted() FROM PUBLIC;
REVOKE ALL ON FUNCTION guard_package_reservation_rider() FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_backend') THEN
    REVOKE ALL ON FUNCTION guard_rider_not_temporary_deleted() FROM app_backend;
    REVOKE ALL ON FUNCTION guard_package_reservation_rider() FROM app_backend;
    REVOKE ALL ON FUNCTION guard_rider_assignment() FROM app_backend;
  END IF;
END $$;
