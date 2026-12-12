# ADR 0003: Two database roles

- **Date:** 2026-12-12
- **Status:** Accepted

## Context

Golden Rule R7 says stock, money and order state are owned by the database, and
the API must not be able to bypass those rules. A single role that both migrates
the schema and serves traffic cannot enforce that: anything with DDL rights can
also rewrite a ledger.

## Decision

Two roles, with distinct privileges.

| Role             | Used by                             | Privileges                                                                                                                  |
| ---------------- | ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `etarkari_owner` | `pnpm db:migrate`, seeds, SQL tests | owns the schema; may run DDL                                                                                                |
| `app_backend`    | the API at runtime                  | `SELECT`/`INSERT`/`UPDATE`/`DELETE` on tables, `USAGE` on sequences, **no** `UPDATE` on inventory, wallets or ledger tables |

The API's connection string uses `app_backend` only. The owner credentials live
in the root `.env` and are read by the tooling, never by the application.

`db/tests/hardening_check.sql` is the proof, not the intention: it runs a full
order flow as `app_backend`, then asserts that a direct write to stock, wallet
or ledger fails. `pnpm hardening` runs it. If a future migration grants too
much, that test fails.

The grants themselves are in `db/migrations/0002_least_privilege.sql`, so the
restriction applies to the running API and not only inside the test. The check
runs as the superuser — only a superuser may `SET ROLE app_backend` — inside a
transaction that always rolls back, so running it repeatedly cannot pollute the
database or leave stray grants.

## Consequences

- A compromised API cannot rewrite balances or stock levels directly; it can
  only call the functions and triggers the schema exposes.
- Every new table needs an explicit grant for `app_backend` in its migration. A
  missing grant fails loudly at the first query, which is the desired direction.
- Local setup needs the superuser password once, to create both roles. The
  runbook documents recovery when that password is lost.

## Alternatives rejected

- **Single superuser role:** rejected. It makes R7 unenforceable.
- **Row-level security instead of role separation:** rejected for Phase 0. RLS
  is worth revisiting per-table later, alongside tenant scoping, but it does not
  replace the need for a DDL-free runtime role.
