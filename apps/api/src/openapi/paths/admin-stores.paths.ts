import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import { z } from '../registry.js';
import {
  AdminStoreListQuerySchema,
  AdminStoreListResponseSchema,
  AdminStoreResponseSchema,
  ApproveStoreBodySchema,
  CloseStoreBodySchema,
  SuspendStoreBodySchema,
  UpdateStoreCommissionBodySchema,
} from '../schemas/stores.schema.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the admin store-approval operations (T3.10). The
 * `x-roles` values duplicate `AdminStoresController`'s class-level
 * `@Roles('admin')`; `compareRoutes` checks the two agree at boot.
 * The status state machine is documented on each operation and in
 * `admin-stores.rules.ts`; illegal transitions are 409
 * `STORE_STATUS_CONFLICT`.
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

const NOT_FOUND_RESPONSE = errorResponse(
  '`NOT_FOUND`: no such live store (soft-deleted stores are gone from admin surfaces too).',
);
const CONFLICT_RESPONSE = errorResponse(
  '`STORE_STATUS_CONFLICT`: the store’s current status does not allow this ' +
    'transition (params carry `fromStatus`/`toStatus`).',
);

function ok(description: string, schema: z.ZodType) {
  return { description, content: { 'application/json': { schema } } };
}

export function registerAdminStoresPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: servedPath('admin/stores', ''),
    operationId: 'listAdminStores',
    summary: 'List stores (admin approval queue)',
    description:
      'Admin only. Keyset pages oldest first; `status=pending` is the ' +
      'approval queue in application order. Each row carries the owner and ' +
      'live product/staff counts. Soft-deleted stores never appear.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: { query: AdminStoreListQuerySchema },
    responses: {
      200: ok('One page of stores.', AdminStoreListResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('admin/stores', '{id}'),
    operationId: 'getAdminStore',
    summary: 'Get one store (admin)',
    description: 'Admin only. Full profile plus owner and product/staff counts.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: { params: storeIdParam },
    responses: {
      200: ok('The store.', AdminStoreResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('admin/stores', '{id}/approve'),
    operationId: 'adminApproveStore',
    summary: 'Approve, reinstate or reopen a store',
    description:
      'Admin only. `pending` → `approved` (first approval), `suspended` → ' +
      '`approved` (reinstate), `closed` → `approved` (reopen). Sets ' +
      '`approvedBy`/`approvedAt`; the store stays closed until the owner ' +
      'opens it. Approving an already-approved store is 409. An optional ' +
      '`reason` is recorded in the audit log (`store.approve`).',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: {
      params: storeIdParam,
      body: {
        required: true,
        content: { 'application/json': { schema: ApproveStoreBodySchema } },
      },
    },
    responses: {
      200: ok('The approved store.', AdminStoreResponseSchema),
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
    path: servedPath('admin/stores', '{id}/suspend'),
    operationId: 'adminSuspendStore',
    summary: 'Suspend an approved store',
    description:
      'Admin only. `approved` → `suspended`, forcing `isOpen` false in the ' +
      'same statement. The store disappears from public discovery, the ' +
      'shelf and delivery quotes (404, like a missing store). Suspending ' +
      'from any other status is 409 — a pending application is closed, ' +
      'not suspended. `reason` is required and audited (`store.suspend`).',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: {
      params: storeIdParam,
      body: {
        required: true,
        content: { 'application/json': { schema: SuspendStoreBodySchema } },
      },
    },
    responses: {
      200: ok('The suspended store.', AdminStoreResponseSchema),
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
    path: servedPath('admin/stores', '{id}/close'),
    operationId: 'adminCloseStore',
    summary: 'Close a store (reject, shut or make suspension permanent)',
    description:
      'Admin only. `pending`/`approved`/`suspended` → `closed`, forcing ' +
      '`isOpen` false in the same statement. Closing is not deletion: the ' +
      'row, catalog and history remain, and approve reopens. Closing a ' +
      'closed store is 409. `reason` is required and audited ' +
      '(`store.close`).',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: {
      params: storeIdParam,
      body: {
        required: true,
        content: { 'application/json': { schema: CloseStoreBodySchema } },
      },
    },
    responses: {
      200: ok('The closed store.', AdminStoreResponseSchema),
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
    path: servedPath('admin/stores', '{id}/commission'),
    operationId: 'adminUpdateStoreCommission',
    summary: 'Set a store’s commission rate',
    description:
      'Admin only. Decimal-string percentage, 0–100. Allowed in any ' +
      'status. A changed rate is audited by the DB trigger ' +
      '(`stores.update`); sending the current rate is a no-op success.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: {
      params: storeIdParam,
      body: {
        required: true,
        content: { 'application/json': { schema: UpdateStoreCommissionBodySchema } },
      },
    },
    responses: {
      200: ok('The store with its new commission rate.', AdminStoreResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
