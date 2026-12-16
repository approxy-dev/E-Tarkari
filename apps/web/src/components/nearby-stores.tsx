'use client';

import Link from 'next/link';
import { localizeDigits } from '@etarkari/shared/i18n';
import { localePath } from '../lib/i18n';
import { EmptyState, SectionError, secondaryButtonClass } from './discovery-states';
import { useI18n } from './i18n-provider';
import { LocationPicker } from './location-picker';
import { useLocation } from './location-provider';
import { StoreCard, StoreGridSkeleton } from './store-card';
import { useStoreDiscovery } from './use-store-discovery';

const HOME_STORE_LIMIT = 6;

/**
 * Home store section (T8.03): client-fetched because it is priced for
 * the visitor's pin, which only `localStorage` knows. Without a pin it
 * still shows stores (rating order) under a "popular" heading with the
 * compact picker above — browsing is never blocked on location. With a
 * pin, unserviceable stores keep their cards and explain themselves;
 * an empty result explains the pin is the reason and offers the way out.
 */
export function NearbyStores() {
  const { locale, t } = useI18n();
  const { clearLocation } = useLocation();
  const discovery = useStoreDiscovery({ limit: HOME_STORE_LIMIT });
  const { items, status, error, hasPin } = discovery;

  return (
    <section aria-labelledby="home-stores" className="pb-16">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="home-stores" className="text-2xl font-semibold tracking-tight">
          {t(hasPin ? 'web.home.nearbyTitle' : 'web.home.topRatedTitle')}
        </h2>
        <Link
          href={localePath(locale, '/stores')}
          className="inline-flex min-h-11 items-center py-2 font-medium text-brand-800 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          {t('web.home.seeAllStores')}
        </Link>
      </div>
      {!hasPin ? (
        <div className="mt-4">
          <LocationPicker variant="compact" />
        </div>
      ) : null}
      <div className="mt-4" aria-busy={discovery.refreshing || status === 'loading'}>
        {status === 'loading' ? (
          <>
            <p role="status" className="sr-only">
              {t('web.stores.loading')}
            </p>
            <StoreGridSkeleton count={HOME_STORE_LIMIT} />
          </>
        ) : status === 'error' && error !== null ? (
          <SectionError
            title={t('web.stores.errorTitle')}
            error={error}
            onRetry={discovery.retry}
          />
        ) : items.length === 0 ? (
          <EmptyState
            title={t('web.stores.emptyTitle')}
            description={t(hasPin ? 'web.stores.emptyNearPin' : 'web.stores.emptyNoStores')}
          >
            {hasPin ? (
              <p className="mt-4">
                <button type="button" onClick={clearLocation} className={secondaryButtonClass}>
                  {t('web.stores.browseAllStores')}
                </button>
              </p>
            ) : null}
          </EmptyState>
        ) : (
          <>
            <p role="status" className="sr-only">
              {items.length === 1
                ? t('web.stores.resultsCountOne')
                : t('web.stores.resultsCount', {
                    count: localizeDigits(String(items.length), locale === 'ne'),
                  })}
            </p>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {items.map((store) => (
                <StoreCard key={store.id} store={store} locale={locale} hasPin={hasPin} />
              ))}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
