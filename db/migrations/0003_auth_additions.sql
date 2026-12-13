-- =====================================================================
-- 0003 — Phase 2 auth additions.
--
--   * refresh_tokens: rotation families, so reuse of a rotated token can
--     revoke the entire chain instead of just that one row.
--   * user_mfa: TOTP secrets (AES-256-GCM ciphertext), mandatory for admin.
--   * user_recovery_codes: single-use fallback codes, HMAC-SHA256 hashed.
--
-- Forward-only. Do NOT add BEGIN;/COMMIT; — scripts/db.mjs applies each file
-- with `psql -1 -f`, which already wraps it in a transaction (0002 sets the
-- precedent; 0001 only has them because of its origin).
--
-- Privileges: db:up runs
--   ALTER DEFAULT PRIVILEGES FOR ROLE etarkari_owner IN SCHEMA public
--     GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_backend;
-- so every table created below is already fully granted to app_backend. The
-- security work is therefore REVOKE, never GRANT. Only REVOKEs follow.
--
-- No audit triggers are attached to these tables on purpose. audit_row_change()
-- copies the whole row into audit_logs; for user_mfa that means the encrypted
-- TOTP secret, and for user_recovery_codes the code hash. Audit rows are
-- readable by more roles and kept for years, so copying credential material
-- there would widen the blast radius instead of narrowing it. Auth events
-- (auth.mfa_enrolled, auth.recovery_code_used, ...) are written by the API as
-- explicit audit_logs rows carrying no secret material — see the spec §7.3.
-- =====================================================================

-- 1) Refresh-token rotation chain ---------------------------------------------
ALTER TABLE refresh_tokens
  ADD COLUMN family_id    UUID NOT NULL DEFAULT gen_random_uuid(),
  -- ON DELETE SET NULL, not the default NO ACTION: a cleanup job that prunes
  -- expired tokens must never be blocked by a newer row pointing back at it.
  ADD COLUMN replaced_by  UUID REFERENCES refresh_tokens(id) ON DELETE SET NULL,
  ADD COLUMN client       VARCHAR(10) NOT NULL DEFAULT 'mobile' CHECK (client IN ('mobile', 'web')),
  ADD COLUMN last_used_at TIMESTAMPTZ;

CREATE INDEX idx_refresh_family  ON refresh_tokens(family_id);
CREATE INDEX idx_refresh_expires ON refresh_tokens(expires_at);

-- 2) TOTP ---------------------------------------------------------------------
CREATE TABLE user_mfa (
  user_id        UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  -- AES-256-GCM blob: version(1) || nonce(12) || tag(16) || ciphertext.
  -- Encrypted with ENCRYPTION_KEY (versions in ENCRYPTION_KEY_VERSION); the key
  -- never reaches the database. Do not introduce a second key variable for this.
  secret_enc     BYTEA NOT NULL CHECK (octet_length(secret_enc) >= 29),
  enabled_at     TIMESTAMPTZ,               -- NULL until the first code is confirmed
  last_used_step BIGINT NOT NULL DEFAULT 0, -- 30 s step counter, replay protection
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3) Recovery codes -----------------------------------------------------------
CREATE TABLE user_recovery_codes (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash  TEXT NOT NULL,                -- HMAC-SHA256 with HMAC_KEY; never the code itself
  used_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, code_hash)
);

CREATE INDEX idx_recovery_user ON user_recovery_codes(user_id) WHERE used_at IS NULL;

-- 4) Least privilege ----------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_backend') THEN
    -- Recovery codes: append-only from the application's point of view. A code
    -- is inserted when MFA is enrolled and afterwards may only be *consumed*.
    -- Consuming is an UPDATE, so a blanket REVOKE UPDATE would break the
    -- feature; consuming is exposed through consume_recovery_code() below
    -- instead, which keeps "single use" a database guarantee rather than an
    -- application convention and makes the check-and-mark atomic.
    REVOKE UPDATE, DELETE ON user_recovery_codes FROM app_backend;

    -- MFA secrets may be rotated (UPDATE: rotate secret, set enabled_at,
    -- advance last_used_step) but must not be bulk-deleted; removal happens by
    -- deleting the user (cascade) or by the API disabling MFA explicitly.
    REVOKE DELETE ON user_mfa FROM app_backend;
  END IF;
END $$;

-- Consume a recovery code exactly once.
--
-- Returns true only for the caller that flips used_at from NULL. Two concurrent
-- attempts with the same code therefore cannot both succeed: the UPDATE takes a
-- row lock and the second one finds used_at already set, matching no row.
--
-- SECURITY DEFINER because app_backend has no UPDATE on the table. search_path
-- is pinned so the function cannot be hijacked by a shadowing object.
CREATE FUNCTION consume_recovery_code(p_user_id UUID, p_code_hash TEXT)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH consumed AS (
    UPDATE user_recovery_codes
       SET used_at = now()
     WHERE user_id = p_user_id
       AND code_hash = p_code_hash
       AND used_at IS NULL
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM consumed);
$$;

REVOKE ALL ON FUNCTION consume_recovery_code(UUID, TEXT) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_backend') THEN
    GRANT EXECUTE ON FUNCTION consume_recovery_code(UUID, TEXT) TO app_backend;
  END IF;
END $$;
