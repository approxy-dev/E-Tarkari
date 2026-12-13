import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import { z } from '../registry.js';
import {
  BatchListQuerySchema,
  BatchListResponseSchema,
  BatchResponseSchema,
  CreateBatchBodySchema,
  NearExpiryListResponseSchema,
  NearExpiryQuerySchema,
  UpdateBatchBodySchema,
} from '../schemas/batches.schema.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the stock-batch operations (T3.09). The `x-roles`
 * values duplicate `BatchesController`'s declarations;
 * `compareRoutes` checks the two agree at boot. Reads are
 * admin/owner/any staff of the store; writes are
 * admin/owner/manager (plain staff reach the service for the
 * clearer 403; cross-store is the ownership 404). Nothing is
 * public — cost and supplier are the store's business.
 */

function errorResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: ErrorEnvelopeSchema } },
  };
}

const storeParams = z.object({
  id: z.string().uuid().openapi({ description: 'The store id.' }),
});
const productParams = z.object({
  id: z.string().uuid().openapi({ description: 'The store id.' }),
  productId: z.string().uuid().openapi({ description: 'The product id.' }),
});
const batchParams = z.object({
  id: z.string().uuid().openapi({ description: 'The store id.' }),
  productId: z.string().uuid().openapi({ description: 'The product id.' }),
  batchId: z.string().uuid().openapi({ description: 'The batch id.' }),
});

const ROLES = ['admin', 'store_owner', 'store_staff'] as const;
const NOT_FOUND_RESPONSE = errorResponse(
  '`NOT_FOUND`: no such store, product or batch — including one belonging to another store.',
);

function ok(description: string, schema: z.ZodType) {
  return { description, content: { 'application/json': { schema } } };
}

export function registerBatchPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: servedPath('stores', '{id}/batches/near-expiry'),
    operationId: 'listNearExpiryBatches',
    summary: 'List batches near expiry',
    description:
      'Admin, the store owner, or any staff of the store; another store’s ' +
      'people get 404. The console’s expiry list: `available` batches ' +
      'expiring within `days` (default 7, max 365) of today ' +
      '(Asia/Kathmandu), already-overdue included and first, soonest ' +
      'expiry first, keyset-paginated, each with its product’s names and ' +
      '`baseUnit`. Undated and non-`available` batches are absent; a ' +
      'soft-deleted product’s batches are absent with it. (Low stock is ' +
      'the inventory list’s `?lowStock=true` filter.)',
    tags: ['batches'],
    'x-roles': [...ROLES],
    security: [{ bearerAuth: [] }],
    request: { params: storeParams, query: NearExpiryQuerySchema },
    responses: {
      200: ok('The near-expiry page.', NearExpiryListResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('stores', '{id}/products/{productId}/batches'),
    operationId: 'createStoreBatch',
    summary: 'Record a stock batch',
    description:
      'Admin, the store owner, or a manager of the store; plain staff get ' +
      '403 and another store’s owner 404. Records one received batch: ' +
      '`quantity` (decimal string in the product’s `baseUnit`, above ' +
      'zero), `remainingQty` (defaults to `quantity`), `costPrice` (NPR ' +
      'per base unit, money string), `harvestDate`/`expiryDate` ' +
      '(calendar dates, expiry not before harvest), `supplierName`, ' +
      '`batchNumber`. An `available` batch may not already be past ' +
      'expiry (Kathmandu day) — record an expired delivery with ' +
      '`status: "expired"`. Visibility only: inventory balances do not ' +
      'change (record a restock movement for stock; sales do not ' +
      'decrement `remainingQty` in the pilot). Allowed in any store ' +
      'status and on an inactive product. Audited (`batch.create`).',
    tags: ['batches'],
    'x-roles': [...ROLES],
    security: [{ bearerAuth: [] }],
    request: {
      params: productParams,
      body: {
        required: true,
        content: { 'application/json': { schema: CreateBatchBodySchema } },
      },
    },
    responses: {
      201: ok('The recorded batch.', BatchResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('stores', '{id}/products/{productId}/batches'),
    operationId: 'listStoreBatches',
    summary: 'List a product’s batches',
    description:
      'Admin, the store owner, or any staff of the store; cross-store ' +
      '404. One keyset page in expiry order (soonest first, undated ' +
      'last, then received order — FEFO order), optionally filtered by ' +
      '`status`. Every status is listed without the filter, discarded ' +
      'included: the list is the batch history.',
    tags: ['batches'],
    'x-roles': [...ROLES],
    security: [{ bearerAuth: [] }],
    request: { params: productParams, query: BatchListQuerySchema },
    responses: {
      200: ok('The batch page.', BatchListResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('stores', '{id}/products/{productId}/batches/{batchId}'),
    operationId: 'getStoreBatch',
    summary: 'Get one stock batch',
    description:
      'Admin, the store owner, or any staff of the store; cross-store ' +
      '404, including a batch named under the wrong product.',
    tags: ['batches'],
    'x-roles': [...ROLES],
    security: [{ bearerAuth: [] }],
    request: { params: batchParams },
    responses: {
      200: ok('The batch.', BatchResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'patch',
    path: servedPath('stores', '{id}/products/{productId}/batches/{batchId}'),
    operationId: 'updateStoreBatch',
    summary: 'Update a stock batch',
    description:
      'Admin, the store owner, or a manager; plain staff 403, ' +
      'cross-store 404. Partial update judged on the merged state: ' +
      '`remainingQty` within `0..quantity`, expiry not before harvest, ' +
      'an `available` batch neither empty nor past expiry, a `depleted` ' +
      'batch empty. Status moves: `available` → ' +
      '`depleted`/`expired`/`discarded`; `depleted`/`expired` → ' +
      '`available` (correction) or `discarded`; `discarded` is terminal ' +
      'and immutable (422). Illegal moves are 422 ' +
      '(`illegal_status_transition`). Audited (`batch.update`); a no-op ' +
      'PATCH writes and audits nothing. Inventory does not change.',
    tags: ['batches'],
    'x-roles': [...ROLES],
    security: [{ bearerAuth: [] }],
    request: {
      params: batchParams,
      body: {
        required: true,
        content: { 'application/json': { schema: UpdateBatchBodySchema } },
      },
    },
    responses: {
      200: ok('The updated batch.', BatchResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'delete',
    path: servedPath('stores', '{id}/products/{productId}/batches/{batchId}'),
    operationId: 'discardStoreBatch',
    summary: 'Discard a stock batch',
    description:
      'Admin, the store owner, or a manager; plain staff 403, ' +
      'cross-store 404. DELETE discards (`status: "discarded"`) and ' +
      'returns the row — the table has no soft-delete and order history ' +
      'references batches, so the row stays as the disposal record, ' +
      'remainder included. Idempotent: discarding a discarded batch ' +
      'answers it unchanged. No spoilage movement is written; reconcile ' +
      'stock with a spoilage movement. Audited (`batch.update`).',
    tags: ['batches'],
    'x-roles': [...ROLES],
    security: [{ bearerAuth: [] }],
    request: { params: batchParams },
    responses: {
      200: ok('The discarded batch.', BatchResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
