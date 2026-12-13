import { SetMetadata } from '@nestjs/common';
import { USER_ROLES, type UserRole } from '@etarkari/shared/enums';

/**
 * Who may call a route.
 *
 * - a role name — only that role;
 * - `'any'` — any authenticated user, regardless of role;
 * - `'public'` — no authentication at all.
 *
 * These are deliberately a closed set rather than a free string: the
 * authorization guard in T2.14 and the role-matrix test in T2.18 both switch on
 * them, and a typo such as `'admins'` must be a compile error, not a route that
 * nobody can reach or everybody can.
 */
export type ApiRole = UserRole | 'public' | 'any';

export const API_ROLES_METADATA = 'etarkari:api-roles';

const KNOWN_ROLES = new Set<string>([...USER_ROLES, 'public', 'any']);

/**
 * Declares a route's audience, and is the single source of the `x-roles`
 * vendor extension in the OpenAPI document.
 *
 * One decorator rather than two (one for docs, one for the guard): two sources
 * of truth for "who may call this" drift, and the drift is invisible — the
 * document would say `public` while the guard enforced `admin`, or the reverse.
 * `documentRoute()` reads this metadata and throws at import time if a
 * documented route has none, so a route cannot be published without an
 * audience.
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
