# Runbook: Kathmandu pilot — one store, real riders, go/no-go

T11.10. The pilot is deliberately small: **one real store in
Kathmandu, a handful of riders, COD-first**, on the production
deployment (`deploy.md`). This runbook is the onboarding procedure,
the operating cadence, the success/stop criteria, and the
consolidated go/no-go checklist for every owner action Phase 11
recorded. Nothing here is proven until the boxes are ticked on real
infrastructure — the local rehearsal evidence is
`phase11-notes.md` §10, and every line below that says
**blocked-owner** is a thing only Boss (or a human he appoints) can
do.

## 1. Pilot shape and non-goals

- One approved store, delivery radius as configured on the store
  (start ≤ 5 km), opening hours set honestly — the store must be
  able to accept within `order_accept_timeout_minutes` (30) or
  orders auto-cancel.
- 3–6 KYC-approved riders is enough for one store; more riders than
  orders just dilutes earnings and hides dispatch problems.
- COD is the pilot payment method. eSewa/Khalti stay disabled until
  their sandbox proofs pass (`providers.md`); wallet top-up rides
  on the same providers, so wallet is effectively internal-only
  until then. Launching COD-only is a valid pilot (ROADMAP §13).
- Non-goals: second store, second city, offers/coupons campaigns,
  scheduled-order marketing. One store done well beats three done
  badly; the exit criteria in §6 say when to widen.

## 2. Store onboarding checklist

Recruitment (Boss, in person beats any form):

- [ ] Store owner identified, shop visited, daily vegetable volume
      and peak hours understood; owner has a smartphone and someone
      who can work the console during opening hours.
- [ ] Commercials agreed in writing (one page is fine): commission
      % (platform default 10 — `policy-signoff.md` §1), who bears
      delivery fee, free-delivery threshold if any, settlement
      cadence (§4), spoilage/return handling, exit notice.
- [ ] Owner registered through the real console flow, store created,
      admin-approved. **Never** demo-seed a production store: the
      demo seed refuses production and is not in the api image; the
      reference seed (categories/settings only, refuses a database
      containing demo rows) runs from the api image on the deploy
      host — `docker compose … run --rm … api node scripts/db.mjs
seed-reference`, exact invocation in `deploy.md` §4.1. The
      first admins are created the same way
      (`node apps/api/dist-scripts/scripts/create-admin.js …`,
      `data-protection.md` §5).
- [ ] Catalog loaded with the owner: real products, bilingual names,
      variants/prices weighed against the shop's actual scale,
      opening stock counted physically, low-stock thresholds set.
      Photos through the upload flow (product_image), not hotlinks —
      or, where the owner has no photo yet, pick from the built-in
      system default-image library (products/categories/store
      logo+banner, searchable in English/Nepali/romanized Nepali;
      `../default-images.md`) so the store looks complete from day
      one, and replace with real photos as they are taken. A real
      photo of the actual item always beats a default for trust.
- [ ] Delivery fee tiers set for the real radius; min order set;
      store hours + holiday closure rehearsed (close/open toggle).
- [ ] Staff accounts created for whoever packs (store_staff), each
      with their own login — no shared owner password.
- [ ] Training, on the shop floor with test orders end-to-end:
      accept → preparing → weigh (fulfilled quantities, tolerance
      rule) → ready; reject with reason; what auto-cancel at 30 min
      means; how COD money is recorded; who to call (support phone,
      §5) when the app disagrees with reality.
- [ ] Printed one-page Nepali cheat sheet left at the counter
      (accept/weigh/ready, support number, settlement day).

## 3. Rider onboarding checklist

- [ ] Riders recruited with own motorcycle/scooter/bicycle, licence
      valid, citizenship + licence documents uploaded through the
      rider flow and KYC-approved by admin — no paper-only approval.
- [ ] Commission/bonus agreed in writing (default: rider keeps 85%
      of delivery fee + Rs 15 per delivery — `policy-signoff.md`); payout method and
      cadence agreed (§4); COD float rule explained (§4) and signed
      for.
