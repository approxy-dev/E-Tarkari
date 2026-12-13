# Phase 3 notes — stores, catalog, inventory

Recorded task by task as Phase 3 lands, in the style of
[`phase2-notes.md`](./phase2-notes.md): decisions where the roadmap was
silent, traps found by checking the running system, and exact verification
counts. Spec: [`ROADMAP.md`](./ROADMAP.md) §5.

Date: 2026-12-14
Branch: `main`
Base commit: `65e7c89` (roadmap for phases 3–11)

---

## 1. T3.01 — Hardening carry-overs (G1, G2, catalog/store slice of G3)

Migration `0004_hardening.sql`, `revoke_recovery_codes()` wired into TOTP
enrollment confirm, function `EXECUTE` lockdown, and the store/catalog
prose slice of the `db-error-mapper` extension. No routes, so the role
matrix is untouched; `SLUG_TAKEN` joins `ERROR_CODES`, which does reach
the OpenAPI error-envelope description, so `openapi.json` and the shared
generated types were regenerated in this task (roadmap §3 rule 5).

### 1.1 Recovery codes die at confirm, not at enroll start

`enrollConfirm` now runs, in its existing single `withTx` transaction:
guarded confirm update → `revoke_recovery_codes(user)` → insert the ten
new code hashes → audit (`auth.mfa_enrolled`, now carrying
`revokedRecoveryCodes: <count>`, no secret material). Either the whole
rotation lands or none of it does; a confirm that loses the race throws
before revoking anything, and the transaction would roll back regardless.

Revoking at enroll **start** was rejected: start already replaces the
secret and clears `enabled_at`, so an abandoned rotation leaves the
account needing re-enrollment at next login. Killing the old recovery
codes at that point too would strand a user who abandons (or is
interrupted) with neither a working authenticator entry nor recovery
codes. At confirm, the old codes die at the exact moment their
replacements are minted — there is no window with two live sets and no
window with zero. The residual: between start and confirm the old codes
still exist but cannot be spent, because `loginTotp` requires
`enabled_at IS NOT NULL`; they become spendable again only if a confirm
completes, which revokes them first.

`revoke_recovery_codes(p_user_id)` **deletes unused codes only** and
returns the count. Spent rows (`used_at` set) are kept: they are already
unspendable (`consume_recovery_code` only flips `used_at` from NULL) and
they are the evidence the `auth.recovery_code_used` audit row refers to.
There is no audit trigger on `user_recovery_codes` (0003: it would copy
code hashes into `audit_logs`), so the delete copies nothing anywhere.

Actor guard: when the transaction declares an actor (`app.user_id`, set
by `DbService.withTx`), it must equal `p_user_id` or the function raises
`insufficient_privilege`. `enrollConfirm` transacts as the enrolling
user, so the guard is live on the only API path. An empty/unset actor is
allowed for the owner role (ops, SQL tests). Honest limit: this catches
an API bug passing the wrong user id; it is not a defence against SQL
injection, since raw SQL as `app_backend` could `set_config` the actor
first — the same trust boundary `consume_recovery_code()` already sits
on.

### 1.2 Function EXECUTE audit: three buckets, one trap

Checked against the live database, not the migration text: 51
schema-owned functions in `public`, 50 of them with the default
`EXECUTE`-for-`PUBLIC` ACL (only `consume_recovery_code` was locked
down). After 0004 (52 functions with the new one):

| Bucket                | Functions                                                                                                                                                   | `app_backend` |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| API set (§4.1 + auth) | `store_is_open_now`, `delivery_quote`, `available_orders_for_rider`, `create_rider_payout`, `setting_num`, `consume_recovery_code`, `revoke_recovery_codes` | `EXECUTE`     |
| Owner-only callable   | `ensure_rlh_partition`, `drop_old_rlh_partitions` (ops cron, `docs/ops-jobs.md`), `recalc_order_subtotals`, `recompute_payment_status` (trigger-internal)   | none          |
| Trigger functions     | the other 41 (`set_updated_at`, `assert_user_role`, `enforce_order_transition`, `audit_row_change`, …)                                                      | none          |

`PUBLIC` holds `EXECUTE` on none of them. Extension functions (PostGIS,
citext, pg_trgm) are deliberately untouched: they belong to the
extension owner and the API legitimately calls `ST_*` helpers, so the
migration lists our functions explicitly instead of revoking everything
in `public`.

**The trap:** `recalc_order_subtotals` and `recompute_payment_status`
are called from trigger functions (`items_sync_ins/upd/del`,
`payments_sync_status`), and a function call checks `EXECUTE` for the
_calling_ role. Revoking `EXECUTE` from `app_backend` while those
triggers run as the invoker would break every order-item and payment
write. 0004 therefore makes those four trigger functions
`SECURITY DEFINER` with pinned `search_path` (joining the five 0001
already had), so the helper call is checked as the owner. The helpers
stay invoker-rights and owner-only; hardening H1 (full order flow as
`app_backend`, including the COD payment that fires
`payments_sync_status`) proves the trigger path, H15–H18 prove direct
calls are refused. `store_is_open_now`/`delivery_quote`/`setting_num`
are also called from invoker-rights triggers
(`orders_derive_total`, `orders_validate_money`, `fill_order_item`),
which is why they must stay in the API set rather than going owner-only.

### 1.3 Error-prose mapping (G3, store/catalog slice)

`db-error-mapper.ts` gained the exact strings the 0001 triggers raise —
one unit test per message, using the verbatim prose:

- `store is closed right now` → `STORE_CLOSED` (existed as a code; only
  the anchored `^STORE_CLOSED` prefix was mapped before)
- `store is not available` → `STORE_NOT_APPROVED`
- `stores.owner_id must reference a store_owner user` (and the
  `store_staff` variant) → `ROLE_MISMATCH` (pattern already existed;
  now pinned by exact-string tests)
- slug uniques → new `SLUG_TAKEN` (409): `uq_stores_slug`,
  `categories_slug_key` (names verified against the live catalog)
- name uniques → `VALIDATION_ERROR`: `uq_product_name_per_store`,
  `product_variants_product_id_name_en_key`

The mapper also recovers the constraint name from the
`duplicate key value violates unique constraint "…"` message when the
`constraint` field is missing, so a wrapped error does not degrade a
known 409 to the SQLSTATE fallback. Remaining G3 prose (stock, order
transition, offer, wallet, minimum-order) is still scheduled with its
own phases (T4.05, T5.01, T6.01) per the roadmap.

`SLUG_TAKEN` ships with en/ne strings (`shared:check-i18n`: 47 codes).
The Nepali (`यो स्लग पहिले नै प्रयोगमा छ।`) is **unreviewed by a human
speaker**, like all existing `errors.*` Nepali — flagged for the T11.08
review pass, not silently presented as reviewed.

### 1.4 Tests and verification

