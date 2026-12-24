'use client';

import { localizeDigits } from '@etarkari/shared/i18n';
import { formatMoney } from '@etarkari/shared/money';
import { formatQuantity } from '@etarkari/shared/quantity';
import { baseUnitEquivalent, type OrderStatus, type ProductUnit } from '../lib/orders';
import { useI18n } from './i18n-provider';
import { StatusBadge } from './store-section';

/** Shared order rendering helpers (T9.04): locale formatters + badges. */

export function useOrderFormatters() {
  const { locale, t } = useI18n();
  const tag = locale === 'ne' ? 'ne-NP' : 'en-NP';
  const digits = (value: string) => localizeDigits(value, locale === 'ne');
  return {
    locale,
    t,
    money: (amount: string) => formatMoney(amount, { devanagariDigits: locale === 'ne' }),
    /** Sheet money: "Rs 375" — paisa only when the amount has any. */
    moneySheet: (amount: string) =>
      formatMoney(amount, {
        devanagariDigits: locale === 'ne',
        showPaisa: !/\.0+$/.test(amount.trim()),
      }),
    /** Kathmandu wall-clock for an ISO timestamp. */
    timestamp: (value: string) =>
      new Intl.DateTimeFormat(tag, {
        timeZone: 'Asia/Kathmandu',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      }).format(new Date(value)),
    /** "2.1 kg (= 2100 g)" — sold unit plus exact base-unit equivalent. */
    quantityWithBase: (quantity: string, unit: ProductUnit) => {
      const sold = `${digits(formatQuantity(quantity))} ${t(`console.orders.units.${unit}`)}`;
      const base = baseUnitEquivalent(quantity, unit);
      if (base === null) return sold;
      const equivalent = t('console.orders.weigh.equivalent', {
        quantity: digits(formatQuantity(base.quantity)),
        unit: t(`console.orders.units.${base.unit}`),
      });
      return `${sold} (${equivalent})`;
    },
    quantity: (quantity: string, unit: ProductUnit) =>
      `${digits(formatQuantity(quantity))} ${t(`console.orders.units.${unit}`)}`,
    digits,
  };
}

const STATUS_TONES: Record<OrderStatus, 'ok' | 'warn' | 'danger' | 'muted'> = {
  pending: 'warn',
  accepted: 'ok',
  preparing: 'ok',
  ready_for_pickup: 'ok',
  rider_assigned: 'muted',
  picked_up: 'muted',
  delivered: 'ok',
  cancelled: 'danger',
  rejected: 'danger',
};

/** Order status badge: label always names the state, never colour alone. */
export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  const { t } = useI18n();
  return (
    <StatusBadge tone={STATUS_TONES[status]}>{t(`console.orders.status.${status}`)}</StatusBadge>
  );
}
