import type { ApiSchema } from '@etarkari/shared/api-types';
import { apiBaseUrl } from './api';

/**
 * System default images in the console: owners pick a ready-made
 * image by item name (English / Nepali / romanized) when they have no
 * photo, or upload/capture their own — the draft keeps exactly one of
 * fileKey / defaultImage, mirroring the API rule.
 */

export type DefaultImage = ApiSchema<'DefaultImage'>;
export type DefaultImageKind = DefaultImage['kind'];

/**
 * Resolve a stored image URL for display: system defaults (and any
 * API-relative path) are prefixed with the API origin; absolute URLs
 * and local object URLs pass through. Without this, a default image
 * preview would resolve against the console origin and 404.
 */
export function resolveImageUrl(
  url: string | null | undefined,
  baseUrl: string = apiBaseUrl(),
): string | null {
  if (url === null || url === undefined || url === '') return null;
  if (url.startsWith('/')) return `${baseUrl.replace(/\/+$/, '')}${url}`;
  return url;
}

/** Search the library by item name in any spelling the owner tries. */
export function filterDefaultImages(images: DefaultImage[], query: string): DefaultImage[] {
  const needle = query.trim().toLowerCase();
  if (needle === '') return images;
  return images.filter((image) =>
    [image.slug, image.nameEn, image.nameNe, ...image.keywords]
      .join(' ')
      .toLowerCase()
      .includes(needle),
  );
}
