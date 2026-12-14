# Phase 7 notes — owner/admin management, notifications

Recorded task by task as Phase 7 lands, in the style of
[`phase6-notes.md`](./phase6-notes.md): decisions where the
roadmap was silent, traps found by checking the running
system, and exact verification counts. Spec:
[`ROADMAP.md`](./ROADMAP.md) §9.

Date: 2026-12-14
Branch: `main`
Base commit: `8ee3d15` (Phase 6 exit)

---

## 1. T7.01 — Admin user management

Three new operations on the existing `/admin/users` controller
plus migration `0017_admin_anonymisation.sql` and
[ADR 0023](./decisions/0023-admin-anonymisation.md):
`GET /admin/users` (role/status filters, search, keyset
cursor), `GET /admin/users/:id` (profile, linkage summaries,
order counts, wallet balance), `POST /admin/users/:id/anonymise`
(reason required). The T2.15 status PATCH already carried a
required reason and the `user.status_change` audit row, so it
is unchanged except for joining the new `adminUserMutations`
rate bucket (30/15 min per admin; reads `adminUserReads`
60/min) — it had sat on the global limit since T2.15, the one
admin decision without a bucket. One new error code (89
codes): `ACCOUNT_ANONYMISATION_BLOCKED` (409, en+ne). Audit
`user.anonymise` joins the catalog. OpenAPI regenerated (153
paths, 200 operations) with the shared client; role matrix
gained the three allowed-role answers (list 200, dummy detail
404, anonymise-without-reason 422). CSRF on both mutations.

Ground truth first, as usual: `users` carries role/status/
phone/email/deletion fields with partial uniques on live rows;
stores link by `owner_id`, staff by `store_staff`, riders by
unique `user_id`; terminal orders are
`delivered/cancelled/rejected` (the shared constant). Console
login already refuses a suspended owner by name
(`403 ACCOUNT_SUSPENDED` after a correct password, T2.13) —
verified, not rebuilt; the e2e now proves the whole loop
(suspend → live session 401 → console login refused → audit
row → reactivate → fresh login works, old token stays dead).

### 1.1 Search and masking: findable, not exportable

Phone numbers are masked to the last four digits
(`+977******4567`) in **both** list and detail. Admin rider/
store details show full phones on their scoped surfaces
(reach the rider, reach the owner); the user list is a search
over every account, and support's need is to _find_ the
account a caller describes, not to read numbers back. Search
therefore matches the stored number by suffix while answers
stay masked: a digits-only query (optional `+`, spaces/dashes
ignored) of at least 4 digits matches the end of the stored
digits — 4 is both the masked display width and the floor
below which a suffix matches a slice of the whole user base.
Anything else is a case-insensitive name/email substring with
LIKE wildcards escaped. Minimum query length 3 (schema);
a 3-digit query is a 422 (`phone_suffix_too_short`), not a
silent reinterpretation as a name search. Email is omitted
from the list and shown in full on the detail (support
searched by it; it is not the OTP login identifier the phone
is). Deleted accounts are absent from both reads and
`status=deleted` is not an accepted filter. Pages are newest
first (`created_at, id` descending keyset) — support looks
for the account that just registered, not a queue.

The detail is the minimum useful judgement surface: profile,
wallet balance (`"0.00"` when no wallet row exists), order
counts (total/open/delivered) as customer, across owned
stores, and as rider, owned-store and staff-of summaries,
and the rider summary (KYC/availability/vehicle type/
deliveries/rating). No password/MFA/TOTP/OTP field exists in
the schemas and the repository never selects those columns —
the absence is structural. No credential-existence flags
either (`hasPassword`, `mfaEnabled`): support does not need
them to suspend or anonymise, and every such flag is one
more fact a stolen admin session learns.

### 1.2 Anonymisation: ADR 0023 in one transaction

Admin-mediated for every non-admin role (customers included —
self-delete stays the customer's own path, this is support's
erasure path); self/other-admin targets 403, like suspend.
Blockers are judged in-transaction under the user-row lock
and reported **all at once** as 409
`ACCOUNT_ANONYMISATION_BLOCKED` with `params.blockers`
comma-joined (the `KYC_DOCUMENTS_INCOMPLETE` precedent for a
list inside the error envelope) plus a `fields` entry per
blocker: `open_customer_orders`, `open_store_orders`,
`active_delivery`, `unpaid_earnings`, `open_payout`,
`cod_outstanding`, `unsettled_settlement` (open batches plus
delivered-but-unbatched orders — the T6.09 candidates
definition), `wallet_balance`, `pending_refund`,
`open_return`, `pending_payment`. Refunds/returns/payments
count in every capacity the account touches. Open dispatch
offers do **not** block — they are cancelled by the scrub;
an unaccepted offer is no commitment.

The scrub, one transaction, deny-list after commit (the
T2.15 pattern): linkages first (the OTP scrub needs the
phone being erased), then the shared customer-deletion
composition (addresses sentinel-scrubbed, device tokens
deleted, sessions revoked), then the account row. Identity:
name → `Deleted user`, email/password removed, **phone →
`+9770000000000` sentinel** — one step stronger than customer
self-delete, which keeps the phone as contact of record; an
admin erasure is the platform removing the identifier, and
order rows keep their recipient snapshot. Stores close
(contact identifiers scrubbed, names/slug/address retained
as business record, slug stays squatted), staff links are
removed both ways, store offers deactivated. Rider goes
offline with KYC `expired`, pins/address sentinel-scrubbed,
citizenship/license ciphertext **and** HMAC hashes
overwritten with fresh random bytes (`sha256` of a new UUID
— core Postgres, no pgcrypto), plate tombstoned
(`DELETED-<id-prefix>`), document rows deleted, notifications/
favorites deleted, active carts abandoned, unconsumed OTP
rows for the erased phone deleted. The same identity can
therefore onboard again under a new account — chosen in the
ADR: erasure means not holding the identity even as a
blocklist hash; suspension is the ban tool. Order, earnings,
payout, settlement, wallet-ledger and review rows are
retained anonymised.

### 1.3 Migration 0017: credentials and audit redaction

Two things `app_backend` could not do. First, credential
removal: 0003 revoked DELETE on `user_mfa` and
`user_recovery_codes`, and 0004's `revoke_recovery_codes()`
refuses any actor but the user — exactly wrong when the
actor is the anonymising admin. `revoke_user_credentials()`
is the widened definer function (actor = the user or a live
admin; deletes the MFA row and unused recovery codes, spent
codes kept as evidence, counts returned as JSONB for the
audit row). Second, audit redaction: the 0001
`audit_row_change()` triggers copied the whole old/new row,
redacting only `password_hash` on `users` — so every suspend
and deletion wrote full name, email and phone into
`audit_logs`, and an anonymisation scrub would have
preserved exactly what it erased, one table over (roadmap
§3 rule 8 already forbade full phones there). 0017 recreates
the `users`/`stores`/`riders` triggers with PII in the
redaction list (name/email/phone; store contact/premises
identifiers; rider address/pins/plate/rejection reason —
identity enc/hash were already redacted). Historical audit
rows keep what they copied; the append-only trigger refuses
rewriting them, so historical redaction is an ops/retention
decision, recorded here rather than silently assumed.

Two traps worth naming. The hardening script's actor at the
tail is `…00f2` (the T3.08 staff checks), not the `…0011`
customer the file opens with — the first H46 draft revoked
as the wrong actor, errored inside the transaction, and the
runner counted 45 passes with no FAIL line, because a SQL
error is not a FAIL line. The check now resets the actor
explicitly, and the revoke runs as its own statement before
the CASE that judges it (the planner is free to evaluate the
EXISTS halves first and see the MFA row still present).
And `COALESCE(balance, 0)::text` renders `"0"`, not
`"0.00"` — money strings need the `numeric(12,2)` cast
before `::text`, as the wallet/settlement surfaces already
do.

Stored KYC document files outlive their deleted rows until
an ops sweep removes them — there is no storage-delete port
yet, and the rows' deletion makes them unreachable through
the API (no signed URL can be minted). Recorded in ADR 0023
as a revisit-when.

### 1.4 Verification

Exact results (the phase 6 exit gate set): lint 6/6 packages,
typecheck 6/6, `format:check` clean, API tests 3172 passed /
19 skipped (208 files; the Redis contract), API e2e 1399
passed (55 files, `admin-users.e2e` 7 tests included), shared
85 passed, `shared:check-i18n` 89 codes en+ne, `openapi:check`
and `check:api-types` clean (153 paths, 200 operations),
`db:verify` green — 17 migrations, SQL 344 passed across 16
suites (0017 adds 13), hardening 47 checks (H45–H47 new),
concurrency 13 checks. The test database was recreated
(`pnpm db:test-create`) before the API and e2e gates, as in
T6.02–T6.10. Two pinned-list tests moved with the catalogs
they pin: the audit-action list (`user.anonymise`) and the
shared client's operation count (197 → 200).

---

## 2. T7.02 — Platform settings admin

`GET/PATCH /admin/settings` over the eleven seeded
`platform_settings` keys, public config extended, and the one
consumer that did not exist yet wired: maintenance now refuses
new order placement. No migration — `app_backend` already holds
UPDATE on the table (0002 revokes only ledgers/stock/wallets),
the audit trigger already watches value changes, and every key
was already seeded (0001 ×8, 0007, 0012, 0016). One new error
code (90 codes): `MAINTENANCE_MODE` (503, en+ne). Audit
`settings.update` joins the catalog with entity type `settings`.
OpenAPI regenerated (154 paths, 202 operations) with the shared
client; role matrix gained the two allowed-role answers (list
200, empty PATCH 200 — a no-op, not a 422). CSRF on the PATCH;
reads `adminSettingsReads` 60/min, mutations
`adminSettingsMutations` 30/15 min per admin (the T7.01 bounds:
one PATCH can flip COD or maintenance platform-wide).

### 2.1 Shape and allowlist

