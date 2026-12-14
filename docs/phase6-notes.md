# Phase 6 notes — rider, delivery, payouts, settlement

Recorded task by task as Phase 6 lands, in the style of
[`phase5-notes.md`](./phase5-notes.md): decisions where the roadmap
was silent, traps found by checking the running system, and exact
verification counts. Spec: [`ROADMAP.md`](./ROADMAP.md) §8.

Date: 2026-12-14
Branch: `main`
Base commit: `ffdb708` (Phase 5 exit)

---

## 1. T6.01 — Rider onboarding

No migration: the schema already carries everything the roadmap
asks for. `src/modules/riders/` (controller, service, repository,
rules), four operations, all rider-role only: `POST /me/rider`
(201), `GET /me/rider`, `PATCH /me/rider`,
`PUT /me/rider/documents/:docType`. Four new error codes (75
codes): `CITIZENSHIP_TAKEN`, `DRIVING_LICENSE_TAKEN`,
`VEHICLE_NUMBER_TAKEN`, `RIDER_ALREADY_ONBOARDED` (all 409, en+ne);
`KYC_REQUIRED` (403) already existed with en+ne strings. OpenAPI
regenerated (110 paths, 155 operations) with the shared client;
role matrix gained the four allowed-role answers (empty
onboard/patch/attach bodies 422, not-onboarded read 404). Audit
`rider.update` (entity `rider`) — §1.4. Rate limits
`riderProfileMutations` 20/15 min and `riderProfileReads` 120/min
per user. CSRF on every mutation.

Schema ground truth first: `riders` requires `address_text`,
`home_location`, `citizenship_no_enc`/`_hash` and
`license_no_enc`/`_hash` (BYTEA, hash UNIQUE), `license_expiry`
DATE, `vehicle_type`, `vehicle_number VARCHAR(30) UNIQUE`,
`kyc_status` default `pending`, `status` default `offline`,
`rider_commission_rate` default 100, `per_delivery_bonus`;
`chk_online_requires_kyc` and `chk_online_has_location` gate
leaving `offline`; `assert_user_role` refuses a non-rider
`user_id`; `rider_documents` is `UNIQUE(rider_id, doc_type)` with
a private `file_key` and per-document `kyc_status`. The
`rider_document` upload purpose already existed from T3.02
(private, 10 MiB, PDF allowed, never a public URL), and the rider
role is chosen at OTP signup (T2.12) and immutable — onboarding
creates the KYC profile, it does not grant the role, so a
customer/store/admin caller is 403 and there is no role-promotion
path to invent. Nothing needed a column; no migration.

### 1.1 Identity numbers: canonicalise, encrypt, HMAC, mask

A citizenship/license number is written many ways
(`27-01-72-01234`, `27 01 72 01234`, `27017201234`) and duplicate
detection is an HMAC, so the value is canonicalised first
(uppercased, spaces/hyphens/slashes/dots stripped, 5–30 ASCII
alphanumerics — no stricter national format is enforced, because
formats vary by district and era and inventing one refuses real
riders for typos document review catches). The canonical form is
AES-256-GCM encrypted through the MFA `EncryptionService`
(`ENCRYPTION_KEY` keyring, per-column AAD purpose
`riders.citizenship_no_enc` / `riders.license_no_enc`, the
`user_mfa.secret_enc` naming), so a ciphertext replayed into the
other column fails authentication. The duplicate column is raw
`HMAC-SHA256(HMAC_KEY, "rider-citizenship|<canonical>")` bytes
(likewise `rider-license|…`) — domain-separated, so the same
digits in both columns never share a hash. Missing
`ENCRYPTION_KEY`/`HMAC_KEY` fails loud through the existing
config paths; no new env vars.

Duplicates are pre-checked in the onboarding transaction (user
row locked) and answered with the field's own 409 in body order
(citizenship, license, vehicle), naming no owner — the check
returns three booleans, never a row. The hash/vehicle uniques
are the race backstop for a different rider racing the same
number, mapped to the same codes (§1.5). A second onboarding is
409 `RIDER_ALREADY_ONBOARDED`; PATCH is the edit path.

Responses carry `citizenshipNumberMasked`/`licenseNumberMasked`
(`****1234`, decrypted at read) and nothing else of the number:
it is never returned, audited (field names only, not even
masked), or logged (logger redaction gained
`req.body.citizenshipNumber`/`licenseNumber`/`vehicleNumber` and
the nested forms). Coordinates are `latitude`/`longitude` JSON
numbers, the addresses/stores format, Nepal-bounds validated and
stored longitude-first; commission/bonus/rating are decimal
strings. `licenseExpiry` is required, a real calendar date,
strictly after today (Asia/Kathmandu) and at most 20 years out.
`riderCommissionRate` is seeded from
`default_rider_commission_pct` via `setting_num` inside the
onboarding transaction (the store pattern); admin edits are
T6.02. One schema trap is recorded, not papered over:
`vehicle_number` is NOT NULL UNIQUE for every vehicle type, so a
bicycle rider must supply a frame/identifying number (the seed's
`'NA'` would collide for a second bicycle rider). The canonical
compact form is stored and returned (Unicode letters kept —
Devanagari plates exist); relaxing this is a schema decision for
a later task, not a silent default here.

### 1.2 PATCH: identity changes allowed, approval is for the old facts

PATCH may change every onboarding field, including identity
numbers (typo correction, rejected-rider resubmission):
re-encrypt + re-hash, same duplicate 409s, keeping your own
number (even respelled) is not a duplicate and a same-value
PATCH is a no-op with no audit row. `latitude`/`longitude` move
together (the addresses pair rule).

Changing identity/vehicle/license fields — or attaching /
replacing a document (§1.3) — on a non-`pending` profile returns
`kyc_status` to `pending`, clears `kyc_reviewed_by/at` and the
rejection reason, and forces `status='offline'`, all in the same
UPDATE so `chk_online_requires_kyc` sees only the final row.
Approval was given for the old facts; a rejected/expired rider
editing identity is likewise a resubmission. Address/home-pin
changes alone never reset KYC, and an approved online rider
patching only their address stays approved and online (e2e
proves both directions). Commission, bonus, KYC status and
availability are not editable here.

### 1.3 Documents: by upload id, replace semantics, private

`PUT /me/rider/documents/:docType` with `{ uploadId }` — the
returns-photo pattern (T5.06): the wire never carries a private
file key. The upload must be the caller's own confirmed
`rider_document` upload, judged in the attach transaction
through `UploadsService.assertOwnedConfirmedUploadById`;
another user's upload, an unconfirmed grant and a wrong purpose
are the one 422, and an unknown docType is a 422 field error.
Replace semantics follow the unique: one document per docType,
attaching again supersedes the file key and resets that
document's status/review stamps to `pending` (and the profile
KYC per §1.2). Re-attaching the upload already attached is an
idempotent no-op — no replace, no KYC reset, no audit row — so
a client retry cannot knock an approved rider offline. The
profile answers documents as `{ docType, status, uploadId,
createdAt }` (upload id joined back through the key, null only
if the upload row is gone); there is no public URL, the public
file route 404s, and bytes download through
`/me/uploads/:id/download` (owner/admin, audited). Attach
answers the whole profile so a KYC reset is visible in the same
response. Attaching before onboarding is 404.

### 1.4 Audit ownership and the KYC gate

`trg_audit_riders_i` already snapshots every insert as
`riders.insert` (entity `riders`, enc/hash redacted) and
`trg_audit_riders_u` fires on kyc/commission/bonus/
license-expiry/vehicle-number changes, so — the store/offer
precedent, §3 rule 8 — there is deliberately **no**
`rider.onboard` in `AUDIT_ACTIONS`: it would double-write every
onboarding. The API writes `rider.update` (entity `rider`) only
where the trigger cannot see the event: a PATCH that moved none
of the watched columns, and every document attach/replace
(`rider_documents` has no trigger; when the attach also resets
KYC, the trigger's `riders.update` beside it carries the status
diff while the API row carries the document type — the
`store.approve` pairing). Payloads are changed field names /
document type / replaced / kycReset — never a number, address,
pin or file key. E2E counts the rows: onboarding is exactly one
`riders.insert`.

The gating helper for T6.02/T6.03 is
`RidersService.requireKycApproved(client, userId)` over the pure
`assertKycApproved`/`isKycApproved` in `rider.rules.ts`: only
`approved` passes; `pending`/`rejected`/`expired` and no profile
at all are the one 403 `KYC_REQUIRED` with `kycStatus` in params
(`not_onboarded` when there is no profile). It runs inside the
caller's transaction so the judgement and the gated work commit
together; the DB backstops map to the same code (§1.5).

### 1.5 Error mapping (G3, this phase's prose)

`db-error-mapper.ts` gained the rider rows, one unit test per
message/constraint: `rider is not KYC-approved` and `rider is
not available (must be KYC-approved and online)` →
`KYC_REQUIRED` (the ITEM_UNAVAILABLE row already excluded a
leading `rider`); `riders.user_id must reference a rider user` →
`ROLE_MISMATCH` (already mapped, now pinned by test);
`riders_citizenship_no_hash_key` → `CITIZENSHIP_TAKEN`,
`riders_license_no_hash_key` → `DRIVING_LICENSE_TAKEN`,
`riders_vehicle_number_key` → `VEHICLE_NUMBER_TAKEN`,
`riders_user_id_key` → `RIDER_ALREADY_ONBOARDED`,
`chk_online_requires_kyc` → `KYC_REQUIRED`,
`chk_online_has_location` and the commission/bonus/rating CHECKs
→ `VALIDATION_ERROR`, the document unique → `VALIDATION_ERROR`.
Assignment prose (`order % is not waiting for a rider`, `the
offer has expired`) stays T6.04's, with its code.

Rate limits: mutations share `riderProfileMutations` 20/15 min
per user — tighter than order placement because each onboarding
attempt answers whether an identity number is already registered,
so the bucket also bounds probing other riders' numbers from one
account; reads are `riderProfileReads` 120/min (the client polls
while KYC is pending).

### 1.6 Tests and verification

New: `rider.rules.test.ts` (6: canonicalisation both number
kinds incl. Devanagari plates, masking, calendar/expiry bounds,
KYC gate params), `riders.service.test.ts` (10: encrypt/HMAC/
mask/no-audit onboard, each duplicate 409 in order, field
validation, 404s, address-vs-identity PATCH and the KYC reset,
respelled no-op, document replace/reset, same-upload no-op,
foreign upload, gate), mapper prose/constraints (1 test, 3
messages + 8 constraints), audit catalog entry, role-matrix
entries, shared dispatch count 151 → 155, and
`test/rider-onboarding.e2e.test.ts` (7 tests: non-rider 403 /
pre-onboarding 404, expiry/coordinate validation, masked happy
path with ciphertext+hash and single `riders.insert` audit row
asserted in the DB, respelled duplicates with no holder leak,
private document attach/replace with foreign/wrong-purpose
refusal and public-route 404, PATCH re-hash, approved-rider
identity/document reset to pending/offline). Identity numbers
are unique per e2e run, because released users keep their rider
rows.

Verification, exact results: lint 6/6 packages, typecheck 6/6,
`format:check` clean, API tests 2665 passed / 19 skipped (182
files; the Redis contract), API e2e 1087 passed (44 files),
shared 85 passed, `shared:check-i18n` 75 codes en+ne,
`openapi:check` and `check:api-types` clean (110 paths, 155
operations). No migration, so no `db:verify`.

---

## 2. T6.02 — KYC review (admin)

No migration: `riders` already carries `kyc_reviewed_by/at`,
`kyc_rejection_reason` and the commission columns, and
`rider_documents` already carries per-document `status` +
review stamps. `src/modules/admin/admin-riders.*` (controller,
service, repository, rules), six admin operations:
`GET /admin/riders?kycStatus=&status=&vehicleType=` (keyset,
oldest first), `GET /admin/riders/:id`,
`POST /admin/riders/:id/kyc/approve`,
`POST /admin/riders/:id/kyc/reject`,
`PATCH /admin/riders/:id/documents/:docType`,
`PATCH /admin/riders/:id/commission` — plus one signed-download
operation the detail read's URLs resolve through,
`GET /uploads/signed/:purpose/:fileName` (§2.2). Two new error
codes (77 codes): `KYC_STATUS_CONFLICT` (409) and
`KYC_DOCUMENTS_INCOMPLETE` (422), en+ne. OpenAPI regenerated
(117 paths, 162 operations) with the shared client; role matrix
gained the six admin answers and the signed route on the public
allowlist. Rate limits `adminRiderMutations` 60/15 min,
`adminRiderReads` 60/min (the detail mints capabilities, so
tighter than the other admin queue reads) and
`signedDownloadReads` 60/min per IP. CSRF on every mutation.

