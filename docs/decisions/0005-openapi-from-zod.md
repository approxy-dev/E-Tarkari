# ADR 0005: OpenAPI generated from Zod schemas

- **Date:** 2026-12-13
- **Status:** Accepted
- **Supersedes:** the "write explicit `@ApiProperty` on DTOs" option in the phase 2 spec (R8/D2)

## Context

The API must publish a machine-readable contract. Two things are already fixed
by earlier decisions and narrow the choice to almost nothing:

1. **Request validation is Zod** (`ZodValidationPipe`, ADR recorded with T2.05).
   The spec's D2 assumed `class-validator`, which this repo does not use. There
   are no DTO classes and no plan to add them: validation schemas are Zod
   objects defined next to the route that uses them.
2. **`@nestjs/swagger`'s CLI plugin is therefore useless here.** It infers
   `@ApiProperty` metadata from `class-validator` decorators on DTO classes. With
   Zod schemas it has nothing to read.

That leaves describing the API in one of two ways:

- **A. Hand-written `@ApiProperty` on DTO classes.** This means introducing a
  second, parallel representation of every request and response, and keeping it
  in step with the Zod schema by hand. Two descriptions of one thing is exactly
  the drift problem the monorepo exists to avoid, and nothing fails when they
  disagree: the runtime keeps validating with Zod and the document quietly lies.
- **B. Generate the document from the Zod schemas.** One definition, two
  consumers, and a schema change reaches the document automatically.

## Decision

**OpenAPI is generated from the Zod schemas with `@asteasolutions/zod-to-openapi`.**

- Version 9.2.0, whose peer dependency is `zod ^4.0.0`; this repo has Zod 4.6.7.
- `extendZodWithOpenApi(z)` is called **once** in `src/openapi/registry.ts`. Any
  module that uses `.openapi()` must import the registry's `z`, not Zod directly,
  or the method will not exist.
- Schemas are registered with `registry.register(name, schema)` so they land in
  `components/schemas` and are referenced by `$ref`, rather than being inlined at
  every use site.
- Output is **OpenAPI 3.1** (`OpenApiGeneratorV31`). 3.1 is the current design
  for a new API, and its schema dialect is a superset of JSON Schema, so the
  `nullable`/`type: [T, "null"]` question resolves in the standard way.
- `@ApiProperty` is **not** used anywhere. Mixing the two would recreate the
  drift problem in a subtler form, because neither tool knows about the other's
  schemas.

### Consequences

- The generated document cannot describe a request the API does not actually
  accept: both are the same Zod object.
- Response schemas are typed as well, so a handler that returns the wrong shape
  is a type error rather than a documentation bug.
- `@nestjs/swagger` is still used, but only for the UI mount
  (`SwaggerModule.setup`). The document it renders is the one we generate.
- `pnpm --filter @etarkari/api openapi:export` writes `apps/api/openapi.json`
  without starting a listener, so CI can diff it and a client can be generated
  from it without deploying. `openapi:check` is the same build compared against
  the committed file, and CI runs export + `git diff --exit-code`.
- The document is generated output, so `.prettierignore` excludes it: the
  exporter owns its formatting, otherwise `format:check` and the drift check
  disagree about a file nobody edited.
- A new endpoint is not documented until it is registered. That is deliberate —
  the same is true of validation — and `test/openapi-drift.test.ts` fails when a
  served route is not registered, is registered but not served, or declares a
  different audience in `@ApiRoles` than in the document. `x-roles` is what makes
  that comparison possible, and T2.18's role-matrix test reads the same metadata.

## Alternatives rejected

- **`@ApiProperty` on DTO classes (the spec's first option).** Rejected: it
  requires hand-validated Zod schemas _and_ hand-written decorator metadata for
  the same payload, and silently drifts. It also contradicts the Zod decision
  already taken for T2.05.
- **zod-openapi / `z.meta()`.** Viable, but it is a second library solving the
  same problem with a less direct path from a schema to a registered path, and
  it would be a new dependency choice without a corresponding gain. Sticking to
  one library that has a Zod-4-ready major is the smaller decision.
- **Writing the OpenAPI file by hand.** Rejected: it is a second source of truth
  with no test that can catch it going stale.

## References

- `@asteasolutions/zod-to-openapi` v9 requires `zod ^4.0.0`.
- OpenAPI 3.1.0 schema dialect is a superset of JSON Schema 2020-12.
