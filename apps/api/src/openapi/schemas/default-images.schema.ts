import { registry, z } from '../registry.js';

/**
 * System default-image library: owners pick an image by item name
 * (English, Nepali or romanized keywords) instead of uploading, or
 * upload/capture their own photo — both are first-class on product,
 * category and store writes via `defaultImage` vs the fileKey fields.
 */

export const DefaultImageSchema = registry.register(
  'DefaultImage',
  z
    .object({
      slug: z.string().describe('Selection value sent as `defaultImage`, e.g. "tomato".'),
      kind: z.enum(['products', 'categories', 'store']),
      nameEn: z.string(),
      nameNe: z.string(),
      keywords: z
        .array(z.string())
        .describe('Search terms incl. romanized Nepali, e.g. ["golbheda", "tamatar", "tomato"].'),
      url: z.string().describe('Relative URL path; resolve against the API origin to display.'),
    })
    .openapi({ additionalProperties: false }),
);
export type DefaultImageResponse = z.infer<typeof DefaultImageSchema>;

export const DefaultImageListSchema = registry.register(
  'DefaultImageList',
  z.object({ items: z.array(DefaultImageSchema) }).openapi({ additionalProperties: false }),
);

/** Shared write-body field: pick a system default image by slug. */
export const defaultImageField = (kind: 'products' | 'categories' | 'store') =>
  z
    .string()
    .trim()
    .min(1)
    .max(80)
    .nullable()
    .optional()
    .openapi({
      description:
        `Slug of a system default image of kind \`${kind}\` from ` +
        '`GET /default-images` (e.g. "tomato"), chosen instead of uploading ' +
        'a photo. Unknown slug or wrong kind is 422 (`unknown_default_image`); ' +
        'sending both a fileKey and a default image is 422 ' +
        '(`conflicting_image`). `null` clears the image on PATCH.',
      example:
        kind === 'products' ? 'tomato' : kind === 'categories' ? 'leafy-greens' : 'store-banner',
    });