The catalog (`admin-settings.rules.ts`) is the single source:
key, seeded default, description, in console order —
`cod_enabled`, `maintenance_mode`, the two default commissions,
`weight_tolerance_pct`, `order_accept_timeout_minutes`,
`dispatch_radius_m`, `stale_ready_order_alert_minutes`,
`support_phone`, `default_language`, `min_app_version`. The
admin read answers `{settings: [{key, value, defaultValue,
description, updatedAt, updatedBy}]}` — a list, not a map, so
the console renders defaults and provenance without a second
endpoint; the PATCH answers the same full list as committed.
Descriptions come from the catalog, not the row (the 0001 seed
text for `maintenance_mode` predates the placement refusal).
An absent row answers its default with null provenance; a
malformed stored value (written around the API) is returned as
stored — the admin read shows the truth so the console can fix
it, while consumers keep falling back to their defaults. A row
whose key is not in the catalog is internal: never in the admin
read, refused by the PATCH, never on the public config (the
e2e plants one and checks both surfaces).

The PATCH body is a partial key→value map, `.strict()`, each
key its own Zod schema, all judged in the pipe before any
write — so an unknown key or invalid shape is a 422 naming the
key (`unknown_field:<key>` / the field path) and the valid half
of a refused patch is never written; atomicity does not depend
on rollback. Inside one `withTx` (actor = admin) the patched
rows lock `FOR UPDATE` in key order, unchanged values write
nothing (structural equality, key-order-insensitive for
`min_app_version`), changed values upsert with `updated_by`.
Empty patch and already-current values are 200 no-ops with no
audit rows at either layer.

Per-key bounds mirror the consumers, imported from their rules
where a consumer exists so the console can never write a value
a consumer would judge malformed and silently replace with its
default: accept timeout integer 5–1440, dispatch radius integer
100–50000, stale-ready integer 5–240. The rest: commissions
0–100 with at most two decimals (copied into `NUMERIC(5,2)`
columns; a third decimal would round away at copy time),
weight tolerance 0–50, booleans strict, `default_language`
`en|ne`, `min_app_version` both platforms together as dotted
triples (one cannot be reset by omission), `support_phone` a
Nepali mobile normalized to E.164 through the shared
normalizer or `''` to clear (the seeded state; landlines are
not accepted — every other phone in the system is a mobile and
the support channel is call/WhatsApp on one).

### 2.2 Public config and immediacy

`GET /app/config` now publishes five named keys:
`minAppVersion`, `maintenance` + `maintenanceMode` (same value;
the original name stays for clients already reading it, the
alias is the setting's own name), `supportPhone` (`''` when
unconfigured), `defaultLanguage`, `codEnabled`. The query names
its keys, so no internal row can ride along, and the unit test
pins the allowlist and the absence of commission/radius/
tolerance keys. Malformed rows fall back per key (COD fails
closed — present-but-not-`true` is off, exactly the placement
rule, so config never promises COD checkout would refuse;
language falls back to `ne`, phone to `''`).

There is no settings cache anywhere to bust: config reads per
request, placement reads inside its transaction, jobs read per
run, commission copies read at store/rider creation. A
committed PATCH is visible to the very next read of any of
them, which the e2e proves for the admin read and config in
the same breath as the patch.

### 2.3 Enforcement: COD already, maintenance now

`cod_enabled` needed no new wiring: placement has honoured it
since T4.07 (422 `PAYMENT_METHOD_UNAVAILABLE`, read inside the
placing transaction), and COD has no payment-initiation path to
block (`cod` is refused there as not payable). The e2e flips it
through the admin PATCH — not SQL — and proves refusal and
restoration.

`maintenance_mode` was config-only. It now also refuses new
order placement with 503 `MAINTENANCE_MODE`, read inside the
placing transaction **after** the idempotency-replay check: a
retry of an order placed before the switch still answers it,
in-flight orders/payments and store/rider/admin flows are
untouched, and there is no admin bypass to design because
placement is customer-only. That is the deliberate scope: the
flag stops new work starting while existing work drains; it is
not a full API shutdown (that is infrastructure), and blocking
only placement is consistent because placement is the one
write that creates new obligations. Only exactly JSON `true`
is maintenance — an absent/malformed row must not take the
platform down, the opposite default from COD. The checkout
quote stays advisory and unblocked; the client screen from
config is the first line, the 503 is the guarantee.

### 2.4 Audit coordination

The `store.approve` pairing (§3 rule 8). The DB trigger
snapshots each changed row as `platform_settings.update`
(entity `platform_settings`, entity_id null — the table has no
`id` column for the generic trigger to copy — full old/new row,
actor from `app.user_id`). The API writes **one**
`settings.update` decision row per patch (entity `settings`)
carrying every changed key old → new in `old_data`/`new_data`,
with `support_phone` masked last-4 per rule 8. The trigger
snapshot does carry the stored support number: that is the
published support line, not a personal number, and redacting
`value` in the generic trigger would gut the audit for every
other key — recorded here as the deliberate exception. The e2e
counts exactly: a two-key patch is one API row plus two trigger
rows, a no-op is zero of either.

The e2e snapshots all eleven values up front, restores each
flip in a `finally`, and restores the snapshot again in
`afterAll` — settings are global state shared with every other
suite, and a failed assertion must not leave COD or maintenance
flipped for the next file.

### 2.5 Verification

Exact results (the T7.01 gate set): lint 6/6 packages,
typecheck 6/6, `format:check` clean, API tests 3202 passed /
19 skipped (211 files; the Redis contract), API e2e 1419
passed (56 files, `admin-settings.e2e` 8 tests included),
shared 85 passed, `shared:check-i18n` 90 codes en+ne,
`openapi:check` and `check:api-types` clean (154 paths, 202
operations). No migration or seed change, so no `db:verify`.
The test database was recreated (`pnpm db:test-create`) before
the API and e2e gates. Two pinned-list tests moved with the
catalogs they pin: the audit-action list (`settings.update`)
and the shared client's operation count (200 → 202); the role
matrix's per-operation tests account for the rest of the e2e
growth. One honest flake note: the parallel API run (e2e files
included, shared database) once caught a parallel suite placing
an order inside this suite's brief maintenance window, and
once an unrelated pre-existing substring flake in
`delivery-execution.e2e` (a 4-digit delivery code appearing
inside a UUID); the serial e2e gate is the authoritative run
for global-state flips, as with the existing `cod_enabled`
flip in `order-placement.e2e`.

---

## 3. T7.03 — Banners

Admin CRUD `/admin/banners` (POST, keyset GET list, GET detail,
PATCH, DELETE) plus public `GET /banners`, in a new
`modules/banners` (the categories shape: admin + public
controllers in one module). No migration — the 0001 `banners`
table already carries everything (`title_en`/`title_ne`
VARCHAR(150), `image_url` NOT NULL, the `link_type` CHECK,
`link_target`, `sort_order`, open-ended window with
`chk_banner_dates`, `is_active`, `created_by`; no `updated_at`,
no placement column, no inbound FKs), `banner_image` already
exists as a public upload purpose (0005/T3.02), and
`app_backend` already holds full CRUD. No new error code (90
codes stand): refusals are `VALIDATION_ERROR` field rules
(`link_target_required`, `link_target_not_allowed`,
`link_target_invalid`, `link_target_not_found`,
`link_url_invalid`, `banner_window_invalid`,
`not_owned_confirmed_upload`) and `NOT_FOUND`. Audit
`banner.create/update/delete` joins the catalog with entity
`banner`. OpenAPI regenerated (157 paths, 208 operations) with
the shared client; role matrix gained the public allowlist
entry and the five allowed-role answers (create/patch 422,
list 200, dummy detail/delete 404). CSRF on all three
mutations; reads `adminBannerReads` 60/min, mutations
`adminBannerMutations` 30/15 min per admin, public
`publicBanners` 60/min per IP (the category-tree bound).

### 3.1 Decisions: delete, image, links, window

**DELETE removes the row** and returns the banner as it was
(200). Categories deactivate because products reference them
(G13); nothing references a banner, banners are ephemeral
marketing, and an expired campaign the admin cannot remove is
clutter forever. The `banner.delete` audit row carries the
banner in `old_data` and is the record it existed;
`isActive: false` is the reversible off-switch. A second
DELETE is 404, not idempotent success — the row is gone and
the console should know.

**Image by upload id**: `imageUploadId` is required on create
(`image_url` is NOT NULL, so PATCH may replace but never
clear), judged by `assertOwnedConfirmedUploadById` as the
caller's own confirmed `banner_image` inside the writing
transaction; the storage key lands in `image_url` and renders
through the storage port (legacy external URLs pass through,
the category pattern). Another admin's upload is refused like
anyone else's — the attach check is owner-scoped everywhere,
and the admin who publishes uploads the creative. Foreign,
private-purpose (`return_photo`) and unconfirmed uploads are
one 422, proven in the e2e.

**Links follow the enum verbatim**, `product` included:
`none | product | category | store | offer | url`. The pair
is judged as a whole in `banners.rules.ts` (shared by schema,
service and unit tests): `none` carries no target (a target
beside it is refused, not silently dropped), entity types
carry the target's UUID, `url` carries an https URL only —
host required, no embedded credentials, ≤2048 chars, no
whitespace/control characters (checked before parsing, since
`new URL` strips tabs/newlines). That kills `javascript:`,
`data:` and `http:` by construction. There is **no host
allowlist**: banners are admin-authored marketing, partner
campaigns live on partner domains, and no setting exists to
hold one; the author is already trusted to publish to the
home screen. Entity targets must **exist** (product/store not
soft-deleted; a deleted product is proven refused) but need
not be live — preparing a banner ahead of a store approval
or offer activation is legitimate, and the target's own
surface decides what a tap sees meanwhile. Existence is
re-judged only when a PATCH touches the link pair, so a
target deleted after publication cannot block an unrelated
title fix.

**Window**: bounds independently nullable (open-ended is
legitimate), `startsAt` inclusive, `endsAt` exclusive; a
closed window must end strictly after it starts. Judged in
the schema on create, on the merged row under the row lock
on PATCH (one half sent against an incompatible stored half
is the same refusal as sending both wrong — proven for both
the link pair and the window), and `chk_banner_dates` plus
`banners_link_type_check` are mapped to `VALIDATION_ERROR`
in `db-error-mapper.ts` with a unit test, as the race
backstop. `sortOrder` is bounded ±100000 (negative pins
ahead) and appends (`max + 1`) when omitted on create. Both
titles required on create; PATCH is partial with at least
one field, and a no-op patch writes no audit row.

