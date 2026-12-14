import { Body, Controller, Get, Header, Param, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { RATE_LIMITS } from '../../cache/rate-limit.rules.js';
import {
  CurrentUser,
  type AuthenticatedUser,
} from '../../common/decorators/current-user.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { clientIp } from '../../common/util/ip.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import {
  ReportOrderIssueBodySchema,
  type ReportOrderIssueBody,
  type ReportOrderIssueResponse,
  type SupportInfo,
} from '../../openapi/schemas/support.schema.js';
import { SupportService } from './support.service.js';

/** The discovery/banner cache bound: an admin edit is visible
 * within half a minute at the outside in a shared cache. */
export const SUPPORT_CACHE_CONTROL = 'public, max-age=30, stale-while-revalidate=60';

/**
 * `GET /app/support` (T7.09): how to reach support, public
 * like `GET /app/config` — a customer locked out of their
 * account is exactly who needs the number, so it cannot sit
 * behind the login it helps with. Briefly cacheable at the
 * discovery bound; the origin read is per request, so an
 * admin settings patch is visible immediately to any client
 * not holding a shared-cache copy.
 */
@Controller('app')
export class PublicSupportController {
  constructor(private readonly support: SupportService) {}

  @Get('support')
  @Public()
  @RateLimit(RATE_LIMITS.publicSupport)
  @Header('Cache-Control', SUPPORT_CACHE_CONTROL)
  info(): Promise<SupportInfo> {
    return this.support.supportInfo();
  }
}

/**
 * `POST /me/orders/:id/report-issue` (T7.09): the customer
 * issue flag. Customer-only (the `/me/orders` pattern),
 * `CsrfGuard` for cookie-authenticated callers, strict
 * per-user rate bucket because each report notifies every
 * admin. 201 when the report was filed; 200 when the same
 * order + category was already reported today and the
 * original reference replays (the placement idempotency
 * answer). Another customer's order is the same 404 as a
 * missing one.
 */
@Controller('me/orders')
@Roles('customer')
export class OrderIssueController {
  constructor(private readonly support: SupportService) {}

  @Post(':id/report-issue')
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.supportIssueReports)
  async reportIssue(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(ReportOrderIssueBodySchema)) body: ReportOrderIssueBody,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ReportOrderIssueResponse> {
    const result = await this.support.reportIssue(caller, id, body, {
      ip: clientIp(request),
    });
    response.status(result.deduplicated ? 200 : 201);
    return result.report;
  }
}
