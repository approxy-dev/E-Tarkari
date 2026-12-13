import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
// Value imports: both are constructor parameters, and decorator metadata
// erases type-only imports, which leaves Nest unable to resolve them at boot.
import { SessionService } from '../../auth/session.service.js';
import { TokenService } from '../../auth/token.service.js';
import { ACCESS_COOKIE, cookieValue } from '../../auth/console-cookies.js';
import type { AuthenticatedRequest } from '../decorators/current-user.decorator.js';
import { Errors } from '../errors/app-error.js';

/**
 * Authenticates an access token, from the `Authorization` header or the
 * console's `et_at` cookie. Nothing more.
 *
 * ## Why this exists before T2.14
 *
 * The full authorization layer — `JwtAuthGuard` with its public-route
 * handling, `RolesGuard`, ownership checks — is T2.14. Routes that need an
 * authenticated caller today (mobile logout in T2.12, the console session
 * routes in T2.13) use this guard, which does the one honest thing they
 * need:
 *
 *   1. extract the token (bearer header first, then the `et_at` cookie);
 *   2. verify it through `TokenService` (signature, algorithm, issuer,
 *      audience, expiry — every failure is the same `UNAUTHORIZED`, and a
 *      purpose token such as an MFA token is refused there);
 *   3. refuse a token whose user or session is on the deny-list, so a logout
 *      or password reset takes effect on the very next request rather than
 *      at access-token expiry;
 *   4. attach `{ id, role, sessionId, authMethod }` for `@CurrentUser()`.
 *
 * It makes **no role decision**. A route that needs one declares
 * `@ApiRoles(...)` for the document and checks the role in its service until
 * T2.14's `RolesGuard` enforces it. It also does not load the user row: the
 * token plus the deny-list is the session model, and logout in particular
 * must keep working for an account suspended after issuance.
 *
 * ## Bearer wins over cookie, and a bad bearer is not rescued by a cookie
 *
 * When both are present the header decides. A client that explicitly sent a
 * token must get the answer for *that* token; silently falling back to a
 * cookie the browser attached would authenticate a request the client
 * believed was anonymous-or-other, which is how confused-deputy bugs start.
 * `authMethod` records which form won, because only the cookie form needs
 * CSRF protection (`CsrfGuard`).
 */
@Injectable()
export class BearerAuthGuard implements CanActivate {
  constructor(
    private readonly tokens: TokenService,
    private readonly sessions: SessionService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return false;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    await authenticateRequest(request, this.tokens, this.sessions);
    return true;
  }
}

/**
 * Authenticates when a credential is present, and allows the request through
 * unauthenticated when none is.
 *
 * For the TOTP enrollment routes, whose caller is either a session or an
 * `enrollToken` in the body: the guard cannot decide which without reading
 * the (not yet validated) body, so it attaches the session identity when a
 * token was presented and leaves the enroll-token path to the service. A
 * presented-but-invalid token is still a 401 — "optional" means the
 * credential may be absent, not that a bad one is ignored, or a stolen
 * expired cookie would silently downgrade the request to the body-token
 * path.
 */
@Injectable()
export class OptionalBearerAuthGuard implements CanActivate {
  constructor(
    private readonly tokens: TokenService,
    private readonly sessions: SessionService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return false;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const presented =
      bearerToken(request.headers.authorization) !== null ||
      cookieValue(request.headers.cookie, ACCESS_COOKIE) !== null;
    if (!presented) return true;

    await authenticateRequest(request, this.tokens, this.sessions);
    return true;
  }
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
 * token, `Bearer` with two values, a query-string fallback — multiplies the
 * shapes a client can send and the shapes an attacker can probe, for no
 * client that follows the contract.
 */
export function bearerToken(header: string | string[] | undefined): string | null {
  if (typeof header !== 'string') return null;
  const match = /^Bearer[ \t]+([^ \t]+)$/i.exec(header.trim());
  return match?.[1] ?? null;
}
