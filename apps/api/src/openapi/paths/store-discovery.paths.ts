import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import { z } from '../registry.js';
import {
  PublicStoreDetailSchema,
  PublicStoreListResponseSchema,
  StoreDiscoveryQuerySchema,
} from '../schemas/store-discovery.schema.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import { COMMON_ERROR_RESPONSES, VALIDATION_ERROR_RESPONSE } from './health.paths.js';

/**
 * Registers the public store discovery operations (T4.01). Both are
 * `x-roles: ['public']` — anonymous shoppers find a store before
 * login, and there is no optional-auth widening: a pending store is
 * absent/404 for everyone on these routes, its owner included (the
 * console routes are the owner's view).
 *
 * `GET /stores/{slug}` sits beside the console's `GET
 * /stores/{id}`: same template shape, different audience, told
 * apart at runtime by segment shape (UUID/`mine` fall through to
 * the console handlers — see the discovery controller). The
 * document describes both operations because both are served.
 */

function errorResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: ErrorEnvelopeSchema } },
  };
}

export function registerStoreDiscoveryPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: servedPath('stores', ''),
    operationId: 'listStores',
    summary: 'Discover approved stores',
    description:
      'Public. Approved, live stores only. With `latitude`+`longitude`, ' +
      'stores inside the discovery window (the greater of the store’s ' +
      'delivery radius and 10 km) are quoted in one query and ordered ' +
      'serviceable-and-open first, then serviceable-but-closed, then ' +
      'unserviceable (`out_of_range` / `no_fee_tier`), each by distance. ' +
      'Without a point, every approved store is listed by rating and the ' +
      'quote fields are null (not evaluated). `query` matches name/slug; ' +
      '`categoryId` keeps stores with an active product in that category ' +
      'subtree. Keyset pagination; briefly cacheable ' +
      '(`Cache-Control: public, max-age=30`).',
    tags: ['stores'],
    'x-roles': ['public'],
    request: { query: StoreDiscoveryQuerySchema },
    responses: {
      200: {
        description: 'One keyset page of approved stores.',
        content: { 'application/json': { schema: PublicStoreListResponseSchema } },
      },
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('stores', '{slug}'),
    operationId: 'getStoreBySlug',
    summary: 'Get an approved store by slug',
    description:
      'Public. The shopper-facing profile: contact, pin, rating, open ' +
      'verdict, hours grid, delivery tiers and active-zone summary. ' +
      'Pending, suspended, closed, deleted and missing slugs answer the ' +
      'same 404. A UUID segment is the console read (`GET ' +
      '/stores/{id}`), not this operation. Briefly cacheable ' +
      '(`Cache-Control: public, max-age=30`).',
    tags: ['stores'],
    'x-roles': ['public'],
    request: {
      params: z.object({
        slug: z.string().openapi({
          description: 'The store slug, as listed by discovery.',
          example: 'fresh-tarkari-dhangadhi',
        }),
      }),
    },
    responses: {
      200: {
        description: 'The approved store.',
        content: { 'application/json': { schema: PublicStoreDetailSchema } },
      },
      404: errorResponse('`NOT_FOUND`: no approved store with that slug.'),
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('stores', 'by-id/{id}'),
    operationId: 'getStoreById',
    summary: 'Get an approved store by id',
    description:
      'Public. The slug profile addressed by id, for UUID references ' +
      '(banner `store` targets, deep links) that must resolve to the ' +
      'canonical slug page. Pending, suspended, closed, deleted and ' +
      'missing ids answer the same 404; the console read ' +
      '(`GET /stores/{id}`) remains the owner’s view of every state. ' +
      'Briefly cacheable (`Cache-Control: public, max-age=30`).',
    tags: ['stores'],
    'x-roles': ['public'],
    request: {
      params: z.object({
        id: z.string().uuid().openapi({ description: 'The store id.' }),
      }),
    },
    responses: {
      200: {
        description: 'The approved store.',
        content: { 'application/json': { schema: PublicStoreDetailSchema } },
      },
      404: errorResponse('`NOT_FOUND`: no approved store with that id.'),
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
