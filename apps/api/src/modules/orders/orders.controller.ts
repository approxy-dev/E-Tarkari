import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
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
  CancelOrderRequestSchema,
  OrdersQuerySchema,
  PlaceOrderRequestSchema,
  type CancelOrderRequest,
  type OrderDetail,
  type OrderSummary,
  type OrderTracking,
  type OrdersQuery,
  type PlaceOrderRequest,
  type PlaceOrderResponse,
  type ReorderResponse,
} from '../../openapi/schemas/orders.schema.js';
import { ifNoneMatchMatches, orderDetailEtag, representationEtag } from './orders.rules.js';
import { OrdersService } from './orders.service.js';
import { TrackingService } from './tracking.service.js';

/**
 * `/me/orders` (T4.07 placement, T4.08 reads + cancel, T5.07
 * reorder).
 * Customer-only (the cart/favorites pattern), `CsrfGuard` on the
 * writes for cookie-authenticated callers, rate-limited per user.
 *
 * Placement's status is the idempotency answer: 201 when this
 * request placed the order (the delivery code rides this
 * response, once), 200 when the `Idempotency-Key` replayed the
 * order it had already placed. The key is a header, validated by
 * the service so a missing/malformed key is the same 422 envelope
 * as a body failure.
 *
 * The reads never return the delivery code — only its HMAC is
 * stored, so the placement 201 is the client's only copy
 * (phase4-notes §8). Another customer's order id, a missing id
 * and a malformed id are the one 404. Cancel answers the detail
 * as cancelled (refund row included when prepaid); a repeat
 * cancel is 409 `INVALID_ORDER_STATE`, not a replayed 200.
 *
 * The detail is the status-polling surface (T4.10, ADR 0022): it
 * carries a weak `ETag` over the rendered representation, and a
 * poll with a matching `If-None-Match` answers 304. Ownership is
 * judged before the tag — the service reads the caller's order or
 * throws the 404 — so a guessed tag learns nothing about another
 * customer's order. `Cache-Control: private, no-cache`: the
 * client may store its copy but must revalidate, and no shared
 * cache may keep an authenticated order detail.
 *
 * Live tracking (T6.07) is the same polling contract on a
 * narrower, faster-moving representation: the rider card and pin
 * exist only while `rider_assigned`/`picked_up`, and because the
 * tag hashes the rendered body it moves with every rider ping
 * (pin + `locationUpdatedAt` are in the body) and holds still
 * between them. Its own rate bucket keeps the tracking poll
 * from spending the detail reads' budget.
 */
@Controller('me/orders')
@Roles('customer')
export class OrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly trackingService: TrackingService,
  ) {}

  @Post()
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.orderPlacement)
  async place(
    @CurrentUser() caller: AuthenticatedUser,
    @Body(new ZodValidationPipe(PlaceOrderRequestSchema)) body: PlaceOrderRequest,
    @Headers('idempotency-key') idempotencyKey: string | string[] | undefined,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PlaceOrderResponse> {
    const result = await this.orders.place(caller, body, idempotencyKey, {
      ip: clientIp(request),
    });
    response.status(result.replayed ? 200 : 201);
    return result.order;
  }

  @Get()
  @RateLimit(RATE_LIMITS.orderReads)
  list(
    @CurrentUser() caller: AuthenticatedUser,
    @Query(new ZodValidationPipe(OrdersQuerySchema)) query: OrdersQuery,
  ): Promise<CursorPage<OrderSummary>> {
    return this.orders.list(caller, query);
  }

  @Get(':id')
  @RateLimit(RATE_LIMITS.orderReads)
  async detail(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Headers('if-none-match') ifNoneMatch: string | string[] | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<OrderDetail | undefined> {
    const detail = await this.orders.detail(caller, id);
    const etag = orderDetailEtag(detail);
    response.setHeader('ETag', etag);
    response.setHeader('Cache-Control', 'private, no-cache');
    response.setHeader('Vary', 'Authorization, Cookie');
    if (ifNoneMatchMatches(ifNoneMatch, etag)) {
      response.status(304);
      return undefined;
    }
    return detail;
  }

  /**
   * Live tracking (T6.07): status, timeline, store/delivery
   * pins, rider card + pin only while the delivery is active,
   * ETA range. Polling per ADR 0022 — weak `ETag` over the
   * representation, `private, no-cache`, 304 on a matching
   * `If-None-Match`, ownership judged before the tag.
   */
  @Get(':id/tracking')
  @RateLimit(RATE_LIMITS.orderTracking)
  async tracking(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Headers('if-none-match') ifNoneMatch: string | string[] | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<OrderTracking | undefined> {
    const tracking = await this.trackingService.tracking(caller, id);
    const etag = representationEtag(tracking);
    response.setHeader('ETag', etag);
    response.setHeader('Cache-Control', 'private, no-cache');
    response.setHeader('Vary', 'Authorization, Cookie');
    if (ifNoneMatchMatches(ifNoneMatch, etag)) {
      response.status(304);
      return undefined;
    }
    return tracking;
  }

  /**
   * Reorder (T5.07): a fresh cart at the source order's store
   * from its snapshots at current prices, replacing any active
   * cart there; unavailable lines are reported as skipped, not
   * silently dropped. No body — the source order is the whole
   * request. Answers 200 with the cart envelope plus the skip
   * report (the cart-mutation pattern), including when nothing
   * could be added and nothing was written.
   */
  @Post(':id/reorder')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.orderReorder)
  reorder(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Req() request: Request,
  ): Promise<ReorderResponse> {
    return this.orders.reorder(caller, id, { ip: clientIp(request) });
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.orderCancel)
  cancel(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(CancelOrderRequestSchema)) body: CancelOrderRequest,
    @Req() request: Request,
  ): Promise<OrderDetail> {
    return this.orders.cancel(caller, id, body, { ip: clientIp(request) });
  }
}
