import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import { z } from '../registry.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  CreateProductBodySchema,
  ProductDetailResponseSchema,
  ProductListQuerySchema,
  ProductListResponseSchema,
  ProductResponseSchema,
  UpdateProductBodySchema,
} from '../schemas/products.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the product operations (T3.06). The `x-roles` values
 * duplicate `ProductsController`'s declarations; `compareRoutes`
 * checks the two agree at boot. Writes are admin/owner/manager
 * (plain staff reach the service for the clearer 403; cross-store
 * is the ownership 404). List/detail are public — anonymous shoppers
 * see active products of an approved store — and widen for a
 * presented credential with store access, which is an ownership
 * decision in the service, not a role.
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
const productParams = z.object({
  id: z.string().uuid().openapi({ description: 'The store id.' }),
  productId: z.string().uuid().openapi({ description: 'The product id.' }),
});

const WRITE_ROLES = ['admin', 'store_owner', 'store_staff'] as const;
const NOT_FOUND_RESPONSE = errorResponse(
  '`NOT_FOUND`: no such store or product — including one belonging to another store.',
);
const NAME_TAKEN_RESPONSE = errorResponse(
  '`PRODUCT_NAME_TAKEN`: a live product of this store already has that English name.',
);

function ok(description: string, schema: z.ZodType) {
  return { description, content: { 'application/json': { schema } } };
}

export function registerProductsPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'post',
    path: servedPath('stores', '{id}/products'),
    operationId: 'createProduct',
    summary: 'Create a product',
    description:
      'Admin, the store owner, or a manager of the store; plain staff get ' +
      '403 and another store’s owner 404. Both names are required; the ' +
      'English name must be unique among the store’s live products ' +
      '(case-insensitive) or the create is 409 `PRODUCT_NAME_TAKEN` — the ' +
      'same name in another store is fine. A `categoryId` must exist and ' +
      'be active through its ancestors (422). Images must be the caller’s ' +
      'own confirmed `product_image` uploads. No variant is created with ' +
      'the product (`minVariantPrice` starts null); an inventory row at ' +
      'zero is.',
    tags: ['products'],
    'x-roles': [...WRITE_ROLES],
    security: [{ bearerAuth: [] }],
    request: {
      params: storeIdParam,
      body: {
        required: true,
        content: { 'application/json': { schema: CreateProductBodySchema } },
      },
    },
    responses: {
      201: ok('The created product.', ProductResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      409: NAME_TAKEN_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('stores', '{id}/products'),
    operationId: 'listStoreProducts',
    summary: 'List a store’s products',
    description:
      'Public: anonymous shoppers list the active products of an approved ' +
      'store, ordered by `sortOrder`, then `nameEn`, then `id`, keyset-' +
      'paginated, with optional `categoryId` and `q` (substring over both ' +
      'names and search keywords) filters. Each product carries an ' +
      '`inStock` flag (never a quantity) and `minVariantPrice`, the ' +
      'cheapest active variant’s price or null. A signed-in caller with ' +
      'access ' +
      'to the store (owner, staff, admin) may pass `includeInactive=true` ' +
      'for the management view — inactive products included, any store ' +
      'status; anonymous is 401 there, anyone else 404. An unapproved ' +
      'store is 404 to everyone without store access.',
    tags: ['products'],
    'x-roles': ['public'],
    request: { params: storeIdParam, query: ProductListQuerySchema },
    responses: {
      200: ok('One page of products.', ProductListResponseSchema),
      401: errorResponse('`UNAUTHORIZED`: `includeInactive` needs a signed-in caller.'),
      404: NOT_FOUND_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('stores', '{id}/products/{productId}'),
    operationId: 'getStoreProduct',
    summary: 'Get one product',
    description:
      'Public when the product is active and the store approved. An ' +
      'inactive product, or one of an unapproved store, is visible only ' +
      'to a signed-in caller with store access (owner, staff, admin) and ' +
      'is the same 404 as missing for everyone else. A soft-deleted ' +
      'product is 404 for everyone. The detail embeds the variants in ' +
      'creation order — active only publicly, inactive included for ' +
      'store access.',
    tags: ['products'],
    'x-roles': ['public'],
    request: { params: productParams },
    responses: {
      200: ok('The product with its variants.', ProductDetailResponseSchema),
      404: NOT_FOUND_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'patch',
    path: servedPath('stores', '{id}/products/{productId}'),
    operationId: 'updateProduct',
    summary: 'Update a product',
    description:
      'Admin, the store owner, or a manager; plain staff 403, cross-store ' +
      '404. Partial update; at least one field is required. `baseUnit` is ' +
      'immutable and not accepted. `isActive` toggles public visibility. ' +
      'Renaming onto another live product’s English name in the same ' +
      'store is 409 `PRODUCT_NAME_TAKEN`. Changing `categoryId` ' +
      're-validates the category (exists, active through its ancestors); ' +
      'leaving it unchanged keeps a since-deactivated category.',
    tags: ['products'],
    'x-roles': [...WRITE_ROLES],
    security: [{ bearerAuth: [] }],
    request: {
      params: productParams,
      body: {
        required: true,
        content: { 'application/json': { schema: UpdateProductBodySchema } },
      },
    },
    responses: {
      200: ok('The updated product.', ProductResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      409: NAME_TAKEN_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'delete',
    path: servedPath('stores', '{id}/products/{productId}'),
    operationId: 'deleteProduct',
    summary: 'Delete a product (soft)',
    description:
      'Admin, the store owner, or a manager; plain staff 403, cross-store ' +
      '404. Soft-delete: the product leaves every API view, its history ' +
      '(inventory, order items) stays, and its English name is freed for ' +
      'a new product in the store. Deleting an already-deleted product ' +
      'is 404.',
    tags: ['products'],
    'x-roles': [...WRITE_ROLES],
    security: [{ bearerAuth: [] }],
    request: { params: productParams },
    responses: {
      204: { description: 'The product was soft-deleted.' },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
