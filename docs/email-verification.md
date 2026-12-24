# Verification — email code, email + mobile at registration

Final shape on the customer surfaces (customer web, E-Tarkari
app, E-Rider app):

- **Register** requires **email + mobile**. The one-time code goes
  to the **email only** (Gmail SMTP); the phone is format-validated
  and stored **unverified** (`phone_verified_at` stays NULL).
  `fullName` is optional and defaults to `''`; role is still
  required on mobile (customer is implicit on web).
- **Login** is by **email** code.
- No phone-code UI is selected now. WhatsApp (Meta Cloud API) and
  Sparrow SMS code stay **dormant behind config**: the server paths
  exist (a phone `identifier` resolves to the WhatsApp channel,
  explicit `channel: 'sms'` to SMS) but clients do not select them,
  signup refuses a non-email channel, and WhatsApp answers
  `channel: not_available` until its variables are configured
  (`docs/whatsapp-otp.md`, for later).
- The store-owner console still registers with both email and
  phone plus a password.

Current pilot mode:

- `EMAIL_VERIFICATION_ENABLED=true` — email OTP via SMTP works now.
- WhatsApp variables are placeholders: absent entirely boots fine,
  partial config refuses the boot naming the missing ones, fully
  configured enables the dormant channel (`GET /app/config`
  reports `whatsappVerificationEnabled`).
- `SMS_VERIFICATION_ENABLED=false` — Sparrow SMS OTP is present
  but disabled; re-enable later with
  `SMS_VERIFICATION_ENABLED=true`, `SMS_PROVIDER=sparrow`,
  `SMS_API_KEY`, `SMS_SENDER_ID=ETARKARI` after Sparrow
  verification and sender-ID approval. No code change needed.
- Production boots email-only without Sparrow/WhatsApp, but
  requires SMTP credentials while email verification is on. At
  least one verification channel (email, SMS, or fully configured
  WhatsApp) must be on.

Gmail SMTP env (app password, never the account password; enter
only in Render env / secure entry, never in chat or git):

```
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=<gmail address>
SMTP_PASS=<gmail app password>
SMTP_FROM=<gmail address or "E-Tarkari <gmail address>">
```

OTP codes are hashed at rest (migrations `0033_email_otp.sql`,
`0034_whatsapp_otp.sql`; `otp_codes.channel` is
`sms`/`email`/`whatsapp`), expire, have cooldown + per-identifier
and per-IP daily caps, and request responses are uniform
(anti-enumeration) on every channel. WhatsApp codes hash with a
channel prefix, so a WhatsApp code can never verify as SMS (or
vice versa) for the same phone. `users.phone` stays NOT NULL:
registration always collects it.

Neon: migrations 0033 and 0034 must be applied to the Neon
production database before deploying this code there.
