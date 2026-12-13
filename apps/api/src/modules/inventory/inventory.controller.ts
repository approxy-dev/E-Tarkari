import {
  Body,
  Controller,
  Get,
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
import { RateLimit } from '../../common/decorators/rate-limit.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { clientIp } from '../../common/util/ip.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import {
  CreateMovementBodySchema,
  InventoryListQuerySchema,
  MovementListQuerySchema,
  UpdateThresholdBodySchema,
  type CreateMovementBody,
  type CreateMovementResponse,
  type InventoryItemResponse,
  type InventoryListQuery,
  type InventoryListResponse,
  type MovementListQuery,
  type MovementListResponse,
  type UpdateThresholdBody,
} from '../../openapi/schemas/inventory.schema.js';
import { InventoryService } from './inventory.service.js';

/**
 * `/stores/:id/inventory` (T3.08).
 *
 * Every route declares `admin/store_owner/store_staff`: reads admit
 * any staff of the store, writes reach the service, which answers
 * 403 for plain staff (owner/manager/admin write) and the ownership
 * 404 for a cross-store probe. Nothing is public — exact stock is
 * the store's business. Unsafe methods carry `CsrfGuard` for
 * cookie-authenticated console callers.
 *
 * `GET …/inventory/movements` is declared before
 * `GET …/inventory/:productId` so the literal segment wins over the
 * parameter; the service would 404 `movements` as a malformed
 * product id, but history must not depend on that accident.
 */
@Controller('stores')
export class InventoryController {
  constructor(private readonly inventory: InventoryService) {}

  @Get(':id/inventory')
  @Roles('admin', 'store_owner', 'store_staff')
  @RateLimit(RATE_LIMITS.inventoryReads)
  list(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Query(new ZodValidationPipe(InventoryListQuerySchema)) query: InventoryListQuery,
  ): Promise<InventoryListResponse> {
    return this.inventory.list(caller, id, query);
  }

  @Get(':id/inventory/movements')
  @Roles('admin', 'store_owner', 'store_staff')
  @RateLimit(RATE_LIMITS.inventoryReads)
  listMovements(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Query(new ZodValidationPipe(MovementListQuerySchema)) query: MovementListQuery,
  ): Promise<MovementListResponse> {
    return this.inventory.listMovements(caller, id, query);
  }

  @Post(':id/inventory/movements')
  @Roles('admin', 'store_owner', 'store_staff')
  @HttpCode(201)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.inventoryMutations)
  createMovement(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(CreateMovementBodySchema)) body: CreateMovementBody,
  ): Promise<CreateMovementResponse> {
    return this.inventory.createMovement(caller, id, body);
  }

  @Get(':id/inventory/:productId')
  @Roles('admin', 'store_owner', 'store_staff')
  @RateLimit(RATE_LIMITS.inventoryReads)
  get(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('productId') productId: string,
  ): Promise<InventoryItemResponse> {
    return this.inventory.get(caller, id, productId);
  }

  @Patch(':id/inventory/:productId')
  @Roles('admin', 'store_owner', 'store_staff')
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.inventoryMutations)
  updateThreshold(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('productId') productId: string,
    @Body(new ZodValidationPipe(UpdateThresholdBodySchema)) body: UpdateThresholdBody,
    @Req() request: Request,
  ): Promise<InventoryItemResponse> {
    return this.inventory.updateThreshold(caller, id, productId, body, {
      ip: clientIp(request),
    });
  }
}
