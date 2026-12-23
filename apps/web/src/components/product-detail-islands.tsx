'use client';

import Image from 'next/image';
import { useState } from 'react';
import { apiBaseUrl } from '../lib/api';
import { localizedName, type PublicProductDetail } from '../lib/catalog';
import { resolveImageUrl } from '../lib/discovery';
import { FavoriteButton } from './favorite-button';
import { useI18n } from './i18n-provider';
import { ProductPurchase } from './product-purchase';
import { useFavorites } from './use-favorites';

/**
 * Product page islands (T8.04): the image gallery and the
 * favorite + purchase controls. Everything else on the page is
 * server-rendered; these own only selection state. Gallery
 * thumbnails are real buttons with the photo's accessible name,
 * `aria-current` on the shown one.
 */
export function ProductGallery({ product }: { product: PublicProductDetail }) {
  const { locale, t } = useI18n();
  const name = localizedName(product.nameEn, product.nameNe, locale);
  const images = [product.imageUrl, ...product.extraImageUrls]
    .map((url) => resolveImageUrl(url, apiBaseUrl()))
    .filter((url): url is string => url !== null);
  const [index, setIndex] = useState(0);
  const current = images[Math.min(index, Math.max(images.length - 1, 0))];

  return (
    <div>
      <div className="relative aspect-[4/3] overflow-hidden rounded-2xl border border-line bg-brand-50">
        {current !== undefined ? (
          <Image
            src={current}
            alt={t('web.product.imageAlt', { name })}
            fill
            sizes="(max-width: 768px) 100vw, 50vw"
            className="object-cover"
            priority
          />
        ) : (
          <span
            aria-hidden="true"
            className="flex h-full w-full items-center justify-center text-6xl font-bold text-brand-800"
          >
            {name.charAt(0)}
          </span>
        )}
        {product.isOrganic ? (
          <span className="absolute left-3 top-3 rounded-full bg-brand-lime px-2.5 py-0.5 text-sm font-semibold text-brand-deep">
            {t('web.catalog.organic')}
          </span>
        ) : null}
      </div>
      {images.length > 1 ? (
        <div
          role="group"
          aria-label={t('web.product.galleryLabel', { name })}
          className="mt-3 flex gap-2"
        >
          {images.map((url, imageIndex) => (
            <button
              key={url}
              type="button"
              aria-label={t('web.product.imageThumbLabel', {
                name,
                index: imageIndex + 1,
                total: images.length,
              })}
              aria-current={imageIndex === index}
              onClick={() => setIndex(imageIndex)}
              className={`relative h-16 w-16 overflow-hidden rounded-xl border border-line focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 ${
                imageIndex === index ? 'ring-2 ring-brand-700' : 'opacity-80 hover:opacity-100'
              }`}
            >
              <Image src={url} alt="" fill sizes="64px" className="object-cover" />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function ProductDetailActions({ product }: { product: PublicProductDetail }) {
  const { locale } = useI18n();
  const favorites = useFavorites();
  const name = localizedName(product.nameEn, product.nameNe, locale);
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <FavoriteButton
          productId={product.id}
          productName={name}
          isFavorite={favorites.isFavorite(product.id)}
          onToggle={favorites.toggle}
        />
      </div>
      <ProductPurchase product={product} storeId={product.storeId} layout="full" />
    </div>
  );
}
