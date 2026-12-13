# ADR 0017: One audience declaration for guards, document and role matrix

- **Date:** 2026-12-14
- **Status:** Accepted

## Context

Every route has an audience: public, any authenticated role, or a named set
of roles. Three consumers need that fact — the authorization guards, the
OpenAPI document (`x-roles` extension), and the role-matrix test that proves
every route refuses the wrong callers. If each consumer reads its own
declaration, they drift: the document says `public`, the guard enforces
`admin`, and the matrix tests a fiction. The spec named `@Public()` /
`@Roles(...)` / `@AnyRole()`; `@ApiRoles` already existed as the document's
source.

## Decision

**One metadata value, three spellings, deny-by-default.**

- `@Public()`, `@Roles(...)` and `@AnyRole()` are aliases that set the same
  `API_ROLES_METADATA` value `@ApiRoles` sets. A unit test pins
  alias-equals-`@ApiRoles` so a future edit giving one spelling its own key
  fails there.
- Global guards run in declaration order — `JwtAuthGuard`, `RolesGuard`,
  `RateLimitGuard` — then route guards (CSRF), then validation pipes, so
  401/403 answer before 422 and user-keyed limits key on the verified
  caller. The coarse global IP limit stays Express middleware ahead of
  everything, because unmatched paths never reach a guard.
- An undeclared route fails closed twice: 401 without a token, 403 with one.
  Forgetting the audience cannot admit every signed-in user.
- The OpenAPI drift check compares served routes, registered paths and
  declared audiences in both directions at test time and at boot (when
  Swagger is enabled); a mismatch fails the build/boot.
- The role-matrix e2e suite derives its operations and `x-roles` from the
  generated document and requires an explicit expectation for every
  operation: no-token, each wrong role, and each allowed role. A new route
  fails the suite until someone decides its behaviour on purpose.
- `@OptionalAuth()` is deliberately not an audience: it marks that a session
  credential may be absent because a purpose token replaces it (TOTP
  enrollment), while `@Roles(...)` remains the one audience and the service
  enforces it against the token's user.
- Ownership failures default to `404 NOT_FOUND` (existence hiding) through
  one helper, so cross-user access is indistinguishable from absence;
  `403` is an explicit opt-in where the caller already knows the object
  exists.

## Consequences

- Adding a route means declaring its audience once, in the spelling that
  reads best, and the document, guards and matrix follow.
- The public-route allowlist in the matrix test is a reviewed list; making a
  route public is a visible diff in two places (decorator + allowlist).
- Guard order is observable behaviour (e.g. wrong-role answers 403
  `FORBIDDEN` before CSRF is considered) and is asserted over HTTP.

## Alternatives rejected

- **Separate guard metadata beside `@ApiRoles`:** rejected — exactly the
  drift this ADR exists to prevent.
- **Per-controller hand-written auth checks:** rejected. They were the
  pre-T2.14 interim state and were removed once the global guards landed;
  a second drifting enforcement must not quietly reappear.
- **Allow-by-default with explicit denials:** rejected. Forgetting a
  declaration must fail closed, not open.
