import { Injectable } from '@nestjs/common';
// Value imports: injected classes, decorator metadata (ADR 0002).
import { AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { Errors } from '../../common/errors/app-error.js';
import { NotificationService } from '../../common/notifications/notification.service.js';
import { DbService } from '../../db/db.service.js';
import type {
  ReportOrderIssueBody,
  ReportOrderIssueResponse,
  SupportInfo,
} from '../../openapi/schemas/support.schema.js';
import { isOrderIdShape } from '../orders/orders.rules.js';
import { SupportRepository } from './support.repository.js';
import {
  issueCategoryLabels,
  issueReportDedupeKey,
  normalizeIssueDescription,
} from './support.rules.js';

/** The report outcome: the wire shape, and whether it replayed today's. */
export interface ReportIssueResult {
  report: ReportOrderIssueResponse;
  deduplicated: boolean;
}

/**
 * Support basics (T7.09): the public support read and the
 * customer order-issue flag. Decisions in phase7-notes §9;
 * the short form:
 *
 *   - `GET /app/support` is public (the config precedent) and
 *     publishes only the `support_phone` setting — the one
 *     support contact that exists. No email/hours are invented.
 *   - A report on the caller's own order, any status, writes
 *     ONE `order.report_issue` audit row (entity `support`,
 *     entity id = the order — out of the store audit scope, so
 *     the description stays customer-to-platform) and one
 *     in-app notification to every live admin, in the
 *     customer's transaction. The audit write throws on
 *     failure (`recordOrThrow`): with no ticket table, that
 *     row is the report, and answering success without it
 *     would lose the complaint silently.
 *   - The description lives only in the audit payload. The
 *     notification carries order number + category label
 *     (en/ne pair) and deep-link ids; admins open the audit
 *     trail (`GET /admin/audit?action=order.report_issue`)
 *     for the words. Nothing here logs the description.
 *   - Dedupe: one report per order + category per
 *     Asia/Kathmandu day, judged on the trail under the order
 *     row lock. A repeat replays the original (200,
 *     `deduplicated: true`) and writes nothing — every admin
 *     was already notified once. A different category the
 *     same day, or the same category tomorrow, is a new
 *     report. The notification dedupe key names the same
 *     instance, so even a replayed enqueue cannot double-notify.
 *   - No admins is not the customer's failure: the report
 *     still lands on the trail and in the queue count, and
 *     the next admin hired reads it there.
 */
@Injectable()
export class SupportService {
  constructor(
    private readonly db: DbService,
    private readonly repo: SupportRepository,
    private readonly audit: AuditService,
    private readonly notifications: NotificationService,
  ) {}

  /** `GET /app/support`: the published support phone, or `''`. */
  async supportInfo(): Promise<SupportInfo> {
    return { supportPhone: await this.repo.supportPhone() };
  }

  /** `POST /me/orders/:id/report-issue`: file (or replay) one report. */
  async reportIssue(
    caller: AuthenticatedUser,
    orderId: string,
    body: ReportOrderIssueBody,
    options: { ip?: string | null } = {},
  ): Promise<ReportIssueResult> {
    if (caller.role !== 'customer') throw Errors.forbidden();
    if (!isOrderIdShape(orderId)) throw Errors.notFound('order');
    const description = normalizeIssueDescription(body.description);
    // The schema judged the raw text non-empty; text made only
    // of control characters normalises to nothing, which is
    // the same refusal as an empty description.
    if (description.length === 0) {
      throw Errors.validation([{ field: 'description', rule: 'description_empty' }]);
    }

    return this.db.withTx(caller.id, async (client) => {
      const order = await this.repo.lockOwnedOrder(client, caller.id, orderId);
      if (order === null) throw Errors.notFound('order');

      const existing = await this.repo.findTodaysReport(client, orderId, body.category);
      if (existing !== null) {
        return {
          deduplicated: true,
          report: {
            referenceId: existing.id,
            orderId,
            category: body.category,
            deduplicated: true,
            reportedAt: existing.reported_at,
          },
        };
      }

      const written = await this.audit.recordOrThrow(client, {
        actorUserId: caller.id,
        action: 'order.report_issue',
        entityType: 'support',
        entityId: orderId,
        data: {
          orderId,
          orderNumber: order.order_number,
          storeId: order.store_id,
          category: body.category,
          orderStatus: order.status,
          description,
        },
        ip: options.ip ?? null,
      });

      const labels = issueCategoryLabels(body.category);
      const adminIds = await this.repo.liveAdminIds(client);
      await this.notifications.enqueueMany(
        client,
        adminIds.map((userId) => ({
          userId,
          templateKey: 'orderIssueReported' as const,
          params: {
            orderNumber: order.order_number,
            categoryEn: labels.en,
            categoryNe: labels.ne,
          },
          channels: ['in_app'] as const,
          dedupeKey: issueReportDedupeKey(orderId, body.category, order.kathmandu_day),
          data: { entityType: 'support', entityId: orderId, orderId, storeId: order.store_id },
        })),
      );

      return {
        deduplicated: false,
        report: {
          referenceId: written.id,
          orderId,
          category: body.category,
          deduplicated: false,
          reportedAt: written.createdAt,
        },
      };
    });
  }
}
