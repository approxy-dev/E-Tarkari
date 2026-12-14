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
