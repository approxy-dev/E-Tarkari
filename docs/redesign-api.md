# Redesign API — Phase F (API/DB + Kathmandu seed)

For the web / admin / mobile surface agents. Everything here is live in
the API and in `openapi.json` (regenerated; shared `api-types` too).
All money is decimal strings (`"40.50"`). All errors use the standard
envelope with stable codes; new codes have EN/NE messages in
`packages/shared` (`REGISTRATION_INCOMPLETE`, `REGISTRATION_STATUS_CONFLICT`,
`PACKAGE_RESERVATION_EXPIRED`, `PACKAGE_LIMIT_REACHED`, `COD_OVERDUE`,
`COD_DEPOSIT_STATUS_CONFLICT`).

## Kathmandu seed

Demo/pilot data is Kathmandu now (Dhangadhi retired):

| Store                   | Slug                      | Area                               | Pin (lng, lat)   |
| ----------------------- | ------------------------- | ---------------------------------- | ---------------- |
| Fresh Tarkari Thamel    | `fresh-tarkari-thamel`    | Thamel Marg, ward 26               | 85.3123, 27.7154 |
| Green Basket Baneshwor  | `green-basket-baneshwor`  | New Baneshwor, ward 10             | 85.3350, 27.6930 |
| Fresh Tarkari Balaju    | `fresh-tarkari-balaju`    | Balaju Chowk, ward 16              | 85.3000, 27.7350 |
| Fresh Tarkari Kalanki   | `fresh-tarkari-kalanki`   | Kalanki Chowk, ward 14             | 85.2810, 27.6930 |
| Pending Pasal Koteshwor | `pending-pasal-koteshwor` | Koteshwor Chowk, ward 32 (pending) | 85.3490, 27.6780 |

Each approved store carries a starter catalogue (tomato, potato,
spinach, onion, eggs, banana) and delivery tiers Rs 30 ≤ 2 km /
Rs 60 ≤ 5 km, plus a named zone. Demo customers sit in
Thamel/Baneshwor/Koteshwor; riders in Thamel (online, `BA 1 PA 1111`),
Baneshwor (online) and Koteshwor (KYC pending). A Kathmandu-targeted
home banner and a live tomato flash deal (Rs 100 → Rs 79) are seeded.
Historical `docs/phase*-notes.md` still mention Dhangadhi — they are
history, not current state.

## Rider registration (E-Rider onboarding) — 0025

Role: `rider`. One draft per user; the rider only ever sees their own.

- `GET /me/rider/registration` — state: `draft | submitted |
under_review | approved | rejected`, current step, masked identity
  numbers (last 4), documents with review status, `requiredDocuments`,
  `missingDocuments`, `reviewSlaDueAt`, rejection code/note. 404 when
  no draft exists yet.
- `PUT /me/rider/registration/draft` — partial save (any subset).
  Citizenship/license numbers are encrypted + HMAC-hashed server-side
  and returned masked only. Editable while `draft`/`rejected`; saving a
  rejected draft reopens it. Duplicate citizenship/license/vehicle
  (another rider or live draft) → `409 CITIZENSHIP_TAKEN` /
  `DRIVING_LICENSE_TAKEN` / `VEHICLE_NUMBER_TAKEN`, never naming the owner.
- `PUT /me/rider/registration/documents/:docType` — attach a confirmed
  `rider_document` upload. Types: `nid_front`, `nid_back`, `license`,
  `selfie`, `vehicle_photo`, `vehicle_registration`.
  Required to submit: nid front/back, license, selfie, plus
  `vehicle_photo` unless bicycle.
- `POST /me/rider/registration/submit` — completeness check
  (`422 REGISTRATION_INCOMPLETE`; `params.missing` is a comma list incl. `documents.<type>`, `params.fields` the field errors),
  creates/updates the pending rider profile, stamps submitted + SLA
  (48 h, setting `rider_kyc_review_sla_hours`).
- `POST /me/rider/registration/resubmit` — same handler after a
  rejection; increments `resubmitCount`.

Admin decision stays `POST /admin/riders/:id/kyc/approve|reject`; reject now
accepts `reasonCode` (`document_unreadable`, `document_mismatch`,
`license_expired`, `vehicle_mismatch`, `photo_unclear`,
`duplicate_account`, `other`) and both decisions sync the draft status.

## Packages (available / reserve / confirm-take) — 0026

Role: `rider`, approved + online. COD-overdue riders are refused
(`403 COD_OVERDUE`) on list/reserve/confirm and go-online.

- `GET /me/rider/packages/available` — ready unassigned packages within
  dispatch radius: store name/address/pin, coarse drop area (no exact
  customer address pre-claim), `distanceToStoreM`, `deliveryDistanceM`,
  item count, payment method, `codAmount`, `readyAt`, earning
  `earning` breakdown, own live `reservation`, and `mapDeepLink` (Google Maps
  deep-link to the store pin — free, no key). Packages held by another
  rider are hidden; the direct claim endpoint also refuses them.
