import { SetMetadata, type ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { USER_ROLES, type UserRole } from '@etarkari/shared/enums';

/**
 * Who may call a route.
 *
 * - a role name — only that role;
 * - `'any'` — any authenticated user, regardless of role;
 * - `'public'` — no authentication at all.
 *
 * These are deliberately a closed set rather than a free string: the
 * authorization guards (T2.14) and the role-matrix test in T2.18 both switch
 * on them, and a typo such as `'admins'` must be a compile error, not a route
 * that nobody can reach or everybody can.
 */
export type ApiRole = UserRole | 'public' | 'any';

export const API_ROLES_METADATA = 'etarkari:api-roles';

/**
 * The one companion metadata key: the session credential is optional —
 * the route accepts a different credential instead, or admits anonymous
 * callers and widens for a presented one (see `OptionalAuth`).
 * It deliberately says nothing about *who* may call — that stays with
 * `API_ROLES_METADATA` alone, so the audience still has exactly one source.
 */
export const OPTIONAL_AUTH_METADATA = 'etarkari:optional-auth';

const KNOWN_ROLES = new Set<string>([...USER_ROLES, 'public', 'any']);

/**
 * Declares a route's audience, and is the single source of both the `x-roles`
 * vendor extension in the OpenAPI document and what the global guards
 * enforce (T2.14).
 *
 * One metadata value rather than two (one for docs, one for the guard): two
 * sources of truth for "who may call this" drift, and the drift is invisible
 * — the document would say `public` while the guard enforced `admin`, or the
 * reverse. `documentRoute()` reads this metadata and throws at import time
 * if a documented route has none, so a route cannot be published without an
 * audience; `JwtAuthGuard`/`RolesGuard` read the same value, so a route
 * cannot be enforced as anything other than what was published.
 *
 * Prefer the spec-named spellings — `@Public()`, `@Roles(...)`,
 * `@AnyRole()` — which are thin aliases that set exactly this metadata.
 * `@ApiRoles` remains for the cases (and tests) that name the raw audience.
 *
 * Misuse throws here, at class-definition time, rather than at boot or at the
 * first request: a decorator that silently accepted `@ApiRoles('public',
 * 'admin')` would leave the guard to decide what that means.
 */
export function ApiRoles(...roles: ApiRole[]): MethodDecorator & ClassDecorator {
  if (roles.length === 0) {
    throw new Error('@ApiRoles() needs at least one role, or "public" / "any".');
  }
  for (const role of roles) {
    if (!KNOWN_ROLES.has(role)) {
      throw new Error(
        `@ApiRoles(${JSON.stringify(role)}) is not a role. Expected one of ` +
          `${[...USER_ROLES, 'public', 'any'].join(', ')}.`,
      );
    }
  }
  if (roles.includes('public') && roles.length > 1) {
    // "public" means no authentication, so adding a role to it cannot mean
    // anything. Rejecting it keeps the document unambiguous.
    throw new Error('@ApiRoles("public") excludes every other role.');
  }
  if (roles.includes('any') && roles.length > 1) {
    // "any" already admits every role; listing one alongside it suggests the
    // author meant something narrower than what would be enforced.
    throw new Error('@ApiRoles("any") already admits every role; do not combine it.');
  }
  const unique = [...new Set(roles)];
  if (unique.length !== roles.length) {
    throw new Error(`@ApiRoles(${roles.join(', ')}) repeats a role.`);
  }

  return SetMetadata(API_ROLES_METADATA, unique);
}

/**
 * The session credential may be absent, because the route accepts a
 * purpose token in the body instead — the TOTP enrollment routes, whose
 * caller is either a signed-in console user or an `enrollToken` proving the
 * password step (T2.13).
 *
 * This is an auth-*mode* marker, not an audience: the route still declares
 * `@Roles(...)`, `x-roles` still publishes that audience, and the guards
 * still enforce it against whichever credential is presented:
 *
 * - a presented session token is verified as usual (a bad one is a 401,
 *   never silently downgraded to the body-token path) and its role must be
 *   in the declared audience;
 * - with no session token, the request reaches the service, which must
 *   verify the purpose token and enforce the same audience on the user it
 *   names. A route that declares `@OptionalAuth()` without doing that check
 *   in its service is a public route wearing a role declaration — do not
 *   add one without the service-side enforcement and a test for it.
 *
 * Declaring it on a `@Public()` route (T3.06 product list/detail) means
 * the anonymous view is the default but a presented credential is
 * verified and attached, so the service can widen the answer for a
 * caller with ownership of the object (inactive product, unapproved
 * store) — `x-roles` stays `['public']` because anonymous callers are
 * admitted, and the widening is an ownership decision in the service,
 * never a role decision. A presented-but-invalid credential is a 401
 * there too. On a route with no audience it still fails closed:
 * `RolesGuard` answers 403 for a missing declaration either way.
 */
export function OptionalAuth(): MethodDecorator & ClassDecorator {
  return SetMetadata(OPTIONAL_AUTH_METADATA, true);
}

/**
 * The audience declared for the route being handled, or `undefined` when
 * neither the handler nor its controller declares one — the omission the
 * guards fail closed on. Handler metadata wins over class metadata, the
 * same precedence the OpenAPI document uses, so the two cannot disagree
 * about which declaration applies.
 */
export function apiRolesFor(
  reflector: Reflector,
  context: ExecutionContext,
): ApiRole[] | undefined {
  return reflector.getAllAndOverride<ApiRole[] | undefined>(API_ROLES_METADATA, [
    context.getHandler(),
    context.getClass(),
  ]);
}

/** Whether the route declared `@OptionalAuth()` (handler wins, as above). */
export function optionalAuthFor(reflector: Reflector, context: ExecutionContext): boolean {
  return (
    reflector.getAllAndOverride<boolean | undefined>(OPTIONAL_AUTH_METADATA, [
      context.getHandler(),
      context.getClass(),
    ]) === true
  );
}
