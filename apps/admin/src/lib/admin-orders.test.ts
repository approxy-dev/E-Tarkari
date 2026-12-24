import { describe, expect, it } from 'vitest';
import { ageMinutes, boardColumn, isStale, mergeBoardOrders } from './admin-orders';
import type { StoreOrderSummary } from './orders';

const order = (patch: Partial<StoreOrderSummary>): StoreOrderSummary => ({
  id: '00000000-0000-4000-8000-000000000001',
  orderNumber: '100001',
  status: 'pending',
  paymentMethod: 'cod',
  paymentStatus: 'pending',
  total: '290.00',
  itemCount: 2,
  recipientName: 'Demo Customer',
  placedAt: '2026-12-24T10:00:00.000Z',
  scheduledFor: null,
  ...patch,
});

describe('boardColumn', () => {
  it('maps statuses to the three sheet columns', () => {
    expect(boardColumn('pending')).toBe('placed');
    expect(boardColumn('accepted')).toBe('preparing');
    expect(boardColumn('ready_for_pickup')).toBe('preparing');
    expect(boardColumn('picked_up')).toBe('onTheWay');
    expect(boardColumn('delivered')).toBeNull();
    expect(boardColumn('cancelled')).toBeNull();
  });
});

describe('stale + age', () => {
  const now = new Date('2026-12-24T10:45:00.000Z');
  it('ages in whole minutes, never negative', () => {
    expect(ageMinutes('2026-12-24T10:00:30.000Z', now)).toBe(44);
    expect(ageMinutes('2026-12-24T11:00:00.000Z', now)).toBe(0);
  });
  it('stale only for active orders past 30 minutes', () => {
    expect(isStale(order({}), now)).toBe(true);
    expect(isStale(order({ status: 'delivered' }), now)).toBe(false);
    expect(isStale(order({ placedAt: '2026-12-24T10:40:00.000Z' }), now)).toBe(false);
  });
});

describe('mergeBoardOrders', () => {
  it('tags store identity and sorts oldest first', () => {
    const merged = mergeBoardOrders([
      {
        storeId: 's1',
        storeNameEn: 'Thamel',
        storeNameNe: 'ठमेल',
        orders: [order({ orderNumber: '2', placedAt: '2026-12-24T10:10:00.000Z' })],
      },
      {
        storeId: 's2',
        storeNameEn: 'Balaju',
        storeNameNe: 'बालाजु',
        orders: [order({ orderNumber: '1', placedAt: '2026-12-24T10:00:00.000Z' })],
      },
    ]);
    expect(merged.map((o) => o.orderNumber)).toEqual(['1', '2']);
    expect(merged[0]?.storeNameEn).toBe('Balaju');
  });
});
