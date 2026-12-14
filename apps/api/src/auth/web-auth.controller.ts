import { Body, Controller, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AppConfig } from '../config/config.module.js';
import { RATE_LIMITS } from '../cache/rate-limit.rules.js';
import { Public } from '../common/decorators/public.decorator.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import type {
  AuthenticatedRequest,
  AuthenticatedUser,
} from '../common/decorators/current-user.decorator.js';
import { RateLimit } from '../common/decorators/rate-limit.decorator.js';
import { CsrfGuard } from '../common/guards/csrf.guard.js';
import { clientIp } from '../common/util/ip.js';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe.js';
import {
  WebEmptyBodySchema,
  WebOtpVerifyBodySchema,
  type WebEmptyBody,
  type WebOtpVerifyBody,
  type WebSessionResponse,
} from '../openapi/schemas/web-auth.schema.js';
import {
  REFRESH_COOKIE,
  WEB_REFRESH_COOKIE_PATH,
  clearedCookieHeaders,
  cookieValue,
  sessionCookieHeaders,
  type CookieConfig,
} from './session-cookies.js';
import { SessionService } from './session.service.js';
import { WebAuthService, type WebSessionResult } from './web-auth.service.js';

/**
 * Customer web auth endpoints (T8.02), served under `/api/v1/auth/web`.
 *
 * The console pattern (T2.13) for the storefront: tokens go in httpOnly
 * cookies (`et_at`, `et_rt`) with a readable CSRF cookie (`et_csrf`)
 * beside them; bodies carry the user and lifetimes, never a token. The
 * refresh cookie is scoped to these routes (`WEB_REFRESH_COOKIE_PATH`),
 * so it is never sent to the console auth endpoints — and the console's
 * refresh cookie, same name at its own path, is never sent here.
 *
 * OTP request is not duplicated here: the login page requests a code from
 * `POST /auth/otp/request` (same cooldown, caps and anti-enumeration
 * answers as mobile) and verifies it at `POST /auth/web/otp/verify`.
 *
 * CSRF: `logout` requires the double-submit header when the caller
 * authenticated by cookie (`CsrfGuard`). Verify and refresh are exempt,
 * as on the console surface: no session cookie exists to forge with yet
 * (verify), and `SameSite=Strict` withholds the refresh cookie cross-site
 * (refresh). Every other cookie-authenticated mutation in the API already
 * carries `CsrfGuard` per route, so the customer cookie is covered there
 * without new wiring.
 *
 * Rate limits mirror mobile/console: verify per phone, refresh per IP —
 * the same buckets, so splitting attempts across surfaces buys nothing.
 */
@Controller('auth/web')
export class WebAuthController {
  constructor(
    private readonly auth: WebAuthService,
    private readonly sessions: SessionService,
    private readonly config: AppConfig,
  ) {}

  @Post('otp/verify')
  @HttpCode(200)
  @Public()
  @RateLimit(RATE_LIMITS.otpVerify)
  async verifyOtp(
    @Body(new ZodValidationPipe(WebOtpVerifyBodySchema)) body: WebOtpVerifyBody,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<WebSessionResponse> {
    const session = await this.auth.verifyOtp(body, { ip: clientIp(request) });
    return this.sessionResponse(session, response);
  }

  @Post('refresh')
  @HttpCode(200)
  @Public()
  @RateLimit(RATE_LIMITS.refresh)
  async refresh(
    @Body(new ZodValidationPipe(WebEmptyBodySchema)) _body: WebEmptyBody,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<WebSessionResponse> {
    const refreshToken = cookieValue(request.headers.cookie, REFRESH_COOKIE);
    const session = await this.auth.refresh(refreshToken, { ip: clientIp(request) });
    return this.sessionResponse(session, response);
  }

  @Post('logout')
  @HttpCode(204)
  @Roles('customer')
  @UseGuards(CsrfGuard)
  async logout(
    @Body(new ZodValidationPipe(WebEmptyBodySchema)) _body: WebEmptyBody,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.auth.logout(request.user as AuthenticatedUser, { ip: clientIp(request) });
    response.setHeader('Set-Cookie', clearedCookieHeaders(this.cookieConfig()));
  }

  /**
   * Puts a session in cookies and shapes the body, field by field — never
   * by spreading the result, which also carries the token pair (see the
   * console controller for why that distinction is the whole point of
   * httpOnly cookies).
   */
  private sessionResponse(session: WebSessionResult, response: Response): WebSessionResponse {
    response.setHeader(
      'Set-Cookie',
      sessionCookieHeaders(
        {
          accessToken: session.pair.accessToken,
          refreshToken: session.pair.refreshToken,
          accessTtlSeconds: session.pair.expiresIn,
          refreshTtlSeconds: this.sessions.refreshTokenTtlSeconds,
        },
        this.cookieConfig(),
      ),
    );
    return { user: session.user, expiresIn: session.pair.expiresIn };
  }

  private cookieConfig(): CookieConfig {
    return {
      domain: this.config.COOKIE_DOMAIN,
      secure: this.config.COOKIE_SECURE,
      refreshPath: WEB_REFRESH_COOKIE_PATH,
    };
  }
}
