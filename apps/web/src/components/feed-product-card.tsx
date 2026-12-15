'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { localizeDigits } from '@etarkari/shared/i18n';
import { ProductCard } from '@etarkari/ui/web';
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
export function FeedProductCard({
  product,
  deal,
}: {
  product: FeedProduct;
  deal?: FlashDeal;
}) {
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

  return (
    <ProductCard
      imageUrl={imageUrl}
      imageAlt={t('web.product.imageAlt', { name })}
      name={name}
      secondaryLabel={`${otherName} · ${variantName} · ${storeName}`}
      price={{
        amount: formatCardMoney(price, locale),
        compareAt:
          deal !== undefined ? formatCardMoney(deal.originalPrice, locale) : undefined,
        discountLabel:
          deal !== undefined
            ? t('web.home.discountBadge', {
                pct: localizeDigits(String(deal.discountPct), locale === 'ne'),
              })
            : undefined,
      }}
      addLabel={adding ? t('web.catalog.adding') : t('web.home.addToCart')}
      onAdd={() => void add()}
      onPress={() => router.push(localePath(locale, `/products/${product.productId}`))}
    />
  );
}

