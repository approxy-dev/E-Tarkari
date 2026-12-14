import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import { z } from '../registry.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  InitiatePaymentRequestSchema,
  OrderPaymentSchema,
  OrderPaymentsResponseSchema,
  PaymentWebhookAckSchema,
} from '../schemas/payments.schema.js';
import {
  WalletQuerySchema,
  WalletResponseSchema,
  WalletTopupRequestSchema,
  WalletTopupSchema,
} from '../schemas/wallet.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the payment operations (T5.02 initiation, T5.03
 * webhook, T5.04 wallet read + top-up). The `x-roles` values duplicate the controllers'
 * `@Roles('customer')` / `@Public()`; `compareRoutes` checks the
 * two agree at boot.
 */

function errorResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: ErrorEnvelopeSchema } },
  };
}

export function registerPaymentsPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'post',
    path: servedPath('me/orders', '{id}/payments'),
    operationId: 'initiateOrderPayment',
    summary: 'Initiate a payment for one of my orders',
    description:
      'Starts paying the caller’s order by `method`. The amount is ' +
      'never the client’s: it is the order’s current total, read ' +
      'under the order lock inside the initiating transaction, so ' +
      'a weighed total is charged as weighed. `wallet` debits the ' +
      'wallet ledger and pays immediately (a COD order switches ' +
      'to wallet); `esewa`/`khalti` create a `pending` payment, ' +
      'switch the order’s method — an unpaid online order cannot ' +
      'be accepted by the store — and answer the provider ' +
      '`redirect` (eSewa form fields to POST, Khalti payment ' +
      'URL). A provider disabled for lack of merchant ' +
      'credentials answers 501 `NOT_IMPLEMENTED` before writing ' +
      'anything: no pending payment, no method switch, order ' +
      'unpaid. `cod` ' +
      'needs no ' +
      'initiation (cash is recorded at delivery) and is refused ' +
      '409 `ORDER_NOT_PAYABLE` with `reason: ' +
      'cod_needs_no_initiation`; there is no switch back to COD ' +
      'here. The `Idempotency-Key` header is required and scoped ' +
      'to the payer: first initiation answers 201, a replay with ' +
      'the same key/order/method answers 200 with the same ' +
      'payment, the same key for a different order or method is ' +
      '409 `IDEMPOTENCY_CONFLICT`. A live `pending` attempt for ' +
      'the same method at the current total is reused (200); any ' +
      'other pending attempt is superseded to `failed`. Payable ' +
      'means a non-terminal order (`pending`…`picked_up`) whose ' +
      '`payment_status` is `pending`/`failed` with nothing ' +
      'captured yet — a paid, cancelled, rejected or delivered ' +
      'order is 409 `ORDER_NOT_PAYABLE` naming the reason. ' +
      'Another customer’s order is the same 404 as a missing ' +
      'one. Cookie-authenticated callers must send the CSRF header.',
    tags: ['payments'],
    'x-roles': ['customer'],
    security: [{ bearerAuth: [] }],
    request: {
      params: z.object({
        id: z.string().uuid().openapi({ description: 'The order id.' }),
      }),
      headers: z.object({
        'Idempotency-Key': z
          .string()
          .regex(/^[A-Za-z0-9._~-]{8,100}$/)
          .openapi({
            description:
              'Client-minted key for this payment attempt, 8–100 ' +
              'characters of `[A-Za-z0-9._~-]` (a UUID fits). Reuse ' +
              'it only to retry the same order and method; mint a ' +
              'fresh key for a new attempt.',
          }),
      }),
      body: { content: { 'application/json': { schema: InitiatePaymentRequestSchema } } },
    },
    responses: {
      201: {
        description:
          'The created payment: `pending` for `esewa`/`khalti` ' +
          'with the provider `redirect`, `paid` for `wallet`.',
        content: { 'application/json': { schema: OrderPaymentSchema } },
      },
      200: {
        description:
          'Idempotent replay of the payment this key created, or ' +
          'the live pending attempt for this method and total, reused.',
        content: { 'application/json': { schema: OrderPaymentSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: errorResponse('`NOT_FOUND`: no such order of the caller’s.'),
      409: errorResponse(
        '`ORDER_NOT_PAYABLE` (the `reason` param says why: ' +
          '`cod_needs_no_initiation`, `order_terminal`, ' +
          '`already_paid`, `already_refunded`, `nothing_to_pay` ' +
          'or `partially_paid`) or `IDEMPOTENCY_CONFLICT` (the ' +
          'key already initiated a different order or method). ' +
          'Nothing was charged.',
      ),
      422: errorResponse(
        '`VALIDATION_ERROR`: malformed shape, or a ' +
          'missing/malformed `Idempotency-Key` header.',
      ),
      402: errorResponse(
        '`INSUFFICIENT_WALLET_BALANCE`: a wallet payment beyond ' +
          'the balance. Nothing was debited and no pending ' +
          'attempt was superseded.',
      ),
      501: errorResponse(
        '`NOT_IMPLEMENTED`: the provider is disabled (no merchant ' +
          'credentials). Nothing was written — no pending payment, ' +
          'no method switch, order unpaid; pay by `wallet` or keep `cod`.',
      ),
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('me/orders', '{id}/payments'),
    operationId: 'listOrderPayments',
    summary: 'List the payment attempts for one of my orders',
    description:
      'Every payment attempt against the caller’s order, oldest ' +
      'first — pending, paid, failed and superseded alike. ' +
      '`redirect` is always null here (it is an initiation-time ' +
      'handoff, never stored) and no provider payload is exposed. ' +
      'Another customer’s order, a missing id and a malformed id ' +
      'are the same 404.',
    tags: ['payments'],
    'x-roles': ['customer'],
    security: [{ bearerAuth: [] }],
    request: {
      params: z.object({
        id: z.string().uuid().openapi({ description: 'The order id.' }),
      }),
    },
    responses: {
      200: {
        description: 'The order’s payment attempts, oldest first.',
        content: { 'application/json': { schema: OrderPaymentsResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: errorResponse('`NOT_FOUND`: no such order of the caller’s.'),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('webhooks/payments', '{provider}'),
    operationId: 'paymentProviderWebhook',
    summary: 'Provider payment callback (signature-gated)',
    description:
      'The server-to-server callback a payment provider sends ' +
      'when a customer pays or fails to pay. Public because the ' +
      'provider has no session: the adapter verifies the ' +
      'signature over the raw request bytes before any state is ' +
      'read, and only a verified callback is judged. A verified ' +
      '`paid` callback marks the pending payment paid (storing ' +
      'the provider transaction id and the redacted payload), ' +
      'the order payment status recomputes, and a wallet top-up ' +
      'is credited to the wallet in the same transaction, ' +
      'exactly once; `failed` fails the ' +
      'attempt. Re-delivery of the same callback is a duplicate ' +
      'no-op ack. An amount that differs from the payment is 409 ' +
      '`PAYMENT_AMOUNT_MISMATCH` and the payment stays pending; ' +
      'a callback naming an unknown payment is 404 so the ' +
      'provider keeps retrying; a paid callback for an already ' +
      'failed/superseded attempt is 409 ' +
      '`PAYMENT_STATUS_CONFLICT`. The body shape is the ' +
      'provider’s own (eSewa base64 `data`, Khalti parameters ' +
      'confirmed by secret-key lookup). A disabled provider ' +
      'answers 501 `NOT_IMPLEMENTED`; an unknown provider name ' +
      'is 404. Rate-limited per IP.',
    tags: ['payments'],
    'x-roles': ['public'],
    request: {
      params: z.object({
        provider: z.enum(['esewa', 'khalti']).openapi({ description: 'The calling provider.' }),
      }),
      body: {
        content: {
          'application/json': {
            schema: z
              .object({})
              .passthrough()
              .openapi({
                description:
                  'The provider callback payload, in the provider’s ' +
                  'own shape, signed per its documented scheme.',
                additionalProperties: true,
              }),
          },
          'application/x-www-form-urlencoded': {
            schema: z.object({}).passthrough().openapi({ additionalProperties: true }),
          },
        },
      },
    },
    responses: {
      200: {
        description:
          'Verified and accepted: the payment was marked `paid` ' +
          'or `failed`, or the callback was a `duplicate` of one ' +
          'already judged.',
        content: { 'application/json': { schema: PaymentWebhookAckSchema } },
      },
      401: errorResponse(
        '`UNAUTHORIZED`: the callback signature did not verify. ' + 'Nothing was read or written.',
      ),
      404: errorResponse(
        '`NOT_FOUND`: unknown provider name, or a verified ' +
          'callback naming a payment that does not exist here — ' +
          'the provider should keep retrying/alerting.',
      ),
      409: errorResponse(
        '`PAYMENT_AMOUNT_MISMATCH` (the callback amount differs ' +
          'from the payment; it stays pending) or ' +
          '`PAYMENT_STATUS_CONFLICT` (the attempt already failed, ' +
          'was superseded, or the transaction id was replayed ' +
          'against another payment).',
      ),
      422: VALIDATION_ERROR_RESPONSE,
      501: errorResponse(
        '`NOT_IMPLEMENTED`: the provider is disabled (no merchant ' +
          'credentials); no signature was checked and nothing changed.',
      ),
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('webhooks/payments', '{provider}/return'),
    operationId: 'paymentProviderReturn',
    summary: 'Browser return from the provider payment page',
    description:
      'Where the customer’s browser lands after paying: eSewa’s ' +
      '`success_url` (`?data=<base64>`, signature- and ' +
      'status-checked) and Khalti’s `return_url` (unsigned ' +
      'parameters confirmed by secret-key lookup against the ' +
      'stored `pidx`). Judged exactly like the webhook POST. ' +
      'Answers the JSON acknowledgement, or a 302 to ' +
      '`PAYMENT_RETURN_REDIRECT_URL` with `paymentId` and ' +
      '`outcome` when configured. A judgement error answers the ' +
      'error envelope, never a success-looking redirect.',
    tags: ['payments'],
    'x-roles': ['public'],
    request: {
      params: z.object({
        provider: z.enum(['esewa', 'khalti']).openapi({ description: 'The calling provider.' }),
      }),
      query: z.object({}).passthrough().openapi({ additionalProperties: true }),
    },
    responses: {
      200: {
        description: 'Verified and judged (or no landing redirect configured).',
        content: { 'application/json': { schema: PaymentWebhookAckSchema } },
      },
      302: { description: 'Redirect to the configured storefront landing page.' },
      401: errorResponse('`UNAUTHORIZED`: the callback did not verify.'),
      404: errorResponse('`NOT_FOUND`: unknown provider or payment.'),
      409: errorResponse(
        '`PAYMENT_AMOUNT_MISMATCH` or `PAYMENT_STATUS_CONFLICT`; the payment stays pending.',
      ),
      501: errorResponse('`NOT_IMPLEMENTED`: the provider is disabled.'),
      502: errorResponse(
        '`PAYMENT_PROVIDER_UNAVAILABLE`: the provider status check ' +
          'could not confirm the payment yet; it stays pending.',
      ),
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('webhooks/payments', 'esewa/return/failure'),
    operationId: 'esewaPaymentReturnFailure',
    summary: 'Browser return from a failed eSewa payment',
    description:
      'eSewa’s `failure_url`. It carries no documented signed ' +
      'payload and names no payment, so it judges nothing: the ' +
      'attempt stays `pending` until superseded or a verified ' +
      'callback decides it. Answers a JSON acknowledgement, or ' +
      'a 302 to `PAYMENT_RETURN_REDIRECT_URL` with ' +
      '`outcome=failed` when configured.',
    tags: ['payments'],
    'x-roles': ['public'],
    responses: {
      200: {
        description: 'Acknowledged; nothing was judged.',
        content: {
          'application/json': {
            schema: z
              .object({
                received: z.literal(true),
                outcome: z.literal('failed'),
                paymentId: z.null(),
              })
              .openapi({ additionalProperties: false }),
          },
        },
      },
      302: { description: 'Redirect to the configured storefront landing page.' },
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('webhooks/payments', 'esewa/handoff'),
    operationId: 'esewaPaymentHandoff',
    summary: 'Auto-submit eSewa form page for URL-only clients',
    description:
      'Re-issues the signed eSewa form for one pending payment as ' +
      'an auto-submit HTML page, for clients that can only open ' +
      'URLs (the mobile app cannot POST the initiation form). ' +
      'The caller presents the initiation form’s `signature`; ' +
      'the form is re-derived from the stored payment and the ' +
      'signature must match it exactly, so the page can only ever ' +
      're-post that same payment’s form. Nothing is written and ' +
      'no outcome is judged here — the return route decides. ' +
      'A disabled provider answers 501, an unknown or non-eSewa ' +
      'payment 404, a decided attempt 409, a mismatched ' +
      'signature 401. Rate-limited per IP; `no-store` and ' +
      '`no-referrer` so the signature is neither cached nor ' +
      'leaked to eSewa.',
    tags: ['payments'],
    'x-roles': ['public'],
    request: {
      query: z.object({
        paymentId: z.string().uuid().openapi({
          description: 'The pending eSewa payment (its `transaction_uuid`).',
        }),
        signature: z.string().openapi({
          description: 'The `signature` field from the initiation redirect.',
        }),
      }),
    },
    responses: {
      200: {
        description: 'The auto-submit form page posting to eSewa.',
        content: { 'text/html': { schema: z.string() } },
      },
      401: errorResponse('`UNAUTHORIZED`: the signature does not match this payment’s form.'),
      404: errorResponse('`NOT_FOUND`: no such eSewa payment.'),
      409: errorResponse(
        '`PAYMENT_STATUS_CONFLICT`: the attempt is already decided or was never handed out.',
      ),
      422: VALIDATION_ERROR_RESPONSE,
      501: errorResponse('`NOT_IMPLEMENTED`: eSewa is disabled.'),
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('me/wallet', ''),
    operationId: 'getWallet',
    summary: 'My wallet balance and ledger',
    description:
      'The caller’s wallet balance (NPR decimal string) with one ' +
      'newest-first, keyset-paginated page of the ledger that ' +
      'produced it: signed amounts, the running `balanceAfter` ' +
      'per entry, and the order/payment each entry belongs to. ' +
      'Balance and page are one snapshot. The balance only ever ' +
      'moves through ledger entries; a customer who has never ' +
      'transacted reads `0.00` with an empty ledger — the wallet ' +
      'row is created lazily by the first entry, never by this ' +
      'read. Page with `ledger.nextCursor` until it is null.',
    tags: ['payments'],
    'x-roles': ['customer'],
    security: [{ bearerAuth: [] }],
    request: { query: WalletQuerySchema },
    responses: {
      200: {
        description: 'The balance and one ledger page, newest first.',
        content: { 'application/json': { schema: WalletResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('me/wallet', 'topup'),
    operationId: 'initiateWalletTopup',
    summary: 'Top up my wallet through a provider',
    description:
      'Starts adding `amount` (NPR 10–100,000 per top-up) to the ' +
      'caller’s wallet through `esewa` or `khalti`: a `pending` ' +
      'top-up payment is recorded and the provider `redirect` ' +
      'answered. The wallet is credited only when the verified ' +
      'provider callback confirms the exact amount — never at ' +
      'initiation — and exactly once, however often the callback ' +
      'is delivered. A disabled provider answers 501 ' +
      '`NOT_IMPLEMENTED` before writing anything: no pending ' +
      'top-up is recorded and the balance is untouched. The ' +
      '`Idempotency-Key` header is ' +
      'required and scoped to the payer (shared with order ' +
      'payments): first initiation answers 201, a replay with ' +
      'the same key/amount/method answers 200 with the same ' +
      'top-up (redirect re-issued while it is still pending), ' +
      'the same key for a different amount, method or purpose ' +
      'is 409 `IDEMPOTENCY_CONFLICT`. Top-ups are independent: ' +
      'several may pend at once and none supersedes another. ' +
      'Cookie-authenticated callers must send the CSRF header.',
    tags: ['payments'],
    'x-roles': ['customer'],
    security: [{ bearerAuth: [] }],
    request: {
      headers: z.object({
        'Idempotency-Key': z
          .string()
          .regex(/^[A-Za-z0-9._~-]{8,100}$/)
          .openapi({
            description:
              'Client-minted key for this top-up attempt, 8–100 ' +
              'characters of `[A-Za-z0-9._~-]` (a UUID fits). Reuse ' +
              'it only to retry the same amount and method; mint a ' +
              'fresh key for a new top-up.',
          }),
      }),
      body: { content: { 'application/json': { schema: WalletTopupRequestSchema } } },
    },
    responses: {
      201: {
        description: 'The created top-up: `pending`, with the provider `redirect`.',
        content: { 'application/json': { schema: WalletTopupSchema } },
      },
      200: {
        description:
          'Idempotent replay of the top-up this key created, in ' +
          'whatever state it has since reached.',
        content: { 'application/json': { schema: WalletTopupSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      409: errorResponse(
        '`IDEMPOTENCY_CONFLICT`: the key already initiated a ' +
          'different amount, method or purpose. Nothing was charged.',
      ),
      422: errorResponse(
        '`VALIDATION_ERROR`: malformed shape, an amount outside ' +
          'NPR 10–100,000 (the field rule names the bound), or a ' +
          'missing/malformed `Idempotency-Key` header.',
      ),
      501: errorResponse(
        '`NOT_IMPLEMENTED`: the provider is disabled (no merchant ' +
          'credentials). Nothing was written; balance untouched.',
      ),
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
