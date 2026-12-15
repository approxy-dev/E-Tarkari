import { timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
// Value imports: injected classes, decorator metadata (ADR 0002).
import { AuditService } from '../../common/audit/audit.service.js';
import { AppError, Errors } from '../../common/errors/app-error.js';
import { DbService } from '../../db/db.service.js';
import { isOrderIdShape } from '../orders/orders.rules.js';
import { moneyToPaisa } from '../products/variant-rules.js';
import {
  isPaymentProviderName,
  PAYMENT_PROVIDER,
  type PaymentProviderName,
  type PaymentProviderPort,
  type ProviderCallbackInput,
  type VerifiedCallback,
} from './payment-provider.port.js';
import type { PaymentRedirect } from '../../openapi/schemas/payments.schema.js';
import { PaymentsRepository, type WebhookPaymentRow } from './payments.repository.js';
import { WalletRepository } from './wallet.repository.js';

/**
 * The provider webhook (T5.03): `POST /webhooks/payments/:provider`,
 * public but signature-gated.
 *
 * The route has no session — the provider is the caller — so the
 * adapter's `verifyCallback` is the authentication: eSewa's
 * HMAC signature plus status check, Khalti's secret-key lookup
 * (its return parameters are unsigned), and only then does this
 * service read any state. A disabled provider refuses
 * `NOT_IMPLEMENTED` (501) before anything is read: 501, not
 * 401, because no signature was checked and claiming one
 * failed would be a lie an operator would chase. A bad
 * signature is 401. An unknown provider name is the plain 404 —
 * there is no such webhook here. The browser return routes
 * (`GET …/:provider/return`) judge through this same service;
 * only the transport differs.
 *
 * Decisions where the roadmap was silent, recorded in
 * `docs/phase5-notes.md` §3:
 *
 *   1. **Verified callbacks are judged in one transaction under
 *      the payment row lock**, so duplicate deliveries serialise:
 *      the second re-reads the decided state and acks as a
 *      duplicate no-op (200) instead of marking twice. Dedupe is
 *      the payment's own state plus `uq_payment_provider_txn`
 *      behind it — a transaction id already carried by a
 *      *different* payment is a replay, refused 409, never acked.
 *   2. **Amount mismatch refuses and keeps the evidence.** A
 *      `paid` callback whose amount differs from the payment's is
 *      409 `PAYMENT_AMOUNT_MISMATCH`; the payment stays `pending`
 *      (payable, correctable), the redacted payload and
 *      transaction id are stored on it for the dispute, and a
 *      corrected callback with the same transaction id can still
 *      mark it paid. Money is never marked paid at the wrong
 *      amount, and never silently dropped either.
 *   3. **Unknown payment is 404, not an ack.** The signature
 *      verified, so this is a real provider event naming a
 *      payment we do not have — acking 200 would tell the
 *      provider to stop retrying and bury captured money.
 *      404 keeps the provider retrying/alerting and the audit row
 *      names the transaction for reconciliation.
 *   4. **A paid callback for a terminal attempt refuses 409**
 *      (`PAYMENT_STATUS_CONFLICT`): superseded/failed attempts
 *      never resurrect (the DB guard agrees), and money captured
 *      against one is an operations/refund case that must stay
 *      visible, not an ack. A second, different transaction
 *      against an already-paid payment refuses the same way. A
 *      `failed` callback for an already-failed attempt is the
 *      duplicate ack — nothing moved, nothing to reconcile.
 *   5. **Every verified outcome audits** `payment.webhook` with a
 *      null actor, refusals included: the audit write commits
 *      even when the answer is an error, so the refusal is thrown
 *      only after the transaction commits. Unverified input
 *      audits nothing.
 *   6. **Payloads are stored redacted.** `provider_payload` is
 *      dispute evidence, not a secret store: secret-shaped keys
 *      (signature, secret, token, password, authorization, api
 *      key) are replaced recursively before the row is written.
 *   7. **A paid top-up credits in this transaction** (T5.04):
 *      mark paid first (the ledger guard requires a paid
 *      `wallet_topup` payment), then the linked credit
 *      (reason `topup`, `payment_id` set) — one transaction,
 *      so money captured and wallet credited can never split.
 *      Exactly once is the DB's: `uq_wallet_txn_payment`
 *      allows one credit per payment and the insert is
 *      `ON CONFLICT DO NOTHING`, so the duplicate-delivery ack
 *      re-attempts the credit and changes nothing (which also
 *      self-heals a top-up somehow marked paid without its
 *      credit). `wallet.credit` audits only the actual write.
 */

/** The acknowledgement a verified, accepted callback answers. */
export interface WebhookAck {
  received: true;
  outcome: 'paid' | 'failed' | 'duplicate';
  paymentId: string;
}

type Judgement = { ack: WebhookAck } | { error: AppError };

const AMOUNT_SHAPE = /^\d+(\.\d{1,2})?$/;

@Injectable()
export class PaymentWebhookService {
  constructor(
    private readonly db: DbService,
    private readonly repo: PaymentsRepository,
    private readonly wallet: WalletRepository,
    private readonly audit: AuditService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProviderPort,
  ) {}

  /** `POST /webhooks/payments/:provider`: verify, then judge. */
  async handle(
    providerName: string,
    input: Omit<ProviderCallbackInput, 'provider'>,
    options: { ip?: string | null } = {},
  ): Promise<WebhookAck> {
    if (!isPaymentProviderName(providerName)) throw Errors.notFound('payment provider');
    const provider: PaymentProviderName = providerName;

    // The signature gate. A throw here (the stub's 501, a real
    // adapter's 401/422) happens before any state is read or
    // written, and audits nothing.
    const callback = await this.provider.verifyCallback({ ...input, provider });
    assertVerifiedShape(callback);

    const judgement = await this.db.withTx(
      null,
      async (client): Promise<Judgement> => {
        const payment = isOrderIdShape(callback.paymentId)
          ? await this.repo.lockPaymentById(client, callback.paymentId)
          : null;

        const audit = (outcome: string, row: WebhookPaymentRow | null) =>
          this.audit.record(client, {
            actorUserId: null,
            action: 'payment.webhook',
            entityType: 'payment',
            entityId: row?.id ?? null,
            data: {
              provider,
              providerTxnId: callback.providerTxnId,
              outcome,
              callbackOutcome: callback.outcome,
              paymentId: callback.paymentId,
              orderId: row?.order_id ?? null,
              purpose: row?.purpose ?? null,
              expectedAmount: row?.amount ?? null,
              receivedAmount: callback.amount,
            },
            ip: options.ip ?? null,
          });

        // T5.04: credit a paid top-up exactly once. No-op for
        // order payments and for a credit already written.
        const creditIfTopup = async (row: WebhookPaymentRow): Promise<void> => {
          if (row.purpose !== 'wallet_topup') return;
          const walletTransactionId = await this.wallet.creditTopup(client, {
            userId: row.user_id,
            paymentId: row.id,
            amount: row.amount,
          });
          if (walletTransactionId !== null) {
            await this.audit.record(client, {
              actorUserId: null,
              action: 'wallet.credit',
              entityType: 'payment',
              entityId: row.id,
              data: {
                userId: row.user_id,
                amount: row.amount,
                provider,
                providerTxnId: callback.providerTxnId,
                walletTransactionId,
              },
              ip: options.ip ?? null,
            });
          }
        };

        if (payment === null || payment.provider !== provider) {
          // Unknown here — including a payment of the other
          // provider, which this provider has no business naming.
          await audit('unknown_payment', null);
          return { error: Errors.notFound('payment') };
        }

        // The initiation binding (T11.05): the callback must
        // belong to the provider reference stored when this
        // attempt was initiated (Khalti pidx, eSewa
        // transaction_uuid). Khalti return parameters are
        // unsigned, so this check — with the secret-key lookup
        // the adapter already ran — is what stops a callback
        // for one payment being replayed against another. An
        // attempt with no stored reference was never handed a
        // provider page, so no callback can be genuine for it.
        if (payment.provider_ref === null || payment.provider_ref !== callback.providerRef) {
          await audit('provider_ref_mismatch', payment);
          return {
            error: new AppError('PAYMENT_STATUS_CONFLICT', {
              reason: 'provider_ref_mismatch',
              provider,
            }),
          };
        }

        const carrier = await this.repo.findByProviderTxn(client, provider, callback.providerTxnId);
        if (carrier !== null && carrier.id !== payment.id) {
          await audit('txn_replay', payment);
          return {
            error: new AppError('PAYMENT_STATUS_CONFLICT', {
              reason: 'provider_txn_replayed',
              provider,
            }),
          };
        }

        const payloadJson = JSON.stringify(redactPayload(callback.payload));

        if (payment.status === 'pending') {
          if (callback.outcome === 'paid') {
            if (moneyToPaisa(callback.amount!) !== moneyToPaisa(payment.amount)) {
              await this.repo.storeCallbackEvidence(
                client,
                payment.id,
                callback.providerTxnId,
                payloadJson,
              );
              await audit('amount_mismatch', payment);
              return {
                error: new AppError('PAYMENT_AMOUNT_MISMATCH', {
                  expectedAmount: payment.amount,
                  receivedAmount: callback.amount ?? '',
                  provider,
                }),
              };
            }
            await this.repo.markPaidFromCallback(
              client,
              payment.id,
              callback.providerTxnId,
              payloadJson,
            );
            await creditIfTopup(payment);
            await audit('paid', payment);
            return { ack: { received: true, outcome: 'paid', paymentId: payment.id } };
          }
          await this.repo.markFailedFromCallback(
            client,
            payment.id,
            callback.providerTxnId,
            payloadJson,
          );
          // A COD-origin order returns to cash-on-delivery: the
          // failed attempt must not strand it as unpaid non-COD
          // (accept guard) with no cash path at the door.
          if (payment.order_id !== null) {
            await this.repo.revertCodOrderAfterFailedAttempt(client, payment.id, payment.order_id);
          }
          await audit('failed', payment);
          return { ack: { received: true, outcome: 'failed', paymentId: payment.id } };
        }

        // Terminal (or refunded) states: the duplicate ack only
        // when this exact callback is the one that decided it.
        const decidedByThisTxn = payment.provider_txn_id === callback.providerTxnId;
        if (
          decidedByThisTxn &&
          ((['paid', 'partially_refunded', 'refunded'].includes(payment.status) &&
            callback.outcome === 'paid') ||
            (payment.status === 'failed' && callback.outcome === 'failed'))
        ) {
          // A duplicate paid top-up re-attempts the credit:
          // the unique makes it a no-op when the first delivery
          // credited, and heals the (otherwise impossible)
          // paid-without-credit row instead of acking past it.
          if (callback.outcome === 'paid' && payment.status === 'paid') {
            await creditIfTopup(payment);
          }
          await audit('duplicate', payment);
          return { ack: { received: true, outcome: 'duplicate', paymentId: payment.id } };
        }
        if (payment.status === 'failed' && callback.outcome === 'failed') {
          // Failed is failed, whichever transaction reported it:
          // nothing moved, so there is nothing to reconcile.
          await audit('duplicate', payment);
          return { ack: { received: true, outcome: 'duplicate', paymentId: payment.id } };
        }

        await audit('status_conflict', payment);
        return {
          error: new AppError('PAYMENT_STATUS_CONFLICT', {
            reason:
              payment.status === 'failed' ? 'attempt_already_failed' : 'payment_already_decided',
            paymentStatus: payment.status,
            provider,
          }),
        };
      },
      // A serialization/deadlock retry re-judges from the decided
      // state, which is exactly the duplicate path.
      { retries: 2 },
    );

    if ('error' in judgement) throw judgement.error;
    return judgement.ack;
  }

  /**
   * `GET /webhooks/payments/esewa/handoff` (T11.06): re-issues the
   * signed eSewa form for one pending payment as an auto-submit
   * page, for clients that can only open URLs (the mobile app —
   * `Linking.openURL` cannot POST the form initiation answers).
   *
   * The caller proves it holds the initiation by presenting the
   * form's own `signature`: the form is re-derived from the stored
   * payment through the adapter (same amount, same
   * `transaction_uuid` = payment id, freshly signed) and the
   * presented signature must match it exactly. The signature is an
   * HMAC of amount/uuid/product — presenting it can only ever
   * re-post this same payment's form, never forge another amount
   * or payment, and the callback judgement still decides the
   * outcome. Nothing caller-supplied is echoed into the page.
   *
   * Refusals mirror the webhook's honesty: disabled provider 501
   * before any read, unknown/non-eSewa payment 404, a decided or
   * never-handed-out attempt 409, a signature that does not match
   * 401. No state is written and nothing is audited — rendering a
   * form moves no money; the return route's judgement audits.
   */
  async esewaHandoff(paymentId: string, signature: string): Promise<PaymentRedirect> {
    if (!this.provider.isEnabled('esewa')) {
      throw Errors.notImplemented(
        'The eSewa payment provider is not enabled (no merchant credentials configured). ' +
          'COD and wallet payments are unaffected. See docs/runbooks/providers.md.',
      );
    }
    if (!isOrderIdShape(paymentId) || signature === '' || signature.length > 256) {
      throw new AppError('VALIDATION_ERROR', { reason: 'malformed_esewa_handoff' });
    }
    const payment = await this.repo.findPaymentById(paymentId);
    if (payment === null || payment.provider !== 'esewa' || payment.method !== 'esewa') {
      throw Errors.notFound('payment');
    }
    if (payment.status !== 'pending') {
      throw new AppError('PAYMENT_STATUS_CONFLICT', {
        reason: 'payment_not_pending',
        paymentStatus: payment.status,
        provider: 'esewa',
      });
    }
    if (payment.provider_ref !== payment.id) {
      // Initiation never bound this attempt to a provider page, so
      // no genuine form signature exists for it.
      throw new AppError('PAYMENT_STATUS_CONFLICT', {
        reason: 'provider_ref_mismatch',
        provider: 'esewa',
      });
    }
    const initiation = await this.provider.initiate({
      paymentId: payment.id,
      orderId: payment.order_id,
      userId: payment.user_id,
      purpose: payment.purpose === 'wallet_topup' ? 'wallet_topup' : 'order',
      method: 'esewa',
      amount: payment.amount,
    });
    const redirect = initiation.redirect;
    const expected = redirect?.fields?.signature;
    if (
      redirect === null ||
      typeof expected !== 'string' ||
      !signatureMatches(expected, signature)
    ) {
      throw Errors.unauthorized();
    }
    return redirect;
  }
}

function signatureMatches(expected: string, actual: string): boolean {
  const a = Buffer.from(expected);
  const b = Buffer.from(actual);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * The adapter is trusted code, but its output is provider-shaped
 * data: a malformed verified callback is a 422 here rather than
 * a database error or a silently misjudged amount downstream.
 */
function assertVerifiedShape(callback: VerifiedCallback): void {
  if (
    typeof callback.paymentId !== 'string' ||
    callback.paymentId.length === 0 ||
    typeof callback.providerTxnId !== 'string' ||
    callback.providerTxnId.length === 0 ||
    callback.providerTxnId.length > 100 ||
    typeof callback.providerRef !== 'string' ||
    callback.providerRef.length === 0 ||
    callback.providerRef.length > 100 ||
    (callback.outcome !== 'paid' && callback.outcome !== 'failed') ||
    (callback.outcome === 'paid' &&
      (callback.amount === null || !AMOUNT_SHAPE.test(callback.amount))) ||
    (callback.amount !== null && !AMOUNT_SHAPE.test(callback.amount))
  ) {
    throw new AppError('VALIDATION_ERROR', { reason: 'malformed_verified_callback' });
  }
}

const SECRET_KEY = /secret|signature|token|password|authorization|api[-_]?key|private[-_]?key/i;

/**
 * Replaces secret-shaped values recursively before a payload is
 * stored. Keys are matched, values never inspected — a signature
 * under an innocent key name is the adapter's documented payload
 * shape to avoid, and the port contract says so.
 */
export function redactPayload(payload: unknown): unknown {
  if (Array.isArray(payload)) return payload.map(redactPayload);
  if (payload !== null && typeof payload === 'object') {
    return Object.fromEntries(
      Object.entries(payload as Record<string, unknown>).map(([key, value]) => [
        key,
        SECRET_KEY.test(key) ? '[redacted]' : redactPayload(value),
      ]),
    );
  }
  return payload;
}
