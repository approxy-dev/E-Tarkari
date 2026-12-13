import {
  Body,
  Controller,
  Delete,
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
  BatchListQuerySchema,
  CreateBatchBodySchema,
  NearExpiryQuerySchema,
  UpdateBatchBodySchema,
  type BatchListQuery,
  type BatchListResponse,
  type BatchResponse,
  type CreateBatchBody,
  type NearExpiryListResponse,
  type NearExpiryQuery,
  type UpdateBatchBody,
} from '../../openapi/schemas/batches.schema.js';
import { BatchesService } from './batches.service.js';

/**
 * `/stores/:id/products/:productId/batches` and the store-level
 * `/stores/:id/batches/near-expiry` (T3.09).
 *
 * Every route declares `admin/store_owner/store_staff`: reads admit
 * any staff of the store, writes reach the service, which answers
 * 403 for plain staff (owner/manager/admin write) and the ownership
 * 404 for a cross-store probe. Nothing is public — cost and
 * supplier are the store's business. Unsafe methods carry
 * `CsrfGuard` for cookie-authenticated console callers. DELETE
 * discards and returns the row (no `deleted_at` on the table).
 */
@Controller('stores')
export class BatchesController {
  constructor(private readonly batches: BatchesService) {}

  @Get(':id/batches/near-expiry')
  @Roles('admin', 'store_owner', 'store_staff')
  @RateLimit(RATE_LIMITS.batchReads)
  listNearExpiry(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Query(new ZodValidationPipe(NearExpiryQuerySchema)) query: NearExpiryQuery,
  ): Promise<NearExpiryListResponse> {
    return this.batches.listNearExpiry(caller, id, query);
  }

  @Post(':id/products/:productId/batches')
  @Roles('admin', 'store_owner', 'store_staff')
  @HttpCode(201)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.batchMutations)
  create(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('productId') productId: string,
    @Body(new ZodValidationPipe(CreateBatchBodySchema)) body: CreateBatchBody,
    @Req() request: Request,
  ): Promise<BatchResponse> {
    return this.batches.create(caller, id, productId, body, { ip: clientIp(request) });
  }

  @Get(':id/products/:productId/batches')
  @Roles('admin', 'store_owner', 'store_staff')
  @RateLimit(RATE_LIMITS.batchReads)
  list(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('productId') productId: string,
    @Query(new ZodValidationPipe(BatchListQuerySchema)) query: BatchListQuery,
  ): Promise<BatchListResponse> {
    return this.batches.list(caller, id, productId, query);
  }

  @Get(':id/products/:productId/batches/:batchId')
  @Roles('admin', 'store_owner', 'store_staff')
  @RateLimit(RATE_LIMITS.batchReads)
  get(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('productId') productId: string,
    @Param('batchId') batchId: string,
  ): Promise<BatchResponse> {
    return this.batches.get(caller, id, productId, batchId);
  }

  @Patch(':id/products/:productId/batches/:batchId')
  @Roles('admin', 'store_owner', 'store_staff')
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.batchMutations)
  update(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('productId') productId: string,
    @Param('batchId') batchId: string,
    @Body(new ZodValidationPipe(UpdateBatchBodySchema)) body: UpdateBatchBody,
    @Req() request: Request,
  ): Promise<BatchResponse> {
    return this.batches.update(caller, id, productId, batchId, body, {
      ip: clientIp(request),
    });
  }

  @Delete(':id/products/:productId/batches/:batchId')
  @Roles('admin', 'store_owner', 'store_staff')
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.batchMutations)
  remove(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('productId') productId: string,
    @Param('batchId') batchId: string,
    @Req() request: Request,
  ): Promise<BatchResponse> {
    return this.batches.remove(caller, id, productId, batchId, { ip: clientIp(request) });
  }
}