- [ ] App installed from the internal track (or preview build until
      Play listing is live, `mobile-release.md`), OTP login works on
      their real number, location permission granted, battery
      optimisation exemption shown (location pings die otherwise).
- [ ] Training ride: go online, accept an offer, claim from
      available orders, picked-up, delivery-code verification,
      failed-delivery flow, go offline. One rehearsal order
      delivered to a known address before real customers.
- [ ] Rider knows: never ask the customer for the delivery code
      before arriving; COD cash is counted at the door; disputes go
      to the support phone, not settled on the street.

## 4. Money cadence: COD float, remittance, settlement

The system tracks rider COD due and store settlements; the pilot
cadence keeps the amounts small enough that a mistake is a
conversation, not a loss.

- **Rider COD float:** a rider may hold at most an agreed cap of
  unremitted COD cash (start: NPR 5,000 — Boss sets the real
  number at sign-off). Hitting the cap means remit before the next
  assignment; admin watches the rider-money queue daily.
- **Remittance:** daily, at the store or to Boss/admin, against the
  app's COD-due figure; recorded in the console the same day
  (cod-remittance), never batched from memory at week end.
- **Rider payout:** weekly (pick a weekday), earnings minus
  remitted COD reconciled in the console before paying.
- **Store settlement:** weekly, same weekday; settlement created
  from delivered orders, owner confirms the figure, paid by bank/
  wallet transfer with the reference recorded. Disputed line items
  are resolved from order snapshots, not recollection.
- **Refunds:** COD refunds land in the customer wallet by design;
  during a COD-only pilot, agree with the store who funds wallet
  refunds and how a customer with no top-up path is made whole
  (cash at store against the order number is a fine pilot answer —
  write it down in the store agreement).
- **Daily close (admin, 10 min):** ops summary reviewed, drift
  alert clear, refunds-pending queue empty or explained, rider COD
  dues under cap, tomorrow's store hours confirmed.

## 5. Support

- [ ] Support phone staffed and published in
      `platform_settings.support_phone` before the first real order
      (`policy-signoff.md` §5). Empty hides every call action — a
      pilot with no reachable human is a no-go.
- Hours: at minimum store opening hours + 1 hour. State them on
  the store page/banner and in the rider/store agreements.
- One named person per shift with admin console access; incident
  severities and comms templates are `incident.md`.
- Every customer issue gets an order number and a same-day answer,
  even if the answer is "refund tomorrow".

## 6. Success metrics and stop/rollback criteria

Review weekly; the pilot succeeds or stops on numbers, not vibes.

| Metric                    | Source                      | Healthy pilot                      | Act when                                 |
| ------------------------- | --------------------------- | ---------------------------------- | ---------------------------------------- |
| Delivered orders/day      | ops summary                 | growing week on week               | flat 2 weeks → demand problem, not tech  |
| Accept rate / accept time | store orders                | > 90% accepted, median < 10 min    | auto-cancels appear → hours/staffing fix |
| Ready→delivered time      | dispatch/delivery           | median < 45 min in radius          | rider count or radius wrong              |
| Failed/cancelled rate     | orders report               | < 5%                               | investigate every one above that         |
| COD reconciliation        | rider money                 | dues remit daily, zero unexplained | any unexplained cash → pause rider       |
| Refunds pending > 48 h    | admin queues / alert        | zero                               | same-day clearance                       |
| Inventory drift           | alert / `v_inventory_drift` | zero                               | SEV2 per `incident.md`                   |
| Support contacts/order    | support log                 | falling as copy/UX settles         | same complaint 3× → fix root cause       |

**Stop criteria (any one):** money unaccounted for two days
running; store cannot fulfil acceptably for 3 consecutive days;
riders unavailable so ready orders routinely expire; a data-loss
or security incident (SEV1); support phone unstaffed. Stopping is
orderly, not a crash:

1. Maintenance mode on (`platform_settings.maintenance_mode`) —
   placement refuses, in-flight orders drain.
2. Store closed in console; riders told directly, COD remitted and
   payouts settled within the week.