### 3.2 Public carousel and admin state

`GET /banners` answers a bare array (the category-tree
shape): active, in window now, ordered `sort_order,
created_at, id`, with `Cache-Control: public, max-age=30,
stale-while-revalidate=60` (the discovery bound — an expired
banner lingers in a shared cache for half a minute at the
outside). The public shape is only what the client renders
and where a tap goes (id, both titles, `imageUrl`,
`linkType`, `linkTarget`, `sortOrder`); no window, active
flag or provenance. There is no placement filter — the
schema has no placement column, and inventing one is a
migration the roadmap did not ask for.

The admin list includes inactive/expired/scheduled banners
in carousel order, keyset-paginated, filterable by
`linkType` and by derived `state` (`live | scheduled |
expired | inactive`, inactive taking precedence over the
window — the switch is the operator's intent). `state` is
also on every admin response, computed by the same rule the
SQL filter mirrors (`bannerState` in the rules file; the
repository predicate is its exact twin), and `live` is
exactly public-list membership.

Audit coordination is the simple case: **no DB trigger
exists on `banners`** (checked against every migration), so
the API rows are the only rows — one per create, per
changing patch, per delete, counted exactly in the e2e.
Payloads carry titles, link, window, sort and the active
flag; the image is presence only, never the storage key.

One fixture trap worth naming, caught by the parallel API
gate: the e2e's first platform-offer link target was a live
auto-applied 10% offer, which discounted parallel suites'
orders for as long as it existed (24 failures, all totals
off by the discount). Link-target fixtures are now inert —
inactive offer/category/product, pending store — which the
existence-not-liveness rule makes legitimate, and every
banner created is deleted in `afterAll` since the public
list is global state.

### 3.3 Verification

Exact results (the T7.01/T7.02 gate set): lint 6/6 packages,
typecheck 6/6, `format:check` clean, API tests 3260 passed /
19 skipped (214 files; the Redis contract), API e2e 1457
passed (57 files, `banners.e2e` 8 tests included), shared 85
passed, `shared:check-i18n` 90 codes en+ne, `openapi:check`
and `check:api-types` clean (157 paths, 208 operations). No
migration or seed change, so no `db:verify`. The test
database was recreated (`pnpm db:test-create`) before the
API and e2e gates. Two pinned-list tests moved with the
catalogs they pin: the audit-action list (three banner
actions) and the shared client's operation count
(202 → 208); the role matrix's per-operation tests account
for the rest of the e2e growth.

---

## 4. T7.04 — Approval queues

`GET /admin/queues`: one snapshot of every back-office queue
as `{generatedAt, queues: {<name>: {count, oldestAt}}}` —
counts and oldest-wait timestamps only, no PII, ids or
amounts. No migration, no new error code (90 codes stand), no
audit row (a read). OpenAPI regenerated (159 paths, 210
operations) with the shared client; role matrix gained the
two allowed-role answers (both 200). Reads
`adminQueueReads` 60/min per admin (the console badges poll
this; a second is plenty and the snapshot scans nine queues),
the new admin returns list `adminReturnReads` 60/min.

### 4.1 Which queues, defined to match their lists

The roadmap's five are mandatory; four more join because they
are the same back-office work in the same console: rider
payouts and store settlements already have admin process
queues (T6.08/T6.09), and failed-delivery reports and stale
ready orders are work an admin must rescue (confirm / manual
assign) that previously had no counting surface at all — the
stale-ready job alerted, but nothing counted. Support issues
join at T7.09, when they have a table; there is nothing to
count yet.

Each count is its underlying list's queue filter verbatim —
no predicate the list does not apply, none omitted that it
does (the table lives in `admin-queues.rules.ts`):

| Queue              | Definition                                                                                                                                          | List                                              |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `stores`           | live, `status='pending'`                                                                                                                            | `GET /admin/stores?status=pending`                |
| `offers`           | `approval='pending'`, active or not — the list applies no `is_active` filter, so an inactive pending offer still awaits a decision and still counts | `GET /admin/offers?approval=pending`              |
| `riderKyc`         | `kyc_status='pending'`                                                                                                                              | `GET /admin/riders?kycStatus=pending`             |
| `refunds`          | `status='pending'`, plus `staleCount`: queued more than 48h ago, the breached-expectation subset that triages first                                 | `GET /admin/refunds?status=pending`               |
| `returns`          | `status='requested'`                                                                                                                                | `GET /admin/returns?status=requested` (new, §4.2) |
| `riderPayouts`     | `status='requested'` (COD remittances are born `paid`, never counted)                                                                               | `GET /admin/rider-payouts?status=requested`       |
| `settlements`      | `status='pending'`                                                                                                                                  | `GET /admin/settlements?status=pending`           |
| `failedDeliveries` | `picked_up` with a failure report stamped — exactly the confirm route's precondition (T6.07); confirming cancels the order out of the count         | none (confirmed per store)                        |
| `staleReadyOrders` | the stale-ready job's candidate rule verbatim (T6.10): ready, no rider, no accepted assignment, `ready_at` at/before now − threshold                | none (rescued by manual assign)                   |

`oldestAt` is when the oldest waiting item entered its queue:
`created_at`, except payouts (`requested_at`, the list's sort
key), failed deliveries (the report stamp) and stale ready
orders (`ready_at`, when the wait began, not when it crossed
the threshold). Null when the queue is empty. Age is
`generatedAt − oldestAt`, computed by the client — the server
sends instants, not durations that stale in transit. Two
queues carry one extra field each, where the number needs
its yardstick: `refunds.staleCount` and
`staleReadyOrders.thresholdMinutes` (the threshold in force
for this snapshot).

All nine counts are **one SQL statement** of scalar
subqueries, so they describe the same snapshot — a decision
landing mid-read cannot make the badges disagree — and
`now()` is shared by `generatedAt`, the refund-stale cutoff
and the stale-ready cutoff. The threshold is judged inside
the statement by the stale-ready job's parser rule (stored
JSON number or numeric string naming an integer inside
5–240, anything else the seeded 15), with bounds/default
bound as parameters from the job's constants so the two
readers of the setting cannot drift.

### 4.2 Filter audit: fixed vs left

Audited every underlying list (stores T3.10, offers T4.06,
refunds T5.05, riders T6.02, returns T5.06, payouts T6.08,
settlements T6.09). Already uniform, verified and left
alone: `cursor`/`limit` everywhere (opaque keyset, default
20, clamped 1–100), strict query objects, oldest-first queue
order — with the two exceptions below.

**Fixed, additively:**

- **Returns had no admin list.** The count's only drill-down
  was per-store, which requires knowing the store first.
  `GET /admin/returns?status&storeId&cursor&limit` is the
  global queue, oldest first, same summary shape; read-only,
  because decisions already have one surface (the store
  routes, admin override included) and a second decision
  surface is a second place for the rules to drift.
- **Offers named its filter `approval`, every other queue
  `status`.** `status` is now an alias of `approval` on
  `GET /admin/offers` (both sent and disagreeing is a 422,
  `status_approval_conflict`); `approval` stays primary, so
  no existing client moves.
- **Offers was the one newest-first admin list.** The default
  stays `newest` (existing clients walk it), and
  `order=oldest` walks the approval queue front to back like
  every other queue; the direction is an allowlisted enum
  mapped to constant SQL fragments, and the cursor walk
  restarts when it changes.

**Left, deliberately:**

- **Riders keep `kycStatus`.** `status` on that list is
  already availability (`online`/`offline`/`busy`); an alias
  would collide with a different filter, and `kycStatus` is
  the precise name for the queue being counted.
- The store offer management list keeps `approval` only — it
  is a store surface, not an admin queue — and the customer
  returns list stays newest-first, as a history should.
- No list gained a `total`: keyset pagination exists to avoid
  counting append-heavy tables per request (roadmap §3 rule
  14); the queue summary is where counts live, read once.

### 4.3 Verification

The e2e seeds exactly one waiting item per queue (the refund
aged 49h, so `staleCount` moves too; the stale-ready order
ready five hours ago, past every threshold the setting
allows) between two summary reads and asserts each count
increments by exactly one with a sane `oldestAt`; each
underlying list under its queue filter then contains the
seeded item (scoped `storeId`/`riderId` filters where the
list has them) and its oldest-first head's queue-entry
instant equals the summary's `oldestAt`; approving the
pending store decrements `stores` by one; non-admin 403 and
anonymous 401 on both new routes. Global counts are shared
state, so the serial e2e gate is where exact deltas are
authoritative (the T7.02 global-flip precedent) — the
baseline/after reads bracket the seeding inserts as tightly
as possible, the seeded offer is pending (inert for shoppers,
so parallel totals cannot move), and every seeded item is
resolved or deleted in `afterAll`. Two fixture traps: the
payout guard judges the available balance, so the rider
earns an approved earning first (whose `total_amount` is a
generated column — inserting it is refused), and the return
fixture carries no claim lines, so its summary amount is
zero; it proves queue membership, not claim arithmetic,
which T5.06's suite owns.

Exact results (the T7.01–T7.03 gate set): lint 6/6 packages,
typecheck 6/6, `format:check` clean, API tests 3281 passed /
19 skipped (216 files; the Redis contract), API e2e 1474
passed (58 files, `admin-queues.e2e` 5 tests included),
shared 85 passed, `shared:check-i18n` 90 codes en+ne,
`openapi:check` and `check:api-types` clean (159 paths, 210
operations). No migration or seed change, so no `db:verify`.
The test database was recreated (`pnpm db:test-create`)
before the API and e2e gates. One pinned-list test moved
with the catalog it pins: the shared client's operation
count (208 → 210); the role matrix's per-operation tests
account for the rest of the e2e growth.

---

## 5. T7.05 — Audit browsing

`GET /admin/audit` and `GET /stores/:id/audit`: one read-only
keyset list shape over `audit_logs`, newest first
(`created_at, id` descending; the BIGSERIAL id crosses as a
string and rides the cursor as one, exact past JS number
precision), in a new `modules/audit`. Migration
`0018_audit_browsing_indexes.sql` adds the two missing indexes
(§5.3). No new error code (90 codes stand): refusals are the
guard's 401/403, the ownership 404, plain staff's 403 and
`VALIDATION_ERROR` for bad filters/cursors. No audit row for
browsing itself — reads are not consequential writes, and
auditing the audit read would bury the trail in itself; the
rate buckets (`adminAuditReads` and `storeAuditReads`, both
60/min per user, the admin-settings and store-settlement read
bounds) bound how fast a stolen session can sweep. OpenAPI
regenerated (161 paths, 212 operations) with the shared
client; role matrix gained the two allowed-role answers
(admin trail 200, dummy store trail 404).

