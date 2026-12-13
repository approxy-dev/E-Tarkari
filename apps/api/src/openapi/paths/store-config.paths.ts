import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import { z } from '../registry.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  CreateDeliveryTierBodySchema,
  CreateDeliveryZoneBodySchema,
  CursorListQuerySchema,
  DeliveryQuoteQuerySchema,
  DeliveryQuoteResponseSchema,
  DeliveryTierListResponseSchema,
  DeliveryTierResponseSchema,
  DeliveryZoneListResponseSchema,
  DeliveryZoneResponseSchema,
  ReplaceStoreHoursBodySchema,
  StoreHoursResponseSchema,
  UpdateDeliveryTierBodySchema,
  UpdateDeliveryZoneBodySchema,
} from '../schemas/store-config.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the store operations config operations (T3.04). The
 * `x-roles` values duplicate `StoreConfigController`'s declarations;
 * `compareRoutes` checks the two agree at boot. Within the declared
 * roles, ownership and the manager/staff split are the service's:
 * cross-owner is the same 404 as missing, plain staff read but get
 * 403 on writes. The quote is public for approved stores only.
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
const tierParams = z.object({
  id: z.string().uuid().openapi({ description: 'The store id.' }),
  tierId: z.string().uuid().openapi({ description: 'The delivery tier id.' }),
});
const zoneParams = z.object({
  id: z.string().uuid().openapi({ description: 'The store id.' }),
  zoneId: z.string().uuid().openapi({ description: 'The delivery zone id.' }),
});

const CONFIG_ROLES = ['admin', 'store_owner', 'store_staff'] as const;
const NOT_FOUND_RESPONSE = errorResponse(
  '`NOT_FOUND`: no such store — including one belonging to another owner.',
);
const TIER_NOT_FOUND_RESPONSE = errorResponse('`NOT_FOUND`: no such store, or no such tier on it.');
const ZONE_NOT_FOUND_RESPONSE = errorResponse('`NOT_FOUND`: no such store, or no such zone on it.');
const READ_DESCRIPTION =
  'Admin, the owner, or any staff of the store. Another owner’s store is 404.';
const WRITE_DESCRIPTION =
  'Admin, the owner, or a manager of the store. Plain staff are read-only (403); ' +
  'another owner’s store is 404.';

function ok(description: string, schema: z.ZodType) {
  return { description, content: { 'application/json': { schema } } };
}

