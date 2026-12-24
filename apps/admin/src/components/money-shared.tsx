'use client';

import { localizeDigits } from '@etarkari/shared/i18n';
import { formatMoney } from '@etarkari/shared/money';
import type { OfferApproval, SettlementStatus } from '../lib/store-money';
import { useI18n } from './i18n-provider';
import { StatusBadge } from './store-section';

/** Shared money-screen rendering helpers (T9.05): formatters + badges. */

export function useMoneyFormatters() {
  const { locale, t } = useI18n();
  const tag = locale === 'ne' ? 'ne-NP-u-nu-latn' : 'en-NP';
  const digits = (value: string) => localizeDigits(value, locale === 'ne');
  return {
    locale,
    t,
    digits,
    /** API money string → localised "Rs …" (never re-computed). */
    money: (amount: string) => formatMoney(amount, { devanagariDigits: locale === 'ne' }),
    /** Sheet money: "Rs 375" — paisa only when the amount has any. */
    moneySheet: (amount: string) =>
      formatMoney(amount, {
        devanagariDigits: locale === 'ne',
        showPaisa: !/\.0+$/.test(amount.trim()),
      }),
    /** Kathmandu wall-clock for an ISO timestamp, with year (money records). */
    timestamp: (value: string) =>
      new Intl.DateTimeFormat(tag, {
        timeZone: 'Asia/Kathmandu',
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      }).format(new Date(value)),
    /** A `YYYY-MM-DD` Kathmandu day, rendered as a date (no tz shift). */
    day: (value: string) =>
      new Intl.DateTimeFormat(tag, {
        timeZone: 'UTC',
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      }).format(new Date(`${value}T00:00:00.000Z`)),
  };
}

const APPROVAL_TONES: Record<OfferApproval, 'ok' | 'warn' | 'danger'> = {
  approved: 'ok',
  pending: 'warn',
  rejected: 'danger',
};

/** Offer approval badge: label always names the state, never colour alone. */
export function ApprovalBadge({ approval }: { approval: OfferApproval }) {
  const { t } = useI18n();
  return (
    <StatusBadge tone={APPROVAL_TONES[approval]}>
      {t(`console.offers.approval.${approval}`)}
    </StatusBadge>
  );
}

const SETTLEMENT_TONES: Record<SettlementStatus, 'ok' | 'warn' | 'danger' | 'muted'> = {
  paid: 'ok',
  pending: 'warn',
  processing: 'muted',
  failed: 'danger',
};

/** Settlement status badge: label always names the state. */
export function SettlementStatusBadge({ status }: { status: SettlementStatus }) {
  const { t } = useI18n();
  return (
    <StatusBadge tone={SETTLEMENT_TONES[status]}>
      {t(`console.settlements.status.${status}`)}
    </StatusBadge>
  );
}
