import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { SectionError } from '../../../../components/discovery-states';
import { OfferCard } from '../../../../components/offer-badge';
import { StoreCatalog } from '../../../../components/store-catalog';
import { StoreHeader } from '../../../../components/store-header';
import {
  isUuidSegment,
  localizedName,
  localizedNullable,
  parseCatalogSearchParams,
} from '../../../../lib/catalog';
import { localePath, parseLocale, translatorFor, type Locale } from '../../../../lib/i18n';
import { pageMetadata } from '../../../../lib/seo';
import { resolveImageUrl } from '../../../../lib/discovery';
import { apiBaseUrl } from '../../../../lib/api';
import {
  fetchInitialCatalog,
  fetchStoreById,
  fetchStoreBySlug,
  fetchStoreOffers,
} from '../../../../lib/server-catalog';
import { fetchCategories } from '../../../../lib/server-discovery';

/**
 * Store page (T8.04): header + offers strip + catalog.
 *
 * The route segment is normally the slug. A UUID segment (banner
 * `store` targets, deep links) resolves through the public by-id
 * read and redirects to the canonical slug, filters preserved —
 * one URL per store per language. Header, offers and the catalog
 * first page are server-rendered (first paint/SEO); the catalog
 * island owns search/filter/load-more and favorite/cart state,
 * and the header's quote island prices the visitor's pin.
 * An API 404 is the page 404; other failures render in place
 * with a retry and the shell still serves.
 */
export const dynamic = 'force-dynamic';

const PAGE_LIMIT = 20;

async function resolveStore(locale: Locale, segment: string) {
  return isUuidSegment(segment)
    ? fetchStoreById(locale, segment)
    : fetchStoreBySlug(locale, segment);
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale, slug } = await params;
  const locale = parseLocale(rawLocale);
  if (locale === null) return {};
  const t = translatorFor(locale);
  const store = await resolveStore(locale, slug);
  if (!store.ok) {
    // API down / unknown slug: still self-canonical, never the home
    // page's canonical inherited from the layout (T8.08).
    return pageMetadata({ locale, route: `/stores/${slug}`, title: t('web.stores.title') });
  }
  const name = localizedName(store.data.nameEn, store.data.nameNe, locale);
  const description = localizedNullable(store.data.descriptionEn, store.data.descriptionNe, locale);
  return pageMetadata({
    locale,
    // Canonical is the slug even when the visitor arrived by UUID.
    route: `/stores/${store.data.slug}`,
    title: name,
    description:
      description === ''
        ? t('web.meta.storeDescription', { store: name, app: t('common.appName') })
        : description,
    image: resolveImageUrl(store.data.bannerUrl ?? store.data.logoUrl, apiBaseUrl()),
    imageAlt: name,
  });
}

export default async function StorePage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; slug: string }>;
  searchParams: Promise<{
    q?: string | string[];
    category?: string | string[];
    offer?: string | string[];
  }>;
}) {
  const { locale: rawLocale, slug: segment } = await params;
  const locale = parseLocale(rawLocale);
  if (locale === null) notFound();
  const t = translatorFor(locale);
  const rawSearch = await searchParams;
  const { query, categoryId } = parseCatalogSearchParams(rawSearch);
  const offerParam = Array.isArray(rawSearch.offer) ? rawSearch.offer[0] : rawSearch.offer;
  const highlightOfferId = offerParam && isUuidSegment(offerParam) ? offerParam : null;

  const storeResult = await resolveStore(locale, segment);
  if (!storeResult.ok) {
    if (storeResult.error.status === 404) notFound();
    return (
      <div className="mx-auto max-w-[1240px] px-3 py-8 sm:px-4">
        <SectionError title={t('web.store.errorTitle')} error={storeResult.error} />
        <p className="mt-6">
          <Link
            href={localePath(locale, '/stores')}
            className="inline-flex min-h-11 items-center py-2 font-medium text-brand-800 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            {t('web.store.backToStores')}
          </Link>
        </p>
      </div>
    );
  }
  const store = storeResult.data;

  if (segment !== store.slug) {
    const paramsOut = new URLSearchParams();
    if (query !== '') paramsOut.set('q', query);
    if (categoryId !== null) paramsOut.set('category', categoryId);
    if (highlightOfferId !== null) paramsOut.set('offer', highlightOfferId);
    const search = paramsOut.toString();
    redirect(`${localePath(locale, `/stores/${store.slug}`)}${search === '' ? '' : `?${search}`}`);
  }

  const [categories, catalog, offers] = await Promise.all([
    fetchCategories(locale),
    fetchInitialCatalog(locale, { storeId: store.id, query, categoryId, limit: PAGE_LIMIT }),
    fetchStoreOffers(locale, store.id),
  ]);

  return (
    <div className="mx-auto max-w-[1240px] px-3 py-6 sm:px-4">
      <p className="mb-4">
        <Link
          href={localePath(locale, '/stores')}
          className="inline-flex min-h-11 items-center py-2 text-sm font-medium text-brand-800 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          {t('web.store.backToStores')}
        </Link>
      </p>
      <StoreHeader store={store} locale={locale} />

      <section aria-labelledby="store-offers" className="mt-10">
        <h2 id="store-offers" className="text-2xl font-semibold tracking-tight">
          {t('web.store.offersTitle')}
        </h2>
        {offers.ok ? (
          offers.data.length > 0 ? (
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              {offers.data.map((offer) => (
                <div
                  key={offer.id}
                  id={`offer-${offer.id}`}
                  className={
                    offer.id === highlightOfferId
                      ? 'rounded-xl ring-2 ring-accent-500 ring-offset-2'
                      : undefined
                  }
                >
                  <OfferCard offer={offer} locale={locale} />
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-3 text-ink-muted">{t('web.store.noOffers')}</p>
          )
        ) : (
          <div className="mt-4">
            <SectionError title={t('web.store.offersError')} error={offers.error} />
          </div>
        )}
      </section>

      <section aria-labelledby="store-catalog" className="mt-10">
        <h2 id="store-catalog" className="text-2xl font-semibold tracking-tight">
          {t('web.catalog.title')}
        </h2>
        <div className="mt-4">
          <StoreCatalog
            storeId={store.id}
            storeSlug={store.slug}
            initial={catalog.ok ? catalog.data : null}
            initialError={catalog.ok ? null : catalog.error}
            initialQuery={query}
            initialCategoryId={categoryId}
            highlightOfferId={highlightOfferId}
            categories={categories.ok ? categories.data : []}
          />
        </div>
      </section>
    </div>
  );
}
