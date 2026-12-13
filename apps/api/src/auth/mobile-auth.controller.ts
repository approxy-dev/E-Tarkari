import { Body, Controller, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { RATE_LIMITS } from '../cache/rate-limit.rules.js';
import { ApiRoles } from '../common/decorators/api-roles.decorator.js';
import {
  CurrentUser,
  type AuthenticatedUser,
} from '../common/decorators/current-user.decorator.js';
import { RateLimit } from '../common/decorators/rate-limit.decorator.js';
import { BearerAuthGuard } from '../common/guards/bearer-auth.guard.js';
import { clientIp } from '../common/util/ip.js';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe.js';
import {
  LogoutAllBodySchema,
  LogoutBodySchema,
  OtpRequestBodySchema,
  OtpVerifyBodySchema,
  RefreshBodySchema,
  type LogoutAllBody,
  type LogoutBody,
  type OtpRequestBody,
  type OtpVerifyBody,
  type RefreshBody,
} from '../openapi/schemas/mobile-auth.schema.js';
import { MobileAuthService } from './mobile-auth.service.js';

/**
 * Mobile auth endpoints (T2.12), served under `/api/v1/auth`.
 *
 * The controller is deliberately thin: it names each route's audience
 * (`@ApiRoles`, the single source of the document's `x-roles`), its rate
 * limit, and its validation schema, then delegates. Every decision that
 * could leak account existence or burn a code lives in `MobileAuthService`
 * and `OtpService`, where it is unit-tested without HTTP.
 *
 * Status codes: 200 for request/verify/refresh — verify is a login as often
 * as a signup, and answering 201 only when an account was created would
 * distinguish the two — and 204 for the logouts, which return nothing.
 *
 * Rate limits (§7.5): verify is limited per phone and refresh per IP here,
 * in addition to the per-phone verify limiter inside `OtpService` (which
 * keys on the normalized number, where this guard keys on the submitted
 * spelling — the service limit is the one that cannot be split by
 * reformatting). OTP request has no route limit because its cooldown and
 * daily caps are purpose- and account-aware and live in `OtpService`.
 */
@Controller('auth')
export class MobileAuthController {
  constructor(private readonly auth: MobileAuthService) {}

  @Post('otp/request')
  @HttpCode(200)
  @ApiRoles('public')
  requestOtp(
    @Body(new ZodValidationPipe(OtpRequestBodySchema)) body: OtpRequestBody,
    @Req() request: Request,
  ) {
    return this.auth.requestOtp(body, { ip: clientIp(request) });
  }

  @Post('otp/verify')
  @HttpCode(200)
  @ApiRoles('public')
  @RateLimit(RATE_LIMITS.otpVerify)
  verifyOtp(
    @Body(new ZodValidationPipe(OtpVerifyBodySchema)) body: OtpVerifyBody,
    @Req() request: Request,
  ) {
    return this.auth.verifyOtp(body, { ip: clientIp(request) });
  }

  @Post('refresh')
  @HttpCode(200)
  @ApiRoles('public')
  @RateLimit(RATE_LIMITS.refresh)
  refresh(
    @Body(new ZodValidationPipe(RefreshBodySchema)) body: RefreshBody,
    @Req() request: Request,
  ) {
    return this.auth.refresh(body.refreshToken, { ip: clientIp(request) });
  }

  @Post('logout')
  @HttpCode(204)
  @ApiRoles('any')
  @UseGuards(BearerAuthGuard)
  async logout(
    @CurrentUser() caller: AuthenticatedUser,
    @Body(new ZodValidationPipe(LogoutBodySchema)) body: LogoutBody,
    @Req() request: Request,
  ): Promise<void> {
    await this.auth.logout(caller, body, { ip: clientIp(request) });
  }

  @Post('logout-all')
  @HttpCode(204)
  @ApiRoles('any')
  @UseGuards(BearerAuthGuard)
  async logoutAll(
    @CurrentUser() caller: AuthenticatedUser,
    // Validated even though it has no fields, so a body that carries some is
    // a 422 rather than silently ignored. An absent body is accepted.
    @Body(new ZodValidationPipe(LogoutAllBodySchema)) _body: LogoutAllBody,
    @Req() request: Request,
  ): Promise<void> {
    await this.auth.logoutAll(caller, { ip: clientIp(request) });
  }
}
