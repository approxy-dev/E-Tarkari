import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
// Value import: `Reflector` is a constructor parameter, and decorator
// metadata erases type-only imports, which leaves Nest unable to resolve
// it at boot.
import { Reflector } from '@nestjs/core';
import { apiRolesFor, optionalAuthFor } from '../decorators/api-roles.decorator.js';
import type { AuthenticatedRequest } from '../decorators/current-user.decorator.js';
import { Errors } from '../errors/app-error.js';

/**
 * Authorization for every route, registered globally (`APP_GUARD`) in
 * `AppModule` immediately after `JwtAuthGuard` (T2.14).
 *
 * The audience is read from the same `@ApiRoles` metadata the OpenAPI
 * document publishes as `x-roles` — `@Public()` / `@Roles(...)` /
 * `@AnyRole()` are aliases that set that one value — so the role list a
 * client reads in the document is the role list enforced here, by
 * construction rather than by review.
 *
 * Decisions, in order:
 *
 *   - **No declaration** (`undefined`): `403 FORBIDDEN`, whoever is
 *     calling. `JwtAuthGuard` has already answered 401 to a tokenless
 *     caller, so reaching here means an authenticated (or
 *     optional-auth-anonymous) request to a route whose author forgot
 *     the audience. Failing closed turns that omission into an obvious
 *     403 in development instead of a route every signed-in user can
 *     reach in production.
 *   - **`public`**: allowed; `JwtAuthGuard` did not authenticate.
 *   - **No user on an authenticated route**: only reachable on an
 *     `@OptionalAuth()` route, where the service enforces the purpose
 *     token against the same declared audience (TOTP enrollment). Any
 *     other route without a user means the guard order was broken, and
 *     the answer is 401 rather than a guess.
 *   - **`any`**: any authenticated role.
 *   - **A role list**: the caller's role must be in it, else
 *     `403 FORBIDDEN`. The role comes from the verified token, never
 *     from the request body or a header.
 *
 * Ownership — *which* store, *whose* address — is not decided here: a
 * role says what kind of caller this is, and `OwnershipService` decides
 * whether this caller may touch that object.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return false;

    const roles = apiRolesFor(this.reflector, context);
    if (roles === undefined) throw Errors.forbidden();
    if (roles.includes('public')) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = request.user;
    if (!user) {
      if (optionalAuthFor(this.reflector, context)) return true;
      throw Errors.unauthorized();
    }

    if (roles.includes('any')) return true;
    if (roles.includes(user.role)) return true;
    throw Errors.forbidden();
  }
}
