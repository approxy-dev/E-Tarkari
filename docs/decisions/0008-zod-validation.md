# ADR 0008: Validation with Zod schemas

- **Date:** 2026-12-14
- **Status:** Accepted
- **Spec decision:** D2

## Context

The repository already validated configuration with Zod before Phase 2
(`env.schema.ts`, fail-fast at boot). Request bodies need the same treatment,
including cross-field rules a decorator cannot express cleanly: signup-only
fields required for `signup` and rejected for `login`, coordinates that move
as a pair, exactly one of `code`/`recoveryCode`, a password policy that
reports individual rule names. The spec draft named `class-validator`; the
repo has no DTO classes and no plan to add them.

## Decision

**Zod schemas behind a `ZodValidationPipe`, defined next to the route.**

- Each handler declares its body schema; the pipe parses, and a failure is
  `422 VALIDATION_ERROR` with `params.fields: [{field, rule}]` — field and
  rule names only, never the submitted value.
- Schemas are `.strict()` where unknown fields would otherwise be silently
  ignored, so a client cannot believe it changed something the server never
  read.
- The same schema objects generate the OpenAPI document (ADR 0005) and are
  re-checked in services where an internal caller could bypass the pipe.
- Environment validation is the same system at boot: one validation library
  for config and requests.

## Consequences

- One definition serves runtime validation, the published contract and the
  generated client types; they cannot drift independently.
- Swagger metadata is not inferred from decorators — it is derived from the
  schemas, which is why `@ApiProperty` is banned (ADR 0005).
- Schemas that use `.openapi()` must import `z` from the OpenAPI registry,
  not from `zod` directly, or the method does not exist on schemas created
  before the registry runs.

## Alternatives rejected

- **`class-validator` + DTO classes:** rejected. It would put two validation
  systems in one app (config already Zod), needs a parallel class per
  payload, and expresses cross-field rules as custom decorator code.
- **Hand-rolled checks in controllers:** rejected. The rules would be
  invisible to the OpenAPI document and inconsistent between routes.
