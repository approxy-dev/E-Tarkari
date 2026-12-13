-- =====================================================================
-- 0005 — Object-storage uploads (T3.02, roadmap gap G4).
--
--   * file_uploads: one row per presigned-upload grant. The row is the
--     authority on who may confirm/attach a storage key, for what
--     purpose, and until when; the bytes live in the storage adapter
--     (local disk in development, S3-compatible later — T11.04).
--   * delete_expired_file_uploads(): the SECURITY DEFINER escape hatch
--     the expiry cleanup job uses, because app_backend gets no DELETE
--     on the table (see privileges below).
--
-- Forward-only. Do NOT add BEGIN;/COMMIT; — scripts/db.mjs applies each
-- file with `psql -1 -f`, which already wraps it in a transaction.
--
-- No audit trigger on purpose, for the 0003 reason: audit_row_change()
-- copies the whole row, and a private storage_key is a locator for a
-- KYC document / return photo. The API writes explicit audit rows
-- (upload.create / upload.confirm / upload.download) carrying purpose
-- and ids only — never the key.
-- =====================================================================

-- 1) The upload grant --------------------------------------------------------
--
-- Status is pending -> confirmed, or pending -> expired. There is no
-- 'attached' status: attaching means another table stores the fileKey
-- (stores.logo_url, rider_documents.file_key, ...), and that table's
-- own constraints decide whether a key may be reused. Marking the row
-- attached here would need every future module to write back into this
-- table and would forbid legitimate reuse (one image in extra_images
-- and as a banner) for no integrity gain — assertOwnedConfirmedUpload
-- in the API re-checks owner + purpose + confirmed at attach time.
--
-- expires_at bounds the *upload window* (create -> PUT -> confirm),
-- not the life of a confirmed file: a confirmed product image does not
-- expire an hour after upload.
CREATE TABLE file_uploads (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- CASCADE like user_mfa/device_tokens: account deletion is a soft
  -- delete in production, and a hard delete must not be blocked by an
  -- upload row. The bytes become orphans in that case; the row is the
  -- only index to them, so an orphan sweep is a T11.04 lifecycle item,
  -- documented in docs/phase3-notes.md §2.
  owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose       VARCHAR(30) NOT NULL CHECK (purpose IN (
                  'store_logo', 'store_banner', 'product_image',
                  'category_image', 'banner_image',
                  'rider_document', 'return_photo')),
  -- Server-generated, never a user filename: '<purpose>/<uuid>.<ext>'.
  -- The CHECK pins that shape so a row can never name a path outside
  -- the purpose prefix, whatever a future caller inserts.
  storage_key   TEXT NOT NULL UNIQUE CHECK (
                  storage_key ~ '^(store_logo|store_banner|product_image|category_image|banner_image|rider_document|return_photo)/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp|pdf)$'),
  content_type  VARCHAR(50) NOT NULL CHECK (content_type IN (
                  'image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  -- Declared size, enforced exactly at PUT/confirm by the API. The
  -- 10 MiB ceiling is the largest per-purpose cap (rider_document);
  -- per-purpose caps live in one API constants file, this CHECK is the
  -- backstop that no purpose can ever exceed.
  size_bytes    BIGINT NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10485760),
  status        VARCHAR(20) NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending', 'confirmed', 'expired')),
  expires_at    TIMESTAMPTZ NOT NULL,
  confirmed_at  TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_file_upload_confirmed_at
    CHECK ((status = 'confirmed') = (confirmed_at IS NOT NULL)),
  -- The three declarations must agree: the key's purpose prefix is the
  -- row's purpose, its extension is the content type's, and PDF is
  -- rider_document-only. The API policy enforces this first; this is
  -- the backstop that keeps a hand-written INSERT from minting a
  -- public-purpose row pointing at a private-shaped key or vice versa.
  CONSTRAINT chk_file_upload_key_matches CHECK (
    storage_key LIKE purpose || '/%'
    AND (storage_key LIKE '%.jpg') = (content_type = 'image/jpeg')
    AND (storage_key LIKE '%.png') = (content_type = 'image/png')
    AND (storage_key LIKE '%.webp') = (content_type = 'image/webp')
    AND (storage_key LIKE '%.pdf') = (content_type = 'application/pdf')
    AND (content_type <> 'application/pdf' OR purpose = 'rider_document'))
);

-- Owner lookups (status/download/attach checks) and the expiry sweep.
CREATE INDEX idx_file_uploads_owner_status
  ON file_uploads(owner_user_id, status);
CREATE INDEX idx_file_uploads_expiry
  ON file_uploads(expires_at) WHERE status IN ('pending', 'expired');

-- 2) Least privilege ---------------------------------------------------------
--
-- Default privileges grant app_backend full CRUD on new tables (0003
-- header), so the work here is REVOKE, then re-grant the narrow column
-- sets the API actually uses:
--
--   * INSERT only the grant columns. status/confirmed_at/created_at
--     are not insertable, so the API cannot mint a pre-confirmed row
--     that skipped the byte checks; every row starts pending.
--   * UPDATE only status + confirmed_at (confirm, lazy expiry). The
--     owner, purpose, key, type and size of a grant are immutable from
--     the runtime role — rewriting owner_user_id would hand a private
--     document to another account.
--   * No DELETE. Expiry cleanup goes through the definer function
--     below, which can only delete rows whose upload window has
--     closed; a confirmed row cannot be deleted by the API at all.
--   * SELECT stays table-wide: the API reads its own grants back, and
--     ownership is enforced in the WHERE clause (404, not 403).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_backend') THEN
    REVOKE INSERT, UPDATE, DELETE ON file_uploads FROM app_backend;
    GRANT INSERT (id, owner_user_id, purpose, storage_key, content_type,
                  size_bytes, expires_at)
      ON file_uploads TO app_backend;
    GRANT UPDATE (status, confirmed_at) ON file_uploads TO app_backend;
  END IF;
