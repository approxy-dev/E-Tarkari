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