### 2.1 Decisions, transitions, required documents

Admins see **masked identity numbers only** (`****1234`), exactly
like the rider — there is no full-number field for any role.
The admin masked fields are nullable: the seeded demo riders
carry dummy ciphertext bytes (`\x1101` etc.), and an
undecryptable row answers `null` (warned once per rider/column,
naming only the rider id) instead of 500ing the queue. The
rider's own `GET /me/rider` for a seed row still cannot render —
that profile schema's masked fields are non-nullable by design;
seed accounts are demo data, and relaxing the rider contract
for them was refused.

Transitions (`admin-riders.rules.ts`, enforced under the rider
row lock, the store-approval precedent): approve from
`pending`/`rejected`/`expired`, reject from
`pending`/`approved`/`expired` (rejecting an approved rider is
revocation and forces `offline` in the same UPDATE, busy
included — an emergency stop that waits for a delivery is not a
stop). Same-state repeats are 409 `KYC_STATUS_CONFLICT` with
`fromStatus`/`toStatus`, never idempotent re-stamps: the
original reviewer/reason are facts to keep. Approval never puts
the rider online; rejection's required reason is stored on the
profile and visible on `GET /me/rider`.

Required documents for approval: **`nid_front` + `license`**
present and not rejected. No setting or column names a required
set, so this is the recorded decision — the two identity facts
onboarding collects numbers for. `nid_back`,
`vehicle_registration` and `selfie` are optional (a bicycle
rider has no registration to show; §1.1's `vehicle_number` trap
is unchanged). Missing/rejected answers 422
`KYC_DOCUMENTS_INCOMPLETE` with `missingDocuments` /
`rejectedDocuments` params and per-document `fields`, so the
console can point at each gap. A required document still
`pending` does not block — the profile decision is the review.
Approval also refuses a lapsed `license_expiry` (422 field
error), so approving from `expired` cannot resurrect an expired
licence; the rider renews via PATCH, which re-pends (§1.2).

Per-document review is
`PATCH /admin/riders/:id/documents/:docType`
`{status: pending|approved|rejected, reason?}` — `expired` is
not an admin decision (the T6.03 job owns it), reason is
required when rejecting (audit only; there is no rider-visible
per-document reason column), same-status is 409, unattached is
404, unknown type is 422. Moving a document out of `approved`
under an approved profile returns the profile to `pending`,
clears the review stamps/reason and forces `offline` in the
same transaction; approving a document never auto-approves the
profile. The answer is the document plus the profile state it
left behind, not a fresh signed-URL bundle.

Commission edit is `PATCH /admin/riders/:id/commission`
`{riderCommissionRate?, perDeliveryBonus?}` (at least one):
decimal strings, rate 0–100 (the column CHECK), bonus 0–10000
NPR (a sanity cap — a five-figure per-delivery bonus is a typo,
not a policy; the column itself allows more, so raising the cap
is a schema decision if operations ever mean it). Allowed in
any KYC status; current values are a no-op success. List and
mutation answers are the summary shape (account facts, masked
numbers, review stamps, document count, missing-required list)
with **no document URLs**; only the detail read mints them.

### 2.2 Signed document URLs

The storage port had no signed-download support, so T6.02 adds
`createSignedDownloadUrl` / `verifySignedDownload` to
`StoragePort` (TTL cap `SIGNED_DOWNLOAD_MAX_TTL_SECONDS = 300`
enforced by the adapter, not trusted to callers; public
purposes refused — they already have a public URL). The local
adapter mints
`/api/v1/uploads/signed/<key>?expires=<unix>&actor=<adminId>&signature=<hmac>`
where the signature is
`HMAC-SHA256(HMAC_KEY, "signed-download|v1|<key>|<expires>|<actor>")`
— domain-separated from OTP/identity HMACs, actor-bound so the
fetch audit names the minting admin, missing `HMAC_KEY` failing
loud through `requireSecret`. The S3 adapter throws
`NOT_IMPLEMENTED` for both methods (presigned GET stays T11.04,
already in its requirements list); with `STORAGE_PROVIDER=s3`
an admin detail read over attached documents therefore fails
loud rather than minting a URL nothing can serve.

The fetch route is public by design — the signature is the
credential, and a console `<img>`/PDF viewer cannot send a
bearer token — so it sits on the role-matrix public allowlist
with the judgement in the service: expired, tampered, malformed,
public-purpose and absent are the one 404, and a genuine fetch
is audited as `upload.download` under the minting admin
(`via: signed_url`), served `private, no-store`, exactly like
the authenticated admin download. The detail read mints per
read, never cached, `null` when the upload row is gone (the
signed route serves confirmed uploads; a dead link helps
nobody). Signed URLs are bearer capabilities and are never
logged or audited: the pino request serializer now strips query
strings from the logged URL (the default serializer logged
`req.url` verbatim — redaction paths alone could not keep a
signature out), `referer`/`referrer` headers are redacted, and
`*.signedUrl` / `*.signature` joined the redaction paths.

### 2.3 Audit ownership

`trg_audit_riders_u` fires on the KYC flip (and on commission/
bonus changes) as `riders.update` with the full row diff and
identity columns redacted, so — §3 rule 8, the `store.approve`
pairing — the API writes only the decision record the trigger
cannot carry: `rider.kyc_approve` / `rider.kyc_reject` (entity
`rider`, from/to status, reason, availability before/after on
reject). Per-document review writes `rider.document_review`
(`rider_documents` has no trigger; when it also resets the
profile, the trigger's `riders.update` beside it carries that
diff). Commission edits write no API row at all — the trigger
already carries old/new values and there is no reason to record
(the store commission precedent); a same-value edit writes
nothing. No payload carries an identity number (not even
masked), a file key or a signed URL. E2E counts the rows.

### 2.4 Tests and verification

New: `admin-riders.rules.test.ts` (5: transition table,
required-document verdicts), `admin-riders.service.test.ts`
(12: non-admin/404, masked-or-null, signed URLs on detail only,
approve + audit, missing/rejected 422s, lapsed licence,
same-state 409s, reject forcing offline, document review +
profile reset, commission with no API audit row), storage
adapter signed-URL tests (mint/verify, expiry, tamper of
signature/actor/expiry/key, TTL and public-purpose refusal, S3
stub), uploads signed-file tests (genuine grant audited under
the minting admin; bad grants one 404), logger query-stripping
test, audit catalog entries, role-matrix entries, shared
dispatch count 155 → 162, and
`test/admin-riders.e2e.test.ts` (8 tests: queue listing/filters
and non-admin 403, missing-document 422 + gate refusal, signed
URL fetch/tamper/expiry/audit, per-document review blocking
approval, commission bounds + profile reflection + trigger-only
audit, approve passing `requireKycApproved` and the DB online
check then reject forcing offline with the reason on
`GET /me/rider`, document un-approve resetting the profile,
seeded dummy-ciphertext rider reading masked-null). No new
DB-error prose: the decision paths pre-check state under the
row lock, and the existing `chk_online_requires_kyc` →
`KYC_REQUIRED` mapping (§1.5) is the backstop.

Verification, exact results: lint 6/6 packages, typecheck 6/6,
`format:check` clean, API tests 2731 passed / 19 skipped (185
files; the Redis contract), API e2e 1131 passed (45 files),
shared 85 passed, `shared:check-i18n` 77 codes en+ne,
`openapi:check` and `check:api-types` clean (117 paths, 162
operations). The test database was recreated
(`pnpm db:test-create`) before the API and e2e gates: the
accumulated rows from earlier runs had pushed the categories
suite past its 100-row page, an unrelated pre-existing
fragility. No migration, so no `db:verify`.

---

## 3. T6.03 — Availability + location

No migration: `riders.status` (`offline`/`online`/`busy`),
`current_location`, `location_updated_at` and the partitioned
`rider_location_history` already carry everything. Three
operations in the riders module, rider-role only:
`POST /me/rider/online`, `POST /me/rider/offline`,
`POST /me/rider/location`. Two new error codes (79 codes):
`RIDER_BUSY` (409) and `LOCATION_REQUIRED` (422), en+ne.
OpenAPI regenerated (120 paths, 165 operations) with the shared
client; role matrix gained the three answers (not-onboarded
online/offline 404, empty ping 422). Rate limits
`riderAvailabilityMutations` 60/15 min and `riderLocationPings`
120/min per user (§3.4). CSRF on every mutation. Coordinates
keep the module's `latitude`/`longitude` wire names (the
addresses/stores/onboarding format — one format per fact),
Nepal-bounds validated, stored longitude-first.

### 3.1 Online: KYC + a fresh pin, body pin wins

Online requires approved KYC and a _current_ location. The body
may carry the pin (`{latitude, longitude}`, pair-validated) —
the mobile flow is one tap, one GPS fix, one call — and it is
recorded exactly like a ping before the status flips, so
`chk_online_has_location`/`chk_online_requires_kyc` only see the
final state. Without a body pin, the last ping must be within
**5 minutes** (`ONLINE_LOCATION_MAX_AGE_MINUTES`), else 422
`LOCATION_REQUIRED` with `maxLocationAgeMinutes` in params:
dispatch (T6.04) ranks by `current_location`, and a pin from
yesterday would offer work to a rider nowhere near it; five
minutes absorbs ping-then-pocket-the-phone without going stale.
Not onboarded is 404 (the profile does not exist — deliberately
not the KYC helper's `not_onboarded` 403, so the client routes
to onboarding, not to a KYC-pending screen); pending/rejected/
expired KYC is 403 `KYC_REQUIRED` with `kycStatus` in params.
An approved rider whose licence date has already passed is the
same 403 (`kycStatus: 'expired'`) even before the nightly job
flips the row (§3.3) — the daily cadence bounds how long the row
says `approved`, not whether the rider can work. Already-online
is an idempotent success (a body pin still records); `busy`
refuses 409 `RIDER_BUSY`, because flipping busy back to online
would invite dispatch mid-delivery.

### 3.2 Offline: busy refuses, open offers cancel

Offline refuses 409 `RIDER_BUSY` when the rider is `busy`
**or** holds an order in `rider_assigned`/`picked_up` (directly
or via an accepted assignment on such an order — the order
status is the judge, since an accepted assignment row outlives
its delivery). Either signal refuses, so an inconsistent row
cannot be walked away from mid-delivery; finishing or dropping
(T6.06) is the way out. Open (`offered`) assignments cancel in
the same transaction: they were offered because the rider was
online, and the accept trigger does not re-check availability —
leaving them open would let an offline rider accept into an
assigned order the `busy` flip then cannot mark. Already-offline
is an idempotent success, and offline is never KYC-gated (a
revoked rider is already forced offline by that path; trapping
anyone else online helps nobody).

### 3.3 Location pings: approved only, DB-throttled history

A ping requires approved KYC in any availability — offline
pinging is allowed (pre-online positioning, so the online call
that follows needs no body), busy pinging is the delivery
trail, and a pending/rejected rider's precise location is never
collected at all. One exception: a rider the licence job
expired mid-delivery (forced offline, order still in hand)
keeps pinging until the delivery ends, so customer tracking
(T6.07) does not go dark on an order already moving; they still
cannot go online or take new work.

Every ping updates `current_location`/`location_updated_at`;
`rider_location_history` appends at most once per **30
seconds**, judged in one SQL statement against the last retained
row under the rider row lock (concurrent pings serialise, so the
throttle cannot race) — never trusted to the client. The answer
carries `historyAppended` and `nextHistoryAt` so the client can
pace without guessing; early pings are never refused, they just
do not append. The table is month-partitioned with a DEFAULT
partition (verified live: current + two months + default exist,
default empty), so a month the owner-role partition cron missed
lands rows in `rider_location_history_default` instead of
failing the ping — sticky, per `docs/ops-jobs.md`, but silent
and slow-growing at one row per rider per 30 s. The API inserts
as `app_backend` (INSERT grant verified; no DDL, no owner
switch, no definer function). `app_backend` also holds
UPDATE/DELETE grants on the table — the append-only trigger is
what enforces retention, as the schema intended; revoking the
grants to match the ledger pattern is a hardening migration for
a later task, not a silent change here. Pings are **never
audited and never logged** (volume and privacy; logger redaction
gained `latitude`/`longitude` in bodies and nested shapes) —
history is the record, and it is the rider's own pin that the
responses return.

### 3.4 Licence-expiry job, audit ownership, rate limits