- `POST /me/rider/packages/:orderId/reserve` — 15-minute hold
  (setting `package_reservation_minutes`), one live hold per package
  (DB partial unique index — race-safe), max active packages per rider
  (setting `rider_max_active_packages`, default 2, counting holds +
  assigned/picked-up). Idempotent for the holder.
  Errors: `409 ASSIGNMENT_NOT_AVAILABLE`, `409 PACKAGE_LIMIT_REACHED`.
- `POST /me/rider/packages/:orderId/confirm` — confirm-take: converts
  the hold into the assignment (existing dispatch claim path). Expired
  hold → `409 PACKAGE_RESERVATION_EXPIRED`; no hold →
  `409 ASSIGNMENT_NOT_AVAILABLE` (`details.reason: "no_reservation"`).
- `DELETE /me/rider/packages/:orderId/reservation` — release my hold.

Expiry is lazy (every package read/reserve/confirm sweeps) plus a
1-minute `package-reservation-expiry` job; every transition writes
`package_claim_audit`.

## COD ledger + deposits — 0027

- `GET /me/rider/cod-ledger` — `collected`, `deposited`, `held`,
  `pendingDeposit`, `overdue`, `deadlineHour` (21 = 9 PM Kathmandu),
  `capAmount` (Rs 5,000), `autoOffline`, per-day rows
  (`v_rider_cod_ledger_daily`) and recent deposits.
- `POST /me/rider/cod-deposits` — `{ amount, method:
cash|bank|esewa|khalti, reference?, proofUploadId?, idempotencyKey }`.
  Proof reuses the private `rider_document` upload purpose. Pending
  deposits count against held cash, so the same cash cannot be
  deposited twice. Money moves only on admin confirmation.
- Admin: `GET /admin/rider-admin/cod-deposits?status=pending`,
  `POST …/:id/confirm` (writes the remittance payout + confirms in one
  transaction; held drops), `POST …/:id/reject` (reason required, no
  money moves). Double-decide → `409 COD_DEPOSIT_STATUS_CONFLICT`.

Overdue = held cash from before today (Kathmandu), or today's cash at/
after 21:00, or held over the cap at any hour — judged in the database
(`rider_cod_overdue`). Enforcement: go-online/package refusals, forced
offline on go-online attempt, and the 5-minute `cod-overdue-offline`
job (online riders only, never busy mid-delivery; setting
`cod_overdue_auto_offline`).

## Commission + earnings breakdown — 0028

Default **85% of delivery fee + Rs 15 per delivery** (seeded default
rule; settings `default_rider_commission_pct=85`,
`default_rider_per_delivery_bonus=15`). Resolution at delivery, in DB:
highest-priority active rule matching zone / distance band / peak hours
→ rider's negotiated rate → default rule. The result is snapshotted
onto the order and the earning (`deliveryFee`, `commissionPct`,
`commissionAmount`, `bonusAmount`, `totalAmount`, `ruleId`) and is
immutable afterwards — rule edits never rewrite history. Seeded
evening-peak (85% + Rs 25) and long-distance (90% + Rs 15) rules ship
**inactive**; activating them is an admin decision.

- `GET /me/rider/earnings` — each earning now carries `breakdown`
  (null only for pre-redesign earnings).
- Admin: `GET|POST /admin/rider-admin/commission-rules`,
  `PATCH /admin/rider-admin/commission-rules/:id`.
  Per-rider rate: existing `PATCH /admin/riders/:id/commission`.

## Home feed — 0029

Public (no auth):

- `GET /home/feed?latitude&longitude&district&audience` — pin defaults
  to Kathmandu centre. Returns targeted `banners` (placement
  `home_top|home_mid|category|store`, audience `all|new|returning`,
  district), live `flashDeals` (window + stock + `discountPct`),
  featured `categories` in `homeSortOrder`, `justForYou` products
  (nearest store first, cheapest active variant) and `nearbyStores`.
- `GET /home/search-suggestions?q=golbheda` — synonym expansion
  (romanised/Nepali → catalogue terms: golbheda→tomato, aalu→potato,
  pyaj→onion, …) then product matches.

Admin: `GET|POST /admin/flash-deals` (original price snapshots from the
variant; deal must be below it; stock claim is atomic in DB via
`claim_flash_deal_stock`).

## Rider Admin — 0030

Role: `admin` (the codebase has roles, not granular permissions; admin
is the `kyc:review` equivalent). Identity numbers are masked to last 3 (`***123`)
in every list/detail; the full value exists only via reveal.

- `GET /admin/rider-admin/riders?kycStatus&riderStatus&codOverdue&q&limit&offset`
  — rider 360 rows: KYC + SLA + `kycSlaBreached`, status, vehicle,
  masked citizenship/license, pin + `locationAgeSeconds`, current
  package (order/store), commission/bonus, rating, deliveries,
  `earningsTotal`/`earningsToday`, `codHeld`/`codPendingDeposit`/
  `codOverdue`, `netPayable`, registration status. Plus `summary`
  (online/busy/KYC pending/COD overdue/held/earnings today) and
  `zones` aggregates. `kycStatus=pending` is the SLA-ordered KYC queue.
