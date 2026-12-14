import { Controller, Get, Query } from '@nestjs/common';
import { RATE_LIMITS } from '../../cache/rate-limit.rules.js';
import {
  CurrentUser,
  type AuthenticatedUser,
} from '../../common/decorators/current-user.decorator.js';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import {
  ReportRangeQuerySchema,
  type AdminOverviewReport,
  type AdminRidersReport,
  type ReportRangeQuery,
} from '../../openapi/schemas/reports.schema.js';
import { ReportsService } from './reports.service.js';

/**
 * `GET /admin/reports/overview` and `GET /admin/reports/riders`
 * (T7.08), beside T5.09's payments report under `/admin/reports`.
 * Admin-only; GETs, so no CSRF guard. Both share the payments
 * report's `adminReportReads` bucket — the same class of
 * expensive aggregate read, one budget for all of them.
 */
@Controller('admin/reports')
@Roles('admin')
export class AdminReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('overview')
  @RateLimit(RATE_LIMITS.adminReportReads)
  overview(
    @CurrentUser() caller: AuthenticatedUser,
    @Query(new ZodValidationPipe(ReportRangeQuerySchema)) query: ReportRangeQuery,
  ): Promise<AdminOverviewReport> {
    return this.reports.overview(caller, query);
  }

  @Get('riders')
  @RateLimit(RATE_LIMITS.adminReportReads)
  riders(
    @CurrentUser() caller: AuthenticatedUser,
    @Query(new ZodValidationPipe(ReportRangeQuerySchema)) query: ReportRangeQuery,
  ): Promise<AdminRidersReport> {
    return this.reports.riders(caller, query);
  }
}
