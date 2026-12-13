import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { RATE_LIMITS } from '../../cache/rate-limit.rules.js';
import {
  CurrentUser,
  type AuthenticatedUser,
} from '../../common/decorators/current-user.decorator.js';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import {
  CheckoutQuoteRequestSchema,
  type CheckoutQuoteRequest,
  type CheckoutQuoteResponse,
} from '../../openapi/schemas/checkout.schema.js';
import { CheckoutService } from './checkout.service.js';

/**
 * `POST /me/checkout/quote` (T4.05): the advisory checkout
 * estimate. Customer-only (the cart/favorites pattern).
 *
 * A POST that writes nothing — the body is too structured for a
 * query string — but it still carries `CsrfGuard` for
 * cookie-authenticated callers: the uniform unsafe-method rule
 * has no exception to remember, and the web client already sends
 * the header for cart mutations. Answers 200 with verdicts for
 * every state placement would refuse (see the service).
 */
@Controller('me/checkout')
@Roles('customer')
export class CheckoutController {
  constructor(private readonly checkout: CheckoutService) {}

  @Post('quote')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.checkoutQuote)
  quote(
    @CurrentUser() caller: AuthenticatedUser,
    @Body(new ZodValidationPipe(CheckoutQuoteRequestSchema)) body: CheckoutQuoteRequest,
  ): Promise<CheckoutQuoteResponse> {
    return this.checkout.quote(caller, body);
  }
}
