import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { localizeDigits } from '@etarkari/shared/i18n';
import { SectionError } from '../../../../../../components/discovery-states';
import { OfferBadge, offerTerms } from '../../../../../../components/offer-badge';
import {
  ProductDetailActions,
  ProductGallery,
} from '../../../../../../components/product-detail-islands';
import {
  isUuidSegment,
  localizedName,
  localizedNullable,
  productPath,
} from '../../../../../../lib/catalog';
import { localePath, parseLocale, translatorFor, type Locale } from '../../../../../../lib/i18n';
import { pageMetadata } from '../../../../../../lib/seo';
import { resolveImageUrl } from '../../../../../../lib/discovery';
import { apiBaseUrl } from '../../../../../../lib/api';
import {
  fetchInitialCatalog,
  fetchProduct,
  fetchStoreReviews,
} from '../../../../../../lib/server-catalog';
import { formatCardMoney } from '../../../../../../lib/discovery';
import { Rating } from '@etarkari/ui/web';
import { LeafIcon, ShieldIcon, TruckIcon } from '../../../../../../components/icons';

/**
 * Product detail (T8.04): a page, not a modal — shareable,
 * crawlable, and the landing for banner/search deep links
 * (`/products/<id>` redirects here). Server-rendered from
 * `GET /products/{id}`: bilingual name/description, gallery,
 * variant/stepper/add-to-cart island, offer badges with terms,
 * and the freshness/return policy the API exposes. A wrong or
 * UUID store segment redirects to the canonical nested URL; an
 * API 404 is the page 404.
 */
export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; slug: string; productId: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale, slug, productId } = await params;
  const locale = parseLocale(rawLocale);
  if (locale === null || !isUuidSegment(productId)) return {};
  const t = translatorFor(locale);
  const product = await fetchProduct(locale, productId);
  if (!product.ok) {
    return pageMetadata({
      locale,
      route: `/stores/${slug}/products/${productId}`,
      title: t('web.catalog.title'),
    });
  }
  const name = localizedName(product.data.nameEn, product.data.nameNe, locale);
  const storeName = localizedName(product.data.store.nameEn, product.data.store.nameNe, locale);
  const description = localizedNullable(
    product.data.descriptionEn,
    product.data.descriptionNe,
    locale,
  );
  return pageMetadata({
    locale,
    // Canonical nested URL under the selling store, whatever segment
    // the visitor arrived with.
    route: `/stores/${product.data.store.slug}/products/${product.data.id}`,
    title: t('web.meta.titleTemplate', { page: name, app: storeName }),
    description:
      description === ''
        ? t('web.meta.productDescription', {
            product: name,
            store: storeName,
            app: t('common.appName'),
          })
        : description,
    image: resolveImageUrl(product.data.imageUrl, apiBaseUrl()),
    imageAlt: t('web.product.imageAlt', { name }),
  });
}

