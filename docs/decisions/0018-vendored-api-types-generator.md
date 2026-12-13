# ADR 0018: Vendored OpenAPI-to-TypeScript generator for the typed client

- **Date:** 2026-12-14
- **Status:** Accepted
- **Spec decision:** T2.19 named `openapi-typescript` as a new devDependency
  of `packages/shared`; the implementation vendors the transform instead.

## Context

Clients need typed access to the API contract: `paths`, `components` and
`operations` types generated from `apps/api/openapi.json`, plus a thin fetch
wrapper. `openapi-typescript` was not in the tree, and adding it means
`package.json` and `pnpm-lock.yaml` moving together or CI's frozen install
breaks — in the workspace where Phase 2 was built, `pnpm add` could not
rewrite the lockfile (filesystem `EPERM` on the ownership-preserving
`chown`), and transplanting a lockfile diff by hand for a pure
JSON-to-TypeScript transform over a document this repo generates itself was
the riskiest option on the table.

## Decision

**Vendor the generator: `packages/shared/scripts/generate-api-types.mjs`,
Node built-ins only, zero new dependencies, lockfile untouched.**

- Output shape deliberately mirrors `openapi-typescript` (`paths`,
  `components`, `operations`, descriptions as JSDoc), so swapping in the real
  tool later is a generator change, not a client rewrite. The one addition
  is `OPERATION_ROUTES`, the runtime `operationId -> {method, path}` table
  the fetch wrapper dispatches on — types alone cannot make a request, and
  the real tool would have left that table hand-maintained beside the
  generated types, free to drift.
- Determinism is stronger than same-input-same-output: paths, schemas,
  operations, properties, parameters and status codes are sorted before
  emission (enum/union order preserved — that order is authored meaning), so
  output is a function of the document's content, not its key order. A test
  deep-shuffles a fixture's keys and asserts identical output; another
  regenerates from the committed document and asserts byte-for-byte equality
  with the committed `generated.ts`.
- Scope is explicit and fails loudly: supported constructs are modelled,
  anything that would change the type but is not modelled (`not`,
  `patternProperties`, discriminators, duplicate `operationId`, …) throws
  with the offending location. A generator that guesses emits a wrong type
  that compiles; one that stops lands the failure on the person adding the
  schema.
- `generated.ts` is Prettier-ignored for the same reason `openapi.json` is
  (ADR 0005): the generator owns its formatting, or the CI drift diff fails
  on a file nobody edited. CI regenerates after the OpenAPI export step and
  fails on a dirty diff.

## Consequences

- The repo owns ~one script of generator code and its tests, in exchange for
  no dependency and a runtime route table that cannot drift from the types.
- New OpenAPI constructs may require extending the generator in the same
  change that introduces them — by design, with a loud failure pointing at
  the spot.
- Error dictionaries ride the same contract discipline:
  `errorMessages: Record<Language, Record<ErrorCode, string>>` at compile
  time, `pnpm shared:check-i18n` standalone in CI.

## Alternatives rejected

- **`openapi-typescript`:** rejected for now, for the lockfile reason above
  and because it leaves the runtime route table hand-maintained. Revisit on
  a normal filesystem if the vendored scope starts to chafe.
- **`orval` / full client generators:** rejected as heavier than needed; the
  fetch wrapper is small, framework-free, and shared by Next.js, Expo and
  Node through a structural fetch seam.
- **Hand-written client types:** rejected. A second description of the
  contract with nothing failing when it goes stale.
