import { Injectable } from '@nestjs/common';
import { DEFAULT_TIMEZONE } from '@etarkari/shared/constants';
import {
  ORDER_STATUSES,
  USER_ROLES,
  type OrderStatus,
  type ProductUnit,
  type UserRole,
} from '@etarkari/shared/enums';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { Errors } from '../../common/errors/app-error.js';
// Value imports: constructor parameters, and decorator metadata
// erases type-only imports, which leaves Nest unable to resolve
// them at boot.
import { DbService } from '../../db/db.service.js';
import type {
  AdminOverviewReport,
  AdminRidersReport,
  ReportRangeQuery,
  StoreSalesReport,
} from '../../openapi/schemas/reports.schema.js';
import { OwnershipService } from '../ownership/ownership.service.js';
import { resolveReportRange, type ReportDateRange } from '../payments/payments-report.rules.js';
import { ReportsRepository } from './reports.repository.js';

/**
 * The T7.08 reports: admin overview, store sales, admin riders.
 *
 * Range resolution is T5.09's (`payments-report.rules.ts`):
 * Kathmandu days, 30-day default, 366-day cap, a lone bound
 * that resolves inverted/over-long refusing with the same field
 * rules the schema uses when both bounds are present. Each
 * report runs in one read-only repeatable-read transaction
 * (the payments-report pattern), so its sections cannot
 * disagree when an order lands mid-report, and PostgreSQL —
 * not this comment — enforces that a report moves no money.
 *
 * Access: overview and riders are admin-only, rechecked here
 * for internal callers (the refunds pattern). Store sales is
 * owner/manager/plain-staff of that store (the roadmap's
 * owner/staff; settlement money stays owner/manager, T6.09,
 * which is why sales carries gross revenue only, no commission
 * or net), cross-store is the ownership 404, and an admin may
 * read any store — for whom existence is this service's own
 * check inside the snapshot, so a dummy store id 404s for
 * every allowed role alike.
 */
@Injectable()
export class ReportsService {
  constructor(
    private readonly db: DbService,
    private readonly reports: ReportsRepository,
    private readonly ownership: OwnershipService,
  ) {}

  /** `GET /admin/reports/overview` — platform aggregates. */
  async overview(
    caller: AuthenticatedUser,
    query: ReportRangeQuery,
    now: Date = new Date(),
  ): Promise<AdminOverviewReport> {
    if (caller.role !== 'admin') throw Errors.forbidden();
    const range = resolveRange(query, now);

    return this.db.withTx(
      caller.id,
      async (client) => {
        const statusRows = await this.reports.ordersByStatus(client, range);
        const delivered = await this.reports.deliveredTotals(client, range);
        const refunds = await this.reports.refundsProcessed(client, range);
        const roleRows = await this.reports.newUsersByRole(client, range);
        const entities = await this.reports.newEntities(client, range);

        const byStatus = new Map(statusRows.map((row) => [row.status, row.count]));
        const ordersByStatus = ORDER_STATUSES.map((status) => ({
          status: status as OrderStatus,
          count: byStatus.get(status) ?? 0,
        }));
        const totalOrders = ordersByStatus.reduce((sum, row) => sum + row.count, 0);
        const cancelled = (byStatus.get('cancelled') ?? 0) + (byStatus.get('rejected') ?? 0);

        const byRole = new Map(roleRows.map((row) => [row.role, row.count]));
        const newUsersByRole = USER_ROLES.map((role) => ({
          role: role as UserRole,
          count: byRole.get(role) ?? 0,
        }));

        return {
          from: range.from,
          to: range.to,
          timezone: DEFAULT_TIMEZONE,
          ordersByStatus,
          totalOrders,
          cancellationRatePct: cancellationRatePct(cancelled, totalOrders),
          deliveredOrders: delivered.delivered_orders,
          gmv: delivered.gmv,
          averageOrderValue: delivered.average_order_value,
          commissionEarned: delivered.commission_earned,
          deliveryMargin: delivered.delivery_margin,
          refundsProcessed: { count: refunds.count, amount: refunds.amount },
          newUsersByRole,
          newUsersTotal: newUsersByRole.reduce((sum, row) => sum + row.count, 0),
          newStores: entities.new_stores,
          newRiders: entities.new_riders,
        };
      },
      { isolation: 'repeatable read', readOnly: true },
    );
  }

