import { Controller, Get, Header, Next, Param, Query, Res } from '@nestjs/common';
import type { NextFunction, Response } from 'express';
import { RATE_LIMITS } from '../../cache/rate-limit.rules.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.js';
import type { CursorPage } from '../../common/pagination/pagination.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import {
  StoreDiscoveryQuerySchema,
  type PublicStoreListItem,
  type StoreDiscoveryQuery,
} from '../../openapi/schemas/store-discovery.schema.js';
import type { PublicStoreDetail } from '../../openapi/schemas/store-discovery.schema.js';
import { isConsoleStoreSegment } from './store-discovery.rules.js';
import { StoreDiscoveryService } from './store-discovery.service.js';

/**
 * Briefly cacheable: the response never varies by caller (no
 * optional-auth widening), but `openNow` and fees are live facts,
 * so the window is seconds, not the category tree's minute.
 */
export const DISCOVERY_CACHE_CONTROL = 'public, max-age=30, stale-while-revalidate=60';

/**
 * `/stores` discovery (T4.01): the public list and slug profile.
 *
 * Route precedence is the whole design problem here. `GET
 * /stores/:slug` has the same shape as the console's `GET
 * /stores/:id` (T3.03) and shadows the literal `GET /stores/mine`;
 * Express matches in registration order, so this controller is
 * registered *first* in `StoresModule` and the slug handler falls
 * through (`next()`) for the segments the console owns — a UUID
 * (`:id`) and `mine` (`isConsoleStoreSegment`). Reserved slugs
 * (T3.03) guarantee no store can claim `mine`, and a slug can
 * never be UUID-shaped in a way that matters: a store whose slug
 * literally is a UUID would be unreachable by slug, which is why
 * the fallthrough is documented rather than clever. Every other
 * segment is a slug lookup; non-approved stores answer the same
 * 404 as missing.
 *
 * `@Next()` puts the handler in manual-response mode (Nest will
 * not send a returned value), so the slug branch writes the
 * response itself — including `Cache-Control`, set by hand because
 * a `@Header` decorator would also stamp the fallthrough console
 * responses, and a public cache header must never ride an
 * authenticated answer. Thrown errors still travel the global
 * exception filter. The per-IP rate-limit guard runs before the
 * handler, so fallthrough console reads also spend the public
 * bucket; at 120/min per IP that is the global bound anyway.
 */
@Controller('stores')
export class StoreDiscoveryController {
  constructor(private readonly discovery: StoreDiscoveryService) {}

  @Get()
  @Public()
  @RateLimit(RATE_LIMITS.publicStores)
  @Header('Cache-Control', DISCOVERY_CACHE_CONTROL)
  list(
    @Query(new ZodValidationPipe(StoreDiscoveryQuerySchema)) query: StoreDiscoveryQuery,
  ): Promise<CursorPage<PublicStoreListItem>> {
    return this.discovery.list(query);
  }

  /**
   * Id-addressed twin of the slug profile (T8.04 banner targets).
   * Two segments, so it shadows nothing: `:slug` is one segment and
   * the console sub-routes under `:id/…` have literal tails.
   */
  @Get('by-id/:id')
  @Public()
  @RateLimit(RATE_LIMITS.publicStores)
  @Header('Cache-Control', DISCOVERY_CACHE_CONTROL)
  getById(@Param('id') id: string): Promise<PublicStoreDetail> {
    return this.discovery.getById(id);
  }

  @Get(':slug')
  @Public()
  @RateLimit(RATE_LIMITS.publicStores)
  async getBySlug(
    @Param('slug') slug: string,
    @Res() response: Response,
    @Next() next: NextFunction,
  ): Promise<void> {
    if (isConsoleStoreSegment(slug)) {
      next();
      return;
    }
    const detail = await this.discovery.getBySlug(slug);
    response.setHeader('Cache-Control', DISCOVERY_CACHE_CONTROL);
    response.status(200).json(detail);
  }
}
