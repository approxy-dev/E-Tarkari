'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { favoriteAvailability, mergeFavoritesPage, type FavoriteItem } from '../lib/account';
import { apiBaseUrl, getApiClient } from '../lib/api';
import {
  defaultVariant,
  initialQuantity,
  localizedName,
  productPath,
  stepperState,
} from '../lib/catalog';
import { formatCardMoney, resolveImageUrl } from '../lib/discovery';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import { localePath } from '../lib/i18n';
import { AccountShell, accountCardClass } from './account-shell';
import { useCart } from './cart-provider';
import {
  EmptyState,
  SectionError,
  primaryButtonClass,
  secondaryButtonClass,
} from './discovery-states';
import { useI18n } from './i18n-provider';
import { useToast } from './toast-provider';

/**
 * Favorites (T8.07, API T4.03): saved products across stores at
 * live price/stock, keyset load-more, unfavorite, and add-to-cart.
 * Add-to-cart re-reads the public product first — the favorite
 * carries the cheapest variant's price/stock but not its
 * min/step rules, and guessing a quantity the cart would reject
 * (or worse, accept wrongly) is not an option. It adds the
 * default orderable variant at its minimum, then opens the
 * drawer like every other add.
 */
export function FavoriteCard({
  item,
  onRemove,
  onAdd,
  removing,
  adding,
}: {
  item: FavoriteItem;
  onRemove: (item: FavoriteItem) => void;
  onAdd: (item: FavoriteItem) => void;
  removing: boolean;
  adding: boolean;
}) {
  const { locale, t } = useI18n();
  const name = localizedName(item.nameEn, item.nameNe, locale);
  const storeName = localizedName(item.storeNameEn, item.storeNameNe, locale);
  const imageUrl = resolveImageUrl(item.imageUrl, apiBaseUrl());
  const href = productPath(locale, item.storeSlug, item.productId);
  const availability = favoriteAvailability(item);
  const variant = item.bestVariant;

  return (
    <li className={`${accountCardClass} flex flex-col`}>
      <div className="relative overflow-hidden rounded-lg bg-brand-50">
        <Link
          href={href}
          aria-label={t('web.account.favorites.viewProductNamed', { name })}
          className="block focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          <span className="relative block aspect-[4/3]">
            {imageUrl !== null ? (
              <Image
                src={imageUrl}
                alt={t('web.product.imageAlt', { name })}
                fill
                sizes="(max-width: 640px) 100vw, 50vw"
                className="object-cover"
              />
            ) : (
              <span
                aria-hidden="true"
                className="flex h-full w-full items-center justify-center text-4xl font-bold text-brand-800"
              >
                {name.charAt(0)}
              </span>
            )}
          </span>
        </Link>
      </div>
      <h2 className="mt-3 text-base font-semibold leading-snug text-ink">
        <Link
          href={href}
          className="hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          {name}
        </Link>
      </h2>
      <p className="mt-1 text-sm text-ink-muted">
        {t('web.account.favorites.atStore', { store: storeName })}
      </p>
      {variant !== null && item.minVariantPrice !== null ? (
        <p className="mt-2 flex flex-wrap items-baseline gap-x-2">
          <span className="text-lg font-bold text-ink">
            {t('web.account.favorites.fromPrice', {
              price: formatCardMoney(item.minVariantPrice, locale),
            })}
          </span>
          <span className="text-sm text-ink-muted">
            {localizedName(variant.nameEn, variant.nameNe, locale)}
            {' · '}
            {t('web.catalog.perUnit', { unit: t(`units.${variant.unit}`) })}
          </span>
        </p>
      ) : null}
      <p
        className={`mt-2 text-sm font-medium ${
          availability === 'available' ? 'text-brand-800' : 'text-danger-700'
        }`}
      >
        {availability === 'available'
          ? t('web.catalog.inStock')
          : availability === 'out-of-stock'
            ? t('web.account.favorites.outOfStock')
            : t('web.account.favorites.unavailable')}
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={availability !== 'available' || adding}
          onClick={() => onAdd(item)}
          className={primaryButtonClass}
        >
          {adding ? t('web.catalog.adding') : t('web.catalog.addToCart')}
        </button>
        <button
          type="button"
          disabled={removing}
          aria-label={t('web.account.favorites.removeNamed', { name })}
          onClick={() => onRemove(item)}
          className={secondaryButtonClass}
        >
          <span aria-hidden="true">♥ </span>
          {t('common.delete')}
        </button>
      </div>
    </li>
  );
}

