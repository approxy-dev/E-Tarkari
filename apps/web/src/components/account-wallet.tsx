'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  formatAccountDate,
  formatLedgerAmount,
  isTopupStubError,
  judgeTopupAmount,
  ledgerDirection,
  mergeLedgerPage,
  type TopupMethod,
  type WalletLedgerEntry,
} from '../lib/account';
import { getApiClient } from '../lib/api';
import type { AppConfig } from '../lib/checkout';
import { enabledOnlineMethods, onlineMethodEnabled } from '../lib/online-payment';
import { formatCardMoney } from '../lib/discovery';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import { localePath } from '../lib/i18n';
import {
  AccountShell,
  accountCardClass,
  accountErrorClass,
  accountInputClass,
  accountLabelClass,
} from './account-shell';
import {
  EmptyState,
  SectionError,
  primaryButtonClass,
  secondaryButtonClass,
} from './discovery-states';
import { useI18n } from './i18n-provider';
import { initiateAndHandOff } from './online-payment-panel';

/**
 * Wallet (T8.07, API T5.04): balance + keyset ledger with
 * bilingual reason labels, and the top-up form. Top-up methods
 * follow public config (T11.06): a provider the deployment has
 * enabled is selectable and initiation hands off to it (signed
 * form POST / redirect, return landing polls the ledger for the
 * credit); a disabled provider renders disabled coming-soon
 * exactly as before, and no success is ever faked.
 */
export function LedgerRow({ entry }: { entry: WalletLedgerEntry }) {
  const { locale, t } = useI18n();
  const direction = ledgerDirection(entry.amount);
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 border-b border-line py-4 last:border-b-0">
      <div>
        <p className="font-medium text-ink">{t(`web.account.wallet.reason.${entry.reason}`)}</p>
        <p className="mt-0.5 text-sm text-ink-muted">
          {formatAccountDate(entry.createdAt, locale)}
        </p>
        <p className="mt-0.5 text-sm text-ink-muted">
          {t('web.account.wallet.balanceAfter', {
            amount: formatCardMoney(entry.balanceAfter, locale),
          })}
        </p>
        {entry.orderId !== null ? (
          <Link
            href={localePath(locale, `/orders/${entry.orderId}`)}
            className="mt-1 inline-block text-sm font-medium text-brand-800 underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            {t('web.account.wallet.viewOrder')}
          </Link>
        ) : null}
      </div>
      <p
        className={`text-lg font-bold ${
          direction === 'credit'
            ? 'text-brand-800'
            : direction === 'debit'
              ? 'text-ink'
              : 'text-ink-muted'
        }`}
      >
        {formatLedgerAmount(entry.amount, locale)}
      </p>
    </li>
  );
}

export function TopupForm() {
  const { locale, t } = useI18n();
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<TopupMethod>('esewa');
  const [amountError, setAmountError] = useState<'invalid' | 'range' | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [config, setConfig] = useState<AppConfig | null>(null);
  const submittingRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    getApiClient()
      .operations.getAppConfig()
      .then((result) => {
        if (cancelled) return;
        setConfig(result);
        // Default to an enabled provider when the initial pick is off.
        const enabled = enabledOnlineMethods(result);
        if (enabled.length > 0) {
          setMethod((current) => (enabled.includes(current) ? current : enabled[0]!));
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const topupLive = enabledOnlineMethods(config).length > 0;
  const methodLive = onlineMethodEnabled(config, method);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!methodLive || submittingRef.current) return;
    const judgement = judgeTopupAmount(amount);
    setAmountError(judgement.error);
    setFormError(null);
    if (judgement.amount === null) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      await initiateAndHandOff({
        kind: 'topup',
        orderId: null,
        method,
        amount: judgement.amount,
      });
      // The browser is leaving for the provider; keep submitting
      // set so a second tap cannot race the navigation.
    } catch (error) {
      submittingRef.current = false;
      setSubmitting(false);
      setFormError(
        error instanceof Error && error.message === 'handoff-missing'
          ? t('web.payments.handoffMissing')
          : isTopupStubError(error)
            ? t('web.account.wallet.topupUnavailable')
            : renderApiError(error, locale).message,
      );
    }
  };

  const methods: TopupMethod[] = ['esewa', 'khalti'];
  return (
    <form onSubmit={(event) => void submit(event)} noValidate className="space-y-4">
      <p className="text-sm text-ink-muted">
        {t(
          topupLive
            ? 'web.account.wallet.topupDescriptionLive'
            : 'web.account.wallet.topupDescription',
        )}
      </p>
      <div>
        <label htmlFor="wallet-topup-amount" className={accountLabelClass}>
          {t('web.account.wallet.amount')}
        </label>
        <input
          id="wallet-topup-amount"
          type="text"
          inputMode="decimal"
          value={amount}
          disabled={!topupLive}
          aria-invalid={amountError !== null}
          aria-describedby={
            amountError !== null ? 'wallet-topup-amount-error' : 'wallet-topup-amount-hint'
          }
          onChange={(event) => setAmount(event.target.value)}
          className={`${accountInputClass} mt-1 max-w-xs`}
        />
        <p id="wallet-topup-amount-hint" className="mt-1 text-sm text-ink-muted">
          {t('web.account.wallet.amountHint')}
        </p>
        {amountError !== null ? (
          <p id="wallet-topup-amount-error" role="alert" className={accountErrorClass}>
            {t(
              amountError === 'range'
                ? 'web.account.wallet.amountRange'
                : 'web.account.wallet.amountInvalid',
            )}
          </p>
        ) : null}
      </div>

      <fieldset>
        <legend className={accountLabelClass}>{t('web.account.wallet.method')}</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {methods.map((candidate) => {
            const enabled = onlineMethodEnabled(config, candidate);
            return (
              <label
                key={candidate}
                className={`flex items-center gap-2 rounded-lg border px-4 py-2 ${
                  enabled
                    ? 'cursor-pointer border-line bg-surface text-ink focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand-700'
                    : 'cursor-not-allowed border-line bg-neutral-100 text-ink-muted'
                }`}
              >
                <input
                  type="radio"
                  name="wallet-topup-method"
                  value={candidate}
                  checked={method === candidate}
                  disabled={!enabled}
                  onChange={() => setMethod(candidate)}
                  className="h-4 w-4 accent-brand-700"
                />
                {t(`order.${candidate}`)}
                {!enabled ? (
                  <span className="rounded-full bg-accent-100 px-2 py-0.5 text-xs font-semibold text-accent-700">
                    {t('web.checkout.comingSoon')}
                  </span>
                ) : null}
              </label>
            );
          })}
        </div>
      </fieldset>

      {formError !== null ? (
        <p role="alert" className="rounded-lg bg-danger-50 p-3 text-sm text-danger-700">
          {formError}
        </p>
      ) : !topupLive ? (
        <p role="status" className="text-sm text-ink-muted">
          {t('web.account.wallet.topupUnavailable')}
        </p>
      ) : null}

      <button type="submit" disabled={!methodLive || submitting} className={primaryButtonClass}>
        {submitting
          ? t('web.payments.redirecting', { method: t(`order.${method}`) })
          : t('web.account.wallet.topupButton')}
      </button>
    </form>
  );
}

