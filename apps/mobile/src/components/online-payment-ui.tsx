import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, StyleSheet } from 'react-native';
import { Text } from './text';
import { apiBaseUrl, getApiClient } from '../lib/api';
import { useApp } from '../lib/app-provider';
import { renderApiError } from '../lib/errors';
import { mintIdempotencyKey, randomUuid } from '../lib/checkout';
import {
  INITIATION_ATTEMPT_KEY,
  PAYMENT_POLL_INTERVAL_MS,
  PENDING_PAYMENT_KEY,
  enabledOnlineMethods,
  initiationAttemptFor,
  initiationScope,
  judgeMobileHandoff,
  judgePaymentPoll,
  onlineMethodEnabled,
  orderPaymentVerdict,
  parseInitiationAttempt,
  parsePendingPayment,
  serializePendingPayment,
  topupCreditFound,
  type OnlineMethod,
  type PaymentVerdict,
  type PendingOnlinePayment,
} from '../lib/online-payment';
import { getPersistentStore } from '../lib/persistent-store';
import { theme } from '../lib/theme';
import { Card, CardTitle } from './checkout-ui';
import { ErrorBanner, InfoBanner, PrimaryButton, SecondaryButton } from './ui';

/**
 * Online payment initiation, browser handoff and return
 * verification (T11.06), shared by confirmation, order detail and
 * wallet top-up — the mobile counterpart of web's
 * `online-payment-panel`.
 *
 * Transport: initiation answers a `redirect`; Khalti's payment
 * URL opens as-is, eSewa's signed form opens through the API
 * handoff page (`judgeMobileHandoff` — `Linking.openURL` cannot
 * POST). Before leaving, the pending payment and initiation
 * idempotency key are kept in the persistent store, so coming
 * back — or relaunching the app — can poll the right record, and
 * a retry replays the same payment instead of superseding the
 * attempt the customer may be paying.
 *
 * Verification never trusts the browser trip: the verdict comes
 * from re-reading the payment (order payments list / wallet
 * ledger), polled on return to the foreground and on a short
 * interval until decided or the budget runs out. When public
 * config enables no provider, the panel renders nothing;
 * checkout still offers eSewa as a selectable method whose
 * place-order action answers not-configured.
 */

export interface MobileInitiationResult {
  paymentId: string;
  status: string;
  amount: string;
  pending: PendingOnlinePayment;
}

/**
 * Runs one initiation with the stored idempotency key for its
 * scope, records the pending payment, and opens the provider
 * page. Throws the API error, or `Error('handoff-missing')` when
 * initiation answered nothing openable (nothing was charged; the
 * attempt stays pending server-side and a retry replays it).
 */
export async function initiateAndOpen(input: {
  kind: 'order' | 'topup';
  orderId: string | null;
  method: OnlineMethod;
  amount: string | null;
}): Promise<MobileInitiationResult> {
  const store = getPersistentStore();
  const scope = initiationScope({
    kind: input.kind,
    orderId: input.orderId,
    method: input.method,
    amount: input.amount ?? '',
  });
  const attempt = initiationAttemptFor(
    parseInitiationAttempt(await store.getItem(INITIATION_ATTEMPT_KEY).catch(() => null)),
    scope,
    () => mintIdempotencyKey(randomUuid),
  );
  await store.setItem(INITIATION_ATTEMPT_KEY, JSON.stringify(attempt)).catch(() => undefined);

  const api = getApiClient();
  const initiated =
    input.kind === 'order'
      ? await api.operations
          .initiateOrderPayment({
            path: { id: input.orderId ?? '' },
            headers: { 'Idempotency-Key': attempt.key },
            body: { method: input.method },
          })
          .then((payment) => ({
            paymentId: payment.id,
            redirect: payment.redirect,
            status: payment.status,
            amount: payment.amount,
          }))
      : await api.operations
          .initiateWalletTopup({
            headers: { 'Idempotency-Key': attempt.key },
            body: { amount: input.amount ?? '', method: input.method },
          })
          .then((topup) => ({
            paymentId: topup.id,
            redirect: topup.redirect,
            status: topup.status,
            amount: topup.amount,
          }));

  const pending: PendingOnlinePayment = {
    kind: input.kind,
    paymentId: initiated.paymentId,
    orderId: input.orderId,
    method: input.method,
    amount: initiated.amount,
    createdAtMs: Date.now(),
  };
  await store.setItem(PENDING_PAYMENT_KEY, serializePendingPayment(pending)).catch(() => undefined);

  const decision = judgeMobileHandoff(initiated.redirect, initiated.paymentId, apiBaseUrl());
  if (decision.kind === 'missing') throw new Error('handoff-missing');
  await Linking.openURL(decision.url);
  return {
    paymentId: initiated.paymentId,
    status: initiated.status,
    amount: initiated.amount,
    pending,
  };
}

