import { Body, Controller, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AppConfig } from '../config/config.module.js';
import { RATE_LIMITS } from '../cache/rate-limit.rules.js';
import { OptionalAuth } from '../common/decorators/api-roles.decorator.js';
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
  ConsoleEmptyBodySchema,
  ConsoleLoginBodySchema,
  ConsoleLoginTotpBodySchema,
  ConsolePasswordChangeBodySchema,
  ConsolePasswordResetBodySchema,
  ConsoleRegisterBodySchema,
  TotpEnrollConfirmBodySchema,
  TotpEnrollStartBodySchema,
  type ConsoleEmptyBody,
  type ConsoleLoginBody,
  type ConsoleLoginResponse,
  type ConsoleLoginTotpBody,
  type ConsolePasswordChangeBody,
  type ConsolePasswordResetBody,
  type ConsoleRegisterBody,
  type ConsoleSessionResponse,
  type TotpEnrollConfirmBody,
  type TotpEnrollConfirmResponse,
  type TotpEnrollStartBody,
  type TotpEnrollStartResponse,
} from '../openapi/schemas/console-auth.schema.js';
import {
  REFRESH_COOKIE,
  clearedCookieHeaders,
  cookieValue,
  sessionCookieHeaders,
  type CookieConfig,
} from './session-cookies.js';
import { ConsoleAuthService, type ConsoleSessionResult } from './console-auth.service.js';
import { SessionService } from './session.service.js';

/**
 * Console auth endpoints (T2.13), served under `/api/v1/auth/console`.
 *
 * The controller owns exactly one decision: how a session reaches the
 * browser. Tokens go in httpOnly cookies (`et_at`, `et_rt`) with a readable
 * CSRF cookie (`et_csrf`) beside them; bodies carry the user and lifetimes,
 * never a token. Every authentication question — lockout, MFA, replay,
 * revocation — belongs to `ConsoleAuthService`.
 *
 * Authentication and roles are the global guards' (T2.14): `@Public()` for
 * the pre-session steps, `@Roles(...)` for the console audience, and
 * `@OptionalAuth()` on enrollment, whose caller presents either a session
 * or an enroll token in the body — the service enforces the token against
 * the same declared audience.
 *
 * CSRF: `logout`, `password/change` and enrollment require the
 * double-submit header when the caller authenticated by cookie
 * (`CsrfGuard`, a route guard, runs after the global auth guard that
 * records `authMethod`). Login, register, refresh and password reset are
 * exempt: no session cookie exists to forge with, and `SameSite=Strict`
 * plus their rate limits cover the rest.
 *
 * Status codes are 200 for every completed step (register is a login as much
 * as a signup) and 204 for logout, reset and change, which return nothing.
 */
@Controller('auth/console')
export class ConsoleAuthController {
  constructor(
    private readonly auth: ConsoleAuthService,
    private readonly sessions: SessionService,
    private readonly config: AppConfig,
  ) {}

