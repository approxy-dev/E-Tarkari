import { Errors } from '../../common/errors/app-error.js';
import { findDefaultImage, type DefaultImageKind } from './default-images.manifest.js';

/**
 * Write-side selection handling shared by products, categories and
 * stores. A body may carry an uploaded fileKey (the owner's own photo)
 * OR a system `defaultImage` slug — never both. The chosen default is
 * stored as its relative path in the same column an upload key would
 * occupy, so every existing read path (public shelf, store card,
 * category tree) renders it with no special case.
 */

/**
 * Merge one image slot's two inputs into the value to store:
 * - both set (non-null) → 422 `conflicting_image`
 * - default slug set → validated against the manifest for `kind`
 *   (422 `unknown_default_image`), stored as its relative path
 * - fileKey set/null → passed through (upload ownership is asserted
 *   by the caller, in its transaction)
 * - default slug null with no fileKey → null (clears the image)
 * - neither present → undefined (leave unchanged on PATCH)
 */
export function mergeImageSelection(input: {
  kind: DefaultImageKind;
  defaultField: string;
  fileKey: string | null | undefined;
  defaultImage: string | null | undefined;
}): string | null | undefined {
  const { kind, defaultField, fileKey, defaultImage } = input;
  if (fileKey != null && defaultImage != null) {
    throw Errors.validation([{ field: defaultField, rule: 'conflicting_image' }]);
  }
  if (defaultImage != null) {
    const image = findDefaultImage(kind, defaultImage);
    if (image === null) {
      throw Errors.validation([{ field: defaultField, rule: 'unknown_default_image' }]);
    }
    return image.url;
  }
  if (fileKey !== undefined) return fileKey;
  if (defaultImage === null) return null;
  return undefined;
}
