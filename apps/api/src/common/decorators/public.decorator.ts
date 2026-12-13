import { ApiRoles } from './api-roles.decorator.js';

/**
 * No authentication at all (T2.14).
 *
 * An alias, not a second mechanism: it sets the same metadata `@ApiRoles`
 * sets, which is the single source of both the OpenAPI `x-roles` extension
 * and what `JwtAuthGuard`/`RolesGuard` enforce. A `@Public()` route is
 * therefore published as `x-roles: ['public']` and enforced as public by
 * construction — the two cannot drift apart.
 *
 * The global guards deny by default, so this decorator is the *only* way a
 * route becomes reachable without a session. Adding it is a reviewed
 * decision: the public list is health/readiness, app config, and the
 * pre-session auth steps (OTP, login, refresh, password reset).
 */
export function Public(): MethodDecorator & ClassDecorator {
  return ApiRoles('public');
}
