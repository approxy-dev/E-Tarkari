import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { z } from '../registry.js';
import { servedPath } from '../../http/routing.js';
import {
  AdminAnonymiseUserBodySchema,
  AdminAnonymiseUserResponseSchema,
  AdminUserDetailSchema,
  AdminUserListQuerySchema,
  AdminUserListResponseSchema,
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
 * Registers the profile, account-deletion and admin user operations
 * (T2.15, T7.01). The `x-roles` values duplicate the controllers'
 * declarations; `compareRoutes` checks the two agree at boot.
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
    summary: 'Delete the signed-in customer’s or rider’s account',
    description:
      'Anonymises the account, scrubs saved addresses, removes device ' +
      'tokens, notifications and favourites, and revokes every session, ' +
      'in one transaction. For a rider it also expires KYC and destroys ' +
      'the rider identity numbers and documents, as admin anonymisation ' +
      'does. Order and financial history is kept for accounting. The ' +
      'same phone can register again afterwards. A customer is blocked ' +
      'with 409 `ACCOUNT_HAS_ACTIVE_ORDERS` while a non-terminal order ' +
      'exists, and 409 `ACCOUNT_ANONYMISATION_BLOCKED` ' +
      '(`params.blockers`: `pending_refund`, `open_return`) while money ' +
      'is still in motion. A rider is blocked with 409 ' +
      '`ACCOUNT_ANONYMISATION_BLOCKED` (`params.blockers`: ' +
      '`active_delivery`, `reserved_package`, `unpaid_earnings`, ' +
      '`open_payout`, `cod_outstanding`) while a delivery or package ' +
      'reservation is live or earnings, a payout or COD cash is ' +
      'unsettled. Cookie-authenticated callers must send the CSRF header.',
    tags: ['users'],
    'x-roles': ['customer', 'rider'],
    security: [{ bearerAuth: [] }],
    responses: {
      204: { description: 'The account is deleted and every session revoked. No body.' },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      409: errorResponse(
        '`ACCOUNT_HAS_ACTIVE_ORDERS`: a customer order is still in progress; ' +
          '`ACCOUNT_ANONYMISATION_BLOCKED`: a refund or return is still open, ' +
          'or a rider delivery/reservation/earning/payout/COD balance is unsettled.',
      ),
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

  registry.registerPath({
    method: 'get',
    path: servedPath('admin/users', ''),
    operationId: 'adminListUsers',
    summary: 'List/search accounts (admin)',
    description:
      'Keyset page, newest first. Filter by `role`/`status`; `query` ' +
      'searches name/email substring, or — digits only, at least 4 — ' +
      'the end of the stored phone number. Phone numbers are masked ' +
      'to the last four digits in every answer; deleted accounts are ' +
      'never listed.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: { query: AdminUserListQuerySchema },
    responses: {
      200: {
        description: 'One page of accounts.',
        content: { 'application/json': { schema: AdminUserListResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('admin/users', '{id}'),
    operationId: 'adminGetUser',
    summary: 'Get one account with linkage summaries (admin)',
    description:
      'Profile (phone masked last-4, email in full), wallet balance, ' +
      'order counts as customer/store/rider, owned and staffed stores, ' +
      'and the linked rider summary. Never password/MFA/TOTP/OTP ' +
      'material. A missing or deleted account is 404.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: {
      params: z.object({
        id: z.string().uuid().openapi({ description: 'The target user id.' }),
      }),
    },
    responses: {
      200: {
        description: 'The account detail.',
        content: { 'application/json': { schema: AdminUserDetailSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: errorResponse('`NOT_FOUND`: no live account with that id.'),
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('admin/users', '{id}/anonymise'),
    operationId: 'adminAnonymiseUser',
    summary: 'Anonymise an account (admin)',
    description:
      'Admin-mediated erasure for any non-admin role (ADR 0023): name, ' +
      'phone and email scrubbed, password/MFA/recovery material ' +
      'removed, sessions revoked, owned stores closed, rider KYC ' +
      'expired with identity numbers overwritten. Order and financial ' +
      'rows are retained anonymised. Blocked with 409 ' +
      '`ACCOUNT_ANONYMISATION_BLOCKED` while work or money is open — ' +
      '`params.blockers` names every blocker comma-joined ' +
      '(`open_customer_orders`, `open_store_orders`, ' +
      '`active_delivery`, `unpaid_earnings`, `open_payout`, ' +
      '`cod_outstanding`, `unsettled_settlement`, `wallet_balance`, ' +
      '`pending_refund`, `open_return`, `pending_payment`). The ' +
      'reason is required and recorded in the audit log. An admin ' +
      'cannot target themselves or another admin (403); a missing or ' +
      'deleted target is 404. Cookie-authenticated callers must send ' +
      'the CSRF header.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: {
      params: z.object({
        id: z.string().uuid().openapi({ description: 'The target user id.' }),
      }),
      body: {
        required: true,
        content: { 'application/json': { schema: AdminAnonymiseUserBodySchema } },
      },
    },
    responses: {
      200: {
        description: 'The account after anonymisation.',
        content: { 'application/json': { schema: AdminAnonymiseUserResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: errorResponse('`FORBIDDEN` (self-target or another admin) or `CSRF_INVALID`.'),
      404: errorResponse('`NOT_FOUND`: no live account with that id.'),
      409: errorResponse(
        '`ACCOUNT_ANONYMISATION_BLOCKED`: open work/money; `params.blockers` names each blocker.',
      ),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
