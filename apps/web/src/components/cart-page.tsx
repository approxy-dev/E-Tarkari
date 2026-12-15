'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { getApiClient } from '../lib/api';
import { nonEmptyCarts, type CartListItem } from '../lib/cart';
import { freeDeliveryProgress } from '../lib/redesign';
import { localizedName } from '../lib/catalog';
import { formatCardMoney } from '../lib/discovery';
import { localePath } from '../lib/i18n';
import { useCart } from './cart-provider';
import { CartLines, PriceChangeBanner, localizedCount } from './cart-lines';
import { ClearCartButton } from './cart-drawer';
import { EmptyState, SectionError, primaryButtonClass } from './discovery-states';
import { CheckoutSteps } from './checkout-steps';
import { useI18n } from './i18n-provider';

/**
 * Free-delivery progress (w5): the threshold lives on the store
 * profile, not the cart envelope, so it is fetched per cart and the
 * bar simply stays hidden when the store sets no threshold or the
 * read fails — never a guessed number.
 */
function FreeDeliveryBar({ cart }: { cart: CartListItem }) {
  const { locale, t } = useI18n();
  const [threshold, setThreshold] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    getApiClient()
      .operations.getStoreBySlug({ path: { slug: cart.store.slug } })
      .then((store) => {
        if (!cancelled) setThreshold(store.freeDeliveryAbove);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [cart.store.slug]);
  const progress = freeDeliveryProgress(cart.subtotal, threshold);
  if (progress === null) return null;
  return (
    <div className="mt-3 rounded-xl bg-brand-50 p-3.5">
      <p className="text-sm text-ink">
        {progress.unlocked || progress.remaining === null
          ? t('web.cart.freeDeliveryUnlocked')
          : t('web.cart.freeDeliveryProgress', {
              amount: formatCardMoney(progress.remaining, locale),
            })}
      </p>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress.percent}
        aria-label={t('web.stores.freeDelivery')}
        className="mt-2 h-2 overflow-hidden rounded-full bg-brand-100"
      >
        <div
          className="h-full rounded-full bg-brand-500 transition-[width] motion-reduce:transition-none"
          style={{ width: `${progress.percent}%` }}
        />
      </div>
    </div>
  );
}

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
    <div className="mx-auto max-w-6xl px-3 py-6 sm:px-4 sm:py-8">
      <h1 className="text-[26px] font-extrabold tracking-tight text-ink sm:text-[32px]">
        {t('web.cart.title')}
      </h1>
      <div className="mt-4">
        <CheckoutSteps current={1} />
      </div>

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
          {usable.map((cart, cartIndex) => (
            <section
              key={cart.storeId}
              aria-label={localizedName(cart.store.nameEn, cart.store.nameNe, locale)}
              className="rounded-2xl border border-line bg-surface p-4 shadow-card sm:p-5"
            >
              <p className="text-sm font-bold text-ink-muted">
                {t('web.cart.packageOf', {
                  index: cartIndex + 1,
                  total: usable.length,
                })}
              </p>
              <div className="mt-1 flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-lg font-extrabold text-ink">
                  {cart.store.status === 'approved' ? (
                    <Link
                      href={localePath(locale, `/stores/${cart.store.slug}`)}
                      className="inline-flex min-h-11 items-center hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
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
              <FreeDeliveryBar cart={cart} />
              <div className="mt-3">
                <PriceChangeBanner cart={cart} />
              </div>
              <CartLines cart={cart} />
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
                <div>
                  <p className="text-sm text-ink-muted">{t('order.subtotal')}</p>
                  <p className="text-xl font-extrabold text-accent-700">
                    {formatCardMoney(cart.subtotal, locale)}
                  </p>
                  <p className="text-xs text-ink-muted">{t('web.cart.subtotalNote')}</p>
                  <p className="mt-1 text-xs text-ink-muted">{t('web.cart.promoHint')}</p>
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
            className="inline-flex min-h-11 items-center py-2 font-medium text-brand-800 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            {t('web.cart.continueShopping')}
          </Link>
        </div>
      )}
    </div>
  );
}