New: `db/tests/0004_hardening.test.sql` (V1–V10 revocation semantics
including actor mismatch, F1–F6 privilege facts via
`has_function_privilege`, auto-discovered by `db:test`'s `*.test.sql`
glob); hardening H15–H22 (direct calls refused, API set intact, own-code
revocation works, another user's refused — 22 checks total); console-auth
e2e rotation test (old code refused at login, new code works, exactly
ten live codes); mapper unit tests per message; service unit test pins
revoke-before-insert ordering inside confirm.

Verification, exact results: lint 6/6 packages, typecheck 6/6,
`format:check` clean, API tests 1110 passed / 19 skipped (85 files),
API e2e 197 passed (11 files), shared 85 passed, `shared:check-i18n`
47 codes en+ne, and `pnpm db:verify` green from a full rebuild —
migrations 0001–0004 applied, SQL suites 173 passed / 0 failed across
3 files (135 baseline + 22 from 0003 + 16 from 0004), hardening
22/22, concurrency 9/9.
Migration 0004 was applied to the dev database with `pnpm db:migrate`
and to a fresh `etarkari_test` with `pnpm db:test-create` before the e2e
run. Note: `pnpm hardening` against a dev database whose seed state had
been mutated by earlier SQL suites reported "0 checks passed" with exit
0 — the script's PASS/FAIL counting does not fail on an aborted run.
`db:verify` reseeds and is the trustworthy gate; hardening the counter
itself is left for a later task rather than smuggled into this one.

---

## 2. T3.02 — Object-storage port + uploads (G4)

Migration `0005_file_uploads.sql`, a storage port with a local-disk
development adapter and a fail-loud S3-compatible stub, presigned-style
upload grants (`POST /me/uploads` → PUT bytes → confirm), owner/admin
download for private files, a public route for confirmed public imagery,
and an hourly expiry-cleanup job. Decisions where the roadmap was silent:

### 2.1 The grant row is the authority; there is no `attached` status

`file_uploads` holds owner, purpose, server-generated
`storage_key` (`<purpose>/<uuid>.<ext>`, never a user filename),
declared content type and exact size, `pending|confirmed|expired`
status, and a one-hour `expires_at` that bounds the upload window only —
a confirmed product image does not expire an hour after upload.
Attaching means another table stores the `fileKey`; the row is not
marked attached, because that would make every future module write back
here and would forbid legitimate reuse. Instead
`UploadsService.assertOwnedConfirmedUpload(ownerId, purpose, fileKey,
client?)` is the attach check T3.03+ reuse: owned + confirmed + exactly
that purpose, inside the caller's transaction when one is passed.

DB backstops mirror the API policy (`src/storage/upload-policy.ts`, the
one constants file): purpose/content-type allowlists, 10 MiB ceiling,
key shape, key↔purpose↔extension agreement, PDF only for
`rider_document`, and `confirmed_at` set exactly when confirmed.

### 2.2 Column privileges, not table CRUD

Default privileges grant `app_backend` full CRUD, so 0005 revokes and
re-grants narrowly: INSERT only the grant columns (a pre-confirmed row
cannot be minted — every row starts pending), UPDATE only
`status`/`confirmed_at` (owner/purpose/key/type/size are immutable from
the runtime role), no DELETE at all. Expiry cleanup goes through
`delete_expired_file_uploads(now, limit)` — `SECURITY DEFINER`, pinned
`search_path`, EXECUTE revoked from PUBLIC and granted only to
`app_backend` (joining the 0004 API set; the 0004 SQL test's enumeration
was updated) — which can delete only pending-past-expiry or expired
rows, in bounded batches, returning keys so the job deletes bytes
best-effort. Rows first, bytes second: a crash leaves orphan bytes
(invisible, lifecycle-swept at T11.04), never a row promising a missing
file. Hard-deleting a user cascades the rows (production deletion is
soft); orphaned bytes from that path are the same T11.04 sweep item.

No DB audit trigger (the 0003 reason: it would copy private storage
keys into `audit_logs`). The API audits `upload.create`,
`upload.confirm` and `upload.download` (private purposes only; entity
`upload`) inside the caller's transaction, carrying purpose/type/size —
never the key.

### 2.3 Policy: audiences, caps, exact size, magic bytes

Public purposes (`store_logo`, `store_banner`, `product_image`,
`category_image`, `banner_image`) get a `publicUrl` once confirmed;
private purposes (`rider_document`, `return_photo`) never do, at any
layer — the service, both adapters and the public route each refuse
independently. Caps: images/return photos 5 MiB
(jpeg/png/webp), rider documents 10 MiB (+PDF). The declared size is
exact: a mismatched `Content-Length` is refused before streaming, the
adapter streams with the declared size as cap (discarding past it,
never buffering), a short body is deleted, and confirm re-checks
existence, exact size and magic bytes against the declared type
(JPEG/PNG/WebP/PDF signatures) — a script payload declared as PNG
cannot confirm. All upload validation/state failures are
`VALIDATION_ERROR` 422 with field+rule; no new error code was needed.
Another user's id, a malformed id and a nonexistent id are one 404 on
every verb; admin download of a private file is the single exception
and is audited. Confirm is idempotent (same answer, no second audit).

Residual, documented in the service: a content PUT racing its own
confirm can replace bytes after verification (same declared size/type,
both enforced per PUT). Sequential PUT-after-confirm is 422; holding a
row lock across a streamed upload would pin a DB connection and die on
the idle-transaction timeout, and presigned S3 has the same shape.

### 2.4 Adapters and config

`STORAGE_PROVIDER=local|s3`, `STORAGE_LOCAL_DIR` (default
`.local-storage`, gitignored, relative to the working directory —
point it outside the repo on a long-lived dev box), and
`S3_ENDPOINT/REGION/BUCKET/ACCESS_KEY_ID/SECRET_ACCESS_KEY` plus
optional `S3_PUBLIC_BASE_URL`. Cross-field rules follow the SMS
pattern: production **and staging** refuse `local` (one instance's
disk is not storage), and `s3` without the full set refuses boot in
every environment, naming each missing variable. The S3 adapter is a
stub: every bucket operation throws `NOT_IMPLEMENTED` listing what a
human must supply/decide (credentials, public/private bucket split,
SigV4 presigning TTLs, lifecycle rules, error codes); no endpoint or
bucket policy is invented. Its one working method is `publicUrl` from
a configured `S3_PUBLIC_BASE_URL`, which invents nothing. Create mints
the upload target before inserting the grant, so the stub fails the
request without leaving a pending row.

The local adapter's "presigned URL" is API-relative
(`PUT /api/v1/me/uploads/:id/content`), so clients write one flow and
only the URL origin changes at T11.04; cookie-authenticated console
callers must add the CSRF header themselves (bearer callers are
exempt). No raw body parser was registered: image/pdf content types
match neither the json nor urlencoded 100 KB parsers, so the request
stream reaches the handler untouched and is streamed to disk
(temp file + atomic rename, `0600`/`0700`) under the per-grant cap.
Keys are re-validated against the minted shape and the resolved path
checked under the root before any filesystem call; hostile keys are 404. Public files serve with the verified content type, `nosniff`,
inline server-generated filename and immutable cache headers; owner/
admin download is `no-store`. The generated typed client covers the
JSON operations; the raw PUT/download/public bytes are deliberately
not JSON operations — clients use `uploadUrl`/`publicUrl` directly.

Rate limits: create/content/confirm share one per-user bucket
(60/15 min ≈ 20 full flows); status/download 120/min per user. The
public route has no route rule — unguessable UUID keys, immutable
caching, global 120/min IP limit (roadmap §3 rule 9 note).

### 2.5 Routes, contract, tests

Six operations: `POST /me/uploads` (201), `PUT /me/uploads/:id/content`,
`POST /me/uploads/:id/confirm`, `GET /me/uploads/:id`,
`GET /me/uploads/:id/download` (all `@AnyRole()`, ownership in the
service) and `GET /uploads/:purpose/:fileName` (`@Public()`, added to
the role-matrix allowlist on purpose). OpenAPI + generated client
regenerated (28 paths, 34 operations); the shared dispatch test was
generalised from `{id}`-only path params.

New tests: policy (audiences/caps/key shape/magic bytes), adapters
(local streaming cap, traversal refusal, stub requirements), service
(policy refusal before any row, stub leaves nothing, magic/expired/
idempotent confirm, attach check, private-never-public), env schema
(prod/staging refuse local, s3 completeness), maintenance jobs
(upload-cleanup), SQL suite `0005_file_uploads.test.sql` (U/P/C),
hardening H23–H26 (column privileges live as `app_backend`), and
`test/uploads.e2e.test.ts` (public flow to anonymous fetch, private
isolation + audited owner/admin download, 401/404/422 matrix, expired
grant, cleanup job deleting row+bytes idempotently). E2E skips cleanly
without `etarkari_test`.

Verification, exact results: lint 6/6 packages, typecheck 6/6,
`format:check` clean, API tests 1184 passed / 19 skipped (89 files;
the Redis contract), API e2e 234 passed (12 files), shared 85 passed,
`shared:check-i18n` 47 codes en+ne, `openapi:check` and
`check:api-types` clean, and `pnpm db:verify` green from a full
rebuild — migrations 0001–0005 applied, SQL suites 191 passed /
0 failed across 4 files (135 baseline + 22 from 0003 + 16 from 0004 +
18 from 0005), hardening 26/26, concurrency 9/9. Migration 0005 was
also applied to the dev database and a fresh `etarkari_test` before
the e2e run.

---

## 3. T3.03 — Store lifecycle + staff provisioning

`src/modules/stores/` (controller/service/repository/slug), eleven
operations, no migration: the 0001 schema already carries everything
(`uq_stores_slug` partial on `deleted_at IS NULL`, owner/staff role
triggers, `chk_store_open_only_when_approved`, the audit trigger).
OpenAPI regenerated (35 paths) with the shared client; role matrix
gained the eleven expectations. Two error codes joined `ERROR_CODES`
with en/ne strings (49 codes; the Nepali is unreviewed, as before):
`STORE_HAS_OPEN_ORDERS` and `STORE_STAFF_EXISTS`, both 409.

### 3.1 Audience decisions where the roadmap was silent

- **`GET /stores/mine` serves owners and staff**, each row carrying
  `myRole` (`owner`/`manager`/`staff`; `admin` on single-store reads).
  It is the console landing list for both audiences; admins get the
  T3.10 list instead of a `mine` that would always be empty.
- **`GET /stores/:id` is not public** (owner/admin/staff). The public
  store profile is Phase 4 discovery; until then a pending store's
  phone, address and commission do not leak pre-approval.
- **Staff are read-only on the profile, with 403 on PATCH** — they
  legitimately know the store exists (it was listed to them), so the
  clearer answer wins; a cross-owner probe still gets the ownership
  404 on every verb. Staff management and delete are owner-only via
  `assertStoreAccess(ownerOnly)`, so staff get 404 there; the route
  roles for create/delete/staff-writes are `store_owner` only, so an
  admin cannot delete a store or provision its staff through these
  routes (admin store actions are T3.10).
- **Open/close is any staff** (manager or staff), plus owner/admin,
  and idempotent. Closing up at night is operations, not an owner
  decision. Opening a non-approved store is 409 `STORE_NOT_APPROVED`
  from the service check, with `chk_store_open_only_when_approved`
  mapped in `db-error-mapper` as the backstop behind a racing
  suspend (the mapper now also recovers constraint names from
  check-violation prose, not only unique violations).
- **Slug rules.** Explicit slug: validated shape, reserved words
  refused (`mine`, `admin`, … — route segments), taken is 409
  `SLUG_TAKEN`. Derived from `nameEn`: NFKD fold to ASCII, hyphenate,
  suffix `-2`, `-3`, … past collisions, retrying the whole create if
  a concurrent create wins the insert race. No transliteration: a
  Devanagari-only `nameEn` folds to nothing and becomes `store`,
  `store-2`, … — documented in `slug.ts`; the owner can supply an
  explicit slug or rename while `pending`. **The slug may change
  only while `pending`** (admins exempt); once approved it is in
  shared links. Soft-delete frees the slug (partial index), proven
  in e2e by recreating with the same slug.
- **Create set** is the schema's required fields (both names, phone,
  address text, Nepal-bounds pin) plus the sensible optionals
  (descriptions, email, address parts, logo/banner fileKeys,
  registration number, min order, free-delivery threshold, delivery
  radius in metres, prep minutes). `status`/`isOpen`/`commissionRate`
  are not inputs: pending, closed, commission copied from
  `default_store_commission_pct` via `setting_num` inside the create
  transaction. PATCH mirrors the set; `commissionRate` is admin-only
  (owner sending it is 403, not a silent ignore). Money/commission
  are decimal strings end to end.
