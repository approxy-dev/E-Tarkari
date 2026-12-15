import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { LocationPicker } from '../../../components/location-picker';
import { StoreList } from '../../../components/store-list';
import { parseStoresSearchParams } from '../../../lib/discovery';
import { localePath, parseLocale, translatorFor } from '../../../lib/i18n';
import { pageMetadata } from '../../../lib/seo';
import { fetchCategories, fetchInitialStores } from '../../../lib/server-discovery';

/**
 * Store list (T8.03): location picker, search (`?q=` from the hero),
 * category filter (`?category=` from tiles/banners), pin-priced cards.
 *
 * The first page and the category tree are server-fetched so the SSR
 * HTML already contains stores (first paint/SEO, shared links); the
 * client island refetches with the visitor's pin and owns typing,
 * filtering and load-more. An API failure still renders the page shell
 * with the picker — the island retries client-side on mount.
 */
export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const locale = parseLocale((await params).locale);
  if (locale === null) return {};
  const t = translatorFor(locale);
  return pageMetadata({
    locale,
    route: '/stores',
    title: t('web.stores.title'),
    description: t('web.stores.subtitle'),
  });
}

export default async function StoresPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ q?: string | string[]; category?: string | string[] }>;
}) {
  const locale = parseLocale((await params).locale);
  if (locale === null) notFound();
  const t = translatorFor(locale);
  const { query, categoryId } = parseStoresSearchParams(await searchParams);
  const [categories, initial] = await Promise.all([
    fetchCategories(locale),
    fetchInitialStores(locale, { query, categoryId, limit: 20 }),
  ]);

  return (
    <div className="mx-auto max-w-7xl px-3 py-6 sm:px-4 sm:py-8">
      <h1 className="text-[26px] font-extrabold tracking-tight text-ink sm:text-[32px]">
        {t('web.stores.nearYouTitle')}
        <span className="ml-2 align-middle text-base font-medium text-ink-muted">
          {t('web.stores.valleySubtitle')}
        </span>
      </h1>
      <p className="mt-1.5 text-ink-muted">{t('web.stores.subtitle')}</p>
      <div className="mt-6">
        <LocationPicker variant="full" />
      </div>
      <div className="mt-5">
        <StoreList
          initial={initial.ok ? initial.data : null}
          initialError={initial.ok ? null : initial.error}
          initialQuery={query}
          initialCategoryId={categoryId}
          categories={categories.ok ? categories.data : []}
        />
      </div>
      <section className="mt-10 flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-gradient-to-r from-brand-deep to-brand-600 p-6 text-white shadow-card sm:p-8">
        <div className="min-w-0">
          <h2 className="text-[22px] font-extrabold tracking-tight text-white">
            {t('web.stores.ownStoreTitle')}
          </h2>
          <p className="mt-1 max-w-xl text-[15px] leading-relaxed text-brand-50">
            {t('web.stores.ownStoreBody')}
          </p>
        </div>
        <a
          href={localePath(locale, '/help')}
          className="inline-flex min-h-12 shrink-0 items-center rounded-xl bg-accent-700 px-6 font-bold text-white shadow-sm hover:bg-accent-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-lime"
        >
          {t('web.stores.registerStore')}
        </a>
      </section>
    </div>
  );
}
