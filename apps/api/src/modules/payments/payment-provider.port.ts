import type { PaymentRedirect } from '../../openapi/schemas/payments.schema.js';

/**
 * The provider seam (T5.02 created it, T5.03 fills it).
 *
 * One port, three operations, dispatched by provider name to the
 * eSewa/Khalti adapters (`payment-provider.adapters.ts`):
 *
 *   - `initiate` — start a provider payment for an already-written
 *     `pending` payment row and hand back where to send the
 *     customer (`{url, fields}`: signed-form POST or plain
 *     redirect).
 *   - `verifyCallback` — authenticate one inbound webhook/callback
 *     and normalise it. This is the signature gate: it receives
 *     the **raw request bytes** (signature schemes sign bytes, not
 *     parsed objects — re-serialising JSON would break them) plus
 *     the headers, and either returns the verified outcome or
 *     throws: `UNAUTHORIZED` (401) for a signature that does not
 *     verify, `VALIDATION_ERROR` (422) for a payload that cannot
 *     be parsed into a callback at all. Nothing downstream trusts
 *     a callback this method has not returned.
 *   - `refund` — ask the provider to return money for a captured
 *     payment (T5.05 drives it; the stub already refuses).
 *
 * Until merchant credentials exist and T11.05 implements the
 * adapters, every operation throws `NOT_IMPLEMENTED` (501) naming
 * what a human must supply. That is deliberate, the SMS/S3 stub
 * rule: a guessed endpoint or signature scheme is how payment
 * payloads and secrets end up posted to a host nobody controls.
 *
 * ## Where `initiate` is called, and what a real adapter changes
 *
 * Initiation calls `initiate` **inside** the initiating
 * transaction, after the pending row is written, so a throwing
 * adapter rolls the whole initiation back: no orphan pending
 * payment, no method switch, order unpaid (the T5.03 acceptance
 * shape). The stub performs no I/O, so holding the order lock
 * across it costs nothing.
 *
 * A real adapter performing provider HTTP must not keep that
 * placement — a network call under the customer+order row locks
 * serialises checkout on provider latency and can deadlock
 * against the webhook. The two-phase shape T11.05 should adopt,
 * preserving every acceptance property:
 *
 *   1. Transaction A: validate payable, supersede, write the
 *      `pending` payment, switch the method, commit. (The accept
 *      guard is now armed; the order cannot be accepted unpaid.)
 *   2. Outside any transaction: call the provider. On success,
 *      attach the redirect (and any provider reference) in a
 *      short transaction B predicated on the payment still being
 *      `pending`; on provider failure, mark the attempt `failed`
 *      in transaction B and answer the client a retryable error —
 *      the order is unpaid, `payment_status` recomputes to
 *      `failed`, and a fresh initiation is the retry path, exactly
 *      as a failed callback leaves it today.
 *
 * What must not change: the amount is the locked order total,
 * a second initiation supersedes the first attempt before either
 * can capture, and a callback for a superseded (`failed`) attempt
 * never resurrects it.
 */

/** The online providers. `method` and `provider` are the same name by DB CHECK. */
export type PaymentProviderName = 'esewa' | 'khalti';

export const PAYMENT_PROVIDER_NAMES: readonly PaymentProviderName[] = ['esewa', 'khalti'];

export function isPaymentProviderName(value: string): value is PaymentProviderName {
  return (PAYMENT_PROVIDER_NAMES as readonly string[]).includes(value);
}

/** What an adapter needs to start a provider payment. Amount is the server-read total. */
export interface ProviderInitiationInput {
  paymentId: string;
  /** Null for a wallet top-up (T5.04); the order id otherwise. */
  orderId: string | null;
  /** The payer. */
  userId: string;
  purpose: 'order' | 'wallet_topup';
  method: PaymentProviderName;
  /** NPR decimal string: the order's current total, or the top-up amount. */
  amount: string;
}

/** What initiation hands back to the client: the provider handoff. */
export interface ProviderInitiation {
  redirect: PaymentRedirect | null;
}

/** One inbound callback, exactly as received. */
export interface ProviderCallbackInput {
  provider: PaymentProviderName;
  /**
   * The raw request body bytes, unparsed. Signature verification
   * runs over these; `body` is only a convenience for adapters
   * whose scheme signs fields. Empty when the request carried no
   * body the parsers recognised — an adapter that needs bytes it
   * does not have must refuse, never guess.
   */
  rawBody: Buffer;
  /** The parsed body (JSON or form), when a parser recognised it. */
  body: unknown;
  /** Request headers, lower-cased names (Express shape). */
  headers: Record<string, string | string[] | undefined>;
}

/**
 * A callback the adapter has authenticated and normalised. The
 * webhook service trusts exactly these fields and nothing else in
 * the payload.
 */
export interface VerifiedCallback {
  /** Our `payments.id` the provider was given at initiation. */
  paymentId: string;
  /** The provider's transaction id — the dedupe key (`uq_payment_provider_txn`). */
  providerTxnId: string;
  outcome: 'paid' | 'failed';
  /**
   * NPR decimal string the provider says moved. Required for
   * `paid` (judged against the payment amount); may be null for
   * `failed`, where nothing moved.
   */
  amount: string | null;
  /**
   * The provider payload to store in `provider_payload` for
   * disputes. The service redacts secret-shaped keys before
   * storing; adapters must still not put credentials in here.
   */
  payload: unknown;
}

/**
 * What a refund asks the provider to return.
 *
 * `refundId` is the adapter's idempotency key: refund
 * processing (T5.05) asks the adapter inside the transaction,
 * before the transition, under the refund row lock — so a
 * throwing adapter leaves the refund `pending` untouched —
 * but a crash after the provider moved money and before the
 * commit re-asks on the admin's retry. The adapter must
 * dedupe on `refundId` and answer the original outcome, never
 * refund twice. A real adapter's HTTP also must not hold the
 * row lock: T11.05 moves the call out of the transaction the
 * way `initiate`'s two-phase shape above does, preserving
 * ask-before-transition and the dedupe.
 */
export interface ProviderRefundInput {
  provider: PaymentProviderName;
  /** Our `refunds.id` — the idempotency key for this refund. */
  refundId: string;
  paymentId: string;
  /** The captured transaction being refunded. */
  providerTxnId: string;
  /** NPR decimal string, at most the captured amount (the DB caps it). */
  amount: string;
  reason?: string;
}

export interface ProviderRefund {
  /** The provider's refund reference, when it issues one. */
  providerRefundId: string | null;
  status: 'processed' | 'pending';
}

export interface PaymentProviderPort {
  initiate(input: ProviderInitiationInput): Promise<ProviderInitiation>;
  verifyCallback(input: ProviderCallbackInput): Promise<VerifiedCallback>;
  refund(input: ProviderRefundInput): Promise<ProviderRefund>;
}

/** DI token for the one provider implementation the module binds. */
export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');