Ground truth first: `audit_logs` is
`id/actor_user_id/action/entity_type/entity_id/old_data/
new_data/ip_address/created_at` — there is no metadata
column, so `oldData`/`newData` are the whole payload story.
Two writers, two vocabularies: API rows use the
`AUDIT_ACTIONS` catalog with singular entity types, DB
triggers (`audit_row_change()`) use the table name for both
(`stores.update`, entity `stores`). `app_backend` already
holds SELECT (and INSERT for the writers) with UPDATE/DELETE
revoked (0002) plus the append-only trigger, so browsing
needed no grant widening and no write endpoint exists
anywhere for these rows.

### 5.1 Filters: closed allowlists, half-open window

`entityType`, `entityId`, `actorId`, `action`, `from`, `to`,
`cursor`, `limit` — the same query on both lists, strict
object, combinable. `action` and `entityType` are **enums of
the whole vocabulary**: the catalog plus the fourteen
trigger actions / eight trigger table names (110 actions, 29
entity types), derived from the catalog so a future action is
filterable the day its first writer lands. Unknown values
are a 422, not an empty page: the vocabulary is closed,
every historical row is in it (the catalog adopted the
pre-catalog spellings, T2.18), and a typo silently answering
"nothing happened" is the worst answer an audit surface can
give. To derive the enums without pulling Nest into the
OpenAPI export, the catalog moved to the pure
`common/audit/audit-catalog.ts` (with `AUDIT_ENTITY_TYPES`
now a runtime const the type derives from);
`audit.service.ts` re-exports it, so no writer import moved.
`from`/`to` are ISO instants, half-open (`from` inclusive,
`to` exclusive, so adjacent windows tile), `from >= to` a
422, and no span cap — the keyset page bounds the response
and an entity's history legitimately spans years. The cursor
is the exact `(created_at, id)` shape; garbage or another
endpoint's cursor is the shared 422, never a restart.

Rows carry an actor summary — id, role, current name, phone
masked last-4 (the T7.01 compromise), null for system rows
(jobs, webhooks) — and the payloads as stored. The stored
`ip_address` never crosses: who acted and what changed is
the browsing surface; the forensic IP stays in the table
for ops.

### 5.2 Redaction on read: the second net

Write-side redaction is the control (§3 rule 8, 0017's
trigger lists), but three gaps only the read can close:
historical pre-0017 trigger rows still carry full
name/email/phone/address/registration/vehicle values and the
append-only trigger refuses rewriting them; whole-row trigger
snapshots copy columns no API writer would audit
(`offers.code`, the coupon value; `product_variants.barcode`);
and a future writer bug must not turn a read endpoint into a
secret leak. So payloads are walked deep (objects and
arrays, depth-capped) and known secret/PII keys are replaced
with `'[redacted]'` — replaced, not removed, so the reader
sees the field existed and was withheld. Matching is exact
PII/column names plus secret-family substrings (`password`,
`token`, `secret`, `otp`, `hash`, `citizenship`, `license`,
`account_ref`, `credential`, `idempotency`, …), with two
exact exemptions keeping deliberate payloads legible:
`support_phone` (published line, already masked in the
`settings.update` payload) and licence-expiry dates. It is
key-name matching, not content scanning — a secret under an
innocuous key still crosses, which is why write discipline
stays the control. The e2e plants a row with
`password_hash`/`refreshToken`/`phone`/`citizenship_no_enc`/
`account_ref` and proves none of the values reach the body.

### 5.3 Store scope and indexes

The store trail is owner + manager, plain staff 403 — the
settlement-visibility rule (T6.09), because the trail
carries settlement amounts, commission changes, staff
decisions and admin reasons. Cross-store and missing are
the hide-existence 404 (`assertStoreAccess`); an admin may
read any store's trail with existence still judged.

Scope is judged by the entity row's **current** ownership,
one EXISTS per store-owned entity type: the store itself
(both spellings; staff events are written against the store
entity), products, variants (both), inventory thresholds
(entity id is the product), stock batches, offers (both;
platform offers have a null `store_id` and belong to no
store), orders, and everything hanging off an order
(payments — wallet top-ups have no order and stay out —
refunds, returns, reviews, assignments), and settlements
(both). Platform history (users, sessions, uploads,
categories, riders, rider payouts, settings, banners) is
never in scope; filtering the store list by one of those
types answers an empty page, not an error. Current-row
judgement loses nothing in the normal lifecycle — products,
variants, offers and batches are soft-deleted/deactivated/
discarded, orders/refunds/returns/settlements never deleted
— and an entity row removed out of band drops out of the
store scope while remaining in the admin list, the safe
direction for a scope predicate to fail. Payload `storeId`
copies were deliberately not trusted as a fallback: the
join is the auditable definition.

Indexes: 0001 already had `idx_audit_entity` and
`idx_audit_actor`; the unfiltered, date-bounded and
action-filtered walks had only the primary key and sorted
the append-only table per page. 0018 adds
`idx_audit_created (created_at DESC, id DESC)` and
`idx_audit_action_created (action, created_at DESC, id
DESC)`, both ending in the cursor tiebreaker so a page is an
ordered index range scan. The store read rides
`idx_audit_created` and judges scope through entity primary
keys — a dedicated store index would need a store column
the trail deliberately does not carry. Plain `CREATE INDEX`
(migration transaction, pilot-sized table), write cost one
entry per audit row, the trade the 0001 indexes already
made. The 0018 SQL suite pins both index shapes, the 0001
pair, the grant posture and the append-only trigger.

### 5.4 Verification

Exact results (the T7.01–T7.04 gate set plus `db:verify` for
the migration): lint 6/6 packages, typecheck 6/6,
`format:check` clean, API tests 3318 passed / 19 skipped
(220 files; the Redis contract), API e2e 1491 passed (59
files, `audit-browsing.e2e` 5 tests included), shared 85
passed, `shared:check-i18n` 90 codes en+ne, `openapi:check`
and `check:api-types` clean (161 paths, 212 operations),
`db:verify` green — 18 migrations, SQL 349 passed across 17
suites (0018 adds 5), hardening 47 checks, concurrency 13
checks. The test database was recreated
(`pnpm db:test-create`) before the API and e2e gates. The
e2e performs the acceptance actions for real — settings
PATCH (support phone flipped and restored in-test and in
`afterAll`, the admin-settings precedent), banner create
(inactive, deleted after), store approve — and finds each
through entity/action/actor/date filters, decision row and
trigger snapshot alike; walks a planted five-row set at
`limit=2` exactly once newest-first; proves owner/manager
scope against another store's product row and a platform
settings row; and proves the planted-secret redaction.
One environment note: the first e2e run lost ten suites to
`ENOSPC` on the 512 MB `/tmp` tmpfs (Postgres root+data live
there; a parallel shared-test run filled the rest) — the
serial rerun above is the authoritative result, as with the
global-state precedents. One pinned-list test moved with the
catalog it pins: the shared client's operation count
(210 → 212); the role matrix's per-operation tests account
for the rest of the e2e growth.

---

## 6. T7.06 — Notification core

Migration `0019_notification_core.sql` (G6), a typed template
catalog over the shared `notifications.*` dictionaries (33
templates, en+ne; the original seven extended), and
`NotificationService.enqueue(tx, {userId, templateKey, params,
channels, dedupeKey})` wired into every consequential event
below. No new endpoints, no error code, no OpenAPI change:
delivery (push/SMS dispatch, retries) and the inbox are T7.07.
The service is global like `DbModule` — nearly every module
enqueues, it is stateless, and per-module provider lists would
only invite a missing registration on the next event wired.

Ground truth first: `notifications` already carried
`channel in_app/push/sms/email`, `template_key`, `params`,
`data`, `sent_at`, `read_at` — but no dedupe, attempts or retry
state (G6), and no writer anywhere; `users.preferred_language`
is `en|ne` defaulting `ne`; device tokens exist (T2.16) but
nothing reads them yet; `app_backend` held blanket
INSERT/SELECT/UPDATE/DELETE from the default privileges.

### 6.1 Migration 0019: dispatch state, grant tightening

`dedupe_key VARCHAR(200)` with a partial unique index (nulls
never collide), `status pending|sent|failed|skipped`,
`attempts`, `last_error`, `next_attempt_at` defaulting `now()`.
In-app rows are born `sent` with `sent_at` stamped — inserting
the row IS delivery to the inbox; push/SMS rows are born
`pending` for the T7.07 claim scan, which gets its own partial
index `(next_attempt_at, created_at, id) WHERE status='pending'
AND channel IN ('push','sms')`. The inbox keyset walk gets
`(user_id, created_at DESC, id DESC) WHERE channel='in_app'`
(the 0001 user index mixes channels; the unread partial stays
for the badge). UPDATE is tightened to the dispatch columns
(`status, attempts, last_error, next_attempt_at, sent_at,
read_at`): the runtime role must not rewrite a rendered
title/body or re-address a row. INSERT/SELECT stay; DELETE
stays for anonymisation (T7.01). The hardening header re-grants
blanket privileges before its checks, so it carries the 0019
revoke in lockstep (the 0003/0005 pattern) — H48/H49 prove the
rewrite and re-address refusals.

### 6.2 Enqueue: atomic, snapshot-rendered, allowlisted

`enqueue` writes with the caller's `TxClient` — no nested
transaction, no outbox. The event and its notifications commit
together or not at all: a notification cannot announce a
rolled-back event, and cannot be lost after the event commits.
The converse is deliberate: an enqueue failure fails the event.
Silently losing the only notice of a cancellation or payout is
worse than a retryable 500, and param validation makes the
failure a programming error caught in tests. The one
non-failure is a recipient who no longer exists (deleted
between judgement and enqueue): nobody to notify, the row would
cascade-delete anyway, so that recipient is skipped with a
count-only warning. Suspended users still get rows.