`rider-licence-expiry`, daily, in `maintenance-jobs.ts` (null
actor, `docs/ops-jobs.md` updated): `approved` riders whose
`license_expiry` is on/before today (Asia/Kathmandu — the same
line onboarding and approval draw, where expiry today is
already unusable) flip to `offline` + `kyc_status='expired'` in
one statement, the licence document to `expired` beside it (the
`expired` document status T6.02 reserved for this job). Only
approved riders flip: pending stays in the review queue (where
approval refuses a lapsed licence), rejected keeps its reason,
already-expired matches nothing — which is also the
idempotence. A busy rider is forced offline too (an expired
licence cannot legally ride, and `busy` + `expired` would
violate `chk_online_requires_kyc`); their order stays assigned
and the §3.3 ping exception covers the trail. Renewal is a
licence-date PATCH, which re-pends KYC (§1.2). Non-zero runs log
at `warn`.

Audit (§3 rule 8): `trg_audit_riders_u` does not watch
`status`, so the API owns `rider.online` / `rider.offline`
(entity `rider`, from/to status, cancelled-offer count on
offline — never coordinates). The job's KYC flip is
trigger-snapshotted as `riders.update`, so the API writes the
cause beside it: `rider.license_expired` (actor null, expiry
date, availability/KYC before/after, document flag) — the
`rider.kyc_reject` pairing. Idempotent repeats write nothing.
`chk_online_has_location` now maps to `LOCATION_REQUIRED` in
`db-error-mapper.ts` (was generic `VALIDATION_ERROR`): the
service pre-check answers that code first, and the DB backstop
must answer the same.

Rate limits: availability toggles share 60/15 min per user (a
handful per shift; absorbs flaky-network retries, bounds
flapping). Pings get 120/min per user — the client pings every
5–15 s while online/busy (4–12/min), so 120 is 2/s sustained,
an order of magnitude of headroom for GPS burst retries while
capping a stuck loop; retained history is throttled in the DB
regardless, so the bucket bounds current-pin writes, not rows.

### 3.5 Tests and verification

New: rules tests (freshness boundary incl. clock skew,
licence-expiry line), service tests (3: online gates/audit/
idempotence/lapsed licence, offline busy/active/offers/
idempotence, ping gates incl. expired-with-delivery and
never-audited), job tests (2: Kathmandu boundary, audit shape,
no-op rerun; definitions now nine jobs), logger coordinate
redaction, audit catalog entries, role-matrix entries, shared
dispatch count 162 → 165, mapper constraint remapped, and
`test/rider-availability.e2e.test.ts` (4 tests: non-rider 403 /
not-onboarded 404 / pending 403 with nothing collected,
fresh-pin gate + offline ping + two pings one history row with
the pin still moving + online/offline audit without coordinates

- online-with-body-pin, busy refusing both flips while pinging,
  licence job forcing offline/expired with document and audit
  then rerun no-op and gates answering expired).

Verification, exact results: lint 6/6 packages, typecheck 6/6,
`format:check` clean, API tests 2761 passed / 19 skipped (186
files; the Redis contract), API e2e 1153 passed (46 files),
shared 85 passed, `shared:check-i18n` 79 codes en+ne,
`openapi:check` and `check:api-types` clean (120 paths, 165
operations). The test database was recreated
(`pnpm db:test-create`) before the API and e2e gates, as in
T6.02. No migration, so no `db:verify`.

---

## 4. T6.04 — Dispatch (push model)

Migration `0012_dispatch.sql`: seeds `dispatch_radius_m` at
5000 (the `available_orders_for_rider` default, so push and
the T6.05 pull listing cover the same ground) with the 0007
`ON CONFLICT DO NOTHING` pattern, and adds the partial
`idx_assign_offered_expiry` for the expiry scan. Nothing else
needed schema: `rider_assignments`, `guard_rider_assignment`
and `apply_assignment_accept` already do the atomic work, and
`app_backend` already holds the assignment writes (verified by
the hardening suite and by every e2e below running as that
role). `src/modules/riders/dispatch.*` (rules, repository,
service) plus an admin controller; four operations:
`GET /me/rider/assignments`,
`POST /me/rider/assignments/:id/accept|reject`,
`POST /admin/orders/:id/assign` (201). Two new error codes
(81 codes): `ASSIGNMENT_NOT_AVAILABLE` and `RIDER_OFFLINE`
(both 409, en+ne). OpenAPI regenerated (124 paths, 169
operations) with the shared client; role matrix gained the
four answers (not-onboarded list/accept/reject 404, empty
assign body 422). Rate limits `riderAssignmentReads` 120/min,
`riderAssignmentMutations` 60/15 min and
`adminDispatchMutations` 60/15 min per user. CSRF on every
mutation.

Schema ground truth first: the insert guard demands a
`ready_for_pickup` order with no rider and a KYC-approved,
`online` rider; the update guard refuses terminal rows and an
accept past `expires_at` (`the offer has expired`), and stamps
`responded_at`; the accept trigger assigns the order
(`rider_assigned`), busies the rider and cancels the other
open offers, raising `order % is no longer available` when the
order was already taken. `uq_one_accepted_rider` and
`uq_one_open_offer` are the partial uniques behind both. The
fee estimate is the delivery snapshot's formula verbatim —
`round(delivery_fee * rider_commission_rate / 100, 2) +
per_delivery_bonus` on the gross fee, the
`available_orders_for_rider` expression — so estimate and
eventual `rider_fee` cannot drift unless the rate is edited
in between. There is no audit trigger on
`rider_assignments`.

### 4.1 Synchronous dispatch, candidates, caps

Dispatch is **synchronous in the ready transaction**: the
store `ready` transition inserts the offers after the status
flip, before commit, so a ready order and its offers exist
together or not at all — no outbox, no undispatched window.
Finding no rider is not an error; the order waits. Push
notification is Phase 7, so offers are pull-read: the rider
client polls `GET /me/rider/assignments` while online (the
120/min bucket is sized for a 5-second poll with headroom).
The `assignment.offer` audit actor is the store user whose
transition caused the dispatch, and the transaction's
`app.user_id` is likewise theirs, so status history and offers
name the same actor; reject re-dispatch audits under the
rejecting rider, expiry under null.

Candidates, nearest first (`ST_DWithin` on geography, served
by `idx_riders_online_location`), locked `FOR UPDATE` so an
offline/KYC flip cannot race the insert guard — it waits,
then cancels the offer it finds: KYC-approved, licence
unexpired (the T6.03 line), `online`, pin at most **5 minutes**
old (the going-online freshness bound; T6.10 forces offline
at ten), within `dispatch_radius_m` of the store, carrying no
active delivery (the `busy` status is the judge, the order
check is the belt), and **never previously assigned this
order in any status** — a rider who rejected, let lapse or
was cancelled is not re-asked, which is what bounds the loop.
The radius setting is judged on every dispatch (integer
100–50000, else the seeded 5000; the order-expiry pattern).

Caps: **5 open offers** per order, **15 total** (three full
rounds), each living **30 seconds** (`expires_at` computed
from the DB clock, the clock the guard compares accepts
against). Reject and expiry top the open round back up to
five from the next-nearest riders. A spent order is not
re-offered: it stays `ready_for_pickup` for the admin assign,
the T6.05 pull listing and the T6.10 stale-ready alert. The
T6.06 drop path will reuse `offerReadyOrder`; the rider who
dropped is excluded by the prior-assignment rule (their
accepted row is cancelled by the drop trigger), and only an
admin assign can put them back on it.

### 4.2 The accept race: lock order, one code

Every dispatch writer locks in one order — **order row, then
assignment row, then rider rows** — so the accept race
serialises on the order instead of deadlocking on each
other's assignments: the loser blocks on the order lock, then
re-reads its offer as `cancelled` (the winner's trigger
cancelled it) and answers 409 `ASSIGNMENT_NOT_AVAILABLE` with
status params. The same code answers an expired offer
(`reason: 'expired'`, judged by the DB clock), a decided
offer and an already-taken order; the client just drops the
card. `withTx` retries (2) cover the residual deadlock
against an offline flip cancelling the offer mid-accept; the
re-run re-judges and answers the decided state. The DB prose
and uniques map to the same code as backstops (§4.4).
Availability is re-judged at accept — KYC revoked or licence
lapsed since the offer is 403 `KYC_REQUIRED`, offline/busy is
the 409 — with the order-transition KYC gate behind it.
Re-accepting your own live assignment and re-rejecting your
own rejection are idempotent successes with no second audit
row (client retries); another rider's assignment is the 404.

### 4.3 Reject, expiry job, admin assign

Reject flips and **re-dispatches in the same transaction**,
so the order never waits for the job because one rider said
no. The `assignment-expiry` job runs **every 15 seconds**
(first run 15 s after boot; BullMQ repeat and the in-process
timer both take the interval as-is, so no granularity caveat)
and re-judges per order in its own null-actor transaction
under the order lock — at most 100 orders a run, one poisoned
order counts `failed` and retries next run, a rerun flips
nothing the first took. Stale offers on a since-cancelled
order flip to `expired` too (cleanup); the offer list and
accept already refuse such orders, so no cancel-path hook was
needed. `docs/ops-jobs.md` updated; definitions now ten jobs.

