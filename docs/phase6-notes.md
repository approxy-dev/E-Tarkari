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
