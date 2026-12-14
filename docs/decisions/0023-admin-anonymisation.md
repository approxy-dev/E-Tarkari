# ADR 0023: Owner/rider deletion is admin-mediated anonymisation

- **Date:** 2026-12-14
- **Status:** Accepted
- **Task:** T7.01 (admin user management), roadmap §9 — closes the
  open owner decision carried since Phase 2 (phase2-notes
  §25.6.7: "rider/store-owner account-deletion policy").

## Context

Customer self-deletion exists since T2.15 (`DELETE /me`):
blocked by a non-terminal order, then the account is
anonymised in place — name replaced, email/password removed,
addresses scrubbed to a sentinel pin, device tokens deleted,
sessions revoked, order history retained, phone kept as the
contact of record (the partial unique index frees it for
re-registration).

Store owners and riders have no deletion path at all. They
also hold things a customer does not: a store with settlement
money owed to it, staff links, a KYC profile with encrypted
citizenship/license numbers and unique HMAC hashes, unpaid
earnings, COD cash belonging to the platform, and console
credentials (password, TOTP secret, recovery codes) that
`app_backend` is deliberately not allowed to delete directly
(0003). The options:

1. **Self-service deletion for owners/riders**, mirroring the
   customer endpoint.
2. **Admin-mediated anonymisation**: the person asks support,
   an admin executes `POST /admin/users/:id/anonymise` with a
   recorded reason, after the platform confirms nothing is
   owed in either direction.
3. **No deletion, suspension only** — refused as a policy:
   erasure requests are real, and "we keep your citizenship
   number forever because you once delivered for us" is not a
   defensible answer.

Self-service (1) fails on the money: an owner with an
unsettled settlement or a rider holding COD cash must not be
able to erase themselves unilaterally, and the checks that
prove "nothing is owed" need a human to clear the exceptions
(process the payout, remit the cash, settle the batch). That
human is the admin, so the endpoint is the admin's.

## Decision

**Admin-mediated anonymisation for every non-admin role**
(customer, store_owner, store_staff, rider), mirroring the
customer deletion's shape and going one step further where
the admin path differs in kind:

- **Blocked while anything is open, every blocker named at
  once.** 409 `ACCOUNT_ANONYMISATION_BLOCKED`,
  `params.blockers` comma-joined: `open_customer_orders`,
  `open_store_orders`, `active_delivery`, `unpaid_earnings`,
  `open_payout`, `cod_outstanding`, `unsettled_settlement`
  (open batches plus delivered-but-unbatched orders),
  `wallet_balance`, `pending_refund`, `open_return`,
  `pending_payment`. Refunds/returns/payments count in every
  capacity the account touches (own orders and its stores').
  The judgement runs in the anonymisation transaction under
  the user-row lock, so it cannot race order placement.
- **Identity is scrubbed, including the phone.** Name →
  `Deleted user`, email/password removed, phone →
  `+9770000000000` sentinel (customer self-delete keeps the
  phone as contact of record; an admin erasure is the
  platform removing the identifier, and order rows keep their
  own recipient snapshot for accounting). Verification and
  login stamps cleared, status `deleted` + `deleted_at`, so
  the same phone/email can register a fresh account.
- **Credential material is removed, not orphaned.** Password
  hash nulled; TOTP secret row and unused recovery codes
  deleted through the `revoke_user_credentials()` SECURITY
  DEFINER function (migration 0017; actor must be the user or
  a live admin); unconsumed OTP rows for the erased phone
  deleted; sessions revoked in-transaction, deny-listed after
  commit.
- **Stores close, they do not vanish.** Owned stores →
  `closed`, `is_open` false, phone sentinel-scrubbed, email
  and registration number removed. Names, slug and address
  stay: business record, order/review history, and the slug
  stays squatted so nobody re-registers as the erased store.
  Staff links are removed both ways (the account staffs
  nothing; its closed stores keep no console access), active
  store offers deactivated. Settlement/payout/order rows are
  untouched financial history.
- **Rider KYC expires and identity is overwritten.** Rider →
  offline, `kyc_status = 'expired'`, pins/address
  sentinel-scrubbed, citizenship/license ciphertext **and**
  HMAC hashes overwritten with fresh random bytes, vehicle
  plate tombstoned, document rows deleted (so no signed URL
  can be minted again), open dispatch offers cancelled.
  Earnings, payouts, deliveries and ratings stay.
  **Consequence, chosen deliberately:** the same citizenship/
  license/vehicle can onboard again under a new account.
  Erasure means the platform no longer holds the identity,
  including as a blocklist hash. Ban enforcement is
  suspension's job, not anonymisation's — an admin who wants
  a person kept out suspends and does not anonymise.
- **Admins are out of scope.** Self-target and other-admin
  targets are 403, like suspend; admin removal stays an
  out-of-band DB procedure (lockout prevention).
- **The audit trail does not keep what was erased.** API row
  `user.anonymise` (actor admin, reason, role, scrub counts —
  no name/phone/email). Migration 0017 also widens the
  `audit_row_change()` redaction lists (`users` name/email/
  phone, `stores` contact/premises identifiers, `riders`
  address/pins/plate) so the DB trigger stops copying PII
  into `audit_logs` on every status flip — roadmap §3 rule 8
  already forbade full phone numbers there. Historical audit
  rows keep what they copied; the append-only trigger refuses
  rewriting them, so historical redaction is an ops/retention
  decision, not an API one.

## Consequences

- One erasure path for support to run, with a refusal that
  tells the admin exactly what to clear first; the customer
  self-delete path is unchanged.
- Financial and order history survives anonymised, so
  settlement, payout and tax records reconcile after erasure.
- A re-registering owner/rider starts genuinely fresh: new
  account, new store slug, new KYC review. Nothing links the
  new account to the erased one except the audit trail's
  counts and the retained order snapshots.
- Stored KYC document files outlive their deleted rows until
  an ops sweep removes them (no storage-delete port exists
  yet); they are unreachable through the API from the moment
  of anonymisation. Revisit when a storage-delete port lands.
- Retention periods for the retained anonymised rows remain
  an open owner decision (§25.6.7); this ADR decides the
  mechanism, not the calendar.
