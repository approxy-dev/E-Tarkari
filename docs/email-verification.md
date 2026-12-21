# Email verification (mobile verification pending Sparrow)

Registration requires BOTH an email address and a Nepali mobile
number on every surface (customer web, E-Tarkari app, E-Rider app,
store-owner console). Login/verification accepts email OR mobile.

Current pilot mode:

- `EMAIL_VERIFICATION_ENABLED=true` — email OTP via SMTP works now.
- `SMS_VERIFICATION_ENABLED=false` — mobile OTP is present but
  disabled; the UI shows "Mobile verification is not working yet.
  Please use email verification for now; mobile verification will be
  added later." and the API refuses the SMS channel.
- Production boots in email-only mode without Sparrow, but requires
  SMTP credentials. At least one verification channel must be on.

Gmail SMTP env (app password, never the account password; enter only
in Render env / secure entry, never in chat or git):

```
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=<gmail address>
SMTP_PASS=<gmail app password>
SMTP_FROM=<gmail address or "E-Tarkari <gmail address>">
```

Email OTP codes are hashed at rest (migration `0033_email_otp.sql`,
`otp_codes.channel`/`email`), expire, have cooldown + per-email and
per-IP daily caps, and request responses are uniform
(anti-enumeration) exactly like SMS OTP.

Re-enable mobile verification later: set
`SMS_VERIFICATION_ENABLED=true`, `SMS_PROVIDER=sparrow`,
`SMS_API_KEY`, `SMS_SENDER_ID=ETARKARI` (after Sparrow verification
and sender-ID approval). No code change needed.

Neon: migration 0033 must be applied to the Neon production database
before deploying this code there.
