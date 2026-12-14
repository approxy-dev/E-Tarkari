import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import { z } from '../registry.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  AdminSettlementListQuerySchema,
  CreateSettlementBodySchema,
  FailSettlementBodySchema,
  ProcessSettlementBodySchema,
  SettlementCandidatesQuerySchema,
  SettlementCandidatesResponseSchema,
  SettlementDetailSchema,
  SettlementListResponseSchema,
  SettlementSchema,
  StoreSettlementListQuerySchema,
} from '../schemas/settlement.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the store-settlement operations (T6.09): admin
 * candidates/create/queue/process/fail under `/admin/settlements`,
 * and the store's own read under `/stores/{id}/settlements`. The
 * `x-roles` values duplicate the controllers' `@Roles`;
 * `compareRoutes` checks the two agree at boot.
 */

function errorResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: ErrorEnvelopeSchema } },
  };
}

function ok(description: string, schema: z.ZodType) {
  return { description, content: { 'application/json': { schema } } };
}

const settlementIdParam = z.object({
  id: z.string().uuid().openapi({ description: 'The settlement id.' }),
});

const storeSettlementParams = z.object({
  id: z.string().uuid().openapi({ description: 'The store id.' }),
  settlementId: z.string().uuid().openapi({ description: 'The settlement id.' }),
});

const SETTLEMENT_NOT_FOUND_RESPONSE = errorResponse(
  '`NOT_FOUND`: no such settlement for this caller.',
);
const SETTLEMENT_CONFLICT_RESPONSE = errorResponse(
  '`SETTLEMENT_STATUS_CONFLICT`: the settlement is already ' +
    'decided (params carry `fromStatus`); paid is immutable and ' +
    'failed is final, never re-stamped.',
);

