# ADR 0007: `pg` with hand-written repositories, no ORM

- **Date:** 2026-12-14
- **Status:** Accepted
- **Spec decision:** D1

## Context

The database owns the money, stock and order-state rules (triggers,
constraints, functions), and the API's job is to authenticate, authorize,
validate and call it. Audit attribution depends on a transaction-scoped
setting: every write must run inside a transaction that first does
`set_config('app.user_id', …)` so the audit triggers can name the actor.
Several Phase 2 flows also depend on exact SQL semantics an ORM abstracts
away — `SELECT … FOR UPDATE` on the user row to serialise a user's
mutations, atomic `UPDATE … RETURNING` attempt counters, guarded updates for
TOTP replay protection, and mapping specific constraint/trigger violations
to error codes.

## Decision

**`pg` (node-postgres) plus hand-written, typed repositories. No ORM.**

- One `DbService` owns the pool. Reads go through `query`; **every write
  goes through `withTx(actorUserId, fn)`**, which sets `app.user_id` inside
  the transaction. A null actor is reserved for scheduled jobs.
- Repositories live next to the module that owns them, take a `PoolClient`
  when they must join a caller's transaction, and write parameterised SQL
  only — no string-built values.
- PostgreSQL errors are translated in one place (`db-error-mapper.ts`):
  unique violations, check/trigger refusals and statement timeouts become
  the shared error codes (`PHONE_TAKEN`, `ROLE_IMMUTABLE`, `DB_TIMEOUT`, …)
  instead of leaking SQLSTATEs to clients.
- Retries are explicit and bounded (`withTx` retry option) for the few
  documented deadlock/conflict cases, never a blanket retry loop.

## Consequences

- The SQL that runs is the SQL a reader sees; lock ordering and atomicity
  arguments can be made about the actual statements.
- There is no migration generator: schema changes are hand-written SQL in
  `db/migrations/`, reviewed as SQL, with grants for `app_backend` stated
  explicitly (ADR 0003).
- Row-to-type mapping is manual. Repositories declare their row shapes and
  convert at the boundary; a schema change that alters a column is a
  compile-visible edit in the repository, not a regenerated model.
- Nothing stops a future module from writing outside `withTx` except review
  and the audit tests, which assert actor attribution on real writes.

## Alternatives rejected

- **Prisma / TypeORM / Drizzle:** rejected. Each fights some combination of
  triggers, `set_config` actor attribution, partial unique indexes and
  guarded-update semantics, and each adds a second description of the schema
  next to the SQL migrations that are the actual authority.
- **A query builder only (Knex/Kysely):** rejected as unnecessary surface.
  The queries are few, mostly static, and parameterised `pg` calls keep them
  readable without a DSL to learn.
