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
import type { CursorPage } from '../../common/pagination/pagination.js';
import { clientIp } from '../../common/util/ip.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import {
  RejectOrderRequestSchema,
  StoreOrdersQuerySchema,
  WeighOrderItemRequestSchema,
  type RejectOrderRequest,
  type StoreOrderDetail,
  type StoreOrderSummary,
  type StoreOrdersQuery,
  type WeighOrderItemRequest,
} from '../../openapi/schemas/orders.schema.js';
import { StoreOrdersService } from './store-orders.service.js';

/**
 * `/stores/:id/orders` (T4.09 store order operations).
 *
 * Every route declares `admin/store_owner/store_staff`: reads and
 * the packing operations (accept/preparing/weigh/ready) admit
 * any staff of the store, reject reaches the service, which
 * answers 403 for plain staff (manager/owner/admin decide) and
 * the ownership 404 for a cross-store probe. Unsafe methods
 * carry `CsrfGuard` for cookie-authenticated console callers.
 * Every operation answers the order detail as decided.
 */
@Controller('stores')
export class StoreOrdersController {
  constructor(private readonly storeOrders: StoreOrdersService) {}

  @Get(':id/orders')
  @Roles('admin', 'store_owner', 'store_staff')
  @RateLimit(RATE_LIMITS.storeOrderReads)
  list(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Query(new ZodValidationPipe(StoreOrdersQuerySchema)) query: StoreOrdersQuery,
  ): Promise<CursorPage<StoreOrderSummary>> {
    return this.storeOrders.list(caller, id, query);
  }

  @Get(':id/orders/:orderId')
  @Roles('admin', 'store_owner', 'store_staff')
  @RateLimit(RATE_LIMITS.storeOrderReads)
  detail(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('orderId') orderId: string,
  ): Promise<StoreOrderDetail> {
    return this.storeOrders.detail(caller, id, orderId);
  }

  @Post(':id/orders/:orderId/accept')
  @Roles('admin', 'store_owner', 'store_staff')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.storeOrderMutations)
  accept(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('orderId') orderId: string,
    @Req() request: Request,
  ): Promise<StoreOrderDetail> {
    return this.storeOrders.transition(caller, id, orderId, 'accept', undefined, {
      ip: clientIp(request),
    });
  }

  @Post(':id/orders/:orderId/reject')
  @Roles('admin', 'store_owner', 'store_staff')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.storeOrderMutations)
  reject(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('orderId') orderId: string,
    @Body(new ZodValidationPipe(RejectOrderRequestSchema)) body: RejectOrderRequest,
    @Req() request: Request,
  ): Promise<StoreOrderDetail> {
    return this.storeOrders.transition(caller, id, orderId, 'reject', body, {
      ip: clientIp(request),
    });
  }

  @Post(':id/orders/:orderId/preparing')
  @Roles('admin', 'store_owner', 'store_staff')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.storeOrderMutations)
  preparing(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('orderId') orderId: string,
    @Req() request: Request,
  ): Promise<StoreOrderDetail> {
    return this.storeOrders.transition(caller, id, orderId, 'preparing', undefined, {
      ip: clientIp(request),
    });
  }

  @Post(':id/orders/:orderId/ready')
  @Roles('admin', 'store_owner', 'store_staff')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.storeOrderMutations)
  ready(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('orderId') orderId: string,
    @Req() request: Request,
  ): Promise<StoreOrderDetail> {
    return this.storeOrders.transition(caller, id, orderId, 'ready', undefined, {
      ip: clientIp(request),
    });
  }

  @Patch(':id/orders/:orderId/items/:itemId')
  @Roles('admin', 'store_owner', 'store_staff')
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.storeOrderMutations)
  weigh(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('orderId') orderId: string,
    @Param('itemId') itemId: string,
    @Body(new ZodValidationPipe(WeighOrderItemRequestSchema)) body: WeighOrderItemRequest,
    @Req() request: Request,
  ): Promise<StoreOrderDetail> {
    return this.storeOrders.weigh(caller, id, orderId, itemId, body, {
      ip: clientIp(request),
    });
  }
}
