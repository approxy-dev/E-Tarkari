import type { Metadata } from 'next';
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
import { fetchProduct } from '../../../../../../lib/server-catalog';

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
      <div className="mx-auto max-w-6xl px-4 py-10">
        <SectionError title={t('web.product.errorTitle')} error={result.error} />
      </div>
    );
  }
  const product = result.data;
  if (slug !== product.store.slug) {
    redirect(productPath(locale, product.store.slug, product.id));
  }

  const name = localizedName(product.nameEn, product.nameNe, locale);
  const otherName = locale === 'ne' ? product.nameEn : product.nameNe;
  const storeName = localizedName(product.store.nameEn, product.store.nameNe, locale);
  const description = localizedNullable(product.descriptionEn, product.descriptionNe, locale);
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
    <div className="mx-auto max-w-6xl px-4 py-8">
      <p className="mb-4">
        <Link
          href={localePath(locale, `/stores/${product.store.slug}`)}
          className="inline-flex min-h-10 items-center py-2 text-sm font-medium text-brand-800 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          {t('web.product.backToStore', { store: storeName })}
        </Link>
      </p>

      <div className="grid gap-8 md:grid-cols-2">
        <ProductGallery product={product} />
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-brand-900">{name}</h1>
          {otherName !== name ? <p className="mt-1 text-ink-muted">{otherName}</p> : null}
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
        </div>
      </div>

      <div className="mt-10 grid gap-4 md:grid-cols-2">
        <section
          aria-labelledby="product-description"
          className="rounded-xl border border-line bg-surface p-5"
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
          className="rounded-xl border border-line bg-surface p-5"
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
