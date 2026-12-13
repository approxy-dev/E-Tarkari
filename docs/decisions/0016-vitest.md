# ADR 0016: Vitest + Supertest against real PostgreSQL

- **Date:** 2026-12-14
- **Status:** Accepted
- **Spec decision:** D12 (the draft said Jest; the repo was already Vitest)

## Context

The behaviours Phase 2 must prove live substantially in the database:
triggers, partial unique indexes, guarded updates, role privileges, audit
attribution. Mocking the database would assert that the code calls the
functions we wrote, which is not the question. The repo is ESM end to end
(ADR 0002) and already ran Vitest before Phase 2; Nest dependency injection
additionally needs decorator metadata that esbuild does not emit.

## Decision

**Vitest everywhere; Supertest for HTTP; real PostgreSQL for integration and
e2e; no database mocks.**

- `apps/api` has two configs: `vitest.config.ts` (unit + integration + e2e
  files, the `pnpm test` gate) and `vitest.e2e.config.ts` (e2e only,
  sequential, 30 s timeouts — suites share one test database and each owns a
  rate-limit budget). An SWC plugin emits the decorator metadata Nest DI
  needs.
- DB suites run against `etarkari_test` (`pnpm db:test-create`: schema only,
  no seed), as `app_backend` for the behaviour under test and as the owner
  only for fixtures the app role must not create. Suites arrange their own
  fixtures; nothing assumes seed data.
- When the test database is unreachable, DB suites skip visibly instead of
  failing, so `pnpm test` works on a machine that has only built the
  TypeScript. The skipped count is part of the result, not a footnote: a
  green run with DB skips proves less, and says so.
- The Redis cache contract suite follows the same rule (ADR 0013): it runs
  when Redis is reachable and skips, counted, when it is not.
- SQL behaviour also has SQL-level suites (`db/tests/`): assertions,
  least-privilege hardening and concurrency races, run by `pnpm db:verify`
  and in CI on PostgreSQL 15 and 16.

## Consequences

- Tests are slower than mocked unit tests and need a database for full
  coverage; in exchange, trigger/constraint/privilege regressions fail here
  rather than in production.
- Fixture honesty is a recurring cost: creating a delivered order or a
  drifted inventory row means walking the real state machine and ledger,
  because the schema refuses shortcuts. That cost is the evidence.
- CI must provision PostGIS and build `packages/shared` before the API
  suites; both are wired in `.github/workflows/ci.yml`.

## Alternatives rejected

- **Jest:** rejected. The repo is ESM-first; Jest's ESM support would be a
  second transpilation story next to Vitest's, for no gain.
- **Mocked repositories for auth flows:** rejected for integration/e2e. Unit
  tests with fakes exist for service logic, but the acceptance behaviour
  (rotation races, lockout counters, audit rows) is only real against the
  database.
- **Testcontainers:** rejected for now. Local PostgreSQL and CI services
  cover the need without a Docker dependency on the dev machine.