Admin manual assign creates an already-`accepted` assignment
through the same guards, with **no availability override**:
the insert guard requires KYC-approved and `online`, and
weakening it would let an order land on a rider who is not
working. Pending/rejected/expired KYC is 403 `KYC_REQUIRED`,
`busy` is 409 `RIDER_BUSY`, `offline` is the new 409
`RIDER_OFFLINE` — the rider goes online, then the assign
lands atomically (order assigned, rider busy, open offers
cancelled, all the trigger's). What an admin _can_ override
is the offer history: a rider who rejected or let lapse this
order, and an order past the fifteen-offer cap, are both
assignable — that is the fallback's point. A non-ready order
is 409 `INVALID_ORDER_STATE`.

### 4.4 Privacy, audit ownership, error mapping (G3)

An open offer carries the store (public in discovery),
pickup distance, the store-to-customer delivery distance,
fee estimate, order total, payment method and item count —
**no customer name, phone, address text or drop pin** before
acceptance; the repository never selects them, so they cannot
leak through a rendering mistake. Post-accept details are
T6.06's (phone masked until pickup). The list is capped at
50, soonest to expire first; offers live 30 seconds, so no
cursor is warranted.

Audit (§3 rule 8): no DB trigger watches
`rider_assignments`, so the API owns all four events —
`assignment.offer/accept/reject/expire`, entity `assignment`
— with ids, order number, store and the dispatch cause
(`via: ready|reject_redispatch|expiry_redispatch|
rider_accept|admin_manual`); never a location, distance,
phone or address. An admin assign writes only the accept row
(the row is created accepted; there was no offer). Offers
cancelled as a side effect — winner accepted, rider went
offline — write no row of their own; the accept/offline row
is their record.

`db-error-mapper.ts` gained the assignment prose, one unit
test per message: `order % is not waiting for a rider`,
`order % is no longer available`, `the offer has expired`,
`assignment is already %` and `an accepted assignment can
only be cancelled` → `ASSIGNMENT_NOT_AVAILABLE`, as do
`uq_one_accepted_rider`/`uq_one_open_offer` (placed ahead of
the generic offer row, which would otherwise answer
`COUPON_INVALID` for the open-offer unique). The service
pre-checks every one under the locks and answers with params
first; these are the race backstops, above all the accept
loser's. The guard's conflated `rider is not available (must
be KYC-approved and online)` keeps its T6.01 `KYC_REQUIRED`
mapping; the service pre-checks distinguish KYC, offline and
busy before it can fire.

### 4.5 Tests and verification

New: `dispatch.rules.test.ts` (4: radius bounds/fallback,
offer caps), `dispatch.service.test.ts` (16: offer audit
actor/via and no distance in the payload, malformed-radius
fallback, decided/spent orders offering nothing, list privacy
shape, accept + audit, race-loser/expired/taken one 409,
idempotent re-accept, KYC-revoked/offline accept gates,
foreign-assignment 404, reject re-dispatch, idempotent
re-reject, admin assign + audit, the three no-override
refusals, non-ready/non-admin refusals, expiry flip/audit/
re-offer with a poisoned order isolated, rerun no-op),
mapper prose/constraints (1 test, 7 messages + 2 uniques),
audit catalog entries, role-matrix entries, shared dispatch
count 165 → 169, store-orders harness asserting ready
dispatches after the transition with the store caller as
actor, job definitions now ten, `db/tests/0012_dispatch.test.sql`
(5: seed bounds, re-seed keeps a tuned radius, partial index,
guard triggers armed, both uniques), and
`test/dispatch.e2e.test.ts` (5 tests, Kathmandu fixtures so
other suites' Dhangadhi riders cannot become candidates:
nearest-eligible-only offers with offline/pending/busy/far/
stale excluded, 30-second TTL and offer audit actor asserted
in the DB, fee estimate at the rider's rate, payload without
customer phone/name; concurrent accepts — one 200, loser 409
`ASSIGNMENT_NOT_AVAILABLE`, order assigned once, winner busy,
one accept audit row, winner retry idempotent; five-offer cap,
reject re-dispatching to the sixth rider, rejecting everyone
leaving the order ready with six rejected rows and no loop;
expired offer unlisted and un-acceptable, expiry job flipping
and re-offering to the next two riders with null-actor expire
audits, rerun a no-op for the order; admin assign refusing
pending/offline/busy distinctly, then assigning atomically
with the `admin_manual` audit, and refusing a decided order).

Verification, exact results: lint 6/6 packages, typecheck
6/6, `format:check` clean, API tests 2811 passed / 19 skipped
(189 files: unit 1490/19 skipped in 126, integration 139 in
16, e2e 1182 in 47), shared 85 passed, `shared:check-i18n`
81 codes en+ne, `openapi:check` and `check:api-types` clean
(124 paths, 169 operations), `db:verify` clean (12
migrations, SQL suites 300 passed / 0 failed, hardening 44,
concurrency 13 — including the DB-level two-riders-accept
race). The test database was recreated (`pnpm db:test-create`)
before the e2e gate, as in T6.02/T6.03.

---

## 5. T6.05 — Rider pull listing

No migration, no new error codes (still 81), no new audit
action: the schema already carries the pull model —
`available_orders_for_rider(p_rider, p_radius_m)` (ready,
unassigned, KYC-approved + `online` rider with a pin, within
radius, nearest first, fee estimate
`round(delivery_fee * rider_commission_rate / 100, 2) +
per_delivery_bonus`), `app_backend` already holds EXECUTE
(0004, hardening-checked), and the assignment guards/triggers
do the claim's atomic work. Two operations in the dispatch
module: `GET /me/rider/available-orders?radiusM` and
`POST /me/rider/available-orders/:orderId/claim` (201).
OpenAPI regenerated (126 paths, 171 operations) with the
shared client; role matrix gained the two answers
(not-onboarded list/claim 404). Rate limits
`riderAvailableOrderReads` 120/min and
`riderAvailableOrderClaims` 60/15 min per user. CSRF on the
claim.

The listing is the DB function joined only for what it does
not return — store address/pin, item count, `ready_at` and a
server-judged `readyAgeSeconds` — so the ready/unassigned/
radius judgement and the fee formula live in one place and
push/pull cannot drift. The payload is the offer's privacy
shape minus the offer identity: store, pickup and delivery
distances, fee estimate, order total, payment method, item
count, ready age; no customer name, phone, address or drop
pin is selected. `radiusM` is an integer 100–50000 (the
`dispatch_radius_m` setting bounds; outside is 422, never a
silent clamp), defaults to the setting judged exactly as
dispatch judges it (malformed → 5000), and the answer echoes
the effective `radiusM`. The list is capped at 50 nearest
first with no cursor: a geo list re-ranks on every ping and
claim, so a keyset cursor over distance would page a set
that no longer exists; claiming re-lists the rest.

### 5.1 The pull gate: errors, not an empty list

Listing is a work queue, not a browse, so eligibility — the
dispatch candidate rule (§4.1) — is answered as the distinct
errors the rest of the module already uses, in the order a
client can act on them: not onboarded 404; KYC
pending/rejected/expired or licence lapsed 403
`KYC_REQUIRED`; `busy` or carrying an active delivery (the
§3.2 belt) 409 `RIDER_BUSY`; `offline` 409 `RIDER_OFFLINE`;
no pin or a pin older than the 5-minute dispatch freshness
bound 422 `LOCATION_REQUIRED` with `maxLocationAgeMinutes`.
An empty list therefore only ever means "no ready work in
radius" — an offline rider told "empty" would wait for work
that can never be offered, and the DB function returning
zero rows for them is a judgement, not an explanation. The
claim runs the identical gate. Freshness is policy the
function does not judge (it checks a pin exists); both
candidate selection and pull read
`DISPATCH_LOCATION_MAX_AGE_MINUTES`, so the bound cannot
split.

### 5.2 Claim: create + accept in one transaction

The claim locks in the dispatch order — order row, then the
caller's live assignment, then the rider row — so claim vs
claim and claim vs accept serialise on the order: one
winner, the rest 409 `ASSIGNMENT_NOT_AVAILABLE` (taken and
non-ready orders answer the same code with `orderStatus`;
a missing or malformed order id is 404). The winning path
is the admin-assign statement, `insertAccepted`: the insert
guard judges ready/KYC/online, the accept trigger assigns
the order, busies the rider and cancels the other open
offers, all in the claim transaction. Two refinements:
claiming an order the caller already holds an open,
unexpired offer on **accepts that offer** (same assignment
row, `oldData: offered`) instead of inserting beside it,
and re-claiming your own live assignment is an idempotent
201 with no second audit row (the accept-retry rule). The
pickup must lie within the listing's outer bound (50 km of
the fresh pin), else `ASSIGNMENT_NOT_AVAILABLE` with
`reason: 'out_of_range'` — every listed order is claimable
(the query caps at that bound), but an order id learned
elsewhere cannot be claimed from across the country.

Audit: `assignment.accept` reused with `via: 'rider_claim'`
— push accept, pull claim and admin assign are one event
told apart by cause, so no `assignment.claim` catalog entry;
ids, order number and store only, never a distance or
location. The DB prose/unique backstops already map to
`ASSIGNMENT_NOT_AVAILABLE` (§4.4); the service pre-checks
under the locks answer first.

### 5.3 Offered-to-me excluded; rejected reclaimable

Orders already offered to the caller (open, unexpired) are
**excluded** from the listing: they sit on the assignments
list with a countdown, and presenting one job on two
surfaces invites a double-tap race between them — the claim
still accepts that offer if the client calls it anyway
(§5.2), so nothing is unclaimable. A prior **rejected,
expired or cancelled** assignment does not exclude and does
not bar the claim. That asymmetry with push is deliberate:
the never-re-ask rule (§4.1) bounds the push loop — the
system must not nag — while pull is rider-initiated, so a
change of mind costs no loop and rescues exactly the spent
orders §4.1 leaves waiting for this listing. Admin assign
already overrides the same history; pull gives the rider
the same override over their own earlier no. One revisit
is owed at T6.06: a rider who _dropped_ an order (accepted
row cancelled by the drop) is indistinguishable in
`rider_assignments` from a cancelled offer, so pull can
currently re-claim a dropped order; the drop task decides
whether that needs a cooldown.

### 5.4 Tests and verification

New: `dispatch.rules.test.ts` pull bounds (1), service
tests (7: radius default/override and privacy shape, the
five gate errors on list and claim, claim insert + audit,
claim-accepts-own-offer, idempotent re-claim,
taken/non-ready/out-of-range one 409), role-matrix entries,
shared dispatch count 169 → 171, and
`test/available-orders.e2e.test.ts` (5 tests, Pokhara
fixtures so other suites' riders cannot become candidates,
riders held offline while orders ready so pull is the only
surface: nearest-first across two stores with non-ready,
tight-radius and offered-to-me exclusions, invalid radii
422, fee estimate equal to the snapshot formula judged in
SQL, payload without customer phone/name; claim assigning
atomically with the holder's offer cancelled, rider busy,
one `rider_claim` audit, assigned order unlisted, taken and
non-ready claims 409, missing 404, retry idempotent, busy
second claim `RIDER_BUSY`; concurrent claims — one 201,
loser 409 `ASSIGNMENT_NOT_AVAILABLE`, one accepted row, one
audit; offline/pending/busy/stale gates distinct on list
and claim with nothing written, not-onboarded 404, customer
403, anonymous 401; rejected order re-listed and reclaimed
as a new assignment, open-offer claim accepting that same
assignment).

Verification, exact results: lint 6/6 packages, typecheck
6/6, `format:check` clean, API tests 2836 passed / 19
skipped (190 files), API e2e 1199 passed (48 files), shared
85 passed, `shared:check-i18n` 81 codes en+ne,
`openapi:check` and `check:api-types` clean (126 paths, 171
operations). No migration, so no `db:verify`. The test
database was recreated (`pnpm db:test-create`) before the
API and e2e gates, as in T6.02–T6.04.

---

## 6. T6.06 — Delivery execution

Migration `0013_delivery_execution.sql` (the §5.3 revisit made
it necessary, §6.4): `rider_assignments.cancel_reason`,
`orders.delivery_code_attempts` and the failed-delivery report
triple on `orders`. Seven operations:
`GET /me/rider/orders/current`,
`POST /me/rider/orders/:id/picked-up|verify-code|delivered|drop|failed`
(rider only) and
`POST /stores/:id/orders/:orderId/failed-delivery/confirm`
(admin/owner/staff, manager-level in the service). Two new
error codes (83 codes): `DELIVERY_CODE_NOT_VERIFIED` (409) and
`DELIVERY_CODE_LOCKED` (429), en+ne; `DELIVERY_CODE_INVALID`
(422) already existed and is now spent. OpenAPI regenerated
(133 paths, 178 operations) with the shared client; role
matrix gained the seven answers (not-onboarded
current/picked-up/delivered/drop 404, empty verify/failed
bodies 422, dummy-store confirm 404). Rate limits
`riderCurrentOrderReads` 120/min, `riderDeliveryMutations`
60/15 min, `riderDeliveryCodeVerify` 20/15 min per user plus
the service-enforced per-order+rider bucket (§6.2); the
confirm reuses `storeOrderMutations`. CSRF on every mutation.