- **Logo/banner** attach through T3.02's
  `assertOwnedConfirmedUpload` in the caller's transaction; the
  validation error is remapped to `logoFileKey`/`bannerFileKey`.
  `logo_url`/`banner_url` store the fileKey; the response carries
  both `logoFileKey` and a `logoUrl` derived through the storage
  port (a legacy external URL in the column passes through as the
  URL with no fileKey). `null` clears.
- **Delete** is owner-only soft-delete, refused 409
  `STORE_HAS_OPEN_ORDERS` (with the count in `params`) while any
  non-terminal order (not delivered/cancelled/rejected) exists,
  checked under the store row lock. Staff rows remain; access checks
  filter `deleted_at`, so staff lose the store immediately.

### 3.2 Staff provisioning

`POST /stores/:id/staff` (owner only) with phone + name +
`manager|staff`:

- New phone → passwordless `store_staff` user, `status='active'`
  (required for the reset flow and login to accept the account),
  `phone_verified_at` left null — the owner asserting the number is
  not the staff member proving it; the `reset_password` OTP is.
  Response carries `userCreated: true`.
- Existing `store_staff` account → reused as-is (`userCreated:
false`, name untouched: one owner must not rename another store's
  staff). Staffing several stores is allowed — the schema's unique
  is per (store, user) only.
- Phone held by another role → 409 `ROLE_MISMATCH` (roles are
  immutable; nothing to convert). Suspended staff account → 409
  `ACCOUNT_STATUS_CONFLICT`. Already staffing this store → 409
  `STORE_STAFF_EXISTS` (pre-check plus the unique as race backstop,
  mapped in `db-error-mapper`). Two owners provisioning the same new
  phone concurrently: the loser's `uq_users_phone` collision retries
  into the reuse path.
- `GET /stores/:id/staff` is owner or manager; plain staff get 403
  (staff phone numbers are not theirs to harvest).
  `PATCH /stores/:id/staff/:userId` changes manager/staff;
  `DELETE` removes the row, the account remains.

**Trap found by the acceptance test, fixed here:** staff first login
did not work. `passwordReset` calls `revokeAllForUser`, which wrote
one `deny:user:{id}` entry expiring with the access TTL — so the
fresh login immediately after the reset minted a session the guard
then denied (401 on every authenticated route) until the TTL ran
out. The existing reset e2e only asserted the login response, never
used the session. `revokeAllForUser` now deny-lists the ended
families individually (the same reasoning `denySessions` already
documented for suspend/reactivate); `isDenied` still reads
`deny:user` so pre-change entries expire naturally. Unit and
integration tests updated, including "fresh issue after revoke-all
is not denied".

### 3.3 Audit ownership: one event, one row

The DB trigger already audits `stores.insert` on create and
`stores.update` on any update touching
status/commission_rate/is_open/deleted_at/min_order_amount, copying
the whole row. So create, open, close, delete and
commission/min-order patches are the trigger's rows (entity_type
`stores`), and the API writes `store.update` **only** when a patch
changed none of the watched columns (payload: changed field names,
never values — phone/address do not get a second copy).
`store.staff_add` / `store.staff_update` / `store.staff_remove`
(entity `store`, data carries staff user id + role, never the phone)
are API-written; no trigger exists on `store_staff`. The roadmap's
`store.create/open/close/delete` names are therefore deliberately
not in `AUDIT_ACTIONS` — adding them would double-write every one
of those events. E2E counts the rows to prove it.

Rate limits: `storeMutations` 30/15 min per user shared across
create/patch/open/close/delete/staff writes (bounds slug-squatting
and staff-account minting); `storeReads` 120/min per user. CSRF
guard on every mutation, as elsewhere.

### 3.4 Tests and verification

New: `slug.test.ts` (folding, fallback, reserved, suffixes),
`stores.service.test.ts` (derived-slug suffixing, commission copy,
staff read-only, slug immutability, audit ownership both ways,
staff branches), mapper tests for the two new constraint mappings,
and `test/stores.e2e.test.ts` (8 tests: pending-cannot-open,
SLUG_TAKEN vs suffixing, cross-owner 404 matrix, profile vs
commission audit rows counted in `audit_logs`, logo attach
own/foreign/clear, staff provisioning → OTP reset → cookie login →
sees only their store → read-only/no-staff-management, reuse across
stores, role change/removal, delete blocked by a pending order then
succeeding after cancellation with slug reuse, cookie CSRF).

Verification, exact results: lint 6/6 packages, typecheck 6/6,
`format:check` clean, API tests 1284 passed / 19 skipped (92 files;
the Redis contract), API e2e 308 passed (13 files), shared 85
passed, `shared:check-i18n` 49 codes en+ne, `openapi:check` and
`check:api-types` clean (35 paths, 45 operations). No migration, so
no `db:verify` in this task.

---

## 4. T3.04 — Store operations config + keyset pagination

Hours, delivery tiers, delivery zones and the public quote, plus the
keyset pagination convention every later list reuses. No migration:
`store_hours`, `delivery_fee_tiers`, `delivery_zones`,
`delivery_quote()` and `store_is_open_now()` already carry the rules.
OpenAPI regenerated (41 paths, 58 operations); no new error codes.

### 4.1 Schema semantics, read before designing

- `store_hours`: `day_of_week` 0 = Sunday, multiple intervals per day
  allowed (unique is `(store, day, open_time)`), `close > open` (no
  midnight crossing, no `24:00`). There is **no closed flag** — a day
  with no rows is closed that day, and a store with **no rows at all**
  is what `store_is_open_now()` reads as open around the clock
  (approved + switched on + no hours configured). That inversion
  drives the API rule below.
- `delivery_fee_tiers`: only `up_to_distance_m` + `fee`. No minimum
  distance, minimum order or estimate columns exist to expose.
- `delivery_zones`: single `name` (not bilingual), polygon, fee,
  `min_order_amount`, `is_active`.
- `delivery_quote()` precedence, exact: missing/deleted store →
  `store_not_found`; distance beyond `max_delivery_distance_m` →
  `out_of_range` (**checked before zones — a zone never extends the
  radius**); else the cheapest active covering zone wins with
  minimum `GREATEST(zone, store)`; else the smallest tier whose
  threshold covers the distance; else `no_fee_tier`. It does not
  check approval or open state, and does not apply
  `free_delivery_above`. No audit trigger exists on any of the three
  config tables, so config audit is entirely API-written.

### 4.2 Audience and write rules

Reads (hours, tier/zone list+get): admin, owner, any staff of the
store. Writes: admin, owner, **manager** — configuring fees/hours is
operations management, so plain staff get 403 on write (the store was
listed to them; consistent with the T3.03 profile rule) while a
cross-owner probe gets the ownership 404 on every verb. Route roles
declare `admin/store_owner/store_staff` so staff reach the service
for that 403; the manager/staff split is re-verified under the store
row lock. Caps: 20 tiers and 50 zones per store, 8 intervals per day,
500 polygon positions — a fee table, not a dataset.

- **Hours** `PUT /stores/:id/hours` replaces the week: exactly seven
  day entries, each day once (a partial week would silently close
  the omitted days), empty intervals = closed that day, split shifts
  allowed, adjacent intervals allowed, overlaps 422. **An all-closed
  week is 422 `hours_empty`**: zero rows would flip the store to
  open-24/7 semantics; closing entirely is the open/close switch.
  `GET` always returns the seven-day grid plus `configured` and
  `openNow`, so the unconfigured state is visible rather than implied.
- **Tiers**: duplicate threshold is the overlap (422 `tier_overlap`,
  unique as race backstop, mapped in `db-error-mapper` with the live
  constraint names). Gaps are allowed and quote `no_fee_tier`; fees
  need not rise with distance (a far-tier promotion is the owner's
  pricing choice); a threshold beyond the current radius is allowed
  (the radius may grow; the quote answers `out_of_range` first).
- **Zones**: GeoJSON Polygon in, `GEOGRAPHY(POLYGON)` stored,
  GeoJSON out via `ST_AsGeoJSON(..., 6)`. Pure rules first (ring
  closure, ≥4 positions, every vertex inside `NEPAL_BOUNDS` — a
  swapped lat/lng pair lands outside and is refused — degenerate
  rings, position cap), winding normalized to RFC 7946 and
  coordinates rounded to 7 decimals; then PostGIS in the write
  transaction (`ST_IsValid` for self-intersection/hole placement,
  `ST_Area` between 100 m² and 10,000 km²). Verified against the
  live database that the geometry→geography cast also normalizes
  winding to the smaller area, and that `ST_AsGeoJSON` may rotate
  the ring's start vertex — clients must not diff polygons textually.
  Holes are allowed. Duplicate zone names are allowed (no unique);
  overlapping zones price cheapest-first per the quote function.

### 4.3 The quote is public, approved-only, always a verdict

`GET /stores/:id/delivery-quote?latitude=&longitude=` is `@Public()`
(per-IP 60/min, `RATE_LIMITS.deliveryQuote`): Phase 4 discovery
quotes before login, and fees are what discovery lists. Only an
approved, live store answers; pending/suspended/closed/missing are
one 404, so the route is not an oracle for unapproved stores (the
owner proves config post-approval, or reads the config lists). The
answer is a 200 verdict, not an error: `serviceable`, `reason`
(`out_of_range` / `no_fee_tier` / `store_closed`), `openNow`,
`distanceM`, `fee`, `feeSource` (`zone`/`tier`), `minOrderAmount`,
`freeDeliveryAbove`. Closed-but-priced still carries the fee (the
client can show what delivery will cost at opening); when both a
config problem and closed apply, the config reason wins and
`openNow` states the other half. `feeSource` is derived in the same
statement (an active zone covers the point ∧ the quote priced it ⟺
the zone priced it, since the function checks zones first in the
same snapshot). The fee is pre-free-delivery-threshold; the threshold
travels alongside for the client/checkout to apply.