3. Customers with pending orders/refunds contacted individually.
4. Post-mortem within a week; relaunch only through this checklist
   again. Data is kept (retention per `data-protection.md`) — a
   stopped pilot is not a deleted database.

## 7. Go/no-go checklist (all Phase 11 owner actions)

Status key: **done** = landed and proven in this repo ·
**proxied** = proven locally against a stand-in, needs the real
thing repeated · **blocked-owner** = cannot move without Boss/a
human/account. A pilot launch needs every **blocked-owner** row
either done or explicitly waived by Boss at sign-off, with the
waiver written next to it. Rows marked _(pilot-critical)_ have no
sane waiver.

### T11.01 CI truth (phase11-notes §1.6)

| #   | Item                                                                                                                                                                            | Status        |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| 1   | Push `main` and watch the first hosted CI run green (quality/database/build) _(pilot-critical: it is the only proof the frozen install + PG15/16 matrix work off this machine)_ | blocked-owner |
| 2   | Record the green run link in phase11-notes §1                                                                                                                                   | blocked-owner |

### T11.02 Live Redis (phase11-notes §2, `redis-jobs.md` §6)

| #   | Item                                                                                                            | Status                                    |
| --- | --------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| 3   | Repeat the Redis/jobs checklist on staging (jobs fire once, `RUN_JOBS` single instance, rate limits, deny-list) | proxied locally; blocked-owner on staging |

### T11.03 Deployment (phase11-notes §3.4, `deploy.md`)

| #   | Item                                                                                                                                                | Status                                                                 |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 4   | Hosting accounts (Hetzner + Neon per ADR 0024 or chosen alternative), domain registered, DNS pointed _(pilot-critical)_                             | blocked-owner                                                          |
| 5   | `deploy/.env.prod` + `deploy/.env.api` filled from templates, `chmod 600`, secrets generated per recipes _(pilot-critical)_                         | blocked-owner                                                          |
| 6   | At signup verify: PostGIS extensions, `app_backend` role DDL, PITR ≥ 7 days, always-on compute, Nepal→region RTT measured                           | blocked-owner                                                          |
| 7   | First staging deploy from a tag + rollback rehearsal on the host, then production; deploy smoke checklist (`deploy.md` §8) green _(pilot-critical)_ | proxied locally; blocked-owner on host                                 |
| 8   | Production reference seed run from the api image (`node scripts/db.mjs seed-reference`, `deploy.md` §4.1) and demo data confirmed absent            | done (script + refusal proven locally, §10); run on prod blocked-owner |

### T11.04 Object storage (phase11-notes §4.4, `storage.md`)

| #   | Item                                                                                                                                                    | Status                                     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| 9   | Storage account, private + public buckets, scoped key, policies/CORS/lifecycle per runbook; env filled _(pilot-critical for product images + KYC docs)_ | blocked-owner                              |
| 10  | `pnpm smoke:storage` green against staging buckets                                                                                                      | proxied (MinIO); blocked-owner on provider |

### T11.05 Providers (phase11-notes §5.4, `providers.md`)

| #   | Item                                                                                                                                                            | Status                                                              |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| 11  | Sparrow SMS contract, sender id, HTTPS + delivery-receipt answers, real OTP received on a Nepali number _(pilot-critical: no SMS = no customer/rider login)_    | blocked-owner                                                       |
| 12  | eSewa and/or Khalti merchant accounts + sandbox end-to-end (initiate/callback/refund) before enabling; until then providers stay disabled and pilot is COD-only | blocked-owner (waivable for COD pilot)                              |
| 13  | Expo push credentials + push received on a real device                                                                                                          | blocked-owner (waivable: riders poll assignments; note the UX cost) |

### T11.06 Mobile release (phase11-notes §6.4, `mobile-release.md`)

