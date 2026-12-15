'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { localizeDigits } from '@etarkari/shared/i18n';
import { getApiClient } from '../lib/api';
import { formatQuantityLabel, localizedName, type CatalogVariant } from '../lib/catalog';
import type { PlaceOrderResponse } from '../lib/checkout';
import { recallPlacement } from '../lib/confirmation';
import { formatCardMoney } from '../lib/discovery';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import { localePath } from '../lib/i18n';
import { isOnlineMethod } from '../lib/online-payment';
import { primaryButtonClass, secondaryButtonClass } from './discovery-states';
import { useI18n } from './i18n-provider';
import { PayOnlinePanel } from './online-payment-panel';

/**
 * Order confirmation (T8.05): order number, totals, and the
 * delivery code — shown once, from the placement response handed
 * over in memory (`lib/confirmation`), with a save-it warning.
 * The code is never persisted or put in the URL; on refresh or a
 * direct visit it is gone by design, and this page falls back to
 * the order read and says so plainly instead of pretending.
 * T8.06: the primary action now links to the order detail
 * (live status/tracking); the code itself never travels there.
 */
interface ConfirmationView {
  orderNumber: string;
  storeName: string | null;
  total: string;
  paymentMethod: PlaceOrderResponse['paymentMethod'];
  paymentStatus: string;
  scheduledFor: string | null;
  deliveryCode: string | null;
  items: Array<{
    variantId: string;
    productNameEn: string;
    productNameNe: string;
    variantNameEn: string;
    variantNameNe: string;
    quantity: string;
    unit: string;
    lineTotal: string;
  }>;
}

