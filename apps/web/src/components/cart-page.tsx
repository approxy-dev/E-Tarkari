'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { getApiClient } from '../lib/api';
import { loginPath } from '../lib/auth';
import { nonEmptyCarts, type CartListItem } from '../lib/cart';
import { freeDeliveryProgress } from '../lib/redesign';
import { localizedName } from '../lib/catalog';
import { formatCardMoney } from '../lib/discovery';
import { localePath } from '../lib/i18n';
import { useCart } from './cart-provider';
import { CartLines, PriceChangeBanner, localizedCount } from './cart-lines';
import { ClearCartButton } from './cart-drawer';
import { EmptyState, SectionError, primaryButtonClass } from './discovery-states';
import { PinIcon, ShieldIcon } from './icons';
import { useLocation } from './location-provider';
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
    if (cart.store.slug === '') return;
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
          className="h-full rounded-full bg-brand-600 transition-[width] motion-reduce:transition-none"
          style={{ width: `${progress.percent}%` }}
        />
      </div>
    </div>
  );
}

/**
 * Cart page (T8.05 + guest browsing): every store cart the
 * shopper holds, each editable in place with its own subtotal and
 * checkout entry — checkout is per store, so each cart checks out
 * separately and the others stay untouched. Signed-in carts
 * recover from the API on refresh; guest carts live on the device
 * and re-hydrate price/stock from the public catalog, with login
 * asked only at checkout.
 */