export default async function ProductPage({
  params,
}: {
  params: Promise<{ locale: string; slug: string; productId: string }>;
}) {
  const { locale: rawLocale, slug, productId } = await params;
  const locale: Locale | null = parseLocale(rawLocale);
  if (locale === null || !isUuidSegment(productId)) notFound();
  const t = translatorFor(locale);

  const result = await fetchProduct(locale, productId);
  if (!result.ok) {
    if (result.error.status === 404) notFound();
    return (
      <div className="mx-auto max-w-7xl px-4 py-10">
        <SectionError title={t('web.product.errorTitle')} error={result.error} />
      </div>
    );
  }
  const product = result.data;
  if (slug !== product.store.slug) {
    redirect(productPath(locale, product.store.slug, product.id));
  }

  const [reviews, related] = await Promise.all([
    fetchStoreReviews(locale, product.storeId),
    fetchInitialCatalog(locale, {
      storeId: product.storeId,
      query: '',
      categoryId: product.categoryId,
      limit: 8,
    }),
  ]);
  const relatedProducts = related.ok
    ? related.data.items.filter((item) => item.id !== product.id).slice(0, 3)
    : [];

  const name = localizedName(product.nameEn, product.nameNe, locale);
  const otherName = locale === 'ne' ? product.nameEn : product.nameNe;
  const storeName = localizedName(product.store.nameEn, product.store.nameNe, locale);
  const description = localizedNullable(product.descriptionEn, product.descriptionNe, locale);
  const hasRatings = product.store.ratingCount > 0;
  const inStock = product.variants.some((variant) => Number(variant.availableUnits) > 0);
  const storeLogoUrl = resolveImageUrl(product.store.logoUrl, apiBaseUrl());
  const storageNote = localizedNullable(product.storageNoteEn, product.storageNoteNe, locale);
  const returnNote = localizedNullable(
    product.returnPolicyNoteEn,
    product.returnPolicyNoteNe,
    locale,
  );
  const attributes = Object.entries(product.attributes).filter(
    ([, value]) => value !== null && value !== '',
  );

  const freshness: string[] = [];
  if (product.shelfLifeDays !== null) {
    freshness.push(
      t('web.product.shelfLife', {
        days: localizeDigits(String(product.shelfLifeDays), locale === 'ne'),
      }),
    );
  }
  if (product.isPerishable) freshness.push(t('web.product.perishable'));
  freshness.push(
    product.isReturnable
      ? t('web.product.returnable', {
          hours: localizeDigits(String(product.returnWindowHours), locale === 'ne'),
        })
      : t('web.product.notReturnable'),
  );
  freshness.push(
    product.isRefundable ? t('web.product.refundable') : t('web.product.notRefundable'),
  );
  if (storageNote !== '') freshness.push(t('web.product.storageNote', { note: storageNote }));
  if (returnNote !== '') freshness.push(t('web.product.returnNote', { note: returnNote }));

  return (
    <div className="mx-auto max-w-7xl px-3 py-4 sm:px-4 sm:py-6">
      <nav aria-label={t('web.a11y.primaryNavigation')} className="mb-3 text-sm text-ink-muted">
        <Link
          href={localePath(locale, '/')}
          className="inline-flex min-h-11 items-center py-2 hover:text-brand-800 hover:underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          {t('web.nav.home')}
        </Link>
        <span aria-hidden="true">{' / '}</span>
        <Link
          href={localePath(locale, '/catalog')}
          className="inline-flex min-h-11 items-center py-2 hover:text-brand-800 hover:underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          {t('web.nav.categories')}
        </Link>
        <span aria-hidden="true">{' / '}</span>
        <Link
          href={localePath(locale, `/stores/${product.store.slug}`)}
          className="inline-flex min-h-11 items-center py-2 hover:text-brand-800 hover:underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          {storeName}
        </Link>
        <span aria-hidden="true">{' / '}</span>
        <span className="font-semibold text-ink">{name}</span>
      </nav>

      <div className="grid gap-6 rounded-2xl border border-line bg-surface p-4 shadow-card sm:p-6 lg:grid-cols-[1.1fr_1.2fr_0.9fr] xl:gap-8">
        <ProductGallery product={product} />
        <div>
          <p className="flex flex-wrap gap-2">
            <span
              className={`inline-flex rounded-full px-3 py-1 text-xs font-bold ${
                inStock ? 'bg-brand-50 text-brand-800' : 'bg-danger-50 text-danger-700'
              }`}
            >
              {inStock ? t('web.catalog.inStock') : t('web.catalog.outOfStock')}
            </span>
            {product.isOrganic ? (
              <span className="inline-flex rounded-full bg-brand-lime px-3 py-1 text-xs font-bold text-brand-deep">
                {t('web.catalog.organic')}
              </span>
            ) : null}
          </p>
          <h1 className="mt-2.5 text-[26px] font-extrabold leading-tight tracking-tight text-ink sm:text-[32px]">
            {name}
            {otherName !== name ? ` · ${otherName}` : ''}
          </h1>
          <p className="mt-2">
            {hasRatings ? (
              <Rating
                value={Number(product.store.ratingAvg)}
                countLabel={t('web.product.verifiedRatings', {
                  count: localizeDigits(String(product.store.ratingCount), locale === 'ne'),
                })}
                ariaLabel={t('web.stores.rating', {
                  rating: localizeDigits(product.store.ratingAvg, locale === 'ne'),
                  count: localizeDigits(String(product.store.ratingCount), locale === 'ne'),
                })}
              />
            ) : (
              <span className="text-sm text-ink-muted">{t('web.stores.noRatings')}</span>
            )}
          </p>
          <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-ink-muted">
            <span>{t('web.product.soldBy', { store: storeName })}</span>
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                product.store.openNow
                  ? 'bg-brand-100 text-brand-900'
                  : 'bg-neutral-200 text-neutral-800'
              }`}
            >
              {product.store.openNow ? t('web.stores.openNow') : t('web.stores.closedNow')}
            </span>
            {product.origin !== null && product.origin !== '' ? (
              <span>{t('web.product.origin', { origin: product.origin })}</span>
            ) : null}
          </p>

          {product.offers.length > 0 ? (
            <section aria-labelledby="product-offers" className="mt-5">
              <h2 id="product-offers" className="font-semibold text-ink">
                {t('web.product.offersTitle')}
              </h2>
              <ul className="mt-2 space-y-2">
                {product.offers.map((offer) => (
                  <li
                    key={offer.id}
                    className="rounded-xl border border-accent-200 bg-accent-50 p-3 text-sm"
                  >
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-ink">
                        {localizedName(offer.titleEn, offer.titleNe, locale)}
                      </span>
                      <OfferBadge offer={offer} locale={locale} />
                    </p>
                    <p className="mt-1 text-ink-muted">
                      {offerTerms(offer, locale, t).join(' · ')}
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <div className="mt-6">
            <ProductDetailActions product={product} />
          </div>

          <div className="mt-6 space-y-1 rounded-2xl bg-brand-50/70 p-4 text-[15px]">
            {[
              {
                Icon: TruckIcon,
                title: t('web.product.deliveryTitle'),
                body: t('web.product.deliveryBody'),
              },
              {
                Icon: LeafIcon,
                title: t('web.product.freshnessTitle'),
                body: t('web.product.freshnessPromise'),
              },
              {
                Icon: ShieldIcon,
                title: t('web.footer.paymentTitle'),
                body: t('web.product.paymentBody'),
              },
            ].map(({ Icon, title, body }) => (
              <p key={title} className="flex min-h-11 items-start gap-2.5 py-1">
                <Icon className="mt-0.5 h-5 w-5 shrink-0 text-brand-600" />
                <span>
                  <span className="font-bold text-ink">{title}</span>
                  <span className="text-ink-muted">
                    {' — '}
                    {body}
                  </span>
                </span>
              </p>
            ))}
          </div>
        </div>

        <aside className="h-fit rounded-2xl border border-line bg-surface-muted/50 p-5">
          <p className="flex items-center gap-3">
            <span className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-brand-50 text-lg font-extrabold text-brand-800">
              {storeLogoUrl !== null ? (
                <Image src={storeLogoUrl} alt="" fill sizes="48px" className="object-cover" />
              ) : (
                storeName.charAt(0)
              )}
            </span>
            <span className="min-w-0">
              <span className="block truncate font-extrabold text-ink">{storeName}</span>
              <span className="block text-sm text-ink-muted">
                {product.store.openNow ? t('web.stores.openNow') : t('web.stores.closedNow')}
              </span>
            </span>
          </p>
          {hasRatings ? (
            <dl className="mt-4 grid grid-cols-2 gap-3 border-y border-line py-4 text-center">
              <div>
                <dd className="text-xl font-extrabold text-ink">
                  {localizeDigits(product.store.ratingAvg, locale === 'ne')}
                </dd>
                <dt className="text-xs font-medium text-ink-muted">
                  {t('web.product.storeRating')}
                </dt>
              </div>
              <div>
                <dd className="text-xl font-extrabold text-ink">
                  {localizeDigits(String(product.store.ratingCount), locale === 'ne')}
                </dd>
                <dt className="text-xs font-medium text-ink-muted">
                  {t('web.product.verifiedRatings', { count: '' }).trim()}
                </dt>
              </div>
            </dl>
          ) : (
            <p className="mt-4 border-y border-line py-4 text-center text-sm text-ink-muted">
              {t('web.stores.noRatings')}
            </p>
          )}
          <Link
            href={localePath(locale, `/stores/${product.store.slug}`)}
            className="mt-4 flex min-h-11 items-center justify-center rounded-xl border border-brand-200 bg-brand-50 px-4 font-bold text-brand-800 hover:bg-brand-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            {t('web.product.visitStore')}
          </Link>
          <div className="mt-4 rounded-xl bg-surface-muted p-4 text-sm leading-relaxed text-ink-muted">
            <p className="font-bold text-ink">{t('web.location.chooseLocation')}</p>
            <p className="mt-1">{t('web.product.deliveryBody')}</p>
            {product.store.freeDeliveryAbove !== null ? (
              <p className="mt-1 font-semibold text-brand-800">
                {t('web.product.freeAbove', {
                  amount: formatCardMoney(product.store.freeDeliveryAbove, locale),
                })}
              </p>
            ) : null}
            {Number(product.store.minOrderAmount) > 0 ? (
              <p className="mt-1">
                {t('web.stores.minOrder', {
                  amount: formatCardMoney(product.store.minOrderAmount, locale),
                })}
              </p>
            ) : null}
          </div>
        </aside>
      </div>

      <section
        aria-labelledby="product-reviews"
        className="mt-8 rounded-2xl border border-line bg-surface p-5 shadow-card sm:p-6"
      >
        <div className="grid gap-8 lg:grid-cols-2">
          <div>
            <h2 id="product-reviews" className="text-xl font-extrabold tracking-tight text-ink">
              {t('web.product.ratingsReviews')}
            </h2>
            {hasRatings ? (
              <p className="mt-3 flex flex-wrap items-center gap-3">
                <span className="text-4xl font-extrabold text-accent-700">
                  {localizeDigits(product.store.ratingAvg, locale === 'ne')}
                </span>
                <Rating
                  value={Number(product.store.ratingAvg)}
                  countLabel={t('web.product.verifiedRatings', {
                    count: localizeDigits(String(product.store.ratingCount), locale === 'ne'),
                  })}
                  ariaLabel={t('web.stores.rating', {
                    rating: localizeDigits(product.store.ratingAvg, locale === 'ne'),
                    count: localizeDigits(String(product.store.ratingCount), locale === 'ne'),
                  })}
                />
              </p>
            ) : null}
            {reviews.ok && reviews.data.length > 0 ? (
              <ul className="mt-4 divide-y divide-line">
                {reviews.data.map((review) => (
                  <li key={review.id} className="py-3">
                    <p className="flex flex-wrap items-center gap-2 font-bold text-ink">
                      {review.customerDisplayName}
                      <span aria-hidden="true" className="text-accent-700">
                        {'★'.repeat(Math.max(0, Math.min(5, review.storeRating)))}
                      </span>
                    </p>
                    {review.comment !== null && review.comment !== '' ? (
                      <p className="mt-1 text-[15px] leading-relaxed text-ink-muted">
                        {review.comment}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-ink-muted">{t('web.product.noReviewsYet')}</p>
            )}
          </div>
          {relatedProducts.length > 0 ? (
            <div>
              <h2 className="text-xl font-extrabold tracking-tight text-ink">
                {t('web.product.relatedTitle')}
              </h2>
              <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
                {relatedProducts.map((item) => {
                  const itemName = localizedName(item.nameEn, item.nameNe, locale);
                  const itemImage = resolveImageUrl(item.imageUrl, apiBaseUrl());
                  return (
                    <li key={item.id}>
                      <Link
                        href={localePath(
                          locale,
                          `/stores/${product.store.slug}/products/${item.id}`,
                        )}
                        className="block overflow-hidden rounded-2xl border border-line bg-surface shadow-card transition hover:shadow-card-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
                      >
                        <span className="relative block aspect-[4/3] bg-brand-50">
                          {itemImage !== null ? (
                            <Image
                              src={itemImage}
                              alt=""
                              fill
                              sizes="(max-width: 640px) 50vw, 220px"
                              className="object-cover"
                            />
                          ) : (
                            <span
                              aria-hidden="true"
                              className="flex h-full w-full items-center justify-center text-3xl font-extrabold text-brand-800"
                            >
                              {itemName.charAt(0)}
                            </span>
                          )}
                        </span>
                        <span className="block p-3">
                          <span className="block truncate font-bold text-ink">{itemName}</span>
                          {item.minVariantPrice !== null ? (
                            <span className="mt-0.5 block font-extrabold text-accent-700">
                              {formatCardMoney(item.minVariantPrice, locale)}
                            </span>
                          ) : null}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
        </div>
      </section>

      <div className="mt-6 grid gap-4 pb-10 md:grid-cols-2">
        <section
          aria-labelledby="product-description"
          className="rounded-2xl border border-line bg-surface p-5 shadow-card"
        >
          <h2 id="product-description" className="text-xl font-semibold tracking-tight">
            {t('web.product.descriptionTitle')}
          </h2>
          <p className="mt-2 whitespace-pre-line text-ink-muted">
            {description === '' ? t('web.product.noDescription') : description}
          </p>
          {attributes.length > 0 ? (
            <dl className="mt-4 space-y-1 text-sm">
              {attributes.map(([key, value]) => (
                <div key={key} className="flex gap-2">
                  <dt className="font-medium text-ink">{key}</dt>
                  <dd className="text-ink-muted">{String(value)}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </section>
        <section
          aria-labelledby="product-freshness"
          className="rounded-2xl border border-line bg-surface p-5 shadow-card"
        >
          <h2 id="product-freshness" className="text-xl font-semibold tracking-tight">
            {t('web.product.freshnessTitle')}
          </h2>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-ink-muted">
            {freshness.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