export function AccountWallet() {
  const { locale, t } = useI18n();
  const [balance, setBalance] = useState<string | null>(null);
  const [entries, setEntries] = useState<WalletLedgerEntry[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<RenderedApiError | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const seq = useRef(0);

  const load = useCallback(
    async (cursor: string | null) => {
      const mine = ++seq.current;
      if (cursor !== null) setLoadingMore(true);
      try {
        const wallet = await getApiClient().operations.getWallet({
          query: { limit: 20, ...(cursor === null ? {} : { cursor }) },
        });
        if (mine !== seq.current) return;
        setBalance(wallet.balance);
        setEntries((current) =>
          cursor === null || current === null
            ? wallet.ledger.items
            : mergeLedgerPage(current, wallet.ledger.items),
        );
        setNextCursor(wallet.ledger.nextCursor);
        setError(null);
        setLoadMoreError(null);
      } catch (caught) {
        if (mine !== seq.current) return;
        if (cursor === null) setError(renderApiError(caught, locale));
        else setLoadMoreError(renderApiError(caught, locale));
      } finally {
        if (mine === seq.current) setLoadingMore(false);
      }
    },
    [locale],
  );

  useEffect(() => {
    void load(null);
  }, [load]);

  return (
    <AccountShell
      title={t('web.account.wallet.title')}
      description={t('web.account.wallet.description')}
    >
      {entries === null && error === null ? (
        <p role="status" className="text-ink-muted">
          {t('common.loading')}
        </p>
      ) : error !== null && entries === null ? (
        <SectionError
          title={t('web.account.wallet.errorTitle')}
          error={error}
          onRetry={() => void load(null)}
        />
      ) : entries !== null && balance !== null ? (
        <>
          <div className={`${accountCardClass} bg-brand-50`}>
            <p className="text-sm font-medium text-ink-muted">
              {t('web.account.wallet.balanceLabel')}
            </p>
            <p className="mt-1 text-4xl font-bold text-brand-900">
              {formatCardMoney(balance, locale)}
            </p>
          </div>

          <section aria-labelledby="wallet-ledger-title" className={`${accountCardClass} mt-6`}>
            <h2 id="wallet-ledger-title" className="text-lg font-semibold text-brand-900">
              {t('web.account.wallet.ledgerTitle')}
            </h2>
            {entries.length === 0 ? (
              <div className="mt-4">
                <EmptyState
                  title={t('web.account.wallet.emptyTitle')}
                  description={t('web.account.wallet.emptyDescription')}
                />
              </div>
            ) : (
              <ul className="mt-2">
                {entries.map((entry) => (
                  <LedgerRow key={entry.id} entry={entry} />
                ))}
              </ul>
            )}
            {loadMoreError !== null ? (
              <p role="alert" className="mt-4 text-sm text-danger-700">
                {loadMoreError.message}
              </p>
            ) : null}
            {nextCursor !== null ? (
              <div className="mt-4 text-center">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => void load(nextCursor)}
                  className={secondaryButtonClass}
                >
                  {loadingMore
                    ? t('web.account.wallet.loadingMore')
                    : t('web.account.wallet.loadMore')}
                </button>
              </div>
            ) : null}
          </section>

          <section aria-labelledby="wallet-topup-title" className={`${accountCardClass} mt-6`}>
            <h2 id="wallet-topup-title" className="text-lg font-semibold text-brand-900">
              {t('web.account.wallet.topupTitle')}
            </h2>
            <TopupForm />
          </section>
        </>
      ) : null}
    </AccountShell>
  );
}
