import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { z } from '../registry.js';
import { servedPath } from '../../http/routing.js';
import {
  AdminUserStatusBodySchema,
  AdminUserStatusResponseSchema,
  ProfileResponseSchema,
  UpdateProfileBodySchema,
} from '../schemas/users.schema.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the profile, account-deletion and admin-status operations
 * (T2.15). The `x-roles` values duplicate the controllers' declarations;
 * `compareRoutes` checks the two agree at boot.
 */

function errorResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: ErrorEnvelopeSchema } },
  };
}

export function registerUsersPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: servedPath('me', ''),
    operationId: 'getProfile',
    summary: 'Get the signed-in user’s profile',
    description:
      'The full phone number is returned: it is the caller’s own. A session ' +
      'whose account no longer exists answers 401.',
    tags: ['users'],
    'x-roles': ['any'],
    security: [{ bearerAuth: [] }],
    responses: {
      200: {
        description: 'The caller’s profile.',
        content: { 'application/json': { schema: ProfileResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'patch',
    path: servedPath('me', ''),
    operationId: 'updateProfile',
    summary: 'Update the signed-in user’s profile',
    description:
      'Partial update of `fullName`, `preferredLanguage` and `email`. ' +
      'Changing the email clears its verification; sending the current ' +
      'email back does not. A duplicate live email is 409 `EMAIL_TAKEN`. ' +
      'Cookie-authenticated callers must send the CSRF header.',
    tags: ['users'],
    'x-roles': ['any'],
    security: [{ bearerAuth: [] }],
    request: {
      body: {
        required: true,
        content: { 'application/json': { schema: UpdateProfileBodySchema } },
      },
    },
    responses: {
      200: {
        description: 'The updated profile.',
        content: { 'application/json': { schema: ProfileResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: errorResponse('`CSRF_INVALID`: cookie session without the CSRF header.'),
      409: errorResponse('`EMAIL_TAKEN`: another live account uses that email.'),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'delete',
    path: servedPath('me', ''),
    operationId: 'deleteAccount',
    summary: 'Delete the signed-in customer’s account',
    description:
      'Anonymises the account, scrubs saved addresses, removes device ' +
      'tokens and revokes every session, in one transaction. Order history ' +
      'is kept for accounting. The same phone can register again ' +
      'afterwards. Blocked with 409 `ACCOUNT_HAS_ACTIVE_ORDERS` while a ' +
      'non-terminal order exists. Cookie-authenticated callers must send ' +
      'the CSRF header.',
    tags: ['users'],
    'x-roles': ['customer'],
    security: [{ bearerAuth: [] }],
    responses: {
      204: { description: 'The account is deleted and every session revoked. No body.' },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      409: errorResponse('`ACCOUNT_HAS_ACTIVE_ORDERS`: an order is still in progress.'),
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'patch',
    path: servedPath('admin/users', '{id}/status'),
    operationId: 'adminUpdateUserStatus',
    summary: 'Suspend or reactivate an account (admin)',
    description:
      'The reason is required and recorded in the audit log. Suspending ' +
      'revokes every session of the target, so their next request is 401. ' +
      'An admin cannot target themselves (403) or suspend another admin ' +
      '(403); a missing or deleted target is 404; an account still pending ' +
      'verification is 409 `ACCOUNT_STATUS_CONFLICT`.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: {
      params: z.object({
        id: z.string().uuid().openapi({ description: 'The target user id.' }),
      }),
      body: {
        required: true,
        content: { 'application/json': { schema: AdminUserStatusBodySchema } },
      },
    },
    responses: {
      200: {
        description: 'The account after the change.',
        content: { 'application/json': { schema: AdminUserStatusResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: errorResponse('`FORBIDDEN` (self-target or suspending an admin) or `CSRF_INVALID`.'),
      404: errorResponse('`NOT_FOUND`: no live account with that id.'),
      409: errorResponse('`ACCOUNT_STATUS_CONFLICT`: the account is pending verification.'),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
