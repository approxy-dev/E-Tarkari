import { Controller, Get, Header, Module, Param, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { Public } from '../../common/decorators/public.decorator.js';
import { DefaultImagesService } from './default-images.service.js';
import type { DefaultImage } from './default-images.manifest.js';

/**
 * `GET /default-images` + `GET /default-images/:kind/:file` — the
 * system default-image library owners pick from when they have no
 * photo of their own (docs/default-images.md).
 *
 * Public on purpose, like the public upload route: catalog imagery
 * must load for anonymous shoppers, and the picker list is the same
 * for everyone. The file route is a manifest allowlist — unknown
 * kind/file, traversal and other extensions are one 404. Responses
 * are immutable-cacheable: a slug names one shipped asset; replacing
 * an image means shipping a new slug (or accepting the cache window).
 */
/**
 * Manifest cache policy: the list changes only when a release ships
 * new default images, so an hour fresh + a day stale-while-revalidate
 * is safe and keeps picker opens off the API. The files themselves
 * are immutable (below).
 */
export const DEFAULT_IMAGES_MANIFEST_CACHE_CONTROL =
  'public, max-age=3600, stale-while-revalidate=86400';

@Controller('default-images')
@Public()
export class DefaultImagesController {
  constructor(private readonly images: DefaultImagesService) {}

  @Get()
  @Header('Cache-Control', DEFAULT_IMAGES_MANIFEST_CACHE_CONTROL)
  list(@Query('kind') kind?: string): { items: DefaultImage[] } {
    return this.images.list(kind);
  }

  @Get(':kind/:file')
  file(
    @Param('kind') kind: string,
    @Param('file') file: string,
    @Res({ passthrough: true }) response: Response,
  ): StreamableFile {
    const found = this.images.file(kind, file);
    response.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(found.stream, {
      type: 'image/webp',
      disposition: `inline; filename="${found.fileName}"`,
      length: found.sizeBytes,
    });
  }
}

@Module({
  controllers: [DefaultImagesController],
  providers: [DefaultImagesService],
})
export class DefaultImagesModule {}
