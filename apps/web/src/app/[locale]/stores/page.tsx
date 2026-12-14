import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { LocationPicker } from '../../../components/location-picker';
import { StoreList } from '../../../components/store-list';
import { parseStoresSearchParams } from '../../../lib/discovery';
import { parseLocale, translatorFor } from '../../../lib/i18n';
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
    <div className="mx-auto max-w-6xl px-4 py-10">
      <h1 className="text-3xl font-bold tracking-tight text-brand-900">{t('web.stores.title')}</h1>
      <p className="mt-2 text-ink-muted">{t('web.stores.subtitle')}</p>
      <div className="mt-6">
        <LocationPicker variant="full" />
      </div>
      <div className="mt-6">
        <StoreList
          initial={initial.ok ? initial.data : null}
          initialError={initial.ok ? null : initial.error}
          initialQuery={query}
          initialCategoryId={categoryId}
          categories={categories.ok ? categories.data : []}
        />
      </div>
    </div>
  );
}
