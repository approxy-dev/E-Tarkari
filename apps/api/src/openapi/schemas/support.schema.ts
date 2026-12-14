import { ORDER_ISSUE_CATEGORIES } from '@etarkari/shared/constants';
import { MAX_ISSUE_DESCRIPTION_LENGTH } from '../../modules/support/support.rules.js';
import { registry, z } from '../registry.js';

/**
 * Support schemas (T7.09): public `GET /app/support` and the
 * customer order-issue flag `POST /me/orders/:id/report-issue`.
 *
 * Decisions where the roadmap was silent (phase7-notes §9):
 *
 *   - The support read is public, like `GET /app/config`: a
 *     customer who cannot sign in is exactly who needs the
 *     number. It publishes the `support_phone` setting and
 *     nothing else — no support email/hours setting exists, and
 *     unconfigured contact data is never invented.
 *   - A report is allowed on the caller's order in ANY status
 *     (in-flight, delivered, cancelled, rejected): a payment
 *     dispute follows a cancellation, a rider complaint follows
 *     delivery, a late-delivery flag is only useful in flight.
 *     The flag is not a lifecycle transition and gates nothing.
 *   - One report per order + category per Asia/Kathmandu day.
 *     A repeat the same day is an idempotent replay (200, the
 *     original reference, `deduplicated: true`), not a second
 *     notification to every admin; the repeat's description is
 *     discarded, so the client should say "already reported
 *     today — call support to add detail".
 *   - The description is stored only in the admin audit trail
 *     (the report's durable record; there is no ticket table in
 *     the pilot) and is never logged or pushed. It is still
 *     free text a human typed: clients should warn against
 *     passwords, delivery codes and identity numbers.
 */

export const SupportInfoSchema = registry.register(
  'SupportInfo',
  z
    .object({
      supportPhone: z
        .string()
        .describe(
          'Published support number (E.164) from the `support_phone` ' +
            'platform setting, or "" when none is configured — clients ' +
            'hide the call action then. The same value `GET /app/config` ' +
            'publishes.',
        ),
    })
    .openapi({
      description: 'How to reach support, readable before authenticating.',
      additionalProperties: false,
    }),
);
export type SupportInfo = z.infer<typeof SupportInfoSchema>;

export const ReportOrderIssueBodySchema = registry.register(
  'ReportOrderIssueBody',
  z
    .object({
      category: z.enum(ORDER_ISSUE_CATEGORIES).openapi({
        description:
          'What went wrong. Labels are the shared ' +
          '`support.issueCategory.*` strings (en+ne); the value is ' +
          'stored on the report and shown to admins in their language.',
        example: 'missing_items',
      }),
      description: z
        .string()
        .trim()
        .min(1)
        .max(MAX_ISSUE_DESCRIPTION_LENGTH)
        .openapi({
          description:
            'What happened, in the customer’s words (1–' +
            `${MAX_ISSUE_DESCRIPTION_LENGTH} characters). Stored in the ` +
            'admin audit trail for support to read; never logged, never ' +
            'pushed. Warn the customer not to include passwords, ' +
            'delivery codes or identity numbers.',
          example: 'The spinach bunch was missing from the bag.',
        }),
    })
    .strict()
    .openapi({
      description: 'One issue report on one of the caller’s orders.',
      additionalProperties: false,
    }),
);
export type ReportOrderIssueBody = z.infer<typeof ReportOrderIssueBodySchema>;

export const ReportOrderIssueResponseSchema = registry.register(
  'ReportOrderIssueResponse',
  z
    .object({
      referenceId: z
        .string()
        .describe(
          'The report’s reference id — quote it to support. It is the ' +
            'audit-row id of the durable record admins read.',
        ),
      orderId: z.string().uuid().describe('The order the report is about.'),
      category: z.enum(ORDER_ISSUE_CATEGORIES).describe('The category as filed.'),
      deduplicated: z
        .boolean()
        .describe(
          'True when this order + category was already reported today ' +
            '(Asia/Kathmandu): nothing new was written, `referenceId` ' +
            'and `reportedAt` are the original report’s, and the ' +
            'description just sent was discarded.',
        ),
      reportedAt: z.string().describe('When the (original) report was filed, ISO 8601 UTC.'),
    })
    .openapi({
      description: 'The filed (or deduplicated) order issue report.',
      additionalProperties: false,
    }),
);
export type ReportOrderIssueResponse = z.infer<typeof ReportOrderIssueResponseSchema>;
