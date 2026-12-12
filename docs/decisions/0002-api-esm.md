# ADR 0002: NestJS API on ES modules

- **Date:** 2026-12-12
- **Status:** Accepted

## Context

NestJS 12 ships as pure ESM (`"type": "module"` in its own packages). A CommonJS
`apps/api` that imports it fails at runtime with `ERR_REQUIRE_ESM`, and the error
surfaces late — often only when a specific module loads.

The rest of the monorepo is already ESM-shaped: Next.js, Expo and `tsup` output
all prefer it.

## Decision

`apps/api` is an ES module package.

- `apps/api/package.json` sets `"type": "module"`.
- `tsconfig` uses `module: NodeNext`, `moduleResolution: NodeNext`.
- Every relative import carries a `.js` extension (`./config/config.module.js`),
  which NodeNext requires and which TypeScript validates at build time.
- `packages/shared` still emits **both** ESM and CJS. Nest consumes the ESM
  build; any CommonJS tooling in the repo keeps working against the CJS build.

## Consequences

- Imports must be extension-complete. A missing `.js` is a build error, not a
  runtime surprise, which is the point.
- Anything injected into a Nest constructor must be a **value** import.
  `import type { SomeService }` compiles but breaks dependency injection at
  runtime, because the emitted metadata refers to a symbol that no longer
  exists. Type-only imports remain correct for plain types such as express's
  `Request`.
- `vitest` runs the tests as ESM, so test files follow the same import rules as
  source.

## Alternatives rejected

- **Stay on CommonJS with an older Nest:** rejected. It pins the framework to a
  declining major and defers the migration to a worse moment.
- **CommonJS with dynamic `import()` bridges:** rejected as a permanent
  workaround that leaks into every module.
