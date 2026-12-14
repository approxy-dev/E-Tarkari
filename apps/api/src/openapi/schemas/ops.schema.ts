import { registry, z } from '../registry.js';

/**
 * Ops summary schema (T11.07): `GET /admin/ops/summary`.
 *
 * The one-screen dashboard: today (Asia/Kathmandu) orders /
 * payments / dispatch, the live alert signals, readiness, and
 * this process's alert/job state. Definitions reuse the surfaces
 * that already judge them (reports GMV, T5.09 stale refunds,
 * T6.10 stale-ready, admin queue predicates) — see
 * `observability/ops-summary.service.ts`. Counts and money
 * totals only: no PII, ids, webhook URLs or DSNs.
 */

const count = (description: string) => z.number().int().min(0).describe(description);
const money = (description: string) =>
  z
    .string()
    .regex(/^-?\d+\.\d{2}$/)
    .describe(description);

export const AdminOpsSummarySchema = registry.register(
  'AdminOpsSummary',
  z
    .object({
      generatedAt: z.string().describe('Snapshot instant, ISO 8601 UTC.'),
      timezone: z.string().describe('Day boundary timezone (Asia/Kathmandu).'),
      date: z.string().describe('The Kathmandu calendar day `today` aggregates.'),
      today: z
        .object({
          ordersPlaced: count('Orders placed today.'),
          ordersDelivered: count('Orders delivered today (whenever placed).'),
          ordersCancelled: count('Orders cancelled/rejected today.'),
          gmv: money(
            'Delivered merchandise value today (settlement gross, the reports definition), NPR decimal string.',
          ),
          paymentsPaid: z.object({
            count: count('Payments reaching a paid state today (by paid_at).'),
            amount: money('Their total amount, NPR decimal string.'),
          }),
          refundsProcessed: z.object({
            count: count('Refunds processed today (by processed_at).'),
            amount: money('Their total amount, NPR decimal string.'),
          }),
          dispatch: z.object({
            offers: count('Rider offers made today.'),
            accepted: count('Offers accepted today (by responded_at).'),
            ridersOnline: count('Riders online now.'),
            ridersBusy: count('Riders busy now.'),
            staleReadyOrders: count('Ready orders past the stale threshold with no rider, now.'),
          }),
        })
        .openapi({ additionalProperties: false }),
      signals: z
        .object({
          driftedProducts: count('Products disagreeing with the inventory ledger; healthy is 0.'),
          stalePendingRefunds: count('Refunds pending over 48 hours.'),
          lowStockProducts: count('Products at or under their low-stock threshold.'),
          staleReadyOrders: count('Ready orders past the stale threshold with no rider.'),
          queueDepths: z
            .record(z.string(), count('Items waiting in this queue.'))
            .describe(
              'Back-office queue depths by name (refundsPending, returnsRequested, ' +
                'riderPayoutsRequested, settlementsPending, notificationsPendingOld, ' +
                'notificationsFailed24h).',
            ),
        })
        .openapi({ additionalProperties: false }),
      readiness: z
        .object({
          database: z.enum(['up', 'down']),
          redis: z.enum(['up', 'down', 'not_configured']),
        })
        .openapi({ additionalProperties: false }),
      alerts: z
        .object({
          webhookConfigured: z
            .boolean()
            .describe('True when ALERT_WEBHOOK_URL routes alerts; false = log fallback only.'),
          cooldownMinutes: z.number().int().describe('Per-alert re-fire suppression window.'),
          sentryEnabled: z.boolean().describe('True when SENTRY_DSN error reporting is on.'),
          evaluatedInThisProcess: z
            .boolean()
            .describe(
              'Alert dispatch state lives on the RUN_JOBS instance; false means this ' +
                'process has not evaluated (split api/worker deployment) and active/lastFired ' +
                'describe this process only, while signals are always live.',
            ),
          lastEvaluatedAt: z.string().nullable(),
          active: z.array(
            z.object({
              key: z.string(),
              severity: z.enum(['critical', 'warning']),
              title: z.string(),
            }),
          ),
          lastFired: z.array(
            z.object({
              key: z.string(),
              severity: z.enum(['critical', 'warning']),
              title: z.string(),
              firedAt: z.string(),
              delivery: z.enum(['webhook', 'log', 'suppressed-cooldown', 'webhook-failed-logged']),
            }),
          ),
        })
        .openapi({ additionalProperties: false }),
      jobs: z
        .array(
          z.object({
            job: z.string(),
            lastSuccessAt: z.string().nullable(),
            lastFailureAt: z.string().nullable(),
            consecutiveFailures: z.number().int().min(0),
          }),
        )
        .describe(
          'Maintenance-job health recorded in this process (empty on an instance ' +
            'that does not run jobs).',
        ),
    })
    .openapi({
      description: 'Ops dashboard summary: today, live signals, readiness, alert and job state.',
      additionalProperties: false,
    }),
);
export type AdminOpsSummary = z.infer<typeof AdminOpsSummarySchema>;
