import { Injectable } from '@nestjs/common';
import { DbService } from '../../db/db.service.js';
import type { AdminQueuesResponse } from '../../openapi/schemas/admin-queues.schema.js';
import {
  STALE_READY_ORDER_ALERT_DEFAULT_MINUTES,
  STALE_READY_ORDER_ALERT_MAX_MINUTES,
  STALE_READY_ORDER_ALERT_MIN_MINUTES,
} from '../jobs/dispatch-ops.rules.js';
import {
  REFUND_STALE_AFTER_HOURS,
  toAdminQueuesResponse,
  type AdminQueuesRow,
} from './admin-queues.rules.js';

/**
 * `GET /admin/queues` (T7.04): every back-office queue's count
 * and oldest wait in ONE statement, so all ten queues describe
 * the same snapshot — a decision landing mid-read cannot make
 * the badges disagree with each other. Read-only; counts and
 * timestamps only, never PII. Definitions live in
 * `admin-queues.rules.ts`; each predicate mirrors its list's
 * queue filter exactly.
 *
 * The stale-ready threshold is judged inside the statement by
 * the stale-ready job's parser rule (`parseStaleReadyOrderAlert
 * Minutes`): a stored JSON number or numeric string naming an
 * integer inside the bounds, anything else (absent row
 * included) the seeded default. The bounds/default are bound
 * as parameters from the job's constants, so the two readers
 * of the setting cannot drift apart. `now()` is the statement
 * timestamp, shared by `generatedAt`, the refund-stale cutoff
 * and the stale-ready cutoff.
 */

const ISO_UTC = `'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'`;

@Injectable()
export class AdminQueuesService {
  constructor(private readonly db: DbService) {}

  async summary(): Promise<AdminQueuesResponse> {
    const row = await this.db.queryOne<AdminQueuesRow>(
      `WITH cfg AS (
         SELECT COALESCE(
           (SELECT CASE
              WHEN jsonb_typeof(value) IN ('number', 'string')
                   AND btrim(value #>> '{}') ~ '^[+-]?[0-9]+(\\.[0-9]+)?([eE][+-]?[0-9]+)?$'
                   AND (value #>> '{}')::numeric
                       = trunc((value #>> '{}')::numeric)
                   AND (value #>> '{}')::numeric BETWEEN $3 AND $4
              THEN (value #>> '{}')::numeric::int
              ELSE $2
            END
            FROM platform_settings
            WHERE key = 'stale_ready_order_alert_minutes'),
           $2
         ) AS threshold_minutes
       )
       SELECT
         to_char(now() AT TIME ZONE 'UTC', ${ISO_UTC}) AS generated_at,
         (SELECT count(*)::int FROM stores
           WHERE deleted_at IS NULL AND status = 'pending') AS stores_count,
         (SELECT to_char(min(created_at) AT TIME ZONE 'UTC', ${ISO_UTC})
            FROM stores
           WHERE deleted_at IS NULL AND status = 'pending') AS stores_oldest_at,
         (SELECT count(*)::int FROM offers
           WHERE approval = 'pending') AS offers_count,
         (SELECT to_char(min(created_at) AT TIME ZONE 'UTC', ${ISO_UTC})
            FROM offers
           WHERE approval = 'pending') AS offers_oldest_at,
         (SELECT count(*)::int FROM riders
           WHERE kyc_status = 'pending') AS rider_kyc_count,
         (SELECT to_char(min(created_at) AT TIME ZONE 'UTC', ${ISO_UTC})
            FROM riders
           WHERE kyc_status = 'pending') AS rider_kyc_oldest_at,
         (SELECT count(*)::int FROM refunds
           WHERE status = 'pending') AS refunds_count,
         (SELECT to_char(min(created_at) AT TIME ZONE 'UTC', ${ISO_UTC})
            FROM refunds
           WHERE status = 'pending') AS refunds_oldest_at,
         (SELECT count(*)::int FROM refunds
           WHERE status = 'pending'
             AND created_at < now() - make_interval(hours => $1))
           AS refunds_stale_count,
         (SELECT count(*)::int FROM return_requests
           WHERE status = 'requested') AS returns_count,
         (SELECT to_char(min(created_at) AT TIME ZONE 'UTC', ${ISO_UTC})
            FROM return_requests
           WHERE status = 'requested') AS returns_oldest_at,
         (SELECT count(*)::int FROM rider_payouts
           WHERE status = 'requested') AS rider_payouts_count,
         (SELECT to_char(min(requested_at) AT TIME ZONE 'UTC', ${ISO_UTC})
            FROM rider_payouts
           WHERE status = 'requested') AS rider_payouts_oldest_at,
         (SELECT count(*)::int FROM store_payouts
           WHERE status = 'pending') AS settlements_count,
         (SELECT to_char(min(created_at) AT TIME ZONE 'UTC', ${ISO_UTC})
            FROM store_payouts
           WHERE status = 'pending') AS settlements_oldest_at,
         (SELECT count(*)::int FROM orders
           WHERE status = 'picked_up'
             AND delivery_failure_reported_at IS NOT NULL)
           AS failed_deliveries_count,
         (SELECT to_char(min(delivery_failure_reported_at)
                         AT TIME ZONE 'UTC', ${ISO_UTC})
            FROM orders
           WHERE status = 'picked_up'
             AND delivery_failure_reported_at IS NOT NULL)
           AS failed_deliveries_oldest_at,
         (SELECT count(*)::int FROM orders o, cfg
           WHERE o.status = 'ready_for_pickup'
             AND o.rider_id IS NULL
             AND o.ready_at IS NOT NULL
             AND o.ready_at <= now()
                   - make_interval(mins => cfg.threshold_minutes)
             AND NOT EXISTS (
               SELECT 1 FROM rider_assignments a
                WHERE a.order_id = o.id AND a.status = 'accepted'))
           AS stale_ready_count,
         (SELECT to_char(min(o.ready_at) AT TIME ZONE 'UTC', ${ISO_UTC})
            FROM orders o, cfg
           WHERE o.status = 'ready_for_pickup'
             AND o.rider_id IS NULL
             AND o.ready_at IS NOT NULL
             AND o.ready_at <= now()
                   - make_interval(mins => cfg.threshold_minutes)
             AND NOT EXISTS (
               SELECT 1 FROM rider_assignments a
                WHERE a.order_id = o.id AND a.status = 'accepted'))
           AS stale_ready_oldest_at,
         (SELECT threshold_minutes FROM cfg)
           AS stale_ready_threshold_minutes,
         (SELECT count(*)::int FROM audit_logs
           WHERE action = 'order.report_issue'
             AND created_at >=
                 date_trunc('day', now() AT TIME ZONE 'Asia/Kathmandu')
                   AT TIME ZONE 'Asia/Kathmandu')
           AS support_issues_count,
         (SELECT to_char(min(created_at) AT TIME ZONE 'UTC', ${ISO_UTC})
            FROM audit_logs
           WHERE action = 'order.report_issue'
             AND created_at >=
                 date_trunc('day', now() AT TIME ZONE 'Asia/Kathmandu')
                   AT TIME ZONE 'Asia/Kathmandu')
           AS support_issues_oldest_at`,
      [
        REFUND_STALE_AFTER_HOURS,
        STALE_READY_ORDER_ALERT_DEFAULT_MINUTES,
        STALE_READY_ORDER_ALERT_MIN_MINUTES,
        STALE_READY_ORDER_ALERT_MAX_MINUTES,
      ],
    );
    // An aggregate without GROUP BY always answers one row.
    return toAdminQueuesResponse(row as AdminQueuesRow);
  }
}
