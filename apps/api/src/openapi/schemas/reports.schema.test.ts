import { describe, expect, it } from 'vitest';
import {
  AdminOverviewReportSchema,
  AdminRidersReportSchema,
  ReportRangeQuerySchema,
  StoreSalesReportSchema,
} from './reports.schema.js';

/**
 * T7.08 report wire shapes: the shared Kathmandu-day range
 * query (T5.09's rules) and the three reports' decimal-string
 * aggregates.
 */
describe('ReportRangeQuerySchema', () => {
  it('accepts the bare route, one bound, and a bounded range', () => {
    expect(ReportRangeQuerySchema.parse({})).toEqual({});
    expect(ReportRangeQuerySchema.parse({ to: '2026-12-14' })).toEqual({ to: '2026-12-14' });
    expect(ReportRangeQuerySchema.parse({ from: '2026-12-01', to: '2026-12-14' })).toEqual({
      from: '2026-12-01',
      to: '2026-12-14',
    });
  });

  it('refuses malformed and unreal dates, unknown keys', () => {
    expect(() => ReportRangeQuerySchema.parse({ from: '14-12-2026' })).toThrow();
    expect(() => ReportRangeQuerySchema.parse({ from: '2026-02-30' })).toThrow();
    expect(() => ReportRangeQuerySchema.parse({ storeId: 'x' })).toThrow();
  });

  it('refuses inverted and over-long ranges when both bounds are present', () => {
    expect(() => ReportRangeQuerySchema.parse({ from: '2026-12-15', to: '2026-12-14' })).toThrow();
    expect(() => ReportRangeQuerySchema.parse({ from: '2024-01-01', to: '2025-01-01' })).toThrow();
    // A leap year exactly fits the 366-day cap.
    expect(ReportRangeQuerySchema.parse({ from: '2024-01-01', to: '2024-12-31' })).toEqual({
      from: '2024-01-01',
      to: '2024-12-31',
    });
  });
});

describe('report response schemas', () => {
  it('carries the overview aggregates as decimal strings', () => {
    const report = AdminOverviewReportSchema.parse({
      from: '2026-12-14',
      to: '2026-12-14',
      timezone: 'Asia/Kathmandu',
      ordersByStatus: [{ status: 'delivered', count: 2 }],
      totalOrders: 5,
      cancellationRatePct: '40.00',
      deliveredOrders: 2,
      gmv: '340.00',
      averageOrderValue: '170.00',
      commissionEarned: '44.00',
      deliveryMargin: '16.00',
      refundsProcessed: { count: 1, amount: '25.00' },
      newUsersByRole: [{ role: 'customer', count: 2 }],
      newUsersTotal: 5,
      newStores: 1,
      newRiders: 1,
    });
    expect(report.gmv).toBe('340.00');
    expect(() => AdminOverviewReportSchema.parse({ ...report, gmv: 340 })).toThrow();
  });

  it('carries store daily rows and top products', () => {
    const report = StoreSalesReportSchema.parse({
      storeId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      from: '2026-12-13',
      to: '2026-12-15',
      timezone: 'Asia/Kathmandu',
      daily: [
        { date: '2026-12-13', ordersPlaced: 1, deliveredOrders: 1, revenue: '100.00' },
        { date: '2026-12-14', ordersPlaced: 0, deliveredOrders: 0, revenue: '0.00' },
      ],
      totals: { ordersPlaced: 1, deliveredOrders: 1, revenue: '100.00' },
      topProducts: [
        {
          variantId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          productNameEn: 'Tomato',
          productNameNe: 'गोलभेँडा',
          variantNameEn: 'Per kg',
          variantNameNe: 'प्रति केजी',
          unit: 'kg',
          orders: 1,
          quantity: '1.000',
          revenue: '100.00',
        },
      ],
    });
    expect(report.daily).toHaveLength(2);
  });

  it('carries rider rows with current COD outstanding', () => {
    const report = AdminRidersReportSchema.parse({
      from: '2026-12-14',
      to: '2026-12-14',
      timezone: 'Asia/Kathmandu',
      summary: {
        deliveries: 2,
        earnings: '64.00',
        activeRiders: 1,
        codOutstanding: '420.00',
        ridersWithCodOutstanding: 1,
      },
      riders: [
        {
          riderId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          deliveries: 2,
          earnings: '64.00',
          codOutstanding: '420.00',
        },
      ],
      ridersTotal: 1,
      truncated: false,
    });
    expect(report.riders[0]?.codOutstanding).toBe('420.00');
  });
});
