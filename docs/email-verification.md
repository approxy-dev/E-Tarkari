# Verification — email code, email + mobile at registration

Final shape on the customer surfaces (customer web, E-Tarkari
app, E-Rider app):

- **Register** requires **email + mobile**. The one-time code goes
  to the **email only** (Brevo HTTPS API in production, Gmail
  SMTP fallback — see below); the phone is format-validated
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

- `EMAIL_VERIFICATION_ENABLED=true` — email OTP via Brevo HTTPS
  (primary) or SMTP (fallback).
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
  requires a mail provider while email verification is on:
  `BREVO_API_KEY` + `EMAIL_FROM`, or the full `SMTP_*` set. At
  least one verification channel (email, SMS, or fully configured
  WhatsApp) must be on.
- Every mail send is capped at 8 seconds and fails fast as a
  provider error; an OTP request never hangs on a blocked port.

## Why Brevo, not Gmail SMTP, on Render

Render's free tier blocks outbound SMTP ports (587/465/25).
Verified live 2026-12-25: Redis healthy, but the Gmail SMTP send
hung ~120s and ended `provider_error` — no OTP email ever left.
Brevo's transactional API is plain HTTPS
(`POST https://api.brevo.com/v3/smtp/email`), unaffected by the
SMTP block. Free plan: 300 emails/day, and a single verified
sender address is enough — no domain, no card. When
`BREVO_API_KEY` is set it is used and SMTP is ignored; SMTP stays
the fallback for local dev and any future host that allows it.

## Boss setup steps (one API key, ~5 minutes)

1. Go to **brevo.com** → **Sign up free**. Register with your
   email (e.g. `sumitparki1@gmail.com`), confirm the account from
   the email Brevo sends, and finish the short profile questions.
   Choose the **Free** plan; no card.
2. **Verify the sender address.** In Brevo: top-right menu →
   **Senders & IP** (or **Settings → Senders & IP**) → **Senders**
   tab → **Add a sender**. Name: `E-Tarkari`, email:
   `approxydev@gmail.com` (the address already set as `EMAIL_FROM`
   in `render.yaml`; if you would rather send from
   `sumitparki1@gmail.com`, add that instead and set `EMAIL_FROM`
   to `E-Tarkari <sumitparki1@gmail.com>` in Render in step 4).
   Brevo emails that inbox a verification link — open it and click
   **Verify**. The sender must show as verified, or sends are
   rejected.
3. **Create the API key.** Top-right menu → **SMTP & API** →
   **API Keys** tab → **Generate a new API key**, name it
   `etarkari-api`. Copy the key (shown once). It must start with
   **`xkeysib-`**. Brevo also issues SMTP keys starting
   `xsmtpsib-` on the SMTP tab — those only work for the SMTP
   relay and Brevo's HTTPS API rejects them with 401 "Key not
   found", so no OTP email leaves (verified live 2026-12-25:
   register code never arrived for exactly this reason). If your
   copied key starts with `xsmtpsib-`, you are on the wrong tab.
   Do **not** paste the key in chat or git.
4. **Paste it into Render only.** Render dashboard →
   **etarkari-api** → **Environment** → **Add Environment
   Variable**: key `BREVO_API_KEY`, value = the copied key. Check
   `EMAIL_FROM` is `E-Tarkari <approxydev@gmail.com>` (add it if
   missing, matching the sender you verified in step 2). Save —
   Render redeploys/restarts the API automatically.
5. **Test:** open the live web login, request a code for your
   email. It should arrive within seconds from the verified
   sender. If it does not, check etarkari-api logs for
   `brevo_status=` (401 = wrong key, 400 = sender not verified).

That is the only manual step: one free Brevo account, one verified
sender, one API key pasted into Render.

Brevo env:

```
BREVO_API_KEY=<from brevo.com SMTP & API, Render env only>
EMAIL_FROM=E-Tarkari <approxydev@gmail.com>
```

Gmail SMTP fallback env (app password, never the account password;
enter only in Render env / secure entry, never in chat or git).
Note: useless on Render free (SMTP ports blocked) — local/VPS only:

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