Schema ground truth first: there is **no `delivery_failed`
status** — `picked_up -> cancelled` is the failed delivery
(the transition table's own comment), and no status was
invented. `enforce_order_transition` already judges
`rider_assigned -> picked_up -> delivered`, the drop back to
`ready_for_pickup` (clearing `rider_id`), refuses delivery
before `delivery_verified_at` when a code hash exists, and
stamps `picked_up_at`/`delivered_at`; `order_status_effects`
writes the earning (`base_fee = rider_fee`, unique per order),
the paid COD payment (`collected_by_rider`, only when total

> 0 and no paid COD row exists), `total_deliveries`, the
> prepaid refund + coupon release on cancel, and frees a `busy`
> rider back to `online` on delivered/cancelled/drop — but only
> from `busy`, so a rider forced offline mid-delivery (KYC
> revoked, licence expired) stays offline after finishing, which
> is the decision: finishing a delivery does not undo a
> revocation. The drop trigger cancels the accepted assignment;
> the cancel trigger does not, so the confirm cancels it itself.
> Stock is not restored by a post-pickup cancel: the reservation
> became a sale at `ready`, and packed perishables with the
> rider are the store's manual reconciliation, not a ledger
> fiction. `v_rider_cod_daily` reads the COD payment the trigger
> wrote; nothing here duplicates a DB effect.

### 6.1 Current order, pickup, ownership

`GET …/current` answers the one active delivery
(`rider_assigned`/`picked_up`, oldest first — the busy
invariant admits one) or 404: not-onboarded and no-active are
the same `NOT_FOUND` family the profile read uses, with
`entity: 'current order'` in params. The shape is the privacy
policy: pickup store (phone included — public in discovery),
drop address/pin/instructions and the customer's **first name
only** from assignment, phone **masked**
(`+977********678`, `customerPhoneMasked: true`) until pickup
and full after, items summary (snapshot names both languages,
ordered + fulfilled quantities), payment method/status, total,
`codAmountToCollect` (the total for COD, `"0.00"` prepaid —
the client never derives it), and the fee estimate in the
snapshot formula. The delivery code is in no shape; only its
HMAC exists. Every rider verb judges ownership under the
order row lock (order -> assignment -> rider, the dispatch
lock order): another rider's order is the missing-order 404.
No KYC/online gate on any delivery verb — a rider forced
offline mid-delivery must still finish, drop or report the
order in hand (the T6.03 ping exception's reasoning). Pickup
is idempotent while `picked_up`; delivered is idempotent once
delivered; both answer the same shape with no second audit
row. Logger redaction gained `*.customerPhone` /
`*.recipientPhone`; `req.body.code` was already redacted.

### 6.2 Verify-code: after pickup, DB attempts, lockout

Verify is **only after pickup** (`rider_assigned` is 409
`INVALID_ORDER_STATE`): the code is judged at the door, and
letting a rider verify from the store would spend attempts —
and prove possession of the code — before the goods move.
Re-verifying an already-verified order is an idempotent
success that spends no bucket and checks no code: the state
is already achieved, and erroring a retrying client for a
mistyped repeat would be noise. A codeless legacy/seed order
(`delivery_code_hash IS NULL`) refuses verify with
`reason: 'no_delivery_code'` and delivers without
verification, exactly as the DB guard judges it.

The comparison recomputes phase4-notes §7.2 verbatim —
`HMAC(HMAC_KEY, "delivery-code|<orderId>|<code>")` hex via the
placement `deliveryCodeHash` helper — constant-time
(`timingSafeEqualHex`). Threat model: 4 digits is 10,000
values, and the guessing surface is narrow (own order, picked
up), but the rate bucket is cache-backed and deliberately
fail-open, so the lockout authority is the database:
`delivery_code_attempts` (0013) increments in the transaction
that audits the failed attempt, and that transaction **commits
before** `DELIVERY_CODE_INVALID` answers (params carry
`attemptsRemaining`) — a rolled-back counter would be no
counter. Ten wrong codes lock verification for the order's
life (`DELIVERY_CODE_LOCKED`, even for the correct code; a
0.1% guessing bound per order), with the per-order+rider
bucket (5 per 15 minutes, service-enforced where the order id
is known, the `consolePasswordChange` pattern) and the route
bucket (20/15 min per user) slowing tries in front of it.
There is no unlock verb a guessed session could call: the
exit is the failed-delivery report + confirm, where a human
decides. Delivering unverified is the new 409
`DELIVERY_CODE_NOT_VERIFIED`, and the trigger's `handover code
has not been verified` prose was remapped from
`DELIVERY_CODE_INVALID` to the same code (the mapper test
pins the rename).

### 6.3 Drop, failed report, confirm

Drop is **before pickup only** (after pickup:
`INVALID_ORDER_STATE` with `reason: 'drop_after_pickup'` — the
goods are with the rider, so the exit is the failed-delivery
path). The transition's trigger cancels the accepted
assignment and frees the rider; the service then stamps
`cancel_reason = 'rider_drop'` on that cancelled row (after
the flip, so the 0013 CHECK — reason only on cancelled rows —
holds at every instant) and re-dispatches synchronously via
`offerReadyOrder` with `via: 'drop_redispatch'`. The dropper
is excluded by the never-re-ask rule; the offer caps still
apply (the accepted row counts toward the fifteen), so a
much-offered order may wait for pull/admin instead of
re-offering — the loop bound working as designed. A drop
retry while the order still waits is idempotent
(`reofferedCount: 0`); once another rider holds it, it is the
ownership 404. The optional drop reason is audit-only.

Failed delivery is report + confirm, per the roadmap's
admin/store confirm policy. The rider reports after pickup
with a required reason; the order **stays `picked_up`** with
the report triple stamped (0013, all-or-none CHECK, partial
index for the pending-confirm scan) and the current-order
read carries the pending report. Reporting again updates the
reason and re-audits. The confirm sits on the store-orders
surface (`/stores/:id/orders/:orderId/failed-delivery/confirm`)
so admin, owner and manager share one route and the
store-access judgement is the existing one: plain staff are
the reject-level 403 (cancelling revenue is a decision, like
reject), a cross-store probe is the ownership 404, and an
admin uses the store id they already have from the order.
Confirming with no report is 409
(`reason: 'delivery_failure_not_reported'`); the optional
confirm reason replaces the report reason as the
customer-visible `cancellation_reason`. The cancel's DB
effects queue the prepaid refund (read back as
`refundQueuedAmount`, null for COD) and free the rider; the
service cancels the accepted assignment with
`cancel_reason = 'delivery_failed'`. A repeat confirm answers
the same cancellation, one refund, no second audit row.

### 6.4 The T6.05 revisit: dropped orders stay dropped

§5.3 owed this: a dropped order's cancelled accepted row was
indistinguishable from a cancelled offer, so pull could hand
it straight back. `cancel_reason` (0013) is the distinction —
`'rider_drop'` / `'delivery_failed'` for the two API-driven
cancellations of an accepted assignment, NULL for every
trigger-side cancellation (winner accepted, rider went
offline). The pull listing now excludes orders the caller
dropped, and the claim refuses them with
`ASSIGNMENT_NOT_AVAILABLE` / `reason: 'previously_dropped'`,
so a learned order id cannot bypass the listing. The
exclusion lasts the order's life; an admin assign still
overrides it — a human putting the rider back on the job is
the fallback working, not a loop. Rejected/expired offers
remain reclaimable (§5.3 unchanged): a change of mind about
an offer never taken is not a dropped job.

### 6.5 Audit ownership, error mapping (G3)

`orders` has no audit trigger; `order_status_history` records
each transition with the `withTx` actor, and the API rows sit
beside it (the `order.ready` pairing): `order.pickup`,
`order.deliver` (money facts: payment method/status, total,
COD collected, rider fee), `order.drop` (reason, re-offered
count; the offers audit their own `assignment.offer` rows),
`order.delivery_code_verify` (success **and** failure —
`outcome` + attempt count, no history row exists for a
non-transition, so this is the only actor record and the
brute-force trail), `order.delivery_failure_report` and
`order.delivery_failure_confirm` (reporter, both reasons,
refund queued). Never the code (right or wrong), never the
phone; e2e asserts both absences. Idempotent retries write
nothing. `db-error-mapper.ts`: the handover prose remapped
(§6.2), the order CHECKs (`chk_rider_present`,
`chk_delivered_stamp`, `chk_reason_present`) →
`INVALID_ORDER_STATE`, and the 0013 CHECKs
(`chk_assignment_cancel_reason`, `chk_delivery_failure_report`,
`chk_delivery_code_attempts`) → `VALIDATION_ERROR`, one unit
test for the group.

### 6.6 Tests and verification

New: `delivery.rules.test.ts` (4: mask line, lockout bound,
first name, COD amount), `delivery.service.test.ts` (18:
masked/unmasked current + first-name/no-code shape, 404/403
gates, pickup + audit + idempotent repeat + foreign 404,
verify HMAC/audit-without-code, wrong-code attempt +
remaining, before-pickup/locked/rate-limited refusals,
idempotent re-verify, delivered money facts, unverified
refusal + idempotent repeat, codeless delivery, drop +
cancel-reason + re-dispatch + audit, drop-after-pickup +
idempotent retry, report, owner confirm + refund, admin
override reason, staff 403, cross-store 404, unreported
confirm, idempotent re-confirm), a dispatch claim test
(dropped order refused), mapper CHECK group, audit catalog
entries, role-matrix entries, shared dispatch count 171 →
178, `db/tests/0013_delivery_execution.test.sql` (7: columns,
CHECKs validated, partial index, triggers armed), and
`test/delivery-execution.e2e.test.ts` (4 tests, Butwal
fixtures: the full COD walk — masked current with no
phone/code leak, other-rider 404s on every verb, early
verify/deliver 409, pickup unmasking, unverified deliver 409
`DELIVERY_CODE_NOT_VERIFIED`, wrong code 422 with the DB
attempt counted, verify + idempotent re-verify, delivered
with paid COD payment collected by the rider, earning row,
`v_rider_cod_daily`, rider online, repeat delivered writing
no second payment/earning, audit actions with code/phone
absent; drop re-offering to the next rider with
`cancel_reason = 'rider_drop'`, pull exclusion and
`previously_dropped` claim refusal, next rider accepting;
wallet failed delivery — drop-after-pickup refusal,
unreported confirm 409, report staying `picked_up`, staff
confirm 403, owner confirm cancelling with the pending
refund, assignment `delivery_failed`, idempotent re-confirm;
wallet delivery with no COD payment duplicate, five wrong
codes then the bucket's 429, a spent attempt bound locking
the correct code, and the admin-confirm exit). One bug found
by the e2e and fixed: `cod_collected` rendered `"0"` for
prepaid (`COALESCE(SUM,0)::text`); the cast is now
`numeric(12,2)` so money is always two-decimal.

Verification, exact results: lint 6/6 packages, typecheck
6/6, `format:check` clean, API tests 2906 passed / 19
skipped (193 files; the Redis contract), API e2e 1245 passed
(49 files), shared 85 passed, `shared:check-i18n` 83 codes
en+ne, `openapi:check` and `check:api-types` clean (133
paths, 178 operations), `db:verify` clean (13 migrations, SQL
suites 307 passed / 0 failed, hardening 44, concurrency 13).
The test database was recreated (`pnpm db:test-create`)
before the API and e2e gates, as in T6.02–T6.05.

---

## 7. T6.07 — Customer live tracking read

No migration, no new error codes (83 codes): the schema already
carries the pins, stamps, `avg_prep_minutes` and rating columns.
One operation, customer only: `GET /me/orders/:id/tracking`
(`tracking.rules.ts` / `tracking.repository.ts` /
`tracking.service.ts` in the orders module, beside the detail
read it narrows). OpenAPI regenerated (134 paths, 179
operations) with the shared client; role matrix gained the
allowed-role answer (dummy order 404). Rate limit
`orderTracking` 120/min per user (§7.3). Read-only: no audit
row, no CSRF, nothing logged — the row carries pins, and pins
stay out of logs by construction (the request logger records
method, path and status only).

Schema ground truth first: `orders` stamps placed/accepted/
ready/picked-up/delivered/cancelled but has no preparing or
rider-assigned column — those two timeline stamps come from
`order_status_history` (first `preparing`, latest
`rider_assigned`); `chk_rider_present` guarantees a rider row
exists in the assigned/picked-up/delivered states;
`riders.current_location`/`location_updated_at` are the T6.03
pin pair (online requires a pin, so an assigned rider normally
has one — the shape still admits its absence); rating is
`rating_avg`/`rating_count`, maintained by the T5.08 review
trigger and rendered as the decimal string the rider profile
already uses. One statement reads everything, so status, pin
and distances are one snapshot — no read-only transaction,
because a single statement is already atomic and there is no
write for `READ ONLY` to forbid (the detail read's pool
pattern, minus its four-query skew). Distances are
parameterized `ST_Distance` on geography, whole metres, the
dispatch pattern; `app_backend` reads only.

### 7.1 The rider window: identity and pin only while active

The roadmap fixed the pin's window (`rider_assigned` /
`picked_up` only); the decision here is that the whole rider
card shares it. Before assignment there is no rider to name —
an open offer is not an assignment, and naming a rider who may
reject would mislead and expose. After delivery or
cancellation the customer's need ends, so `rider` is `null`
exactly as in `pending`: the pin does not freeze at the
doorstep for later polls, and a failed-delivery cancel does
not leave the rider's last position on the customer's screen.
Inside the window the card is first name (first token of
`users.full_name`, the T6.06 rule mirrored), vehicle type and
rating — never the phone (a personal number outlives the order
in a call log; the customer has the delivery code and the
store's number), never the full name, and **never the plate**:
a plate is a persistent identifier that lets one order's
customer recognise and follow the same rider on other days,
while first name + vehicle type + the live pin already
identify who is at the gate. A masked plate was considered and
rejected — the surviving fragment is still a cross-order
identifier and adds nothing at the gate. Home pin/address are
never selected.

Privacy is enforced twice: the repository `CASE`-gates the
rider name/vehicle/rating/pin and both pin-derived distances
on the two statuses, so outside the window the values are null
before they leave the database layer, and the service repeats
the gate when rendering. The full name is read only inside the
window and only to derive the first name; it is never returned
or logged. Store pin/name/phone and `avgPrepMinutes` are the
public storefront facts discovery already shows; the delivery
pin/address text are the customer's own placement snapshot.
Timeline stamps are facts, not identity: `riderAssignedAt`
survives delivery, but is nulled while `ready_for_pickup` so a
dropped order waiting for its next rider does not render the
previous assignment as a completed step (e2e proves the drop
clears card and stamp together).

### 7.2 Freshness and the ETA range

A pin older than **three minutes** (`locationUpdatedAt` +
`stale: true`) still renders as last-seen — where the rider
was is useful — but the ETA stops trusting it and answers
`null`. Three minutes is a dozen missed pings at the client's
cadence (the ping bucket admits 120/min, T6.03): a dead phone
or a killed app, not jitter; T6.10's ten-minute offline rule
is the coarser backstop. An untimestamped pin is stale by
definition. There is deliberately no pin-age or server-now
field: the body is the polling representation (§7.3), and a
ticking field would defeat every 304 between pings — the
client ages the pin from `locationUpdatedAt` if it wants to.

The ETA is a **range in five-minute buckets**
(`eta: { minMinutes, maxMinutes } | null`), never a point:
prep averages, straight-line distance and an assumed speed
cannot honestly support minute precision. Formula
(`estimateEta`, unit-pinned per status): travel is
`ST_Distance × 1.3` (road circuity) at an assumed urban speed
by vehicle (bicycle 12, electric_bike 18, scooter 22,
motorcycle 25 km/h; 20 before a rider is known). `pending` /
`accepted` add the store's full `avg_prep_minutes`;
`preparing` adds the remainder (average minus bench time from
the history stamp, floored at a quarter of the average, at
most five minutes — an order still packing past its average
is slower than average, so the conditional remainder is never
the seconds the subtraction leaves); `ready_for_pickup` adds a
ten-minute dispatch wait instead of prep, so the estimate does
not improve precisely when the wait becomes least predictable;
`rider_assigned` is rider→store + three-minute pickup buffer +
store→door (prep is done — assignment only happens from
ready); `picked_up` is rider→door. The point estimate floors
to five for `minMinutes` and widens one-sidedly
(`× 1.25 + 5`, ceiled to five) for `maxMinutes`, capped at 240. `null` when not estimable: terminal status, a rider leg
whose pin is missing or stale (no fallback to store-to-door
travel that ignores where the rider is), or a scheduled order
more than four hours out — a near schedule instead stretches
the estimate to `scheduledFor`, because delivery is wanted
then, not as soon as physics allows; once a rider is moving
the schedule no longer binds. Constants are policy in code,
not settings keys nobody would tune.

Replacement and cancelled orders are ordinary reads, never a
409: tracking is polled precisely to learn the status. A
replacement tracks like any order and is labelled
(`isReplacement` — the detail read does not expose the flag;
the tracking client is the one rendering "replacement on its
way"); cancelled/rejected answer timeline, `cancellationReason`
and null rider/ETA.

### 7.3 Polling: ADR 0022 unchanged, its own bucket

Tracking polls exactly like the detail (T4.10, ADR 0022):
weak `ETag` over the rendered representation,
`Cache-Control: private, no-cache`, `Vary: Authorization,
Cookie`, 304 with no body on a matching `If-None-Match`,
ownership judged before the tag (foreign/malformed/missing are
the one 404, tag or not; wrong role 403). No ADR amendment:
the representation hash already incorporates the pin and
`locationUpdatedAt`, so the tag moves with every rider ping,
flips once when the pin goes stale, and holds still between
pings — a 304 is the steady state of a fast poll, which is
what ADR 0022 reserved this stream for. `no-store` was
rejected for the same reason as on the detail: it would
forbid the client keeping the copy it revalidates.
`orderTracking` is its own 120/min per-user bucket rather
than sharing `orderReads`, so the tracking poll (suggested
every 5–10 s while a rider moves) never starves the
detail/list reads and a tracking loop cannot spend their
budget; 120/min is a poll every half second, far above the
cadence, still loop-bounding.

### 7.4 Tests and verification

New: `tracking.rules.test.ts` (15: visibility window, first
name, staleness boundary, travel/prep arithmetic, ETA per
status, terminal/stale-pin/schedule nulls, cap),
`tracking.service.test.ts` (7: pending shape, assigned card
with no surname in the body, stale pin flagged with null ETA,
pinless assignment, delivered/cancelled clearing, replacement
label, 404/403), role-matrix entry, and
`test/order-tracking.e2e.test.ts` (3 tests, Biratnagar
fixtures ~2 km store-to-door, `avg_prep_minutes` 20: pending →
preparing → ready with no rider/pin, exact ETA ranges
25–40/15–30, stamps filling, ETag 304, foreign-with-tag 404,
malformed/missing 404, wrong-role 403; assigned → ping moves
pin and tag → picked_up → aged pin stale with null ETA →
fresh again → delivered clears rider/ETA, with phone, plate
and surname absent from every body; drop clears card and
assignment stamp, cancelled answers its timeline).
Shared dispatch count 178 → 179.

Verification, exact results: lint 6/6 packages, typecheck
6/6, `format:check` clean, API tests 2937 passed / 19
skipped (196 files; the Redis contract), API e2e 1254 passed
(50 files), shared 85 passed, `shared:check-i18n` 83 codes
en+ne, `openapi:check` and `check:api-types` clean (134
paths, 179 operations). No migration, so no `db:verify` run.
The test database was recreated (`pnpm db:test-create`)
before the API and e2e gates, as in T6.02–T6.06.

---

## 8. T6.08 — Rider money

Migration `0014_rider_money.sql` (§8.1): the money machinery is
0001's, but idempotency, account-ref protection and the
remittance bound needed schema. Ten operations: rider
`GET /me/rider/balance`, `GET /me/rider/earnings`,
`POST /me/rider/payouts`, `GET /me/rider/payouts`,
`GET /me/rider/payouts/:id`; admin `GET /admin/rider-payouts`,
`GET /admin/rider-payouts/:id`,
`POST /admin/rider-payouts/:id/process|reject`,
`POST /admin/riders/:id/cod-remittance`.
`src/modules/riders/money.*` (rules, repository, wire, service)
plus `src/modules/admin/admin-payouts.*` sharing the stateless
repository. Three new error codes (86 codes):
`PAYOUT_EXCEEDS_BALANCE` (422), `PAYOUT_STATUS_CONFLICT` (409),
`COD_REMITTANCE_EXCEEDS_OUTSTANDING` (422), en+ne. OpenAPI
regenerated (143 paths, 189 operations) with the shared client;
role matrix gained the ten answers (not-onboarded money reads
404, empty payout/reject/remittance bodies 422, admin queue
200, dummy payout 404). Rate limits `riderMoneyReads` 120/min,
`riderPayoutRequests` 20/15 min, `adminPayoutReads` 60/min,
`adminPayoutMutations` 60/15 min per user. CSRF on every
mutation.

Schema ground truth first: `rider_earnings` is one row per
delivered order (`base_fee` = the delivery snapshot's
`rider_fee`, `distance_bonus`/`tip_amount`/`adjustment`, generated
`total_amount`, `pending` until a paid payout flips it);
`v_rider_balance` nets unpaid earnings against COD cash held
(collected minus negative-`paid` remittance rows) as
`net_payable`; `create_rider_payout` bundles **every** unpaid
unlinked earning under the rider row lock, and
`guard_rider_payout` caps a positive insert at net payable minus
open payouts — so a rider holding COD cash cannot be paid the
full bundle until they remit (the SQL suite's H2/H3 already
proved this shape). Paid requires the amount to equal the
linked earnings; `sync_payout_earnings` marks them paid, and
reject/cancel unlinks them back to unpaid. `method` is a VARCHAR
whose comment names bank/khalti/esewa/cash; `account_ref` was
plain VARCHAR(100); there was no idempotency column, no bound on
negative rows, and the audit triggers snapshotted the whole row
including `account_ref`.

### 8.1 Migration 0014: key, ciphertext width, remittance bound

`idempotency_key VARCHAR(100)` with partial unique
`(rider_id, idempotency_key)` (rider-scoped, the T5.02 payer
pattern; NULL for remittances/ops rows) and a non-blank CHECK;
`account_ref` widened to VARCHAR(512) for AES-GCM ciphertext
(§8.3); a method CHECK mirroring the comment's four values; a
`(status, requested_at, id)` queue index. `guard_rider_payout`
is replaced with one addition: a negative INSERT (a remittance)
may not exceed `v_rider_balance.cod_outstanding` under the same
rider lock — before this, an over-remittance drove
`cod_outstanding` negative and inflated `net_payable` past the
earnings, money from nowhere. The audit triggers are recreated
redacting `account_ref,idempotency_key` (the riders
identity-column precedent). No grant changes, verified:
`app_backend` already holds SELECT/INSERT/UPDATE on both payout
tables (0002 revokes only DELETE), SELECT on both views, and
EXECUTE on `create_rider_payout` (0004, asserted by the
hardening check).

### 8.2 Balance, earnings, and the remit-first rule

`GET …/balance` answers one repeatable-read snapshot:
`earningsUnpaid` (including earnings already bundled into an
open payout — the view counts them until paid),
`openPayoutAmount`, `codCollected`/`codRemitted`/
`codOutstanding`, `netPayable`, `availableBalance` (net payable
minus open payouts — what a request is judged against),
`paidOutTotal`, `codToday` (Kathmandu day, zero-filled) and
`codRecentDays` (last seven days with activity, newest first).
All money is decimal strings; net/available go negative while
cash held exceeds earnings. Earnings are a keyset list newest
first, filterable by status, with the full breakdown
(`baseFee`/`distanceBonus`/`tipAmount`/`adjustment`/
`totalAmount` — tip stays `0.00`, gap G11), order number and
delivery stamp.

A payout request bundles every unpaid earning — the amount is
never the client's — and is refused 422
`PAYOUT_EXCEEDS_BALANCE` when the bundle does not fit the
available balance, with `reason` naming the blocker:
`nothing_to_pay_out`, `cod_cash_held` (remit first, then
request — the DB guard's own arithmetic, judged in the service
under the rider lock so params carry the amounts),
`open_payout_exists`. There is **no minimum payout**: no
setting names one, and inventing a threshold traps small
balances; the 20/15-min bucket bounds request churn instead.
No KYC gate on any money operation: earnings exist only for a
once-approved rider, and a rider whose KYC lapsed must still
reach their money and hand back cash. Before onboarding every
operation is the profile read's 404; another rider's payout is
the same 404.

### 8.3 Account reference: encrypted, masked for every role

`method` is `bank|esewa|khalti|cash` (`RIDER_PAYOUT_METHODS`
in shared enums, mirrored by the 0014 CHECK). `accountRef` is
required for the three rails and refused for `cash` (collected
in person — there is no account), 6–100 chars of a permissive
account shape. It is stored AES-256-GCM encrypted through the
MFA `EncryptionService` (AAD purpose
`rider_payouts.account_ref`, base64 in the widened column, the
KYC-number pattern) and every answer — rider and admin alike —
carries only `accountRefMasked` (`****1234`, null for cash and
for undecryptable legacy rows, warned once per payout naming
only its id). It is never returned, audited (not even masked;
the trigger snapshot redacts it too, §8.1) or logged (logger
redaction gained `req.body.accountRef` / `*.accountRef`).
Recorded consequence: with no full-reference field for any
role, an admin cannot read the destination account back from
the API to make the bank/wallet transfer — processing records
that the payment happened (§8.4). A future audited reveal path
(decrypt-on-demand for the processing admin) is the owed
decision if operations need it; the ciphertext makes it
possible without a schema change.

### 8.4 Idempotency, admin decisions, remittance

The body `idempotencyKey` (header shape, 8–100) is judged
under the rider row lock before any state check (the payments
rule): same key + same method/account replays the payout it
created with 200 whatever state it has since reached; same key

- different payload is 409 `IDEMPOTENCY_CONFLICT` (the stored
  reference is decrypted only for the comparison); first request
  is 201. Lock order everywhere is rider row → payout row →
  earnings, so concurrent requests serialise: different keys
  race into bundle + `PAYOUT_EXCEEDS_BALANCE`, the same key into
  create + replay, and earnings cannot double-bundle (e2e races
  both). `create_rider_payout` links the bundle and the service
  stamps the key in the same transaction.

Admin queue is oldest-first keyset (`status=requested` is the
process queue, filterable by rider), detail carries the bundled
earnings. Process marks `requested`/`processing` → `paid` with
an optional `reference` (the DB guard still refuses a
linked-earnings mismatch; earnings flip paid by trigger). There
is no start-processing verb — `processing` rows set by ops are
decidable, the API never parks a payout there. Reject requires
a reason, stored in `note` where the rider reads it, and the
trigger releases the bundle back to unpaid for re-request.
Double-process, reject-after-paid and every decided state are
409 `PAYOUT_STATUS_CONFLICT`, never idempotent re-stamps (the
KYC-decision precedent).

COD remittance is `POST /admin/riders/:id/cod-remittance`
`{amount, reference, note?}`: a negative `paid` row, method
`cash`, reference required, answered in the admin payout shape
(`type: 'cod_remittance'`, negative amount — the rider's own
list shows remittances the same way). Partial remittances are
ordinary; more than the outstanding cash is 422
`COD_REMITTANCE_EXCEEDS_OUTSTANDING` with the outstanding
amount in params, judged under the rider lock with the 0014
guard as backstop.

### 8.5 Audit ownership, error mapping (G3)

The triggers snapshot inserts/status flips as
`rider_payouts.insert`/`update` (entity `rider_payouts`,
account/key redacted), so the API writes the decision rows
beside them (§3 rule 8, the `store.approve` pairing):
`payout.request` (rider, amount, method, earnings count),
`payout.process` (from/to, reference), `payout.reject`
(reason, earnings released), `cod.remit` (amount, reference,
outstanding after) — entity `payout`, never the account
reference or idempotency key. A replay writes nothing. E2E
counts the rows and asserts both absences.
`db-error-mapper.ts` gained the guard/function prose, one unit
test per message: payout-exceeds and `nothing to pay out` →
`PAYOUT_EXCEEDS_BALANCE`, remittance-exceeds →
`COD_REMITTANCE_EXCEEDS_OUTSTANDING`, `payout is already %` /
linked-earnings mismatch / paid-earnings-immutable →
`PAYOUT_STATUS_CONFLICT`, zero amount → `VALIDATION_ERROR`;
the 0014 CHECKs → `VALIDATION_ERROR` (ahead of the generic
idempotency row, the `chk_payment_` precedent) and
`uq_rider_payout_idempotency` → `IDEMPOTENCY_CONFLICT`.
Signed money arithmetic is BigInt paisa in `money.rules.ts` —
`moneyToPaisa` is unsigned-only and would mis-scale a negative
net payable.

### 8.6 Tests and verification

New: `money.rules.test.ts` (14: signed paisa, masking,
payout/remittance/decision verdicts), `money.service.test.ts`
(11: balance shape + negative available, bundle/encrypt/mask/
audit, COD-held and nothing-left refusals with params, replay,
key conflict, cash without account, foreign 404,
undecryptable masked-null), `admin-payouts.service.test.ts`
(8: process + audit, double-process conflict, reject +
release facts, remittance + bounds, 404/403), mapper prose/
constraints (1 test, 8 messages + 3 constraints), audit
catalog entries, logger redaction entry, role-matrix entries,
shared dispatch count 179 → 189,
`db/tests/0014_rider_money.test.sql` (9: key column/partial
unique, ciphertext width, CHECKs validated, queue index, guard
bounds, audit redaction, triggers armed), and
`test/rider-money.e2e.test.ts` (5 tests, Hetauda fixtures,
45.00 earning per delivery: COD+wallet earnings exact with
keyset walk, balance net −60.00, payout refused
`cod_cash_held`, over-remittance refused, remittance zeroes
the due, payout bundles exactly 90.00 with ciphertext at rest
and redacted audit, replay 200 / key conflict 409 / second
request refused, other-rider 404, admin queue/detail, process
paid with earnings flipped, double-process and late reject
409; reject releasing the bundle for re-request; concurrent
different-key race one-wins and same-key create+replay;
partial remittances walking outstanding to zero;
validation/ownership/role guards).

Verification, exact results: lint 6/6 packages, typecheck 6/6,
`format:check` clean, API tests 3036 passed / 19 skipped (200
files; the Redis contract), API e2e 1319 passed (51 files),
shared 85 passed, `shared:check-i18n` 86 codes en+ne,
`openapi:check` and `check:api-types` clean (143 paths, 189
operations), `db:verify` clean (14 migrations, SQL suites 316
passed / 0 failed, hardening 44, concurrency 13). The test
database was recreated (`pnpm db:test-create`) before the API
and e2e gates, as in T6.02–T6.07.

---

## 9. T6.09 — Store settlement

Migration `0015_store_settlement.sql` (§9.1): the money
machinery is 0001's, but fail-release, idempotency and the
note/reason needed schema. Eight operations: admin
`GET /admin/settlements/candidates?storeId`,
`POST /admin/settlements`, `GET /admin/settlements`,
`GET /admin/settlements/:id`,
`POST /admin/settlements/:id/process|fail`; store
`GET /stores/:id/settlements`,
`GET /stores/:id/settlements/:settlementId`.
`src/modules/settlements/settlement.*` (rules, repository,
wire, service) plus `admin/admin-settlements.controller.ts` and
`stores/store-settlements.controller.ts` sharing the stateless
service. Two new error codes (88 codes): `SETTLEMENT_CONFLICT`
(409), `SETTLEMENT_STATUS_CONFLICT` (409), en+ne. OpenAPI
regenerated (150 paths, 197 operations) with the shared client;
role matrix gained the eight answers (candidates without a
storeId 422, create/fail empty bodies 422, admin queue 200,
dummy settlement 404, dummy store reads 404 for every allowed
role). Rate limits `adminSettlementReads` 60/min,
`adminSettlementMutations` 60/15 min, `storeSettlementReads`
60/min per user. CSRF on every mutation.

Schema ground truth first: `store_payouts` is the batch header
(period dates, gross/commission/refund/adjustment, derived net,
`pending|processing|paid|failed`, reference, processed_by/at);
`store_payout_items` copies the order snapshot by trigger
(delivered-only, same-store, pending payout), header
gross/commission derive from items, net derives in the header
trigger, and `UNIQUE(order_id)` settles an order exactly once.
`v_order_settlement` lists delivered orders with the store
money excluding delivery fee (gross, commission, net, customer
total, delivery fee/discount, rider fee, delivery margin) and
an `is_settled` flag. Refunds do not touch the snapshot: a
processed refund is money already returned to the customer, so
it must come out of what the store is paid — the header's
`refund_amount` is that deduction, and nothing derived it.
There are no bank/payout-account fields on `stores`, so there
is nothing to mask; `reference` is the admin's own transaction
reference, shown to the store. Verified grants: `app_backend`
holds SELECT/INSERT/UPDATE on both payout tables and SELECT on
the view (0002 revokes only DELETE).

### 9.1 Migration 0015: fail releases, idempotency, note/reason

The trap: 0001's `UNIQUE(order_id)` plus the 0002 DELETE
revoke mean a failed batch would lock its orders forever — the
store could never be paid for them. Items gain `released_at`;
the unique becomes the partial `uq_store_payout_item_order_
active` (one active item per order), and the view's
`is_settled` ignores released items. Releasing is an UPDATE
(which `app_backend` already holds), never a DELETE, and a new
guard trigger allows it only NULL → timestamp on a `failed`
payout with the snapshot amounts immutable — a bug cannot
un-settle a pending or paid batch. The failed header keeps its
totals and items as history. `note` (create note) and
`failure_reason` (shown to the store, the rider-reject
precedent) are new columns; neither existed. Idempotency
follows §3 rule 11 and T6.08: `idempotency_key` scoped to the
store by partial unique, audit triggers recreated redacting
it. `store_payouts_derive_net` is replaced with the state
machine completed: paid and failed are both final and
immutable (money and store), transitions outside
pending → processing → paid/failed refuse, failed stamps
`processed_at` like paid. Queue/store list indexes added; the
new guard function's default PUBLIC EXECUTE is revoked (the
0004/0011 pattern — `db:verify` caught its absence first).

### 9.2 Candidates, period, and the refund deduction

Candidates are `v_order_settlement WHERE NOT is_settled` for
one store, keyset oldest delivery first, with an optional
period filter (both Kathmandu dates or neither, ≤ 366 days).
Each row carries the view's breakdown plus `refundedAmount`
(processed refunds), `pendingRefundAmount` (not yet deducted —
settle after they decide, or override knowingly) and
`netAfterRefundsAmount` (signed: a refund can cover the
delivery fee too). The response summary totals the whole
filter, not just the page, so the console can show the batch
value before selection. An unknown/deleted store is 404; a
suspended or closed store still settles — the money is owed
regardless of trading status.

The create period is required and binding: Kathmandu dates,
end not in the future, and every order delivered inside it —
the label cannot lie about the batch. `orderIds` is 1–200,
duplicates refused at the schema. The whole batch stands or
falls together: missing / another store's / undelivered /
outside-period orders refuse 422 naming the orders (first
category present), an already-settled order is 409
`SETTLEMENT_CONFLICT` naming them so the console can drop
those and retry. `refundAmount` omitted derives from the
selected orders' processed refunds; explicit overrides (a
platform-funded refund is the admin's call). Bounds, judged in
BigInt paisa: refund ≥ 0, |adjustment| ≤ batch gross (it
corrects this batch, not a free-form transfer), net ≥ 0 —
zero is a real record (fully refunded), negative has no
carry-forward ledger to owe against. Refunds processed after
a batch is created are not clawed back by it: fail + recreate
before processing, or an adjustment on a later batch.

### 9.3 Idempotency, decisions, visibility

The body `idempotencyKey` is judged under the store row lock
before any order check (the payments rule): same key + same
payload replays the batch with 200 whatever state it reached;
same key + different payload is 409 `IDEMPOTENCY_CONFLICT`.
Order ids compare as a set; an omitted `refundAmount` matches
whatever was derived at creation (re-deriving at replay time
would judge the past by today's refunds). Lock order
everywhere is store row → settlement row → orders/items in id
order, so concurrent creates serialise: same key into create +
replay, overlapping orders into one batch + `SETTLEMENT_
CONFLICT` (e2e races both). The partial unique is the backstop,
not the plan.

Process marks `pending`/`processing` → `paid` with an optional
`reference`. There is no start-processing verb — `processing`
rows set by ops are decidable, the API never parks a batch
there (T6.08). Fail requires a reason, stored in
`failure_reason` where the store reads it, and releases the
items in the same transaction (status first — the 0015 guard
only releases from a failed payout). Double-process,
fail-after-paid, process-after-fail and every decided state
are 409 `SETTLEMENT_STATUS_CONFLICT`, never idempotent
re-stamps.

Financial visibility is owner + manager: plain staff answer
403 on the store reads (the store was listed to them — the
staff-list precedent), another store's owner/staff answer the
ownership 404, and a settlement of another store under one's
own store id is the same 404. Admins may use the store reads
too, as with `GET /stores/:id`. The admin queue is oldest
first (`status=pending` is the process queue, filterable by
store); the store list is newest first. Detail carries the
items with snapshot amounts and `releasedAt`.

### 9.4 Audit ownership, error mapping (G3)

The triggers snapshot inserts/status flips as
`store_payouts.insert`/`update` (entity `store_payouts`, key
redacted), so the API writes the decision rows beside them
(§3 rule 8, the `payout.request` pairing):
`settlement.create` (store, period, amounts, refund-derived
flag, orders count, note), `settlement.process` (from/to,
reference), `settlement.fail` (reason, orders released) —
entity `settlement`, never the idempotency key. A replay
writes nothing. E2E counts the rows and asserts the absence.
`db-error-mapper.ts` gained the settlement prose, one unit
test per message: undelivered/cross-store → `VALIDATION_ERROR`,
locked/immutable/invalid-transition/item-guard →
`SETTLEMENT_STATUS_CONFLICT`; the active-item unique →
`SETTLEMENT_CONFLICT`, the CHECKs → `VALIDATION_ERROR` (ahead
of the generic idempotency row, the `chk_payment_` precedent)
and `uq_store_payout_idempotency` → `IDEMPOTENCY_CONFLICT`.

### 9.5 Tests and verification

New: `settlement.rules.test.ts` (12: period arithmetic, amount
bounds, decision verdicts, replay comparison),
`settlement.service.test.ts` (15: derived/explicit refund,
whole-batch refusals, settled conflict, negative-net and
future-period refusals, replay/key conflict, process/fail
judging, owner/manager/staff/cross-store visibility), mapper
prose/constraints (1 test, 10 messages + 6 constraints), audit
catalog entries, role-matrix entries, shared dispatch count
189 → 197, `db/tests/0015_store_settlement.test.sql` (11:
columns, partial uniques, view release rule, indexes, guards,
audit redaction, 0001 triggers armed), and
`test/store-settlement.e2e.test.ts` (4 tests, Biratnagar
fixtures, 90.00 store net per delivery: candidates exact incl.
a 30.00 processed refund with summary/period/keyset, create
totals equal snapshot sums with derived refund, replay 200 /
key conflict 409, same order twice 409, owner+manager read /
staff 403 / cross-store 404, process paid immutable with
audit rows counted and key absent; other-store order refused
whole, fail releasing for re-settlement with reason visible;
concurrent overlapping creates one-wins and same-key
create+replay; validation/role guards).

Verification, exact results: lint 6/6 packages, typecheck
6/6, `format:check` clean, shared 85 passed,
`shared:check-i18n` 88 codes en+ne, `openapi:check` and
`check:api-types` clean (150 paths, 197 operations),
`db:verify` clean (15 migrations, SQL suites 327 passed / 0
failed, hardening 44, concurrency 13), the new e2e 4 passed.
The full API gate ran 3115 passed / 19 skipped (203 files)
with one failure in `payment-initiation.e2e` that passes
alone (9/9) — a parallel-load flake in a suite this task did
not touch; the clean rerun and the full e2e gate were
interrupted by a runtime restart that took PostgreSQL and
pnpm off the box, so both remain to be re-run by the parent
before commit. The test database was recreated
(`pnpm db:test-create`) before the API gate, as in
T6.02–T6.08.

---

## 10. T6.10 — Dispatch/ops jobs bundle

Migration `0016_dispatch_ops_jobs.sql` (§10.1): the jobs need
no new table or guard, but the stale-ready threshold is a
setting and both new scans want partial indexes. Two new jobs
in `maintenance-jobs.ts` — `stale-ready-order-alert` (every
5 minutes) and `rider-location-staleness` (every minute) —
taking the definitions to twelve. No new endpoints, no new
error codes (still 88), no new audit action (§10.3), OpenAPI
unchanged (150 paths, 197 operations). `docs/ops-jobs.md`
rewritten as the complete table: all twelve jobs with cadence,
first run, owner (the one `RUN_JOBS=true` API instance,
`app_backend`, null actor), idempotency and log detail, plus
the monthly owner-role partition cron that stays outside.

Confirmed, not rebuilt: assignment expiry + re-offer (T6.04,
every 15 s, per-order lock, 100/run), batch expiry (T3.09,
daily, Kathmandu date, `batch.expire` audit, no spoilage
movement) and cart abandonment (T4.04, daily, 7-day
`updated_at`, no audit) already matched their ops-docs rows;
the bundle's work was verifying them against the definitions
and filling the two gaps T6.03/T6.04 left named. Order expiry
(T4.10), licence expiry (T6.03) and money reconciliation
(T5.09) are likewise confirmed in the table as they stand.

### 10.1 Migration 0016: one setting, two scan indexes

`stale_ready_order_alert_minutes` seeded at **15** with the
0007/0012 `ON CONFLICT DO NOTHING` pattern, judged on every
run (integer 5–240, malformed falls back to 15 — the
order-expiry rule, never a clamp). Fifteen minutes is three
full dispatch rounds plus slack: an order nobody accepted in
that time is a coverage problem, not a slow rider. Below five
the alert would fire while normal rounds still work; above
four hours it would silence itself past rescuing. Partial
indexes `idx_orders_ready_pickup_ready_at` (ready orders,
oldest ready first) and `idx_riders_online_location_updated`
(online riders, longest-silent first) serve the two scans;
the geographic `idx_riders_online_location` cannot answer
"who has not pinged". No grant changes — `app_backend`
already holds every read/write both jobs use. The rider
threshold is deliberately **not** a setting: the roadmap
fixes ten minutes, like the 30-second offer TTL is a dispatch
constant (`RIDER_LOCATION_STALE_MINUTES` in the new
`dispatch-ops.rules.ts`, beside the stale-ready parser).

### 10.2 Stale ready orders: alert, re-dispatch, repeat

Stale is `ready_for_pickup`, unassigned, no `accepted`
assignment, `ready_at` at least the threshold old. `ready_at`
is the first ready stamp — the transition trigger coalesces,
so a rider drop does not restamp it — and the age is
therefore the customer's total wait; a dropped order already
past the threshold alerts at once, which is the same wait
continuing. Candidates scan unlocked (oldest ready first, at
most 100), then each order locks `FOR UPDATE` in its own
null-actor transaction and is re-judged, so an accept, claim,
admin assign or cancel that locks first is neither alerted
nor offered. One poisoned order counts `failed` and retries
next run.

Each stale order also gets a **re-dispatch attempt** through
`offerReadyOrder` with the new `via: 'stale_ready_redispatch'`
on the `assignment.offer` audit rows. It inherits every push
guard — five open, fifteen total, nearest eligible, never
re-asking a rider previously assigned the order — so it
rescues exactly the rider who came online (or into radius, or
pinged fresh) after the original rounds, and is a no-op for a
spent order, which stays ready for the admin assign and the
pull listing. A rerun cannot nag: the open round is full or
the candidates have already been asked.

The alert goes through a `StaleReadyOrderAlertHook` seam (the
drift/money-reconciliation pattern; default `error` log with
order/store ids, order number, ready age and offer counts —
never customer name, phone, address or location). **It
repeats every five-minute run while an order waits and
writes no audit row.** The money-reconciliation precedent:
the finding stands until a human fixes it, so the alert
stands too, bounded by cadence rather than dedupe state. An
audit row per alert would bury the trail in repeats of a
non-event, and deduping through `audit_logs` would make the
alert's memory a query over a trail meant for writes; the
re-offers audit themselves. No admin ops read was added —
the alert log plus the still-ready, hand-assignable order are
the operator surface, and a read endpoint would need its own
role-matrix/OpenAPI justification for a list the log already
carries.

### 10.3 Rider location staleness: forced offline, busy never

`online` riders with no location update for **over** ten
minutes (strictly past; a null `location_updated_at` counts
as silent — going online requires a pin, so that row was
written around the API) are forced `offline` with open offers
cancelled in the same transaction: the rider's own offline
transition (T6.03), taken by the system. Dispatch already
stopped offering work at five silent minutes; this takes the
row itself offline so the online pool and admin view stop
counting a rider nobody is behind. Per rider, locked and
re-judged (100/run, longest-silent first, poisoned rows
isolated): a ping or accept that locks first wins.

**`busy` is never forced** — mid-delivery silence is a tunnel
or a dead battery — and neither is an `online` rider who
nevertheless holds an active delivery (the go-offline belt:
order status is the judge). Audit reuses **`rider.offline`**
with a null actor and `reason: 'location_stale'` plus the
silence age and cancelled-offer count, never the location:
one transition told apart by actor and reason, the
`assignment.accept` `via` precedent, rather than a second
spelling splitting the trail. A rerun matches nothing the
first run took and audits nothing. The rider returns by
going online with a fresh pin; nothing else on the profile
changes.

### 10.4 Tests and verification

New: `dispatch-ops.rules.test.ts` (4: threshold bounds/
fallback, staleness boundary incl. null and clock skew),
maintenance-job tests (9: definitions now twelve with
cadences/first runs; stale alert hook capture with ids/age/
reoffered, malformed-setting fallback, decided-between-scan-
and-lock neither alerted nor offered, poisoned order
isolated; forced offline with offer cancellation and audit
shape, busy/active/fresh/offline spared, null timestamp,
rerun no-op, poisoned rider isolated),
`db/tests/0016_dispatch_ops_jobs.test.sql` (4: seed bounds,
re-seed keeps a tuned value, both partial indexes), and
`test/dispatch-ops-jobs.e2e.test.ts` (2, Birgunj fixtures:
stale order alerts and re-dispatches to a late-online rider
with the `stale_ready_redispatch` audit, fresh and assigned
orders do not alert, rerun re-alerts with no duplicate offer/
audit; silent online rider forced offline with offer
cancelled and null-actor `rider.offline` audit, busy/fresh/
active-delivery riders untouched, rerun no duplicate audit).

Verification, exact results: lint 6/6 packages, typecheck 6/6,
`format:check` clean, API tests 3131 passed / 19 skipped (205
files), API e2e 1373 passed (53 files), shared 85 passed,
`shared:check-i18n` 88 codes en+ne, `openapi:check` and
`check:api-types` clean (150 paths, 197 operations, unchanged),
`db:verify` clean (16 migrations, SQL suites 331 passed / 0
failed across 15 suites, hardening 44, concurrency 13). The
test database was recreated (`pnpm db:test-create`) before the
API and e2e gates, as in T6.02–T6.09. This closes the Phase 6
task list; the exit smoke is the coordinator's.

---

## 11. Phase 6 exit

The exit smoke is permanent: `test/phase6-smoke.e2e.test.ts`
(1 test) — the roadmap §8 journey end to end through the
public API, with exact money at every step. One rider, one
customer, one seeded-like store (owner-seeded fixture, the
phase 4/5 pattern), one COD order carrying the whole story.
Unlike the phase 5 smoke, no step is walked by SQL: the rider
flow it had to fake is the flow this phase built.

- **Rider onboards, admin approves KYC.** The rider signs up
  by mobile OTP, onboards with unique citizenship/license/
  vehicle facts (masked last-4 only in every answer), and
  attaches the two required documents (`nid_front`, `license`)
  through the private upload grant flow (`publicUrl` null).
  Going online while pending answers 403 `KYC_REQUIRED`. The
  admin detail read shows nothing missing and mints signed
  document URLs; the admin sets the smoke's exact terms
  (75% commission, 10.00 per-delivery bonus) and approves —
  the rider profile then reads `approved` at those terms.
- **Online, COD order, dispatch.** The rider goes online with
  a pin 100 m from the Dharan store and pings to 200 m. The
  customer signs up by OTP and places a COD order: 2 kg at
  120 = 240.00 goods + 60.00 delivery fee = **300.00**, the
  delivery code captured from the placement answer, its only
  appearance. Tracking reads `pending` with no rider. The
  store accepts, prepares, weighs the full 2 kg and marks
  ready; dispatch offers the order synchronously and the
  rider's offer carries the exact fee estimate — 75% of the
  60.00 fee + 10.00 bonus = **55.00** — with no customer name
  or phone in the payload. Accepting assigns the order.
- **Tracking, pickup, code-verified delivery.** Customer
  tracking now shows the rider card (first name, vehicle type,
  live pin at 200 m, ETA present) and never the rider's phone
  or plate. The rider's current order masks the customer
  phone and names 300.00 COD to collect; pickup unmasks the
  phone, the captured code verifies, and delivery answers
  `paid` with `codCollectedAmount` 300.00 and `riderFee`
  55.00, the rider back `online`. Tracking clears rider and
  ETA; the customer's payment summary is paid 300.00 all by
  COD, due 0.00.
- **Earning, COD due, remittance, payout.** The balance reads
  earnings unpaid 55.00 against 300.00 COD outstanding — net
  payable **−245.00** — and the earnings list is the one
  55.00 row (base fee 55.00, no distance bonus/tip/adjustment).
  A payout request is refused 422 `PAYOUT_EXCEEDS_BALANCE`
  (`cod_cash_held`, bundle 55.00, outstanding 300.00): remit
  first. The admin remittance of 300.00 zeroes the due (net
  payable 55.00), the payout then bundles exactly the one
  earning (55.00, account masked `****4567`), and an admin
  processing it pays — balance settles to unpaid 0.00, net
  0.00, paid out 55.00, the earning `paid`.
- **Store settlement created and paid.** Candidates for the
  store carry the order's exact snapshot — gross 240.00, 12%
  commission 28.80, store net **211.20**, customer total
  300.00, delivery fee 60.00, rider fee 55.00, delivery
  margin 5.00 — and the summary totals the same. The batch
  creates `pending` at gross 240.00 / commission 28.80 /
  refund 0.00 / adjustment 0.00 / net 211.20 for the
  Kathmandu day, an admin processes it `paid`, and the owner
  reads it back in the store list and detail with its one
  item (240.00 / 28.80 / 211.20, unreleased). No candidates
  remain: the order settled exactly once.

Fixtures are deterministic and isolated: Dharan pins (away
from the Kathmandu/Pokhara/Butwal/Biratnagar/Hetauda/Birgunj
suites, so dispatch candidates are only this file's rider),
own store/rider/customer, unique phone/identity/vehicle per
run. Only the store/product/stock fixture and the admin/owner
accounts are seeded — console roles have no OTP signup, the
phase 4/5 pattern; rider and customer both arrive through
the public OTP surface. No product bug surfaced; nothing
outside the smoke and this section changed.

Verification, exact results (the phase 3/4/5 exit gate set;
no `build`, as no prior exit ran it): lint 6/6 packages,
typecheck 6/6, `format:check` clean, API tests 3132 passed /
19 skipped (206 files; the Redis contract), API e2e 1374
passed (54 files, smoke included), shared 85 passed,
`shared:check-i18n` 88 codes en+ne, `openapi:check` and
`check:api-types` clean (150 paths, 197 operations),
`db:verify` green — 16 migrations, SQL 331 passed across 15
suites, hardening 44 checks, concurrency 13 checks. The test
database was recreated (`pnpm db:test-create`) before the API
and e2e gates, as in T6.02–T6.10.

**Phase 6 is complete**: T6.01–T6.10 landed, 150 paths / 197
operations, 88 error codes, 16 migrations. Out of scope as
the roadmap fixed: multi-order batching, route optimisation,
rider incentive campaigns, in-app chat/calls. Phase 7
(owner/admin management, notifications) is next; it inherits
the delivered-and-settled order this smoke proves end to
end, the audited-decision pairing every money verb follows,
and the account-reference reveal decision §8.3 left owed if
operations need to read a payout destination back.
