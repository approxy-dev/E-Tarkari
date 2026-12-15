-- =====================================================================
-- 0025 — Rider registration drafts, document types, review SLA,
-- rejection reason codes (redesign Phase F).
--
-- Self-registration is a resumable 3-step draft (personal ->
-- citizenship/license/vehicle + documents -> submit/review), so the
-- draft lives in its own table until submit materialises/updates the
-- `riders` KYC profile. Identity numbers in the draft get exactly the
-- riders treatment: AES-256-GCM ciphertext + HMAC duplicate hash,
-- never plaintext, redacted from audit snapshots. Partial uniques on
-- the hashes stop two live drafts claiming one citizenship/license;
-- an approved draft is excluded because by then the `riders` unique
-- is the guard (and the draft row is kept as the review record).
--
-- `vehicle_photo` joins the document types (citizenship front/back,
-- license, vehicle photo, selfie). The value is added here and first
-- used by later transactions, per PostgreSQL enum rules.
--
-- Review SLA: submit stamps `review_sla_due_at` (setting
-- `rider_kyc_review_sla_hours`, default 48) on both the draft and the
-- rider profile so the admin queue can sort by breach risk.
-- Rejection is a code, not free text alone: the code is what the
-- rider app translates EN/NE; the note stays for the reviewer detail.
--
-- Forward-only. No BEGIN;/COMMIT; — scripts/db.mjs applies each file
-- with `psql -1 -f`. Privileges: default privileges grant app_backend
-- DML on new owner-created tables; DELETE is revoked below (drafts
-- and their documents are records, retention is an owner job).
-- =====================================================================

ALTER TYPE rider_doc_type ADD VALUE IF NOT EXISTS 'vehicle_photo';

ALTER TABLE riders
  ADD COLUMN kyc_submitted_at TIMESTAMPTZ,
  ADD COLUMN kyc_sla_due_at TIMESTAMPTZ,
  ADD COLUMN kyc_rejection_reason_code VARCHAR(40)
    CHECK (kyc_rejection_reason_code IS NULL OR kyc_rejection_reason_code IN (
      'document_unreadable', 'document_mismatch', 'license_expired',
      'vehicle_mismatch', 'photo_unclear', 'duplicate_account', 'other'));

CREATE TABLE rider_registration_drafts (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id               UUID NOT NULL UNIQUE REFERENCES users(id),
  status                VARCHAR(20) NOT NULL DEFAULT 'draft'
                          CHECK (status IN ('draft', 'submitted', 'under_review', 'approved', 'rejected')),
  current_step          SMALLINT NOT NULL DEFAULT 1 CHECK (current_step BETWEEN 1 AND 3),
  full_name             VARCHAR(255),
  address_text          VARCHAR(500),
  home_location         GEOGRAPHY(POINT, 4326),
  citizenship_no_enc    BYTEA,
  citizenship_no_hash   BYTEA,
  license_no_enc        BYTEA,
  license_no_hash       BYTEA,
  license_expiry        DATE,
  vehicle_type          vehicle_type,
  vehicle_number        VARCHAR(30),
  consent_version       VARCHAR(20),
  consent_at            TIMESTAMPTZ,
  submitted_at          TIMESTAMPTZ,
  review_sla_due_at     TIMESTAMPTZ,
  reviewed_by           UUID REFERENCES users(id),
  reviewed_at           TIMESTAMPTZ,
  rejection_reason_code VARCHAR(40)
                          CHECK (rejection_reason_code IS NULL OR rejection_reason_code IN (
                            'document_unreadable', 'document_mismatch', 'license_expired',
                            'vehicle_mismatch', 'photo_unclear', 'duplicate_account', 'other')),
  rejection_note        TEXT,
  resubmit_count        INT NOT NULL DEFAULT 0 CHECK (resubmit_count >= 0),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Identity halves are set together (ciphertext without its hash
  -- could never be duplicate-checked, and vice versa).
  CONSTRAINT chk_draft_citizenship_pair
    CHECK ((citizenship_no_enc IS NULL) = (citizenship_no_hash IS NULL)),
  CONSTRAINT chk_draft_license_pair
    CHECK ((license_no_enc IS NULL) = (license_no_hash IS NULL)),
  CONSTRAINT chk_draft_consent_pair
    CHECK ((consent_version IS NULL) = (consent_at IS NULL)),
  CONSTRAINT chk_draft_submitted_stamp
    CHECK (status = 'draft' OR submitted_at IS NOT NULL),
  CONSTRAINT chk_draft_rejection_code
    CHECK (status <> 'rejected' OR rejection_reason_code IS NOT NULL)
);

CREATE UNIQUE INDEX uq_draft_citizenship_hash
  ON rider_registration_drafts (citizenship_no_hash)
  WHERE citizenship_no_hash IS NOT NULL AND status <> 'approved';
CREATE UNIQUE INDEX uq_draft_license_hash
  ON rider_registration_drafts (license_no_hash)
  WHERE license_no_hash IS NOT NULL AND status <> 'approved';
CREATE UNIQUE INDEX uq_draft_vehicle_number
  ON rider_registration_drafts (vehicle_number)
  WHERE vehicle_number IS NOT NULL AND status <> 'approved';
CREATE INDEX idx_draft_review_queue
  ON rider_registration_drafts (review_sla_due_at, submitted_at)
  WHERE status IN ('submitted', 'under_review');

CREATE TABLE rider_registration_documents (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  draft_id   UUID NOT NULL REFERENCES rider_registration_drafts(id) ON DELETE CASCADE,
  doc_type   rider_doc_type NOT NULL,
  file_key   TEXT NOT NULL,
  status     kyc_status NOT NULL DEFAULT 'pending',
  reviewed_by UUID REFERENCES users(id),
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (draft_id, doc_type)
);

CREATE TRIGGER trg_rider_registration_drafts_updated
  BEFORE UPDATE ON rider_registration_drafts
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_rider_registration_documents_updated
  BEFORE UPDATE ON rider_registration_documents
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
-- Audit the draft lifecycle with identity columns redacted (the
-- riders precedent); the API never writes a second row for this.
CREATE TRIGGER trg_audit_rider_registration_drafts_i
  AFTER INSERT ON rider_registration_drafts
  FOR EACH ROW EXECUTE FUNCTION audit_row_change(
    'citizenship_no_enc,citizenship_no_hash,license_no_enc,license_no_hash,address_text,home_location,vehicle_number,rejection_note');
CREATE TRIGGER trg_audit_rider_registration_drafts_u
  AFTER UPDATE ON rider_registration_drafts
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION audit_row_change(
    'citizenship_no_enc,citizenship_no_hash,license_no_enc,license_no_hash,address_text,home_location,vehicle_number,rejection_note');

INSERT INTO platform_settings (key, value, description) VALUES
  ('rider_kyc_review_sla_hours', '48',
   'Hours from rider registration submit within which KYC review should be decided')
ON CONFLICT (key) DO NOTHING;

REVOKE DELETE ON rider_registration_drafts, rider_registration_documents FROM app_backend;
