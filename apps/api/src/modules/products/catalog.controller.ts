import { Controller, Get, Header, Param, Query } from '@nestjs/common';
import { RATE_LIMITS } from '../../cache/rate-limit.rules.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.js';
import type { CursorPage } from '../../common/pagination/pagination.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import {
  CatalogQuerySchema,
  type CatalogProduct,
  type CatalogQuery,
  type PublicProductDetail,
} from '../../openapi/schemas/catalog.schema.js';
import { CatalogService } from './catalog.service.js';

/**
 * Briefly cacheable: the response never varies by caller (no
 * optional-auth widening), but `availableUnits`, `openNow` and the
 * offers window are live facts, so the window is seconds — the
 * T4.01 discovery bound, not the category tree's minute.
 */
export const CATALOG_CACHE_CONTROL = 'public, max-age=30, stale-while-revalidate=60';

/**
 * Catalog discovery + search (T4.02): `GET /stores/:id/catalog`
 * and `GET /products/:id`, both public with no widening — an
 * approved store's active products are the whole audience, and
 * everything else is the same 404 as missing. The management-shaped
 * shelf (`GET /stores/:id/products`, T3.06) remains the owner's
 * view; this is the shopper's.
 */
@Controller('stores')
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get(':id/catalog')
  @Public()
  @RateLimit(RATE_LIMITS.publicCatalog)
  @Header('Cache-Control', CATALOG_CACHE_CONTROL)
  listCatalog(
    @Param('id') id: string,
    @Query(new ZodValidationPipe(CatalogQuerySchema)) query: CatalogQuery,
  ): Promise<CursorPage<CatalogProduct>> {
    return this.catalog.listCatalog(id, query);
  }
}

/** The public product page, addressed by product id alone (share links, banners). */
@Controller('products')
export class PublicProductController {
  constructor(private readonly catalog: CatalogService) {}

  @Get(':id')
  @Public()
  @RateLimit(RATE_LIMITS.publicCatalog)
  @Header('Cache-Control', CATALOG_CACHE_CONTROL)
  getPublicProduct(@Param('id') id: string): Promise<PublicProductDetail> {
    return this.catalog.getPublicProduct(id);
  }
}
