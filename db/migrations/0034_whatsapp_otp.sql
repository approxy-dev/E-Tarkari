-- 0034: WhatsApp OTP channel (dormant).
--
-- Final auth shape: registration requires email + mobile, the code
-- goes to the email only, and the phone is stored format-validated
-- but unverified (phone_verified_at stays NULL). Login is by email.
-- No phone-code UI is selected now.
--
-- This migration only prepares the dormant phone-code path: a
-- 'whatsapp' channel beside 'sms'/'email' in otp_codes, for the
-- Meta WhatsApp Business Cloud API sender that ships behind config
-- (docs/whatsapp-otp.md). Like SMS it addresses a phone and never
-- an email. The channel column is VARCHAR(10) (0033), wide enough
-- for 'whatsapp' (8).
--
-- users is deliberately unchanged: phone stays NOT NULL because
-- registration always collects it.

ALTER TABLE otp_codes
  DROP CONSTRAINT otp_codes_channel_check,
  ADD CONSTRAINT otp_codes_channel_check
    CHECK (channel IN ('sms', 'email', 'whatsapp'));

ALTER TABLE otp_codes
  DROP CONSTRAINT chk_otp_identifier,
  ADD CONSTRAINT chk_otp_identifier CHECK (
    (channel IN ('sms', 'whatsapp') AND phone IS NOT NULL AND email IS NULL)
    OR (channel = 'email' AND email IS NOT NULL AND phone IS NULL)
  );

-- Grants: otp_codes table privileges for app_backend already
-- exist; no new objects need grants.