export function OrderConfirmation({ orderId }: { orderId: string }) {
  const { locale, t } = useI18n();
  const [view, setView] = useState<ConfirmationView | null>(null);
  const [error, setError] = useState<RenderedApiError | null>(null);

  useEffect(() => {
    const placed = recallPlacement(orderId);
    if (placed !== null) {
      setView({
        orderNumber: placed.orderNumber,
        storeName: null,
        total: placed.total,
        paymentMethod: placed.paymentMethod,
        paymentStatus: placed.paymentStatus,
        scheduledFor: placed.scheduledFor,
        deliveryCode: placed.deliveryCode,
        items: placed.items,
      });
      // Enrich with the store name; the code above stays the one
      // from placement (the order read never carries it).
      void getApiClient()
        .operations.getOrder({ path: { id: orderId } })
        .then((order) =>
          setView((current) =>
            current === null
              ? current
              : {
                  ...current,
                  storeName: localizedName(order.store.nameEn, order.store.nameNe, locale),
                },
          ),
        )
        .catch(() => undefined);
      return;
    }
    void getApiClient()
      .operations.getOrder({ path: { id: orderId } })
      .then((order) =>
        setView({
          orderNumber: order.orderNumber,
          storeName: localizedName(order.store.nameEn, order.store.nameNe, locale),
          total: order.total,
          paymentMethod: order.paymentMethod,
          paymentStatus: order.paymentStatus,
          scheduledFor: order.scheduledFor,
          deliveryCode: null,
          items: order.items,
        }),
      )
      .catch((caught: unknown) => setError(renderApiError(caught, locale)));
  }, [orderId, locale]);

  if (error !== null) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12">
        <div role="alert" className="rounded-xl border border-line bg-surface p-6 text-center">
          <p className="font-medium text-ink">{t('web.checkout.confirmationError')}</p>
          <p className="mt-1 text-sm text-ink-muted">{error.message}</p>
          <Link
            href={localePath(locale, '/stores')}
            className={`${primaryButtonClass} mt-4 inline-block`}
          >
            {t('web.cart.continueShopping')}
          </Link>
        </div>
      </div>
    );
  }
  if (view === null) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12" role="status">
        <p className="text-ink-muted">{t('web.checkout.confirmationLoading')}</p>
      </div>
    );
  }

  const orderNumber = localizeDigits(view.orderNumber, locale === 'ne');
  const scheduled =
    view.scheduledFor === null
      ? null
      : new Intl.DateTimeFormat(locale === 'ne' ? 'ne-NP' : 'en-GB', {
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(new Date(view.scheduledFor));

  return (
    <div className="mx-auto max-w-2xl px-4 py-10">
      <div className="rounded-xl border border-line bg-surface p-6 shadow-card">
        <h1 className="text-[26px] font-extrabold tracking-tight text-ink sm:text-[32px]">
          {t('web.checkout.confirmationTitle')}
        </h1>
        <p className="mt-2 text-ink">
          {view.storeName !== null
            ? t('web.checkout.confirmationDescription', { orderNumber, store: view.storeName })
            : t('web.checkout.confirmationDescriptionNoStore', { orderNumber })}
        </p>
        <p className="mt-1 text-sm text-ink-muted">
          {t('web.checkout.orderNumber', { orderNumber })}
          {' · '}
          {t(`order.${view.paymentMethod}`)}
          {' · '}
          {t('web.checkout.paymentStatus', {
            status:
              view.paymentStatus === 'paid'
                ? t('web.checkout.paymentPaid')
                : t('web.checkout.paymentPending'),
          })}
        </p>
        {scheduled !== null ? (
          <p className="mt-1 text-sm text-ink-muted">
            {t('web.checkout.scheduledFor', { time: scheduled })}
          </p>
        ) : null}

        {view.deliveryCode !== null ? (
          <div className="mt-6 rounded-xl border border-brand-200 bg-brand-50 p-5 text-center">
            <p className="text-sm font-medium text-brand-900">{t('order.deliveryCode')}</p>
            <p
              className="mt-1 text-5xl font-bold tracking-[0.3em] text-brand-900"
              aria-label={view.deliveryCode.split('').join(' ')}
            >
              {localizeDigits(view.deliveryCode, locale === 'ne')}
            </p>
            <p className="mx-auto mt-3 max-w-md text-sm text-brand-900">
              {t('web.checkout.deliveryCodeWarning')}
            </p>
            <p className="mt-1 text-sm text-brand-900">{t('order.deliveryCodeHelp')}</p>
          </div>
        ) : (
          <p role="alert" className="mt-6 rounded-lg bg-amber-50 p-4 text-sm text-amber-900">
            {t('web.checkout.deliveryCodeUnavailable')}
          </p>
        )}

        <ul className="mt-6 divide-y divide-line">
          {view.items.map((item) => (
            <li key={item.variantId} className="flex justify-between gap-3 py-2">
              <span className="text-ink">
                {localizedName(item.productNameEn, item.productNameNe, locale)}
                <span className="block text-sm text-ink-muted">
                  {localizedName(item.variantNameEn, item.variantNameNe, locale)}
                  {' · '}
                  {formatQuantityLabel(
                    item.quantity,
                    item.unit as CatalogVariant['unit'],
                    locale,
                    t,
                  )}
                </span>
              </span>
              <span className="font-medium text-ink">
                {formatCardMoney(item.lineTotal, locale)}
              </span>
            </li>
          ))}
        </ul>
        <div className="flex justify-between border-t border-line pt-3 text-lg font-bold text-ink">
          <span>{t('order.total')}</span>
          <span>{formatCardMoney(view.total, locale)}</span>
        </div>

        {isOnlineMethod(view.paymentMethod) && view.paymentStatus !== 'paid' ? (
          <PayOnlinePanel
            orderId={orderId}
            preferredMethod={view.paymentMethod}
            showCodeWarning={view.deliveryCode !== null}
          />
        ) : null}

        <div className="mt-6 flex flex-wrap gap-3">
          <Link href={localePath(locale, `/orders/${orderId}`)} className={primaryButtonClass}>
            {t('web.checkout.viewOrder')}
          </Link>
          <Link href={localePath(locale, '/stores')} className={secondaryButtonClass}>
            {t('web.cart.continueShopping')}
          </Link>
          <Link href={localePath(locale, '/account')} className={secondaryButtonClass}>
            {t('web.checkout.viewAccount')}
          </Link>
        </div>
      </div>
    </div>
  );
}
