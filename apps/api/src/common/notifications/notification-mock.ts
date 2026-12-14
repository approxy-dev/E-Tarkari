import type { EnqueueNotification, NotificationService } from './notification.service.js';

/**
 * A recording `NotificationService` double for unit tests (T7.06):
 * every service that enqueues takes the real service by injection,
 * so their fakes need the same surface. Context reads answer
 * "nobody/nothing" by default — the event under test proceeds
 * exactly as before, and `events` records what would have been
 * enqueued for tests that assert it. The real rendering, dedupe
 * and rollback behaviour are proven in
 * `notification.service.test.ts` and the notifications e2e.
 */
export interface NotificationMock {
  service: NotificationService;
  events: EnqueueNotification[];
}

export function mockNotifications(): NotificationMock {
  const events: EnqueueNotification[] = [];
  const service = {
    enqueue: async (_client: unknown, event: EnqueueNotification) => {
      events.push(event);
      return 1;
    },
    enqueueMany: async (_client: unknown, batch: readonly EnqueueNotification[]) => {
      events.push(...batch);
      return batch.length;
    },
    storeUserIds: async () => [] as string[],
    orderContext: async () => null,
    storeContext: async () => null,
    riderUserId: async () => null,
    lowStockSnapshot: async () => [],
    lowStockSnapshotForOrder: async () => [],
    notifyLowStockCrossings: async () => 0,
  };
  return { service: service as unknown as NotificationService, events };
}