Rate limits reuse the T3.03 `storeMutations`/`storeReads` buckets
for config. The phase2-notes §21 shared-bucket warning still stands
as found: the guard keys user limits `route:user:{id}` with no route
component, so all user-keyed route limits share one counter (and
the quote's IP rule shares `route:ip:{ip}` with the other IP rules).
Following the existing pattern deliberately; adding a route
component is a guard-wide decision for its own task, not smuggled
into this one.

### 4.4 Keyset pagination convention (roadmap §3 rule 14)

`src/common/pagination/`: `?cursor=&limit=`, limit default 20
clamped to 1–100 (non-integer still 422s at the schema), response
`{ items, nextCursor }` with `nextCursor: null` exactly at the end.
No totals, no page numbers. Ordering is fixed per endpoint and ends
in the primary key; repositories fetch `limit + 1` and predicate on
a row comparison — tiers `(up_to_distance_m, id)`, zones
`(created_at, id)` with the cursor timestamp formatted in SQL at
microsecond precision (a JS `Date` truncates to milliseconds and
would skip/repeat rows sharing one). Cursors are opaque
base64url(JSON) `{ v: 1, ...sortKey }`, shape-checked exactly per
endpoint: garbage, wrong version or another list's cursor is 422
`cursor_invalid`, never a silent restart. Unsigned by design — a
cursor is a position inside a list the caller is already authorized
for, and every query still scopes to ownership. Shared `Paginated<T>`
changed from the unused offset shape to this envelope; `SortParam`
remains unused (sort is fixed/allowlisted per endpoint). The shared
client generator learned tuples (`prefixItems`) for GeoJSON
positions, with a fixture test.

Audit: `store.hours_update` (interval count + closed days, old and
new), `store.tier_create/update/delete`, `store.zone_create/update/
delete` (entity `store`, config id in the payload, polygon never
copied — vertex count instead). No trigger duplicates any of them;
e2e counts the rows.

### 4.5 Tests and verification

New: `pagination.test.ts` (clamp, round-trip, garbage/wrong-shape/
cross-list cursors, exact-once walk), `store-config.rules.test.ts`
(week completeness/duplicates/all-closed/overlap/midnight, polygon
closure/bounds/degenerate/winding/holes/cap), mapper tests for the
live config constraint names, generator tuple fixture, role-matrix
entries for the twelve config operations plus the quote on the
public allowlist, and `test/store-config.e2e.test.ts` (7 tests:
hours driving `store_is_open_now` with intervals crafted around the
current Kathmandu time, validation matrix, zone-beats-tier →
deactivate → tier fallback → gap `no_fee_tier` → `out_of_range` →
`store_closed` with fee, pending-store quote 404, overlap/invalid-
polygon 422s incl. the `ST_IsValid` bowtie, staff-read/manager-
write/cross-owner-404, tier+zone cursor walks with clamp and
cross-list cursor 422, cookie CSRF).

Verification, exact results: lint 6/6 packages, typecheck 6/6,
`format:check` clean, API tests 1382 passed / 19 skipped (95 files;
the Redis contract), API e2e 387 passed (14 files), shared 85
passed, `shared:check-i18n` 49 codes en+ne, `openapi:check` and
`check:api-types` clean (41 paths, 58 operations). No migration, so
no `db:verify` in this task.

---

## 5. T3.05 — Categories (admin CRUD + public tree, G13)

`src/modules/categories/` (admin + public controllers, service,
repository, pure tree builder), six operations, no migration: the
0001 table already carries everything (self-FK `parent_id`, unique
`slug`, bilingual names, `sort_order`, `is_active`, `image_url`, no
`deleted_at`, no audit trigger — audit is entirely API-written).
OpenAPI regenerated (44 paths, 64 operations) with the shared
client; the tree node schema is genuinely recursive (Zod getter),
and the generated client emits a self-referencing
`CategoryTreeNode`. No new error codes (`SLUG_TAKEN` already covered
`categories_slug_key` since T3.01). The store slug helper was
generalised (`slugifyName(name, fallback)`; categories fall back to
`category`) and the slug Zod schema moved to `common.schema.ts` so
stores and categories share one definition.

### 5.1 Decisions where the roadmap was silent

- **Admin list is flat, the tree is public.** `GET /admin/categories`
  is a keyset page (`sortOrder, nameEn, id` — the T3.04 convention)
  over _all_ categories, inactive included, with
  `?parentId=root|<uuid>` (omitted = everything; anything else 422;
  an unknown uuid simply has no children). The console walks roots
  then children; only `GET /categories` nests.
- **Depth is capped at three levels** (root → child → grandchild),
  enforced on create and reparent. A reparent must fit the moved
  subtree's _whole height_ under the new parent, not just the moved
  node. Three is what a grocery taxonomy uses and what clients can
  render without a tree widget; the schema has no depth rule, so
  this is an API rule (`category_depth_exceeded`, 422) and the
  contract's recursive node shape does not bake the cap in.
- **Cycle check (G13)** is a recursive CTE (`isSelfOrDescendant`)
  plus depth/height CTEs, all with a path-array guard so legacy
  corrupt rows cannot recurse forever. Structural writes take a
  transaction-scoped advisory lock (`categories-tree`) before the
  checks, so two concurrent reparents cannot each pass against the
  other's uncommitted state and commit a cycle between them;
  category writes are rare enough that serializing them is free.
  Self/descendant parenting is 422 `category_cycle`; a missing
  parent is 422 `parent_not_found` (a body reference, not a 404).
- **`DELETE` deactivates and returns the category** (200, not 204 —
  the console confirms the resulting state), idempotently: a second
  DELETE answers the inactive row and writes no second audit row.
  Rows are never deleted. Deactivation does **not cascade**:
  children keep their own `is_active`, products keep their
  `category_id` (nullable FK, own visibility rules from T3.06 on).
  The subtree disappears publicly only because an inactive ancestor
  hides it (below), so PATCH `isActive: true` restores it exactly —
  a cascade would have destroyed the children's prior state.
  Blocking on active children/products was rejected for the same
  reason: hiding a whole branch with one switch is the operation
  an admin wants during a recall or a seasonal close.
- **Public tree hides an inactive node's whole subtree.** The
  service loads active rows; the pure builder
  (`categories.tree.ts`) only surfaces nodes reachable from a root
  through that set, so an active child of an inactive parent is
  absent — never promoted to a root. The same reachability rule
  omits legacy cycles and dangling parents from the public tree
  (the admin flat list still shows them; reparenting to root
  repairs them). Siblings sort `sortOrder, nameEn, id` at every
  level (code-unit name comparison, deterministic across
  collations), matching the admin list order. Response is
  `Cache-Control: public, max-age=60, stale-while-revalidate=300`:
  the taxonomy changes rarely, and a deactivation is public within
  a minute at the outside.
- **Slug rules** mirror stores: derived from `nameEn` with `-2`,
  `-3`, … suffixing past collisions (insert race retried), explicit
  - taken is 409 `SLUG_TAKEN`, reserved words refused
    (`slug_reserved`). Unlike stores, an admin **may change the slug
    on PATCH**: there is no lifecycle state to gate it on (no
    pending/approved), and fixing a typo'd taxonomy slug is an admin
    prerogative — clients key on `id`, not slug, and the change is
    audited with old/new values.
- **Creating/reparenting under an inactive parent is allowed** —
  preparing a subtree before switching it on is a legitimate admin
  flow; it stays hidden publicly until every ancestor is active.
- `sortOrder` omitted on create **appends after the siblings**
  (`max + 1` in the parent scope); explicit values are 0–100000.
  Concurrent appends may share a value; sibling order then falls to
  name/id, harmless for a display order. Both names are required on
  create (max 100, the column width); a missing Nepali name is
  rejected, never copied. Image attach is T3.02's
  `assertOwnedConfirmedUpload(caller, 'category_image', …)` in the
  write transaction, remapped to `imageFileKey`; `image_url` stores
  the fileKey, responses carry `imageFileKey` + derived `imageUrl`
  (legacy external URL passes through, the store pattern), `null`
  clears.

Audit: `category.create` / `category.update` /
`category.deactivate` (entity `category`, actor + IP), inside the
write transaction. Create carries slug/parent/sortOrder/isActive/
hasImage; update carries changed field names plus old/new values
for slug/parent/sortOrder/isActive/names and hasImage (never the
storage key); a PATCH that changes nothing writes no row;
deactivate audits only the transition. Rate limits:
`categoryMutations` 30/15 min per user, `categoryReads` 120/min per
user, `publicCategories` 60/min per IP (the shared-bucket warning
from §4.3 still stands as found). CSRF guard on every admin
mutation. The public tree joined the role-matrix allowlist on
purpose; the five admin operations joined the matrix expectations.

### 5.2 Tests and verification

New: `categories.tree.test.ts` (nesting, sibling order and
tie-breaks, inactive-ancestor hiding, cycle omission),
`categories.service.test.ts` (derived-slug suffixing and fallback,
`SLUG_TAKEN`, reserved slug, parent-not-found and depth-cap on
create, foreign image remap, cycle and subtree-height reparent
guards, audit ownership incl. no-op patch and idempotent
deactivate), a `slugifyCategoryName` case in `slug.test.ts`, the
audit-catalog pin extended with the three `category.*` actions,
the shared dispatch count 58 → 64, role-matrix entries (five admin
operations + the public tree on the allowlist), and
`test/categories.e2e.test.ts` (5 tests: bilingual-required, slug
derive/suffix/`SLUG_TAKEN`/reserved, parent filter + keyset walk,
public tree shape/order with the seeded roots present, inactive
hides subtree while admin sees it, DELETE non-cascade +
reactivation restoring the subtree, self/descendant cycle 422,
depth cap on create and on subtree move, image
attach own/foreign/clear, non-admin 403 on every admin route,
cookie CSRF via a real admin TOTP enrollment, audit rows counted).
Fixtures use run-unique names/slugs and delete their categories
afterwards; the seeded eight roots remain.

Verification, exact results: lint 6/6 packages, typecheck 6/6,
`format:check` clean, API tests 1438 passed / 19 skipped (98
files; the Redis contract), API e2e 422 passed (15 files), shared
85 passed, `shared:check-i18n` 49 codes en+ne, `openapi:check` and
`check:api-types` clean (44 paths, 64 operations). No migration,
so no `db:verify` in this task.

---

## 6. T3.06 — Products (owner/manager write, public shelf)

`src/modules/products/` (controller/service/repository), five
operations, no migration: the 0001 table already carries everything
(bilingual fields, `base_unit`, freshness, return/refund policy,
`search_keywords`, `attributes`, images, `is_active`, soft-delete,
the partial `uq_product_name_per_store`, the inventory auto-create
trigger). OpenAPI regenerated (46 paths, 69 operations) with the
shared client. One error code joined `ERROR_CODES` with en/ne
strings (50 codes; the Nepali is unreviewed, as before):
`PRODUCT_NAME_TAKEN` 409.

### 6.1 Audience: public shelf, widened by a presented credential

Writes follow the T3.04 config pattern: admin, owner or **manager**
write; plain staff read but get 403 on write (the store was listed
to them); a cross-store probe gets the ownership 404 on every verb,
and a product id under the wrong store is the same 404. DELETE is
the same audience as PATCH, not owner-only: it is a soft-delete
(history intact, name freed), and a manager who can deactivate and
rename gains nothing by being refused it. Deleting the _store_
stays owner-only (T3.03). Writes are allowed in any store status —
a pending owner stocks the shop before approval, a suspended store
can fix its catalog; only a missing/deleted store refuses (404).

List/detail are `@Public()` + `@OptionalAuth()`, which needed one
guard refinement: a public route that also declares
`@OptionalAuth()` now verifies and attaches a _presented_
credential (a bad one is 401, never a silent downgrade to the
anonymous view — an owner with a stale token must not quietly lose
the management view), while anonymous stays admitted and `x-roles`
stays `['public']`. The service then widens by ownership, not role:
anonymous shoppers see active products of an **approved** store (a
pending store's catalog is not public yet, the delivery-quote rule;
suspended/closed likewise 404 publicly), while a caller with store
access (owner/staff/admin) also sees inactive products and
unapproved stores. The list widening is explicit
(`?includeInactive=true`: anonymous 401 before any lookup,
signed-in without access 404); the detail widening is implicit.
Soft-deleted products are 404 for everyone — history lives in the
database, not the API.

### 6.2 Catalog rules where the roadmap was silent

- **Duplicate name is 409 `PRODUCT_NAME_TAKEN`**, not the
  `VALIDATION_ERROR` T3.01 mapped the index to: the roadmap
  acceptance says 409, and a name collision is a conflict with
  existing state like `SLUG_TAKEN`. The mapper now splits
  `uq_product_name_per_store` (409) from the variant name unique
  (still validation until T3.07). Case-insensitive, live products
  of one store only (the partial index, verified live): the same
  name in another store is fine and soft-deleting frees the name,
  both proven in e2e. The service pre-checks in the write
  transaction; the index is the race backstop.
- **Category assignment must exist and be active through its whole
  ancestor chain** (422 `category_not_found`/`category_inactive`):
  an active child of an inactive parent is hidden from the public
  tree (T3.05), so filing a product there would put it in a
  category shoppers cannot browse to. Only a category _change_ is
  re-validated — a product filed under a since-deactivated category
  keeps it while other fields patch, and its public visibility does
  not depend on the category (deactivating a category hides the
  tree node, not the products). `categoryId` is nullable
  (uncategorized is a real state, per the schema); the list filter
  does not roll up subcategories and an unknown category is an
  empty page.
- **No initial variant, no price, no quantity.** Variants are
  T3.07; a product without them is a catalog entry that cannot be
  ordered yet. `minVariantPrice` therefore does not exist yet
  rather than shipping always-null. `inStock` is a flag
  (`quantity_on_hand - reserved_qty > 0` from the trigger-created
  inventory row), never `availableQty`: exact stock is the store's
  own business (T3.08 is its surface) and a scrapeable number
  would imply a precision weighed goods do not have.
- **`baseUnit` is immutable** (PATCH does not accept it): stock,
  variants and order items all count in it, so changing it under
  existing quantities would silently rescale them. A wrong unit is
  delete-and-recreate, which the freed name makes cheap.
- **Images**: one main plus at most eight extras, each the caller's
  own confirmed `product_image` upload checked in the write
  transaction (admin/manager attach their own, as with categories).
  Extras replace wholesale (`[]` clears, main clears with `null`);
  duplicates within the body are schema 422, and a PATCH touching
  only one side is checked against the stored other side
  (`duplicate_image`). Responses carry `imageFileKey`/`imageUrl`
  and `extraImages: [{fileKey, url}]`; a legacy external URL in
  either column passes through with no fileKey.
- **Attributes are a flat scalar map** (≤32 keys,
  string/number/boolean/null values) replacing wholesale on PATCH,
  though the column is free-form JSONB — the API shape is what
  clients render. `sortOrder` omitted on create appends after the
  store's live products (the category pattern). The claim-window
  CHECK (`chk_claim_window`) is validated on the merged state, so
  flipping `isRefundable` on over a zero window is 422
  `claim_window_required`, not a database 500. Search is basic by
  design: `q` is a case-insensitive substring over both names and
  `search_keywords` (LIKE wildcards escaped; the trigram indexes
  serve it) — ranked cross-store discovery is Phase 4. List order
  is shelf order (`sortOrder, nameEn, id`) under the T3.04 keyset
  convention.

Audit: there is **no audit trigger on `products`** (verified
against 0001: the triggers are stores/riders/offers/variants/
settings/payouts/users), so `product.create/update/delete`
(entity `product`) are API-written inside the write transaction; a
no-op PATCH writes no row. Payloads carry store/category ids,
names, flags and image presence/count — never storage keys or
free-text values. Rate limits: `productMutations` 60/15 min per
user (catalog setup is bulkier than store config),
`publicProducts` 120/min per IP (the shopfront's main traffic, and
the same routes serve the console list). Adding the product writes
also finally tripped the shared-bucket flaw §4.3/§5 noted and
phase2-notes §16 predicted: every user-keyed rule keyed
`route:user:{id}`, so the role matrix's admin/owner spent the
30/15 min store/device allowance on earlier operations and their
PUT routes answered 429. `RateLimitOptions` now carries a named
`bucket` (one per rule in `rate-limit.rules.ts`) and the guard keys
`route:{bucket}:…` — routes sharing a rule still share its budget
deliberately, different rules no longer spend each other. The
§4.3/§5 warnings are historical from here. CSRF guard on every
mutation. The two public reads joined the role-matrix allowlist on
purpose; the three writes joined the matrix expectations.

### 6.3 Tests and verification

New: `products.schema.test.ts` (bilingual-required, unit enum,
image caps/duplicates, attribute shape, `baseUnit` refusal,
`includeInactive` spelling), `products.service.test.ts` (manager/
staff/cross-store/admin write audience, duplicate 409, category
states, merged claim window, image remap, public-vs-management
visibility), guard cases for public+optional-auth (attach,
anonymous, bad-token 401), the mapper split, the audit-catalog pin
extended with the three `product.*` actions, the shared dispatch
count 64 → 69, and `test/products.e2e.test.ts` (6 tests: pending
stocking → approval → public shelf, duplicate/same-name-other-
store, category rules incl. inactive ancestor, `inStock` through
restock/reservation/release movements, inactive/deleted hiding
with name reuse and history intact, staff/manager/cross-store
matrix, pagination/filter/`q`, image own/foreign/wrong-purpose,
cookie CSRF, audit rows counted).

Verification, exact results: lint 6/6 packages, typecheck 6/6,
`format:check` clean, API tests 1492 passed / 19 skipped (101
files; the Redis contract), API e2e 446 passed (16 files), shared
85 passed, `shared:check-i18n` 50 codes en+ne, `openapi:check` and
`check:api-types` clean (46 paths, 69 operations). No migration,
so no `db:verify` in this task.

## 7. T3.07 — Variants (sellable options with prices)

`src/modules/products/` grew `variants.{controller,service,repository}.ts`
plus the pure `variant-rules.ts`; five operations under
`/stores/:id/products/:productId/variants`, no migration: the 0001
table already carries everything (bilingual names, `unit`, `base_qty`,
`price`/`mrp`, fractional rules, `sku`/`barcode`, `weight_grams`,
`is_active`, the per-product name/SKU uniques, the price audit
trigger). OpenAPI regenerated (48 paths, 74 operations) with the
shared client. Two error codes joined `ERROR_CODES` with en/ne
strings (52 codes; the Nepali is unreviewed, as before):
`VARIANT_NAME_TAKEN` and `VARIANT_SKU_TAKEN`, both 409.

### 7.1 Audience: the products pattern, one level down

Writes are admin, owner or **manager**; plain staff read but get 403
on write; a cross-store probe — including a product id under the
wrong store — gets the ownership 404 on every verb. Writes are
allowed in any store status and on an inactive product (pricing
before approval/activation); only a missing/deleted store or product
refuses. List/detail are `@Public()` + `@OptionalAuth()`: anonymous
shoppers see active variants of an active product of an **approved**
store, while store access (owner/staff/admin) widens to inactive
variants, inactive products and unapproved stores — list widening
explicit (`?includeInactive=true`: anonymous 401, no-access 404),
detail widening implicit, exactly as products. A soft-deleted
product's variants are 404 for everyone.

**DELETE deactivates and returns the row** (200, idempotent — the
categories pattern): `product_variants` has no `deleted_at`, and
cart/order history references variants. Reactivation is PATCH
`isActive: true`. Unlike product names freed by soft-delete, a
deactivated variant's name and SKU stay taken (the uniques have no
partial clause) — proven in e2e. There is **no `sortOrder` and no
default flag** (no such columns): variants list in creation order,
and the first active variant in that order is the de facto default a
client pre-selects. Adding merchandising order is a migration
decision for whoever needs it.

