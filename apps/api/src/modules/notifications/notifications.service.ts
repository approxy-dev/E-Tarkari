import { Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { Errors } from '../../common/errors/app-error.js';
import {
  clampLimit,
  cursorPage,
  decodeCursor,
  type CursorPage,
} from '../../common/pagination/pagination.js';
// Value import: injected class, decorator metadata (ADR 0002).
import { DbService } from '../../db/db.service.js';
import type {
  MarkAllReadResponse,
  NotificationItem,
  NotificationsQuery,
  UnreadCountResponse,
} from '../../openapi/schemas/notifications.schema.js';
import {
  NotificationsRepository,
  type InboxCursor,
  type InboxRow,
} from './notifications.repository.js';

/**
 * The notification inbox (T7.07): any authenticated role reads
 * and marks their own `in_app` rows. Ownership is the
 * repository's `user_id` scope — another user's id is the same
 * 404 as a missing one, and a malformed id is that 404 too,
 * never a validation error teaching which ids are well-formed.
 *
 * Read marks are not audited: reading your own inbox is not a
 * consequential write, and an audit row per badge clear would
 * bury the trail that matters. They are rate-limited and
 * CSRF-guarded at the controller like every mutation.
 */

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class NotificationsService {
  constructor(
    private readonly db: DbService,
    private readonly repo: NotificationsRepository,
  ) {}

  /** `GET /me/notifications`: newest first, keyset, optional unread-only. */
  async list(
    caller: AuthenticatedUser,
    query: NotificationsQuery,
  ): Promise<CursorPage<NotificationItem>> {
    const limit = clampLimit(query.limit);
    const rows = await this.repo.list(caller.id, {
      cursor: decodeInboxCursor(query.cursor),
      unreadOnly: query.unread === true,
      fetchLimit: limit + 1,
    });
    return cursorPage(rows, limit, toItem, (row) => ({
      c: row.created_at_cursor,
      id: row.id,
    }));
  }

  /** `GET /me/notifications/unread-count`: the exact badge count. */
  async unreadCount(caller: AuthenticatedUser): Promise<UnreadCountResponse> {
    return { unreadCount: await this.repo.unreadCount(caller.id) };
  }

  /**
   * `POST /me/notifications/:id/read`: idempotent mark; answers
   * the item with its (first) `readAt`. 404 for another user's
   * row, a delivery copy, a missing or malformed id alike.
   */
  async markRead(caller: AuthenticatedUser, notificationId: string): Promise<NotificationItem> {
    if (!UUID_SHAPE.test(notificationId)) throw Errors.notFound('notification');
    const row = await this.db.withTx(caller.id, (client) =>
      this.repo.markRead(client, caller.id, notificationId),
    );
    if (row === null) throw Errors.notFound('notification');
    return toItem(row);
  }

  /** `POST /me/notifications/read-all`: flips every unread row; repeat answers 0. */
  async markAllRead(caller: AuthenticatedUser): Promise<MarkAllReadResponse> {
    const markedRead = await this.db.withTx(caller.id, (client) =>
      this.repo.markAllRead(client, caller.id),
    );
    return { markedRead };
  }
}

/** Row to wire shape, field by field — never a spread of the row. */
export function toItem(row: InboxRow): NotificationItem {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    templateKey: row.template_key,
    params: row.params ?? {},
    data: row.data ?? {},
    readAt: row.read_at === null ? null : row.read_at.toISOString(),
    createdAt: row.created_at.toISOString(),
  };
}

/**
 * The cursor is the exact `(created_at, id)` keyset shape;
 * anything else is the shared 422 (`cursor_invalid`), never a
 * silent restart from page one.
 */
function decodeInboxCursor(raw: string | undefined): InboxCursor | null {
  if (raw === undefined) return null;
  const payload = decodeCursor<{ c: string; id: string }>(raw, { c: 'string', id: 'string' });
  if (!UUID_SHAPE.test(payload.id) || Number.isNaN(Date.parse(payload.c))) {
    throw Errors.validation([{ field: 'cursor', rule: 'cursor_invalid' }]);
  }
  return payload;
}
