'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { localizeDigits } from '@etarkari/shared/i18n';
import Image from 'next/image';
import { apiBaseUrl, getApiClient } from '../lib/api';
import { loginPath } from '../lib/auth';
import { formatCardMoney, resolveImageUrl } from '../lib/discovery';
import { localePath } from '../lib/i18n';
import type { FeedProduct, FlashDeal } from '../lib/redesign';
import { useCart } from './cart-provider';
import { useI18n } from './i18n-provider';
import { useSession } from './session-provider';
import { useToast } from './toast-provider';

/**
 * Home-feed product card (redesign Phase C): the shared
 * `@etarkari/ui` ProductCard wired to the real cart. The feed carries
 * the cheapest variant, so Add adds one unit of it; the API still
 * judges min/step/stock and any refusal toasts its localised reason.
 * Tapping the photo opens the canonical product page under its store
 * (slug resolved via the /products/<id> redirect when unknown here).
 */
export function FeedProductCard({ product, deal }: { product: FeedProduct; deal?: FlashDeal }) {
  const { locale, t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const { status } = useSession();
  const { applyCart, openDrawer } = useCart();
  const [adding, setAdding] = useState(false);

  const name = locale === 'ne' ? product.nameNe : product.nameEn;
  const otherName = locale === 'ne' ? product.nameEn : product.nameNe;
  const variantName = locale === 'ne' ? product.variantNameNe : product.variantNameEn;
  const storeName = locale === 'ne' ? product.storeNameNe : product.storeNameEn;
  const imageUrl = resolveImageUrl(product.imageUrl, apiBaseUrl()) ?? '/brand/logo-mark.png';
  const price = deal?.dealPrice ?? product.price;

  const add = async () => {
    if (adding) return;
    if (status === 'anonymous') {
      router.push(loginPath(locale, localePath(locale, '/')));
      return;
    }
    setAdding(true);
    try {
      const cart = await getApiClient().operations.addCartItem({
        body: { storeId: product.storeId, variantId: product.variantId, quantity: '1' },
      });
      await applyCart(cart);
      toast.push(t('web.catalog.addedToCart', { name }), 'success');
      openDrawer(product.storeId);
    } catch (error) {
      toast.pushError(error);
    } finally {
      setAdding(false);
    }
  };

  const stockLabel =
    deal !== undefined && deal.stockRemaining !== null
      ? deal.stockRemaining <= 0
        ? t('web.home.soldOut')
        : t('web.home.stockLeft', {
            count: localizeDigits(String(deal.stockRemaining), locale === 'ne'),
          })
      : null;

  return (
    <article className="flex h-full w-full flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-card transition hover:shadow-card-hover">
      <button
        type="button"
        onClick={() => router.push(localePath(locale, `/products/${product.productId}`))}
        aria-label={name}
        className="relative block aspect-[5/4] w-full shrink-0 bg-surface focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-700"
      >
        <Image
          src={imageUrl}
          alt={t('web.product.imageAlt', { name })}
          fill
          sizes="(max-width: 640px) 50vw, 200px"
          className="object-cover"
        />
      </button>
      <div className="flex flex-1 flex-col p-3">
        <h3 className="truncate text-[15px] font-semibold leading-snug text-ink">{name}</h3>
        <p className="truncate text-[13px] leading-snug text-ink-muted">
          {variantName}
          {otherName !== name ? ` · ${otherName}` : ''}
        </p>
        <p className="mt-1.5 flex flex-wrap items-baseline gap-x-1.5">
          <span className="text-[15px] font-bold tabular-nums text-ink">
            {formatCardMoney(price, locale)}
          </span>
          {deal !== undefined ? (
            <span className="text-[13px] tabular-nums text-ink-muted line-through">
              {formatCardMoney(deal.originalPrice, locale)}
            </span>
          ) : null}
        </p>
        <div className="mt-auto flex items-end justify-between gap-2 pt-1">
          <p
            className={`min-w-0 text-[13px] leading-snug ${
              stockLabel !== null ? 'font-medium text-accent-700' : 'text-ink-muted'
            }`}
          >
            {stockLabel ?? storeName}
          </p>
          <button
            type="button"
            onClick={() => void add()}
            disabled={adding}
            aria-label={`${t('web.home.addToCart')}: ${name}`}
            title={t('web.home.addToCart')}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-brand-600 text-xl font-medium leading-none text-white hover:bg-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:opacity-60"
          >
            <span aria-hidden="true">{adding ? '…' : '+'}</span>
          </button>
        </div>
      </div>
    </article>
  );
}
