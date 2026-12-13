import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { UserRole } from '@etarkari/shared/enums';
import type { Request } from 'express';
import { Errors } from '../errors/app-error.js';

/**
 * The authenticated caller, as attached to the request by an auth guard.
 *
 * `id` is the user id and `sessionId` is the refresh-token family (`sid`
 * claim) the access token was minted for. Both come from the verified token,
 * never from the request body or a header the client can set directly.
 */
export interface AuthenticatedUser {
  id: string;
  role: UserRole;
  sessionId: string;
  /**
   * How the access token arrived: an `Authorization` header the client set
   * deliberately, or the `et_at` cookie the browser attaches automatically.
   * Only the cookie form is CSRF-able, so `CsrfGuard` keys on this. The
   * global `JwtAuthGuard` always sets it (T2.14); it stays optional in the
   * type for test doubles that fabricate a caller, where absence means
   * bearer, the non-CSRF-able form.
   */
  authMethod?: 'bearer' | 'cookie';
}

/** A request that an auth guard has populated. */
export interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUser;
}

/**
 * Injects the authenticated caller into a handler.
 *
 * Throws `UNAUTHORIZED` when no guard populated the request. Since T2.14
 * the global guard populates it on every non-public route, so that case is
 * a programming error — a handler asking for the caller on a `@Public()` or
 * anonymous `@OptionalAuth()` route — and answering 401 is the safe
 * failure: the alternative is a handler running with an undefined user and
 * deciding for itself what that means.
 */
/**
 * The caller when one presented a credential, else `undefined` — for
 * `@Public()` + `@OptionalAuth()` routes (T3.06 product reads), where
 * anonymous is admitted and a verified identity only widens the view.
 * The guard has already verified any presented credential (a bad one
 * was a 401), so `undefined` here genuinely means anonymous.
 */
export const OptionalCurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthenticatedUser | undefined => {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    return request.user;
  },
);

export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthenticatedUser => {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!request.user) throw Errors.unauthorized();
    return request.user;
  },
);