| #   | Item                                                                                                                                                                  | Status                                   |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| 14  | Expo org + `eas init`, per-environment API origins, Play account, first manual upload, internal-track build installable on pilot phones _(pilot-critical for riders)_ | blocked-owner                            |
| 15  | Signing/key custody recorded; store listing (bilingual) submitted; privacy URL live                                                                                   | blocked-owner                            |
| 16  | Real-device checklist (phase10-notes §10.5) + force-update gate spot-check on device                                                                                  | proxied locally; blocked-owner on device |

### T11.07 Observability (phase11-notes §7.3, `observability.md` §9)

| #   | Item                                                                                                                                       | Status                                          |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------- |
| 17  | Sentry org/projects + DSNs set (API, web/admin build args, EAS env); induced error seen without secrets                                    | proxied (fake ingest); blocked-owner on account |
| 18  | Alert bridge chosen (`ALERT_WEBHOOK_URL`/token), test alert received by a human _(pilot-critical: drift/refund alerts must reach someone)_ | blocked-owner                                   |
| 19  | Uptime monitors on `/health`, `/ready`, web, admin; log retention/forwarder decided                                                        | blocked-owner                                   |

### T11.08 Human review gates (phase11-notes §8.5)

| #   | Item                                                                                                                                     | Status        |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| 20  | Native-speaker Nepali review per `nepali-review.md`, reviewer + date recorded _(pilot-critical for trust; waivable only with eyes open)_ | blocked-owner |
| 21  | Boss policy sign-off per `policy-signoff.md` §6 incl. legal entity details + pilot delivery tariff _(pilot-critical)_                    | blocked-owner |
| 22  | Support phone staffed + published, verified on web + mobile (§5 above) _(pilot-critical)_                                                | blocked-owner |
| 23  | Production web origin set (`EXPO_PUBLIC_WEB_URL`/`NEXT_PUBLIC_WEB_URL`) so legal links render; privacy URL in store listings             | blocked-owner |

### T11.09 Data protection + ops (phase11-notes §9.6, `data-protection.md`, `incident.md`)

| #   | Item                                                                                                                                                                       | Status                                                   |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| 24  | PITR ≥ 7 days verified at provider, restore-to-branch rehearsed/timed, nightly dump cron + off-provider bucket, encryption-key backup stored separately _(pilot-critical)_ | proxied (local restore drill); blocked-owner on provider |
| 25  | Monthly partition-maintenance cron installed with alerting; quarterly restore drill scheduled                                                                              | blocked-owner                                            |
| 26  | Retention periods + deletion policy signed off with legal pages; incident contacts filled; incident Nepali templates reviewed                                              | blocked-owner                                            |
| 27  | Two named admins created + TOTP-enrolled, recovery-code custody confirmed, demo users absent _(pilot-critical)_                                                            | blocked-owner                                            |

### T11.10 Launch rehearsal + pilot (this runbook, phase11-notes §10)

| #   | Item                                                                                         | Status                                                             |
| --- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| 28  | Load smoke green on staging (`pnpm smoke:load`, counts raised to expected pilot peak ×3)     | proxied locally (20/20 invariants, §10); staging run blocked-owner |
| 29  | Security pass findings reviewed (§10 table); no open high-severity item                      | done locally; re-check after any provider enablement               |
| 30  | Pilot store + riders onboarded per §§2–3, rehearsal order delivered end-to-end               | blocked-owner                                                      |
| 31  | First week of real pilot orders delivered, daily close (§4) happening, metrics (§6) reviewed | blocked-owner                                                      |

## 8. Sign-off

Go/no-go is Boss's call, made against §7 with waivers written in.
"Go" with a pilot-critical row open is a decision to accept that
specific risk, recorded here — not an oversight discovered later.

```text
Decision:            GO / NO-GO            (circle one)
Date:
Waived rows (§7 #):  none / list + reason each
Pilot store:
Riders (count):
Support phone + hours:
COD float cap (NPR):
Settlement weekday:

Signed, Boss:        ______________________________
Signed, store owner: ______________________________
Admin on duty (first week): _______________________
```

After sign-off: record the decision and date in
`phase11-notes.md` §10, run the deploy smoke checklist, onboard
per §§2–3, deliver the rehearsal order, then open the store.
