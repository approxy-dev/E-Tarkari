import { createReadStream, existsSync, statSync, type ReadStream } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Injectable } from '@nestjs/common';
import { Errors } from '../../common/errors/app-error.js';
import {
  DEFAULT_IMAGES,
  findDefaultImageFile,
  type DefaultImage,
} from './default-images.manifest.js';

/**
 * Serves the system default-image library and validates selections.
 *
 * The file route is an allowlist, not a static-file server: kind +
 * file name must name a manifest row exactly, so `..`, absolute paths,
 * other extensions and unlisted files are all the same 404. Bytes come
 * from `apps/api/assets/default-images/` — resolved relative to this
 * module so it works identically from `src/` (tsx/nest watch), `dist/`
 * (built), and the Docker runtime image (which copies `assets/`
 * beside `dist/`; see apps/api/Dockerfile).
 */

export interface DefaultImageFile {
  stream: ReadStream;
  sizeBytes: number;
  fileName: string;
}

/** `apps/api` root from both `src/modules/default-images` and `dist/modules/default-images`. */
function assetsRoot(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, '..', '..', '..', 'assets', 'default-images'),
    path.resolve(process.cwd(), 'apps', 'api', 'assets', 'default-images'),
    path.resolve(process.cwd(), 'assets', 'default-images'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return candidates[0] as string;
}

@Injectable()
export class DefaultImagesService {
  /** The full manifest, optionally narrowed to one kind. */
  list(kind?: string): { items: DefaultImage[] } {
    const items =
      kind === undefined
        ? [...DEFAULT_IMAGES]
        : DEFAULT_IMAGES.filter((image) => image.kind === kind);
    return { items };
  }

  /** Stream one allowlisted file; every miss is the same 404. */
  file(kind: string, fileName: string): DefaultImageFile {
    const image = findDefaultImageFile(kind, fileName);
    if (image === null) throw Errors.notFound('default image');
    const filePath = path.join(assetsRoot(), image.kind, `${image.slug}.webp`);
    let sizeBytes: number;
    try {
      sizeBytes = statSync(filePath).size;
    } catch {
      // A manifest row whose asset is missing from the deployment is
      // indistinguishable from an unknown image to the caller.
      throw Errors.notFound('default image');
    }
    return {
      stream: createReadStream(filePath),
      sizeBytes,
      fileName: `${image.slug}.webp`,
    };
  }
}
