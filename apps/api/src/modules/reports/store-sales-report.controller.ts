import { Controller, Get, Param, Query } from '@nestjs/common';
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
  type ReportRangeQuery,
  type StoreSalesReport,
} from '../../openapi/schemas/reports.schema.js';
import { ReportsService } from './reports.service.js';

/**
 * `GET /stores/:id/reports/sales` (T7.08): the store's daily
 * orders/revenue and top products, read-only. Owner, manager
 * and plain staff may read sales (the roadmap's owner/staff) —
 * unlike settlements (T6.09), which stay owner/manager, and
 * the report carries no commission or net figures for staff to
 * read around that. Another store's people answer the
 * ownership 404; an admin may read any store. GET, so no CSRF
 * guard.
 */
@Controller('stores/:id/reports')
@Roles('admin', 'store_owner', 'store_staff')
export class StoreSalesReportController {
  constructor(private readonly reports: ReportsService) {}

  @Get('sales')
  @RateLimit(RATE_LIMITS.storeReportReads)
  sales(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Query(new ZodValidationPipe(ReportRangeQuerySchema)) query: ReportRangeQuery,
  ): Promise<StoreSalesReport> {
    return this.reports.storeSales(caller, id, query);
  }
}
