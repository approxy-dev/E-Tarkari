import {
  Body,
  Controller,
  Get,
  HttpCode,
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
import { Public } from '../../common/decorators/public.decorator.js';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { clientIp } from '../../common/util/ip.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import {
  CreateFlashDealBodySchema,
  HomeFeedQuerySchema,
  SearchSuggestionsQuerySchema,
  type CreateFlashDealBody,
  type FlashDeal,
  type HomeFeed,
  type HomeFeedQuery,
  type SearchSuggestions,
  type SearchSuggestionsQuery,
} from '../../openapi/schemas/redesign.schema.js';
import { HomeFeedService } from './home-feed.service.js';

/** Public home feed + synonym search suggestions (0029). */
@Controller('home')
export class HomeFeedController {
  constructor(private readonly feed: HomeFeedService) {}

  @Get('feed')
  @Public()
  @RateLimit(RATE_LIMITS.publicBanners)
  getFeed(
    @Query(new ZodValidationPipe(HomeFeedQuerySchema)) query: HomeFeedQuery,
  ): Promise<HomeFeed> {
    return this.feed.feed(query);
  }

  @Get('search-suggestions')
  @Public()
  @RateLimit(RATE_LIMITS.publicBanners)
  suggestions(
    @Query(new ZodValidationPipe(SearchSuggestionsQuerySchema))
    query: SearchSuggestionsQuery,
  ): Promise<SearchSuggestions> {
    return this.feed.searchSuggestions(query.q);
  }
}

/** Admin flash-deal management (0029). */
@Controller('admin/flash-deals')
@Roles('admin')
export class AdminFlashDealsController {
  constructor(private readonly feed: HomeFeedService) {}

  @Get()
  @RateLimit(RATE_LIMITS.adminRiderReads)
  list(
    @CurrentUser() caller: AuthenticatedUser,
  ): Promise<{ items: FlashDeal[] }> {
    return this.feed.listFlashDeals(caller);
  }

  @Post()
  @HttpCode(201)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminRiderMutations)
  create(
    @CurrentUser() caller: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreateFlashDealBodySchema)) body: CreateFlashDealBody,
    @Req() request: Request,
  ): Promise<FlashDeal> {
    return this.feed.createFlashDeal(caller, body, { ip: clientIp(request) });
  }
}
