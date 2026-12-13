import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { z } from '../registry.js';
import { servedPath } from '../../http/routing.js';
import {
  CreateStoreBodySchema,
  CreateStoreStaffBodySchema,
  StoreListResponseSchema,
  StoreResponseSchema,
  StoreStaffListResponseSchema,
  StoreStaffResponseSchema,
  UpdateStoreBodySchema,
  UpdateStoreStaffBodySchema,
} from '../schemas/stores.schema.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the store lifecycle + staff operations (T3.03). The
 * `x-roles` values duplicate `StoresController`'s per-handler
 * `@Roles(...)`; `compareRoutes` checks the two agree at boot.
 * Ownership (which store) is not expressible here: a store that is
 * not the caller's answers the same 404 as a missing one.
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

const staffParams = z.object({
  id: z.string().uuid().openapi({ description: 'The store id.' }),
  userId: z.string().uuid().openapi({ description: 'The staff member’s user id.' }),
});

const NOT_FOUND_RESPONSE = errorResponse(
  '`NOT_FOUND`: no such store — including one belonging to another owner.',
);
const STAFF_NOT_FOUND_RESPONSE = errorResponse(
  '`NOT_FOUND`: no such store, or that user is not staff of it.',
);

function storeOk(description: string) {
  return {
    description,
    content: { 'application/json': { schema: StoreResponseSchema } },
  };
}

function staffOk(description: string) {
  return {
    description,
    content: { 'application/json': { schema: StoreStaffResponseSchema } },
  };
}

