'use client';

import Link from 'next/link';
import { useEffect } from 'react';
import { nonEmptyCarts } from '../lib/cart';
import { localizedName } from '../lib/catalog';
import { formatCardMoney } from '../lib/discovery';
import { localePath } from '../lib/i18n';
import { useCart } from './cart-provider';
import { CartLines, PriceChangeBanner, localizedCount } from './cart-lines';
import { ClearCartButton } from './cart-drawer';
import { EmptyState, SectionError, primaryButtonClass } from './discovery-states';
import { useI18n } from './i18n-provider';

/**
 * Cart page (T8.05): every store cart the customer holds, each
 * editable in place with its own subtotal and checkout entry —
 * checkout is per store, so each cart checks out separately and
 * the others stay untouched. Refresh recovers the carts from the
 * API; nothing cart-shaped lives in browser storage.
 */
export function CartPage() {
  const { locale, t } = useI18n();
  const { status, carts, error, refresh } = useCart();

  useEffect(() => {
    void refresh();
    // Refresh on mount: prices/stock may have moved since the
    // provider's session fetch (the priceChanged surface).
  }, [refresh]);

  const usable = nonEmptyCarts(carts);

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <h1 className="text-3xl font-bold tracking-tight text-brand-900">{t('web.cart.title')}</h1>

      {status === 'loading' || status === 'idle' ? (
        <p role="status" className="mt-6 text-ink-muted">
          {t('web.cart.loading')}
        </p>
      ) : status === 'error' && error !== null ? (
        <div className="mt-6">
          <SectionError
            title={t('web.cart.errorTitle')}
            error={error}
            onRetry={() => void refresh()}
          />
        </div>
      ) : usable.length === 0 ? (
        <div className="mt-6">
          <EmptyState title={t('web.cart.emptyTitle')} description={t('web.cart.emptyDescription')}>
            <Link
              href={localePath(locale, '/stores')}
              className={`${primaryButtonClass} mt-4 inline-block`}
            >
              {t('web.stores.browseAllStores')}
            </Link>
          </EmptyState>
        </div>
      ) : (
        <div className="mt-6 space-y-6">
          {usable.map((cart) => (
            <section
              key={cart.storeId}
              aria-label={localizedName(cart.store.nameEn, cart.store.nameNe, locale)}
              className="rounded-xl border border-line bg-surface p-5 shadow-card"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-lg font-bold text-ink">
                  {cart.store.status === 'approved' ? (
                    <Link
                      href={localePath(locale, `/stores/${cart.store.slug}`)}
                      className="inline-flex min-h-10 items-center hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
                    >
                      {localizedName(cart.store.nameEn, cart.store.nameNe, locale)}
                    </Link>
                  ) : (
                    localizedName(cart.store.nameEn, cart.store.nameNe, locale)
                  )}
                  <span className="ml-2 text-sm font-medium text-ink-muted">
                    {cart.store.openNow ? t('web.stores.openNow') : t('web.stores.closedNow')}
                    {' · '}
                    {cart.itemCount === 1
                      ? t('web.cart.itemCountOne')
                      : t('web.cart.itemsCount', {
                          count: localizedCount(cart.itemCount, locale),
                        })}
                  </span>
                </h2>
                <ClearCartButton cart={cart} />
              </div>
              {cart.store.status !== 'approved' ? (
                <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-danger-700">
                  {t('web.cart.storeUnavailable')}
                </p>
              ) : null}
              <div className="mt-3">
                <PriceChangeBanner cart={cart} />
              </div>
              <CartLines cart={cart} />
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
                <div>
                  <p className="text-sm text-ink-muted">{t('order.subtotal')}</p>
                  <p className="text-xl font-bold text-ink">
                    {formatCardMoney(cart.subtotal, locale)}
                  </p>
                  <p className="text-xs text-ink-muted">{t('web.cart.subtotalNote')}</p>
                </div>
                <Link
                  href={`${localePath(locale, '/checkout')}?store=${cart.storeId}`}
                  className={primaryButtonClass}
                >
                  {t('web.cart.checkout')}
                </Link>
              </div>
            </section>
          ))}
          <Link
            href={localePath(locale, '/stores')}
            className="inline-flex min-h-10 items-center py-2 font-medium text-brand-800 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            {t('web.cart.continueShopping')}
          </Link>
        </div>
      )}
    </div>
  );
}
