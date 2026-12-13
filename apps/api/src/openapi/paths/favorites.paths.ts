import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import { z } from '../registry.js';
import {
  FavoriteItemSchema,
  FavoritesQuerySchema,
  FavoritesResponseSchema,
} from '../schemas/favorites.schema.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the favorites operations (T4.03). The `x-roles` values
 * duplicate the controller's class-level `@Roles('customer')`;
 * `compareRoutes` checks the two agree at boot.
 */

function errorResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: ErrorEnvelopeSchema } },
  };
}

const productIdParam = z.object({
  productId: z.string().uuid().openapi({ description: 'The product id.' }),
});

export function registerFavoritesPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: servedPath('me/favorites', ''),
    operationId: 'listFavorites',
    summary: 'List saved favorites with current price and stock',
    description:
      'The caller’s saved products across stores, newest saved first, ' +
      'keyset-paginated. Price and stock are read live on every list — ' +
      '`minVariantPrice`, `inStock` and the cheapest variant’s ' +
      '`availableUnits` are current, never snapshotted at save time. ' +
      'A product that is no longer live (inactive, deleted, or its ' +
      'store not approved) drops out of the list; the save itself is ' +
      'kept and the item returns, in its original position, if the ' +
      'product is restored.',
    tags: ['favorites'],
    'x-roles': ['customer'],
    security: [{ bearerAuth: [] }],
    request: { query: FavoritesQuerySchema },
    responses: {
      200: {
        description: 'One keyset page of the caller’s favorites.',
        content: { 'application/json': { schema: FavoritesResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'put',
    path: servedPath('me/favorites', '{productId}'),
    operationId: 'addFavorite',
    summary: 'Save a product to favorites',
    description:
      'Idempotent: saving an already-saved product answers the same ' +
      '200 with the same favorite (original `favoritedAt`, current ' +
      'price/stock), so a retry is safe and the list order does not ' +
      'move. The product must be live — active, not deleted, of an ' +
      'approved store — or the answer is the same 404 as a missing ' +
      'product. At most 500 favorites per customer; saving a new one ' +
      'beyond that is 409 `FAVORITE_LIMIT_REACHED` (a repeat save at ' +
      'the cap still succeeds). Cookie-authenticated callers must ' +
      'send the CSRF header.',
    tags: ['favorites'],
    'x-roles': ['customer'],
    security: [{ bearerAuth: [] }],
    request: { params: productIdParam },
    responses: {
      200: {
        description: 'The favorite, as the list renders it.',
        content: { 'application/json': { schema: FavoriteItemSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: errorResponse(
        '`NOT_FOUND`: no live product with that id (inactive, deleted ' +
          'and unapproved-store products included).',
      ),
      409: errorResponse('`FAVORITE_LIMIT_REACHED`: 500 favorites already saved.'),
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'delete',
    path: servedPath('me/favorites', '{productId}'),
    operationId: 'removeFavorite',
    summary: 'Remove a product from favorites',
    description:
      'Removes only the caller’s own save. Answers 204 whether or ' +
      'not a row was removed — a product saved by another customer, ' +
      'one never saved, and one no longer live (hidden from the ' +
      'list) are indistinguishable, so the endpoint cannot probe ' +
      'anyone’s list and a retry is safe. Cookie-authenticated ' +
      'callers must send the CSRF header.',
    tags: ['favorites'],
    'x-roles': ['customer'],
    security: [{ bearerAuth: [] }],
    request: { params: productIdParam },
    responses: {
      204: { description: 'The product is not in the caller’s favorites. No body.' },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
