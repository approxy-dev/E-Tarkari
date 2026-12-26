import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { z } from '../registry.js';
import { servedPath } from '../../http/routing.js';
import {
  AdminAnonymiseUserBodySchema,
  AdminAnonymiseUserResponseSchema,
  AdminPermanentDeleteBodySchema,
  AdminRestoreTemporaryDeleteBodySchema,
  AdminRestoreTemporaryDeleteResponseSchema,
  AdminRiderDeletionRequestDecisionSchema,
  AdminRiderDeletionRequestListQuerySchema,
  AdminRiderDeletionRequestListResponseSchema,
  AdminTemporaryDeleteBodySchema,
  AdminTemporaryDeleteResponseSchema,
  AdminUserDetailSchema,
  AdminUserListQuerySchema,
  AdminUserListResponseSchema,
  AdminUserStatusBodySchema,
  AdminUserStatusResponseSchema,
  CreateRiderDeletionRequestBodySchema,
  ProfileResponseSchema,
  RejectRiderDeletionRequestBodySchema,
  RiderDeletionRequestCreatedSchema,
  RiderDeletionRequestStateSchema,
  TemporaryDeletedRiderListResponseSchema,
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
    summary: 'Delete the signed-in customer’s account',
    description:
      'CUSTOMER ONLY. A rider cannot self-delete (403): a rider asks ' +
      'via `POST /me/deletion-request` and only an admin may approve, ' +
      'moving them to temporary-deleted first. For a customer this ' +
      'anonymises the account, scrubs saved addresses, removes device ' +
      'tokens, notifications and favourites, and revokes every session, ' +
      'in one transaction. Order and financial history is kept for ' +
      'accounting. The same phone can register again afterwards. ' +
      'Blocked with 409 `ACCOUNT_HAS_ACTIVE_ORDERS` while a ' +
      'non-terminal order exists, and 409 ' +
      '`ACCOUNT_ANONYMISATION_BLOCKED` (`params.blockers`: ' +
      '`pending_refund`, `open_return`) while money is still in ' +
      'motion. Cookie-authenticated callers must send the CSRF header.',
    tags: ['users'],
    'x-roles': ['customer'],
    security: [{ bearerAuth: [] }],
    responses: {
      204: { description: 'The account is deleted and every session revoked. No body.' },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      409: errorResponse(
        '`ACCOUNT_HAS_ACTIVE_ORDERS`: an order is still in progress; ' +
          '`ACCOUNT_ANONYMISATION_BLOCKED`: a refund or return is still open.',
      ),
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('me', 'deletion-request'),
    operationId: 'createRiderDeletionRequest',
    summary: 'Ask an admin to delete the rider account',
    description:
      'Rider only. Creates a pending deletion request for admin ' +
      'review — the account is NOT deleted by asking. Idempotent: ' +
      'asking again while one is pending returns the existing ' +
      'request unchanged (201 either way). Approval moves the rider ' +
      'to temporary-deleted (stage 1), never straight to permanent ' +
      'erasure, and is refused while the rider is working (online/' +
      'busy, active delivery, reserved package).',
    tags: ['users'],
    'x-roles': ['rider'],
    security: [{ bearerAuth: [] }],
    request: {
      body: {
        required: false,
        content: {
          'application/json': { schema: CreateRiderDeletionRequestBodySchema },
        },
      },
    },
    responses: {
      201: {
        description: 'The pending request (new, or the existing one on a repeat ask).',
        content: { 'application/json': { schema: RiderDeletionRequestCreatedSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('me', 'deletion-request'),
    operationId: 'getRiderDeletionRequest',
    summary: 'Get the rider’s latest deletion request',
    description:
      'Rider only. `{ request: null }` when the rider has never ' +
      'asked; otherwise the latest request with its status and, on ' +
      'rejection, the admin’s reason.',
    tags: ['users'],
    'x-roles': ['rider'],
    security: [{ bearerAuth: [] }],
    responses: {
      200: {
        description: 'The latest deletion request, or null.',
        content: { 'application/json': { schema: RiderDeletionRequestStateSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'delete',
    path: servedPath('me', 'deletion-request'),
    operationId: 'cancelRiderDeletionRequest',
    summary: 'Withdraw the pending deletion request',
    description:
      'Rider only. Cancels the pending request (kept as cancelled ' +
      'history). 404 when none is pending.',
    tags: ['users'],
    'x-roles': ['rider'],
    security: [{ bearerAuth: [] }],
    responses: {
      204: { description: 'The pending request is cancelled. No body.' },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: errorResponse('`NOT_FOUND`: no pending deletion request.'),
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
      'revokes every session of the target, so their next request is 401; ' +
      'suspending a rider also forces them offline (the temporary ' +
      'deactivate — reactivating is reversible and does not flip them ' +
      'back online). An admin cannot target themselves (403) or suspend ' +
      'another admin (403); a missing or deleted target is 404; an ' +
      'account still pending verification, or a temporary-deleted ' +
      'rider (restore is its own endpoint), is 409 ' +
      '`ACCOUNT_STATUS_CONFLICT`.',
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
      '`pending_refund`, `open_return`, `pending_payment`, ' +
      '`reserved_package`, `rider_online`). For a RIDER this refuses ' +
      '409 `ACCOUNT_STATUS_CONFLICT` unless they are already ' +
      'temporary-deleted — rider deletion is two-stage, there is no ' +
      'one-step erasure. The ' +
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
        '`ACCOUNT_ANONYMISATION_BLOCKED`: open work/money, `params.blockers` ' +
          'names each blocker; `ACCOUNT_STATUS_CONFLICT`: a rider who is ' +
          'not temporary-deleted yet.',
      ),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('admin/rider-deletion-requests', ''),
    operationId: 'adminListRiderDeletionRequests',
    summary: 'List rider deletion requests (admin)',
    description:
      'Newest first, optionally one `status`. Pending items carry live ' +
      'blockers: `blockers` stops approval (working only — ' +
      '`rider_online`, `active_delivery`, `reserved_package`), ' +
      '`permanentBlockers` would stop permanent delete (the full set, ' +
      'including `cod_outstanding`, `unpaid_earnings`, `open_payout`). ' +
      'Phone masked to last four.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: { query: AdminRiderDeletionRequestListQuerySchema },
    responses: {
      200: {
        description: 'The deletion-request queue.',
        content: {
          'application/json': { schema: AdminRiderDeletionRequestListResponseSchema },
        },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('admin/rider-deletion-requests', '{id}/approve'),
    operationId: 'adminApproveRiderDeletionRequest',
    summary: 'Approve a rider deletion request (admin)',
    description:
      'Stage 1: moves the rider to temporary-deleted (suspended, ' +
      'forced offline, sessions revoked, login blocked, nothing ' +
      'erased) — NOT permanent deletion. Refused 409 ' +
      '`ACCOUNT_ANONYMISATION_BLOCKED` naming the working blockers ' +
      'while the rider is online/busy, on an active delivery or ' +
      'holding a reserved package; the request stays pending. ' +
      'Remaining COD/unpaid earnings/open payout do not block ' +
      'approval. A decided request is 409 `ACCOUNT_STATUS_CONFLICT`.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: {
      params: z.object({
        id: z.string().uuid().openapi({ description: 'The deletion request id.' }),
      }),
    },
    responses: {
      200: {
        description: 'The approved request; the rider is temporary-deleted.',
        content: {
          'application/json': { schema: AdminRiderDeletionRequestDecisionSchema },
        },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: errorResponse('`FORBIDDEN` or `CSRF_INVALID`.'),
      404: errorResponse('`NOT_FOUND`: no such deletion request.'),
      409: errorResponse(
        '`ACCOUNT_ANONYMISATION_BLOCKED`: rider working, `params.blockers` ' +
          'names each; `ACCOUNT_STATUS_CONFLICT`: already decided.',
      ),
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('admin/rider-deletion-requests', '{id}/reject'),
    operationId: 'adminRejectRiderDeletionRequest',
    summary: 'Reject a rider deletion request (admin)',
    description:
      'Reason required and shown to the rider. The account is ' +
      'unchanged. A decided request is 409 `ACCOUNT_STATUS_CONFLICT`.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: {
      params: z.object({
        id: z.string().uuid().openapi({ description: 'The deletion request id.' }),
      }),
      body: {
        required: true,
        content: { 'application/json': { schema: RejectRiderDeletionRequestBodySchema } },
      },
    },
    responses: {
      200: {
        description: 'The rejected request.',
        content: {
          'application/json': { schema: AdminRiderDeletionRequestDecisionSchema },
        },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: errorResponse('`FORBIDDEN` or `CSRF_INVALID`.'),
      404: errorResponse('`NOT_FOUND`: no such deletion request.'),
      409: errorResponse('`ACCOUNT_STATUS_CONFLICT`: already decided.'),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('admin/temporary-deleted-riders', ''),
    operationId: 'adminListTemporaryDeletedRiders',
    summary: 'List the Temporary Deleted section (admin)',
    description:
      'Riders in stage-1 deletion, newest first, each with the live ' +
      'blockers that still stop permanent delete. Restore or ' +
      'permanently delete from here.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    responses: {
      200: {
        description: 'The Temporary Deleted section.',
        content: {
          'application/json': { schema: TemporaryDeletedRiderListResponseSchema },
        },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('admin/users', '{id}/temporary-delete'),
    operationId: 'adminTemporaryDeleteRider',
    summary: 'Temporary-delete a rider (admin, stage 1)',
    description:
      'Moves a rider to the Temporary Deleted section: suspended, ' +
      'forced offline, sessions revoked, login/refresh blocked, ' +
      'nothing erased, restorable. Refused 409 ' +
      '`ACCOUNT_ANONYMISATION_BLOCKED` while working ' +
      '(`rider_online`, `active_delivery`, `reserved_package`); ' +
      'remaining COD/unpaid/payout do not block this stage. ' +
      'Non-rider or already temporary-deleted is 409 ' +
      '`ACCOUNT_STATUS_CONFLICT`.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: {
      params: z.object({ id: z.string().uuid().openapi({ description: 'The rider user id.' }) }),
      body: {
        required: true,
        content: { 'application/json': { schema: AdminTemporaryDeleteBodySchema } },
      },
    },
    responses: {
      200: {
        description: 'The rider in temporary-deleted.',
        content: { 'application/json': { schema: AdminTemporaryDeleteResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: errorResponse('`FORBIDDEN` (self-target) or `CSRF_INVALID`.'),
      404: errorResponse('`NOT_FOUND`: no live account with that id.'),
      409: errorResponse(
        '`ACCOUNT_ANONYMISATION_BLOCKED`: rider working; ' +
          '`ACCOUNT_STATUS_CONFLICT`: non-rider or already temporary-deleted.',
      ),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('admin/users', '{id}/restore-temporary-delete'),
    operationId: 'adminRestoreTemporaryDeletedRider',
    summary: 'Restore a temporary-deleted rider (admin)',
    description:
      'Account active again; rider stays offline until they go ' +
      'online themselves; old sessions stay revoked. A rider who is ' +
      'not temporary-deleted is 409 `ACCOUNT_STATUS_CONFLICT`.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: {
      params: z.object({ id: z.string().uuid().openapi({ description: 'The rider user id.' }) }),
      body: {
        required: true,
        content: {
          'application/json': { schema: AdminRestoreTemporaryDeleteBodySchema },
        },
      },
    },
    responses: {
      200: {
        description: 'The restored rider account.',
        content: {
          'application/json': { schema: AdminRestoreTemporaryDeleteResponseSchema },
        },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: errorResponse('`FORBIDDEN` (self-target) or `CSRF_INVALID`.'),
      404: errorResponse('`NOT_FOUND`: no live account with that id.'),
      409: errorResponse('`ACCOUNT_STATUS_CONFLICT`: not temporary-deleted.'),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('admin/users', '{id}/permanent-delete'),
    operationId: 'adminPermanentDeleteRider',
    summary: 'Permanently delete a temporary-deleted rider (admin, stage 2)',
    description:
      'Only from temporary-deleted: an active rider answers 409 ' +
      '`ACCOUNT_STATUS_CONFLICT` (temporary-delete first). Blocked ' +
      '409 `ACCOUNT_ANONYMISATION_BLOCKED` naming every blocker ' +
      'while COD, work or money is open (`cod_outstanding`, ' +
      '`rider_online`, `active_delivery`, `reserved_package`, ' +
      '`unpaid_earnings`, `open_payout`, …). When clear, the rider ' +
      'is anonymised (KYC scrubbed, sessions revoked, history ' +
      'retained anonymised) — irreversible.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: {
      params: z.object({ id: z.string().uuid().openapi({ description: 'The rider user id.' }) }),
      body: {
        required: true,
        content: { 'application/json': { schema: AdminPermanentDeleteBodySchema } },
      },
    },
    responses: {
      200: {
        description: 'The account after permanent deletion.',
        content: { 'application/json': { schema: AdminAnonymiseUserResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: errorResponse('`FORBIDDEN` (self-target) or `CSRF_INVALID`.'),
      404: errorResponse('`NOT_FOUND`: no live account with that id.'),
      409: errorResponse(
        '`ACCOUNT_ANONYMISATION_BLOCKED`: COD/work/money open; ' +
          '`ACCOUNT_STATUS_CONFLICT`: not temporary-deleted.',
      ),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