END $$;

-- 3) Expiry cleanup ----------------------------------------------------------
--
-- Deletes up to p_limit rows whose upload window has closed (pending
-- past expires_at, or already marked expired) and returns their
-- storage keys so the caller can delete the bytes best-effort. Rows go
-- first, bytes second: a crash between the two leaves an orphan object
-- (invisible, lifecycle-swept later), never a confirmed-looking row
-- pointing at missing bytes. Bounded batches keep one run from
-- holding a long delete; the job is hourly and idempotent, so a
-- backlog drains over successive runs.
--
-- SECURITY DEFINER because app_backend has no DELETE (above);
-- search_path pinned like consume_recovery_code(). EXECUTE is revoked
-- from PUBLIC and granted only to app_backend, keeping the 0004 rule
-- that PUBLIC executes no schema-owned function.
CREATE FUNCTION delete_expired_file_uploads(
  p_now   TIMESTAMPTZ DEFAULT now(),
  p_limit INT DEFAULT 500
)
RETURNS TABLE (storage_key TEXT)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  DELETE FROM file_uploads
   WHERE id IN (SELECT id
                  FROM file_uploads
                 WHERE status = 'expired'
                    OR (status = 'pending'
                        AND expires_at <= COALESCE(p_now, now()))
                 ORDER BY expires_at
                 -- NULL/oversized limits cannot unbound the batch.
                 LIMIT LEAST(GREATEST(COALESCE(p_limit, 500), 0), 5000))
  RETURNING storage_key;
$$;

REVOKE ALL ON FUNCTION delete_expired_file_uploads(TIMESTAMPTZ, INT) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_backend') THEN
    GRANT EXECUTE ON FUNCTION delete_expired_file_uploads(TIMESTAMPTZ, INT)
      TO app_backend;
  END IF;
END $$;
