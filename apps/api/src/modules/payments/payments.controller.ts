import { Body, Controller, Get, Headers, Param, Post, Req, Res, UseGuards } from '@nestjs/common';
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
  InitiatePaymentRequestSchema,
  type InitiatePaymentRequest,
  type OrderPayment,
  type OrderPaymentsResponse,
} from '../../openapi/schemas/payments.schema.js';
import { PaymentsService } from './payments.service.js';

/**
 * `/me/orders/:id/payments` (T5.02 payment initiation + attempts
 * list). Customer-only (the orders pattern), `CsrfGuard` on the
 * write for cookie-authenticated callers, rate-limited per user.
 *
 * Initiation's status is the idempotency answer, as placement's
 * is: 201 when this request created the payment, 200 when the
 * `Idempotency-Key` replayed the payment it had already created
 * or a live pending attempt for the same method and total was
 * reused. The key is a header, validated by the service so a
 * missing/malformed key is the same 422 envelope as a body
 * failure. The amount is never the client's — it is the order's
 * current total, read under the order lock.
 *
 * Another customer's order id, a missing id and a malformed id
 * are the one 404 on both operations.
 */
@Controller('me/orders')
@Roles('customer')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post(':id/payments')
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.paymentInitiation)
  async initiate(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(InitiatePaymentRequestSchema)) body: InitiatePaymentRequest,
    @Headers('idempotency-key') idempotencyKey: string | string[] | undefined,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<OrderPayment> {
    const result = await this.payments.initiate(caller, id, body, idempotencyKey, {
      ip: clientIp(request),
    });
    response.status(result.created ? 201 : 200);
    return result.payment;
  }

  @Get(':id/payments')
  @RateLimit(RATE_LIMITS.paymentReads)
  list(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<OrderPaymentsResponse> {
    return this.payments.list(caller, id);
  }
}
