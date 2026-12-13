import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import { z } from '../registry.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  CreateVariantBodySchema,
  UpdateVariantBodySchema,
  VariantListQuerySchema,
  VariantListResponseSchema,
  VariantResponseSchema,
} from '../schemas/variants.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the variant operations (T3.07). The `x-roles` values
 * duplicate `VariantsController`'s declarations; `compareRoutes`
 * checks the two agree at boot. Writes are admin/owner/manager
 * (plain staff reach the service for the clearer 403; cross-store
 * is the ownership 404). List/detail are public — anonymous
 * shoppers see active variants of an active product of an approved
 * store — and widen for a presented credential with store access,
 * which is an ownership decision in the service, not a role.
 */

function errorResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: ErrorEnvelopeSchema } },
  };
}

const variantParams = z.object({
  id: z.string().uuid().openapi({ description: 'The store id.' }),
  productId: z.string().uuid().openapi({ description: 'The product id.' }),
});
const variantDetailParams = z.object({
  id: z.string().uuid().openapi({ description: 'The store id.' }),
  productId: z.string().uuid().openapi({ description: 'The product id.' }),
  variantId: z.string().uuid().openapi({ description: 'The variant id.' }),
});

const WRITE_ROLES = ['admin', 'store_owner', 'store_staff'] as const;
const NOT_FOUND_RESPONSE = errorResponse(
  '`NOT_FOUND`: no such store, product or variant — including one belonging to another store.',
);
const NAME_SKU_TAKEN_RESPONSE = errorResponse(
  '`VARIANT_NAME_TAKEN` / `VARIANT_SKU_TAKEN`: a sibling variant of this ' +
    'product already has that English name or SKU.',
);

function ok(description: string, schema: z.ZodType) {
  return { description, content: { 'application/json': { schema } } };
}

export function registerVariantsPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'post',
    path: servedPath('stores', '{id}/products/{productId}/variants'),
    operationId: 'createProductVariant',
    summary: 'Create a product variant',
    description:
      'Admin, the store owner, or a manager of the store; plain staff get ' +
      '403 and another store’s owner 404. Both names are required; the ' +
      'English name and SKU must each be unique within the product (409). ' +
      'Money (`price`, `mrp`) and quantities (`baseQty`, `minOrderQty`, ' +
      '`qtyStep`, `maxOrderQty`) are decimal strings, never JSON numbers. ' +
      '`price` must be above zero, `mrp` at least `price`, whole-only ' +
      'variants need whole min/step/max, `minOrderQty` must be a multiple ' +
      'of `qtyStep`, and `unit` must be compatible with the product’s ' +
      '`baseUnit` — violations are 422 with field errors. Allowed in any ' +
      'store status and on an inactive product.',
    tags: ['products'],
    'x-roles': [...WRITE_ROLES],
    security: [{ bearerAuth: [] }],
    request: {
      params: variantParams,
      body: {
        required: true,
        content: { 'application/json': { schema: CreateVariantBodySchema } },
      },
    },
    responses: {
      201: ok('The created variant.', VariantResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      409: NAME_SKU_TAKEN_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('stores', '{id}/products/{productId}/variants'),
    operationId: 'listProductVariants',
    summary: 'List a product’s variants',
    description:
      'Public: anonymous shoppers list the active variants of an active ' +
      'product of an approved store, in creation order. A signed-in ' +
      'caller with access to the store (owner, staff, admin) may pass ' +
      '`includeInactive=true` for the management view — inactive variants ' +
      'included, any store/product status; anonymous is 401 there, ' +
      'anyone else 404. An unapproved store or inactive product is 404 ' +
      'to everyone without store access.',
    tags: ['products'],
    'x-roles': ['public'],
    request: { params: variantParams, query: VariantListQuerySchema },
    responses: {
      200: ok('The variants.', VariantListResponseSchema),
      401: errorResponse('`UNAUTHORIZED`: `includeInactive` needs a signed-in caller.'),
      404: NOT_FOUND_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('stores', '{id}/products/{productId}/variants/{variantId}'),
    operationId: 'getProductVariant',
    summary: 'Get one variant',
    description:
      'Public when the variant and product are active and the store ' +
      'approved. An inactive variant, inactive product, or unapproved ' +
      'store is visible only to a signed-in caller with store access ' +
      '(owner, staff, admin) and is the same 404 as missing for everyone ' +
      'else.',
    tags: ['products'],
    'x-roles': ['public'],
    request: { params: variantDetailParams },
    responses: {
      200: ok('The variant.', VariantResponseSchema),
      404: NOT_FOUND_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'patch',
    path: servedPath('stores', '{id}/products/{productId}/variants/{variantId}'),
    operationId: 'updateProductVariant',
    summary: 'Update a variant',
    description:
      'Admin, the store owner, or a manager; plain staff 403, cross-store ' +
      '404. Partial update; at least one field is required. Rules are ' +
      'checked on the merged state (raising `price` above the stored ' +
      '`mrp` is 422). Renaming or re-SKU-ing onto a sibling variant is ' +
      '409. `isActive` toggles public visibility. Price, mrp and ' +
      '`isActive` changes are audited by the database trigger.',
    tags: ['products'],
    'x-roles': [...WRITE_ROLES],
    security: [{ bearerAuth: [] }],
    request: {
      params: variantDetailParams,
      body: {
        required: true,
        content: { 'application/json': { schema: UpdateVariantBodySchema } },
      },
    },
    responses: {
      200: ok('The updated variant.', VariantResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      409: NAME_SKU_TAKEN_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'delete',
    path: servedPath('stores', '{id}/products/{productId}/variants/{variantId}'),
    operationId: 'deleteProductVariant',
    summary: 'Delete a variant (deactivate)',
    description:
      'Admin, the store owner, or a manager; plain staff 403, cross-store ' +
      '404. Deactivates the variant and returns it: the row and its ' +
      'cart/order history stay, it leaves the public shelf, and its name ' +
      'and SKU stay taken. Idempotent — deleting an inactive variant ' +
      'answers it unchanged. PATCH `isActive: true` reactivates.',
    tags: ['products'],
    'x-roles': [...WRITE_ROLES],
    security: [{ bearerAuth: [] }],
    request: { params: variantDetailParams },
    responses: {
      200: ok('The deactivated variant.', VariantResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
