import type { StoreOrderSummary } from './orders';

/**
 * Platform orders board logic (sheet Orders): admin reads each
 * store's queue (the API authorises admin per store) and the board
 * merges them into Placed / Preparing / On the way. Stale = active
 * and older than the 30-minute SLA the exception sheet draws.
 */

export interface BoardOrder extends StoreOrderSummary {
  storeId: string;
  storeNameEn: string;
  storeNameNe: string;
}

export type BoardColumn = 'placed' | 'preparing' | 'onTheWay';

export const STALE_MINUTES = 30;

export function boardColumn(status: StoreOrderSummary['status']): BoardColumn | null {
  if (status === 'pending') return 'placed';
  if (status === 'accepted' || status === 'preparing' || status === 'ready_for_pickup') {
    return 'preparing';
  }
  if (status === 'rider_assigned' || status === 'picked_up') return 'onTheWay';
  return null;
}

export function ageMinutes(placedAt: string, now: Date): number {
  const ms = now.getTime() - new Date(placedAt).getTime();
  return Number.isFinite(ms) ? Math.max(0, Math.floor(ms / 60_000)) : 0;
}

export function isStale(order: Pick<StoreOrderSummary, 'status' | 'placedAt'>, now: Date): boolean {
  return boardColumn(order.status) !== null && ageMinutes(order.placedAt, now) > STALE_MINUTES;
}

export function mergeBoardOrders(
  perStore: Array<{
    storeId: string;
    storeNameEn: string;
    storeNameNe: string;
    orders: StoreOrderSummary[];
  }>,
): BoardOrder[] {
  return perStore
    .flatMap((store) =>
      store.orders.map((order) => ({
        ...order,
        storeId: store.storeId,
        storeNameEn: store.storeNameEn,
        storeNameNe: store.storeNameNe,
      })),
    )
    .sort((a, b) => new Date(a.placedAt).getTime() - new Date(b.placedAt).getTime());
}

export function activeOrders(orders: readonly BoardOrder[]): BoardOrder[] {
  return orders.filter((order) => boardColumn(order.status) !== null);
}