export function registerStoresPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'post',
    path: servedPath('stores', ''),
    operationId: 'createStore',
    summary: 'Register a store',
    description:
      'Owner only. The store starts `pending` and closed, with commission copied ' +
      'from the platform default. Omit `slug` to derive one from `nameEn` ' +
      '(suffixed when taken); an explicit taken slug is 409 `SLUG_TAKEN`. ' +
      'Logo/banner fileKeys must be the caller’s own confirmed uploads.',
    tags: ['stores'],
    'x-roles': ['store_owner'],
    security: [{ bearerAuth: [] }],
    request: {
      body: { required: true, content: { 'application/json': { schema: CreateStoreBodySchema } } },
    },
    responses: {
      201: storeOk('The created store, pending approval.'),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      409: errorResponse('`SLUG_TAKEN`: the explicit slug is already in use.'),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('stores', 'mine'),
    operationId: 'listMyStores',
    summary: 'List stores the caller owns or staffs',
    description: 'Newest first; each row carries `myRole` (owner, manager or staff).',
    tags: ['stores'],
    'x-roles': ['store_owner', 'store_staff'],
    security: [{ bearerAuth: [] }],
    responses: {
      200: {
        description: 'The caller’s stores.',
        content: { 'application/json': { schema: StoreListResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('stores', '{id}'),
    operationId: 'getStore',
    summary: 'Get one store',
    description:
      'Owner, staff of the store, or admin. Not public: the customer-facing ' +
      'profile is discovery by slug (`GET /stores/{slug}`, T4.01).',
    tags: ['stores'],
    'x-roles': ['admin', 'store_owner', 'store_staff'],
    security: [{ bearerAuth: [] }],
    request: { params: storeIdParam },
    responses: {
      200: storeOk('The store.'),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'patch',
    path: servedPath('stores', '{id}'),
    operationId: 'updateStore',
    summary: 'Update a store',
    description:
      'Owner or admin; staff are read-only (403). The slug may change only ' +
      'while `pending` (admins exempt); `commissionRate` is admin-only (403 ' +
      'for an owner). Logo/banner fileKeys must be the caller’s own ' +
      'confirmed uploads.',
    tags: ['stores'],
    'x-roles': ['admin', 'store_owner', 'store_staff'],
    security: [{ bearerAuth: [] }],
    request: {
      params: storeIdParam,
      body: { required: true, content: { 'application/json': { schema: UpdateStoreBodySchema } } },
    },
    responses: {
      200: storeOk('The updated store.'),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      409: errorResponse('`SLUG_TAKEN`: the new slug is already in use.'),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  for (const [segment, operationId, summary] of [
    ['open', 'openStore', 'Open the store'],
    ['close', 'closeStore', 'Close the store'],
  ] as const) {
    registry.registerPath({
      method: 'post',
      path: servedPath('stores', `{id}/${segment}`),
      operationId,
      summary,
      description:
        'Owner, any staff of the store, or admin. Idempotent. Opening a store ' +
        'that is not `approved` is 409 `STORE_NOT_APPROVED`.',
      tags: ['stores'],
      'x-roles': ['admin', 'store_owner', 'store_staff'],
      security: [{ bearerAuth: [] }],
      request: { params: storeIdParam },
      responses: {
        200: storeOk('The store in its new open state.'),
        401: UNAUTHORIZED_RESPONSE,
        403: FORBIDDEN_RESPONSE,
        404: NOT_FOUND_RESPONSE,
        409: errorResponse('`STORE_NOT_APPROVED`: only an approved store can open.'),
        ...COMMON_ERROR_RESPONSES,
      },
    });
  }

  registry.registerPath({
    method: 'delete',
    path: servedPath('stores', '{id}'),
    operationId: 'deleteStore',
    summary: 'Delete a store',
    description:
      'Owner only. Soft delete, refused with 409 `STORE_HAS_OPEN_ORDERS` while ' +
      'any non-terminal order exists. The slug is freed for reuse.',
    tags: ['stores'],
    'x-roles': ['store_owner'],
    security: [{ bearerAuth: [] }],
    request: { params: storeIdParam },
    responses: {
      204: { description: 'The store is deleted. No body.' },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      409: errorResponse('`STORE_HAS_OPEN_ORDERS`: orders are still in progress.'),
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('stores', '{id}/staff'),
    operationId: 'addStoreStaff',
    summary: 'Provision a staff member',
    description:
      'Owner only. A new phone creates a passwordless `store_staff` account ' +
      '(first login via the `reset_password` OTP flow); an existing staff ' +
      'account is reused and may staff several stores. Another role’s phone ' +
      'is 409 `ROLE_MISMATCH`; already staffing this store is 409 ' +
      '`STORE_STAFF_EXISTS`.',
    tags: ['stores'],
    'x-roles': ['store_owner'],
    security: [{ bearerAuth: [] }],
    request: {
      params: storeIdParam,
      body: {
        required: true,
        content: { 'application/json': { schema: CreateStoreStaffBodySchema } },
      },
    },
    responses: {
      201: staffOk('The staff member; `userCreated` says whether the account is new.'),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      409: errorResponse('`ROLE_MISMATCH`, `STORE_STAFF_EXISTS` or `ACCOUNT_STATUS_CONFLICT`.'),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('stores', '{id}/staff'),
    operationId: 'listStoreStaff',
    summary: 'List store staff',
    description: 'The owner, or a manager of the store. Plain staff get 403.',
    tags: ['stores'],
    'x-roles': ['store_owner', 'store_staff'],
    security: [{ bearerAuth: [] }],
    request: { params: storeIdParam },
    responses: {
      200: {
        description: 'Staff of the store, oldest first.',
        content: { 'application/json': { schema: StoreStaffListResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'patch',
    path: servedPath('stores', '{id}/staff/{userId}'),
    operationId: 'updateStoreStaff',
    summary: 'Change a staff member’s role',
    description: 'Owner only. Promotes to manager or demotes to staff.',
    tags: ['stores'],
    'x-roles': ['store_owner'],
    security: [{ bearerAuth: [] }],
    request: {
      params: staffParams,
      body: {
        required: true,
        content: { 'application/json': { schema: UpdateStoreStaffBodySchema } },
      },
    },
    responses: {
      200: staffOk('The staff member with their new role.'),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: STAFF_NOT_FOUND_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'delete',
    path: servedPath('stores', '{id}/staff/{userId}'),
    operationId: 'removeStoreStaff',
    summary: 'Remove a staff member',
    description: 'Owner only. Removes the staff row; the user account remains.',
    tags: ['stores'],
    'x-roles': ['store_owner'],
    security: [{ bearerAuth: [] }],
    request: { params: staffParams },
    responses: {
      204: { description: 'The staff member is removed. No body.' },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: STAFF_NOT_FOUND_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
