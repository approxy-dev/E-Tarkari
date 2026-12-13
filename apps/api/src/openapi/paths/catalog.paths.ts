import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import { z } from '../registry.js';
import {
  CatalogQuerySchema,
  CatalogResponseSchema,
  PublicProductDetailSchema,
} from '../schemas/catalog.schema.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import { COMMON_ERROR_RESPONSES, VALIDATION_ERROR_RESPONSE } from './health.paths.js';

/**
 * Registers the catalog discovery operations (T4.02). Both are
 * `x-roles: ['public']` with no optional-auth widening — an approved
 * store's active products are the whole audience, for the owner
 * too (the T3.06 shelf is the management view).
 */

function errorResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: ErrorEnvelopeSchema } },
  };
}

export function registerCatalogPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: servedPath('stores', '{id}/catalog'),
    operationId: 'getStoreCatalog',
    summary: 'Browse and search an approved store’s catalog',
    description:
      'Public. Active products of an approved store only — a pending, ' +
      'suspended, closed, deleted or missing store is the same 404. ' +
      'Each product embeds its active variants with live ' +
      '`availableUnits` (out-of-stock variants show `"0"`, never ' +
      'hidden), `minVariantPrice`, `inStock`, and the approved, ' +
      'in-window offers applicable to it (store, platform and ' +
      'targeted; summarized, no discount computed). `categoryId` ' +
      'rolls up active subcategories. `query` is ranked trigram ' +
      'search over the English name, Nepali name and search keywords ' +
      '(`golbheda`, `गोलभेडा` and `tomato` all find the tomato); ' +
      'with a query the order is relevance, without one shelf order. ' +
      'Keyset pagination; briefly cacheable ' +
      '(`Cache-Control: public, max-age=30`). The management-shaped ' +
      'shelf (`GET /stores/{id}/products`) remains the owner’s view.',
    tags: ['products'],
    'x-roles': ['public'],
    request: {
      params: z.object({
        id: z.string().uuid().openapi({ description: 'The store id.' }),
      }),
      query: CatalogQuerySchema,
    },
    responses: {
      200: {
        description: 'One keyset page of the store’s catalog.',
        content: { 'application/json': { schema: CatalogResponseSchema } },
      },
      404: errorResponse('`NOT_FOUND`: no approved store with that id.'),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('products', '{id}'),
    operationId: 'getPublicProduct',
    summary: 'Get a public product by id',
    description:
      'Public. One active product of an approved store: variants ' +
      'with live `availableUnits`, applicable offers summarized, ' +
      'freshness/return policy, and a store summary (`slug`, names, ' +
      '`openNow`). Inactive, deleted and unapproved-store products ' +
      'answer the same 404 as missing. Briefly cacheable ' +
      '(`Cache-Control: public, max-age=30`).',
    tags: ['products'],
    'x-roles': ['public'],
    request: {
      params: z.object({
        id: z.string().uuid().openapi({ description: 'The product id.' }),
      }),
    },
    responses: {
      200: {
        description: 'The public product.',
        content: { 'application/json': { schema: PublicProductDetailSchema } },
      },
      404: errorResponse('`NOT_FOUND`: no active product of an approved store with that id.'),
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
