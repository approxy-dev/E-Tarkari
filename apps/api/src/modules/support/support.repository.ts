import { Injectable } from '@nestjs/common';
import type { OrderIssueCategory } from '@etarkari/shared/constants';
import { DbService, type Row, type TxClient } from '../../db/db.service.js';

/**
 * Support SQL (T7.09). Parameterized throughout; the one
 * judgement SQL owns is the Kathmandu calendar day, computed
 * in the database so the dedupe window, the notification
 * dedupe key and the admin queue's "today" are the same day
 * by construction, whatever the API host's timezone says.
 */

export interface LockedOwnedOrderRow extends Row {
  id: string;
  order_number: string;
  store_id: string;
  status: string;
  /** `YYYY-MM-DD` in Asia/Kathmandu, for the dedupe key. */
  kathmandu_day: string;
}

export interface ExistingIssueReportRow extends Row {
  id: string;
  reported_at: string;
}

@Injectable()
export class SupportRepository {
  constructor(private readonly db: DbService) {}

  /**
   * The published support phone: the `support_phone` setting
   * and nothing else. It is the only support contact the
   * settings catalog carries (T7.02) — no support email or
   * hours setting exists, and inventing contact data the
   * operator never configured would publish a channel nobody
   * staffs. Absent/malformed answers `''` (the public-config
   * rule: clients hide the call action).
   */
  async supportPhone(): Promise<string> {
    const row = await this.db.queryOne<{ value: unknown }>(
      `SELECT value FROM platform_settings WHERE key = 'support_phone'`,
    );
    return typeof row?.value === 'string' ? row.value : '';
  }

  /**
   * Locks the caller's order row. Ownership is the predicate
   * (`customer_id` = caller), so another customer's order, a
   * missing id and — judged by the service before this — a
   * malformed id are the one 404. The lock serialises reports
   * on one order: a double-tap's second transaction waits,
   * then finds the first report in the dedupe check below and
   * replays it instead of notifying every admin twice. Any
   * status may be reported (phase7-notes §9), so status is
   * read for the audit payload, never judged.
   */
  async lockOwnedOrder(
    client: TxClient,
    customerId: string,
    orderId: string,
  ): Promise<LockedOwnedOrderRow | null> {
    const { rows } = await client.query<LockedOwnedOrderRow>(
      `SELECT id, order_number::text AS order_number, store_id, status,
              to_char(now() AT TIME ZONE 'Asia/Kathmandu', 'YYYY-MM-DD')
                AS kathmandu_day
         FROM orders
        WHERE id = $1 AND customer_id = $2
        FOR UPDATE`,
      [orderId, customerId],
    );
    return rows[0] ?? null;
  }

  /**
   * Today's report for this order + category, if one exists:
   * the dedupe judgement (one report per order + category per
   * Kathmandu day). The audit row is the record, so the check
   * reads the trail itself — `action` + `entity_id` ride the
   * T7.05 action index, and the category is the payload field
   * the writer stamps. Runs under the order row lock, so the
   * check-then-write cannot race another report on this order.
   */
  async findTodaysReport(
    client: TxClient,
    orderId: string,
    category: OrderIssueCategory,
  ): Promise<ExistingIssueReportRow | null> {
    const { rows } = await client.query<ExistingIssueReportRow>(
      `SELECT id::text AS id,
              to_char(created_at AT TIME ZONE 'UTC',
                      'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS reported_at
         FROM audit_logs
        WHERE action = 'order.report_issue'
          AND entity_type = 'support'
          AND entity_id = $1
          AND new_data ->> 'category' = $2
          AND created_at >=
              date_trunc('day', now() AT TIME ZONE 'Asia/Kathmandu')
                AT TIME ZONE 'Asia/Kathmandu'
        ORDER BY created_at, id
        LIMIT 1`,
      [orderId, category],
    );
    return rows[0] ?? null;
  }

  /**
   * Every live admin's user id, in a stable order. Live means
   * not deleted — a suspended admin still gets the row (the
   * T7.06 rule: suspended users keep their inbox record for
   * when they return), a deleted one has no inbox. Read inside
   * the reporting transaction so the recipient set and the
   * report commit together.
   */
  async liveAdminIds(client: TxClient): Promise<string[]> {
    const { rows } = await client.query<{ id: string }>(
      `SELECT id FROM users
        WHERE role = 'admin' AND deleted_at IS NULL
        ORDER BY created_at, id`,
    );
    return rows.map((row) => row.id);
  }
}