export function CartPage() {
  const { locale, t } = useI18n();
  const { status, carts, error, refresh, isGuest } = useCart();
  const { location } = useLocation();

  useEffect(() => {
    void refresh();
    // Refresh on mount: prices/stock may have moved since the
    // provider's session fetch (the priceChanged surface).
  }, [refresh]);

  const usable = nonEmptyCarts(carts);

  return (
    <div className="mx-auto max-w-[1240px] px-4 py-5 sm:px-5 sm:py-7">
      <nav aria-label={t('web.a11y.primaryNavigation')} className="text-sm text-ink-muted">
        <Link
          href={localePath(locale, '/')}
          className="inline-flex min-h-11 items-center py-2 hover:text-brand-800 hover:underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          {t('web.nav.home')}
        </Link>
        <span aria-hidden="true">{' / '}</span>
        <span className="font-medium text-ink">{t('web.cart.title')}</span>
      </nav>
      {usable.length !== 1 ? (
        <h1 className="mt-1 text-[28px] font-bold tracking-tight text-ink sm:text-[32px]">
          {t('web.cart.title')}
        </h1>
      ) : null}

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
        <div className="mt-2 space-y-10">
          {usable.map((cart, cartIndex) => {
            const storeName = localizedName(cart.store.nameEn, cart.store.nameNe, locale);
            const itemsLabel =
              cart.itemCount === 1
                ? t('web.cart.itemCountOne')
                : t('web.cart.itemsCount', { count: localizedCount(cart.itemCount, locale) });
            const TitleTag = usable.length === 1 ? 'h1' : 'h2';
            return (
              <section key={cart.storeId} aria-label={storeName}>
                <div className="flex flex-wrap items-end justify-between gap-2">
                  <TitleTag className="text-[26px] font-bold tracking-tight text-ink sm:text-[32px]">
                    {t('web.cart.title')}
                    {` (${itemsLabel}) · ${storeName}`}
                  </TitleTag>
                  <ClearCartButton cart={cart} />
                </div>
                {usable.length > 1 ? (
                  <p className="mt-1 text-sm font-medium text-ink-muted">
                    {t('web.cart.packageOf', { index: cartIndex + 1, total: usable.length })}
                    {' · '}
                    {cart.store.openNow ? t('web.stores.openNow') : t('web.stores.closedNow')}
                  </p>
                ) : null}
                {cart.store.status !== 'approved' ? (
                  <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-danger-700">
                    {t('web.cart.storeUnavailable')}
                  </p>
                ) : null}
                <div className="mt-5 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
                  <div className="min-w-0">
                    <div className="overflow-hidden rounded-xl border border-line bg-surface shadow-card">
                      <div
                        aria-hidden="true"
                        className="hidden grid-cols-[96px_minmax(0,1fr)_auto_88px_auto] gap-x-4 border-b border-line px-5 py-3 text-xs font-medium uppercase tracking-[0.08em] text-ink-muted sm:grid"
                      >
                        <span className="col-span-2">{t('web.catalog.title')}</span>
                        <span>{t('console.sales.quantity')}</span>
                        <span className="text-right">{t('order.subtotal')}</span>
                        <span>{t('common.delete')}</span>
                      </div>
                      <CartLines cart={cart} variant="table" />
                    </div>
                    <div className="mt-3">
                      <PriceChangeBanner cart={cart} />
                    </div>
                    {cart.store.status === 'approved' && cart.store.slug !== '' ? (
                      <Link
                        href={localePath(locale, `/stores/${cart.store.slug}`)}
                        className="mt-4 flex min-h-14 items-center justify-between gap-3 rounded-xl border border-line bg-surface px-5 py-3 shadow-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
                      >
                        <span className="min-w-0 truncate font-semibold text-ink">
                          {t('web.cart.continueShopping')}
                          {' · '}
                          {storeName}
                          {' →'}
                        </span>
                        <span className="shrink-0 text-sm font-semibold text-brand-800">
                          {t('web.home.shopNow')}
                          {' →'}
                        </span>
                      </Link>
                    ) : null}
                    <p className="mt-4 flex items-start gap-2.5 rounded-xl border border-brand-100 bg-[#eef6e9] px-5 py-4 text-[15px] text-ink">
                      <ShieldIcon className="mt-0.5 h-5 w-5 shrink-0 text-brand-600" />
                      <span>
                        <strong className="font-semibold">{t('web.home.trustFresh')}</strong>
                        {' — '}
                        {t('web.product.freshnessPromise')}
                      </span>
                    </p>
                  </div>

                  <aside
                    aria-label={t('web.checkout.summaryTitle')}
                    className="rounded-xl border border-line bg-surface p-6 shadow-card lg:sticky lg:top-40"
                  >
                    <h3 className="text-lg font-bold tracking-tight text-ink">
                      {t('web.checkout.summaryTitle')}
                    </h3>
                    <dl className="mt-4 space-y-3 text-[15px]">
                      <div className="flex items-baseline justify-between gap-3">
                        <dt className="text-ink">{itemsLabel}</dt>
                        <dd className="tabular-nums text-ink">
                          {formatCardMoney(cart.subtotal, locale)}
                        </dd>
                      </div>
                      <div className="flex items-baseline justify-between gap-3 border-t border-line pt-4">
                        <dt className="text-lg font-bold text-ink">{t('order.total')}</dt>
                        <dd className="text-xl font-bold tabular-nums text-brand-800">
                          {formatCardMoney(cart.subtotal, locale)}
                        </dd>
                      </div>
                    </dl>
                    <p className="mt-2 text-xs leading-relaxed text-ink-muted">
                      {t('web.cart.subtotalNote')} {t('web.cart.promoHint')}
                    </p>
                    <FreeDeliveryBar cart={cart} />
                    {location !== null ? (
                      <p className="mt-5 flex items-start gap-2.5 border-t border-line pt-5 text-[15px]">
                        <PinIcon className="mt-0.5 h-5 w-5 shrink-0 text-ink-muted" />
                        <span>
                          <span className="block text-sm text-ink-muted">
                            {t('web.location.deliverTo')}
                          </span>
                          <span className="block font-semibold text-ink">{location.label}</span>
                        </span>
                      </p>
                    ) : null}
                    <p className="mt-4 flex items-start gap-2.5 text-sm text-ink">
                      <ShieldIcon className="mt-0.5 h-5 w-5 shrink-0 text-brand-600" />
                      {t('web.home.trustCod')}
                      {' — '}
                      {t('web.checkout.codHint')}
                    </p>
                    <ul
                      aria-label={t('web.footer.paymentLabel')}
                      className="mt-3 flex flex-wrap gap-2"
                    >
                      {(['order.esewa', 'order.khalti'] as const).map((key) => (
                        <li
                          key={key}
                          className="rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink-muted opacity-60"
                        >
                          {t(key)}
                          {' · '}
                          {t('web.checkout.comingSoon')}
                        </li>
                      ))}
                      <li className="rounded-full border border-line bg-[#f3f1ea] px-3.5 py-1.5 text-[13px] font-semibold text-ink">
                        {t('order.cod')}
                      </li>
                    </ul>
                    <Link
                      href={
                        isGuest
                          ? loginPath(
                              locale,
                              `${localePath(locale, '/checkout')}?store=${cart.storeId}`,
                            )
                          : `${localePath(locale, '/checkout')}?store=${cart.storeId}`
                      }
                      className="mt-5 flex h-[52px] w-full items-center justify-center rounded-lg bg-brand-deep px-6 text-base font-semibold text-white hover:bg-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
                    >
                      {isGuest ? t('web.cart.loginToCheckout') : t('web.cart.checkout')}
                      {' →'}
                    </Link>
                    {isGuest ? (
                      <p className="mt-3 text-center text-[13px] text-ink-muted">
                        {t('web.cart.guestNote')}
                      </p>
                    ) : null}
                    <p className="mt-3 text-center text-[13px] text-ink-muted">
                      {'✓ '}
                      {t('web.home.trustFresh')}
                    </p>
                  </aside>
                </div>
              </section>
            );
          })}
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
