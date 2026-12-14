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
import {
  CurrentUser,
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
  BannerAdminListQuerySchema,
  CreateBannerBodySchema,
  UpdateBannerBodySchema,
  type BannerAdminListQuery,
  type BannerResponse,
  type CreateBannerBody,
  type PublicBanner,
  type UpdateBannerBody,
} from '../../openapi/schemas/banners.schema.js';
import { BannersService } from './banners.service.js';

/**
 * `/admin/banners` (T7.03). Admin-only at the class level; unsafe
 * methods carry `CsrfGuard` for cookie-authenticated console
 * callers (bearer tokens are exempt inside the guard). `DELETE`
 * removes the row and returns the banner as it was — banners have
 * no inbound references, and the audit row is the record
 * (phase7-notes §3).
 */
@Controller('admin/banners')
@Roles('admin')
export class AdminBannersController {
  constructor(private readonly banners: BannersService) {}

  @Post()
  @HttpCode(201)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminBannerMutations)
  create(
    @CurrentUser() caller: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreateBannerBodySchema)) body: CreateBannerBody,
    @Req() request: Request,
  ): Promise<BannerResponse> {
    return this.banners.create(caller, body, { ip: clientIp(request) });
  }

  @Get()
  @RateLimit(RATE_LIMITS.adminBannerReads)
  list(
    @CurrentUser() caller: AuthenticatedUser,
    @Query(new ZodValidationPipe(BannerAdminListQuerySchema)) query: BannerAdminListQuery,
  ): Promise<CursorPage<BannerResponse>> {
    return this.banners.listAdmin(caller, query);
  }

  @Get(':id')
  @RateLimit(RATE_LIMITS.adminBannerReads)
  get(@CurrentUser() caller: AuthenticatedUser, @Param('id') id: string): Promise<BannerResponse> {
    return this.banners.get(caller, id);
  }

  @Patch(':id')
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminBannerMutations)
  update(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateBannerBodySchema)) body: UpdateBannerBody,
    @Req() request: Request,
  ): Promise<BannerResponse> {
    return this.banners.update(caller, id, body, { ip: clientIp(request) });
  }

  @Delete(':id')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.adminBannerMutations)
  delete(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Req() request: Request,
  ): Promise<BannerResponse> {
    return this.banners.delete(caller, id, { ip: clientIp(request) });
  }
}

/** The discovery/catalog cache bound: a window edge or an admin
 * edit is visible within half a minute at the outside. */
export const BANNERS_CACHE_CONTROL = 'public, max-age=30, stale-while-revalidate=60';

/**
 * `GET /banners` (T7.03): the public carousel. Anonymous shoppers
 * see the home screen before login; only active banners inside
 * their window appear, in carousel order. Briefly cacheable like
 * discovery — `stale-while-revalidate` keeps a slow origin off
 * the home screen, and 30s bounds how long an expired banner can
 * linger in a shared cache.
 */
@Controller('banners')
export class PublicBannersController {
  constructor(private readonly banners: BannersService) {}

  @Get()
  @Public()
  @RateLimit(RATE_LIMITS.publicBanners)
  @Header('Cache-Control', BANNERS_CACHE_CONTROL)
  list(): Promise<PublicBanner[]> {
    return this.banners.publicList();
  }
}
