import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import { z } from '../registry.js';
import { DefaultImageListSchema } from '../schemas/default-images.schema.js';
import { COMMON_ERROR_RESPONSES } from './health.paths.js';

/** Registers the public system default-image library routes. */
export function registerDefaultImagesPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: servedPath('default-images', ''),
    operationId: 'listDefaultImages',
    summary: 'System default-image library',
    description:
      'Curated images a store owner/admin can pick by item name (English, ' +
      'Nepali, romanized keywords) instead of uploading a photo. Public: ' +
      'the same library for everyone, and catalog imagery must load for ' +
      'anonymous shoppers. Optionally narrow with `?kind=`.',
    tags: ['default-images'],
    'x-roles': ['public'],
    request: {
      query: z.object({
        kind: z
          .enum(['products', 'categories', 'store'])
          .optional()
          .describe('Narrow to one kind.'),
      }),
    },
    responses: {
      200: {
        description: 'The library (or one kind of it).',
        content: { 'application/json': { schema: DefaultImageListSchema } },
      },
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('default-images', '{kind}/{file}'),
    operationId: 'getDefaultImageFile',
    summary: 'One system default image file',
    description:
      'Serves exactly the manifest files (`<slug>.webp`); anything else ' +
      'is 404. Immutable cache headers.',
    tags: ['default-images'],
    'x-roles': ['public'],
    request: {
      params: z.object({
        kind: z.enum(['products', 'categories', 'store']).describe('Image kind.'),
        file: z.string().describe('File name from the manifest URL, e.g. "tomato.webp".'),
      }),
    },
    responses: {
      200: {
        description: 'The WebP image bytes.',
        content: { 'image/webp': { schema: z.string().openapi({ format: 'binary' }) } },
      },
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
