import { Controller, Get, Header, Param, Query } from '@nestjs/common';
import { RATE_LIMITS } from '../../cache/rate-limit.rules.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.js';
import type { CursorPage } from '../../common/pagination/pagination.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import {
  ReviewListQuerySchema,
  type PublicReview,
  type ReviewListQuery,
} from '../../openapi/schemas/reviews.schema.js';
import { ReviewsService } from './reviews.service.js';

/**
 * Briefly cacheable, the discovery window: the response never
 * varies by caller (no optional-auth widening), but a new review
 * is a live fact, so the window is seconds.
 */
export const REVIEWS_CACHE_CONTROL = 'public, max-age=30, stale-while-revalidate=60';

/**
 * `GET /stores/:id/reviews` (T5.08): the public store review
 * list, beside discovery and the catalog. Approved, live stores
 * only — pending, suspended, closed, deleted, missing and
 * malformed ids are the one 404, for owners too: there is no
 * management widening on this route. Reviewers are masked in the
 * service; nothing here can widen the shape.
 */
@Controller('stores')
export class StoreReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Get(':id/reviews')
  @Public()
  @RateLimit(RATE_LIMITS.publicReviews)
  @Header('Cache-Control', REVIEWS_CACHE_CONTROL)
  list(
    @Param('id') id: string,
    @Query(new ZodValidationPipe(ReviewListQuerySchema)) query: ReviewListQuery,
  ): Promise<CursorPage<PublicReview>> {
    return this.reviews.listPublic(id, query);
  }
}
