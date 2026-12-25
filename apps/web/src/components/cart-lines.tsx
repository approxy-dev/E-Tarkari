'use client';

import Image from 'next/image';
import { useState } from 'react';
import { localizeDigits } from '@etarkari/shared/i18n';
import { apiBaseUrl, getApiClient } from '../lib/api';
import {
  cartLineStep,
  priceChangedLines,
  priceChangePending,
  type CartLine,
  type CartListItem,
} from '../lib/cart';
import { formatQuantityLabel, localizedName } from '../lib/catalog';
import { formatCardMoney, resolveImageUrl } from '../lib/discovery';
import { useCart } from './cart-provider';
import { TrashIcon } from './icons';
import { useI18n } from './i18n-provider';
import { useToast } from './toast-provider';

/**
 * Cart line editing (T8.05), shared by the drawer, the cart page
 * and (read-only) the checkout summary.
 *
 * Signed-in edits go to the API and sync from its whole-cart
 * envelope — no optimistic quantities, so the stepper can never
 * show a quantity the server refused (stock drained, cap hit).
 * Guest lines (`guest:` ids) edit the device-local cart under the
 * same snapshot rules.
 * Targets come from `cartLineStep`, which picks PATCH-acceptable
 * quantities even for lines whose stock drained after adding.
 * Failures toast the localised error and refetch, resyncing the
 * list with the server's truth.
 */