### 7.2 Money, quantities and the fractional rules

Money and quantities cross the wire as **decimal strings, never JSON
numbers** (`price`/`mrp` NPR `NUMERIC(12,2)`, quantities
`NUMERIC(10,3)`; the schema regexes cap integer digits at the column
widths so overflow is 422, not a DB `22003`). Responses carry the
database's canonical strings. Comparisons scale strings to `BigInt`
paisa/milli-units in `variant-rules.ts` — no float ever decides
validity. Semantic rules run on the **merged state** (a PATCH cannot
strand the row incoherent), each a 422 field error, with the DB
CHECKs as race backstops mapped in `db-error-mapper` (`chk_mrp`,
`chk_max_qty`, `chk_whole_only`, the unnamed column CHECKs →
`VALIDATION_ERROR`; the name/SKU uniques → their 409s):

- `price > 0` (the column allows 0; a zero-priced sellable variant
  is a data-entry error that would give stock away), `mrp >= price`.
- `baseQty`/`minOrderQty`/`qtyStep > 0`, `maxOrderQty >= minOrderQty`.
- Whole-only (`allowFractional: false`): min, step **and max** whole
  — `chk_whole_only` forgets max, but a 2.5 cap on whole packs is
  incoherent. `baseQty` is deliberately not required whole: it is
  stock per sold unit, so a 500 g pack is `baseQty: "0.500"` with
  whole packs. That is the CHECK's actual semantics, verified
  against the seed shapes.