export function registerStoreConfigPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: servedPath('stores', '{id}/hours'),
    operationId: 'getStoreHours',
    summary: 'Get the weekly hours grid',
    description:
      `${READ_DESCRIPTION} Always the full seven-day grid; ` +
      '`configured: false` means no hours are stored and the store counts ' +
      'as open whenever switched on.',
    tags: ['stores'],
    'x-roles': [...CONFIG_ROLES],
    security: [{ bearerAuth: [] }],
    request: { params: storeIdParam },
    responses: {
      200: ok('The hours grid.', StoreHoursResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'put',
    path: servedPath('stores', '{id}/hours'),
    operationId: 'replaceStoreHours',
    summary: 'Replace the weekly hours grid',
    description:
      `${WRITE_DESCRIPTION} Exactly seven day entries; empty intervals ` +
      'close that day; at least one interval in the week (an empty grid ' +
      'would read as open around the clock). No midnight crossing, no ' +
      'overlapping intervals.',
    tags: ['stores'],
    'x-roles': [...CONFIG_ROLES],
    security: [{ bearerAuth: [] }],
    request: {
      params: storeIdParam,
      body: {
        required: true,
        content: { 'application/json': { schema: ReplaceStoreHoursBodySchema } },
      },
    },
    responses: {
      200: ok('The stored hours grid.', StoreHoursResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('stores', '{id}/delivery-tiers'),
    operationId: 'listDeliveryTiers',
    summary: 'List delivery fee tiers',
    description: `${READ_DESCRIPTION} Keyset pages ordered by threshold, then id.`,
    tags: ['stores'],
    'x-roles': [...CONFIG_ROLES],
    security: [{ bearerAuth: [] }],
    request: { params: storeIdParam, query: CursorListQuerySchema },
    responses: {
      200: ok('One page of tiers.', DeliveryTierListResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('stores', '{id}/delivery-tiers'),
    operationId: 'createDeliveryTier',
    summary: 'Create a delivery fee tier',
    description:
      `${WRITE_DESCRIPTION} A threshold another tier already holds is 422 ` +
      '(`tier_overlap`); gaps quote `no_fee_tier`.',
    tags: ['stores'],
    'x-roles': [...CONFIG_ROLES],
    security: [{ bearerAuth: [] }],
    request: {
      params: storeIdParam,
      body: {
        required: true,
        content: { 'application/json': { schema: CreateDeliveryTierBodySchema } },
      },
    },
    responses: {
      201: ok('The created tier.', DeliveryTierResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('stores', '{id}/delivery-tiers/{tierId}'),
    operationId: 'getDeliveryTier',
    summary: 'Get one delivery fee tier',
    description: READ_DESCRIPTION,
    tags: ['stores'],
    'x-roles': [...CONFIG_ROLES],
    security: [{ bearerAuth: [] }],
    request: { params: tierParams },
    responses: {
      200: ok('The tier.', DeliveryTierResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: TIER_NOT_FOUND_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'patch',
    path: servedPath('stores', '{id}/delivery-tiers/{tierId}'),
    operationId: 'updateDeliveryTier',
    summary: 'Update a delivery fee tier',
    description: `${WRITE_DESCRIPTION} Moving onto another tier’s threshold is 422.`,
    tags: ['stores'],
    'x-roles': [...CONFIG_ROLES],
    security: [{ bearerAuth: [] }],
    request: {
      params: tierParams,
      body: {
        required: true,
        content: { 'application/json': { schema: UpdateDeliveryTierBodySchema } },
      },
    },
    responses: {
      200: ok('The updated tier.', DeliveryTierResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: TIER_NOT_FOUND_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'delete',
    path: servedPath('stores', '{id}/delivery-tiers/{tierId}'),
    operationId: 'deleteDeliveryTier',
    summary: 'Delete a delivery fee tier',
    description: WRITE_DESCRIPTION,
    tags: ['stores'],
    'x-roles': [...CONFIG_ROLES],
    security: [{ bearerAuth: [] }],
    request: { params: tierParams },
    responses: {
      204: { description: 'The tier is deleted. No body.' },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: TIER_NOT_FOUND_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('stores', '{id}/delivery-zones'),
    operationId: 'listDeliveryZones',
    summary: 'List delivery zones',
    description: `${READ_DESCRIPTION} Keyset pages ordered by creation time, then id.`,
    tags: ['stores'],
    'x-roles': [...CONFIG_ROLES],
    security: [{ bearerAuth: [] }],
    request: { params: storeIdParam, query: CursorListQuerySchema },
    responses: {
      200: ok('One page of zones.', DeliveryZoneListResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('stores', '{id}/delivery-zones'),
    operationId: 'createDeliveryZone',
    summary: 'Create a delivery zone',
    description:
      `${WRITE_DESCRIPTION} The polygon must be closed, inside Nepal, valid ` +
      '(no self-intersection) and of sane area; violations are 422. A ' +
      'covering active zone overrides the distance tiers in the quote.',
    tags: ['stores'],
    'x-roles': [...CONFIG_ROLES],
    security: [{ bearerAuth: [] }],
    request: {
      params: storeIdParam,
      body: {
        required: true,
        content: { 'application/json': { schema: CreateDeliveryZoneBodySchema } },
      },
    },
    responses: {
      201: ok('The created zone.', DeliveryZoneResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('stores', '{id}/delivery-zones/{zoneId}'),
    operationId: 'getDeliveryZone',
    summary: 'Get one delivery zone',
    description: READ_DESCRIPTION,
    tags: ['stores'],
    'x-roles': [...CONFIG_ROLES],
    security: [{ bearerAuth: [] }],
    request: { params: zoneParams },
    responses: {
      200: ok('The zone.', DeliveryZoneResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: ZONE_NOT_FOUND_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'patch',
    path: servedPath('stores', '{id}/delivery-zones/{zoneId}'),
    operationId: 'updateDeliveryZone',
    summary: 'Update a delivery zone',
    description: `${WRITE_DESCRIPTION} \`area\` replaces the polygon under the same rules as create.`,
    tags: ['stores'],
    'x-roles': [...CONFIG_ROLES],
    security: [{ bearerAuth: [] }],
    request: {
      params: zoneParams,
      body: {
        required: true,
        content: { 'application/json': { schema: UpdateDeliveryZoneBodySchema } },
      },
    },
    responses: {
      200: ok('The updated zone.', DeliveryZoneResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: ZONE_NOT_FOUND_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'delete',
    path: servedPath('stores', '{id}/delivery-zones/{zoneId}'),
    operationId: 'deleteDeliveryZone',
    summary: 'Delete a delivery zone',
    description: WRITE_DESCRIPTION,
    tags: ['stores'],
    'x-roles': [...CONFIG_ROLES],
    security: [{ bearerAuth: [] }],
    request: { params: zoneParams },
    responses: {
      204: { description: 'The zone is deleted. No body.' },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: ZONE_NOT_FOUND_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('stores', '{id}/delivery-quote'),
    operationId: 'getDeliveryQuote',
    summary: 'Quote delivery to a point',
    description:
      'Public for approved stores (anonymous shoppers quote before login); ' +
      'a pending, suspended, closed or missing store is the same 404. The ' +
      'verdict is always 200: `serviceable` plus `reason` ' +
      '(`out_of_range` / `no_fee_tier` / `store_closed`), distance, fee ' +
      'and minimum order. A covering active zone prices before tiers; a ' +
      'zone does not extend the delivery radius.',
    tags: ['stores'],
    'x-roles': ['public'],
    request: { params: storeIdParam, query: DeliveryQuoteQuerySchema },
    responses: {
      200: ok('The quote verdict.', DeliveryQuoteResponseSchema),
      404: errorResponse('`NOT_FOUND`: no approved store with that id.'),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
