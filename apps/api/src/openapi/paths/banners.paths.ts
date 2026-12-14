import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import { z } from '../registry.js';
import {
  BannerAdminListQuerySchema,
  BannerAdminListResponseSchema,
  BannerResponseSchema,
  CreateBannerBodySchema,
  PublicBannerListResponseSchema,
  UpdateBannerBodySchema,
} from '../schemas/banners.schema.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the banner operations (T7.03). The `x-roles` values
 * duplicate the controllers' declarations; `compareRoutes` checks
 * the two agree at boot. Admin CRUD is admin-only; the carousel
 * is public. `DELETE` removes the row and returns the banner as
 * it was.
 */

function errorResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: ErrorEnvelopeSchema } },
  };
}

const bannerIdParam = z.object({
  id: z.string().uuid().openapi({ description: 'The banner id.' }),
});

const NOT_FOUND_RESPONSE = errorResponse('`NOT_FOUND`: no such banner.');

function ok(description: string, schema: z.ZodType) {
  return { description, content: { 'application/json': { schema } } };
}

export function registerBannersPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'post',
    path: servedPath('admin/banners', ''),
    operationId: 'createBanner',
    summary: 'Create a banner',
    description:
      'Admin only. Both titles and `imageUploadId` (the caller’s own ' +
      'confirmed `banner_image` upload) are required. `linkType`/`linkTarget` ' +
      'are judged as a pair: `none` carries no target, entity types carry ' +
      'an existing row’s UUID, `url` carries an https URL only. The window ' +
      'bounds are independently nullable; a closed window must end after ' +
      'it starts. Omit `sortOrder` to append after the current banners.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: {
      body: {
        required: true,
        content: { 'application/json': { schema: CreateBannerBodySchema } },
      },
    },
    responses: {
      201: ok('The created banner.', BannerResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('admin/banners', ''),
    operationId: 'listAdminBanners',
    summary: 'List banners (admin)',
    description:
      'Admin only. Keyset pages in carousel order (`sortOrder`, then ' +
      'creation time, then `id`), inactive and expired banners included. ' +
      'Filter by derived `state` (live/scheduled/expired/inactive) and/or ' +
      '`linkType`.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: { query: BannerAdminListQuerySchema },
    responses: {
      200: ok('One page of banners.', BannerAdminListResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('admin/banners', '{id}'),
    operationId: 'getAdminBanner',
    summary: 'Get one banner (admin)',
    description: 'Admin only. Inactive and expired banners are returned.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: { params: bannerIdParam },
    responses: {
      200: ok('The banner.', BannerResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'patch',
    path: servedPath('admin/banners', '{id}'),
    operationId: 'updateBanner',
    summary: 'Update a banner',
    description:
      'Admin only. Partial update; at least one field is required. The ' +
      'link pair and window are judged on the merged banner, so patching ' +
      'one half against an incompatible stored half is 422. ' +
      '`startsAt`/`endsAt: null` clears that bound; the image can be ' +
      'replaced (own confirmed `banner_image` upload) but not cleared.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: {
      params: bannerIdParam,
      body: {
        required: true,
        content: { 'application/json': { schema: UpdateBannerBodySchema } },
      },
    },
    responses: {
      200: ok('The updated banner.', BannerResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'delete',
    path: servedPath('admin/banners', '{id}'),
    operationId: 'deleteBanner',
    summary: 'Delete a banner',
    description:
      'Admin only. Removes the row and returns the banner as it was; ' +
      'the `banner.delete` audit row keeps the record. To take a banner ' +
      'down reversibly, PATCH `isActive: false` instead.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: { params: bannerIdParam },
    responses: {
      200: ok('The deleted banner, as it was.', BannerResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('banners', ''),
    operationId: 'listPublicBanners',
    summary: 'Get the public banner carousel',
    description:
      'Public: anonymous shoppers see the home screen before login. ' +
      'Active banners inside their window only, ordered by `sortOrder`, ' +
      'then creation time, then `id`. Briefly cacheable ' +
      '(`Cache-Control: public, max-age=30`).',
    tags: ['banners'],
    'x-roles': ['public'],
    responses: {
      200: ok('The live banners, in carousel order.', PublicBannerListResponseSchema),
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