- `minOrderQty` must be a multiple of `qtyStep` (order quantities
  are step multiples in `fill_order_item`, so a non-multiple minimum
  would silently raise the real minimum); max need not be.
- **Unit compatibility** with the product's `baseUnit`: mass
  {kg, g} (plus bunch — a coriander bunch off kg stock — and pack),
  count {piece, dozen}, litre, bunch; `pack` draws on any stock
  (there is no `ml` unit: a 500 ml bottle is a pack with
  `baseQty: "0.500"`), and pack-stocked products sell only as packs.
  When the sold unit differs from the stock unit inside one family,
  `baseQty` must be the **exact conversion** (1 g of kg stock =
  `0.001`, 1 kg of g stock = `1000.000`, dozen of pieces = `12.000`)
  or 422 — a wrong ratio silently mis-prices and mis-reserves every
  order. Piece-of-dozen-stock is refused outright (1/12 is not exact
  in `NUMERIC(10,3)`; count countable stock in pieces, as the seed
  does for eggs). Same-unit `baseQty` stays free (2 kg bag).
- **SKU is unique per product** (the DB unique, exact-case; the same
  SKU on another product is fine). **Barcode is not unique anywhere**
  — no DB constraint, a manufacturer barcode can repeat across
  stores, and API-only uniqueness would be race-prone. Both are
  trimmed, space-free codes. `weightGrams` (in the schema, absent
  from the roadmap list) is exposed as an optional positive integer.

### 7.3 Shelf: min price everywhere, variants on detail

The T3.06 deferral lands both halves: every product response now
carries **`minVariantPrice`** (cheapest active variant, null when
none — a correlated `min()` in the product query), and the product
**detail embeds `variants`** in creation order, active-only for the
public and inactive-included for store access (matching the detail's
own widening), under a new `ProductDetailResponse` schema. The list
stays variant-free apart from the min price.

Audit: `trg_audit_variants_u` owns price/mrp/is_active updates
(action `product_variants.update`, entity_type `product_variants`,
full old/new row, actor from `app.user_id` — verified live). So
`variant.create` is API-written (no INSERT trigger),
`variant.update` is API-written **only** when a patch changed none of
the trigger-watched columns, and DELETE-deactivation writes no API
row — the is_active flip is the trigger's. One event, one row
(roadmap §3 rule 8, the `store.update` precedent); there is
deliberately no `variant.delete` in the catalog. A no-op PATCH
(including the same price spelled `"55.0"`) writes nothing and does
not fire the trigger. Payloads carry ids, names, unit, quantities
and price — barcode by presence only. Rate limits: `variantMutations`
60/15 min per user and `publicVariants` 120/min per IP, separate
buckets sized like the product pair so pricing and stocking do not
spend each other's budget. CSRF guard on every mutation. The two
public reads joined the role-matrix allowlist on purpose; the three
writes joined the matrix expectations.

### 7.4 Tests and verification

New: `variant-rules.test.ts` (decimal shapes, BigInt scaling,
whole-only incl. fractional `baseQty`, step coherence, unit matrix,
exact conversions), `variants.schema.test.ts` (JSON numbers refused,
malformed decimals, code formats, no `sortOrder`/`isDefault`),
`variants.service.test.ts` (manager/staff/cross-store/admin audience,
merged-state 422s, duplicate 409s, the audit split, no-op PATCH,
visibility), the mapper cases (name/SKU 409s, CHECK backstops), the
audit-catalog pin extended with the two `variant.*` actions, product
detail embed/min-price service cases, the shared dispatch count
69 → 74, and `test/variants.e2e.test.ts` (5 tests: pending pricing →
approval → public shelf with min price and detail embed, validation
field errors, duplicates, staff/manager/cross-store matrix with
inactive hiding and idempotent delete, price-change audit row exactly
once with actor, cookie CSRF).

Verification, exact results: lint 6/6 packages, typecheck 6/6,
`format:check` clean, API tests 1550 passed / 19 skipped (105
files; the Redis contract), API e2e 469 passed (17 files), shared
85 passed, `shared:check-i18n` 52 codes en+ne, `openapi:check` and
`check:api-types` clean (48 paths, 74 operations). No migration,
so no `db:verify` in this task.

## 8. T3.08 — Inventory (stock positions, movements, threshold)

`src/modules/inventory/` (controller/service/repository plus the
pure `inventory-rules.ts`), five operations under
`/stores/:id/inventory`, and migration **0006**: the
`set_low_stock_threshold` SECURITY DEFINER function (ADR 0021) and
two read indexes (`idx_products_store_shelf`,
`idx_inv_mov_product_id`). OpenAPI regenerated (51 paths, 79
operations) with the shared client. No new error codes — `OUT_OF_STOCK`
already existed; what was missing was the mapping that reaches it
(below). `STORE_INVENTORY_REASONS` gained its `StoreInventoryReason`
type in shared.

### 8.1 Audience: staff read, manager writes, nothing public

Reads (list, detail, movement history) are admin, the owner, or
**any staff** of the store — plain staff count stock. Writes
(movements, threshold) are admin, owner or **manager**; plain staff
get 403, a cross-store probe the ownership 404 on every verb,
including a product id under the wrong store and a history filter
naming another store's product. Nothing is public: exact stock is
the store's business (the T3.06 `inStock`-flag decision stands for
shoppers). Writes are allowed in any store status and on an
inactive product (stocking before approval/activation); the list
includes inactive products (a management surface) in shelf order
under the T3.04 keyset convention. A soft-deleted product is 404
for detail/movement/threshold and absent from the list, but its
movements stay in history — the ledger outlives the catalog entry.
`GET …/inventory/movements` is declared before
`GET …/inventory/:productId` so the literal segment wins.

### 8.2 Quantities, signs, and where OUT_OF_STOCK is decided

Quantities are decimal strings in the product's `baseUnit`, but the
inventory columns are `NUMERIC(12,3)` — wider than the variant
quantity columns — so `inventory-rules.ts` caps at 9 integer digits
(overflow is 422, not `22003`) and scales signed strings to `BigInt`
milli-units via the variant-rules scaler. Movement `quantity` is
signed and checked against `chk_movement_sign` for the four
store-writable reasons: restock/return positive, spoilage negative,
adjustment either sign, never zero — field errors
(`must_be_positive_for_reason` / `must_be_negative_for_reason` /
`must_not_be_zero`). `sale`/`reservation`/`reservation_release` are
refused by the request enum, the same 422; history may still filter
on them, because the database writes them for orders.

The service deliberately does **not** pre-check the balance. A
movement is one INSERT into the append-only ledger; the
`apply_inventory_movement` trigger's UPDATE locks the inventory row
(that row lock is the serialization point — verified by the new
concurrency case C6 and an e2e parallel-spoilage race: two 6 kg
write-offs against 10 kg, exactly one 201 and one 409), and the
inventory CHECKs decide under the lock. That needed a mapper fix:
driving on-hand below `reserved_qty` trips `chk_reserved_le_onhand`,
whose name does not contain "inventory", so it would have surfaced
as the 23514 fallback `VALIDATION_ERROR`; both balance CHECKs now
map to `OUT_OF_STOCK` (409), while `chk_movement_sign` and the
ledger's zero CHECK map to `VALIDATION_ERROR` and are matched first
(their names do contain "inventory"). Reserved stock is read-only
here: no store reason reaches the trigger's reservation branch.
The movement response is `{ movement, inventory }` — the ledger row
(id as a string, it is a BIGSERIAL; `createdBy` the caller) plus
the balances read back in the same transaction. History is ledger
order (`id` descending, id cursor — exact where a `created_at`
cursor would need microsecond care), filterable by product/reason.
`lowStock` is the schema's own definition (the
`idx_inventory_low_stock` predicate: threshold > 0 and on-hand at
or below it); threshold `0` disables the alert.

