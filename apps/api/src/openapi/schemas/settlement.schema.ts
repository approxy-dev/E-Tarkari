import { PAYMENT_METHODS, PAYMENT_STATUSES, SETTLEMENT_STATUSES } from '@etarkari/shared/enums';
import { DATE_STRING, isCalendarDate } from '../../modules/batches/batch-rules.js';
import {
  MAX_SETTLEMENT_ORDERS,
  MAX_SETTLEMENT_PERIOD_DAYS,
  settlementPeriodDays,
} from '../../modules/settlements/settlement.rules.js';
import { registry, z } from '../registry.js';

/**
 * Store-settlement schemas (T6.09), recorded in
 * `docs/phase6-notes.md` §9.
 *
 * Decisions where the roadmap was silent:
 *
 *   - **All money is a decimal string** (roadmap §3 rule 10),
 *     signed where the fact is signed: `adjustment`,
 *     `deliveryMargin` and `netAfterRefundsAmount` may go
 *     negative; gross/commission/refund never do. The store's
 *     money excludes the delivery fee (the view's own rule):
 *     `storeNetAmount = grossAmount - commissionAmount`, and the
 *     delivery columns ride along so the admin sees the whole
 *     order economics, not because the store is owed them.
 *   - **The period is required and binding.** `periodStart` /
 *     `periodEnd` are Asia/Kathmandu calendar dates, at most 366
 *     days, not in the future, and every settled order must have
 *     been delivered inside the period — the label cannot lie
 *     about what the batch contains.
 *   - **`refundAmount` defaults to the processed refunds** of the
 *     selected orders when omitted; an explicit value overrides
 *     (a platform-funded refund is the admin's call to make).
 *     Either way the final `netAmount` may not go negative:
 *     there is no carry-forward ledger to owe against.
 *   - **The idempotency key rides in the body**, scoped to the
 *     store (the T6.08 rider-payout pattern): a replay answers
 *     200 with the settlement the key created, the same key with
 *     a different payload is 409 `IDEMPOTENCY_CONFLICT`.
 *   - **A failed settlement releases its orders** (0015): they
 *     return to the candidates list and can be re-settled; the
 *     failed batch keeps its items as history, each stamped
 *     `releasedAt`, and its `failureReason` is shown to the store.
 *   - **Financial visibility is owner + manager.** Plain staff
 *     answer 403 on the store reads (they know the store exists);
 *     another store's people answer the ownership 404.
 */

const moneyStringSchema = (description: string) =>
  z.string().openapi({ description, example: '387.00' });

const cursorQuerySchema = z
  .string()
  .min(1)
  .max(512)
  .optional()
  .openapi({
    description:
      'Opaque keyset cursor from a previous response’s `nextCursor`. ' +
      'Omit for the first page; never construct one.',
  });

const limitQuerySchema = z.coerce.number().int().optional().openapi({
  description: 'Page size, default 20, clamped to 1–100.',
  example: 20,
});

const periodDateSchema = (description: string) =>
  z
    .string()
    .regex(DATE_STRING)
    .refine(isCalendarDate, 'must be a real calendar date')
    .openapi({ description, example: '2026-12-01' });

/** Period sanity shared by the candidates query and the create body. */
function refinePeriod(
  period: { periodStart?: string; periodEnd?: string },
  ctx: z.RefinementCtx,
): void {
  if (period.periodStart === undefined || period.periodEnd === undefined) return;
  const days = settlementPeriodDays(period.periodStart, period.periodEnd);
  if (days < 1) {
    ctx.addIssue({
      code: 'custom',
      path: ['periodStart'],
      params: { rule: 'period_inverted' },
    });
  } else if (days > MAX_SETTLEMENT_PERIOD_DAYS) {
    ctx.addIssue({
      code: 'custom',
      path: ['periodEnd'],
      params: { rule: 'period_too_long' },
    });
  }
}