  /** `GET /stores/:id/reports/sales` — one store's daily sales. */
  async storeSales(
    caller: AuthenticatedUser,
    storeId: string,
    query: ReportRangeQuery,
    now: Date = new Date(),
  ): Promise<StoreSalesReport> {
    // Access before range resolution: a cross-store caller
    // learns the 404, never anything about the request shape
    // beyond what the schema already refused.
    await this.ownership.assertStoreAccess(caller, storeId);
    const range = resolveRange(query, now);

    return this.db.withTx(
      caller.id,
      async (client) => {
        if (!(await this.reports.storeExists(client, storeId))) throw Errors.notFound();
        const daily = await this.reports.storeSalesDaily(client, storeId, range);
        const topProducts = await this.reports.storeTopProducts(client, storeId, range);

        return {
          storeId,
          from: range.from,
          to: range.to,
          timezone: DEFAULT_TIMEZONE,
          daily: daily.map((row) => ({
            date: row.date,
            ordersPlaced: row.orders_placed,
            deliveredOrders: row.delivered_orders,
            revenue: row.revenue,
          })),
          totals: {
            ordersPlaced: daily.reduce((sum, row) => sum + row.orders_placed, 0),
            deliveredOrders: daily.reduce((sum, row) => sum + row.delivered_orders, 0),
            revenue: sumMoney(daily.map((row) => row.revenue)),
          },
          topProducts: topProducts.map((row) => ({
            variantId: row.variant_id,
            productNameEn: row.product_name_en,
            productNameNe: row.product_name_ne,
            variantNameEn: row.variant_name_en,
            variantNameNe: row.variant_name_ne,
            unit: row.unit as ProductUnit,
            orders: row.orders,
            quantity: row.quantity,
            revenue: row.revenue,
          })),
        };
      },
      { isolation: 'repeatable read', readOnly: true },
    );
  }

  /** `GET /admin/reports/riders` — deliveries, earnings, COD held. */
  async riders(
    caller: AuthenticatedUser,
    query: ReportRangeQuery,
    now: Date = new Date(),
  ): Promise<AdminRidersReport> {
    if (caller.role !== 'admin') throw Errors.forbidden();
    const range = resolveRange(query, now);

    return this.db.withTx(
      caller.id,
      async (client) => {
        const summary = await this.reports.ridersSummary(client, range);
        const rows = await this.reports.riderRows(client, range);
        const ridersTotal = rows[0]?.total ?? 0;

        return {
          from: range.from,
          to: range.to,
          timezone: DEFAULT_TIMEZONE,
          summary: {
            deliveries: summary.deliveries,
            earnings: summary.earnings,
            activeRiders: summary.active_riders,
            codOutstanding: summary.cod_outstanding,
            ridersWithCodOutstanding: summary.riders_with_cod_outstanding,
          },
          riders: rows.map((row) => ({
            riderId: row.rider_id,
            deliveries: row.deliveries,
            earnings: row.earnings,
            codOutstanding: row.cod_outstanding,
          })),
          ridersTotal,
          truncated: ridersTotal > rows.length,
        };
      },
      { isolation: 'repeatable read', readOnly: true },
    );
  }
}

/** Resolves the range or throws the schema's field refusal. */
function resolveRange(query: ReportRangeQuery, now: Date): ReportDateRange {
  const resolved = resolveReportRange(query, now);
  if ('refusal' in resolved) {
    throw Errors.validation([
      { field: resolved.refusal === 'range_inverted' ? 'from' : 'to', rule: resolved.refusal },
    ]);
  }
  return resolved.range;
}

/**
 * (cancelled + rejected) / placed as a percent string with two
 * places, rounded half-up in BigInt so no float ever touches
 * it; `"0.00"` when nothing was placed.
 */
export function cancellationRatePct(cancelled: number, placed: number): string {
  if (placed === 0) return '0.00';
  // Hundredths of a percent: floor(cancelled * 10000 / placed + 1/2).
  const hundredths = (BigInt(cancelled) * 20_000n + BigInt(placed)) / (2n * BigInt(placed));
  return `${hundredths / 100n}.${String(hundredths % 100n).padStart(2, '0')}`;
}

/** Sums NPR decimal strings in BigInt paisa; never floats. */
export function sumMoney(amounts: readonly string[]): string {
  let paisa = 0n;
  for (const amount of amounts) {
    const negative = amount.startsWith('-');
    const [whole = '0', fraction = ''] = (negative ? amount.slice(1) : amount).split('.');
    const value = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2));
    paisa += negative ? -value : value;
  }
  const sign = paisa < 0n ? '-' : '';
  const absolute = paisa < 0n ? -paisa : paisa;
  return `${sign}${absolute / 100n}.${String(absolute % 100n).padStart(2, '0')}`;
}
