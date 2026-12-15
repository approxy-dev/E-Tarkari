import type { AuditService } from '../../common/audit/audit.service.js';
import { AppError, Errors } from '../../common/errors/app-error.js';
import type { DbService } from '../../db/db.service.js';
import type { PaymentRedirect } from '../../openapi/schemas/payments.schema.js';
import type { PaymentProviderName, PaymentProviderPort } from './payment-provider.port.js';
import type { PaymentRow, PaymentsRepository } from './payments.repository.js';

/**
 * Phase 2 of two-phase provider initiation (T11.05), shared by
 * order payments and wallet top-ups. Phase 1 (the caller's
 * transaction) wrote the `pending` payment; this runs the
 * provider call **outside** any transaction and binds the
 * result:
 *
 *   - success: `provider_ref` (Khalti `pidx`, eSewa
 *     `transaction_uuid`) plus initiation evidence are attached
 *     in a short transaction predicated on the attempt still
 *     being `pending`. If it was superseded/decided meanwhile,
 *     the redirect is not handed out — `PAYMENT_STATUS_CONFLICT`
 *     tells the client to re-read and retry fresh.
 *   - provider failure: the attempt is marked `failed` (fresh
 *     initiation is the retry) and the provider's error
 *     propagates (`PAYMENT_PROVIDER_UNAVAILABLE`, 502).
 *   - replay/reuse of an attempt that already carries a
 *     reference: Khalti's stored payment URL is re-answered
 *     as-is (re-initiating would mint a second live link for
 *     one obligation); eSewa's form is re-signed
 *     deterministically from the same payment id, which is
 *     pure computation with no provider call.
 *   - replay/reuse of an attempt with no reference (a crash
 *     between the phases): the provider call runs now, for the
 *     same row.
 */

export interface ProviderInitiationDeps {
  db: DbService;
  repo: Pick<
    PaymentsRepository,
    'attachProviderRef' | 'markAttemptFailed' | 'revertCodOrderAfterFailedAttempt'
  >;
  audit: AuditService;
  provider: PaymentProviderPort;
}

/**
 * Refuses initiation by a disabled provider before any state
 * is written — the COD-only pilot's 501 with no side effects.
 */
export function assertProviderEnabled(
  provider: PaymentProviderPort,
  method: PaymentProviderName,
): void {
  if (!provider.isEnabled(method)) {
    throw Errors.notImplemented(
      `The ${method} payment provider is not enabled (no merchant credentials ` +
        'configured). COD and wallet payments are unaffected. ' +
        'See docs/runbooks/providers.md for what a human must supply.',
    );
  }
}

/** The stored Khalti payment URL for a bound attempt, if any. */
export function storedRedirect(row: PaymentRow): PaymentRedirect | null {
  const payload = row.provider_payload;
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const initiation = (payload as Record<string, unknown>).initiation;
  if (initiation === null || typeof initiation !== 'object' || Array.isArray(initiation)) {
    return null;
  }
  const url = (initiation as Record<string, unknown>).redirect_url;
  return typeof url === 'string' && url.length > 0 ? { url, fields: null } : null;
}

export async function ensureProviderInitiated(
  deps: ProviderInitiationDeps,
  input: {
    actorId: string;
    payment: PaymentRow;
    orderId: string | null;
    purpose: 'order' | 'wallet_topup';
    method: PaymentProviderName;
    ip?: string | null;
  },
): Promise<PaymentRedirect | null> {
  const { payment } = input;
  if (payment.provider_ref) {
    const stored = storedRedirect(payment);
    if (stored) return stored;
    // Bound but no stored URL: eSewa's deterministic form.
    // Re-signing is pure computation; no state changes.
    const { redirect } = await deps.provider.initiate({
      paymentId: payment.id,
      orderId: input.orderId,
      userId: input.actorId,
      purpose: input.purpose,
      method: input.method,
      amount: payment.amount,
    });
    return redirect;
  }

  let initiation;
  try {
    initiation = await deps.provider.initiate({
      paymentId: payment.id,
      orderId: input.orderId,
      userId: input.actorId,
      purpose: input.purpose,
      method: input.method,
      amount: payment.amount,
    });
  } catch (error) {
    await deps.db.withTx(input.actorId, async (client) => {
      const failed = await deps.repo.markAttemptFailed(client, payment.id);
      if (failed) {
        // A COD-origin order returns to cash-on-delivery (the
        // attempt never captured anything); see the repository.
        const revertedToCod =
          input.orderId === null
            ? false
            : await deps.repo.revertCodOrderAfterFailedAttempt(client, payment.id, input.orderId);
        await deps.audit.record(client, {
          actorUserId: input.actorId,
          action: 'payment.initiate',
          entityType: 'payment',
          entityId: payment.id,
          data: {
            orderId: input.orderId,
            purpose: input.purpose,
            method: input.method,
            amount: payment.amount,
            outcome: 'provider_failed',
            revertedToCod,
            errorCode: error instanceof AppError ? error.code : 'INTERNAL_ERROR',
          },
          ip: input.ip ?? null,
        });
      }
    });
    throw error;
  }

  const evidence = JSON.stringify({
    initiation: {
      provider_ref: initiation.providerRef,
      ...(initiation.redirect && initiation.redirect.fields === null
        ? { redirect_url: initiation.redirect.url }
        : {}),
    },
  });
  const attached = await deps.db.withTx(input.actorId, (client) =>
    deps.repo.attachProviderRef(client, payment.id, initiation.providerRef, evidence),
  );
  if (!attached) {
    throw new AppError('PAYMENT_STATUS_CONFLICT', {
      reason: 'attempt_no_longer_pending',
      provider: input.method,
    });
  }
  return initiation.redirect;
}
