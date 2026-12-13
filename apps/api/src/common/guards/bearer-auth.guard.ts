import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
// Value imports: both are constructor parameters, and decorator metadata
// erases type-only imports, which leaves Nest unable to resolve them at boot.
import { SessionService } from '../../auth/session.service.js';
import { TokenService } from '../../auth/token.service.js';
import type { AuthenticatedRequest } from '../decorators/current-user.decorator.js';
import { Errors } from '../errors/app-error.js';

/**
 * Authenticates a bearer access token. Nothing more.
 *
 * ## Why this exists in T2.12 and not T2.14
 *
 * `POST /auth/logout` and `POST /auth/logout-all` are "any authenticated" in
 * the spec, but the full authorization layer — `JwtAuthGuard` with its
 * public-route handling, `RolesGuard`, ownership checks — is T2.14. Shipping
 * logout without authentication would let anyone revoke anyone's session by
 * presenting a refresh token, and shipping it behind a guard that pretends to
 * be the finished authorization layer would be worse. So this guard does the
 * one honest thing those two routes need today:
 *
 *   1. parse `Authorization: Bearer <token>` strictly;
 *   2. verify the token through `TokenService` (signature, algorithm, issuer,
 *      audience, expiry — every failure is the same `UNAUTHORIZED`);
 *   3. refuse a token whose user or session is on the deny-list, so a logout
 *      or logout-all takes effect on the very next request rather than at
 *      access-token expiry;
 *   4. attach `{ id, role, sessionId }` for `@CurrentUser()`.
 *
 * It makes **no role decision**. A route that needs one declares
 * `@ApiRoles(...)` for the document today and gets enforcement from T2.14's
 * `RolesGuard`, which can reuse this verification step. Until then, only
 * routes whose audience is genuinely "any authenticated user" may use it.
 *
 * It also does not load the user row. The token plus the deny-list is the
 * session model: an account suspended after issuance is cut off by revoking
 * its sessions (which writes the deny entry), not by a database read on
 * every request. Logout in particular must keep working for a suspended
 * account — ending a session is never the thing to refuse.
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
    const token = bearerToken(request.headers.authorization);
    if (token === null) throw Errors.unauthorized();

    // Throws UNAUTHORIZED for expired, tampered, wrong-alg and malformed
    // tokens alike; the reason stays in the log, never in the response.
    const verified = await this.tokens.verify(token);

    if (await this.sessions.isDenied(verified.userId, verified.sessionId)) {
      // The session was revoked out from under this token (logout,
      // logout-all, refresh reuse). Same answer as a bad token: the client
      // only needs to know it must sign in again.
      throw Errors.unauthorized();
    }

    request.user = {
      id: verified.userId,
      role: verified.role,
      sessionId: verified.sessionId,
    };
    return true;
  }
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
