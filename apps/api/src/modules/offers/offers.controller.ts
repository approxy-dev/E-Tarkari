import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { RATE_LIMITS } from '../../cache/rate-limit.rules.js';
import { OptionalAuth } from '../../common/decorators/api-roles.decorator.js';
import {
  CurrentUser,
  OptionalCurrentUser,
  type AuthenticatedUser,
} from '../../common/decorators/current-user.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import type { CursorPage } from '../../common/pagination/pagination.js';
import { clientIp } from '../../common/util/ip.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import {
  AdminOfferListQuerySchema,
  CreateOfferBodySchema,
  OfferDecisionBodySchema,
  StoreOfferListQuerySchema,
  UpdateOfferBodySchema,
  type AdminOfferListQuery,
  type CreateOfferBody,
  type OfferDecisionBody,
  type OfferResponse,
  type PublicOffer,
  type PublicOfferDetail,
  type StoreOfferListQuery,
  type UpdateOfferBody,
} from '../../openapi/schemas/offers.schema.js';
import { OffersService } from './offers.service.js';

/**
 * `/stores/:id/offers` (T4.06).
 *
 * The list is `@Public()` + `@OptionalAuth()`: anonymous shoppers
 * see approved/active/in-window offers of an approved store
 * (platform included), and `management=true` widens to the full
 * management list for a caller with store access — the service
 * decides, the audience stays `public` in `x-roles` because
 * anonymous is admitted to the default view. No cache header:
 * the response varies by the flag and the caller, unlike the
 * catalog's caller-invariant read.
 *
 * Writes declare `admin/store_owner/store_staff` so plain staff
 * reach the service, which answers 403 for non-managers
 * (owner/manager/admin write) and the ownership 404 for a
 * cross-store probe — the products pattern. Unsafe methods carry
 * `CsrfGuard` for cookie-authenticated console callers.
 */
@Controller('stores')
export class StoreOffersController {
  constructor(private readonly offers: OffersService) {}

  @Post(':id/offers')
  @Roles('admin', 'store_owner', 'store_staff')
  @HttpCode(201)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.offerMutations)
  create(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(CreateOfferBodySchema)) body: CreateOfferBody,
  ): Promise<OfferResponse> {
    return this.offers.createForStore(caller, id, body);
  }

  @Get(':id/offers')
  @Public()
  @OptionalAuth()
  @RateLimit(RATE_LIMITS.publicOffers)
  list(
    @OptionalCurrentUser() caller: AuthenticatedUser | undefined,
    @Param('id') id: string,
    @Query(new ZodValidationPipe(StoreOfferListQuerySchema)) query: StoreOfferListQuery,
  ): Promise<CursorPage<PublicOffer | OfferResponse>> {
    return this.offers.listForStore(caller, id, query);
  }

  @Get(':id/offers/:offerId')
  @Roles('admin', 'store_owner', 'store_staff')
  @RateLimit(RATE_LIMITS.offerReads)
  get(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('offerId') offerId: string,
  ): Promise<OfferResponse> {
    return this.offers.getForStore(caller, id, offerId);
  }

  @Patch(':id/offers/:offerId')
  @Roles('admin', 'store_owner', 'store_staff')
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.offerMutations)
  update(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('offerId') offerId: string,
    @Body(new ZodValidationPipe(UpdateOfferBodySchema)) body: UpdateOfferBody,
    @Req() request: Request,
  ): Promise<OfferResponse> {
    return this.offers.updateForStore(caller, id, offerId, body, { ip: clientIp(request) });
  }

  /** DELETE deactivates and returns the offer (history stays). */
  @Delete(':id/offers/:offerId')
  @Roles('admin', 'store_owner', 'store_staff')
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.offerMutations)
  remove(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('offerId') offerId: string,
  ): Promise<OfferResponse> {
    return this.offers.deactivateForStore(caller, id, offerId);
  }
}

/**
 * `/offers/:id` (T8.04): the public offer page a banner `offer`
 * target lands on. Anonymous, caller-invariant (no optional-auth
 * widening), briefly cacheable like the catalog.
 */
@Controller('offers')
export class PublicOffersController {
  constructor(private readonly offers: OffersService) {}

  @Get(':id')
  @Public()
  @RateLimit(RATE_LIMITS.publicOffers)
  @Header('Cache-Control', 'public, max-age=30, stale-while-revalidate=60')
  getPublic(@Param('id') id: string): Promise<PublicOfferDetail> {
    return this.offers.getPublicById(id);
  }
}

/**
 * `/admin/offers` (T4.06): platform CRUD plus approve/reject of
 * store offers. Admin-only at the class level; unsafe methods
 * carry `CsrfGuard` for cookie-authenticated console callers.
 */
@Controller('admin/offers')
@Roles('admin')
export class AdminOffersController {
  constructor(private readonly offers: OffersService) {}

  @Post()
  @HttpCode(201)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminOfferMutations)
  create(
    @CurrentUser() caller: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreateOfferBodySchema)) body: CreateOfferBody,
  ): Promise<OfferResponse> {
    return this.offers.createPlatform(caller, body);
  }

  @Get()
  @RateLimit(RATE_LIMITS.adminOfferReads)
  list(
    @CurrentUser() caller: AuthenticatedUser,
    @Query(new ZodValidationPipe(AdminOfferListQuerySchema)) query: AdminOfferListQuery,
  ): Promise<CursorPage<OfferResponse>> {
    return this.offers.listAdmin(caller, query);
  }

  @Get(':id')
  @RateLimit(RATE_LIMITS.adminOfferReads)
  get(@CurrentUser() caller: AuthenticatedUser, @Param('id') id: string): Promise<OfferResponse> {
    return this.offers.getAdmin(caller, id);
  }

  @Patch(':id')
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminOfferMutations)
  update(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateOfferBodySchema)) body: UpdateOfferBody,
    @Req() request: Request,
  ): Promise<OfferResponse> {
    return this.offers.updatePlatform(caller, id, body, { ip: clientIp(request) });
  }

  /** DELETE deactivates a platform offer and returns it. */
  @Delete(':id')
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminOfferMutations)
  remove(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<OfferResponse> {
    return this.offers.deactivatePlatform(caller, id);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminOfferMutations)
  approve(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(OfferDecisionBodySchema)) body: OfferDecisionBody,
    @Req() request: Request,
  ): Promise<OfferResponse> {
    return this.offers.approve(caller, id, body, { ip: clientIp(request) });
  }

  @Post(':id/reject')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminOfferMutations)
  reject(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(OfferDecisionBodySchema)) body: OfferDecisionBody,
    @Req() request: Request,
  ): Promise<OfferResponse> {
    return this.offers.reject(caller, id, body, { ip: clientIp(request) });
  }
}
