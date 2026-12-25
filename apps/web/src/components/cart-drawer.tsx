'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { getApiClient } from '../lib/api';
import { loginPath } from '../lib/auth';
import { nonEmptyCarts, selectCart, type CartListItem } from '../lib/cart';
import { localizedName } from '../lib/catalog';
import { handleTrapKeyDown } from '../lib/focus-trap';
import { formatCardMoney } from '../lib/discovery';
import { localePath } from '../lib/i18n';
import { useCart } from './cart-provider';
import { CartLines, PriceChangeBanner, localizedCount } from './cart-lines';
import { primaryButtonClass, secondaryButtonClass } from './discovery-states';
import { CartIcon } from './icons';
import { useI18n } from './i18n-provider';
import { useToast } from './toast-provider';

/**
 * Cart drawer + header cart button (T8.05).
 *
 * The drawer is one store cart at a time with a switcher when the
 * customer holds several (carts are per store; checkout is per
 * store too). It is a modal dialog: overlay/Esc/close dismiss,
 * focus lands on the close button, Tab is trapped inside the dialog
 * and closing returns focus to the opener (T8.08, `lib/focus-trap`),
 * body scroll locks while open. The overlay itself is not focusable —
 * it is a mouse affordance; keyboard dismissal is Esc/close.
 * Guests see their device-local guest cart here too; only the
 * checkout action asks for login (with `next` back to checkout,
 * where the guest cart has merged into the account cart).
 */
export function CartNav() {
  const { locale, t } = useI18n();
  const { badgeCount, openDrawer } = useCart();
  const linkClass =
    'relative flex h-11 w-11 items-center justify-center rounded-lg text-white hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-lime';

  return (
    <button
      type="button"
      onClick={() => openDrawer()}
      aria-label={
        badgeCount > 0
          ? badgeCount === 1
            ? t('web.cart.badgeLabelOne')
            : t('web.cart.badgeLabel', { count: localizedCount(badgeCount, locale) })
          : t('web.nav.cart')
      }
      className={linkClass}
    >
      <span className="relative">
        <CartIcon className="h-[22px] w-[22px]" />
        {badgeCount > 0 ? (
          <span
            aria-hidden="true"
            className="absolute -right-2.5 -top-2 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#f59e0b] px-1 text-[11px] font-bold text-white"
          >
            {localizedCount(badgeCount, locale)}
          </span>
        ) : null}
      </span>
    </button>
  );
}

/** Store-cart switcher tabs, shared by drawer and checkout. */
export function CartStoreSwitcher({
  carts,
  selectedStoreId,
  onSelect,
}: {
  carts: CartListItem[];
  selectedStoreId: string | null;
  onSelect: (storeId: string) => void;
}) {
  const { locale, t } = useI18n();
  if (carts.length < 2) return null;
  return (
    <div role="group" aria-label={t('web.cart.chooseStore')} className="flex flex-wrap gap-2">
      {carts.map((cart) => {
        const selected = cart.storeId === selectedStoreId;
        return (
          <button
            key={cart.storeId}
            type="button"
            aria-pressed={selected}
            onClick={() => onSelect(cart.storeId)}
            className={`inline-flex min-h-11 items-center rounded-lg border px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 ${
              selected
                ? 'border-brand-700 bg-brand-50 font-semibold text-brand-900'
                : 'border-line bg-surface text-ink hover:bg-brand-50'
            }`}
          >
            {localizedName(cart.store.nameEn, cart.store.nameNe, locale)}
            {' · '}
            {cart.itemCount === 1
              ? t('web.cart.itemCountOne')
              : t('web.cart.itemsCount', { count: localizedCount(cart.itemCount, locale) })}
          </button>
        );
      })}
    </div>
  );
}

/** Clear (abandon) one store cart, with an inline confirm step. */
export function ClearCartButton({ cart }: { cart: CartListItem }) {
  const { t } = useI18n();
  const { applyCart, refresh, isGuest, clearGuest } = useCart();
  const toast = useToast();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className="inline-flex min-h-11 items-center rounded-md px-2 py-1 text-sm font-medium text-danger-700 hover:bg-red-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
      >
        {t('web.cart.clearCart')}
      </button>
    );
  }
  return (
    <span className="flex flex-wrap items-center gap-2 text-sm">
      <span className="font-medium text-ink">{t('web.cart.clearConfirm')}</span>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          if (isGuest) {
            clearGuest(cart.storeId);
            toast.push(t('web.cart.cleared'), 'success');
            setConfirming(false);
            return;
          }
          setBusy(true);
          void getApiClient()
            .operations.clearCart({ query: { storeId: cart.storeId } })
            .then(async (response) => {
              await applyCart(response);
              toast.push(t('web.cart.cleared'), 'success');
            })
            .catch(async (error: unknown) => {
              toast.pushError(error);
              await refresh();
            })
            .finally(() => {
              setBusy(false);
              setConfirming(false);
            });
        }}
        className="inline-flex min-h-11 items-center rounded-md bg-danger-700 px-3 py-1 font-medium text-white hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:opacity-60"
      >
        {t('web.cart.clearYes')}
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => setConfirming(false)}
        className="inline-flex min-h-11 items-center rounded-md px-2 py-1 font-medium text-ink hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
      >
        {t('common.cancel')}
      </button>
    </span>
  );
}