export const SettlementCandidateSchema = registry.register(
  'SettlementCandidate',
  z
    .object({
      orderId: z.string().uuid().describe('The delivered, unsettled order.'),
      orderNumber: z.string().describe('The order’s human number.'),
      deliveredAt: z.string().describe('ISO 8601 delivery time.'),
      paymentMethod: z.enum(PAYMENT_METHODS),
      paymentStatus: z.enum(PAYMENT_STATUSES),
      grossAmount: moneyStringSchema(
        'What the store is owed before commission (goods + packaging, ' +
          'minus any store-funded discount). Excludes the delivery fee.',
      ),
      commissionAmount: moneyStringSchema('Platform commission snapshotted at delivery.'),
      storeNetAmount: moneyStringSchema('grossAmount - commissionAmount.'),
      customerTotal: moneyStringSchema('What the customer paid in total, delivery included.'),
      deliveryFee: moneyStringSchema('The gross delivery fee charged.'),
      deliveryDiscount: moneyStringSchema('Delivery-fee discount (free-delivery promo).'),
      riderFee: moneyStringSchema('What the rider earned from the delivery fee.'),
      deliveryMargin: moneyStringSchema(
        'deliveryFee - deliveryDiscount - riderFee: the platform’s ' +
          'delivery margin. Signed; a free-delivery promo can make it negative.',
      ),
      refundedAmount: moneyStringSchema(
        'Processed refunds against this order so far. Deducted by ' +
          'default when the order is settled.',
      ),
      pendingRefundAmount: moneyStringSchema(
        'Refunds still pending against this order — not deducted ' +
          'until processed; settle after they decide, or override ' +
          '`refundAmount` knowingly.',
      ),
      netAfterRefundsAmount: moneyStringSchema(
        'storeNetAmount - refundedAmount. Signed: a refund larger ' +
          'than the store net (it can cover the delivery fee too) ' +
          'goes negative.',
      ),
    })
    .openapi({
      description:
        'One delivered order not yet settled, with the full money ' +
        'breakdown (`v_order_settlement` plus its refunds).',
      additionalProperties: false,
    }),
);
export type SettlementCandidate = z.infer<typeof SettlementCandidateSchema>;

export const SettlementCandidatesSummarySchema = registry.register(
  'SettlementCandidatesSummary',
  z
    .object({
      orderCount: z.number().int().describe('Candidates matching the filter, all pages.'),
      grossAmount: moneyStringSchema('Sum of candidate gross amounts.'),
      commissionAmount: moneyStringSchema('Sum of candidate commission amounts.'),
      storeNetAmount: moneyStringSchema('Sum of candidate store net amounts.'),
      refundedAmount: moneyStringSchema('Sum of processed refunds on the candidates.'),
      netAfterRefundsAmount: moneyStringSchema(
        'storeNetAmount - refundedAmount over the whole filter. Signed.',
      ),
    })
    .openapi({
      description: 'Totals over every candidate matching the filter, not just this page.',
      additionalProperties: false,
    }),
);
export type SettlementCandidatesSummary = z.infer<typeof SettlementCandidatesSummarySchema>;

export const SettlementCandidatesQuerySchema = registry.register(
  'SettlementCandidatesQuery',
  z
    .object({
      storeId: z.string().uuid().openapi({ description: 'The store to settle.' }),
      periodStart: periodDateSchema(
        'Only orders delivered on/after this Asia/Kathmandu date. ' +
          'Send both period bounds or neither.',
      ).optional(),
      periodEnd: periodDateSchema(
        'Only orders delivered on/before this Asia/Kathmandu date, inclusive.',
      ).optional(),
      cursor: cursorQuerySchema,
      limit: limitQuerySchema,
    })
    .strict()
    .superRefine((query, ctx) => {
      if ((query.periodStart === undefined) !== (query.periodEnd === undefined)) {
        ctx.addIssue({
          code: 'custom',
          path: [query.periodStart === undefined ? 'periodStart' : 'periodEnd'],
          params: { rule: 'period_incomplete' },
        });
        return;
      }
      refinePeriod(query, ctx);
    })
    .openapi({
      description:
        'Settlement candidates query. Pages are oldest delivery ' +
        'first (`deliveredAt`, then `orderId`) — settle the oldest ' +
        'money first.',
      additionalProperties: false,
    }),
);
export type SettlementCandidatesQuery = z.infer<typeof SettlementCandidatesQuerySchema>;

export const SettlementCandidatesResponseSchema = registry.register(
  'SettlementCandidatesResponse',
  z
    .object({
      items: z.array(SettlementCandidateSchema),
      nextCursor: z
        .string()
        .nullable()
        .describe('Cursor for the next page, or null on the last page.'),
      summary: SettlementCandidatesSummarySchema,
    })
    .openapi({
      description: 'One keyset page of candidates plus whole-filter totals.',
      additionalProperties: false,
    }),
);
export type SettlementCandidatesResponse = z.infer<typeof SettlementCandidatesResponseSchema>;

const unsignedMoneyBodySchema = (description: string) =>
  z
    .string()
    .trim()
    .superRefine((value, ctx) => {
      if (!/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(value)) {
        ctx.addIssue({ code: 'custom', params: { rule: 'money_format' } });
      }
    })
    .openapi({ description, example: '50.00' });

