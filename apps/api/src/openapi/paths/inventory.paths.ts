import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import { z } from '../registry.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  CreateMovementBodySchema,
  CreateMovementResponseSchema,
  InventoryItemResponseSchema,
  InventoryListQuerySchema,
  InventoryListResponseSchema,
  MovementListQuerySchema,
  MovementListResponseSchema,
  UpdateThresholdBodySchema,
} from '../schemas/inventory.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the inventory operations (T3.08). The `x-roles` values
 * duplicate `InventoryController`'s declarations; `compareRoutes`
 * checks the two agree at boot. Reads are admin/owner/any staff of
 * the store; writes are admin/owner/manager (plain staff reach the
 * service for the clearer 403; cross-store is the ownership 404).
 * Nothing is public — exact stock is the store's business.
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

const ROLES = ['admin', 'store_owner', 'store_staff'] as const;
const NOT_FOUND_RESPONSE = errorResponse(
  '`NOT_FOUND`: no such store or product — including one belonging to another store.',
);
const OUT_OF_STOCK_RESPONSE = errorResponse(
  '`OUT_OF_STOCK`: the movement would drive on-hand below zero or below the ' +
    'reserved quantity (stock already promised to orders). Nothing was recorded.',
);

function ok(description: string, schema: z.ZodType) {
  return { description, content: { 'application/json': { schema } } };
}

export function registerInventoryPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: servedPath('stores', '{id}/inventory'),
    operationId: 'listStoreInventory',
    summary: 'List a store’s inventory',
    description:
      'Admin, the store owner, or any staff of the store; another store’s ' +
      'people get 404. One keyset page of the store’s live products ' +
      '(inactive included) in shelf order, each with on-hand, reserved and ' +
      'available quantities as decimal strings in the product’s `baseUnit`, ' +
      'the low-stock threshold and flag, and `inStock`. `?lowStock=true` ' +
      'is the console’s low-stock list (only products at or below a ' +
      'positive threshold); `false` lists the rest. Exact stock is ' +
      'never public.',
    tags: ['inventory'],
    'x-roles': [...ROLES],
    security: [{ bearerAuth: [] }],
    request: { params: storeParams, query: InventoryListQuerySchema },
    responses: {
      200: ok('The inventory page.', InventoryListResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('stores', '{id}/inventory/movements'),
    operationId: 'listInventoryMovements',
    summary: 'List inventory movement history',
    description:
      'Admin, the store owner, or any staff of the store; cross-store 404. ' +
      'Newest first in ledger order, keyset-paginated, optionally filtered ' +
      'by `productId` (another store’s product is 404; a soft-deleted ' +
      'product of this store keeps its history) and by `reason` — every ' +
      'reason, including the database-written `sale` / `reservation` / ' +
      '`reservation_release` order movements.',
    tags: ['inventory'],
    'x-roles': [...ROLES],
    security: [{ bearerAuth: [] }],
    request: { params: storeParams, query: MovementListQuerySchema },
    responses: {
      200: ok('The movement history page.', MovementListResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('stores', '{id}/inventory/movements'),
    operationId: 'createInventoryMovement',
    summary: 'Record an inventory movement',
    description:
      'Admin, the store owner, or a manager of the store; plain staff get ' +
      '403 and another store’s owner 404. Only the store-writable reasons ' +
      '(`restock`, `spoilage`, `return`, `adjustment`) — `sale`, ' +
      '`reservation` and `reservation_release` are written by the database ' +
      'for orders and are 422 here. `quantity` is a signed decimal string ' +
      'in the product’s `baseUnit`: restock/return positive, spoilage ' +
      'negative, adjustment either sign, never zero. The append-only ' +
      'ledger row is attributed to the caller and the database trigger ' +
      'applies it to the balances; a movement that would drive on-hand ' +
      'below zero or below the reserved quantity is 409 `OUT_OF_STOCK`. ' +
      'Allowed in any store status and on an inactive product.',
    tags: ['inventory'],
    'x-roles': [...ROLES],
    security: [{ bearerAuth: [] }],
    request: {
      params: storeParams,
      body: {
        required: true,
        content: { 'application/json': { schema: CreateMovementBodySchema } },
      },
    },
    responses: {
      201: ok('The recorded movement and the new balances.', CreateMovementResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      409: OUT_OF_STOCK_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('stores', '{id}/inventory/{productId}'),
    operationId: 'getStoreInventoryItem',
    summary: 'Get one product’s stock position',
    description:
      'Admin, the store owner, or any staff of the store; cross-store 404. ' +
      'On-hand, reserved and available quantities as decimal strings, the ' +
      'low-stock threshold and flag, and `inStock`. A soft-deleted product ' +
      'is 404.',
    tags: ['inventory'],
    'x-roles': [...ROLES],
    security: [{ bearerAuth: [] }],
    request: { params: productParams },
    responses: {
      200: ok('The stock position.', InventoryItemResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'patch',
    path: servedPath('stores', '{id}/inventory/{productId}'),
    operationId: 'updateLowStockThreshold',
    summary: 'Set the low-stock threshold',
    description:
      'Admin, the store owner, or a manager; plain staff 403, cross-store ' +
      '404. Sets `lowStockThreshold` only — quantities change exclusively ' +
      'through movements, and reserved stock is never touched here. ' +
      '`"0.000"` disables the alert. The change is audited ' +
      '(`inventory.threshold_update`); setting the value it already has ' +
      'is a no-op.',
    tags: ['inventory'],
    'x-roles': [...ROLES],
    security: [{ bearerAuth: [] }],
    request: {
      params: productParams,
      body: {
        required: true,
        content: { 'application/json': { schema: UpdateThresholdBodySchema } },
      },
    },
    responses: {
      200: ok('The updated stock position.', InventoryItemResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
