import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import { z } from '../registry.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  AdminRiderDetailSchema,
  AdminRiderListQuerySchema,
  AdminRiderListResponseSchema,
  AdminRiderSummarySchema,
  ApproveRiderKycBodySchema,
  RejectRiderKycBodySchema,
  ReviewRiderDocumentBodySchema,
  RiderDocumentReviewResponseSchema,
  UpdateRiderCommissionBodySchema,
} from '../schemas/rider.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the admin KYC-review operations (T6.02). The
 * `x-roles` values duplicate `AdminRidersController`'s
 * class-level `@Roles('admin')`; `compareRoutes` checks the two
 * agree at boot. The KYC state machine is documented on each
 * operation and in `admin-riders.rules.ts`; illegal transitions
 * are 409 `KYC_STATUS_CONFLICT`.
 */

function errorResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: ErrorEnvelopeSchema } },
  };
}

const riderIdParam = z.object({
  id: z.string().uuid().openapi({ description: 'The rider profile id.' }),
});

const riderDocumentParams = z.object({
  id: z.string().uuid().openapi({ description: 'The rider profile id.' }),
  docType: z
    .enum(['nid_front', 'nid_back', 'license', 'vehicle_registration', 'vehicle_photo', 'selfie'])
    .openapi({ description: 'Which KYC document this is; one per type.' }),
});

const NOT_FOUND_RESPONSE = errorResponse('`NOT_FOUND`: no such rider profile.');
const CONFLICT_RESPONSE = errorResponse(
  '`KYC_STATUS_CONFLICT`: the rider’s current KYC status does not allow ' +
    'this decision (params carry `fromStatus`/`toStatus`).',
);

function ok(description: string, schema: z.ZodType) {
  return { description, content: { 'application/json': { schema } } };
}

export function registerAdminRidersPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: servedPath('admin/riders', ''),
    operationId: 'listAdminRiders',
    summary: 'List riders (admin KYC queue)',
    description:
      'Admin only. Keyset pages oldest first; `kycStatus=pending` is ' +
      'the review queue in onboarding order, filterable further by ' +
      'availability and vehicle type. Identity numbers are masked ' +
      'last-4 (null for undecryptable seed rows); no document URLs ' +
      'are minted for a list.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: { query: AdminRiderListQuerySchema },
    responses: {
      200: ok('One page of riders.', AdminRiderListResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('admin/riders', '{id}'),
    operationId: 'getAdminRider',
    summary: 'Get one rider with signed document URLs (admin)',
    description:
      'Admin only. The full profile with masked identity numbers and ' +
      'each attached document carrying a signed download URL minted ' +
      'for this read, expiring within five minutes and bound to the ' +
      'requesting admin. The URL is a bearer capability — never log ' +
      'or share it; fetching it is audited. There is no public URL.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: { params: riderIdParam },
    responses: {
      200: ok('The rider with documents and signed URLs.', AdminRiderDetailSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('admin/riders', '{id}/kyc/approve'),
    operationId: 'adminApproveRiderKyc',
    summary: 'Approve a rider’s KYC',
    description:
      'Admin only. `pending`/`rejected`/`expired` → `approved`; ' +
      'approving an approved rider is 409. Requires the `nid_front` ' +
      'and `license` documents attached and not rejected and a ' +
      'licence expiry still in the future, otherwise 422. Stamps ' +
      'the reviewer, clears any rejection reason, and never puts ' +
      'the rider online. An optional `reason` is recorded in the ' +
      'audit log (`rider.kyc_approve`). Cookie-authenticated ' +
      'callers must send the CSRF header.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: {
      params: riderIdParam,
      body: {
        required: true,
        content: { 'application/json': { schema: ApproveRiderKycBodySchema } },
      },
    },
    responses: {
      200: ok('The approved rider.', AdminRiderSummarySchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      409: CONFLICT_RESPONSE,
      422: errorResponse(
        '`VALIDATION_ERROR` or `KYC_DOCUMENTS_INCOMPLETE`: required ' +
          'documents are missing/rejected (params name them) or the ' +
          'licence has expired. Nothing changed.',
      ),
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('admin/riders', '{id}/kyc/reject'),
    operationId: 'adminRejectRiderKyc',
    summary: 'Reject (or revoke) a rider’s KYC',
    description:
      'Admin only. `pending`/`approved`/`expired` → `rejected`, ' +
      'forcing the rider `offline` in the same statement; rejecting ' +
      'a rejected rider is 409. `reason` is required, stored on the ' +
      'profile, shown to the rider on `GET /me/rider`, and audited ' +
      '(`rider.kyc_reject`). Cookie-authenticated callers must send ' +
      'the CSRF header.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: {
      params: riderIdParam,
      body: {
        required: true,
        content: { 'application/json': { schema: RejectRiderKycBodySchema } },
      },
    },
    responses: {
      200: ok('The rejected rider, offline.', AdminRiderSummarySchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      409: CONFLICT_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'patch',
    path: servedPath('admin/riders', '{id}/documents/{docType}'),
    operationId: 'adminReviewRiderDocument',
    summary: 'Review one KYC document',
    description:
      'Admin only. Sets one attached document to `pending`, ' +
      '`approved` or `rejected` (`reason` required when rejecting, ' +
      'audited as `rider.document_review`); the status it already ' +
      'has is 409, and a document type never attached is 404. ' +
      'Moving a document out of `approved` on an approved profile ' +
      'returns the profile to `pending` and forces the rider ' +
      'offline; approving a document never auto-approves the ' +
      'profile. Cookie-authenticated callers must send the CSRF header.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: {
      params: riderDocumentParams,
      body: {
        required: true,
        content: { 'application/json': { schema: ReviewRiderDocumentBodySchema } },
      },
    },
    responses: {
      200: ok('The reviewed document and profile state.', RiderDocumentReviewResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: errorResponse('`NOT_FOUND`: no such rider, or no such document attached.'),
      409: CONFLICT_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'patch',
    path: servedPath('admin/riders', '{id}/commission'),
    operationId: 'adminUpdateRiderCommission',
    summary: 'Edit a rider’s commission config',
    description:
      'Admin only. `riderCommissionRate` is a decimal-string ' +
      'percentage 0–100 and `perDeliveryBonus` a decimal-string NPR ' +
      'amount 0–10000; at least one is required. Allowed in any KYC ' +
      'status. A changed value is audited by the DB trigger ' +
      '(`riders.update`); sending the current values is a no-op ' +
      'success. Cookie-authenticated callers must send the CSRF header.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: {
      params: riderIdParam,
      body: {
        required: true,
        content: { 'application/json': { schema: UpdateRiderCommissionBodySchema } },
      },
    },
    responses: {
      200: ok('The rider with the new commission config.', AdminRiderSummarySchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
