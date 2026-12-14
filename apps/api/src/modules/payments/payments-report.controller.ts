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
  PaymentsReportQuerySchema,
  type PaymentsReport,
  type PaymentsReportQuery,
} from '../../openapi/schemas/payments-report.schema.js';
import { PaymentsReportService } from './payments-report.service.js';

/**
 * `GET /admin/reports/payments` (T5.09). Admin-only; a GET, so
 * no CSRF guard (cookie callers cannot be tricked into a
 * state-changing read, and there is no state to change — the
 * service's transaction is read-only). The aggregate scans earn
 * their own `adminReportReads` bucket, tighter than the admin
 * queue reads. Lives in the payments module beside the refund
 * queue it reports on; T7.08's overview/sales/rider reports join
 * it under `/admin/reports` without moving this route.
 */
@Controller('admin/reports')
@Roles('admin')
export class PaymentsReportController {
  constructor(private readonly reports: PaymentsReportService) {}

  @Get('payments')
  @RateLimit(RATE_LIMITS.adminReportReads)
  payments(
    @CurrentUser() caller: AuthenticatedUser,
    @Query(new ZodValidationPipe(PaymentsReportQuerySchema)) query: PaymentsReportQuery,
  ): Promise<PaymentsReport> {
    return this.reports.paymentsReport(caller, query);
  }
}
