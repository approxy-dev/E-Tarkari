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
 * The adapters went live at T11.05 against the providers'
 * public documented contracts (eSewa ePay v2 signed form +
 * status check; Khalti ePayment initiate/lookup/refund —
 * citations in `docs/phase11-notes.md` §5). A provider that is
 * not enabled (no merchant credentials configured) still
 * refuses every operation with `NOT_IMPLEMENTED` (501) naming
 * what a human must supply, and `isEnabled` lets initiation
 * refuse **before** writing any state, preserving the T5.03
 * acceptance shape: no orphan pending payment, no method
 * switch, order unpaid, COD unaffected.
 *
 * ## Where `initiate` is called (two-phase, T11.05)
 *
 * Khalti initiation is provider HTTP; holding the customer+order
 * row locks across it would serialise checkout on provider
 * latency. Initiation is therefore two-phase:
 *
 *   1. Transaction A: validate payable, supersede, write the
 *      `pending` payment, switch the method, audit, commit.
 *      (The accept guard is now armed; the order cannot be
 *      accepted unpaid.)
 *   2. Outside any transaction: call the provider. On success,
 *      store the provider reference (`payments.provider_ref`:
 *      Khalti `pidx`, eSewa `transaction_uuid`) in a short
 *      transaction B predicated on the payment still being
 *      `pending`; on provider failure, mark the attempt `failed`
 *      in transaction B and answer `PAYMENT_PROVIDER_UNAVAILABLE`
 *      (502) — the order is unpaid, `payment_status` recomputes
 *      to `failed`, and a fresh initiation is the retry path,
 *      exactly as a failed callback leaves it.
 *
 * A crash between the phases leaves a `pending` attempt with no
 * provider reference; replaying the idempotency key (or reusing
 * the live attempt) re-runs phase 2 for that row instead of
 * minting a second one. eSewa initiation is pure signing (no
 * HTTP) and its `transaction_uuid` is the payment id, so
 * re-issuing its form is deterministic; Khalti's stored `pidx`
 * plus payment URL are re-answered from the row while the link
 * is live, never re-initiated into a second link.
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
  /**
   * The provider's initiation reference to bind to the payment
   * row (`payments.provider_ref`): Khalti `pidx`, eSewa
   * `transaction_uuid`. The callback judgement refuses a
   * callback whose reference does not match the stored one.
   */
  providerRef: string;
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
  /**
   * The initiation reference this callback belongs to (Khalti
   * `pidx`, eSewa `transaction_uuid`). Judged against the
   * stored `payments.provider_ref`: a callback naming a
   * reference we never issued for this payment is refused,
   * however well-formed, because Khalti callbacks carry no
   * signature — the stored binding plus the secret-key lookup
   * is the authentication.
   */
  providerRef: string;
}

/**
 * What a refund asks the provider to return.
 *
 * Refund processing (T5.05) asks the adapter inside the
 * transaction, before the transition, under the refund row
 * lock — so a throwing adapter leaves the refund `pending`
 * untouched, and two admins cannot ask the provider twice for
 * the same refund. Unlike initiation the call stays under the
 * lock at T11.05, deliberately: neither provider documents an
 * idempotency key for refunds, so the row lock is the dedupe,
 * and the adapter's bounded timeout caps how long it is held.
 * A crash after the provider moved money and before the commit
 * re-asks on the admin's retry; the provider's own
 * already-refunded refusal then keeps the refund `pending` for
 * manual reconciliation instead of refunding twice
 * (`docs/runbooks/providers.md`).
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
  /**
   * Whether the named provider is enabled and configured.
   * Initiation checks this before writing state so a disabled
   * provider refuses with no side effects (the COD-only pilot).
   */
  isEnabled(method: PaymentProviderName): boolean;
  initiate(input: ProviderInitiationInput): Promise<ProviderInitiation>;
  verifyCallback(input: ProviderCallbackInput): Promise<VerifiedCallback>;
  refund(input: ProviderRefundInput): Promise<ProviderRefund>;
}

/** DI token for the one provider implementation the module binds. */
export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');