/** The stored pending payment, when it is still the trip just taken. */
export async function readPendingPayment(): Promise<PendingOnlinePayment | null> {
  const raw = await getPersistentStore()
    .getItem(PENDING_PAYMENT_KEY)
    .catch(() => null);
  return parsePendingPayment(raw, Date.now());
}

export async function clearPendingPayment(): Promise<void> {
  const store = getPersistentStore();
  await store.removeItem(PENDING_PAYMENT_KEY).catch(() => undefined);
  await store.removeItem(INITIATION_ATTEMPT_KEY).catch(() => undefined);
}

/** One verification read: the payment's verdict, or null while unreadable. */
export async function readPaymentVerdict(
  pending: PendingOnlinePayment,
): Promise<PaymentVerdict | null> {
  const api = getApiClient();
  try {
    if (pending.kind === 'order' && pending.orderId !== null) {
      const payments = await api.operations.listOrderPayments({
        path: { id: pending.orderId },
      });
      return orderPaymentVerdict(payments.items, pending.paymentId);
    }
    const wallet = await api.operations.getWallet({ query: { limit: 20 } });
    return topupCreditFound(wallet.ledger.items, pending.paymentId) ? 'paid' : null;
  } catch {
    return null;
  }
}

export type VerificationState =
  | { kind: 'idle' }
  | { kind: 'awaiting'; pending: PendingOnlinePayment }
  | { kind: 'paid'; pending: PendingOnlinePayment }
  | { kind: 'failed'; pending: PendingOnlinePayment }
  | { kind: 'timeout'; pending: PendingOnlinePayment };

/**
 * Polls a pending payment to a verdict: immediately, on every
 * return to the foreground (the customer coming back from the
 * provider browser), and on the poll interval while awaiting.
 * `onDecided` fires once per decided payment so the host screen
 * can refresh its own reads (order detail, wallet balance).
 */
