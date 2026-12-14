import { describe, expect, it, vi } from 'vitest';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { Errors } from '../../common/errors/app-error.js';
import type { DbService } from '../../db/db.service.js';
import type { OwnershipService } from '../ownership/ownership.service.js';
import type { ReportsRepository } from './reports.repository.js';
import { ReportsService, cancellationRatePct, sumMoney } from './reports.service.js';

/**
 * T7.08 report shaping, judged without a database: zero-filled
 * status/role rows, the cancellation rate and money sums in
 * BigInt (never floats), access rechecks, and the riders cap
 * flag. The SQL aggregates themselves are the e2e suite's to
 * prove against seeded delivered orders.
 */

const ADMIN_ID = '00000000-0000-4000-8000-0000000000aa';
const STORE_ID = '00000000-0000-4000-8000-0000000000bb';
const NOW = new Date('2026-12-14T06:00:00.000Z');

function caller(role: AuthenticatedUser['role'], id = ADMIN_ID): AuthenticatedUser {
  return { id, role } as AuthenticatedUser;
}

function harness(overrides: { accessThrows?: boolean; storeExists?: boolean } = {}) {
  const repo = {
    ordersByStatus: vi.fn(async () => [
      { status: 'delivered', count: 2 },
      { status: 'cancelled', count: 1 },
      { status: 'rejected', count: 1 },
      { status: 'pending', count: 1 },
    ]),
    deliveredTotals: vi.fn(async () => ({
      delivered_orders: 2,
      gmv: '340.00',
      average_order_value: '170.00',
      commission_earned: '44.00',
      delivery_margin: '16.00',
    })),
    refundsProcessed: vi.fn(async () => ({ count: 1, amount: '25.00' })),
    newUsersByRole: vi.fn(async () => [
      { role: 'customer', count: 2 },
      { role: 'rider', count: 1 },
    ]),
    newEntities: vi.fn(async () => ({ new_stores: 1, new_riders: 1 })),
    storeExists: vi.fn(async () => overrides.storeExists ?? true),
    storeSalesDaily: vi.fn(async () => [
      { date: '2026-12-13', orders_placed: 1, delivered_orders: 1, revenue: '100.00' },
      { date: '2026-12-14', orders_placed: 4, delivered_orders: 1, revenue: '240.00' },
      { date: '2026-12-15', orders_placed: 0, delivered_orders: 0, revenue: '0.00' },
    ]),
    storeTopProducts: vi.fn(async () => []),
    ridersSummary: vi.fn(async () => ({
      deliveries: 2,
      earnings: '64.00',
      active_riders: 1,
      cod_outstanding: '420.00',
      riders_with_cod_outstanding: 1,
    })),
    riderRows: vi.fn(async () => [
      {
        rider_id: '00000000-0000-4000-8000-0000000000cc',
        deliveries: 2,
        earnings: '64.00',
        cod_outstanding: '420.00',
        total: 1,
      },
    ]),
  };
  const db = {
    withTx: vi.fn(
      async (
        _actor: string | null,
        fn: (client: unknown) => Promise<unknown>,
        _options?: unknown,
      ) => fn({}),
    ),
  };
  const ownership = {
    assertStoreAccess: vi.fn(async () => {
      if (overrides.accessThrows) throw Errors.notFound();
    }),
  };
  const service = new ReportsService(
    db as unknown as DbService,
    repo as unknown as ReportsRepository,
    ownership as unknown as OwnershipService,
  );
  return { service, repo, db, ownership };
}

describe('ReportsService.overview', () => {
  it('zero-fills statuses and roles, totals the placed cohort', async () => {
    const { service, db } = harness();
    const report = await service.overview(
      caller('admin'),
      { from: '2026-12-14', to: '2026-12-14' },
      NOW,
    );
    expect(report.ordersByStatus).toHaveLength(9);
    expect(report.ordersByStatus.find((row) => row.status === 'preparing')?.count).toBe(0);
    expect(report.totalOrders).toBe(5);
    expect(report.cancellationRatePct).toBe('40.00');
    expect(report.newUsersByRole).toHaveLength(5);
    expect(report.newUsersByRole.find((row) => row.role === 'admin')?.count).toBe(0);
    expect(report.newUsersTotal).toBe(3);
    expect(report.gmv).toBe('340.00');
    // One read-only repeatable-read snapshot for every section.
    expect(db.withTx).toHaveBeenCalledWith(ADMIN_ID, expect.any(Function), {
      isolation: 'repeatable read',
      readOnly: true,
    });
  });

  it('refuses non-admins and lone-bound ranges that resolve invalid', async () => {
    const { service } = harness();
    await expect(service.overview(caller('customer'), {}, NOW)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(service.riders(caller('store_owner'), {}, NOW)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    // A lone future `from` is inverted once `to` defaults to today.
    await expect(
      service.overview(caller('admin'), { from: '2027-01-01' }, NOW),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });
});

describe('ReportsService.storeSales', () => {
  it('totals the daily rows, revenue summed in paisa', async () => {
    const { service } = harness();
    const report = await service.storeSales(
      caller('store_staff'),
      STORE_ID,
      { from: '2026-12-13', to: '2026-12-15' },
      NOW,
    );
    expect(report.totals).toEqual({
      ordersPlaced: 5,
      deliveredOrders: 2,
      revenue: '340.00',
    });
    expect(report.daily).toHaveLength(3);
  });

  it('cross-store access refusal propagates before any aggregate', async () => {
    const { service, repo } = harness({ accessThrows: true });
    await expect(
      service.storeSales(caller('store_owner'), STORE_ID, {}, NOW),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(repo.storeSalesDaily).not.toHaveBeenCalled();
  });

  it('a missing store 404s inside the snapshot (the admin path)', async () => {
    const { service } = harness({ storeExists: false });
    await expect(service.storeSales(caller('admin'), STORE_ID, {}, NOW)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});

describe('ReportsService.riders', () => {
  it('maps rows and the truncation flag', async () => {
    const { service, repo } = harness();
    repo.riderRows.mockResolvedValue([
      {
        rider_id: '00000000-0000-4000-8000-0000000000cc',
        deliveries: 2,
        earnings: '64.00',
        cod_outstanding: '420.00',
        total: 140,
      },
    ]);
    const report = await service.riders(caller('admin'), {}, NOW);
    expect(report.ridersTotal).toBe(140);
    expect(report.truncated).toBe(true);
    expect(report.summary.codOutstanding).toBe('420.00');
    expect(report.from).toBe('2026-11-15');
    expect(report.to).toBe('2026-12-14');
  });
});

describe('cancellationRatePct / sumMoney', () => {
  it('rounds half-up without floats', () => {
    expect(cancellationRatePct(0, 0)).toBe('0.00');
    expect(cancellationRatePct(1, 3)).toBe('33.33');
    expect(cancellationRatePct(2, 3)).toBe('66.67');
    expect(cancellationRatePct(1, 8)).toBe('12.50');
    expect(cancellationRatePct(1, 160)).toBe('0.63'); // 0.625 rounds up
    expect(cancellationRatePct(5, 5)).toBe('100.00');
  });

  it('sums decimal strings exactly, sign included', () => {
    expect(sumMoney([])).toBe('0.00');
    expect(sumMoney(['100.00', '240.00', '0.00'])).toBe('340.00');
    expect(sumMoney(['0.10', '0.20'])).toBe('0.30');
    expect(sumMoney(['-5.25', '5.25'])).toBe('0.00');
    expect(sumMoney(['-5.25', '1.00'])).toBe('-4.25');
  });
});