The movement transaction does not lock the store row (unlike the
catalog writes): receiving for many products must not serialize on
one row, and the inventory row lock already makes the balance
answer true. Access is re-checked inside the transaction; a staff
removal racing the insert can at worst attribute one movement to
the just-removed manager.

### 8.3 The threshold definer function (ADR 0021)

Direct `inventory` writes stay revoked (0002), so the threshold
goes through `set_low_stock_threshold(store, product, threshold)`
(0006): SECURITY DEFINER, pinned `search_path`, EXECUTE only for
`app_backend`. The actor is `app.user_id` and, unlike
`revoke_recovery_codes`, an absent/malformed actor is refused —
the arguments name a store the caller may have no relation to, so
skipping `set_config` must not be a bypass. Membership is read
from the live tables inside the function (active admin, the store's
owner, or a manager of the store; plain staff, another store's
owner/manager, a customer, a suspended manager, a deleted product
and a product named under the wrong store are all the same
`FORBIDDEN:` refusal, mapped to 403 for the revoked-mid-transaction
race). Only the threshold column is written; previous/new values
return for the audit row. One API-side trap, found by e2e: the bind
parameters need explicit `::uuid` casts, or PostgreSQL cannot
resolve the function signature from unknown-typed parameters.

Audit: a movement writes **no** `audit_logs` row — the append-only
ledger row itself is the trail (`created_by`, note, timestamp), and
a duplicate could only disagree. The threshold has no ledger and
no trigger, so it is API-audited: `inventory.threshold_update`,
entity `inventory`, entity id the product, old/new threshold in the
payload, inside the write transaction; a no-op PATCH (equal value,
any spelling) writes nothing and does not call the function. Rate
limits: `inventoryMutations` 120/15 min per user (receiving is
bulkier than catalog setup), `inventoryReads` 120/min per user,
separate buckets. CSRF guard on both mutations. All five routes
joined the role-matrix expectations.

### 8.4 Tests and verification

New: `inventory-rules.test.ts` (sign matrix, zero spellings,
`NUMERIC(12,3)` widths), `inventory.schema.test.ts` (database
reasons refused, JSON numbers refused, threshold-only PATCH,
history filters), `inventory.service.test.ts` (staff read / manager
write / cross-store 404 / admin, sign field errors before insert,
`created_by`, threshold no-op, the audit split), mapper cases
(balance CHECKs → `OUT_OF_STOCK`, sign CHECKs → validation, the
`FORBIDDEN:` prefix), the audit-catalog pin extended with
`inventory.threshold_update`, the shared dispatch count 74 → 79,
`test/inventory.e2e.test.ts` (6 tests: movement lifecycle with
reserved-stock refusal and threshold/low-flag, validation,
audience matrix, keyset list/history with deleted-product history,
parallel spoilage race, cookie CSRF), SQL suite
`0006_inventory_threshold` (24 assertions: full actor matrix,
privileges, sign/balance CHECKs, drift), hardening H27–H32
(direct threshold update denied; function works for acting
owner/manager, refuses other store / no actor / plain staff), the
0004 F5 API-function allowlist and hardening H19 extended with the
new function, and concurrency C6 (parallel spoilage; drift
renumbered C7, mirrored in `concurrency_tests.sh`).

Verification, exact results: lint 6/6 packages, typecheck 6/6,
`format:check` clean, API tests 1609 passed / 19 skipped (109
files; the Redis contract), API e2e 505 passed (18 files), shared
85 passed, `shared:check-i18n` 52 codes en+ne, `openapi:check` and
`check:api-types` clean (51 paths, 79 operations), `db:verify`
green: 6 migrations, 215 SQL assertions across 5 suites (24 from
0006), hardening 32/32, concurrency 11/11.

## 9. T3.09 — Stock batches (receiving/expiry visibility, expiry job)

`src/modules/batches/` (controller/service/repository plus the
pure `batch-rules.ts`), six operations — CRUD under
`/stores/:id/products/:productId/batches` and the store-level
`GET /stores/:id/batches/near-expiry` — the `batch-expiry` job in
the maintenance registry, and the inventory list's
`?lowStock=true` filter for the console's other list. **No
migration**: `stock_batches` (0001) already carries everything
(`quantity`/`remaining_qty` `NUMERIC(12,3)`, `cost_price`
`NUMERIC(12,2)` per base unit, `harvest_date`/`expiry_date`,
`supplier_name`, `batch_number`, `batch_status`, `received_at`;
no `deleted_at`, no `created_at`/`updated_at`), and `app_backend`
holds full CRUD on it — 0002 revokes writes on `inventory`, the
ledgers and wallets, not on batches, because batches are
visibility, not stock (below). OpenAPI regenerated (54 paths, 85
operations) with the shared client. No new error codes.

### 9.1 Audience: staff read, manager writes, nothing public

Reads (list, detail, near-expiry) are admin, the owner, or **any
staff** of the store — plain staff check expiry dates on the
shelf. Writes (create, patch, discard) are admin, owner or
**manager**; plain staff get 403, a cross-store probe the
ownership 404 on every verb, including a product or batch id
under the wrong store/product. Nothing is public: cost price and
supplier are the store's margin data. Writes are allowed in any
store status and on an inactive product (receiving before
approval/activation); a soft-deleted product's batches are 404
and absent from near-expiry. Rate limits: `batchMutations`
120/15 min and `batchReads` 120/min per user, separate buckets
sized like inventory's. CSRF guard on the three unsafe verbs.
All six routes joined the role-matrix expectations.

### 9.2 No inventory coupling (G8) — the decision to warn about

Creating, editing, expiring or discarding a batch **never**
changes `inventory.quantity_on_hand`, and sales never decrement
`remaining_qty` (order sale movements carry no `batch_id` in the
pilot). The roadmap's batch CRUD is separate from movements, and
half-coupling it — auto-restock on batch create without FEFO
decrement on sale — would make the two ledgers disagree in a way
neither could explain. So the console records a restock movement
for stock and a batch for expiry, reconciles by eye, and writes
spoilage movements for write-offs. This is stated in the schema
descriptions, the service header and `batch-rules.ts` so nobody
"fixes" it inside a later task; true FEFO allocation is
post-pilot (§13) and needs its own spec. `remainingQty` is
therefore a believed remainder, corrected by PATCH as the batch
is used; it defaults to `quantity` on create and may be set
lower (a partly-used delivery).

### 9.3 Lifecycle, dates, and where the rules live

`batch_status` is `available|depleted|expired|discarded` — there
is no `sold_out`; selling through a batch is `depleted`.
Transitions: `available` → `depleted`/`expired`/`discarded`;
`depleted`/`expired` → `available` (a correction) or
`discarded`; `discarded` is terminal. **DELETE discards** and
returns the row, idempotent (the variants pattern): no
`deleted_at`, and `order_items.batch_id` references the row, so
the disposal record — remainder included, it is the waste
quantity — stays. A discarded batch is immutable: every PATCH
is 422 (`batch_discarded`). Illegal moves are 422
(`illegal_status_transition`); create accepts only
`available` (default) or `expired`, so `depleted`/`discarded`
are reached through the lifecycle, not minted.

Rules are checked on the merged state (`batch-rules.ts`, the
variant pattern), mirroring the CHECKs where they exist
(`quantity > 0`, `remainingQty <= quantity`,
`expiryDate >= harvestDate` — the CHECKs stay the race backstop,
mapped to 422) and extending where the schema is silent:
`available` requires a positive remainder, `depleted` requires
zero, and an `available` batch may not already be past expiry.
That last one is the create decision: a past-expiry delivery is
recorded with `status: 'expired'` so the row tells the truth,
instead of sitting sellable-but-expired until the next job run.
Dates are real calendar dates (`YYYY-MM-DD`; `2026-02-30` is
422 at the schema), selected `::text` so `pg` never turns them
into local-midnight `Date`s, and judged on the **Kathmandu
day**: expiring today is still available, it flips tomorrow.
Quantities reuse the inventory `NUMERIC(12,3)` string, cost the
variant money string (zero allowed — a free sample has a cost of
record); `batchNumber` is the column's name for the supplier lot
code, free text and deliberately not unique. `receivedAt` is
server-stamped, not writable. A no-op PATCH (equal values, any
spelling) writes and audits nothing. Audit: no trigger on
`stock_batches`, so `batch.create`/`batch.update` (entity
`batch`) are API-written inside the write transaction, DELETE
included (`via: 'delete'` — there is no `batch.delete`);
cost/supplier values stay out of the payload, named in the
changed-field list only.

### 9.4 The console lists and the expiry job

The per-product list is expiry order — `expiryDate` ascending,
undated last (`COALESCE(expiry_date, 'infinity')`, so the keyset
predicate stays a plain row comparison), then received order —
FEFO order, the order the console picks in, optionally filtered
by `status`, discarded included (the list is the history).
Near-expiry is store-level: `available` batches expiring within
`days` (default 7, max 365) of the Kathmandu today, **overdue
included and first** (the job runs daily; between runs the list
must still surface them), each item carrying the product's
names and `baseUnit`. Low stock is not a new endpoint: the
inventory list gained `?lowStock=true|false` (the T3.08 flag's
own definition, literal spelling only), so each console list
stays on its own surface.

