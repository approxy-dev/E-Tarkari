import { describe, expect, it } from 'vitest';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { encodeCursor } from '../../common/pagination/pagination.js';
import type { DbService, TxClient } from '../../db/db.service.js';
import { NotificationsService } from './notifications.service.js';
import type { InboxRow, NotificationsRepository } from './notifications.repository.js';

/**
 * Inbox judgement against a fake repository (T7.07): keyset page
 * shaping, cursor validation, ownership 404s. The e2e proves
 * the SQL scoping against real PostgreSQL.
 */

const caller = { id: 'user-1', role: 'customer' } as AuthenticatedUser;

function row(id: string, overrides: Partial<InboxRow> = {}): InboxRow {
  return {
    id,
    type: 'orderDelivered',
    title: 'Order delivered',
    body: 'Order #42 was delivered.',
    template_key: 'orderDelivered',
    params: { orderNumber: '42' },
    data: { orderId: 'order-1' },
    read_at: null,
    created_at: new Date('2026-12-14T00:00:00.000Z'),
    created_at_cursor: '2026-12-14T00:00:00.000000Z',
    ...overrides,
  } as InboxRow;
}

function build(repo: Partial<NotificationsRepository>): NotificationsService {
  const db = {
    withTx: async <T>(_actor: string | null, fn: (c: TxClient) => Promise<T>): Promise<T> =>
      fn({} as TxClient),
  } as unknown as DbService;
  return new NotificationsService(db, repo as NotificationsRepository);
}

describe('NotificationsService', () => {
  it('pages newest-first with a cursor minted from the last returned row', async () => {
    const id1 = '00000000-0000-4000-8000-000000000001';
    const id2 = '00000000-0000-4000-8000-000000000002';
    const id3 = '00000000-0000-4000-8000-000000000003';
    let seen: unknown;
    const service = build({
      list: async (_userId, options) => {
        seen = options;
        return [row(id3), row(id2), row(id1)];
      },
    });
    const page = await service.list(caller, { limit: 2, unread: true });
    expect(page.items.map((item) => item.id)).toEqual([id3, id2]);
    expect(page.nextCursor).toBe(encodeCursor({ c: '2026-12-14T00:00:00.000000Z', id: id2 }));
    expect(seen).toMatchObject({ cursor: null, unreadOnly: true, fetchLimit: 3 });
    expect(page.items[0]).toMatchObject({
      type: 'orderDelivered',
      templateKey: 'orderDelivered',
      params: { orderNumber: '42' },
      data: { orderId: 'order-1' },
      readAt: null,
    });
  });

  it('answers nextCursor null on the last page and clamps the limit', async () => {
    let fetchLimit = 0;
    const service = build({
      list: async (_userId, options) => {
        fetchLimit = options.fetchLimit;
        return [row('00000000-0000-4000-8000-000000000001')];
      },
    });
    const page = await service.list(caller, { limit: 5000 });
    expect(page.nextCursor).toBeNull();
    expect(fetchLimit).toBe(101);
  });

  it('refuses a garbage or foreign cursor with the shared 422', async () => {
    const service = build({ list: async () => [] });
    await expect(service.list(caller, { cursor: 'not-a-cursor!!' })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    const foreign = encodeCursor({ c: '2026-12-14T00:00:00.000000Z', id: 'not-a-uuid' });
    await expect(service.list(caller, { cursor: foreign })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
  });

  it('marks one read and answers the item; another user’s id is a 404', async () => {
    const id = '00000000-0000-4000-8000-000000000001';
    const service = build({
      markRead: async (_client, userId, notificationId) =>
        userId === caller.id && notificationId === id
          ? row(id, { read_at: new Date('2026-12-14T01:00:00.000Z') })
          : null,
    });
    const item = await service.markRead(caller, id);
    expect(item.readAt).toBe('2026-12-14T01:00:00.000Z');
    await expect(
      service.markRead(caller, '00000000-0000-4000-8000-000000000099'),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    // Malformed ids are the same 404, never a validation oracle.
    await expect(service.markRead(caller, 'read-all')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('counts unread exactly and reports read-all flips', async () => {
    const service = build({
      unreadCount: async () => 7,
      markAllRead: async () => 7,
    });
    expect(await service.unreadCount(caller)).toEqual({ unreadCount: 7 });
    expect(await service.markAllRead(caller)).toEqual({ markedRead: 7 });
  });
});
