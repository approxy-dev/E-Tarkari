import type { Row } from '../../db/db.service.js';
import type { AdminQueuesResponse } from '../../openapi/schemas/admin-queues.schema.js';

/**
 * Approval-queue definitions (T7.04), recorded in
 * `docs/phase7-notes.md` §4.
 *
 * The roadmap names five queues; four more join them because
 * they are the same back-office work in the same console:
 * rider payouts and store settlements already have admin
 * process queues (T6.08/T6.09), and failed-delivery reports
 * and stale ready orders are operational work an admin must
 * rescue (confirm / manual assign) that previously had no
 * surface at all — the stale-ready job alerted, but nothing
 * counted. Support issues joined at T7.09: still no ticket
 * table (roadmap §14), so the queue counts today's reports
 * off the audit trail — the report's durable record.
 *
 * Every count is defined to match its underlying list's queue
 * filter on the same data — no extra predicate the list does
 * not apply, none omitted that it does:
 *
 *   stores          stores.deleted_at IS NULL AND status='pending'
 *                   (`GET /admin/stores?status=pending`)
 *   offers          offers.approval='pending', active or not —
 *                   the list applies no is_active filter, so an
 *                   inactive pending offer still waits for a
 *                   decision and still counts
 *                   (`GET /admin/offers?approval=pending`)
 *   riderKyc        riders.kyc_status='pending'
 *                   (`GET /admin/riders?kycStatus=pending`)
 *   refunds         refunds.status='pending'
 *                   (`GET /admin/refunds?status=pending`);
 *                   `staleCount` is the subset queued more
 *                   than {@link REFUND_STALE_AFTER_HOURS}h ago
 *   returns         return_requests.status='requested'
 *                   (`GET /admin/returns?status=requested`,
 *                   added by this task; the store queue is the
 *                   same predicate scoped to one store)
 *   riderPayouts    rider_payouts.status='requested'
 *                   (`GET /admin/rider-payouts?status=requested`;
 *                   COD remittances are born `paid`, never counted)
 *   settlements     store_payouts.status='pending'
 *                   (`GET /admin/settlements?status=pending`)
 *   failedDeliveries orders.status='picked_up' AND
 *                   delivery_failure_reported_at IS NOT NULL —
 *                   exactly the confirm route's precondition
 *                   (T6.07); a confirmed report cancels the
 *                   order out of the count
 *   staleReadyOrders the stale-ready job's candidate rule
 *                   verbatim (T6.10): ready_for_pickup, no
 *                   rider, no accepted assignment, ready_at at
 *                   or before now − threshold, where the
 *                   threshold is the stored
 *                   `stale_ready_order_alert_minutes` judged by
 *                   the job's parser (bounds + default)
 *   supportIssues   audit_logs.action='order.report_issue'
 *                   filed today (Asia/Kathmandu). No ticket
 *                   table and no resolved state exist, so this
 *                   is today's intake, not an open count; the
 *                   drill-down is the audit list under that
 *                   action filter, and each admin's unread
 *                   inbox notification is the persistent copy
 *                   (`GET /admin/audit?action=order.report_issue`)
 *
 * `oldestAt` is the queue-entry instant of the oldest waiting
 * item — `created_at` except payouts (`requested_at`, the
 * list's sort key), failed deliveries (the report stamp) and
 * stale ready orders (`ready_at`, when the wait began, not
 * when it crossed the threshold).
 */

/** A pending refund older than this has breached expectation. */
export const REFUND_STALE_AFTER_HOURS = 48;

/** One row of the snapshot statement, counts already integers. */
export interface AdminQueuesRow extends Row {
  generated_at: string;
  stores_count: number;
  stores_oldest_at: string | null;
  offers_count: number;
  offers_oldest_at: string | null;
  rider_kyc_count: number;
  rider_kyc_oldest_at: string | null;
  refunds_count: number;
  refunds_oldest_at: string | null;
  refunds_stale_count: number;
  returns_count: number;
  returns_oldest_at: string | null;
  rider_payouts_count: number;
  rider_payouts_oldest_at: string | null;
  settlements_count: number;
  settlements_oldest_at: string | null;
  failed_deliveries_count: number;
  failed_deliveries_oldest_at: string | null;
  stale_ready_count: number;
  stale_ready_oldest_at: string | null;
  stale_ready_threshold_minutes: number;
  support_issues_count: number;
  support_issues_oldest_at: string | null;
}

/** The snapshot row as the wire shape. Pure; unit-tested. */
export function toAdminQueuesResponse(row: AdminQueuesRow): AdminQueuesResponse {
  return {
    generatedAt: row.generated_at,
    queues: {
      stores: { count: row.stores_count, oldestAt: row.stores_oldest_at },
      offers: { count: row.offers_count, oldestAt: row.offers_oldest_at },
      riderKyc: { count: row.rider_kyc_count, oldestAt: row.rider_kyc_oldest_at },
      refunds: {
        count: row.refunds_count,
        oldestAt: row.refunds_oldest_at,
        staleCount: row.refunds_stale_count,
      },
      returns: { count: row.returns_count, oldestAt: row.returns_oldest_at },
      riderPayouts: {
        count: row.rider_payouts_count,
        oldestAt: row.rider_payouts_oldest_at,
      },
      settlements: { count: row.settlements_count, oldestAt: row.settlements_oldest_at },
      failedDeliveries: {
        count: row.failed_deliveries_count,
        oldestAt: row.failed_deliveries_oldest_at,
      },
      staleReadyOrders: {
        count: row.stale_ready_count,
        oldestAt: row.stale_ready_oldest_at,
        thresholdMinutes: row.stale_ready_threshold_minutes,
      },
      supportIssues: {
        count: row.support_issues_count,
        oldestAt: row.support_issues_oldest_at,
      },
    },
  };
}
