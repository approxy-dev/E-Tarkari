import { describe, expect, it } from 'vitest';
import { REFUND_STALE_AFTER_HOURS, toAdminQueuesResponse } from './admin-queues.rules.js';

describe('admin queues rules (T7.04)', () => {
  it('maps the snapshot row to the wire shape, extras only where defined', () => {
    const response = toAdminQueuesResponse({
      generated_at: '2026-12-14T04:30:00.000Z',
      stores_count: 2,
      stores_oldest_at: '2026-12-13T04:30:00.000Z',
      offers_count: 0,
      offers_oldest_at: null,
      rider_kyc_count: 1,
      rider_kyc_oldest_at: '2026-12-14T03:30:00.000Z',
      refunds_count: 3,
      refunds_oldest_at: '2026-12-10T04:30:00.000Z',
      refunds_stale_count: 1,
      returns_count: 1,
      returns_oldest_at: '2026-12-14T04:00:00.000Z',
      rider_payouts_count: 1,
      rider_payouts_oldest_at: '2026-12-14T02:30:00.000Z',
      settlements_count: 1,
      settlements_oldest_at: '2026-12-14T01:30:00.000Z',
      failed_deliveries_count: 1,
      failed_deliveries_oldest_at: '2026-12-14T04:15:00.000Z',
      stale_ready_count: 1,
      stale_ready_oldest_at: '2026-12-14T03:45:00.000Z',
      stale_ready_threshold_minutes: 15,
      support_issues_count: 2,
      support_issues_oldest_at: '2026-12-14T01:15:00.000Z',
    });
    expect(response.generatedAt).toBe('2026-12-14T04:30:00.000Z');
    expect(response.queues.stores).toEqual({
      count: 2,
      oldestAt: '2026-12-13T04:30:00.000Z',
    });
    // An empty queue is a zero with no oldest, never a missing key.
    expect(response.queues.offers).toEqual({ count: 0, oldestAt: null });
    expect(response.queues.refunds.staleCount).toBe(1);
    expect(response.queues.staleReadyOrders.thresholdMinutes).toBe(15);
    expect(response.queues.supportIssues).toEqual({
      count: 2,
      oldestAt: '2026-12-14T01:15:00.000Z',
    });
    expect(Object.keys(response.queues)).toEqual([
      'stores',
      'offers',
      'riderKyc',
      'refunds',
      'returns',
      'riderPayouts',
      'settlements',
      'failedDeliveries',
      'staleReadyOrders',
      'supportIssues',
    ]);
  });

  it('pins the refund stale horizon at 48 hours', () => {
    expect(REFUND_STALE_AFTER_HOURS).toBe(48);
  });
});
