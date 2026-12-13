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
}

/** A request that an auth guard has populated. */
export interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUser;
}

/**
 * Injects the authenticated caller into a handler.
 *
 * Throws `UNAUTHORIZED` when no guard populated the request. That case is a
 * programming error — a handler asking for the caller without declaring a
 * guard — and answering 401 is the safe failure: the alternative is a handler
 * running with an undefined user and deciding for itself what that means.
 */
export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthenticatedUser => {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!request.user) throw Errors.unauthorized();
    return request.user;
  },
);
