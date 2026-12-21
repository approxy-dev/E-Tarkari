-- 0033: email OTP channel beside SMS.
--
-- Verification can be done by email or mobile. While Sparrow sender-ID
-- approval is pending, email (Gmail SMTP) is the working channel and
-- mobile verification is disabled by config; this migration makes the
-- OTP table channel-aware so both paths share cooldown/cap/attempt
-- semantics. Existing rows are SMS codes for a phone.
--
-- users.email / email_verified_at already exist (0001, CITEXT, unique
-- among live users), so no users change is needed: registration now
-- requires email + phone at the API layer and sets email_verified_at
-- when the email code proves possession.

ALTER TABLE otp_codes
  ADD COLUMN channel VARCHAR(10) NOT NULL DEFAULT 'sms'
    CHECK (channel IN ('sms', 'email')),
  ADD COLUMN email CITEXT;

ALTER TABLE otp_codes ALTER COLUMN phone DROP NOT NULL;

ALTER TABLE otp_codes
  ADD CONSTRAINT chk_otp_identifier CHECK (
    (channel = 'sms' AND phone IS NOT NULL AND email IS NULL)
    OR (channel = 'email' AND email IS NOT NULL AND phone IS NULL)
  );

CREATE INDEX idx_otp_email ON otp_codes(email, created_at DESC)
  WHERE email IS NOT NULL;

-- Grants: otp_codes table privileges for app_backend already exist
-- (0002/default privileges); new columns inherit table-level grants.
