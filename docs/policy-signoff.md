# Pricing / commission / COD policy sign-off sheet (T11.08)

**Status: NOT SIGNED OFF.** Every default below is what the
system ships with today (migration seeds and code constants).
None of it has been approved as business policy by Boss, and the
legal pages that state some of these numbers
(`/{locale}/terms`, `/privacy`, `/refund` — draft, see §4) must
not be treated as final until this sheet is signed. This sheet
exists so sign-off is one sitting: each row gives the current
value, where it is changed, the decision needed, and a
recommendation with rationale. Tick, amend, or overrule.

Prepared 2026-12-14 from: `db/migrations/0001_baseline.sql`
(settings seed, store/rider column defaults),
`0007/0012/0016` (later settings), the demo seed
(`db/seeds/0100_seed_demo.sql`, **not** production data), and
code constants named per row. Platform settings are changed in
the admin console (Platform → Settings, `PATCH /admin/settings`,
audited); per-store/per-rider values in their console screens.

## 1. Platform settings (admin console → Platform → Settings)

| #   | Setting                           | Current default                                                                                                                     | Decision needed                                                                                          | Recommendation                                                                                                                                                                                                                                                        |
| --- | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `default_store_commission_pct`    | **10%** of goods subtotal, copied to each new store (existing stores keep their own rate; per-store rate editable by admin, 0–100%) | Is 10% the pilot take rate? Same for all stores or negotiated per store?                                 | Keep 10% for the pilot: simple to explain to the first stores, leaves headroom to discount for anchor stores per-store rather than moving the default. Revisit after pilot GMV/settlement data.                                                                       |
| 2   | `default_rider_commission_pct`    | **100%** of the delivery fee kept by a new rider (per-rider rate + per-delivery bonus editable; bonus default Rs 0)                 | Platform keeps 0% of delivery fee at default — intended? Any per-delivery bonus to recruit pilot riders? | Keep 100% + Rs 0 bonus for the pilot: rider supply is the constraint, and the delivery fee is small (see #9). If recruitment stalls, a time-boxed bonus is a cleaner lever than cutting the fee share later.                                                          |
| 3   | `weight_tolerance_pct`            | **5%** — COD weighed items may pack up to 5% above ordered quantity (prepaid: 0%, enforced in DB); admin range 0–50%                | Is 5% fair and understood? The legal pages state 5% explicitly.                                          | Keep 5%: roughly one small tomato on a kilo — packing practicality without a surprise bill. **Coupling:** changing this setting without updating `web.legal.terms.s4Body`/`refund.s1Body` (both languages) makes the terms wrong; `legal.test.ts` tripwires the copy. |
| 4   | `cod_enabled`                     | **true** — COD offered; published on `GET /app/config`, checkout hides it when off, placement refuses                               | COD on for pilot (assumed yes — it is the pilot payment method)                                          | Keep on. Turning it off is the emergency brake if COD abuse appears; wallet/online then carry checkout.                                                                                                                                                               |
| 5   | `order_accept_timeout_minutes`    | **30 min** (range 5–1440) — pending order auto-cancels (`store_timeout`) if the store does not accept                               | Is 30 min right for a small store at peak?                                                               | Keep 30 for the pilot but watch timeout cancellations in the first weeks; 15 min is kinder to customers, 30 kinder to a one-person store. Decide from data, not now.                                                                                                  |
| 6   | `dispatch_radius_m`               | **5,000 m** (range 100–50,000) — online KYC riders within this of the store are offered a ready order                               | Matches store `max_delivery_distance_m` default 5,000 m                                                  | Keep aligned at 5 km for Kathmandu pilot density; widen only if offers go unaccepted.                                                                                                                                                                                 |
| 7   | `stale_ready_order_alert_minutes` | **15 min** (range 5–240) — ready order with no rider alerts ops + re-dispatches                                                     | Ops threshold, not customer-facing                                                                       | Keep 15; it feeds the T11.07 alert, not a customer promise.                                                                                                                                                                                                           |
| 8   | `support_phone`                   | **empty** — no number published; every call action hides (web footer/help, mobile account/confirmation/gate screens, legal pages)   | **Staff a number and publish it** (§5). Nepal mobile only (E.164 stored); landlines rejected by design   | Publish before pilot orders: an unstaffed or absent support line is the fastest trust killer. Decide hours + who answers + WhatsApp or call-only, then set it here — it propagates everywhere with no deploy.                                                         |
| 9   | `default_language`                | **`ne`** for new users / first launch                                                                                               | Nepali-first pilot                                                                                       | Keep `ne`.                                                                                                                                                                                                                                                            |
| 10  | `min_app_version`                 | **1.0.0 / 1.0.0** (force-update gate; rehearsed T11.06)                                                                             | None until a breaking release                                                                            | Keep; raise only with a store release ready (mobile-release runbook).                                                                                                                                                                                                 |
| 11  | `maintenance_mode`                | **false**                                                                                                                           | None                                                                                                     | Keep off; it is the launch brake.                                                                                                                                                                                                                                     |

## 2. Store / rider / product defaults (console, per record)

| #   | Default                     | Current value                                                                                                                 | Where changed                  | Decision / recommendation                                                                                                                                                                                      |
| --- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 12  | Store commission rate       | 10% (column default; demo seed has 10% and 12% stores)                                                                        | Admin store screen             | Per-store negotiation lives here; default follows #1.                                                                                                                                                          |
| 13  | Store minimum order         | **Rs 0** (no minimum)                                                                                                         | Store settings (owner/manager) | Recommend each pilot store sets a minimum (e.g. Rs 200) or free-delivery threshold so tiny orders do not eat the delivery fee; platform default 0 keeps onboarding frictionless.                               |
| 14  | Free delivery above         | **unset** (demo store: Rs 1,000)                                                                                              | Store settings                 | Store-funded when set. Recommend pilot stores set one and advertise it; platform does not subsidise at default.                                                                                                |
| 15  | Delivery fee tiers          | **No platform default** — each store sets distance tiers/zones (demo: Rs 30 ≤2 km, Rs 60 ≤5 km)                               | Store delivery settings        | **Decision needed:** a recommended pilot tariff so the first stores do not invent wildly different fees. Demo 30/60 is a sane starting point to approve or amend; rider keeps 100% (#2).                       |
| 16  | Store max delivery distance | 5,000 m                                                                                                                       | Store settings                 | Align with #6.                                                                                                                                                                                                 |
| 17  | Store avg prep minutes      | 20 min                                                                                                                        | Store settings                 | Shown/used for expectations; store adjusts to reality.                                                                                                                                                         |
| 18  | Rider commission / bonus    | 100% / Rs 0 (demo second rider: 80% + Rs 5)                                                                                   | Admin rider screen             | Follows #2; per-rider exceptions are an admin decision, recorded there.                                                                                                                                        |
| 19  | Product return window       | **24 h** default per product (seed: 12 h leafy greens/banana, 24 h rest); range 0–8760 h, must be >0 if returnable/refundable | Product form (store)           | **Decision needed:** approve 24 h as the house default and the shorter window for leafy/perishable. Legal copy deliberately says "the window shown on the product", so per-product changes need no terms edit. |
| 20  | Return eligibility flags    | Per product `is_returnable` (replacement) / `is_refundable` (money), frozen onto the order line at sale                       | Product form                   | Recommend: refundable on for fresh produce (the pilot promise), returnable/replacement only where the store can actually replace.                                                                              |
| 21  | Tax / packaging fee         | **Rs 0 / Rs 0** on every order (columns exist; nothing sets them)                                                             | No UI today                    | Confirm pilot charges neither. If VAT or packaging is ever added, it is a pricing + legal-copy change, not a settings flip.                                                                                    |

## 3. Code-fixed policy (changing = code change + copy change)

| #   | Policy                   | Current value                                                                                                           | Where                                           | Decision / recommendation                                                                                                                                                                                                                                 |
| --- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 22  | Wallet top-up bounds     | **Rs 10 – Rs 100,000** per top-up                                                                                       | `apps/api/src/modules/payments/wallet.rules.ts` | Keep. Stated in terms s5; changing bounds means updating copy + tests.                                                                                                                                                                                    |
| 23  | Wallet cash-out / expiry | **No withdrawal, no expiry mechanism**; balance lost on account deletion (warned in UI + privacy s7)                    | —                                               | **Decision needed:** is no-cash-out acceptable when COD refunds land in the wallet (#26)? Recommend keep for pilot (small balances, next-order spend) but Boss must own the customer-facing answer; add an expiry/withdrawal policy before balances grow. |
| 24  | Scheduled orders         | 30 min – 7 days ahead                                                                                                   | `orders.rules.ts`                               | Keep; stated in terms s3.                                                                                                                                                                                                                                 |
| 25  | Customer cancellation    | Self-cancel while pending/accepted/preparing; after ready/picked-up via support                                         | `orders.rules.ts`                               | Keep; stated in terms s6. **Open:** any cancellation fee or COD-refusal consequence? System has none — decide if pilot needs one before abuse, not after.                                                                                                 |
| 26  | Refund destinations      | Wallet→wallet; **COD→wallet credit**; store-credit→wallet; eSewa/Khalti→provider/original account                       | `refunds.rules.ts` + DB `refund_effects`        | Keep; stated in refund policy s3. Coupled to #23.                                                                                                                                                                                                         |
| 27  | Refund timing            | Queued immediately; **no promised SLA** — admin processes, status visible on order; ops alert at >48 h pending (T11.07) | Refunds queue                                   | **Decision needed:** internal processing target (recommend: same business day, alert already at 48 h). Legal copy promises no timeframe; do not add one until ops can keep it.                                                                            |
| 28  | Return amount            | Claimed items' share of price paid (coupon pro-rata); **delivery fee/tax/packaging not refunded**                       | `returns.service.ts`                            | Keep; stated in refund policy s6.                                                                                                                                                                                                                         |
| 29  | OTP                      | 6-digit code, **5 min** validity (`OTP_TTL_SECONDS` default 300), rate-limited                                          | API env                                         | Keep. SMS copy states validity from the same value.                                                                                                                                                                                                       |
| 30  | Delivery code            | 4-digit, shown once at placement, confirms handover                                                                     | Orders                                          | Keep; terms/privacy state secrecy. Support procedure for a lost code is an ops decision (§5).                                                                                                                                                             |
| 31  | Account deletion         | In-app; anonymises, orders kept without personal details, wallet lost, active orders must finish                        | Users service                                   | Keep; stated in privacy s7. Retention periods for audit/notification/location history are T11.09, not decided here.                                                                                                                                       |
| 32  | Offers/discounts         | Store/platform offers; funding follows offer setup; delivery-discount and coupon rules in DB                            | Console offers                                  | No platform-funded discount default exists. Any launch promotion is a Boss budget decision.                                                                                                                                                               |

## 4. Legal pages — draft status and what sign-off must add

Live routes (T11.08): `/{en,ne}/terms`, `/{en,ne}/privacy`,
`/{en,ne}/refund`, linked from the web footer, mobile account
screens (when `EXPO_PUBLIC_WEB_URL` is set) and console auth
screens (when `NEXT_PUBLIC_WEB_URL` is set). Copy is in the
shared dictionaries (`web.legal.*`, 65 keys/language), drafted
from actual system behaviour: data collected per
`docs/store-listing.md` data-safety table, COD + weighing
tolerance (#3), return windows (#19), wallet (#22/#23),
deletion (#31), support via order report + published phone
(#8). Draft status is recorded in code metadata
(`etarkari:legal-status: draft-pending-owner-signoff`), here,
and in `docs/nepali-review.md` — **not** as a visible banner;
Boss decides whether pilot customers see one.

Before these pages are final, sign-off must supply what was
deliberately **not invented**:

- [ ] Legal entity name, registration details and address of
      the operator (terms currently say only "E-Tarkari").
- [ ] Support email and/or postal contact, if offered (only
      the support phone config exists today).
- [ ] Governing-law / dispute wording beyond the current
      generic Nepal-law line, if counsel wants it.
- [ ] Rider minimum-age and store/rider agreement terms (the
      customer terms do not cover the rider/store contract;
      decide if separate documents are needed).
- [ ] Privacy retention periods decided in T11.09
      (`docs/runbooks/data-protection.md` §3: notifications
      180/365 days, device tokens 180 days, location history
      3 months, audit kept) — sign off or change before the
      privacy page leaves draft.
- [ ] Nepali legal copy native-speaker review
      (`docs/nepali-review.md` §2.3).
- [ ] Play/App Store privacy-policy URL = the production
      `/{locale}/privacy` URL, and the web account-deletion
      request URL (store-listing owner actions) once the
      production domain exists.

## 5. Support phone — wiring verified, staffing is the owner action

Wiring (all read the one `support_phone` setting; empty hides
every call action, so nothing shows a dead number):

- API: `GET /app/config` and `GET /app/support` publish it;
  admin Platform → Settings writes it (Nepali mobile, E.164,
  audited with the number masked).
- Web: Help page, order report panel, legal pages, and the
  site footer (T11.08, client-read so it updates without a
  rebuild).
- Mobile: customer + rider account screens, order
  confirmation, maintenance/force-update gate screens —
  tap-to-call.
- Admin: settings screen is where it is set; auth-screen
  footer links the legal pages, not the phone.

Owner actions to close T11.08's "support phone staffed":

- [ ] Choose the number (dedicated SIM/WhatsApp recommended,
      not a personal number), staffing hours, and who answers
      in Nepali + English.
- [ ] Set it in admin Platform → Settings and verify it
      appears on web footer/help and both mobile account
      screens, and that calling it reaches the staffed phone.
- [ ] Agree the lost-delivery-code and COD-refusal procedures
      support will follow (#25/#30), and the refund processing
      target (#27).
- [ ] Use the same number in the store listings
      (`docs/store-listing.md`).

## 6. Sign-off

- [ ] §1 platform settings approved (or amended values recorded)
- [ ] §2 store/rider/product defaults approved, incl. pilot
      delivery tariff (#15) and return-window default (#19)
- [ ] §3 code-fixed policy approved, incl. wallet no-cash-out
      (#23), cancellation consequences (#25), refund target (#27)
- [ ] §4 legal pages approved for pilot (entity details added
      or explicitly deferred by Boss)
- [ ] §5 support phone staffed and published
- [ ] Signed: ____________ Date: ____________

Until signed, defaults remain engineering defaults, not
approved policy, and T11.08's acceptance stays open.