- `GET /admin/rider-admin/riders/:id` — one 360. Signed document URLs:
  existing `GET /admin/riders/:id` (short-lived, minted per read).
- `POST /admin/rider-admin/riders/:id/reveal-identity`
  `{ field: citizenshipNumber|licenseNumber, reason? }` — decrypts one
  number; an audit row (`rider.identity_reveal`) naming admin, rider,
  field and reason is written in the same transaction; the value is
  never logged/audited/cached. Non-admin → 403.

## Authz / IDOR

Rider endpoints resolve the rider from the session — there is no rider
id parameter to tamper with. Admin endpoints are admin-role only.
Registration/COD/package data is always the caller's own; reservations
can only be confirmed/released by their holder.

## Phase G — hardening + final verification (2026-12-15)

Visual QA over every surface (web desktop 1440 / mobile 390 / 320,
EN + NE; admin dashboard, Rider Admin list/detail/KYC/COD/
commission/zones, flash deals, queues, stores, store-owner orders/
catalog + default-image picker; both Expo apps) found and fixed:

- Store cards stretched the **logo** as the cover band.
  `PublicStoreListItem` and home-feed `nearbyStores` now carry
  `bannerUrl` (cover) separately from `logoUrl`, and
  `nearbyStores` carries `ratingCount` so unrated stores read
  "No ratings yet" instead of ★ 0.00. OpenAPI + api-types
  regenerated (204 paths).
- Catalog pagination silently skipped pages (`1 2 4`).
  `paginationWindow()` renders an explicit ellipsis; unit-tested.
- Home nearby-stores grid overflowed a 320px viewport by 105px
  (implicit grid column sized to card max-content). Explicit
  `grid-cols-1` + `min-w-0`, pinned by a responsive regression
  test; programmatic matrix (320/390/768/1440 × home EN/NE,
  catalog, stores, product, admin login) now reports zero
  horizontal overflow, zero images without `alt`, zero unlabelled
  inputs. Brand contrast re-verified (white on primary 8.02:1,
  primary on cream 7.49:1; fresh/orange never carry small white
  text, per `packages/ui` token rules). UPDATE 2026-12-16
  overnight fix: audit found white small text on orange/fresh at
  several sites despite the rule; all now use `orangeText`
  (#9A540E, 5.76:1) / new `freshText` (#147A38, 5.43:1), pinned
  by the contrast regression test in `packages/ui` tokens.test.
- E2E wall-clock flake: the redesign suite's 23:00 COD deadline
  made riderA overdue when the suite ran in the 23:00 Kathmandu
  hour (reserve returned 403 `COD_OVERDUE`). Test deadline is now
  24 (end of day); the explicit overdue scenario still moves it.

Final verification (this system, fresh test DB, serial e2e):

| Gate                                    | Result                                                                                                                                                                                                                                                   |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit                                    | shared 96, ui 24, api-client 16, web 315 (also green under `NODE_ENV=development`), admin 277, mobile 264, rider 276, api 2954 (+898 DB-dependent skipped without a test DB; covered by e2e/integration below) = **4222 passed** (final gate 2026-12-16) |
| API e2e (serial, fresh `etarkari_test`) | **1746/1746** tests, 68 files, clean serial run on a fresh `etarkari_test` (final gate 2026-12-16)                                                                                                                                                       |
| DB integration                          | **89/89** (8 suites, none skipped)                                                                                                                                                                                                                       |
| `db:verify`                             | 32 migrations, SQL **436** passed / 29 suites, hardening **52**, concurrency **13**                                                                                                                                                                      |
| Lint / typecheck                        | all 8 packages clean; hardcoded-string gates web 91 / admin 94 / mobile 42 / rider 30 tsx files                                                                                                                                                          |
| i18n                                    | check + audit clean: 3720 EN = 3720 NE keys, 98 error codes bilingual                                                                                                                                                                                    |
| Format / secrets                        | Prettier clean; secrets pattern scan 0 findings                                                                                                                                                                                                          |
| Contract                                | `openapi:check` + `check:api-types` current (204 paths)                                                                                                                                                                                                  |
| Builds                                  | shared/ui/api-client (tsup), api (nest), web + admin (next), Expo export web **and** Android for both apps                                                                                                                                               |
| Security probes                         | unauthenticated rider/admin endpoints 401; customer token on Rider Admin / rider packages / COD ledger 403; masked KYC + audited reveal + non-admin refusal covered by `redesign-phase-f` e2e and role-matrix suites                                     |

Known gaps (honest): Docker image builds and `pnpm audit` are
CI-only (no Docker/pnpm on this box; first hosted CI run is still
an owner action). No real-device/APK build this phase — Expo
config + web/Android exports verified only. Seeded riders carry
dummy KYC, so Rider Admin detail shows masked/absent identity and
the E-Rider capture account lands in the KYC wizard rather than a
populated dashboard. Owner-blocked launch items are unchanged
(hosting/domain, SMS/payments/storage accounts, EAS/Play for both
apps, Nepali native review, legal sign-off, pilot store/riders).