export function CartLines({
  cart,
  readOnly = false,
  variant = 'list',
}: {
  cart: CartListItem;
  readOnly?: boolean;
  /** Sheet cart table (thumb · name · stepper · subtotal · remove). */
  variant?: 'list' | 'table';
}) {
  const { locale, t } = useI18n();
  const { applyCart, refresh, isGuest, setGuestQuantity, removeGuest } = useCart();
  const toast = useToast();
  const [busyItemId, setBusyItemId] = useState<string | null>(null);

  const mutate = async (itemId: string, run: () => Promise<unknown>, done?: () => void) => {
    if (busyItemId !== null) return;
    setBusyItemId(itemId);
    try {
      const response = (await run()) as Parameters<typeof applyCart>[0];
      await applyCart(response);
      done?.();
    } catch (error) {
      toast.pushError(error);
      await refresh();
    } finally {
      setBusyItemId(null);
    }
  };

  const setQuantity = (line: CartLine, quantity: string | null) => {
    if (quantity === null) return;
    if (isGuest) {
      if (!setGuestQuantity(line.id, quantity)) void refresh();
      return;
    }
    void mutate(line.id, () =>
      getApiClient().operations.patchCartItem({ path: { id: line.id }, body: { quantity } }),
    );
  };

  const remove = (line: CartLine) => {
    const name = localizedName(line.productNameEn, line.productNameNe, locale);
    if (isGuest) {
      removeGuest(line.id);
      toast.push(t('web.cart.removedItem', { name }), 'success');
      return;
    }
    void mutate(
      line.id,
      () => getApiClient().operations.removeCartItem({ path: { id: line.id } }),
      () => toast.push(t('web.cart.removedItem', { name }), 'success'),
    );
  };

  const stepButtonClass =
    variant === 'table'
      ? 'flex h-11 w-11 items-center justify-center text-base font-medium text-ink hover:bg-brand-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-700 disabled:cursor-not-allowed disabled:opacity-40'
      : 'flex h-11 w-11 items-center justify-center rounded-lg border border-line bg-surface text-base font-semibold text-ink hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:cursor-not-allowed disabled:opacity-40';
  const storeName = localizedName(cart.store.nameEn, cart.store.nameNe, locale);

  return (
    <ul className="divide-y divide-line">
      {cart.items.map((line) => {
        const name = localizedName(line.productNameEn, line.productNameNe, locale);
        const variantName = localizedName(line.variantNameEn, line.variantNameNe, locale);
        const image = resolveImageUrl(line.imageUrl, apiBaseUrl());
        const step = cartLineStep(line);
        const busy = busyItemId === line.id;
        return (
          <li
            key={line.id}
            className={
              variant === 'table'
                ? 'grid grid-cols-[72px_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-3 px-4 py-4 sm:grid-cols-[96px_minmax(0,1fr)_auto_88px_auto] sm:px-5'
                : 'flex gap-3.5 py-4'
            }
          >
            {image !== null ? (
              <Image
                src={image}
                alt={t('web.product.imageAlt', { name })}
                width={96}
                height={64}
                className={
                  variant === 'table'
                    ? 'h-16 w-[72px] shrink-0 rounded-lg object-cover sm:w-24'
                    : 'h-16 w-16 shrink-0 rounded-xl border border-line object-cover'
                }
              />
            ) : (
              <span
                aria-hidden="true"
                className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl border border-line bg-brand-50 text-lg font-bold text-brand-800"
              >
                {name.slice(0, 1)}
              </span>
            )}
            <div className={variant === 'table' ? 'contents' : 'min-w-0 flex-1'}>
              <div className="min-w-0">
                <p className="font-semibold text-ink">{name}</p>
                <p className="text-sm text-ink-muted">
                  {variant === 'table' ? `${storeName} · ` : ''}
                  {variantName}
                  {' · '}
                  {formatCardMoney(line.currentUnitPrice, locale)}{' '}
                  {t('web.catalog.perUnit', { unit: t(`units.${line.unit}`) })}
                </p>
                {line.priceChanged ? (
                  <p className="mt-1 text-sm font-medium text-amber-800">
                    {t('web.cart.priceChangedLine', {
                      name,
                      was: formatCardMoney(line.unitPriceAtAdd, locale),
                      now: formatCardMoney(line.currentUnitPrice, locale),
                    })}
                  </p>
                ) : null}
                {!line.inStock ? (
                  <p className="mt-1 text-sm font-medium text-danger-700">
                    {t('web.cart.unavailableLine')}
                  </p>
                ) : !line.stockSufficient ? (
                  <p className="mt-1 text-sm font-medium text-danger-700">
                    {t('web.cart.stockInsufficient', {
                      quantity: formatQuantityLabel(line.availableUnits, line.unit, locale, t),
                    })}
                  </p>
                ) : null}
              </div>
              {!readOnly ? (
                <div
                  className={
                    variant === 'table' ? 'contents' : 'mt-2 flex flex-wrap items-center gap-3'
                  }
                >
                  <div
                    role="group"
                    aria-label={t('web.catalog.quantityLabel', { name })}
                    className={
                      variant === 'table'
                        ? 'col-start-2 flex w-fit items-center overflow-hidden rounded-lg border border-line bg-surface sm:col-start-auto sm:order-1'
                        : 'flex items-center gap-2'
                    }
                    onKeyDown={(event) => {
                      // Arrow keys step like the catalog stepper (T8.08).
                      if (event.key === 'ArrowUp' || event.key === 'ArrowRight') {
                        event.preventDefault();
                        if (!busy) setQuantity(line, step.increaseTo);
                      } else if (event.key === 'ArrowDown' || event.key === 'ArrowLeft') {
                        event.preventDefault();
                        if (!busy) setQuantity(line, step.decreaseTo);
                      }
                    }}
                  >
                    <button
                      type="button"
                      aria-label={t('web.catalog.decreaseQty', { name })}
                      disabled={busy || step.decreaseTo === null}
                      onClick={() => setQuantity(line, step.decreaseTo)}
                      className={stepButtonClass}
                    >
                      <span aria-hidden="true">−</span>
                    </button>
                    <output
                      aria-live="polite"
                      className={
                        variant === 'table'
                          ? 'min-w-10 text-center font-semibold tabular-nums text-ink'
                          : 'min-w-16 text-center font-medium text-ink'
                      }
                    >
                      {formatQuantityLabel(line.quantity, line.unit, locale, t)}
                    </output>
                    <button
                      type="button"
                      aria-label={t('web.catalog.increaseQty', { name })}
                      disabled={busy || step.increaseTo === null}
                      onClick={() => setQuantity(line, step.increaseTo)}
                      className={stepButtonClass}
                    >
                      <span aria-hidden="true">+</span>
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => remove(line)}
                    aria-label={t('web.cart.removeItem', { name })}
                    className={
                      variant === 'table'
                        ? 'col-start-3 inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 py-1 text-sm font-medium text-ink-muted hover:bg-red-50 hover:text-danger-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:opacity-40 sm:col-start-auto sm:order-3'
                        : 'inline-flex min-h-11 items-center rounded-md px-2 py-1 text-sm font-medium text-danger-700 hover:bg-red-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:opacity-40'
                    }
                  >
                    {variant === 'table' ? <TrashIcon className="h-[18px] w-[18px]" /> : null}
                    {t('common.delete')}
                  </button>
                </div>
              ) : (
                <p className="mt-1 text-sm text-ink-muted">
                  {formatQuantityLabel(line.quantity, line.unit, locale, t)}
                </p>
              )}
            </div>
            <p
              className={
                variant === 'table'
                  ? 'shrink-0 text-right font-bold tabular-nums text-ink sm:order-2'
                  : 'shrink-0 pt-0.5 font-bold tabular-nums text-ink'
              }
            >
              {formatCardMoney(line.lineTotal, locale)}
            </p>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The `PRICE_CHANGED` surface (roadmap T8.05): which lines moved,
 * from what to what, and the accept action that refreshes the
 * cart and acknowledges exactly those prices. Rendered wherever
 * a cart is reviewed; checkout additionally blocks placing while
 * it is pending.
 */
export function PriceChangeBanner({ cart }: { cart: CartListItem }) {
  const { locale, t } = useI18n();
  const { acknowledgedPrices, acceptPrices } = useCart();
  const [accepting, setAccepting] = useState(false);
  if (!priceChangePending(cart, acknowledgedPrices)) return null;

  return (
    <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4">
      <p className="font-semibold text-amber-900">{t('web.cart.priceChangedTitle')}</p>
      <p className="mt-1 text-sm text-amber-900">{t('web.cart.priceChangedDescription')}</p>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-amber-900">
        {priceChangedLines(cart).map((line) => (
          <li key={line.id}>
            {t('web.cart.priceChangedLine', {
              name: localizedName(line.productNameEn, line.productNameNe, locale),
              was: formatCardMoney(line.unitPriceAtAdd, locale),
              now: formatCardMoney(line.currentUnitPrice, locale),
            })}
          </li>
        ))}
      </ul>
      <button
        type="button"
        disabled={accepting}
        onClick={() => {
          setAccepting(true);
          void acceptPrices(cart).finally(() => setAccepting(false));
        }}
        className="mt-3 rounded-lg bg-amber-700 px-4 py-2 font-medium text-white hover:bg-amber-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700 disabled:opacity-60"
      >
        {t('web.cart.acceptPrices')}
      </button>
    </div>
  );
}

/** Localised count for badges/labels (Devanagari digits in Nepali). */
export function localizedCount(count: number, locale: 'en' | 'ne'): string {
  return localizeDigits(String(count), locale === 'ne');
}
