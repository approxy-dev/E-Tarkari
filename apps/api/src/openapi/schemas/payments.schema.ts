import { PAYMENT_METHODS, PAYMENT_PURPOSES, PAYMENT_STATUSES } from '@etarkari/shared/enums';
import { registry, z } from '../registry.js';

/**
 * Payment-initiation schemas (T5.02): `POST /me/orders/:id/payments`
 * and `GET /me/orders/:id/payments`.
 *
 * Decisions where the roadmap was silent, recorded in
 * `docs/phase5-notes.md` §2:
 *
 *   - **The amount is never the client's.** The body carries only
 *     `method`; the payment amount is the order's current
 *     `orders.total`, read under the order row lock inside the
 *     initiating transaction — a total the weighing already
 *     adjusted is the total charged.
 *   - **`cod` is in the enum so it can be refused with guidance.**
 *     Cash needs no initiation (the DB writes the paid COD payment
 *     at delivery), so `cod` answers 409 `ORDER_NOT_PAYABLE` with
 *     `reason: cod_needs_no_initiation`, not a shape 422.
 *   - **`wallet` pays now.** Initiating by wallet debits the
 *     ledger and writes the paid payment in the same transaction
 *     (the placement pattern), so a COD order can switch to wallet
 *     any time before delivery. `esewa`/`khalti` go through the
 *     provider port (T5.03): the stub adapters throw
 *     `NOT_IMPLEMENTED`, so initiation answers 501 and rolls back
 *     whole — no pending row, no method switch — until merchant
 *     credentials exist and T11.05 implements them. `redirect` is
 *     the handoff a real adapter fills, never a fabricated
 *     provider URL.
 *   - **`Idempotency-Key` is a required header**, scoped to the
 *     payer by `uq_payment_idempotency` (T5.01): the same key and
 *     the same order+method replays the same payment (200), the
 *     same key for a different order or method is 409
 *     `IDEMPOTENCY_CONFLICT`.
 */

export const InitiatePaymentRequestSchema = registry.register(
  'InitiatePaymentRequest',
  z
    .object({
      method: z.enum(PAYMENT_METHODS).openapi({
        description:
          'How to pay this order. `wallet` debits the wallet ledger ' +
          'and pays immediately; `esewa`/`khalti` start the provider ' +
          'flow (501 `NOT_IMPLEMENTED` until the provider adapters ' +
          'go live); `cod` needs no initiation ' +
          '(cash is recorded at delivery) and is refused with 409 ' +
          '`ORDER_NOT_PAYABLE`. The amount is the order’s current ' +
          'total, read server-side — it is never taken from the client.',
        example: 'esewa',
      }),
    })
    .strict()
    .openapi({
      description:
        'A payment-initiation request: the method only. Send with a ' +
        'required `Idempotency-Key` header.',
      additionalProperties: false,
    }),
);
export type InitiatePaymentRequest = z.infer<typeof InitiatePaymentRequestSchema>;

/**
 * Where the client sends the customer to pay at the provider.
 * The shape is the generic one both providers fit — a URL, plus
 * form fields to POST there when the provider wants a signed form
 * rather than a plain redirect. No provider payload or secret
 * ever rides this object beyond what the provider itself requires
 * the browser to carry. Until the adapters go live (T11.05)
 * online initiation answers 501 instead of a redirect.
 */
export const PaymentRedirectSchema = registry.register(
  'PaymentRedirect',
  z
    .object({
      url: z.string().describe('The provider page the customer pays on.'),
      fields: z
        .record(z.string(), z.string())
        .nullable()
        .describe('Form fields to POST to `url`, or null for a plain GET redirect.'),
    })
    .openapi({
      description: 'The provider handoff for a pending online payment.',
      additionalProperties: false,
    }),
);
export type PaymentRedirect = z.infer<typeof PaymentRedirectSchema>;

/** One payment attempt against an order, as the customer sees it. */
export const OrderPaymentSchema = registry.register(
  'OrderPayment',
  z
    .object({
      id: z.string().uuid(),
      orderId: z.string().uuid(),
      purpose: z
        .enum(PAYMENT_PURPOSES)
        .describe('Always `order` on this surface; `wallet_topup` is the wallet surface (T5.04).'),
      method: z.enum(PAYMENT_METHODS),
      status: z
        .enum(PAYMENT_STATUSES)
        .describe(
          '`pending` awaiting the provider, `paid`, `failed` (including ' +
            'an attempt superseded by a newer initiation), or a refunded state.',
        ),
      amount: z
        .string()
        .describe('The order total at initiation, NPR decimal string — never client-supplied.'),
      provider: z
        .string()
        .nullable()
        .describe('The provider name for `esewa`/`khalti`; null for `wallet`/`cod`.'),
      redirect: PaymentRedirectSchema.nullable().describe(
        'The provider handoff on a fresh online initiation or a ' +
          'reused pending attempt; null for wallet, and null on ' +
          'reads and idempotent replays (it is not stored).',
      ),
      createdAt: z.string().describe('When the attempt was created, ISO 8601 UTC.'),
      paidAt: z
        .string()
        .nullable()
        .describe('When the payment was confirmed paid, ISO 8601 UTC, or null.'),
    })
    .openapi({
      description: 'One payment attempt against an order.',
      additionalProperties: false,
    }),
);
export type OrderPayment = z.infer<typeof OrderPaymentSchema>;

/** Every payment attempt against one order, oldest first. */
export const OrderPaymentsResponseSchema = registry.register(
  'OrderPaymentsResponse',
  z
    .object({
      items: z
        .array(OrderPaymentSchema)
        .describe(
          'All attempts against the order, oldest first — pending, paid, ' +
            'failed and superseded alike, so the client can render the ' +
            'payment history without guessing. `redirect` is null here.',
        ),
    })
    .openapi({
      description: 'The payment attempts against one order.',
      additionalProperties: false,
    }),
);
export type OrderPaymentsResponse = z.infer<typeof OrderPaymentsResponseSchema>;

/**
 * The webhook acknowledgement (T5.03): what a verified, accepted
 * provider callback answers. `duplicate` is the idempotent
 * re-delivery answer — the callback was already judged and
 * nothing changed. The request body is provider-shaped and
 * signature-gated, so it has no schema here beyond the operation
 * description; a real adapter may need a provider-specific ack
 * format, which is on its requirements list.
 */
export const PaymentWebhookAckSchema = registry.register(
  'PaymentWebhookAck',
  z
    .object({
      received: z.literal(true),
      outcome: z
        .enum(['paid', 'failed', 'duplicate'])
        .describe(
          'What the callback did: marked the payment `paid` or ' +
            '`failed`, or `duplicate` — already judged, no change.',
        ),
      paymentId: z.string().uuid().describe('The payment the callback named.'),
    })
    .openapi({
      description: 'A verified provider callback, accepted.',
      additionalProperties: false,
    }),
);
export type PaymentWebhookAck = z.infer<typeof PaymentWebhookAckSchema>;