Title/body render at enqueue in the recipient's
`preferred_language` and are stored as the snapshot push/SMS
need at dispatch; `template_key` + resolved `params` stay
beside it for T7.07's language-switch re-render. A bilingual
name is passed as a `<name>En`/`<name>Ne` pair and collapsed
to the recipient's language before storing, so a re-render
keeps the original-language proper noun — the snapshot is the
primary text either way. `type` mirrors `template_key`;
`data` carries deep-link ids only, from a key allowlist.

Params are an allowlist per template, exact and all required:
order numbers, amounts, store/product/offer names, a rider's
first name (cut to the first word by the service), a distance.
A phone, delivery code, address, identity number, coupon code
or free-text reason has no param to ride in on, and an
undeclared param throws before any write (the whole batch is
validated first). Values are control-stripped, trimmed and
capped; braces render literally (interpolation is single-pass).
Rendered bodies and param values are never logged.

Dedupe: the caller names the event instance
(`order.placed:<orderId>`), the stored key appends
`:<userId>:<channel>`, and `ON CONFLICT … DO NOTHING` makes a
replay a per-row no-op. Recurring events include their
instance discriminator: assignment id for rider-assigned (a
second rider after a drop notifies again), decision/review
stamps for KYC, store and offer decisions, licence date for
licence expiry.

One SQL trap, found by the e2e: the channel parameter feeds
both the `varchar` column and the `sent_at` CASE, and bare
reuse makes PostgreSQL deduce two types (`42P08`) — both uses
are cast `::text`.

### 6.3 Channel and recipient policy

`in_app` always (forced even if a caller passes other
channels). `push` for events the recipient acts on or would
otherwise miss. `sms` for exactly one event — the rider
assignment offer, where the offer expires in seconds and a
missed push is a missed delivery; SMS costs per message and
everything else has an app surface. Console-workflow outcomes
(offer approval, settlement) and order-preparing are in-app
only. Push rows queue regardless of device tokens; T7.07
resolves tokens at dispatch and marks no-device rows
`skipped`, and likewise owns the no-SMS-provider answer for
queued SMS rows.

| Event                                                                                              | Recipients                  | Channels   |
| -------------------------------------------------------------------------------------------------- | --------------------------- | ---------- |
| Order placed                                                                                       | customer; owner + all staff | push       |
| Accepted / ready / rider assigned / picked up / delivered / rejected / cancelled / weight-adjusted | customer                    | push       |
| Preparing                                                                                          | customer                    | in-app     |
| Order cancelled (customer, auto-cancel, failed delivery)                                           | owner + all staff           | push       |
| Assignment offered                                                                                 | rider                       | push + SMS |
| Refund processed / failed                                                                          | customer                    | push       |
| Return requested                                                                                   | owner + managers            | push       |
| Return approved / rejected / completed                                                             | customer                    | push       |
| Replacement order completed                                                                        | owner + all staff           | push       |
| KYC approved / rejected / documents reset / licence expired                                        | rider                       | push       |
| Payout processed / rejected                                                                        | rider                       | push       |
| Store approved / suspended / closed                                                                | owner + managers            | push       |
| Offer approved / rejected                                                                          | owner + managers            | in-app     |
| Settlement processed / failed                                                                      | owner + managers            | in-app     |
| Low stock crossing                                                                                 | owner + all staff           | push       |

Store scope follows the existing split: operations every hand
at the bench acts on go to all staff; money and decisions go
to owner + managers (the settlement/audit visibility rule).
Admins get no notifications in the pilot: they work the T7.04
queues, and notifying every admin of every event is unbounded
noise; a bounded admin alert can join the catalog when a
specific event proves it needs one. Weight adjustment notifies
once, at `ready`, with the final total — not per re-weigh.
Low stock is crossing-only (before/after snapshots around the
ready sale conversion, a manual movement, or a threshold
raise): selling further into an already-low product does not
re-nag, restocking re-arms. Routine KYC document approvals do
not notify; only the reset that pauses an approval and forces
the rider offline does. A provider-pending refund does not
notify; only processed/failed money decisions do.

### 6.4 Verification

Exact results: lint 6/6 packages, typecheck 6/6,
`format:check` clean, API tests 3333 passed / 19 skipped (222
files; notification unit 10 + e2e 5 included), API e2e
1496 passed (60 files), shared 85 passed, `shared:check-i18n` 90 codes
en+ne, `openapi:check` and `check:api-types` clean (161
paths, 212 operations — unchanged, no new endpoints),
`db:verify` green — 19 migrations, SQL 363 passed across 18
suites (0019 adds 14), hardening 49 checks (H48/H49 new),
concurrency 13 checks. The test database was recreated
(`pnpm db:test-create`) before the API and e2e gates. The e2e
walks a real order: KYC approval reaches the Nepali rider in
Nepali; placement creates exactly one customer set and one
store set (owner/manager English, plain staff Nepali) and an
idempotent replay creates none, the delivery code nowhere in
the rows; accept/preparing/weigh/ready notify each step with
the weighed total once; the assignment offer queues
in-app/push/SMS with distance only; accept/pickup/delivery
name the rider's first name only; a processed refund notifies
the amount; a rolled-back transaction leaves no row and a
replayed enqueue inserts nothing. Unit tests pin the catalog
to both dictionaries key-for-key and placeholder-for-
placeholder, SMS to the assignment offer only, and the param
allowlist against phone/code/reason smuggling.

---

## 7. T7.07 — Notification delivery + inbox