export function registerSettlementPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: servedPath('admin', 'settlements/candidates'),
    operationId: 'listAdminSettlementCandidates',
    summary: 'List unsettled delivered orders for a store (admin)',
    description:
      'Admin only. Delivered orders not yet settled ' +
      '(`v_order_settlement` where not settled), oldest delivery ' +
      'first, optionally bounded to a settlement period ' +
      '(Asia/Kathmandu dates, both bounds or neither). Each row ' +
      'carries the full breakdown: store gross, commission, store ' +
      'net, customer total, delivery fee/discount, rider fee, ' +
      'delivery margin, processed and pending refunds, and net ' +
      'after refunds. The summary totals the whole filter, not ' +
      'just the page.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: { query: SettlementCandidatesQuerySchema },
    responses: {
      200: ok('One page of candidates plus totals.', SettlementCandidatesResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: errorResponse('`NOT_FOUND`: no such store.'),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('admin', 'settlements'),
    operationId: 'adminCreateSettlement',
    summary: 'Create a store settlement batch (admin)',
    description:
      'Admin only. Batches the named delivered orders of one ' +
      'store into a `pending` settlement: the DB copies each ' +
      'order snapshot into an item and derives the header totals ' +
      '(net = gross - commission - refund + adjustment). Every ' +
      'order must belong to the store, be delivered, and fall ' +
      'inside the period, or the whole batch is refused 422 ' +
      'naming the orders; an already-settled order is 409 ' +
      '`SETTLEMENT_CONFLICT` naming them. `refundAmount` ' +
      'defaults to the orders’ processed refunds; the net may ' +
      'reach zero, never below. The body `idempotencyKey` is ' +
      'scoped to the store: first request 201, a replay with ' +
      'the same payload 200 with the original settlement, the ' +
      'same key with a different payload 409 ' +
      '`IDEMPOTENCY_CONFLICT`. Cookie-authenticated callers ' +
      'must send the CSRF header.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: {
      body: { content: { 'application/json': { schema: CreateSettlementBodySchema } } },
    },
    responses: {
      201: ok('The settlement batch, totals derived.', SettlementSchema),
      200: ok('Idempotent replay: the settlement the key created.', SettlementSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: errorResponse('`NOT_FOUND`: no such store.'),
      409: errorResponse(
        '`SETTLEMENT_CONFLICT` (an order is already settled; ' +
          'params name the orders) or `IDEMPOTENCY_CONFLICT` ' +
          '(the key already created a different batch). Nothing ' +
          'was settled.',
      ),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('admin', 'settlements'),
    operationId: 'listAdminSettlements',
    summary: 'List store settlements (admin queue)',
    description:
      'Admin only. Keyset pages oldest first; ' +
      '`status=pending` is the process queue, filterable by store.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: { query: AdminSettlementListQuerySchema },
    responses: {
      200: ok('One page of settlements.', SettlementListResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('admin', 'settlements/{id}'),
    operationId: 'getAdminSettlement',
    summary: 'Read one store settlement (admin)',
    description:
      'Admin only. The batch, its store, and the orders it ' +
      'holds (snapshot amounts; a failed batch’s items carry ' +
      '`releasedAt`).',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: { params: settlementIdParam },
    responses: {
      200: ok('The settlement with its orders.', SettlementDetailSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: SETTLEMENT_NOT_FOUND_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('admin', 'settlements/{id}/process'),
    operationId: 'adminProcessSettlement',
    summary: 'Process a store settlement (mark paid)',
    description:
      'Admin only. `pending`/`processing` → `paid`, recording ' +
      'the optional transaction `reference` shown to the store. ' +
      'A paid settlement is immutable and a failed one final: ' +
      'deciding either is 409 `SETTLEMENT_STATUS_CONFLICT` — ' +
      'double-process never re-stamps. The body may be empty. ' +
      'Cookie-authenticated callers must send the CSRF header.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: {
      params: settlementIdParam,
      body: { content: { 'application/json': { schema: ProcessSettlementBodySchema } } },
    },
    responses: {
      200: ok('The paid settlement.', SettlementSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: SETTLEMENT_NOT_FOUND_RESPONSE,
      409: SETTLEMENT_CONFLICT_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('admin', 'settlements/{id}/fail'),
    operationId: 'adminFailSettlement',
    summary: 'Fail a store settlement (release its orders)',
    description:
      'Admin only. `pending`/`processing` → `failed`; the ' +
      'required `reason` is stored on the batch and shown to ' +
      'the store, and its orders are released back to the ' +
      'candidates list for re-settlement. The batch remains as ' +
      'history with its totals. Failing a paid/failed ' +
      'settlement is 409 `SETTLEMENT_STATUS_CONFLICT`. ' +
      'Cookie-authenticated callers must send the CSRF header.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: {
      params: settlementIdParam,
      body: { content: { 'application/json': { schema: FailSettlementBodySchema } } },
    },
    responses: {
      200: ok('The failed settlement; orders released.', SettlementSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: SETTLEMENT_NOT_FOUND_RESPONSE,
      409: SETTLEMENT_CONFLICT_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('stores', '{id}/settlements'),
    operationId: 'listStoreSettlements',
    summary: 'List my store’s settlements',
    description:
      'Store owner and manager only — financial visibility. ' +
      'Plain staff answer 403; another store’s people answer ' +
      '404. Keyset pages newest first, filterable by status. ' +
      'Admins may read here too.',
    tags: ['stores'],
    'x-roles': ['admin', 'store_owner', 'store_staff'],
    security: [{ bearerAuth: [] }],
    request: {
      params: z.object({
        id: z.string().uuid().openapi({ description: 'The store id.' }),
      }),
      query: StoreSettlementListQuerySchema,
    },
    responses: {
      200: ok('One page of settlements.', SettlementListResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: errorResponse(
        '`FORBIDDEN`: plain staff cannot see store finances, or ' +
          'the role cannot reach this route.',
      ),
      404: errorResponse('`NOT_FOUND`: no such store for this caller.'),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('stores', '{id}/settlements/{settlementId}'),
    operationId: 'getStoreSettlement',
    summary: 'Read one of my store’s settlements',
    description:
      'Store owner and manager only — financial visibility. ' +
      'Plain staff answer 403; another store’s settlement is ' +
      'the same 404 as a missing one. The batch plus its orders ' +
      '(a failed batch shows its reason and released items). ' +
      'Admins may read here too.',
    tags: ['stores'],
    'x-roles': ['admin', 'store_owner', 'store_staff'],
    security: [{ bearerAuth: [] }],
    request: { params: storeSettlementParams },
    responses: {
      200: ok('The settlement with its orders.', SettlementDetailSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: errorResponse(
        '`FORBIDDEN`: plain staff cannot see store finances, or ' +
          'the role cannot reach this route.',
      ),
      404: SETTLEMENT_NOT_FOUND_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
