-- =====================================================================
-- 0024 — Pending TOTP rotation secret (security fix).
--
-- Rotating an enabled MFA factor used to replace `secret_enc` in place
-- at enroll/start, so a stolen session alone could kill the working
-- authenticator (and lock the owner out) before any proof of the
-- current factor. The pending secret now lives in its own columns:
-- the enabled factor keeps working until enroll/confirm swaps the
-- pending secret in atomically. `pending_created_at` bounds how long
-- a started-but-unconfirmed rotation stays confirmable (enforced in
-- the API). First-time enrollment still uses `secret_enc` with
-- `enabled_at IS NULL`, unchanged.
--
-- Forward-only. No BEGIN;/COMMIT; — scripts/db.mjs applies each file
-- with `psql -1 -f`, which already wraps it in a transaction.
-- Privileges: app_backend already holds UPDATE on user_mfa (0003 only
-- revoked DELETE), and column privileges are not used on this table,
-- so no grant changes are needed.
-- =====================================================================

ALTER TABLE user_mfa
  -- Same AES-256-GCM blob shape as secret_enc (0003), same purpose.
  ADD COLUMN pending_secret_enc BYTEA
    CHECK (pending_secret_enc IS NULL OR octet_length(pending_secret_enc) >= 29),
  ADD COLUMN pending_created_at TIMESTAMPTZ,
  -- The pair is set and cleared together; one without the other is a
  -- bug, and the database says so.
  ADD CONSTRAINT user_mfa_pending_pair
    CHECK ((pending_secret_enc IS NULL) = (pending_created_at IS NULL));
