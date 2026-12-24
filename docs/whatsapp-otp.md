# WhatsApp OTP — Boss setup steps (Meta WhatsApp Business Cloud API)

**Dormant for now.** Final auth shape: registration requires
email + mobile, the code goes to the **email only**, the phone is
stored unverified, and login is by email. No phone-code UI is
selected. The WhatsApp sender ships behind config so a phone-code
login can be switched on later without a code change; these steps
are for whenever Boss decides to enable it.

Until the steps below are done, the API boots normally, email OTP
works, and the WhatsApp channel answers "not available"
(`channel: not_available`; `GET /app/config` reports
`whatsappVerificationEnabled: false`). Nothing breaks by waiting,
and filling the variables alone does not change the UI — clients
still send email codes until a phone-code option is selected.

**Never paste the access token in chat, git, or a screenshot.**
It goes only into Render env (step 6), the same rule as the Gmail
app password and the R2 keys.

## What you need first

- A Facebook account you control (for Meta Business).
- A phone number for E-Tarkari's WhatsApp Business account. It must
  **not** already be registered on the normal WhatsApp or WhatsApp
  Business **app** — Meta refuses numbers that are. Use a fresh SIM
  / number you control long-term; this number becomes the sender
  customers see. A personal number you chat from will not work
  unless you delete its WhatsApp account first (not recommended).
- The business name customers should see, e.g. `E-Tarkari`.

## Step 1 — Meta Business + app

1. Go to <https://business.facebook.com> and create (or open) the
   Meta Business account for E-Tarkari.
2. Go to <https://developers.facebook.com/apps>, **Create app**,
   choose the **Business** type, name it e.g. `E-Tarkari`, and link
   it to that Business account.
3. In the app dashboard, add the **WhatsApp** product
   (**Add products → WhatsApp → Set up**). This creates a WhatsApp
   Business Account (WABA) and a free Meta test number you can use
   to try sending before your real number is approved.

## Step 2 — Register the real phone number

1. Open **WhatsApp Manager** (<https://business.facebook.com/wa/manage/>)
   → **Phone numbers → Add phone number**.
2. Enter the E-Tarkari number and the display name (`E-Tarkari`).
   The display name goes through Meta review; it must match the
   business and not be a generic word.
3. Verify ownership with the SMS/call code Meta sends to that
   number, and set the two-step verification PIN when asked
   (keep the PIN somewhere safe, not in chat).
4. Wait until the number shows **Connected** and the display name
   is **Approved**. Business verification (documents) may be asked
   for to raise sending limits; without it Meta caps
   business-initiated conversations per day, which is fine for the
   pilot but must be done before real launch volume.

## Step 3 — Phone number ID

In the developer app: **WhatsApp → API Setup**. It lists each
number with its **Phone number ID** (a long numeric ID — not the
phone number itself). That ID is `WHATSAPP_PHONE_NUMBER_ID`.

## Step 4 — Permanent access token (system user)

The token on the API Setup page expires in 24 hours — do **not**
use it in Render. Create a permanent one:

1. **Meta Business Settings → Users → System users → Add.** Name it
   e.g. `etarkari-api`, role **Admin**.
2. **Assign assets**: give the system user the E-Tarkari app and
   the WhatsApp Business Account, both with full control.
3. **Generate new token**: select the E-Tarkari app, set expiry to
   **Never**, and tick the permissions
   `whatsapp_business_messaging` and
   `whatsapp_business_management`.
4. Copy the token once, straight into Render (step 6). Meta will
   not show it again; if lost, generate a new one and replace it.

## Step 5 — Authentication template

OTP codes must use an **Authentication** category template (Meta
policy; a marketing/utility template for codes gets rejected or
reclassified).

1. **WhatsApp Manager → Message templates → Create template.**
2. Category **Authentication**, name `etarkari_otp`, language
   **English (US)** — this must match `WHATSAPP_OTP_TEMPLATE_LANG`
   (`en_US` unless you approve the template in another language and
   change the env to match, e.g. `en`).
3. The body carries the code as its single variable `{{1}}`
   (Meta's preset authentication wording, e.g. "{{1}} is your
   verification code. Do not share this code."). Keep the security
   disclaimer / expiry lines Meta offers if you like; the API sends
   only the code as the body parameter.
4. Submit and wait for **Approved** (usually minutes to a day).
   A template that is not approved cannot be sent; Meta answers
   with an error and the API logs `meta_error_<code>`.

Note: if Meta's template editor forces a copy-code **button** onto
the template, tell Junior before testing — the API currently sends
the body parameter only, and a button parameter would be a small
follow-up change. Do not rename the template to work around it.

## Step 6 — Paste into Render

Render dashboard → **etarkari-api → Environment**. Set:

```
WHATSAPP_PHONE_NUMBER_ID=<phone number ID from step 3>
WHATSAPP_ACCESS_TOKEN=<permanent token from step 4>
WHATSAPP_OTP_TEMPLATE_NAME=etarkari_otp
WHATSAPP_OTP_TEMPLATE_LANG=en_US
```

All three of ID/token/template must be set together: setting only
some refuses the boot and names the missing variables (that is
deliberate — a half-pasted env must not silently disable phone
login). Leaving all three blank keeps email-only mode. Save and
redeploy.

**Order matters:** migration `0034_whatsapp_otp.sql` must be
applied to the Neon production database before (or with) deploying
this code — WhatsApp codes need the new channel value.

## Step 7 — Test

1. `GET https://etarkari-api.onrender.com/api/v1/app/config` →
   `whatsappVerificationEnabled: true`.
2. Request a login code with a phone identifier through the API
   (the UI does not offer this yet): the code should arrive on
   WhatsApp from the E-Tarkari number, and verifying it logs the
   account with that phone in. Signup still requires email +
   mobile with the code to email — a phone-code signup is refused.
3. If no message arrives, check the Render logs for
   `WhatsApp OTP send failed ... meta_error_<code>`:
   `190` = token expired/wrong, `132001` = template name/language
   does not exist or is not approved, `131030` = recipient not in
   the allowed list (test-number restriction), `131031`/`368` =
   account restricted. The code and token are never in the logs.

## Costs and limits (check before launch)

Meta charges per authentication conversation/message by country
and caps business-initiated conversations per 24 h by tier
(unverified accounts start low). Confirm current Nepal pricing and
complete business verification before relying on WhatsApp OTP at
volume. The API's own caps still apply: per-phone daily OTP cap,
resend cooldown, and per-IP daily cap, shared with the other
channels' semantics.

No webhook is needed for sending OTPs. Delivery/read webhooks can
be added later if delivery tracking is wanted.
