import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { BannerCarousel } from '../../components/banner-carousel';
import { CategoryTiles } from '../../components/category-tiles';
import { SectionError } from '../../components/discovery-states';
import { NearbyStores } from '../../components/nearby-stores';
import { localePath, parseLocale, translatorFor } from '../../lib/i18n';
import { pageMetadata } from '../../lib/seo';
import { fetchBanners, fetchCategories } from '../../lib/server-discovery';

/**
 * Home (T8.03): hero + store search, banner carousel, category tiles,
 * nearby/popular stores.
 *
 * Rendering split (phase8-notes §3): banners and categories are fetched
 * on the server with a 60s data cache — same for every visitor, real
 * content in the first paint for SEO. The store section is a client
 * island priced for the visitor's `localStorage` pin. The page itself is
 * dynamic SSR rather than ISR so an API outage at build/deploy time can
 * never bake an error (or stale banners) into static HTML; the data
 * cache still bounds API load. Section failures render in place with a
 * retry — the rest of the page serves regardless.
 */
export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const locale = parseLocale((await params).locale);
  if (locale === null) return {};
  return pageMetadata({ locale, route: '/' });
}

export default async function HomePage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = parseLocale((await params).locale);
  if (locale === null) notFound();
  const t = translatorFor(locale);
  const [banners, categories] = await Promise.all([fetchBanners(locale), fetchCategories(locale)]);

  return (
    <div className="mx-auto max-w-6xl px-4">
      <section className="py-10 sm:py-14">
        <h1 className="max-w-2xl text-4xl font-bold tracking-tight text-brand-900 sm:text-5xl">
          {t('web.home.heroTitle')}
        </h1>
        <p className="mt-4 max-w-xl text-lg text-ink-muted">{t('web.home.heroSubtitle')}</p>
        <form
          action={localePath(locale, '/stores')}
          method="get"
          role="search"
          className="mt-8 flex max-w-xl gap-2"
        >
          <label htmlFor="home-search" className="sr-only">
            {t('web.home.searchLabel')}
          </label>
          <input
            id="home-search"
            name="q"
            type="search"
            placeholder={t('web.home.searchPlaceholder')}
            className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-4 py-3 text-base shadow-sm placeholder:text-ink-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          />
          <button
            type="submit"
            className="rounded-lg bg-brand-600 px-5 py-3 font-medium text-white shadow-sm hover:bg-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            {t('common.search')}
          </button>
        </form>
        <p className="mt-6">
          <Link
            href={localePath(locale, '/stores')}
            className="inline-flex min-h-10 items-center py-2 font-medium text-brand-800 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            {t('web.home.browseStores')}
          </Link>
        </p>
      </section>

      {banners.ok ? (
        banners.data.length > 0 ? (
          <div className="pb-10">
            <BannerCarousel banners={banners.data} />
          </div>
        ) : null
      ) : (
        <div className="pb-10">
          <SectionError title={t('web.home.bannersError')} error={banners.error} />
        </div>
      )}

      <section aria-labelledby="home-categories" className="pb-12">
        <h2 id="home-categories" className="text-2xl font-semibold tracking-tight">
          {t('web.home.categoriesTitle')}
        </h2>
        {categories.ok ? (
          <CategoryTiles categories={categories.data} locale={locale} />
        ) : (
          <div className="mt-4">
            <SectionError title={t('web.home.categoriesError')} error={categories.error} />
          </div>
        )}
      </section>

      <NearbyStores />
    </div>
  );
}
