import { Injectable } from '@nestjs/common';
// Value import: injected class, decorator metadata (ADR 0002).
import { DbService, type Row, type TxClient } from '../../db/db.service.js';

/**
 * The inbox statements (T7.07). Every statement is scoped by
 * `user_id` and `channel = 'in_app'`: another user's row, a
 * push/SMS delivery copy and a missing id are the same empty
 * result, so existence is never an oracle. Reads go through
 * `DbService.query`; the read marks are writes and take the
 * caller's transaction (the actor is the caller, unlike the
 * dispatch job's null).
 *
 * `read_at` is the only column the marks write — inside the
 * 0019 column-level UPDATE grant, which is exactly the surface
 * the inbox needs.
 */

export interface InboxRow extends Row {
  id: string;
  type: string;
  title: string;
  body: string | null;
  template_key: string | null;
  params: Record<string, string>;
  data: Record<string, string>;
  read_at: Date | null;
  created_at: Date;
  /** `created_at` with microseconds, for the keyset cursor. */
  created_at_cursor: string;
}

const INBOX_SELECT = `
  SELECT id, type, title, body, template_key, params, data,
         read_at, created_at,
         to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
           AS created_at_cursor
    FROM notifications`;

export interface InboxCursor {
  /** Cursor timestamp at microsecond precision. */
  c: string;
  id: string;
}

@Injectable()
export class NotificationsRepository {
  constructor(private readonly db: DbService) {}

  /**
   * One keyset page of the caller's inbox, newest first
   * (`created_at, id` descending — the 0019 inbox index order).
   * The unread filter is a bound boolean, not string-built SQL.
   */
  async list(
    userId: string,
    options: { cursor: InboxCursor | null; unreadOnly: boolean; fetchLimit: number },
  ): Promise<InboxRow[]> {
    return this.db.query<InboxRow>(
      `${INBOX_SELECT}
        WHERE user_id = $1 AND channel = 'in_app'
          AND (NOT $2 OR read_at IS NULL)
          AND ($3::timestamptz IS NULL
               OR (created_at, id) < ($3::timestamptz, $4::uuid))
        ORDER BY created_at DESC, id DESC
        LIMIT $5`,
      [
        userId,
        options.unreadOnly,
        options.cursor?.c ?? null,
        options.cursor?.id ?? null,
        options.fetchLimit,
      ],
    );
  }

  /** Exact unread count for the badge (the 0001 unread partial index). */
  async unreadCount(userId: string): Promise<number> {
    const row = await this.db.queryOne<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM notifications
        WHERE user_id = $1 AND channel = 'in_app' AND read_at IS NULL`,
      [userId],
    );
    return Number(row?.count ?? '0');
  }

  /**
   * Marks one of the caller's inbox rows read and returns it.
   * Idempotent: `COALESCE` keeps the first `read_at`, so a
   * repeat mark answers the same item rather than restamping
   * history. Null when the id is not the caller's inbox row.
   */
  async markRead(
    client: TxClient,
    userId: string,
    notificationId: string,
  ): Promise<InboxRow | null> {
    const { rows } = await client.query<InboxRow>(
      `UPDATE notifications
          SET read_at = COALESCE(read_at, now())
        WHERE id = $1 AND user_id = $2 AND channel = 'in_app'
        RETURNING id, type, title, body, template_key, params, data,
                  read_at, created_at,
                  to_char(created_at AT TIME ZONE 'UTC',
                          'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at_cursor`,
      [notificationId, userId],
    );
    return rows[0] ?? null;
  }

  /** Marks every unread inbox row read; returns how many flipped. */
  async markAllRead(client: TxClient, userId: string): Promise<number> {
    const result = await client.query(
      `UPDATE notifications
          SET read_at = now()
        WHERE user_id = $1 AND channel = 'in_app' AND read_at IS NULL`,
      [userId],
    );
    return result.rowCount ?? 0;
  }
}