  @Post('register')
  @HttpCode(200)
  @Public()
  async register(
    @Body(new ZodValidationPipe(ConsoleRegisterBodySchema)) body: ConsoleRegisterBody,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ConsoleSessionResponse> {
    const session = await this.auth.register(body, { ip: clientIp(request) });
    return this.sessionResponse(session, response);
  }

  @Post('login')
  @HttpCode(200)
  @Public()
  async login(
    @Body(new ZodValidationPipe(ConsoleLoginBodySchema)) body: ConsoleLoginBody,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ConsoleLoginResponse> {
    const result = await this.auth.login(body, { ip: clientIp(request) });
    switch (result.kind) {
      case 'session':
        return this.sessionResponse(result, response);
      case 'mfa_required':
        // No cookies: no session exists until the second factor passes.
        return { mfaRequired: true, mfaToken: result.mfaToken };
      case 'mfa_enrollment_required':
        return { mfaEnrollmentRequired: true, enrollToken: result.enrollToken };
    }
  }

  @Post('login/totp')
  @HttpCode(200)
  @Public()
  async loginTotp(
    @Body(new ZodValidationPipe(ConsoleLoginTotpBodySchema)) body: ConsoleLoginTotpBody,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ConsoleSessionResponse> {
    const session = await this.auth.loginTotp(body, { ip: clientIp(request) });
    return this.sessionResponse(session, response);
  }

  @Post('totp/enroll/start')
  @HttpCode(200)
  @Roles('admin', 'store_owner', 'store_staff')
  @OptionalAuth()
  @UseGuards(CsrfGuard)
  enrollStart(
    @Body(new ZodValidationPipe(TotpEnrollStartBodySchema)) body: TotpEnrollStartBody,
    @Req() request: AuthenticatedRequest,
  ): Promise<TotpEnrollStartResponse> {
    return this.auth.enrollStart(body, request.user, { ip: clientIp(request) });
  }

  @Post('totp/enroll/confirm')
  @HttpCode(200)
  @Roles('admin', 'store_owner', 'store_staff')
  @OptionalAuth()
  @UseGuards(CsrfGuard)
  async enrollConfirm(
    @Body(new ZodValidationPipe(TotpEnrollConfirmBodySchema)) body: TotpEnrollConfirmBody,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<TotpEnrollConfirmResponse> {
    const result = await this.auth.enrollConfirm(body, request.user, { ip: clientIp(request) });
    const session = this.sessionResponse(result, response);
    return { ...session, recoveryCodes: result.recoveryCodes };
  }

  @Post('refresh')
  @HttpCode(200)
  @Public()
  @RateLimit(RATE_LIMITS.refresh)
  async refresh(
    @Body(new ZodValidationPipe(ConsoleEmptyBodySchema)) _body: ConsoleEmptyBody,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ConsoleSessionResponse> {
    const refreshToken = cookieValue(request.headers.cookie, REFRESH_COOKIE);
    const session = await this.auth.refresh(refreshToken, { ip: clientIp(request) });
    return this.sessionResponse(session, response);
  }

  @Post('logout')
  @HttpCode(204)
  @Roles('admin', 'store_owner', 'store_staff')
  @UseGuards(CsrfGuard)
  async logout(
    @Body(new ZodValidationPipe(ConsoleEmptyBodySchema)) _body: ConsoleEmptyBody,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.auth.logout(request.user as AuthenticatedUser, { ip: clientIp(request) });
    response.setHeader('Set-Cookie', clearedCookieHeaders(this.cookieConfig()));
  }

  @Post('password/reset')
  @HttpCode(204)
  @Public()
  async passwordReset(
    @Body(new ZodValidationPipe(ConsolePasswordResetBodySchema)) body: ConsolePasswordResetBody,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.auth.passwordReset(body, { ip: clientIp(request) });
    // Every session was revoked; the browser's cookies now name dead
    // sessions, so clear them rather than leaving them to fail later.
    response.setHeader('Set-Cookie', clearedCookieHeaders(this.cookieConfig()));
  }

  @Post('password/change')
  @HttpCode(204)
  @Roles('admin', 'store_owner', 'store_staff')
  @UseGuards(CsrfGuard)
  async passwordChange(
    @Body(new ZodValidationPipe(ConsolePasswordChangeBodySchema)) body: ConsolePasswordChangeBody,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    await this.auth.passwordChange(request.user as AuthenticatedUser, body, {
      ip: clientIp(request),
    });
  }

  /**
   * Puts a session in cookies and shapes the body.
   *
   * The body is built field by field from the result, never by spreading it:
   * the result also carries the token pair, and a spread would put the
   * refresh token in JSON — readable by any script on the page, which is
   * exactly what httpOnly cookies exist to prevent.
   */
  private sessionResponse(
    session: ConsoleSessionResult,
    response: Response,
  ): ConsoleSessionResponse {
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
    return { domain: this.config.COOKIE_DOMAIN, secure: this.config.COOKIE_SECURE };
  }
}
