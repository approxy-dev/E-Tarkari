import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import { z } from '../registry.js';
import {
  CategoryAdminListQuerySchema,
  CategoryAdminListResponseSchema,
  CategoryResponseSchema,
  CategoryTreeResponseSchema,
  CreateCategoryBodySchema,
  UpdateCategoryBodySchema,
} from '../schemas/categories.schema.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the category operations (T3.05). The `x-roles` values
 * duplicate the controllers' declarations; `compareRoutes` checks
 * the two agree at boot. Admin CRUD is admin-only; the tree is
 * public. `DELETE` deactivates and returns the category — there is
 * no row delete (gap G13).
 */

function errorResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: ErrorEnvelopeSchema } },
  };
}

const categoryIdParam = z.object({
  id: z.string().uuid().openapi({ description: 'The category id.' }),
});

const NOT_FOUND_RESPONSE = errorResponse('`NOT_FOUND`: no such category.');

function ok(description: string, schema: z.ZodType) {
  return { description, content: { 'application/json': { schema } } };
}

export function registerCategoriesPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'post',
    path: servedPath('admin/categories', ''),
    operationId: 'createCategory',
    summary: 'Create a category',
    description:
      'Admin only. Both names are required. Omit `slug` to derive one from ' +
      '`nameEn` (suffixed when taken); an explicit taken slug is 409 ' +
      '`SLUG_TAKEN`. The tree is at most three levels deep; creating under a ' +
      'grandchild, or under a parent that does not exist, is 422. ' +
      '`imageFileKey` must be the caller’s own confirmed `category_image` upload.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: {
      body: {
        required: true,
        content: { 'application/json': { schema: CreateCategoryBodySchema } },
      },
    },
    responses: {
      201: ok('The created category.', CategoryResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      409: errorResponse('`SLUG_TAKEN`: the explicit slug is already in use.'),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('admin/categories', ''),
    operationId: 'listAdminCategories',
    summary: 'List categories (admin, flat)',
    description:
      'Admin only. Flat keyset pages ordered by `sortOrder`, then `nameEn`, ' +
      'then `id`, inactive categories included. Omit `parentId` for every ' +
      'category, pass `root` for roots only, or a category id for its children.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: { query: CategoryAdminListQuerySchema },
    responses: {
      200: ok('One page of categories.', CategoryAdminListResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('admin/categories', '{id}'),
    operationId: 'getAdminCategory',
    summary: 'Get one category (admin)',
    description: 'Admin only. Inactive categories are returned.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: { params: categoryIdParam },
    responses: {
      200: ok('The category.', CategoryResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'patch',
    path: servedPath('admin/categories', '{id}'),
    operationId: 'updateCategory',
    summary: 'Update a category',
    description:
      'Admin only. Partial update; at least one field is required. ' +
      '`parentId: null` moves the category to the root; parenting it to ' +
      'itself or a descendant is 422 (`category_cycle`), and the moved ' +
      'subtree must still fit within three levels ' +
      '(`category_depth_exceeded`). A slug change onto a taken slug is 409 ' +
      '`SLUG_TAKEN`. `imageFileKey: null` clears the image.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: {
      params: categoryIdParam,
      body: {
        required: true,
        content: { 'application/json': { schema: UpdateCategoryBodySchema } },
      },
    },
    responses: {
      200: ok('The updated category.', CategoryResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      409: errorResponse('`SLUG_TAKEN`: the new slug is already in use.'),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'delete',
    path: servedPath('admin/categories', '{id}'),
    operationId: 'deactivateCategory',
    summary: 'Deactivate a category',
    description:
      'Admin only. Sets `isActive` to false and returns the category; the ' +
      'row is never deleted. Idempotent. Children keep their own active ' +
      'flag and products keep their category — the subtree is hidden from ' +
      'the public tree only while an ancestor is inactive, so reactivating ' +
      '(PATCH `isActive: true`) restores it exactly.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: { params: categoryIdParam },
    responses: {
      200: ok('The deactivated category.', CategoryResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('categories', ''),
    operationId: 'getCategoryTree',
    summary: 'Get the public category tree',
    description:
      'Public: anonymous shoppers browse the taxonomy before login. Active ' +
      'roots with nested active children, siblings ordered by `sortOrder`, ' +
      'then `nameEn`, then `id`. An inactive category hides its whole ' +
      'subtree. Briefly cacheable (`Cache-Control: public, max-age=60`).',
    tags: ['categories'],
    'x-roles': ['public'],
    responses: {
      200: ok('The active category tree.', CategoryTreeResponseSchema),
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
