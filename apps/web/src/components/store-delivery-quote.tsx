'use client';

import { useEffect, useState } from 'react';
import { getApiClient } from '../lib/api';
import type { DeliveryQuote } from '../lib/catalog';
import { formatCardMoney, formatDistance } from '../lib/discovery';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import { useI18n } from './i18n-provider';
import { useLocation } from './location-provider';

/**
 * Pin-priced delivery verdict for the store header (T8.04): the
 * exact fee/minimum/distance for the visitor's saved pin from
 * `GET /stores/{id}/delivery-quote`, or the invite to set one.
 * SSR cannot read the pin, so this is a client island inside the
 * server-rendered header; the fee tiers beside it are SSR truth
 * for everyone. The verdict wording matches the store cards.
 */
export function StoreDeliveryQuote({ storeId }: { storeId: string }) {
  const { locale, t } = useI18n();
  const { location, hydrated } = useLocation();
  const [quote, setQuote] = useState<DeliveryQuote | null>(null);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const lat = location?.lat ?? null;
  const lng = location?.lng ?? null;

  useEffect(() => {
    if (!hydrated || lat === null || lng === null) {
      setQuote(null);
      setError(null);
      return;
    }
    const controller = new AbortController();
    getApiClient()
      .operations.getDeliveryQuote({
        path: { id: storeId },
        query: { latitude: lat, longitude: lng },
        signal: controller.signal,
      })
      .then((result) => {
        setQuote(result);
        setError(null);
      })
      .catch((fetchError: unknown) => {
        if (controller.signal.aborted) return;
        setQuote(null);
        setError(renderApiError(fetchError, locale));
      });
    return () => controller.abort();
  }, [hydrated, lat, lng, storeId, locale]);

  if (!hydrated) return null;
  if (location === null) {
    return <p className="text-sm text-ink-muted">{t('web.store.setLocationForQuote')}</p>;
  }
  if (error !== null) {
    return (
      <p role="alert" className="text-sm text-danger-700">
        {t('web.store.quoteError')} {error.message}
      </p>
    );
  }
  if (quote === null) {
    return (
      <p role="status" className="text-sm text-ink-muted">
        {t('web.store.quoteLoading')}
      </p>
    );
  }

  const verdict = quote.serviceable
    ? t('web.stores.deliversToYou')
    : quote.reason === 'out_of_range'
      ? t('web.stores.outOfRange')
      : quote.reason === 'no_fee_tier'
        ? t('web.stores.noFeeTier')
        : t('web.stores.closedReason');

  return (
    <div className="text-sm">
      <p className={`font-medium ${quote.serviceable ? 'text-brand-800' : 'text-danger-700'}`}>
        {verdict}
      </p>
      <p className="mt-1 flex flex-wrap gap-x-2 text-ink">
        {quote.fee !== null ? (
          <span>
            {Number(quote.fee) === 0
              ? t('web.stores.freeDelivery')
              : t('web.stores.deliveryFee', { fee: formatCardMoney(quote.fee, locale) })}
          </span>
        ) : null}
        {quote.minOrderAmount !== null ? (
          <span>
            {t('web.stores.minOrder', {
              amount: formatCardMoney(quote.minOrderAmount, locale),
            })}
          </span>
        ) : null}
        {quote.distanceM !== null ? (
          <span>{formatDistance(quote.distanceM, locale, t)}</span>
        ) : null}
        {quote.freeDeliveryAbove !== null && quote.fee !== null && Number(quote.fee) > 0 ? (
          <span className="text-brand-800">
            {t('web.stores.freeAbove', {
              amount: formatCardMoney(quote.freeDeliveryAbove, locale),
            })}
          </span>
        ) : null}
      </p>
    </div>
  );
}
