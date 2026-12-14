import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import { z } from '../registry.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  AdminOfferListQuerySchema,
  AdminOfferListResponseSchema,
  CreateOfferBodySchema,
  OfferDecisionBodySchema,
  OfferResponseSchema,
  PublicOfferDetailSchema,
  StoreOfferListQuerySchema,
  StoreOfferListResponseSchema,
  UpdateOfferBodySchema,
} from '../schemas/offers.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the offer operations (T4.06). The `x-roles` values
 * duplicate the controllers' declarations; `compareRoutes`
 * checks the two agree at boot. Store writes are
 * admin/owner/manager (plain staff reach the service for the
 * clearer 403; cross-store is the ownership 404); the store list
 * is public with the explicit `management=true` widening; admin
 * operations are admin-only.
 */

function errorResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: ErrorEnvelopeSchema } },
  };
}

const storeIdParam = z.object({
  id: z.string().uuid().openapi({ description: 'The store id.' }),
});
const storeOfferParams = z.object({
  id: z.string().uuid().openapi({ description: 'The store id.' }),
  offerId: z.string().uuid().openapi({ description: 'The offer id.' }),
});
const offerIdParam = z.object({
  id: z.string().uuid().openapi({ description: 'The offer id.' }),
});

const STORE_ROLES = ['admin', 'store_owner', 'store_staff'] as const;
const NOT_FOUND_RESPONSE = errorResponse(
  '`NOT_FOUND`: no such store or offer — including an offer belonging to another store, ' +
    'a platform offer under a store path, or a store offer under the admin CRUD.',
);
const CODE_TAKEN_RESPONSE = errorResponse(
  '`COUPON_CODE_TAKEN`: another offer already holds that code (codes are globally unique).',
);
const CONFLICT_RESPONSE = errorResponse(
  '`OFFER_STATUS_CONFLICT`: the offer’s approval state does not allow this decision ' +
    '(params carry `fromStatus`/`toStatus`); platform offers cannot be approved/rejected.',
);

function ok(description: string, schema: z.ZodType) {
  return { description, content: { 'application/json': { schema } } };
}

