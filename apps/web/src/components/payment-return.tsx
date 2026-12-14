'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getApiClient } from '../lib/api';
import { localePath } from '../lib/i18n';
import {
  PAYMENT_POLL_INTERVAL_MS,
  PENDING_PAYMENT_KEY,
  judgePaymentPoll,
  orderPaymentVerdict,
  parsePendingPayment,
  parseReturnParams,
  topupCreditFound,
  type PaymentVerdict,
  type PendingOnlinePayment,
} from '../lib/online-payment';
import { EmptyState, primaryButtonClass, secondaryButtonClass } from './discovery-states';
import { useI18n } from './i18n-provider';
import { clearPendingPayment } from './online-payment-panel';

/**
 * Payment return landing (T11.06): where `PAYMENT_RETURN_REDIRECT_URL`
 * sends the browser after the API return route judged the provider
 * callback (`?paymentId=…&outcome=paid|failed|duplicate`; eSewa's
 * failure landing carries `outcome=failed` and no payment id).
 *
 * The outcome parameter is a hint, never the verdict — anyone can
 * type it. The page re-reads the payment (order payments list, or
 * the wallet ledger for a top-up credit) and polls until decided
 * or the budget runs out. A `failed` hint with a still-pending
 * record is eSewa's failure landing: the attempt stays pending
 * server-side until superseded, so after a few confirming polls
 * the page says "not completed" and offers a retry, which
 * supersedes it. A timeout says "still being confirmed — do not
 * pay again" rather than guessing either way.
 */

type LandingState =
  | { kind: 'verifying' }
  | { kind: 'paid'; pending: PendingOnlinePayment | null }
  | { kind: 'failed'; pending: PendingOnlinePayment | null }
  | { kind: 'pending'; pending: PendingOnlinePayment | null };

/** Polls a `failed` hint gets to be contradicted by a paid verdict. */
const FAILED_HINT_POLLS = 3;

export function PaymentReturn({
  outcome: rawOutcome,
  paymentId: rawPaymentId,
}: {
  outcome: string | null;
  paymentId: string | null;
}) {
  const { locale, t } = useI18n();
  const [state, setState] = useState<LandingState>({ kind: 'verifying' });
  const [round, setRound] = useState(0);
  const pendingRef = useRef<PendingOnlinePayment | null>(null);

  const poll = useCallback(async () => {
    const hint = parseReturnParams({ outcome: rawOutcome, paymentId: rawPaymentId });
    let pending = pendingRef.current;
    if (pending === null) {
      try {
        pending = parsePendingPayment(
          window.sessionStorage.getItem(PENDING_PAYMENT_KEY),
          Date.now(),
        );
      } catch {
        pending = null;
      }
      pendingRef.current = pending;
    }
    // The stored record is the trip this browser took; the hint's
    // payment id must agree with it before either is polled.
    const paymentId = pending?.paymentId ?? hint.paymentId;
    if (pending === null || paymentId === null || paymentId !== pending.paymentId) {
      // No record to verify against (different browser, cleared
      // storage, direct visit): show the hint's copy without
      // claiming a verdict, and point at the order/wallet reads.
      setState(
        hint.outcome === 'failed'
          ? { kind: 'failed', pending: null }
          : { kind: 'pending', pending: null },
      );
      return;
    }

    const api = getApiClient();
    for (let attempt = 1; ; attempt += 1) {
      let verdict: PaymentVerdict | null = null;
      try {
        if (pending.kind === 'order' && pending.orderId !== null) {
          const payments = await api.operations.listOrderPayments({
            path: { id: pending.orderId },
          });
          verdict = orderPaymentVerdict(payments.items, pending.paymentId);
        } else {
          const wallet = await api.operations.getWallet({ query: { limit: 20 } });
          verdict = topupCreditFound(wallet.ledger.items, pending.paymentId) ? 'paid' : null;
        }
      } catch {
        verdict = null;
      }

      const decision = judgePaymentPoll({ verdict, attempts: attempt });
      if (decision === 'paid' || decision === 'failed') {
        clearPendingPayment();
        setState({ kind: decision, pending });
        return;
      }
      if (hint.outcome === 'failed' && attempt >= FAILED_HINT_POLLS) {
        // eSewa failure landing: no signed payload judged the
        // attempt, so it reads pending — but the customer is
        // telling us, via the provider, that it did not complete.
        // Keep the record: a retry initiation supersedes it.
        setState({ kind: 'failed', pending });
        return;
      }
      if (decision === 'timeout') {
        setState({ kind: 'pending', pending });
        return;
      }
      await new Promise((resolve) => window.setTimeout(resolve, PAYMENT_POLL_INTERVAL_MS));
    }
  }, [rawOutcome, rawPaymentId]);

  useEffect(() => {
    void poll();
  }, [poll, round]);

  const pending = state.kind === 'verifying' ? null : state.pending;
  const orderHref =
    pending?.kind === 'order' && pending.orderId !== null
      ? localePath(locale, `/orders/${pending.orderId}`)
      : null;
  const walletHref = localePath(locale, '/account/wallet');

  return (
    <div className="mx-auto max-w-2xl px-4 py-10">
      <div className="rounded-xl border border-line bg-surface p-6 shadow-card">
        {state.kind === 'verifying' ? (
          <div role="status">
            <h1 className="text-3xl font-bold tracking-tight text-brand-900">
              {t('web.payments.verifyingTitle')}
            </h1>
            <p className="mt-2 text-ink">{t('web.payments.verifyingBody')}</p>
          </div>
        ) : state.kind === 'paid' ? (
          <div role="status">
            <h1 className="text-3xl font-bold tracking-tight text-brand-900">
              {t('web.payments.paidTitle')}
            </h1>
            <p className="mt-2 text-ink">
              {t(
                pending?.kind === 'topup'
                  ? 'web.payments.paidTopupBody'
                  : 'web.payments.paidOrderBody',
              )}
            </p>
          </div>
        ) : state.kind === 'failed' ? (
          <div role="alert">
            <h1 className="text-3xl font-bold tracking-tight text-brand-900">
              {t('web.payments.failedTitle')}
            </h1>
            <p className="mt-2 text-ink">{t('web.payments.failedBody')}</p>
          </div>
        ) : (
          <div role="status">
            <h1 className="text-3xl font-bold tracking-tight text-brand-900">
              {t('web.payments.pendingTitle')}
            </h1>
            <p className="mt-2 text-ink">{t('web.payments.pendingBody')}</p>
          </div>
        )}

        {state.kind !== 'verifying' ? (
          <div className="mt-6 flex flex-wrap gap-3">
            {orderHref !== null ? (
              <Link href={orderHref} className={primaryButtonClass}>
                {state.kind === 'failed' ? t('web.payments.tryAgain') : t('web.payments.viewOrder')}
              </Link>
            ) : null}
            <Link
              href={walletHref}
              className={orderHref === null ? primaryButtonClass : secondaryButtonClass}
            >
              {pending?.kind === 'topup' && state.kind === 'failed'
                ? t('web.payments.tryAgain')
                : t('web.payments.viewWallet')}
            </Link>
            {state.kind === 'pending' && pending !== null ? (
              <button
                type="button"
                className={secondaryButtonClass}
                onClick={() => {
                  setState({ kind: 'verifying' });
                  setRound((current) => current + 1);
                }}
              >
                {t('web.payments.checkAgain')}
              </button>
            ) : null}
          </div>
        ) : null}

        {state.kind === 'pending' && pending === null ? (
          <div className="mt-6">
            <EmptyState
              title={t('web.payments.returnTitle')}
              description={t('web.payments.pendingBody')}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}
