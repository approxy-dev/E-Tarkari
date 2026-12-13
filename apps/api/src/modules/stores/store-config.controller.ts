import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { RATE_LIMITS } from '../../cache/rate-limit.rules.js';
import {
  CurrentUser,
  type AuthenticatedUser,
} from '../../common/decorators/current-user.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import {
  CreateDeliveryTierBodySchema,
  CreateDeliveryZoneBodySchema,
  CursorListQuerySchema,
  DeliveryQuoteQuerySchema,
  ReplaceStoreHoursBodySchema,
  UpdateDeliveryTierBodySchema,
  UpdateDeliveryZoneBodySchema,
  type CreateDeliveryTierBody,
  type CreateDeliveryZoneBody,
  type CursorListQuery,
  type DeliveryQuoteQuery,
  type DeliveryQuoteResponse,
  type DeliveryTierListResponse,
  type DeliveryTierResponse,
  type DeliveryZoneListResponse,
  type DeliveryZoneResponse,
  type ReplaceStoreHoursBody,
  type StoreHoursResponse,
  type UpdateDeliveryTierBody,
  type UpdateDeliveryZoneBody,
} from '../../openapi/schemas/store-config.schema.js';
import { StoreConfigService } from './store-config.service.js';

/**
 * `/stores/:id/…` operations config (T3.04): hours, delivery tiers,
 * delivery zones, and the public delivery quote.
 *
 * Config routes declare `admin/store_owner/store_staff` so plain
 * staff reach the service, which answers reads for any staff and 403
 * on writes for non-managers (owner/manager/admin write); ownership
 * — *which* store — is the service's 404. The quote is `@Public()`:
 * anonymous shoppers quote approved stores before login (Phase 4
 * discovery), bounded per IP; non-approved stores answer 404.
 * Unsafe methods carry `CsrfGuard` for cookie-authenticated console
 * callers; bearer callers are exempt inside the guard. Rate limits
 * reuse the T3.03 store buckets for config, plus the per-IP quote
 * rule (see `rate-limit.rules.ts`).
 */
@Controller('stores')
export class StoreConfigController {
  constructor(private readonly config: StoreConfigService) {}

  @Get(':id/hours')
  @Roles('admin', 'store_owner', 'store_staff')
  @RateLimit(RATE_LIMITS.storeReads)
  getHours(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<StoreHoursResponse> {
    return this.config.getHours(caller, id);
  }

  @Put(':id/hours')
  @Roles('admin', 'store_owner', 'store_staff')
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.storeMutations)
  replaceHours(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(ReplaceStoreHoursBodySchema)) body: ReplaceStoreHoursBody,
  ): Promise<StoreHoursResponse> {
    return this.config.replaceHours(caller, id, body);
  }

  @Get(':id/delivery-tiers')
  @Roles('admin', 'store_owner', 'store_staff')
  @RateLimit(RATE_LIMITS.storeReads)
  listTiers(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Query(new ZodValidationPipe(CursorListQuerySchema)) query: CursorListQuery,
  ): Promise<DeliveryTierListResponse> {
    return this.config.listTiers(caller, id, query);
  }

  @Post(':id/delivery-tiers')
  @Roles('admin', 'store_owner', 'store_staff')
  @HttpCode(201)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.storeMutations)
  createTier(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(CreateDeliveryTierBodySchema)) body: CreateDeliveryTierBody,
  ): Promise<DeliveryTierResponse> {
    return this.config.createTier(caller, id, body);
  }

  @Get(':id/delivery-tiers/:tierId')
  @Roles('admin', 'store_owner', 'store_staff')
  @RateLimit(RATE_LIMITS.storeReads)
  getTier(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('tierId') tierId: string,
  ): Promise<DeliveryTierResponse> {
    return this.config.getTier(caller, id, tierId);
  }

  @Patch(':id/delivery-tiers/:tierId')
  @Roles('admin', 'store_owner', 'store_staff')
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.storeMutations)
  updateTier(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('tierId') tierId: string,
    @Body(new ZodValidationPipe(UpdateDeliveryTierBodySchema)) body: UpdateDeliveryTierBody,
  ): Promise<DeliveryTierResponse> {
    return this.config.updateTier(caller, id, tierId, body);
  }

  @Delete(':id/delivery-tiers/:tierId')
  @Roles('admin', 'store_owner', 'store_staff')
  @HttpCode(204)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.storeMutations)
  async deleteTier(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('tierId') tierId: string,
  ): Promise<void> {
    await this.config.deleteTier(caller, id, tierId);
  }

  @Get(':id/delivery-zones')
  @Roles('admin', 'store_owner', 'store_staff')
  @RateLimit(RATE_LIMITS.storeReads)
  listZones(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Query(new ZodValidationPipe(CursorListQuerySchema)) query: CursorListQuery,
  ): Promise<DeliveryZoneListResponse> {
    return this.config.listZones(caller, id, query);
  }

  @Post(':id/delivery-zones')
  @Roles('admin', 'store_owner', 'store_staff')
  @HttpCode(201)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.storeMutations)
  createZone(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(CreateDeliveryZoneBodySchema)) body: CreateDeliveryZoneBody,
  ): Promise<DeliveryZoneResponse> {
    return this.config.createZone(caller, id, body);
  }

  @Get(':id/delivery-zones/:zoneId')
  @Roles('admin', 'store_owner', 'store_staff')
  @RateLimit(RATE_LIMITS.storeReads)
  getZone(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('zoneId') zoneId: string,
  ): Promise<DeliveryZoneResponse> {
    return this.config.getZone(caller, id, zoneId);
  }

  @Patch(':id/delivery-zones/:zoneId')
  @Roles('admin', 'store_owner', 'store_staff')
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.storeMutations)
  updateZone(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('zoneId') zoneId: string,
    @Body(new ZodValidationPipe(UpdateDeliveryZoneBodySchema)) body: UpdateDeliveryZoneBody,
  ): Promise<DeliveryZoneResponse> {
    return this.config.updateZone(caller, id, zoneId, body);
  }

  @Delete(':id/delivery-zones/:zoneId')
  @Roles('admin', 'store_owner', 'store_staff')
  @HttpCode(204)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.storeMutations)
  async deleteZone(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('zoneId') zoneId: string,
  ): Promise<void> {
    await this.config.deleteZone(caller, id, zoneId);
  }

  @Get(':id/delivery-quote')
  @Public()
  @RateLimit(RATE_LIMITS.deliveryQuote)
  deliveryQuote(
    @Param('id') id: string,
    @Query(new ZodValidationPipe(DeliveryQuoteQuerySchema)) query: DeliveryQuoteQuery,
  ): Promise<DeliveryQuoteResponse> {
    return this.config.deliveryQuote(id, query);
  }
}
