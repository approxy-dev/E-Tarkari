import { Module } from '@nestjs/common';
import { OwnershipModule } from '../ownership/ownership.module.js';
import { AdminReportsController } from './admin-reports.controller.js';
import { ReportsRepository } from './reports.repository.js';
import { ReportsService } from './reports.service.js';
import { StoreSalesReportController } from './store-sales-report.controller.js';

/**
 * Reports (T7.08): admin overview + riders, store sales,
 * read-only aggregates over Kathmandu-day ranges. The payments
 * report (T5.09) stays in the payments module beside the refund
 * queue it reports on; these join it under `/admin/reports`
 * without moving it. Imports `OwnershipModule` for the
 * store-sales access decision; `DbModule` is global.
 */
@Module({
  imports: [OwnershipModule],
  controllers: [AdminReportsController, StoreSalesReportController],
  providers: [ReportsRepository, ReportsService],
})
export class ReportsModule {}
