import { Injectable } from '@nestjs/common';
import type { PaymentRedirect } from '../../openapi/schemas/payments.schema.js';

/**
 * The provider seam (T5.02 creates it, T5.03 fills it).
 *
 * Initiation's job in this task is the honest local half: validate
 * the order payable, write the `pending` payment for the current
 * total under the payer's idempotency key, and hand the customer
 * somewhere to pay. The somewhere is this port. T5.03 replaces
 * {@link LocalPaymentProvider} with the eSewa/Khalti adapters
 * (`initiate` / `verifyCallback` / `refund` — the latter two join
 * the port with the webhook and refund tasks) whose stubs throw
 * `NOT_IMPLEMENTED` until merchant credentials exist, so initiation
 * then surfaces 501 and the order stays unpaid.
 *
 * The port is called inside the initiating transaction, after the
 * pending row is written: a throwing adapter rolls the whole
 * initiation back — no orphan pending payment, no method switch —
 * which is the T5.03 acceptance shape. An adapter that performs
 * real provider HTTP must revisit that placement (a network call
 * under the order row lock); until credentials exist there is no
 * call to place, and the rollback semantics are the safer default
 * to inherit.
 */

/** What an adapter needs to start a provider payment. Amount is the server-read order total. */
export interface ProviderInitiationInput {
  paymentId: string;
  orderId: string;
  method: 'esewa' | 'khalti';
  /** NPR decimal string, the order's current total. */
  amount: string;
}

/** What initiation hands back to the client: the provider handoff, when there is one. */
export interface ProviderInitiation {
  redirect: PaymentRedirect | null;
}

export interface PaymentProviderPort {
  initiate(input: ProviderInitiationInput): Promise<ProviderInitiation>;
}

/** DI token for the one provider implementation the module binds. */
export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');

/**
 * The T5.02 implementation: no provider traffic exists yet, so
 * there is nowhere to redirect to — `redirect: null`, the payment
 * stays `pending`, and nothing pretends the customer paid. This is
 * deliberately not a `NOT_IMPLEMENTED` throw: creating the pending
 * payment is this task's deliverable, and the fail-loud stub is
 * T5.03's, arriving with the adapters and their config validation.
 */
@Injectable()
export class LocalPaymentProvider implements PaymentProviderPort {
  initiate(): Promise<ProviderInitiation> {
    return Promise.resolve({ redirect: null });
  }
}