export function registerOffersPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'post',
    path: servedPath('stores', '{id}/offers'),
    operationId: 'createStoreOffer',
    summary: 'Create a store offer (starts pending approval)',
    description:
      'Admin, the store owner, or a manager of the store; plain staff get ' +
      '403 and another store’s owner 404. The offer always starts ' +
      '`pending` — invisible in the public list and unredeemable at ' +
      'checkout — until an admin approves it. `code: null` is an ' +
      'auto-applied sale; a code is stored upper-cased and must be ' +
      'globally unique (409 `COUPON_CODE_TAKEN`). Targets are one kind ' +
      '(products of this store only, or categories); mixing kinds, a ' +
      'cross-store product, a free-delivery cap, or `fundedBy: platform` ' +
      'is 422. Cookie-authenticated callers must send the CSRF header.',
    tags: ['offers'],
    'x-roles': [...STORE_ROLES],
    security: [{ bearerAuth: [] }],
    request: {
      params: storeIdParam,
      body: {
        required: true,
        content: { 'application/json': { schema: CreateOfferBodySchema } },
      },
    },
    responses: {
      201: ok('The created offer, `approval: pending`.', OfferResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      409: CODE_TAKEN_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('stores', '{id}/offers'),
    operationId: 'listStoreOffers',
    summary: 'List a store’s offers (public, or management)',
    description:
      'Public: anonymous shoppers list the approved, active, in-window, ' +
      'not-exhausted offers usable at an approved store — its own plus ' +
      'platform offers — soonest-ending first, keyset-paginated. ' +
      '`code: null` (`autoApplied: true`) is a sale that applies without ' +
      'a code; a code offer must be presented at checkout. With ' +
      '`management=true` a signed-in caller with store access (owner, ' +
      'staff, admin) instead gets every offer of this store in every ' +
      'approval state, full shape, newest first (anonymous 401, anyone ' +
      'else 404); `approval` filters that view only. An unapproved store ' +
      'is 404 in the public view.',
    tags: ['offers'],
    'x-roles': ['public'],
    request: { params: storeIdParam, query: StoreOfferListQuerySchema },
    responses: {
      200: ok('One page of offers.', StoreOfferListResponseSchema),
      401: errorResponse('`UNAUTHORIZED`: `management=true` needs a signed-in caller.'),
      404: NOT_FOUND_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('stores', '{id}/offers/{offerId}'),
    operationId: 'getStoreOffer',
    summary: 'Get one store offer (management)',
    description:
      'Admin, the owner, or staff of the store (plain staff included — ' +
      'reads are not manager-only). Another store’s offer, and a platform ' +
      'offer, are the same 404 as missing.',
    tags: ['offers'],
    'x-roles': [...STORE_ROLES],
    security: [{ bearerAuth: [] }],
    request: { params: storeOfferParams },
    responses: {
      200: ok('The offer.', OfferResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'patch',
    path: servedPath('stores', '{id}/offers/{offerId}'),
    operationId: 'updateStoreOffer',
    summary: 'Update a store offer (material edits re-pend)',
    description:
      'Admin, the owner, or a manager; plain staff 403, cross-store 404. ' +
      'The merged state must satisfy every create rule. A material ' +
      'change — anything except an `isActive`-only toggle, and except a ' +
      'no-op — returns an approved offer to `pending` approval and ' +
      'resubmits a rejected one, so approved terms cannot be edited ' +
      'under the approval. `targets` replaces wholesale. ' +
      'Cookie-authenticated callers must send the CSRF header.',
    tags: ['offers'],
    'x-roles': [...STORE_ROLES],
    security: [{ bearerAuth: [] }],
    request: {
      params: storeOfferParams,
      body: {
        required: true,
        content: { 'application/json': { schema: UpdateOfferBodySchema } },
      },
    },
    responses: {
      200: ok('The updated offer.', OfferResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      409: CODE_TAKEN_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'delete',
    path: servedPath('stores', '{id}/offers/{offerId}'),
    operationId: 'deactivateStoreOffer',
    summary: 'Deactivate a store offer',
    description:
      'Admin, the owner, or a manager; plain staff 403, cross-store 404. ' +
      'DELETE deactivates (`isActive: false`) and returns the offer — ' +
      'the row, targets and redemption history stay, the code stays ' +
      'taken, and approval is untouched. Idempotent: deactivating an ' +
      'inactive offer returns it unchanged. PATCH `isActive: true` ' +
      'reactivates without re-approval.',
    tags: ['offers'],
    'x-roles': [...STORE_ROLES],
    security: [{ bearerAuth: [] }],
    request: { params: storeOfferParams },
    responses: {
      200: ok('The deactivated offer.', OfferResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('admin/offers', ''),
    operationId: 'createPlatformOffer',
    summary: 'Create a platform offer (starts approved)',
    description:
      'Admin only. A platform offer runs at every store and starts ' +
      '`approved` with the admin as approver of record. `fundedBy` ' +
      'defaults to `platform`; choosing `store` charges the discount ' +
      'to each store. Targets may name any product or category. Code ' +
      'uniqueness and validation match store offers. ' +
      'Cookie-authenticated callers must send the CSRF header.',
    tags: ['offers', 'admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: {
      body: {
        required: true,
        content: { 'application/json': { schema: CreateOfferBodySchema } },
      },
    },
    responses: {
      201: ok('The created platform offer, `approval: approved`.', OfferResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      409: CODE_TAKEN_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('admin/offers', ''),
    operationId: 'listAdminOffers',
    summary: 'List offers (admin, approval queue)',
    description:
      'Admin only. Every scope, newest first, keyset-paginated; filter ' +
      'by `scope`, `approval` (`pending` is the approval queue) and ' +
      '`storeId`.',
    tags: ['offers', 'admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: { query: AdminOfferListQuerySchema },
    responses: {
      200: ok('One page of offers.', AdminOfferListResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('admin/offers', '{id}'),
    operationId: 'getAdminOffer',
    summary: 'Get one offer (admin)',
    description: 'Admin only. Any scope, every state.',
    tags: ['offers', 'admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: { params: offerIdParam },
    responses: {
      200: ok('The offer.', OfferResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'patch',
    path: servedPath('admin/offers', '{id}'),
    operationId: 'updatePlatformOffer',
    summary: 'Update a platform offer',
    description:
      'Admin only, platform offers only (a store offer here is 404 — ' +
      'approve/reject is its admin surface). The merged state must ' +
      'satisfy every create rule; the offer stays `approved`. ' +
      'Cookie-authenticated callers must send the CSRF header.',
    tags: ['offers', 'admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: {
      params: offerIdParam,
      body: {
        required: true,
        content: { 'application/json': { schema: UpdateOfferBodySchema } },
      },
    },
    responses: {
      200: ok('The updated platform offer.', OfferResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      409: CODE_TAKEN_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'delete',
    path: servedPath('admin/offers', '{id}'),
    operationId: 'deactivatePlatformOffer',
    summary: 'Deactivate a platform offer',
    description:
      'Admin only, platform offers only. DELETE deactivates and ' +
      'returns the offer; history and the code stay. Idempotent.',
    tags: ['offers', 'admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: { params: offerIdParam },
    responses: {
      200: ok('The deactivated platform offer.', OfferResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('admin/offers', '{id}/approve'),
    operationId: 'approveStoreOffer',
    summary: 'Approve a store offer',
    description:
      'Admin only. `pending`/`rejected` → `approved`, stamping the ' +
      'admin as approver; the offer becomes publicly listed and ' +
      'redeemable in its window. Approving an approved or a platform ' +
      'offer is 409 `OFFER_STATUS_CONFLICT`. The body may be empty; an ' +
      'optional `reason` is recorded in the audit log (`offer.approve`).',
    tags: ['offers', 'admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: {
      params: offerIdParam,
      body: {
        required: true,
        content: { 'application/json': { schema: OfferDecisionBodySchema } },
      },
    },
    responses: {
      200: ok('The approved offer.', OfferResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      409: CONFLICT_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('admin/offers', '{id}/reject'),
    operationId: 'rejectStoreOffer',
    summary: 'Reject a store offer',
    description:
      'Admin only. `pending`/`approved` → `rejected` (rejecting an ' +
      'approved offer is the takedown the owner cannot undo by ' +
      'reactivating; a material edit resubmits it as `pending`). ' +
      'Rejecting a rejected or a platform offer is 409 ' +
      '`OFFER_STATUS_CONFLICT`. The body may be empty; an optional ' +
      '`reason` is recorded in the audit log (`offer.reject`).',
    tags: ['offers', 'admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: {
      params: offerIdParam,
      body: {
        required: true,
        content: { 'application/json': { schema: OfferDecisionBodySchema } },
      },
    },
    responses: {
      200: ok('The rejected offer.', OfferResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      409: CONFLICT_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('offers', '{id}'),
    operationId: 'getPublicOffer',
    summary: 'Get a public offer by id',
    description:
      'Public. One approved, active, in-window, not-exhausted offer ' +
      'addressed by id — the landing for banner `offer` targets. A ' +
      'store offer carries its store summary (slug for the canonical ' +
      'storefront link) and answers only while that store is approved; ' +
      'a platform offer carries `store: null` and applies everywhere. ' +
      'Pending, rejected, inactive, out-of-window, exhausted and ' +
      'missing ids answer the same 404. Briefly cacheable ' +
      '(`Cache-Control: public, max-age=30`).',
    tags: ['offers'],
    'x-roles': ['public'],
    request: { params: offerIdParam },
    responses: {
      200: ok('The public offer.', PublicOfferDetailSchema),
      404: errorResponse('`NOT_FOUND`: no currently-public offer with that id.'),
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