`batch-expiry` joins the maintenance registry (daily, first run
~8 min after boot, staggered after the cleanups): one UPDATE
flips `available` batches with `expiry_date < today
(Asia/Kathmandu)`, the date computed from the injected clock
and bound as a parameter like the cleanups, so the boundary is
unit-testable. Only `available` flips — depleted/discarded are
already out of circulation, undated has nothing to cross — which
is also what makes it idempotent: a second run matches nothing
and audits nothing. **No spoilage movement is written (G8)**;
each flip audits `batch.expire` (actor null, remainder and
expiry on record) inside the job's transaction, the finish log
carries `expired=<n>`, and a non-zero run additionally logs at
`warn` — expired stock on a shelf is operator-visible, not
routine cleanup. `docs/ops-jobs.md` lists the job. One
constructor note: `MaintenanceJobs` takes an optional
`AuditService` (provided directly in `JobsModule`, not via
`SessionModule`'s auth graph) with a stateless real fallback, so
the job audits even in a bare test harness.

### 9.5 Tests and verification

New: `batch-rules.test.ts` (transition table, merged coherence,
past-expiry boundary, Kathmandu day, calendar honesty),
`batches.schema.test.ts` (decimal strings, create-status
narrowing, impossible dates, horizon bounds, the `lowStock`
spelling), `batches.service.test.ts` (staff read / manager
write / cross-store 404 / admin, defaults, refusals before any
write, discarded terminal, no-op, audit without cost/supplier),
maintenance-jobs cases (five-job registry, Kathmandu boundary
bound as a parameter, per-batch audit, no-op second run), the
audit-catalog pin extended with the three batch actions, the
shared dispatch count 79 → 85, and `test/batches.e2e.test.ts`
(7 tests: lifecycle with inventory provably untouched and the
audit trail, validation incl. recording an expired delivery,
list ordering/filter/keyset, near-expiry ordering/horizon plus
the low-stock list, the job via manual `runJob` flipping only
overdue `available` batches twice-run safe with no spoilage
movement, audience matrix, cookie CSRF).

Verification, exact results: lint 6/6 packages, typecheck 6/6,
`format:check` clean, API tests 1687 passed / 19 skipped (113
files; the Redis contract), API e2e 548 passed (19 files),
shared 85 passed, `shared:check-i18n` 52 codes en+ne,
`openapi:check` and `check:api-types` clean (54 paths, 85
operations). No migration, so `db:verify` is untouched by this
task.

---

## 10. T3.10 — Admin store approval

`src/modules/admin/admin-stores.{controller,service,repository,rules}.ts`,
six operations, no migration: `store_status`
(pending/approved/suspended/closed), `approved_by`/`approved_at`,
`commission_rate NUMERIC(5,2) CHECK 0–100`,
`chk_store_open_only_when_approved` and the audit trigger already
carry everything. OpenAPI regenerated (60 paths, 91 operations)
with the shared client; role matrix gained the six expectations.
One error code joined `ERROR_CODES` with en/ne strings (53 codes;
the Nepali is unreviewed, as before): `STORE_STATUS_CONFLICT`, 409.
`StoreResponse` gained `approvedBy`/`approvedAt` (null until first
approval) so owners see the provenance admins stamp. The seed grew
a pending store (`pending-pasal-dhangadhi`, `…1003`) so the approval
queue is never empty in dev.

### 10.1 The state machine (roadmap was silent on the edges)

There is no DB state machine for stores, so
`admin-stores.rules.ts` is the authority, enforced under the store
row lock (two admins deciding at once serialize; the second gets
the conflict, never a double decision), with a
`status = ANY(from)` predicate on the UPDATE as the race backstop:

| Action    | From                         | To        | Reason   |
| --------- | ---------------------------- | --------- | -------- |
| `approve` | pending, suspended, closed   | approved  | optional |
| `suspend` | approved                     | suspended | required |
| `close`   | pending, approved, suspended | closed    | required |

- **Approve covers reinstate and reopen.** A suspended store is
  reinstated by approving it; a closed store is reopened the same
  way. Closing is not deletion (the row, catalog and history
  remain; owner soft-delete is the terminal act), so a mistaken or
  remediated closure must be reversible — and every transition is
  admin-only, so reopen needs no extra gate. Each approve restamps
  `approved_by`/`approved_at`; earlier approvals live in the audit
  trail.
- **Suspend is only from approved.** A pending application is
  rejected by closing it, not suspended — "suspended" means a live
  store was stopped, and the queue semantics stay clean.
- **Same-state repeats are 409, not idempotent successes.**
  Re-approving an approved store would silently rewrite
  `approved_by`/`approved_at`; a repeated suspend/close with a new
  reason would mint a second decision row for a decision already
  taken. Contrast admin user status (T2.15), where same-state
  succeeds: there the reason is the only payload and no provenance
  columns move. Illegal transitions answer
  `STORE_STATUS_CONFLICT` with `fromStatus`/`toStatus` params.
- **Approval never opens the store.** `is_open` stays false; the
  owner opens explicitly once hours/tiers are ready. Suspend and
  close force `is_open = false` in the same UPDATE statement that
  flips the status — the roadmap's "forces is_open=false first" is
  satisfied by the new row (`chk_store_open_only_when_approved`
  checks the result, not the path), and one statement means the
  audit trigger fires exactly once, not once per column.
- **Commission is editable in any status** (a rate can be agreed
  before approval), decimal string 0–100 mirroring the column
  CHECK. Sending the current rate is a no-op success.
- **The queue is oldest-first.** `GET /admin/stores?status=` keysets
  on `(created_at, id)` ascending — an approval queue is worked
  front to back — with owner account facts and live product/staff
  counts in the same statement (no per-store fan-out). Detail is
  the same shape. Soft-deleted stores are 404/absent on admin
  surfaces too: deletion is terminal, the audit trail is where a
  deleted store is reviewed.
- **No owner notification.** Notifications are Phase 7; until then
  the owner sees the new status on `GET /stores/mine`.
- Rate limits: `adminStoreMutations` 30/15 min per user (decisions
  - commission, separate from the owner's `storeMutations` so setup
    and platform decisions do not spend each other's budget),
    `adminStoreReads` 120/min. CSRF guard on every mutation.

### 10.2 Audit: the decision row and the trigger snapshot

A status flip fires `audit_row_change()` as `stores.update`
(entity `stores`, full old/new row, actor from `app.user_id`). That
row cannot carry the admin's reason, and the roadmap names
`store.approve/suspend/close` — so the API writes the decision row
(entity `store`, from/to status, reason, IP) in the same
transaction. This is the one deliberate exception to T3.03's
one-row-per-event, reconciled by payload: the trigger snapshots
state, the API row records the decision, and neither duplicates
the other's content. The alternatives were worse: suppressing or
renaming the trigger row from the API needs a GUC the trigger
trusts, which would let any application SQL forge audit action
names; dropping the API row loses the reason, which is the part a
future dispute actually needs. E2E counts both rows exactly (one
of each per transition). Commission edits write no API row at all:
the trigger's `stores.update` already carries old/new rate and
there is no reason to record (roadmap: "audited by trigger"); a
same-value edit fires no trigger row either (the WHEN clause), so
it leaves no audit trace — correct, because nothing changed.

### 10.3 Tests and verification

New: `admin-stores.rules.test.ts` (the full action × status table,
reason requirements, no same-state transitions),
`admin-stores.service.test.ts` (approve stamps/audits, suspend
forces closed, conflict writes nothing, commission writes no API
row, non-admin refused first, forged cursor), the audit-catalog
pin extended with the three decision actions, the shared
dispatch count 85 → 91, and
`test/admin-stores.e2e.test.ts` (7 tests: queue order/filter/keyset
with owner/counts and non-admin 403 on every route,
pending-cannot-open/quote/shelf then approve with audit pairing
counted and re-approve 409, suspend reason-required + forced
closed + quote/shelf 404 + reinstate, close-reject/reopen/shut-live,
commission trigger-only audit + same-value silence + range 422s,
soft-deleted gone, cookie CSRF through TOTP enrollment).
Verification, exact results: lint 6/6 packages, typecheck 6/6,
`format:check` clean, API tests 1755 passed / 19 skipped (117
files; the Redis contract), API e2e 592 passed (21 files), shared
85 passed, `shared:check-i18n` 53 codes en+ne, `openapi:check`
and `check:api-types` clean (60 paths, 91 operations), and
`db:verify` green (below) — the seed change is exercised by it.
No migration.

---

## 11. Phase 3 exit

Roadmap §5 exit, item by item:

- **`db:verify` green incl. 0004/0005** — green: 6 migrations applied (0001–0006, so 0004/0005 included),
  seed loaded (pending store included), SQL tests 215 passed across
  5 suites, hardening 32 checks, concurrency 11 checks.
- **Role matrix covers all new routes** — the matrix is derived
  from the OpenAPI document, so every Phase 3 operation (stores,
  config, categories, products, variants, inventory, batches, admin
  stores) is in it with an explicit empty-body expectation; the
  public allowlist names exactly the anonymous surfaces (quote,
  category tree, shelf, variants). It runs in both the API test
  gate and the e2e gate.
- **Scripted smoke** — `test/phase3-smoke.e2e.test.ts`, a
  permanent e2e test rather than a one-off script, so the exit
  criteria stay proven: owner registers (pending: cannot open,
  quote 404) → admin finds it in the pending queue and approves →
  category + product + variant → batch recorded and restock
  movement → hours covering now + delivery tier + owner opens →
  public catalog lists it in stock with `minVariantPrice`, detail
  embeds the variant → `delivery_quote` at the pin answers
  serviceable, tier-priced. No row is flipped behind the API's
  back. (In the day's last Kathmandu minute no hours window
  contains now — hours never cross midnight — so that one minute
  asserts priced-but-`store_closed` instead; the store-config e2e
  pattern.)

Out of scope, as the roadmap left it: customer discovery ranking
(Phase 4), offers (T4.06), FEFO allocation (G8), bulk import.
Phase 4 inherits: an approval-gated store lifecycle with an audit
trail, a public shelf and quote that already hide non-approved
stores, and a catalog whose stock the ledger owns.
