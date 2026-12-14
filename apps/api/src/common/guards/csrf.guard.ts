import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { CSRF_COOKIE, CSRF_HEADER, cookieValue, csrfMatches } from '../../auth/session-cookies.js';
import type { AuthenticatedRequest } from '../decorators/current-user.decorator.js';
import { Errors } from '../errors/app-error.js';

/**
 * CSRF double-submit enforcement for cookie-authenticated routes (T2.13).
 *
 * ## When it applies
 *
 * Only to unsafe methods (POST/PATCH/PUT/DELETE) whose caller authenticated
 * with the `et_at` cookie. That scoping is the whole design:
 *
 *   - A bearer-authenticated request is not CSRF-able — a cross-site form
 *     cannot set an `Authorization` header — so requiring the header there
 *     would only break non-browser clients.
 *   - Safe methods do not change state and are exempt.
 *   - Login, register, refresh and password reset carry no session cookie
 *     to forge with and are exempt by not using this guard; they are
 *     protected by `SameSite=Strict`, CORS, and their own rate limits. (A
 *     forged refresh could at most rotate the victim's own session, and
 *     `SameSite=Strict` means the refresh cookie is not even sent
 *     cross-site.)
 *
 * The guard reads the `authMethod` the global `JwtAuthGuard` attaches
 * (T2.14); as a route guard it always runs after the global guards, so
 * the identity is present by the time it executes. On an `@OptionalAuth()`
 * route with no session presented there is no cookie session to protect
 * and the purpose-token check in the service is the answer that matters.
 */
@Injectable()
export class CsrfGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return false;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!isUnsafeMethod(request.method)) return true;
    if (request.user?.authMethod !== 'cookie') return true;

    const cookie = cookieValue(request.headers.cookie, CSRF_COOKIE);
    if (!csrfMatches(cookie, request.headers[CSRF_HEADER])) {
      throw Errors.csrfInvalid();
    }
    return true;
  }
}

/** Methods that can change state. Everything else is safe by definition. */
export function isUnsafeMethod(method: string | undefined): boolean {
  return method === 'POST' || method === 'PATCH' || method === 'PUT' || method === 'DELETE';
}
