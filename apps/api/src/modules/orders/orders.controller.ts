import { Body, Controller, Headers, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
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
  PlaceOrderRequestSchema,
  type PlaceOrderRequest,
  type PlaceOrderResponse,
} from '../../openapi/schemas/orders.schema.js';
import { OrdersService } from './orders.service.js';

/**
 * `POST /me/orders` (T4.07): order placement. Customer-only (the
 * cart/favorites pattern), `CsrfGuard` for cookie-authenticated
 * callers, rate-limited per user.
 *
 * The status is the idempotency answer: 201 when this request
 * placed the order (the delivery code rides this response, once),
 * 200 when the `Idempotency-Key` replayed the order it had
 * already placed. The key is a header, validated by the service
 * so a missing/malformed key is the same 422 envelope as a body
 * failure.
 */
@Controller('me/orders')
@Roles('customer')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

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
}