export function AccountFavorites() {
  const { locale, t } = useI18n();
  const toast = useToast();
  const { applyCart, openDrawer } = useCart();
  const [items, setItems] = useState<FavoriteItem[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<RenderedApiError | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [addingId, setAddingId] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(
    async (cursor: string | null) => {
      const mine = ++seq.current;
      if (cursor !== null) setLoadingMore(true);
      try {
        const page = await getApiClient().operations.listFavorites({
          query: { limit: 20, ...(cursor === null ? {} : { cursor }) },
        });
        if (mine !== seq.current) return;
        setItems((current) =>
          cursor === null || current === null
            ? page.items
            : mergeFavoritesPage(current, page.items),
        );
        setNextCursor(page.nextCursor);
        setError(null);
        setLoadMoreError(null);
      } catch (caught) {
        if (mine !== seq.current) return;
        if (cursor === null) setError(renderApiError(caught, locale));
        else setLoadMoreError(renderApiError(caught, locale));
      } finally {
        if (mine === seq.current) setLoadingMore(false);
      }
    },
    [locale],
  );

  useEffect(() => {
    void load(null);
  }, [load]);

  const remove = async (item: FavoriteItem) => {
    if (removingId !== null) return;
    const name = localizedName(item.nameEn, item.nameNe, locale);
    setRemovingId(item.productId);
    const previous = items;
    setItems((current) =>
      current === null ? current : current.filter((entry) => entry.productId !== item.productId),
    );
    try {
      await getApiClient().operations.removeFavorite({ path: { productId: item.productId } });
      toast.push(t('web.account.favorites.removed', { name }), 'success');
    } catch (caught) {
      setItems(previous);
      toast.pushError(caught);
    } finally {
      setRemovingId(null);
    }
  };

  const addToCart = async (item: FavoriteItem) => {
    if (addingId !== null || favoriteAvailability(item) !== 'available') return;
    const name = localizedName(item.nameEn, item.nameNe, locale);
    setAddingId(item.productId);
    try {
      const api = getApiClient();
      const product = await api.operations.getPublicProduct({ path: { id: item.productId } });
      const variant = defaultVariant(product);
      if (variant === null || !stepperState(variant, initialQuantity(variant)).orderable) {
        toast.push(t('web.account.favorites.unavailable'), 'error');
        void load(null);
        return;
      }
      const cart = await api.operations.addCartItem({
        body: {
          storeId: product.store.id,
          variantId: variant.id,
          quantity: initialQuantity(variant),
        },
      });
      await applyCart(cart);
      toast.push(t('web.catalog.addedToCart', { name }), 'success');
      openDrawer(product.store.id);
    } catch (caught) {
      toast.pushError(caught);
    } finally {
      setAddingId(null);
    }
  };

  return (
    <AccountShell
      title={t('web.account.favorites.title')}
      description={t('web.account.favorites.description')}
    >
      {items === null && error === null ? (
        <p role="status" className="text-ink-muted">
          {t('common.loading')}
        </p>
      ) : error !== null && items === null ? (
        <SectionError
          title={t('web.account.favorites.errorTitle')}
          error={error}
          onRetry={() => void load(null)}
        />
      ) : items !== null && items.length === 0 ? (
        <EmptyState
          title={t('web.account.favorites.emptyTitle')}
          description={t('web.account.favorites.emptyDescription')}
        >
          <Link
            href={localePath(locale, '/stores')}
            className={`${primaryButtonClass} mt-4 inline-block`}
          >
            {t('web.account.favorites.browseStores')}
          </Link>
        </EmptyState>
      ) : items !== null ? (
        <>
          <ul className="grid gap-4 sm:grid-cols-2">
            {items.map((item) => (
              <FavoriteCard
                key={item.productId}
                item={item}
                removing={removingId === item.productId}
                adding={addingId === item.productId}
                onRemove={(target) => void remove(target)}
                onAdd={(target) => void addToCart(target)}
              />
            ))}
          </ul>
          {loadMoreError !== null ? (
            <p role="alert" className="mt-4 text-sm text-danger-700">
              {loadMoreError.message}
            </p>
          ) : null}
          {nextCursor !== null ? (
            <div className="mt-6 text-center">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => void load(nextCursor)}
                className={secondaryButtonClass}
              >
                {loadingMore
                  ? t('web.account.favorites.loadingMore')
                  : t('web.account.favorites.loadMore')}
              </button>
            </div>
          ) : null}
        </>
      ) : null}
    </AccountShell>
  );
}