export function usePaymentVerification(onDecided?: (state: VerificationState) => void) {
  const [state, setState] = useState<VerificationState>({ kind: 'idle' });
  const stateRef = useRef(state);
  stateRef.current = state;
  const decidedRef = useRef(onDecided);
  decidedRef.current = onDecided;
  const attemptsRef = useRef(0);
  const pollingRef = useRef(false);

  const pollOnce = useCallback(async () => {
    const current = stateRef.current;
    if (current.kind !== 'awaiting' || pollingRef.current) return;
    pollingRef.current = true;
    try {
      attemptsRef.current += 1;
      const verdict = await readPaymentVerdict(current.pending);
      const decision = judgePaymentPoll({ verdict, attempts: attemptsRef.current });
      if (decision === 'paid' || decision === 'failed') {
        await clearPendingPayment();
        const next: VerificationState = { kind: decision, pending: current.pending };
        setState(next);
        decidedRef.current?.(next);
      } else if (decision === 'timeout') {
        setState({ kind: 'timeout', pending: current.pending });
      }
    } finally {
      pollingRef.current = false;
    }
  }, []);

  const awaitPayment = useCallback((pending: PendingOnlinePayment) => {
    attemptsRef.current = 0;
    setState({ kind: 'awaiting', pending });
  }, []);

  const checkAgain = useCallback(() => {
    const current = stateRef.current;
    if (current.kind !== 'timeout' && current.kind !== 'failed') return;
    attemptsRef.current = 0;
    setState({ kind: 'awaiting', pending: current.pending });
  }, []);

  const reset = useCallback(() => setState({ kind: 'idle' }), []);

  useEffect(() => {
    if (state.kind !== 'awaiting') return;
    void pollOnce();
    const timer = setInterval(() => void pollOnce(), PAYMENT_POLL_INTERVAL_MS);
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') void pollOnce();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [state.kind, pollOnce]);

  return { state, awaitPayment, checkAgain, reset };
}

/**
 * "Pay now" panel for an unpaid order (confirmation + order
 * detail). Renders nothing when no provider is enabled. After the
 * browser trip it shows the verification state; a paid verdict
 * tells the host to refresh, a failed one offers the retry (a
 * fresh initiation supersedes the failed attempt).
 */
export function PayOnlinePanel({
  orderId,
  preferredMethod,
  showCodeWarning,
  onPaid,
}: {
  orderId: string;
  preferredMethod: OnlineMethod | null;
  showCodeWarning: boolean;
  onPaid?: () => void;
}) {
  const { t, locale, config } = useApp();
  const [busyMethod, setBusyMethod] = useState<OnlineMethod | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);
  const paidRef = useRef(onPaid);
  paidRef.current = onPaid;
  const verification = usePaymentVerification((decided) => {
    if (decided.kind === 'paid') paidRef.current?.();
  });

  // A pending trip for this order (app relaunched mid-payment)
  // resumes verification instead of offering a second initiation.
  useEffect(() => {
    let cancelled = false;
    void readPendingPayment().then((pending) => {
      if (
        !cancelled &&
        pending !== null &&
        pending.kind === 'order' &&
        pending.orderId === orderId
      ) {
        verification.awaitPayment(pending);
      }
    });
    return () => {
      cancelled = true;
    };
    // Mount-only resume; awaitPayment is stable.
  }, [orderId]);

  const enabled = enabledOnlineMethods(config);
  if (enabled.length === 0 && verification.state.kind === 'idle') return null;
  const ordered =
    preferredMethod !== null && onlineMethodEnabled(config, preferredMethod)
      ? [preferredMethod, ...enabled.filter((method) => method !== preferredMethod)]
      : enabled;
  const primary = ordered[0];

  const pay = async (method: OnlineMethod) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusyMethod(method);
    setError(null);
    try {
      const result = await initiateAndOpen({ kind: 'order', orderId, method, amount: null });
      verification.awaitPayment(result.pending);
    } catch (caught) {
      setError(
        caught instanceof Error && caught.message === 'handoff-missing'
          ? t('web.payments.handoffMissing')
          : `${t('web.payments.initiationFailed')} ${renderApiError(caught, locale).message}`,
      );
    } finally {
      busyRef.current = false;
      setBusyMethod(null);
    }
  };

  const state = verification.state;
  return (
    <Card>
      <CardTitle title={t('web.payments.payNowTitle')} />
      {state.kind === 'paid' ? (
        <InfoBanner message={t('web.payments.paidOrderBody')} />
      ) : state.kind === 'awaiting' ? (
        <>
          <Text style={styles.note}>
            {t('mobile.payInBrowserBody', { method: t(`order.${state.pending.method}`) })}
          </Text>
          <Text style={styles.note}>{t('web.payments.verifyingBody')}</Text>
        </>
      ) : (
        <>
          {primary !== undefined ? (
            <Text style={styles.note}>
              {t(showCodeWarning ? 'web.payments.payNowBody' : 'web.payments.payNowBodyNoCode', {
                method: t(`order.${primary}`),
              })}
            </Text>
          ) : null}
          {state.kind === 'failed' ? <ErrorBanner message={t('web.payments.failedBody')} /> : null}
          {state.kind === 'timeout' ? (
            <>
              <InfoBanner message={t('web.payments.pendingBody')} />
              <SecondaryButton
                label={t('mobile.paymentCheckNow')}
                onPress={verification.checkAgain}
              />
            </>
          ) : null}
        </>
      )}
      {error !== null ? <ErrorBanner message={error} /> : null}
      {state.kind !== 'paid' && state.kind !== 'awaiting'
        ? ordered.map((method, index) =>
            index === 0 ? (
              <PrimaryButton
                key={method}
                label={
                  busyMethod === method
                    ? t('web.payments.redirecting', { method: t(`order.${method}`) })
                    : t('web.payments.payNow', { method: t(`order.${method}`) })
                }
                onPress={() => void pay(method)}
                disabled={busyMethod !== null}
                busy={busyMethod === method}
              />
            ) : (
              <SecondaryButton
                key={method}
                label={t('web.payments.payNow', { method: t(`order.${method}`) })}
                onPress={() => void pay(method)}
                disabled={busyMethod !== null}
              />
            ),
          )
        : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  note: { fontSize: 15, lineHeight: 22, color: theme.muted },
});
