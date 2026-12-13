# ADR 0015: Who may create which role

- **Date:** 2026-12-14
- **Status:** Accepted
- **Spec decision:** D11

## Context

Five roles exist — `customer`, `rider`, `store_owner`, `store_staff`,
`admin` — with very different privilege. Every public account-creation path
is a privilege-escalation surface if the caller gets to name their role, and
the database additionally enforces role immutability by trigger: an account
created with the wrong role cannot simply be edited into the right one.

## Decision

**Public self-signup creates exactly three roles, each through its own
surface; the other two are never self-service.**

| Role          | Created by                                                            |
| ------------- | --------------------------------------------------------------------- |
| `customer`    | Mobile OTP signup (`purpose: signup`, `role: customer`)               |
| `rider`       | Mobile OTP signup (`purpose: signup`, `role: rider`)                  |
| `store_owner` | Console register: `signup` OTP phone proof, then password             |
| `store_staff` | A store owner, via an internal service method (Phase 3; no route yet) |
| `admin`       | The `create-admin` CLI only, connecting as the owner role             |

- The mobile verify schema accepts only `customer`/`rider`; `role: 'admin'`
  is a 422 that does not burn the OTP code. The service repeats the check
  for internal callers.
- A console-role account presenting a mobile OTP gets the same
  `401 OTP_INVALID` as an unknown phone; a customer/rider account on the
  console surface gets indistinguishable `401 INVALID_CREDENTIALS`. Neither
  surface confirms the other surface's accounts.
- Duplicate phone/email on console register are named (`PHONE_TAKEN` /
  `EMAIL_TAKEN`) only after the OTP proof, so each probing attempt costs a
  fresh code under its cooldown and daily caps.
- The CLI refuses `--password` (argv exposure), refuses production without
  `--confirm-production`, and audits `auth.admin_created`. First admin login
  requires TOTP enrollment before any session exists (ADR 0012).

## Consequences

- There is no API path — authenticated or not — that mints an admin; admin
  bootstrap is an operator act with database-owner credentials, which is
  the point.
- A person who is both a customer and a store owner has two accounts (the
  phone unique index is per account, and role is immutable). Merging
  identities later would be a deliberate project, not a flag flip.
- Phase 3's staff creation must go through the store-owner-authorized
  service path; adding a public staff signup would contradict this ADR.

## Alternatives rejected

- **One signup endpoint with a role field:** rejected. It makes the most
  privileged outcome one validation bug away.
- **Admin creation via a seeded default account:** rejected. A known
  credential in every deployment, waiting to be forgotten.
- **Invite-only store owners:** rejected for now. Self-registration with a
  verified phone matches the marketplace model; store approval is a separate
  gate from account creation.