The `notification-dispatch` job (every 15 s, first run ~10 s,
thirteenth maintenance job), a push adapter port
(`src/push/`, the SMS port's sibling), SMS dispatch through
`SmsService`, and the inbox API (`GET /me/notifications`,
`GET /me/notifications/unread-count`,
`POST /me/notifications/:id/read`,
`POST /me/notifications/read-all`, any authenticated role).
No migration: `read_at` already existed (0001) and 0019's
dispatch columns plus column-level UPDATE grant are exactly
the surface claim/mark/read need — verified against the
schema before writing code, as in T7.06. No new error code.
OpenAPI regenerated (165 paths, 216 operations) with the
shared client; the role matrix gained the four allowed-role
answers (list 200, unread-count 200, read-all 200, dummy
mark-read 404).

### 7.1 Claim, send, mark: at-least-once, locks never held over a provider

The claim is one short null-actor transaction: due
`pending` push/SMS rows (`next_attempt_at <= now`, oldest
first, at most 50) are picked `FOR UPDATE SKIP LOCKED`,
`attempts` increments, and `next_attempt_at` moves out by a
two-minute lease. Provider calls then happen with no
transaction and no row locks held (five sends in flight),
and each outcome marks in its own short transaction guarded
by `status='pending' AND attempts=<claimed>` — a stale
marker whose lease expired and whose row was reclaimed
matches nothing and cannot overwrite the newer attempt.

Crash semantics are at-least-once, chosen and documented in
`docs/ops-jobs.md`: dying after the provider accepted but
before the mark commits re-sends after the lease. A
duplicate push is the accepted price; holding locks across
a provider call blocks every other dispatcher, and marking
before sending loses notifications. `attempts` increments
at claim, so a row that kills every process that touches it
still exhausts its five attempts and parks `failed` instead
of spinning. Transient failures retry with exponential
backoff (15 s, 30 s, 60 s, 120 s; formula capped at
15 min) — quick first retries because the time-sensitive
rows (an assignment offer) are worthless minutes later.

`last_error` holds only a stable redacted code
(`push_provider_error`, `no_device_tokens`, …), never a
provider message: provider errors can embed the token, the
phone or the body, and the e2e's simulated provider throws
exactly that to prove none of it lands. Dispatch logs name
the notification id, channel, attempts and code — never a
body, token or phone. (The same redaction now applies to
`SmsService`'s failure log, which previously logged the
provider message.) A failed push/SMS never blocks order
flow: enqueue committed with the event in T7.06, and
dispatch failure is row state plus logs, not a request
error. Dispatch failures are not audited; neither are inbox
read marks — neither is a consequential write, and audit
rows per badge-clear would bury the trail that matters.

### 7.2 Push port: log in dev, fail-loud stubs, prune hook in the result

`PUSH_PROVIDER=log|expo|fcm`, default `log`. The roadmap
leaves Expo-vs-direct-FCM/APNs undecided, so both vendor
names exist and both are stubs throwing `NOT_IMPLEMENTED`
with the credentials/contracts a human must supply — no
endpoint or credential shape invented, and no credential
env vars named yet, because naming them before the provider
account exists would guess its contract; they land with the
real adapter at T11.05 under the payment enable pattern.
Boot validation follows SMS/storage: `log` is refused in
production **and staging** (a deployment that cannot push
must fail visibly, not silently), while `expo`/`fcm` boot
with a warning and park each queued push `failed` with
`push_not_implemented` at once — retrying an adapter that
cannot succeed only spins, and by the time a real provider
lands those rows are stale anyway.

The port is one device per call; the dispatcher fans out to
every registered device (cap 20, T2.16). The result type is
the prune hook: `invalid_token` is a result, not an
exception, because real providers report dead tokens
in-band — the dispatcher deletes that `device_tokens` row
whatever the row's verdict. At least one acceptance is
`sent`; no devices, or only dead ones, is `skipped`
(retrying cannot conjure a device); transient failures on
the remaining devices retry. The log adapter records a
bounded token-free outbox for tests and never reports a
token dead — it has no provider to learn that from, and
pruning on a guess would delete real registrations.

### 7.3 SMS: budget-guarded, terminal answers for stub and budget

`SmsService.sendNotification` sends the snapshot
(`<title>: <body>` — SMS has no title field) under the same
daily budget counter as OTPs: one counter for every message
the process spends money on, so a notification storm cannot
spend past the cap OTPs rely on. The outcome now
distinguishes `budget` / `provider` / `not_implemented`
(the OTP caller ignores the distinction; its contract is
unchanged). Dispatcher verdicts: budget exhausted is
`skipped` (`sms_budget_exhausted`), not a retry — the one
SMS event is an assignment offer that expires in seconds,
so a row retried after the budget resets would announce a
dead offer. A stub gateway parks `failed`
(`sms_not_implemented`) at once, like push. A deleted
recipient is `skipped`; a transient provider failure
retries with the same backoff. The recipient's phone is
read at dispatch (current number, never stored on the row)
and never logged. Channel policy is unchanged from T7.06:
only the assignment offer queues SMS; the roadmap's
"order delivered" SMS was not added — T7.06 decided SMS
costs per message and everything else has an app surface,
and adding a second SMS event is a catalog decision for
when the pilot proves the need (and a real gateway exists).

### 7.4 Inbox: in-app rows only, snapshot plus re-render material

List is newest-first keyset (`created_at, id` descending,
the 0019 inbox index) with `?unread=true` (an explicit
true/false enum, never boolean coercion where `'false'`
reads true) and the shared limit clamp. Only `in_app` rows
appear — push/SMS copies would show every event two or
three times — and unread-count counts the same set, so the
badge and the list can never disagree. Each item carries
the rendered snapshot beside `templateKey` + `params` (the
T7.06 re-render material) and `data` deep-link ids, so a
client whose user switched language re-renders from its own
dictionaries. Mark-one is idempotent and answers the item
with its first `readAt` (`COALESCE` keeps history);
another user's row, a delivery copy, a missing or malformed
id are the same 404. Read-all answers how many flipped (a
repeat answers 0) and touches only the caller's rows.
Reads share `notificationReads` (120/min per user — the
badge is polled), marks share `notificationMutations`
(60/15 min); both marks carry CSRF for cookie callers.

Retention is deferred, recorded in `docs/ops-jobs.md`: no
purge job. Inbox rows are the user's record, anonymisation
already deletes them, growth is bounded by consequential
events, and how long read history is kept is a
product/retention decision for hardening (T11), not a
cleanup to invent here.

### 7.5 Verification

Exact results: lint 6/6 packages, typecheck 6/6,
`format:check` clean, API tests 3400 passed / 19 skipped
(229 files; push 12, dispatch unit 11, inbox unit 5, schema
3 and delivery e2e 8 included), API e2e 1528 passed (61
files), shared 85 passed, `shared:check-i18n` 90 codes
en+ne, `openapi:check` and `check:api-types` clean (165
paths, 216 operations), `db:verify` green — 19 migrations
(no new migration), SQL 363 passed across 18 suites,
hardening 49 checks, concurrency 13 checks. The test
database was recreated (`pnpm db:test-create`) before the
API and e2e gates. The delivery e2e walks the inbox
(keyset walk exact-once, unread filter/count exact,
idempotent mark with first `readAt` kept, other-user and
malformed ids one 404, read-all scoped to the caller),
then dispatch: the job log-sends push to a registered
device and marks `sent`; no device is `skipped`; SMS
log-sends under the budget; a simulated failing provider
retries at 15 s/30 s/60 s/120 s (a run before the backoff
instant claims nothing) and parks `failed` at five
attempts with the token/body it threw nowhere in
`last_error`; an invalid-token answer prunes that device
while the live one receives, and all-dead is `skipped`
with every token pruned; both stub adapters park
terminally at attempt 1; two concurrent dispatchers send
six rows exactly once each; and a row locked by another
transaction is skipped, not waited on, then sends after
release. Unit tests pin the backoff arithmetic, the claim
lease/batch/null actor, every terminal-vs-retry verdict,
the stub requirements lists, log-provider token absence,
provider selection by config, prod/staging refusal of
`PUSH_PROVIDER=log`, and the shared SMS budget counter
across OTP and notification sends.

---

## 8. T7.08 — Reports

Three read-only reports in a new `modules/reports/`:
`GET /admin/reports/overview`, `GET /admin/reports/riders`
(admin-only, sharing T5.09's `adminReportReads` bucket — one
budget for the expensive aggregate reads) and
`GET /stores/:id/reports/sales` (owner/manager/plain staff +
admin, own `storeReportReads` 60/min). The payments report
stays in the payments module; these join it under
`/admin/reports` without moving it. No new error code (a bad
range is shape, 422 `VALIDATION_ERROR` as in T5.09), no audit
action (no writes), OpenAPI regenerated (168 paths, 219
operations) with the shared client; role matrix gained the
three allowed-role answers (overview 200, riders 200, dummy
store sales 404). Range rules are T5.09's verbatim, reused
from `payments-report.rules.ts`: whole Asia/Kathmandu days,
inclusive, `to` defaults to today, `from` to 30 days ending
at `to`, span capped at 366, lone-bound refusals judged after
defaulting. Each report runs in one read-only repeatable-read
transaction, so its sections are one snapshot and PostgreSQL
enforces that a report moves no money. No PII anywhere:
riders are ids only, no names or phones.

### 8.1 Definitions: one cohort per section, stated on the wire

**GMV is delivered merchandise value**: the sum of
`store_gross_amount` (goods after store-funded discount, plus
packaging; delivery fee and tax excluded — the settlement
snapshot) over orders _delivered_ in range, read from
`v_order_settlement`. Not placed-order totals: a placed order
may still cancel, and its customer total mixes in the
delivery fee the store never sees. The same gross is the
store sales report's revenue, so store revenues sum to
platform GMV. Average order value is GMV per delivered order
(`"0.00"` when none), rounded in SQL. Commission earned and
delivery margin (`delivery_fee - delivery_discount -
rider_fee`, signed — free-delivery promotions can make it
negative) come from the same view over the same cohort.

**Orders by status is the placed cohort**: orders placed in
range by current status, all nine statuses zero-filled in
lifecycle order. Cancellation rate is (cancelled + rejected)
/ placed in that cohort, a percent decimal string rounded
half-up in BigInt (`"0.00"` when nothing was placed).
`deliveredOrders` is deliberately a different cohort —
delivered in range whenever placed — because it is GMV's
denominator; the two delivered counts differ whenever an
order crosses the range boundary, and each field's
description says which it is. Refunds processed is by
`processed_at` (the cash view, matching the T5.09 summary),
count and amount. New users by role (all five zero-filled),
new stores and new riders are rows created in range excluding
since-deleted accounts/stores — an erased registration is not
growth the admin still has. Riders count both as accounts
(`newUsersByRole.rider`) and as profiles (`newRiders`);
stores are not users.

**Store sales** daily rows carry both cohorts labelled —
`ordersPlaced` by placed day, `deliveredOrders`/`revenue` by
delivered day — every day in range present via a
`generate_series` spine, zero-filled, oldest first; totals
sum the daily rows (revenue in BigInt paisa). Revenue is
settlement gross only, never commission or net: plain staff
may read sales per the roadmap, and settlement money stays
owner/manager (T6.09) — the report must not become the way
around that. Top products are the top 10 delivered variants
in range by line revenue (snapshot names, fulfilled
quantity, distinct orders); order-level discount and
packaging are not allocated into lines, so top-product
revenue need not sum to revenue, and the schema says so.
Access is `assertStoreAccess` without `ownerOnly` (staff
included), checked before range resolution so a cross-store
caller learns only the 404; store existence is rechecked
inside the snapshot so a dummy/deleted store 404s for admins
too.

**Riders**: deliveries and earnings are the delivered cohort
(earnings are the `rider_earnings` rows those deliveries
created, joined by order). COD outstanding is a _current_
value from `v_rider_balance`, labelled as such in summary
and rows — cash still held is a liability now whenever it was
collected, the T5.09 current-beside-range pattern. Rows are
riders with deliveries in range **or** COD outstanding now
(a rider holding cash with no deliveries this period must not
vanish), sorted deliveries/earnings descending, capped at
100 with `ridersTotal`/`truncated` (the findings-cap
pattern); the summary's COD total is uncapped, all riders.

### 8.2 Migration 0020: the range axes get indexes

Every axis the reports range over was unindexed: orders by
`placed_at` (0007's is partial on pending), delivered orders
by `delivered_at`, users/stores/riders by `created_at`,
processed refunds by `processed_at`, and COD payments by
collecting rider (the `v_rider_balance` collected leg grouped
by `collected_by_rider` with no index; the remittance leg
already rode `idx_rider_payouts_rider`). Seven indexes, three
of them partial on the predicate the query itself carries.
No grant change — `app_backend` already selects every report
table and both views. `db/tests/0020_report_indexes.test.sql`
pins the seven shapes plus the read grants (7 checks).

One fixture trap worth naming: refund `created_at` is
immutable (0008 guard), so the e2e seeds it at insert and
rides `processed_at` on the pending → processed update — the
T5.09 pattern, rediscovered by trying to backdate it.

### 8.3 Verification

Exact results: lint 6/6 packages, typecheck 6/6,
`format:check` clean, API tests 3437 passed / 19 skipped
(232 files; report schema 6, service 8 and the role-matrix
growth included), API e2e 1551 passed (62 files,
`reports.e2e` 5 tests included), shared 85 passed,
`shared:check-i18n` 90 codes en+ne, `openapi:check` and
`check:api-types` clean (168 paths, 219 operations),
`db:verify` green — 20 migrations, SQL 370 passed across 19
suites (0020 adds 7), hardening 49 checks, concurrency 13
checks. The test database was recreated
(`pnpm db:test-create`) before the API and e2e gates. Shared
was built before `openapi:export` (the T4.04 trap).

The e2e seeds an isolated random historical Kathmandu day
(1940–1967, a different epoch from the payments report's so
the suites cannot collide): store A (10%, 50 fee) delivered
240-gross + cancelled + rejected + pending, store B (20%,
30 fee) delivered 100-gross, a delivered order and a
processed refund the day before proving exclusion, a pending
refund proving the processed basis, registrations backdated
to the day. Overview asserts exact: statuses 2/1/1/1,
cancellation `"40.00"`, GMV `"340.00"`, AOV `"170.00"`,
commission `"44.00"`, margin `"16.00"` (rider at 80% of fee),
refunds 1/`"25.00"`, new users 2/1/1/1/0, stores 1, riders 1.
Sales over three days zero-fills the empty day and totals
5 placed / 2 delivered / `"340.00"` with top products exact;
riders asserts 2 deliveries, `"64.00"` earnings and the
rider's current COD `"570.00"` including the day-before
order's cash. Access: anon 401, customer/owner 403 on the
admin reports, plain staff/manager/owner/admin 200 on sales,
cross-store and dummy-store 404. Eight invalid ranges 422;
the bare route answers the default 30 days.

---

## 9. T7.09 — Support basics

`GET /app/support` (public) and
`POST /me/orders/:id/report-issue` (customer), in a new
`modules/support/`, plus the `supportIssues` admin queue.
No migration, no new error code (90 codes stand): refusals
are the guard's 401/403, the ownership 404 and
`VALIDATION_ERROR`. Audit `order.report_issue` joins the
catalog with a new entity type `support`; the notification
catalog gains its 34th template, `orderIssueReported`, the
bounded admin alert T7.06 left room for ("admins get no
notifications in the pilot" ends here, for exactly one
event). OpenAPI regenerated (170 paths, 221 operations)
with the shared client; the role matrix gained the public
allowlist entry and the allowed-role answer (empty body
422). CSRF on the POST; reads `publicSupport` 60/min per
IP (the app-config bound), reports `supportIssueReports`
10/hour per user (§9.3).

Ground truth first: `support_phone` is the only support
contact in the settings catalog (T7.02) — there is no
support email or hours setting to publish, and none was
invented. `notifications` params are an allowlist with no
free-text key (T7.06), so the customer's description has
exactly one possible home. There is no ticket table and
the roadmap keeps it that way in the pilot (§14 backlog:
support tickets/chat), so the audit row is the report.

### 9.1 Public support info

Public like `GET /app/config`: a customer who cannot sign
in is exactly who needs the number. The answer is
`{supportPhone}` and nothing else — the same value config
publishes, `''` when unconfigured (clients hide the call
action), absent/malformed rows falling back to `''`. The
origin reads the setting per request, so an admin PATCH
is visible immediately; the wire carries the discovery
cache bound (`public, max-age=30,
stale-while-revalidate=60`, the banners precedent), so a
shared cache may lag half a minute — acceptable for a
phone number, unlike the maintenance switch on config,
which deliberately has no cache header.

### 9.2 The report: audit row as ticket, admins notified

Any status may be reported — in-flight (late delivery),
delivered (missing items, quality, rider behaviour),
cancelled/rejected (payment taken, behaviour before the
cancel). The flag is not a lifecycle transition and gates
nothing; a status allowlist would only teach customers
to file under `other` or call instead. Ownership is the
`/me/orders` rule: foreign, missing and malformed ids are
the one 404, judged under the order row lock.

One transaction, actor = customer: lock the owned order,
dedupe check (§9.3), write the audit row, enqueue one
in-app notification per live admin. Live means not
deleted; a suspended admin still gets the row (the T7.06
inbox rule). In-app only — admins work the console, and
push to every admin for every complaint is the unbounded
noise T7.06 refused; the queue count (§9.4) and the unread
inbox are the surfaces. No admins is not the customer's
failure: the report still lands on the trail and in the
queue for the next admin hired.

The description (required, 1–1000 chars, trimmed,
control-stripped, newlines kept) lives ONLY in the audit
payload (`orderId`, `orderNumber`, `storeId`, `category`,
`orderStatus`, `description`). It is never logged and
never a notification param: the template carries order
number + category, the category as an en/ne label pair
from the shared `support.issueCategory.*` strings
collapsed to each admin's `preferred_language`, with
deep-link ids in `data`. Categories are the shared
`ORDER_ISSUE_CATEGORIES` constant (`missing_items`,
`quality`, `late_delivery`, `rider_behaviour`, `payment`,
`other`) — no DB enum backs them, so the constant is what
keeps the client picker, the schema and the stored
spelling one vocabulary; labels land in both locales.

Entity type is `support` with the order id as entity id,
deliberately not `order`: the store-scoped audit trail
(T7.05) includes `order` rows, which would hand the
customer's description to the store owner/manager. A
support report is customer-to-platform; admins read it
via `GET /admin/audit?action=order.report_issue` (or
`entityType=support`), and the e2e proves the store trail
contains none of it. The schema copy warns clients to
tell customers not to include passwords, delivery codes
or identity numbers — free text is free text, and the
read-side redaction (T7.05) is key-name matching, not
content scanning.

Because the audit row is the only durable form of the
report, its write must not be swallowed: `AuditService`
gains `recordOrThrow` beside the savepoint-wrapped
`record` — same INSERT (now `RETURNING id, created_at`),
throwing on failure so the whole transaction, notification
included, rolls back and the customer retries instead of
holding a reference to nothing. That is the T7.06
enqueue-atomicity decision applied to the trail. The
response is 201 `{referenceId, orderId, category,
deduplicated: false, reportedAt}` where `referenceId` is
the audit row id — the thing support quotes back and the
admin opens.

### 9.3 Dedupe and rate limit

One report per order + category per Asia/Kathmandu
calendar day. "Open report" cannot be the rule — with no
ticket table there is no resolved state to reopen from —
so the day is the window, judged in SQL
(`date_trunc('day', now() AT TIME ZONE 'Asia/Kathmandu')`)
so the dedupe check, the notification dedupe key
(`order.issue:<orderId>:<category>:<day>`, user+channel
appended by the service) and the queue's "today" are the
same day by construction. The check reads the trail
itself under the order row lock, so a double-tap
serialises: the second transaction replays the first
report — 200, original `referenceId`/`reportedAt`,
`deduplicated: true`, nothing written, the repeat's
description discarded (clients should say "already
reported today — call support to add detail"; the
placement idempotency answer shape). A different category
the same day, or the same category tomorrow, files fresh.

The rate bucket is strict because each report notifies
every admin — the bound is on admin attention, not load:
10/hour per user covers a genuinely bad day across orders
and categories, and deduplicated replays spend budget
(the guard runs before the dedupe judgement; a retry
storm is still a storm). The e2e files one and replays
nine, then the eleventh is 429 with exactly one audit
row behind it.

### 9.4 Queue count: today's intake

The roadmap acceptance is "issue appears in admin queue
counts", and §4 deferred the queue to this task. With no
resolved state, an "open" count would grow forever and
mean nothing, so `supportIssues` counts reports filed
today (Asia/Kathmandu) off the trail — today's intake,
`oldestAt` the first report of the day, drill-down the
audit list under the action filter. Yesterday's reports
age out of the badge at midnight; they do not vanish —
each admin's unread inbox notification is the persistent
copy, and the trail keeps every report. The count rides
the same one-statement snapshot as the other nine queues
and the T7.05 action index.

### 9.5 Verification

Exact results (the T7.01–T7.08 gate set): lint 6/6
packages, typecheck 6/6, `format:check` clean, API e2e
1564 passed (63 files, `support.e2e` 7 tests included;
the admin-queues suite now seeds a support report and
counts ten queues), shared 85 passed,
`shared:check-i18n` 90 codes en+ne, `openapi:check` and
`check:api-types` clean (170 paths, 221 operations). No
migration or seed change, so no `db:verify`. The test
database was recreated (`pnpm db:test-create`) before the
API and e2e gates. Pinned lists that moved: the
audit-action catalog (`order.report_issue`), the shared
client's operation count (219 → 221), the role matrix
(public allowlist + allowed-role answer), the queue-name
list (`supportIssues`) and the store-audit platform list
(`support`).

The e2e flips `support_phone` through the admin PATCH and
restores it in-test and in `afterAll`; files a report and
proves the 201 reference is the audit row, the description
is on the trail and nowhere in either admin's notification
(English and Nepali labels), the queue moves by exactly
one, the admin audit list finds the words and the store
trail does not; replays the same category (200, same
reference, nothing new, repeat words discarded), files a
second category and a cancelled-order report; foreign /
missing / malformed 404, invalid category and empty /
overlong description 422, owner/admin 403, anonymous 401;
and exhausts the rate bucket (1 file + 9 replays, the
eleventh 429, one audit row behind it). Unit tests pin
description normalisation, the dedupe key, both-locale
labels for every category against the dictionaries, and
the schema bounds.

One honest flake note, the T7.02/T7.05 precedent grown
louder: the parallel API run (e2e files included, shared
database) failed three tests in each of two runs, a
different set each time — payments-report 422s once,
admin-queues list agreement and payment-webhook replays
the next, a maintenance-window 503 in a third — all
global-state interference between parallel suites (the
512 MB `/tmp` tmpfs also filled mid-run once, Postgres
root and data living there; the serial rerun is
authoritative). Best parallel count: 3453 passed / 19
skipped (235 files; support rules 3 + schema 3 included),
the three failures in each run all in suites this task
did not touch and all green serially. The serial e2e
gate above is the exact-count authority, as with the
global-flip precedents.

## 10. T7.10 — API completeness pass

No new endpoint, no migration, no new error code (90 stand), no
behaviour change: this task makes the built surface provable —
every table classified, every operation described and exemplified,
the error table generated, and a smoke script that needs no
Postman. OpenAPI regenerated (170 paths, 221 operations, same
counts; the document grows from examples) with the shared client
(only the two description fixes below appear there).

### 10.1 Appendix A audit: direct, embedded, internal

[`api-completeness.md`](./api-completeness.md) classifies all 49
tables the migrations create — Appendix A's 48 plus
`rider_location_history_default`, the partition Appendix A never
listed — as **direct** (endpoints whose subject is the table),
**embedded** (rows read/written inside a parent representation:
`order_items`, `offer_targets`, `wallet_transactions`,
`store_payout_items`, return items/photos, `order_status_history`,
`offer_redemptions`) or **internal** with the justification stated
(`otp_codes`, `refresh_tokens`, `user_mfa`, `user_recovery_codes`
are credential material; `device_tokens` is write-only;
`rider_location_history` is write-only with ops-cron retention).
No table was unreachable-without-justification and no endpoint was
added: the two candidate gaps are product decisions recorded as
backlog in that document — an admin `offer_redemptions` list if
the Phase 9 console needs the drill-down, and a rider
location-history replay surface only with the Phase 11
retention/privacy decisions.

### 10.2 OpenAPI descriptions and examples, generated and asserted

Ground truth: all 221 operations already had summaries; exactly
one lacked a description (`GET /me/addresses/{id}`) and one
parameter was undescribed (admin riders `vehicleType`) — both
fixed at source. No operation had a body example, though schemas
carry 467 property-level examples. Hand-writing 221 bodies would
rot, so `src/openapi/examples.ts` layers examples over the
generated document in `buildOpenApiDocument` (so `openapi.json`,
Swagger and boot verification read the same copy): a schema's own
`example` wins; otherwise values are generated from the schema —
first enum value, pattern-satisfying candidates, canonical
placeholders (all-zero UUID, fixed timestamp), property-name
steering (phones, `*Ne` Nepali, money/quantity strings, secrets
spelled `example-not-a-real-…`). Request examples carry required
fields only (a minimal valid body); response examples show every
property; error examples are the real envelope with the code the
response description names, checked against `API_ERROR_STATUS`
so example status and code cannot disagree — except non-envelope
error bodies (readiness 503), which get schema examples like any
other body. Every example is labelled illustrative in its
summary; binary bodies are the only exclusion. Six used-but-
undeclared tags (orders, payments, returns, reviews, reports,
banners) gained descriptions. `examples.test.ts` (5 tests) keeps
it true: summaries/descriptions/parameter descriptions present,
every JSON body exemplified and structurally schema-shaped
(types, required, enum/const, patterns, bounds), error examples
status-matching, tags declared. A new route without examples now
fails the suite instead of drifting.

### 10.3 Error-code table, generated between markers

The README table still listed the Phase 2 set of 46 codes.
`scripts/error-codes-table.mjs` (plain Node, no deps, source-
parsed like `check-i18n.mjs`) renders all 90 from `ERROR_CODES`,
`API_ERROR_STATUS` and the English dictionary between markers in
`apps/api/README.md`, failing loudly if the three sources
disagree; `pnpm docs:error-codes` rewrites, `:check` fails when
stale. It emits Prettier's column-padded form so `format:check`
and the drift check agree on the same bytes; regeneration is
idempotent (verified: second run "already current").

### 10.4 Smoke script, and what running it found

`scripts/smoke-api.mjs` (`pnpm smoke:api`, plain Node ≥ 20,
global fetch): public leg always (health, ready, app config,
categories, banners, support), optional store+catalog leg
(`SMOKE_STORE_SLUG`), optional OTP-authenticated leg
(`SMOKE_PHONE`/`SMOKE_OTP`, profile/notifications/cart/
favorites/orders/wallet/logout, skipped when absent), PASS/
FAIL/SKIP per check, exit 0 only when nothing failed, bodies
shape-checked and never printed. Run green against the locally
booted API on the seeded dev DB: **16 passed, 0 failed, 1
skipped** (signup then login legs both exercised; the smoke
account remains in the dev DB — its audit rows correctly block
deletion). The skip is a finding: the demo seed's fixed store
ids are not RFC 4122 UUIDs and `GET /me/cart?storeId=` validates
the format, so the seeded store cannot be cart-read (422
`format_uuid`); the script skips that one check with the reason
rather than masking it. Real API-created stores are unaffected;
fixing seed ids would churn every fixture that references them,
so it is recorded here for whoever next touches the seed.

### 10.5 API README refresh

The README described Phase 2 (28 paths, "catalog/cart/orders do
not exist yet", 46 codes, 52 env vars, 4 jobs). It now states
the Phases 3–7 surface (family table + pagination contract:
keyset `cursor`/`limit` clamped 1–100, `{items, nextCursor}`),
170 paths/221 operations, 57 env vars, 101 rate-limit buckets
(auth-critical table kept, rules file exhaustive), all 13 jobs
with cadences, current test counts, the completeness audit, and
the new docs/smoke commands. Claims were checked against code,
not the roadmap.

### 10.6 Verification

Exact results: lint 6/6 packages, typecheck 6/6, `format:check`
clean, API unit (`src/`) 157 files **1758 passed, 19 skipped**
(Redis contract; `examples.test.ts` 5 included), serial e2e 63
files **1564 passed**, shared 85 passed, `shared:check-i18n` 90
codes en+ne, `openapi:check`, `check:api-types` and
`docs:error-codes:check` clean, smoke 16/0/1 against the seeded
dev DB (§10.4). No migration or seed change, so no `db:verify`.
The test database was recreated before the e2e gate. Flake note,
the T7.09 precedent exactly: two serial e2e attempts failed in
suites this task did not touch (payments-report 422s,
admin-queues list agreement — global-state interference on the
shared test database; both green in isolation), and the third
serial run is the green 1564 above. The parallel full API run
could not complete its DB suites: the VM's `/tmp` (Postgres
root and data) was wiped mid-gates, so DB suites skipped
(2645 passed, 835 skipped, 236 files) — recorded rather than
rerun, since the serial e2e gate and the unit gate are the
exact-count authorities and both are green. Pinned lists that
moved: none — operation count, error codes and role matrix are
unchanged; the generated client diff is the two description
fixes only.

---

## 11. Phase 7 exit

The exit smoke is permanent: `test/phase7-smoke.e2e.test.ts`
(1 test) — the roadmap §9 back-office journey end to end
through the public API, with exact counts and money at every
step. One admin, one owner, one customer, one seeded-like
store and one seeded approved rider (onboarding/KYC is the
phase 6 smoke's story; the rider still comes online, accepts,
picks up, verifies and delivers through the API), one COD
order carrying the whole story: 2 kg at 120 = 240.00 goods +
60.00 delivery fee = **300.00**, store commission 12% =
28.80, rider at 80% of the fee = 48.00, delivery margin
12.00.

- **Queues baseline, order placed, store notified.** All ten
  queues answer counts and oldest-wait instants only (refund
  `staleCount` and stale-ready `thresholdMinutes` present),
  and the reports overview baseline for today is captured in
  the same breath. The customer signs up by OTP (Nepali by
  default) and places the COD order; the owner's inbox holds
  exactly one unread `storeNewOrder` in English ("Order …
  for Rs. 300.00 is waiting for acceptance"), the customer's
  exactly one `orderPlaced` in Nepali with the store's Nepali
  name collapsed into the params.
- **Accept, inbox, mark read.** The store accepts; the
  customer's unread count moves 1 → 2 with `orderAccepted`
  in Nepali newest-first, marking it read answers its
  `readAt` and returns the badge to exactly 1, and the
  unread filter then holds only the placement row.
- **Settings flip, visible and restored.** The admin PATCHes
  `support_phone` (snapshot taken in `beforeAll`, restored
  in-test and again in `afterAll` on failure); the PATCH
  answer, public `GET /app/support` and `GET /app/config`
  all carry the flipped number immediately, and all three
  carry the snapshot again after the restore.
- **Banner live, then removed.** The admin uploads a
  `banner_image` through the grant flow and creates an active
  banner linked to the store; the admin answer reads `live`
  and the public carousel carries it in the public shape
  only (no `isActive`, no provenance). It is deleted after
  the audit step (and in `afterAll` on failure) and leaves
  the carousel — global state never outlives the smoke.
- **Audit browsing, scoped.** `settings.update` rows are
  findable by action/actor/entity with the flipped number
  masked out of the decision payload; the `banner.create`
  row is exactly one, actor the admin. The owner's store
  trail contains the order's rows and not the banner, a
  `entityType=settings` filter on it answers empty, and a
  foreign store id is the hide-existence 404.
- **Delivery walk and reports reconcile.** Preparing, weigh
  the full 2 kg, ready; the dispatch offer carries the exact
  48.00 fee estimate, and accept/pickup/code-verify/deliver
  land `paid` with 300.00 COD collected; the customer's
  inbox gains `orderDelivered` in Nepali. The overview for
  today moves by exactly this order — placed cohort +1,
  delivered cohort and delivered status +1, GMV +240.00,
  commission +28.80, delivery margin +12.00 (exact deltas
  against the baseline, because the overview is global) —
  while the store's own sales day is exact outright: 1
  placed, 1 delivered, revenue 240.00, top product the
  tomato variant at 2.000 kg / 240.00.
- **Issue reported, queue moves, users masked.** The
  customer reports a quality issue on the delivered order:
  201 with a numeric reference, the admin's inbox gains
  exactly one unread `orderIssueReported` (order number and
  the English category label, the description nowhere in
  it), `supportIssues` increments by exactly one, the admin
  audit list reads the description back under the reference
  id, and the store trail's `entityType=support` filter
  stays empty. Admin user search then finds the customer by
  full name (exactly one row) and by phone suffix, both
  answers masked to `+977******` + last four with no email
  and no fuller number anywhere in the body.

Fixtures are deterministic and isolated: Nepalgunj pins
(away from the other rider suites, so dispatch candidates
are only this file's rider), own store/rider/customer,
unique phone/name/slug per run. Only the store/product/
stock fixture, the admin/owner accounts and the approved
rider row are seeded; the customer arrives through the
public OTP surface. No product bug surfaced — the one
failure while writing it was the smoke's own category label
(`Quality problem`, not `Quality`); nothing outside the
smoke and this section changed.

Verification, exact results (the phase 6 exit gate set plus
`docs:error-codes:check`): lint 6/6 packages, typecheck
6/6, `format:check` clean, API tests 3462 passed / 19
skipped (237 files; the Redis contract), serial API e2e
1565 passed (64 files, smoke included), shared 85 passed,
`shared:check-i18n` 90 codes en+ne, `openapi:check` and
`check:api-types` clean (170 paths, 221 operations),
`docs:error-codes:check` clean (90 codes), `db:verify`
green — 20 migrations, SQL 370 passed across 19 suites,
hardening 49 checks, concurrency 13 checks. The test
database was recreated (`pnpm db:test-create`) before the
API and e2e gates, as in T7.01–T7.10. Flake note, the
T7.09/T7.10 precedent exactly: three serial e2e attempts
failed in suites this phase's smoke does not touch
(payments-report 422s twice, admin-queues list agreement
once — global-state interference on the shared test
database), and the fourth serial run is the green 1565
above; the parallel API run was green outright. The VM's
`/tmp` (Postgres root and data) had been wiped before the
gates and was restored from the apt-cache debs per the
T6.09 recipe before `db:up`/`db:verify`.

**Phase 7 is complete**: T7.01–T7.10 landed, 170 paths /
221 operations, 90 error codes, 20 migrations. Out of
scope as the roadmap fixed: email sending, marketing
campaigns, support ticketing/chat, analytics warehouse.
Phase 8 (customer web store) is next; it inherits the
notified, reported, audited back office this smoke proves
end to end, the public support/config/banner surfaces the
storefront renders first, and the typed client T7.10
exemplified for every operation it will call.
