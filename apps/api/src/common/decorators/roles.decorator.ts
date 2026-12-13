import type { UserRole } from '@etarkari/shared/enums';
import { ApiRoles } from './api-roles.decorator.js';

/**
 * Only these roles may call the route (T2.14).
 *
 * An alias, not a second mechanism: it sets the same metadata `@ApiRoles`
 * sets, which is the single source of both the OpenAPI `x-roles` extension
 * and what `RolesGuard` enforces. The published audience and the enforced
 * audience are the same value, so they cannot drift.
 *
 * An authenticated route that declares neither `@Roles(...)` nor
 * `@AnyRole()` (and is not `@Public()`) is answered 403 by `RolesGuard`:
 * omitting the declaration fails closed instead of silently admitting
 * every signed-in user.
 */
export function Roles(...roles: UserRole[]): MethodDecorator & ClassDecorator {
  // An empty list throws inside ApiRoles at class-definition time: a route
  // nobody may call is a mistake to surface while writing it, not a 403 to
  // debug in production.
  return ApiRoles(...roles);
}

/**
 * Any authenticated user, regardless of role (T2.14) — logout, `/me`, and
 * the other routes whose only requirement is a live session. Sets the same
 * single-source metadata as `@ApiRoles('any')`; see `Roles` above.
 */
export function AnyRole(): MethodDecorator & ClassDecorator {
  return ApiRoles('any');
}
