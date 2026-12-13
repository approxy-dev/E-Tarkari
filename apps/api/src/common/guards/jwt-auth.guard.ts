import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
// Value imports: all three are constructor parameters, and decorator
// metadata erases type-only imports, which leaves Nest unable to resolve
// them at boot.
import { Reflector } from '@nestjs/core';
import { SessionService } from '../../auth/session.service.js';
import { TokenService } from '../../auth/token.service.js';
import { ACCESS_COOKIE, cookieValue } from '../../auth/console-cookies.js';
import { apiRolesFor, optionalAuthFor } from '../decorators/api-roles.decorator.js';
import type { AuthenticatedRequest } from '../decorators/current-user.decorator.js';
import { Errors } from '../errors/app-error.js';

/**
 * Authentication for every route, registered globally (`APP_GUARD`) in
 * `AppModule` ahead of `RolesGuard` and `RateLimitGuard` (T2.14).
 *
 * ## Deny by default
 *
 * Every route needs a session unless it declares `@Public()`. The audience
 * comes from the same `@ApiRoles` metadata the OpenAPI document publishes
 * as `x-roles` (`@Public`/`@Roles`/`@AnyRole` are aliases over it), so the
 * enforced audience and the published audience are one value. A route with
 * no declaration at all is treated as authenticated here — 401 without a
 * token — and then refused 403 by `RolesGuard` even with one, so an
 * omission fails closed twice rather than opening the route.
 *
 * ## What authentication means
 *
 *   1. extract the token (Authorization header first, then the `et_at`
 *      cookie);
 *   2. verify it through `TokenService` (signature, algorithm, issuer,
 *      audience, expiry — every failure is the same `UNAUTHORIZED`, and a
 *      purpose token such as an MFA token is refused there);
 *   3. refuse a token whose user or session is on the deny-list
 *      (`SessionService.isDenied(sub, sid)`), so a logout or password
 *      reset takes effect on the very next request rather than at
 *      access-token expiry;
 *   4. attach `{ id, role, sessionId, authMethod }` for `@CurrentUser()`
 *      and for `RolesGuard`, `CsrfGuard` and the user-keyed rate limits
 *      that run after this guard.
 *
 * It makes **no role decision** — that is `RolesGuard`, reading the same
 * metadata — and it does not load the user row: the token plus the
 * deny-list is the session model, and logout in particular must keep
 * working for an account suspended after issuance. Suspension takes
 * effect by revoking sessions (deny-list), not by a per-request lookup.
 *
 * ## The two ways a request proceeds unauthenticated
 *
 * - `@Public()` routes: the credential is not even read. A stale or
 *   malformed token on a public route is ignored, exactly as it was
 *   before this guard existed; answering 401 there would break clients
 *   that attach a token to every request. The one refinement (T3.06):
 *   a public route that also declares `@OptionalAuth()` *does* read a
 *   presented credential — the product list/detail widen for a caller
 *   with store access (inactive products, unapproved store) while
 *   staying anonymous-readable, so the service needs the identity
 *   when there is one. A presented-but-invalid credential there is a
 *   401, never a silent downgrade to the anonymous view (the same
 *   reasoning as enrollment below); no credential is the anonymous
 *   view. `x-roles` stays `['public']` because anonymous callers are
 *   admitted — the widening is ownership, decided in the service.
 * - `@OptionalAuth()` routes (TOTP enrollment): the caller presents
 *   either a session or a purpose token in the body. An absent credential
 *   proceeds unauthenticated and the service enforces the purpose token;
 *   a presented-but-invalid one is still a 401, because "optional" means
 *   the credential may be absent, not that a bad one is ignored — a
 *   stolen expired cookie must not silently downgrade the request to the
 *   body-token path.
 *
 * ## Header wins over cookie, and a bad header is not rescued by a cookie
 *
 * When both are present the header decides. A client that explicitly sent
 * a token must get the answer for *that* token; silently falling back to
 * a cookie the browser attached would authenticate a request the client
 * believed was anonymous-or-other, which is how confused-deputy bugs
 * start. `authMethod` records which form won, because only the cookie
 * form needs CSRF protection (`CsrfGuard`).
 *
 * This replaces the route-level `BearerAuthGuard`/`OptionalBearerAuthGuard`
 * of T2.12/T2.13: the authentication logic is unchanged, it just runs for
 * every route now instead of the ones that opted in.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    private readonly sessions: SessionService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return false;

    const roles = apiRolesFor(this.reflector, context);
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (roles?.includes('public')) {
      // Public + optional-auth (T3.06 product reads): anonymous is
      // admitted, but a presented credential is verified and attached
      // so the service can widen the view for a caller with store
      // access. A bad presented credential is a 401, not a downgrade.
      if (optionalAuthFor(this.reflector, context) && hasPresentedCredential(request)) {
        await authenticateRequest(request, this.tokens, this.sessions);
      }
      return true;
    }

    if (optionalAuthFor(this.reflector, context) && !hasPresentedCredential(request)) {
      return true;
    }

    await authenticateRequest(request, this.tokens, this.sessions);
    return true;
  }
}

/** Whether the request carries a session credential in either form. */
function hasPresentedCredential(request: AuthenticatedRequest): boolean {
  return (
    bearerToken(request.headers.authorization) !== null ||
    cookieValue(request.headers.cookie, ACCESS_COOKIE) !== null
  );
}

/** Verifies the presented token and attaches the identity. Throws 401. */
async function authenticateRequest(
  request: AuthenticatedRequest,
  tokens: TokenService,
  sessions: SessionService,
): Promise<void> {
  const bearer = bearerToken(request.headers.authorization);
  const cookie = bearer === null ? cookieValue(request.headers.cookie, ACCESS_COOKIE) : null;
  const token = bearer ?? cookie;
  if (token === null) throw Errors.unauthorized();

  // Throws UNAUTHORIZED for expired, tampered, wrong-alg, malformed and
  // purpose tokens alike; the reason stays in the log, never in the response.
  const verified = await tokens.verify(token);

  if (await sessions.isDenied(verified.userId, verified.sessionId)) {
    // The session was revoked out from under this token (logout, password
    // reset, refresh reuse). Same answer as a bad token: the client only
    // needs to know it must sign in again.
    throw Errors.unauthorized();
  }

  request.user = {
    id: verified.userId,
    role: verified.role,
    sessionId: verified.sessionId,
    authMethod: bearer !== null ? 'bearer' : 'cookie',
  };
}

/**
 * The token from an `Authorization` header, or null.
 *
 * Strict on purpose: exactly the `Bearer` scheme (any case, per RFC 7235),
 * exactly one token, no embedded whitespace. Accepting near-misses — a bare
 * token, two values, a query-string fallback — multiplies the shapes a
 * client can send and the shapes an attacker can probe, for no client that
 * follows the contract.
 */
export function bearerToken(header: string | string[] | undefined): string | null {
  if (typeof header !== 'string') return null;
  const match = /^Bearer[ \t]+([^ \t]+)$/i.exec(header.trim());
  return match?.[1] ?? null;
}
