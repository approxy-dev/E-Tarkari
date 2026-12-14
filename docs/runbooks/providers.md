# Runbook: providers (SMS, payments, push)

T11.05. The Sparrow SMS, eSewa ePay v2, Khalti ePayment and Expo
Push adapters are implemented against each provider's public
documented contract (citations and proof: `docs/phase11-notes.md`
§5), but **no provider account or credential exists yet**. Every
provider therefore stays off until the owner actions below are
done, and the system is fully usable without them:

> **Decision record — COD-only pilot is valid.** With
> `ESEWA_ENABLED=false` and `KHALTI_ENABLED=false` (the defaults),
> online initiation and callbacks refuse `501 NOT_IMPLEMENTED`
> before writing anything; cash on delivery and wallet payments
> (and their refunds) work end to end. Enabling a provider is a
> deliberate per-provider act: credentials + sandbox proof first,
> production second. Nothing in this file is a real credential —
> every `<placeholder>` comes from the provider account.

General rules for all four providers:

- **Key custody.** Secrets live only in `deploy/.env.api` (or the
  host's secret store), never in git, chat, tickets or logs. The
  API never logs secrets, signatures, OTPs, device tokens or
  provider payloads. Rotate by issuing a new credential in the
  provider dashboard, updating the env, restarting the API, then
  revoking the old one; a leaked secret is revoked first and
  investigated second.
- **Sandbox before production, always.** Prove one full payment /
  SMS / push in the provider's test environment against staging,
  record the result in `docs/phase11-notes.md` §5, then flip the
  env set to production values. Never test with production
  credentials and real money to "see if it works".
- **Rollback is one env flip.** Setting `ESEWA_ENABLED=false` /
  `KHALTI_ENABLED=false`, or switching `SMS_PROVIDER` /
  `PUSH_PROVIDER`, and restarting disables the provider without a
  deploy. In-flight pending payments stay pending and are
  reconciled manually; they are never auto-failed by a rollback.
- **Callback reachability.** Payment return routes must be
  reachable from the customer's browser over HTTPS at the public
  API host: `GET /api/v1/webhooks/payments/esewa/return` (+
  `/failure`) and `GET /api/v1/webhooks/payments/khalti/return`.
  There is no server-to-server webhook registration to file with
  either provider for the documented flows; the browser return
  plus our own status check / lookup is the confirmation.
- **Client handoff landed (T11.06).** Web and mobile checkout
  and wallet top-up offer eSewa/Khalti exactly when public
  config enables them (`esewaEnabled`/`khaltiEnabled`); both
  flags off renders the disabled coming-soon and the COD pilot
  is unchanged. Web initiation POSTs eSewa's signed form /
  navigates to Khalti; mobile opens Khalti's URL and eSewa
  through the API auto-submit handoff page
  (`GET /api/v1/webhooks/payments/esewa/handoff`, signature-
  checked — `Linking.openURL` cannot POST a form). Set
  `PAYMENT_RETURN_REDIRECT_URL=https://<web-host>/<locale>/payments/return`
  so browser returns land on the storefront result page, which
  polls the payment record for the verdict instead of trusting
  the outcome parameter; mobile polls on return to the
  foreground. Enabling a provider in env is therefore now
  sufficient to offer it in the apps — sandbox proof first,
  as above, and update the store listing copy in the same
  change (`docs/store-listing.md`, conditional payment copy).

## 1. Sparrow SMS (OTP + notification SMS)

Implemented: send via the documented
`POST http://api.sparrowsms.com/v2/sms/` form contract
(`token`, `from`, `to`, `text`), documented error-code mapping,
the existing daily budget guard (`SMS_DAILY_BUDGET`) ahead of
every send. Not implemented: delivery receipts — Sparrow's
public guide documents an incoming-SMS webhook but no domestic
delivery-receipt contract, so a `200` means "queued", and
delivery is confirmed by the customer receiving the OTP.

Owner actions:

1. Create the Sparrow account; buy credits; register the sender
   identity and get it NTA-approved (the `from` value).
2. Copy the dashboard API token. Set in `deploy/.env.api`:
   `SMS_PROVIDER=sparrow`, `SMS_API_KEY=<dashboard token>`,
   `SMS_SENDER_ID=<approved sender id>`. Boot refuses
   `sparrow` without both, naming the missing variable.
3. **Confirm HTTPS with Sparrow.** Their public guide documents
   plain HTTP, which would carry the token and OTPs in clear.
   Ask Sparrow for the HTTPS endpoint for this account and set
   `SPARROW_BASE_URL=https://…`. The API warns at boot in
   production/staging while the base URL is `http:`; treat that
   warning as a launch blocker unless Sparrow confirms in
   writing that no HTTPS endpoint exists.
4. Ask Sparrow about delivery receipts (push or poll) for this
   account; if a contract exists, file it for implementation —
   do not guess one.
5. Smoke: request an OTP on staging with a real phone; confirm
   arrival, sender id, and that credits decrement. Watch for
   the stable log codes: `sparrow_invalid_token` (1002),
   `sparrow_invalid_sender` (1008), `sparrow_no_valid_receiver`
   (1011), `sparrow_insufficient_credits` (1013). Set a credit
   balance alert with Sparrow; insufficient credits fail OTP
   login for every customer.
6. Aakash remains a fail-loud stub; selecting it is not a
   fallback. If Sparrow is ever replaced, the new gateway needs
   its documented contract implemented first.

## 2. eSewa ePay v2

Implemented: signed form initiation (HMAC-SHA256 over
`total_amount,transaction_uuid,product_code`), callback
signature verification plus the documented transaction-status
check (only `COMPLETE` pays), amount-exact judgement,
idempotent duplicate handling, provider-reference binding.
Not implemented: refunds — the ePay documentation describes no
refund API, so eSewa refunds stay `pending` in the admin queue
for the merchant-dashboard refund + manual reconciliation.
Never invent a refund endpoint.

Owner actions:

1. Open the eSewa merchant account; obtain the production
   `product_code` and secret key. For sandbox, eSewa documents
   the UAT product code `EPAYTEST` with its published UAT
   secret — use those only against the sandbox URLs.
2. Sandbox env (staging):
   - `ESEWA_ENABLED=true`
   - `ESEWA_MERCHANT_ID=EPAYTEST`
   - `ESEWA_SECRET_KEY=<UAT secret from eSewa docs>`
   - `ESEWA_FORM_URL=https://rc-epay.esewa.com.np/api/epay/main/v2/form`
   - `ESEWA_STATUS_URL=https://rc.esewa.com.np/api/epay/transaction/status/`
   - `ESEWA_CALLBACK_URL=https://<staging-api-host>/api/v1/webhooks/payments/esewa/return`
     Boot refuses enabled-without-the-full-set and non-HTTPS
     provider URLs.
3. Sandbox proof: place an order, initiate eSewa, pay on the
   sandbox page, land back on the return route, and confirm
   the payment is `paid`, the order payment status recomputed,
   and a duplicate return is a no-op. Also prove a cancelled /
   abandoned payment leaves the attempt pending and a fresh
   initiation supersedes it, and a wallet top-up credits once.
4. Production flip: replace product code + secret with the
   merchant values and the URLs with
   `https://epay.esewa.com.np/api/epay/main/v2/form` and
   `https://esewa.com.np/api/epay/transaction/status/`, callback
   at the production host. Restart; confirm the boot log reads
   `eSewa enabled` and `GET /api/v1/app/config` reports
   `esewaEnabled: true`.
5. Refund procedure (until eSewa documents an API): admin
   approves the refund in the queue (it stays `pending` with
   `NOT_IMPLEMENTED` on process), operator refunds from the
   eSewa merchant dashboard against the stored
   `provider_txn_id`, then reconciles the queue row manually
   and records the dashboard reference. The daily
   money-reconciliation job flags refunds pending > 48 h.
6. Watch `PAYMENT_PROVIDER_UNAVAILABLE` reasons:
   `status_pending` / `status_ambiguous` (payment stays
   pending; a later return or reconciliation resolves it),
   `transport_error` / `http_<n>` (status check unreachable),
   `mismatched_response` (status answer named another
   transaction — investigate before trusting either side).

## 3. Khalti ePayment

Implemented: server-side initiate (`pidx` + `payment_url`),
lookup-verified callbacks (the unsigned return parameters
authenticate nothing; only lookup `Completed` pays, bound to
the stored `pidx`), exact paisa amounts, refund call.
Caveats proven only by sandbox: the refund endpoint shape and
the partial-refund amount unit (docs text says paisa; their
example shows a decimal), and bank-channel refunds, which may
require the payer's mobile number that lookup does not return —
those stay pending for the dashboard.

Owner actions:

1. Create the Khalti merchant account. Sandbox uses the test
   merchant dashboard's secret key (Khalti may label it "live
   secret key" there); production uses the production
   dashboard's live secret key. They are different keys for
   different base URLs — never mix them.
2. Sandbox env (staging):
   - `KHALTI_ENABLED=true`
   - `KHALTI_SECRET_KEY=<test dashboard secret>`
   - `KHALTI_BASE_URL=https://dev.khalti.com/api/v2`
   - `KHALTI_CALLBACK_URL=https://<staging-api-host>/api/v1/webhooks/payments/khalti/return`
   - `KHALTI_WEBSITE_URL=https://<staging-web-host>`
3. Sandbox proof: initiate, pay on the Khalti page, return,
   confirm `paid` via lookup; cancel a payment and confirm the
   attempt fails (`User canceled`); let one expire; top up the
   wallet once. Then the refund proof, which is mandatory
   before production: refund a sandbox payment **partially**
   and confirm from the dashboard that the refunded amount is
   the paisa amount sent (not 100× or 1/100×). Record the
   result in phase11-notes §5. If the unit differs, stop —
   the adapter must be corrected before any production refund.
4. Production flip: production secret key,
   `KHALTI_BASE_URL=https://khalti.com/api/v2`, production
   callback/website URLs. Restart; confirm boot log and
   `khaltiEnabled: true` in public config.
5. Minimum amount: Khalti initiation refuses below Rs 10
   (1000 paisa) in the adapter before any HTTP call; confirm
   the account's minimum in sandbox and record any difference.
6. Watch `PAYMENT_PROVIDER_UNAVAILABLE` reasons:
   `lookup_pending` / `lookup_initiated` (not decided yet),
   `lookup_refunded` / `lookup_partially_refunded` (money
   already returned at Khalti — reconcile, do not re-pay),
   `amount_below_provider_minimum`, `http_401` (wrong secret
   key for the environment).

## 4. Expo Push

Implemented: send via `POST https://exp.host/--/api/v2/push/send`
(batched at the documented 100 messages/request), ticket
recording (`push_tickets`), receipt read-back every 15 minutes
(`push-receipts` job, ≤1000 ids/request), `DeviceNotRegistered`
pruning of `device_tokens` at both ticket and receipt time.
Direct FCM/APNs remains a fail-loud stub; Expo is the route.

Owner actions:

1. Create the EAS project (`eas init`, T11.06) so builds carry
   `extra.eas.projectId` and register real Expo push tokens.
   Without it there are no tokens to send to, whatever the API
   does.
2. Upload APNs and FCM credentials to Expo for the project
   (production builds need the project's own credentials; Expo
   Go cannot receive pushes on current SDKs). Use a
   development/production build to prove delivery on a real
   Android and a real iOS device.
3. Enable **enhanced push security** on the EAS project and
   set `EXPO_ACCESS_TOKEN=<project access token>` with
   `PUSH_PROVIDER=expo`. Without it anyone who learns a token
   can push to it; the API warns at boot while it is unset.
4. Smoke: register a device, trigger an order notification,
   confirm arrival, then uninstall the app and confirm the
   next receipt run prunes the device row
   (`push-receipts` log `prunedDevices=1`). Expo's documented
   limit is 600 notifications/second/project; the dispatcher
   claim batch (50 rows/15 s) is far below it.
5. Watch receipt error codes in the log: a run of
   `InvalidCredentials` means the APNs/FCM credentials in Expo
   are wrong or expired — fix in Expo, devices are not pruned
   for it. `MessageTooBig` / `MessageRateExceeded` are
   per-message and counted transient.

## 5. What "done" looks like per provider

| Provider        | Code state                          | Owner gate to live                                                     |
| --------------- | ----------------------------------- | ---------------------------------------------------------------------- |
| Sparrow         | live adapter                        | account, token, NTA sender, credits, HTTPS confirmation, OTP smoke     |
| eSewa           | live initiate/verify; refund manual | merchant account, sandbox proof, prod flip, dashboard refund procedure |
| Khalti          | live initiate/lookup/refund         | merchant account, sandbox proof incl. partial-refund unit, prod flip   |
| Expo            | live adapter + receipts             | EAS project, APNs/FCM credentials in Expo, access token, device smoke  |
| Aakash          | fail-loud stub                      | documented contract for an account, then implementation                |
| FCM/APNs direct | fail-loud stub                      | decision + Firebase/APNs accounts, then implementation                 |