const signedMoneyBodySchema = (description: string) =>
  z
    .string()
    .trim()
    .superRefine((value, ctx) => {
      if (!/^-?(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(value)) {
        ctx.addIssue({ code: 'custom', params: { rule: 'money_format' } });
      }
    })
    .openapi({ description, example: '-25.00' });

export const CreateSettlementBodySchema = registry.register(
  'CreateSettlementBody',
  z
    .object({
      storeId: z.string().uuid().openapi({ description: 'The store being settled.' }),
      orderIds: z
        .array(z.string().uuid())
        .min(1)
        .max(MAX_SETTLEMENT_ORDERS)
        .openapi({
          description:
            `The delivered, unsettled orders of this store to batch ` +
            `(1–${MAX_SETTLEMENT_ORDERS}, no duplicates). The whole ` +
            'batch is refused if any order is another store’s, not ' +
            'delivered, outside the period (422) or already settled ' +
            '(409 `SETTLEMENT_CONFLICT`, params name the orders).',
        }),
      periodStart: periodDateSchema('First day of the settlement period (Asia/Kathmandu).'),
      periodEnd: periodDateSchema(
        'Last day of the settlement period (Asia/Kathmandu), inclusive, ' +
          'not in the future. Every order must have been delivered ' +
          'inside the period.',
      ),
      refundAmount: unsignedMoneyBodySchema(
        'Refund deduction for the batch, decimal string NPR, at ' +
          'least zero. Omit to deduct the selected orders’ ' +
          'processed refunds; send an explicit value to override.',
      ).optional(),
      adjustment: signedMoneyBodySchema(
        'Manual adjustment, signed decimal string NPR (positive ' +
          'adds, negative deducts), at most the batch gross in ' +
          'magnitude. The final net may not go negative.',
      ).optional(),
      note: z
        .string()
        .trim()
        .min(1)
        .max(500)
        .optional()
        .openapi({ description: 'Admin note on the batch, shown to the store.' }),
      idempotencyKey: z
        .string()
        .regex(/^[A-Za-z0-9._~-]{8,100}$/, 'idempotency key shape')
        .openapi({
          description:
            'Client-minted key scoped to the store (a UUID fits). A ' +
            'replay with the same payload answers 200 with the ' +
            'original settlement; the same key with a different ' +
            'payload is 409 `IDEMPOTENCY_CONFLICT`.',
        }),
    })
    .strict()
    .superRefine((body, ctx) => {
      refinePeriod(body, ctx);
      if (new Set(body.orderIds).size !== body.orderIds.length) {
        ctx.addIssue({
          code: 'custom',
          path: ['orderIds'],
          params: { rule: 'duplicate_order_ids' },
        });
      }
    })
    .openapi({
      description:
        'Create a settlement batch: the DB copies each order’s ' +
        'snapshot into an item and derives the header totals ' +
        '(net = gross - commission - refund + adjustment). First ' +
        'request answers 201, an idempotent replay 200.',
      additionalProperties: false,
    }),
);
export type CreateSettlementBody = z.infer<typeof CreateSettlementBodySchema>;

export const SettlementSchema = registry.register(
  'Settlement',
  z
    .object({
      id: z.string().uuid(),
      storeId: z.string().uuid(),
      store: z
        .object({
          id: z.string().uuid(),
          nameEn: z.string(),
          nameNe: z.string(),
          slug: z.string(),
        })
        .openapi({ description: 'Whose settlement this is.', additionalProperties: false }),
      periodStart: z
        .string()
        .nullable()
        .describe('Settlement period start, `YYYY-MM-DD`; null on legacy/ops rows.'),
      periodEnd: z.string().nullable().describe('Settlement period end, `YYYY-MM-DD`.'),
      grossAmount: moneyStringSchema('Sum of item gross amounts (DB-derived).'),
      commissionAmount: moneyStringSchema('Sum of item commission amounts (DB-derived).'),
      refundAmount: moneyStringSchema('Refund deduction applied to the batch.'),
      adjustment: moneyStringSchema('Manual adjustment; signed.'),
      netAmount: moneyStringSchema(
        'grossAmount - commissionAmount - refundAmount + adjustment (DB-derived).',
      ),
      status: z.enum(SETTLEMENT_STATUSES),
      reference: z
        .string()
        .nullable()
        .describe('The payment reference an admin recorded when processing, when given.'),
      note: z.string().nullable().describe('The admin create note, when one was recorded.'),
      failureReason: z
        .string()
        .nullable()
        .describe('Why the batch failed, shown to the store; null unless `failed`.'),
      ordersCount: z
        .number()
        .int()
        .describe(
          'Orders in the batch. A failed batch keeps its count — ' +
            'the items are history, released for re-settlement.',
        ),
      createdAt: z.string().describe('ISO 8601 creation time.'),
      processedAt: z.string().nullable().describe('ISO 8601 decision time, once paid or failed.'),
    })
    .openapi({
      description: 'One store settlement batch.',
      additionalProperties: false,
    }),
);
export type Settlement = z.infer<typeof SettlementSchema>;

export const SettlementItemSchema = registry.register(
  'SettlementItem',
  z
    .object({
      id: z.string().uuid(),
      orderId: z.string().uuid(),
      orderNumber: z.string().describe('The order’s human number.'),
      deliveredAt: z.string().nullable().describe('ISO 8601 delivery time of the order.'),
      grossAmount: moneyStringSchema('The order snapshot gross copied at batch creation.'),
      commissionAmount: moneyStringSchema('The order snapshot commission.'),
      netAmount: moneyStringSchema('grossAmount - commissionAmount.'),
      releasedAt: z
        .string()
        .nullable()
        .describe(
          'When a failed batch released this order for ' +
            're-settlement; null while the batch holds it.',
        ),
    })
    .openapi({
      description: 'One order inside a settlement batch, snapshot amounts.',
      additionalProperties: false,
    }),
);
export type SettlementItem = z.infer<typeof SettlementItemSchema>;

export const SettlementDetailSchema = registry.register(
  'SettlementDetail',
  SettlementSchema.extend({
    items: z.array(SettlementItemSchema).describe('The batched orders, oldest delivery first.'),
  }).openapi({
    description: 'One settlement with its orders.',
    additionalProperties: false,
  }),
);
export type SettlementDetail = z.infer<typeof SettlementDetailSchema>;

export const AdminSettlementListQuerySchema = registry.register(
  'AdminSettlementListQuery',
  z
    .object({
      status: z
        .enum(SETTLEMENT_STATUSES)
        .optional()
        .openapi({
          description:
            'Only settlements in this status. Omit for every ' +
            'settlement; `status=pending` is the process queue.',
        }),
      storeId: z.string().uuid().optional().openapi({ description: 'Only this store’s.' }),
      cursor: cursorQuerySchema,
      limit: limitQuerySchema,
    })
    .strict()
    .openapi({
      description:
        'Admin settlement list query. Pages are oldest first ' +
        '(`createdAt`, then `id`) — a queue is worked front to back.',
      additionalProperties: false,
    }),
);
export type AdminSettlementListQuery = z.infer<typeof AdminSettlementListQuerySchema>;

export const SettlementListResponseSchema = registry.register(
  'SettlementListResponse',
  z
    .object({
      items: z.array(SettlementSchema),
      nextCursor: z
        .string()
        .nullable()
        .describe('Cursor for the next page, or null on the last page.'),
    })
    .openapi({
      description: 'One keyset page of settlements.',
      additionalProperties: false,
    }),
);
export type SettlementListResponse = z.infer<typeof SettlementListResponseSchema>;

export const StoreSettlementListQuerySchema = registry.register(
  'StoreSettlementListQuery',
  z
    .object({
      status: z
        .enum(SETTLEMENT_STATUSES)
        .optional()
        .openapi({ description: 'Only settlements in this status.' }),
      cursor: cursorQuerySchema,
      limit: limitQuerySchema,
    })
    .strict()
    .openapi({
      description:
        'Store settlement list query. Pages are newest first ' +
        '(`createdAt`, then `id`). Owner and manager only; plain ' +
        'staff answer 403.',
      additionalProperties: false,
    }),
);
export type StoreSettlementListQuery = z.infer<typeof StoreSettlementListQuerySchema>;

export const ProcessSettlementBodySchema = registry.register(
  'ProcessSettlementBody',
  z
    .object({
      reference: z
        .string()
        .trim()
        .min(1)
        .max(100)
        .optional()
        .openapi({
          description:
            'The bank/wallet transaction reference for the payment, ' +
            'recorded on the settlement and shown to the store.',
        }),
    })
    .strict()
    .openapi({
      description:
        'Mark a `pending`/`processing` settlement `paid`. A paid ' +
        'settlement is immutable and a failed one is final: ' +
        'deciding either is 409 `SETTLEMENT_STATUS_CONFLICT`. The ' +
        'body may be empty.',
      additionalProperties: false,
    }),
);
export type ProcessSettlementBody = z.infer<typeof ProcessSettlementBodySchema>;

export const FailSettlementBodySchema = registry.register(
  'FailSettlementBody',
  z
    .object({
      reason: z
        .string()
        .trim()
        .min(1)
        .max(500)
        .openapi({
          description:
            'Why the batch failed. Stored on the settlement and ' +
            'shown to the store; must not contain secrets.',
        }),
    })
    .strict()
    .openapi({
      description:
        'Fail a `pending`/`processing` settlement: its orders are ' +
        'released back to the candidates list for re-settlement, ' +
        'and the batch remains as history with its reason. ' +
        'Failing a paid/failed settlement is 409 ' +
        '`SETTLEMENT_STATUS_CONFLICT`.',
      additionalProperties: false,
    }),
);
export type FailSettlementBody = z.infer<typeof FailSettlementBodySchema>;