export function CartDrawer() {
  const { locale, t } = useI18n();
  const {
    status,
    carts,
    error,
    drawerOpen,
    closeDrawer,
    selectedStoreId,
    selectStore,
    refresh,
    isGuest,
  } = useCart();
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  // `closeDrawer` is recreated per provider render; the trap effect must
  // run on open/close only, or it would recapture the "opener" as an
  // element inside the drawer and return focus into a closed dialog.
  const closeDrawerRef = useRef(closeDrawer);
  closeDrawerRef.current = closeDrawer;

  useEffect(() => {
    if (!drawerOpen) return;
    const active = document.activeElement;
    openerRef.current =
      active instanceof HTMLElement && !dialogRef.current?.contains(active) ? active : null;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeDrawerRef.current();
        return;
      }
      if (dialogRef.current !== null) {
        handleTrapKeyDown(dialogRef.current, event, document.activeElement);
      }
    };
    document.addEventListener('keydown', onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
      // Return focus to the opener (header cart button, add-to-cart…)
      // when it is still on the page; a route change unmounts it and
      // the browser's own focus reset wins.
      const opener = openerRef.current;
      openerRef.current = null;
      if (opener !== null && document.contains(opener)) opener.focus();
    };
  }, [drawerOpen]);

  if (!drawerOpen) return null;

  const usable = nonEmptyCarts(carts);
  const selected = selectCart(carts, selectedStoreId);

  return (
    <div className="fixed inset-0 z-50">
      <div aria-hidden="true" onClick={closeDrawer} className="absolute inset-0 bg-black/40" />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={t('web.cart.drawerTitle')}
        className="absolute right-0 top-0 flex h-full w-full max-w-md flex-col bg-surface shadow-xl"
      >
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <h2 className="text-lg font-bold text-ink">{t('web.cart.drawerTitle')}</h2>
          <button
            ref={closeRef}
            type="button"
            onClick={closeDrawer}
            aria-label={t('common.close')}
            className="rounded-md px-3 py-2 text-sm font-medium text-ink hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            <span aria-hidden="true">×</span>
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {status === 'loading' || status === 'idle' ? (
            <p role="status" className="text-ink-muted">
              {t('web.cart.loading')}
            </p>
          ) : status === 'error' ? (
            <div role="alert">
              <p className="font-medium text-ink">{t('web.cart.errorTitle')}</p>
              <p className="mt-1 text-sm text-ink-muted">{error?.message}</p>
              <button
                type="button"
                onClick={() => void refresh()}
                className={`${secondaryButtonClass} mt-3`}
              >
                {t('common.retry')}
              </button>
            </div>
          ) : selected === null ? (
            <div className="py-8 text-center">
              <p className="font-semibold text-ink">{t('web.cart.emptyTitle')}</p>
              <p className="mx-auto mt-1 max-w-xs text-sm text-ink-muted">
                {t('web.cart.emptyDescription')}
              </p>
              <Link
                href={localePath(locale, '/stores')}
                onClick={closeDrawer}
                className={`${primaryButtonClass} mt-4 inline-block`}
              >
                {t('web.stores.browseAllStores')}
              </Link>
            </div>
          ) : (
            <div className="space-y-4">
              <CartStoreSwitcher
                carts={usable}
                selectedStoreId={selected.storeId}
                onSelect={selectStore}
              />
              <p className="font-semibold text-ink">
                {localizedName(selected.store.nameEn, selected.store.nameNe, locale)}
                <span className="ml-2 text-sm font-medium text-ink-muted">
                  {selected.store.openNow ? t('web.stores.openNow') : t('web.stores.closedNow')}
                </span>
              </p>
              {selected.store.status !== 'approved' ? (
                <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-danger-700">
                  {t('web.cart.storeUnavailable')}
                </p>
              ) : null}
              <PriceChangeBanner cart={selected} />
              <CartLines cart={selected} />
              <div className="flex items-center justify-between border-t border-line pt-3">
                <span className="font-medium text-ink">{t('order.subtotal')}</span>
                <span className="text-lg font-bold text-ink">
                  {formatCardMoney(selected.subtotal, locale)}
                </span>
              </div>
              <p className="text-xs text-ink-muted">{t('web.cart.subtotalNote')}</p>
              <ClearCartButton cart={selected} />
            </div>
          )}
        </div>
        {selected !== null && status === 'ready' ? (
          <div className="space-y-2 border-t border-line px-5 py-4">
            <Link
              href={
                isGuest
                  ? loginPath(
                      locale,
                      `${localePath(locale, '/checkout')}?store=${selected.storeId}`,
                    )
                  : `${localePath(locale, '/checkout')}?store=${selected.storeId}`
              }
              onClick={closeDrawer}
              className={`${primaryButtonClass} block text-center`}
            >
              {isGuest ? t('web.cart.loginToCheckout') : t('web.cart.checkout')}
            </Link>
            {isGuest ? (
              <p className="text-center text-[13px] text-ink-muted">{t('web.cart.guestNote')}</p>
            ) : null}
            <Link
              href={localePath(locale, '/cart')}
              onClick={closeDrawer}
              className={`${secondaryButtonClass} block text-center`}
            >
              {t('web.cart.viewCart')}
            </Link>
          </div>
        ) : null}
      </div>
    </div>
  );
}
