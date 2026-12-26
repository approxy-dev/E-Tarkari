'use client';

import { useEffect, useRef, useState } from 'react';
import { getApiClient } from '../lib/api';
import { mintIdempotencyKey, type AppConfig } from '../lib/checkout';
import { renderApiError } from '../lib/errors';
import {
  INITIATION_ATTEMPT_KEY,
  PENDING_PAYMENT_KEY,
  enabledOnlineMethods,
  initiationAttemptFor,
  initiationScope,
  judgeHandoff,
  onlineMethodEnabled,
  parseInitiationAttempt,
  serializePendingPayment,
  type OnlineMethod,
  type PaymentRedirect,
  type PendingOnlinePayment,
} from '../lib/online-payment';
import { primaryButtonClass, secondaryButtonClass } from './discovery-states';
import { useI18n } from './i18n-provider';

/**
 * Online payment initiation + provider handoff (T11.06), shared by
 * checkout confirmation, order detail and wallet top-up.
 *
 * The shape: initiation answers a `redirect` — signed form fields
 * (eSewa) are POSTed by building a real form, a fieldless URL
 * (Khalti) is navigated to. Before leaving, the pending payment
 * and the initiation idempotency key are kept in sessionStorage:
 * the return landing (`/payments/return`) polls the right record,
 * and a retry after a lost response replays the same payment
 * instead of superseding the attempt the customer may be paying.
 *
 * When public config enables no provider, the panel renders
 * nothing; checkout still offers eSewa as a selectable method
 * whose place-order action answers not-configured.
 */

function readStored(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStored(key: string, value: string | null): void {
  try {
    if (value === null) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, value);
  } catch {
    // Private mode: the in-page flow still works; only the return
    // landing loses its pointer and falls back to outcome copy.
  }
}

/** Sends the browser to the provider. False when there is no usable handoff. */
export function performHandoff(redirect: PaymentRedirect | null): boolean {
  const decision = judgeHandoff(redirect);
  if (decision.kind === 'missing') return false;
  if (decision.kind === 'redirect') {
    window.location.assign(decision.url);
    return true;
  }
  const form = document.createElement('form');
  form.method = 'post';
  form.action = decision.url;
  form.referrerPolicy = 'no-referrer';
  for (const [name, value] of decision.fields) {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = name;
    input.value = value;
    form.appendChild(input);
  }
  document.body.appendChild(form);
  form.submit();
  return true;
}

export interface InitiationResult {
  paymentId: string;
  redirect: PaymentRedirect | null;
  status: string;
  amount: string;
}

/**
 * Runs one initiation (order payment or wallet top-up) with the
 * stored idempotency key for its scope, records the pending
 * payment, and performs the provider handoff. Throws the API
 * error, or `Error('handoff-missing')` when initiation answered
 * nothing to send the customer to (nothing was charged; the
 * attempt stays pending server-side and a retry replays it).
 */
export async function initiateAndHandOff(input: {
  kind: 'order' | 'topup';
  orderId: string | null;
  method: OnlineMethod;
  /** Top-up amount; order payments charge the order total server-side. */
  amount: string | null;
}): Promise<InitiationResult> {
  const scope = initiationScope({
    kind: input.kind,
    orderId: input.orderId,
    method: input.method,
    amount: input.amount ?? '',
  });
  const attempt = initiationAttemptFor(
    parseInitiationAttempt(readStored(INITIATION_ATTEMPT_KEY)),
    scope,
    () => mintIdempotencyKey(() => window.crypto.randomUUID()),
  );
  writeStored(INITIATION_ATTEMPT_KEY, JSON.stringify(attempt));

  const api = getApiClient();
  const result: InitiationResult =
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
    paymentId: result.paymentId,
    orderId: input.orderId,
    method: input.method,
    amount: result.amount,
    createdAtMs: Date.now(),
  };
  writeStored(PENDING_PAYMENT_KEY, serializePendingPayment(pending));

  if (!performHandoff(result.redirect)) {
    throw new Error('handoff-missing');
  }
  return result;
}

/** Clears the pending/initiation records once a payment is decided. */
export function clearPendingPayment(): void {
  writeStored(PENDING_PAYMENT_KEY, null);
  writeStored(INITIATION_ATTEMPT_KEY, null);
}

/**
 * "Pay now" panel for an unpaid order (confirmation + order
 * detail). `preferredMethod` is the method chosen at checkout;
 * every enabled provider is offered, the preferred one first —
 * initiation switches the order's method server-side, so paying
 * a failed eSewa attempt by Khalti (or wallet-era COD order by
 * eSewa) is the same call. Renders nothing when no provider is
 * enabled or config has not loaded.
 */
export function PayOnlinePanel({
  orderId,
  preferredMethod,
  showCodeWarning,
}: {
  orderId: string;
  preferredMethod: OnlineMethod | null;
  showCodeWarning: boolean;
}) {
  const { locale, t } = useI18n();
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [busyMethod, setBusyMethod] = useState<OnlineMethod | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    getApiClient()
      .operations.getAppConfig()
      .then((result) => {
        if (!cancelled) setConfig(result);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const enabled = enabledOnlineMethods(config);
  if (enabled.length === 0) return null;
  const ordered =
    preferredMethod !== null && onlineMethodEnabled(config, preferredMethod)
      ? [preferredMethod, ...enabled.filter((method) => method !== preferredMethod)]
      : enabled;
  const primary = ordered[0]!;

  const pay = async (method: OnlineMethod) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusyMethod(method);
    setError(null);
    try {
      await initiateAndHandOff({ kind: 'order', orderId, method, amount: null });
      // The browser is leaving for the provider; keep the busy
      // state so a second tap cannot race the navigation.
    } catch (caught) {
      busyRef.current = false;
      setBusyMethod(null);
      setError(
        caught instanceof Error && caught.message === 'handoff-missing'
          ? t('web.payments.handoffMissing')
          : `${t('web.payments.initiationFailed')} ${renderApiError(caught, locale).message}`,
      );
    }
  };

  return (
    <section
      aria-labelledby="pay-online-title"
      className="mt-6 rounded-xl border border-brand-200 bg-brand-50 p-5"
    >
      <h2 id="pay-online-title" className="text-lg font-bold text-brand-900">
        {t('web.payments.payNowTitle')}
      </h2>
      <p className="mt-1 text-sm text-brand-900">
        {t(showCodeWarning ? 'web.payments.payNowBody' : 'web.payments.payNowBodyNoCode', {
          method: t(`order.${primary}`),
        })}
      </p>
      {error !== null ? (
        <p role="alert" className="mt-3 rounded-lg bg-danger-50 p-3 text-sm text-danger-700">
          {error}
        </p>
      ) : null}
      <div className="mt-4 flex flex-wrap gap-3">
        {ordered.map((method, index) => (
          <button
            key={method}
            type="button"
            disabled={busyMethod !== null}
            onClick={() => void pay(method)}
            className={index === 0 ? primaryButtonClass : secondaryButtonClass}
          >
            {busyMethod === method
              ? t('web.payments.redirecting', { method: t(`order.${method}`) })
              : t('web.payments.payNow', { method: t(`order.${method}`) })}
          </button>
        ))}
      </div>
    </section>
  );
}
