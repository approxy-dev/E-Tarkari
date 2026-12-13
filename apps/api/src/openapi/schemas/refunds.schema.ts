import { PAYMENT_METHODS, REFUND_STATUSES } from '@etarkari/shared/enums';
import { registry, z } from '../registry.js';

/**
 * Admin refund schemas (T5.05): the queue, the detail, process
 * and fail under `/admin/refunds`.
 *
 * Decisions where the roadmap was silent, recorded in
 * `docs/phase5-notes.md` §5:
 *
 *   - **There is no `method`/`destination` column on `refunds`.**
 *     Both are derived at read time, the same way processing
 *     routes: `method` is the linked payment's method (where the
 *     money came from), falling back to the order's current
 *     payment method for an unlinked refund; `destination` is
 *     where processing sends the money — `store_credit` for a
 *     store-credit return resolution, `wallet` for a wallet or
 *     COD payment (cash already collected becomes wallet
 *     credit), `provider` for eSewa/Khalti (the adapter returns
 *     it to the original instrument).
 *   - **`ageSeconds` is the queue age**: seconds since the
 *     refund was queued, frozen at `processedAt` once decided,
 *     so a decided row's age stops growing and the pending
 *     queue's oldest-first order is the order admins work it.
 *   - **Failing requires a reason and stores it on the refund**
 *     (the customer sees why on the order detail); the reason
 *     the refund was queued with is preserved in the audit row.
 */

export const AdminRefundListQuerySchema = registry.register(
  'AdminRefundListQuery',
  z
    .object({
      status: z
        .enum(REFUND_STATUSES)
        .optional()
        .openapi({
          description:
            'Only refunds in this status. Omit for every refund; ' +
            '`status=pending` is the processing queue.',
        }),
      cursor: z
        .string()
        .min(1)
        .max(512)
        .optional()
        .openapi({
          description:
            'Opaque keyset cursor from a previous response’s `nextCursor`. ' +
            'Omit for the first page; never construct one.',
        }),
      limit: z.coerce.number().int().optional().openapi({
        description: 'Page size, default 20, clamped to 1–100.',
        example: 20,
      }),
    })
    .strict()
    .openapi({
      description:
        'Admin refund list query. Pages are oldest first (`createdAt`, then ' +
        '`id`) — the queue is worked front to back, so the refund waiting ' +
        'longest is always first.',
      additionalProperties: false,
    }),
);
export type AdminRefundListQuery = z.infer<typeof AdminRefundListQuerySchema>;

/** The customer a refund belongs to, as an admin reviewing it sees them. */
export const AdminRefundCustomerSchema = registry.register(
  'AdminRefundCustomer',
  z
    .object({
      id: z.string().uuid(),
      fullName: z.string(),
      phone: z.string().describe('E.164. Shown to admins so they can reach the customer.'),
    })
    .openapi({ description: 'The refund’s customer.', additionalProperties: false }),
);
export type AdminRefundCustomer = z.infer<typeof AdminRefundCustomerSchema>;

/** One refund as an admin sees it: the queue row and the detail are the same shape. */
export const AdminRefundSchema = registry.register(
  'AdminRefund',
  z
    .object({
      id: z.string().uuid(),
      orderId: z.string().uuid(),
      orderNumber: z.string().describe('The human order number, as a decimal string.'),
      storeId: z.string().uuid(),
      customer: AdminRefundCustomerSchema,
      paymentId: z
        .string()
        .uuid()
        .nullable()
        .describe(
          'The captured payment this refund returns money from, or null when ' +
            'no single paid payment covers it (paid in parts).',
        ),
      returnRequestId: z
        .string()
        .uuid()
        .nullable()
        .describe('The return this refund settles, or null for a weight/cancellation refund.'),
      method: z
        .enum(PAYMENT_METHODS)
        .describe(
          'The original payment method: the linked payment’s method, or the ' +
            'order’s payment method when the refund is unlinked.',
        ),
      destination: z
        .enum(['wallet', 'store_credit', 'provider'])
        .describe(
          'Where processing sends the money: `wallet` credit (wallet and ' +
            'COD payments — collected cash becomes wallet credit), ' +
            '`store_credit` (a store-credit return resolution), or back ' +
            'through the `provider` to the original instrument.',
        ),
      amount: z.string().describe('Refund amount, NPR decimal string.'),
      status: z
        .enum(REFUND_STATUSES)
        .describe('`pending` in the queue, then terminal `processed` or `failed`.'),
      reason: z
        .string()
        .nullable()
        .describe(
          'Why the refund exists, as queued (e.g. "weight adjustment", ' +
            '"order cancelled"); after a fail, why it was failed.',
        ),
      providerRef: z
        .string()
        .nullable()
        .describe('The provider’s refund reference once a provider refund is issued, or null.'),
      processedBy: z
        .string()
        .uuid()
        .nullable()
        .describe('The admin who processed or failed the refund, or null while pending.'),
      createdAt: z.string().describe('When the refund was queued, ISO 8601 UTC.'),
      processedAt: z
        .string()
        .nullable()
        .describe('When the refund was processed or failed, ISO 8601 UTC, or null while pending.'),
      ageSeconds: z
        .number()
        .int()
        .describe(
          'Seconds the refund has waited: `createdAt` to now while pending, ' +
            'frozen at `processedAt` once decided.',
        ),
    })
    .openapi({
      description: 'One refund in the admin queue.',
      additionalProperties: false,
    }),
);
export type AdminRefund = z.infer<typeof AdminRefundSchema>;

export const AdminRefundListResponseSchema = registry.register(
  'AdminRefundListResponse',
  z
    .object({
      items: z.array(AdminRefundSchema),
      nextCursor: z
        .string()
        .nullable()
        .describe('Cursor for the next page, or null on the last page.'),
    })
    .openapi({
      description: 'One keyset page of refunds, oldest first.',
      additionalProperties: false,
    }),
);
export type AdminRefundListResponse = z.infer<typeof AdminRefundListResponseSchema>;

export const FailRefundBodySchema = registry.register(
  'FailRefundBody',
  z
    .object({
      reason: z
        .string()
        .trim()
        .min(1)
        .max(500)
        .openapi({
          description:
            'Why the refund cannot be paid. Stored on the refund — the ' +
            'customer sees it on the order detail — and in the audit log, ' +
            'so it must not contain secrets.',
        }),
    })
    .strict()
    .openapi({
      description: 'Fail a pending refund. Terminal: a failed refund cannot be processed.',
      additionalProperties: false,
    }),
);
export type FailRefundBody = z.infer<typeof FailRefundBodySchema>;
