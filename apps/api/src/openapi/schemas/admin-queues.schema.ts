import { registry, z } from '../registry.js';

/**
 * Approval-queue summary schemas (T7.04): `GET /admin/queues`.
 *
 * One snapshot of every back-office work queue: how many items
 * wait and since when the oldest has waited (`oldestAt`, null
 * when the queue is empty), so the console can badge and triage
 * without ten list calls. Counts and timestamps only — no PII,
 * no ids, no amounts.
 *
 * Each count is defined to match its underlying list's queue
 * filter exactly (see `admin-queues.rules.ts` for the table);
 * the two operational queues without an admin list
 * (`failedDeliveries`, `staleReadyOrders`) use the definitions
 * their existing surfaces already judge by — the confirm route's
 * precondition and the stale-ready job's candidate rule.
 */

const queueSummary = (description: string) =>
  z
    .object({
      count: z.number().int().min(0).describe('Items waiting in this queue.'),
      oldestAt: z
        .string()
        .nullable()
        .describe(
          'When the oldest waiting item entered the queue, ISO 8601 UTC; ' +
            'null when the queue is empty. Age is `generatedAt - oldestAt`.',
        ),
    })
    .openapi({ description, additionalProperties: false });

export const AdminQueueSummarySchema = registry.register(
  'AdminQueueSummary',
  queueSummary('One queue: how many wait, and since when the oldest has waited.'),
);
export type AdminQueueSummary = z.infer<typeof AdminQueueSummarySchema>;

export const AdminRefundQueueSummarySchema = registry.register(
  'AdminRefundQueueSummary',
  queueSummary('Pending refunds, with the stale subset called out.').extend({
    staleCount: z
      .number()
      .int()
      .min(0)
      .describe(
        'Pending refunds queued more than 48 hours ago — the subset that ' +
          'has breached the processing expectation and triages first.',
      ),
  }),
);
export type AdminRefundQueueSummary = z.infer<typeof AdminRefundQueueSummarySchema>;

export const AdminStaleReadyQueueSummarySchema = registry.register(
  'AdminStaleReadyQueueSummary',
  queueSummary('Ready orders waiting past the stale-ready threshold with no rider.').extend({
    thresholdMinutes: z
      .number()
      .int()
      .describe(
        'The `stale_ready_order_alert_minutes` threshold in force for this ' +
          'snapshot (the stored setting, or the seeded default when it is ' +
          'absent or malformed — the stale-ready job’s rule).',
      ),
  }),
);
export type AdminStaleReadyQueueSummary = z.infer<typeof AdminStaleReadyQueueSummarySchema>;

export const AdminQueuesResponseSchema = registry.register(
  'AdminQueuesResponse',
  z
    .object({
      generatedAt: z
        .string()
        .describe(
          'The snapshot instant, ISO 8601 UTC. Every count was read in one ' +
            'statement, so the queues describe the same moment.',
        ),
      queues: z
        .object({
          stores: AdminQueueSummarySchema.describe(
            'Stores awaiting approval (`GET /admin/stores?status=pending`).',
          ),
          offers: AdminQueueSummarySchema.describe(
            'Offers awaiting approval (`GET /admin/offers?approval=pending`).',
          ),
          riderKyc: AdminQueueSummarySchema.describe(
            'Riders awaiting KYC review (`GET /admin/riders?kycStatus=pending`).',
          ),
          refunds: AdminRefundQueueSummarySchema.describe(
            'Refunds awaiting processing (`GET /admin/refunds?status=pending`).',
          ),
          returns: AdminQueueSummarySchema.describe(
            'Return claims awaiting review (`GET /admin/returns?status=requested`).',
          ),
          riderPayouts: AdminQueueSummarySchema.describe(
            'Rider payouts awaiting processing ' + '(`GET /admin/rider-payouts?status=requested`).',
          ),
          settlements: AdminQueueSummarySchema.describe(
            'Store settlements awaiting processing ' + '(`GET /admin/settlements?status=pending`).',
          ),
          failedDeliveries: AdminQueueSummarySchema.describe(
            'Picked-up orders with a rider failed-delivery report awaiting ' +
              'store/admin confirmation (no admin list; confirmed per store).',
          ),
          staleReadyOrders: AdminStaleReadyQueueSummarySchema.describe(
            'Orders ready past the stale threshold with no rider assigned ' +
              '(no admin list; rescued by manual assign).',
          ),
          supportIssues: AdminQueueSummarySchema.describe(
            'Customer order-issue reports filed today (Asia/Kathmandu; ' +
              'T7.09). There is no ticket table or resolved state in the ' +
              'pilot, so the queue is today’s intake, not an open count: ' +
              'drill down with `GET /admin/audit?action=order.report_issue`, ' +
              'and each admin’s unread inbox holds their persistent copy.',
          ),
        })
        .openapi({ description: 'Every back-office queue, by name.', additionalProperties: false }),
    })
    .openapi({
      description: 'The approval-queue summary: one snapshot, counts and oldest waits only.',
      additionalProperties: false,
    }),
);
export type AdminQueuesResponse = z.infer<typeof AdminQueuesResponseSchema>;
