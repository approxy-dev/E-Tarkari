import Image from 'next/image';
import Link from 'next/link';
import { localizeDigits } from '@etarkari/shared/i18n';
import { apiBaseUrl } from '../lib/api';
import { localizedName, productPath, type CatalogProduct } from '../lib/catalog';
import { resolveImageUrl } from '../lib/discovery';
import { translatorFor, type Locale } from '../lib/i18n';
import { FavoriteButton } from './favorite-button';
import { OfferBadge } from './offer-badge';
import { ProductPurchase } from './product-purchase';
import type { Favorites } from './use-favorites';

/**
 * One product in the store catalog grid (T8.04): image + name link
 * to the product page, organic/offer badges, favorite heart, and
 * the compact purchase controls (variant, stepper, add). Unlike
 * the store card this is not one stretched link — it carries real
 * controls, so the link is the image/title only and every control
 * keeps its own tab stop.
 */
export function ProductCard({
  product,
  storeId,
  storeSlug,
  locale,
  favorites,
  storeName,
  isFlashDeal = false,
}: {
  product: CatalogProduct;
  storeId: string;
  storeSlug: string;
  locale: Locale;
  favorites: Favorites;
  /** Cross-store catalog only: which store sells this (w3). */
  storeName?: string;
  isFlashDeal?: boolean;
}) {
  const t = translatorFor(locale);
  const name = localizedName(product.nameEn, product.nameNe, locale);
  const imageUrl = resolveImageUrl(product.imageUrl, apiBaseUrl());
  const href = productPath(locale, storeSlug, product.id);
  const [firstOffer, ...moreOffers] = product.offers;

  return (
    <article className="flex w-full flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-card transition hover:shadow-card-hover">
      <div className="relative overflow-hidden bg-brand-50">
        <Link
          href={href}
          aria-label={name}
          className="block focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          <span className="relative block aspect-[5/4]">
            {imageUrl !== null ? (
              <Image
                src={imageUrl}
                alt={t('web.product.imageAlt', { name })}
                fill
                sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, (min-width: 1152px) 368px, 33vw"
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
        {isFlashDeal ? (
          <span className="absolute left-2 top-2 rounded-md bg-accent-100 px-2 py-0.5 text-xs font-bold text-accent-800 ring-1 ring-accent-200">
            {t('web.nav.flashDeals')}
          </span>
        ) : product.isOrganic ? (
          <span className="absolute left-2 top-2 rounded-full bg-brand-lime px-2 py-0.5 text-xs font-semibold text-brand-deep">
            {t('web.catalog.organic')}
          </span>
        ) : null}
      </div>

      <div className="flex items-start justify-between gap-2 px-3 pt-3">
        <h3 className="text-[15px] font-semibold leading-snug text-ink">
          <Link
            href={href}
            className="flex min-h-11 items-center hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            {name}
          </Link>
        </h3>
        <FavoriteButton
          sizeClass="h-9 w-9 rounded-full text-base"
          productId={product.id}
          productName={name}
          isFavorite={favorites.isFavorite(product.id)}
          onToggle={favorites.toggle}
        />
      </div>

      {firstOffer ? (
        <p className="mt-2 flex flex-wrap items-center gap-2 px-3.5">
          <OfferBadge offer={firstOffer} locale={locale} />
          {moreOffers.length > 0 ? (
            <span className="text-xs text-ink-muted">
              {t('web.catalog.moreOffers', {
                count: localizeDigits(String(moreOffers.length), locale === 'ne'),
              })}
            </span>
          ) : null}
        </p>
      ) : null}

      {storeName !== undefined ? (
        <p className="mt-1 truncate px-3.5 text-[13px] text-ink-muted">{storeName}</p>
      ) : null}
      <div className="mt-auto px-3.5 pb-3.5 pt-3">
        <ProductPurchase product={product} storeId={storeId} layout="compact" />
      </div>
    </article>
  );
}

export function ProductCardSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="animate-pulse rounded-xl border border-line bg-surface p-4 motion-reduce:animate-none"
    >
      <div className="aspect-[4/3] rounded-lg bg-neutral-200" />
      <div className="mt-3 space-y-2">
        <div className="h-4 w-2/3 rounded bg-neutral-200" />
        <div className="h-3 w-1/3 rounded bg-neutral-200" />
        <div className="h-10 w-full rounded bg-neutral-200" />
      </div>
    </div>
  );
}

export function ProductGridSkeleton({ count }: { count: number }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: count }, (_, index) => (
        <ProductCardSkeleton key={index} />
      ))}
    </div>
  );
}
