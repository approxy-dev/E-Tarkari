import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { RATE_LIMITS } from '../../cache/rate-limit.rules.js';
import {
  CurrentUser,
  type AuthenticatedUser,
} from '../../common/decorators/current-user.decorator.js';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import type { CursorPage } from '../../common/pagination/pagination.js';
import { clientIp } from '../../common/util/ip.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import {
  CreateReviewBodySchema,
  ReviewListQuerySchema,
  type CreateReviewBody,
  type Review,
  type ReviewListQuery,
} from '../../openapi/schemas/reviews.schema.js';
import { ReviewsService } from './reviews.service.js';

/**
 * Customer reviews (T5.08): `POST /me/orders/:id/review` and
 * `GET /me/reviews`. Customer-only; `CsrfGuard` on the write for
 * cookie-authenticated callers. Another customer's order, a
 * missing id and a malformed id are the one 404; there is no edit
 * or delete verb to reach for.
 */
@Controller('me')
@Roles('customer')
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Post('orders/:id/review')
  @HttpCode(201)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.reviewCreate)
  create(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(CreateReviewBodySchema)) body: CreateReviewBody,
    @Req() request: Request,
  ): Promise<Review> {
    return this.reviews.create(caller, id, body, { ip: clientIp(request) });
  }

  @Get('reviews')
  @RateLimit(RATE_LIMITS.reviewReads)
  list(
    @CurrentUser() caller: AuthenticatedUser,
    @Query(new ZodValidationPipe(ReviewListQuerySchema)) query: ReviewListQuery,
  ): Promise<CursorPage<Review>> {
    return this.reviews.listMine(caller, query);
  }
}
