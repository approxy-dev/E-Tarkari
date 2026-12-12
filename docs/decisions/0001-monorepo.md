# ADR 0001: pnpm + Turborepo monorepo

- **Date:** 2026-12-12
- **Status:** Accepted

## Context

The platform is four deployables (API, admin, store, mobile) that must share
enums, money rules, quantities, error codes and — most importantly — the
bilingual message catalogue. Copying those across repos guarantees drift, and
drift in a money or translation table is a production bug.

Phase 0 must also prove the toolchain before any business logic exists.

## Decision

One repository, pnpm workspaces, Turborepo for task orchestration.

- `apps/*` are deployables. `packages/*` are shared libraries.
- `packages/shared` is the single source of truth for enums, i18n, money,
  quantities and constants. It builds to both ESM and CJS (`tsup`) so Node, Next
  and Metro can all consume it.
- Turborepo caches `build`, `lint`, `typecheck` and `test` per package, keyed by
  inputs, so `pnpm check` stays fast as the repo grows.
- `.npmrc` sets `node-linker=hoisted`. Expo's Metro bundler does not tolerate
  pnpm's strict symlinked layout reliably; hoisting is the pragmatic trade.

## Consequences

- Adding a string or an enum is a one-line change that reaches all four apps.
- The mobile package must be able to resolve workspace dependencies on Windows,
  which is why the shared package emits CJS as well as ESM.
- Turborepo's cache can hide a stale build. CI runs with a cold cache so a
  green pipeline always means a real build.

## Alternatives rejected

- **Separate repositories:** rejected. Shared i18n and money code would need
  publishing on every change; the overhead dwarfs the isolation benefit at this
  team size.
- **Nx:** rejected as heavier than needed. Turborepo covers the task graph and
  caching with far less configuration.
