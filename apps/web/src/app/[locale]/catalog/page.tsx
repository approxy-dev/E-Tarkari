import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CatalogBrowser } from '../../../components/catalog-browser';
import { SectionError } from '../../../components/discovery-states';
import { localePath, parseLocale, translatorFor } from '../../../lib/i18n';
import { pageMetadata } from '../../../lib/seo';
import { fetchCrossStoreCatalog } from '../../../lib/server-catalog';

/**
 * Cross-store catalog / category / search (redesign Phase C, w3).
 * Query params: `q` (synonym-expanded), `category`, `flash=1`,
 * `offer=1` — the header search and nav land here. Aggregation and
 * bounds live in `fetchCrossStoreCatalog`.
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
  return pageMetadata({ locale, route: '/catalog', title: t('web.catalog.pageTitle') });
}

export default async function CatalogPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const locale = parseLocale((await params).locale);
  if (locale === null) notFound();
  const t = translatorFor(locale);
  const query = await searchParams;
  const first = (value: string | string[] | undefined) =>
    Array.isArray(value) ? (value[0] ?? '') : (value ?? '');
  const q = first(query.q).slice(0, 80);
  const category = first(query.category);
  const result = await fetchCrossStoreCatalog(locale, q);

  return (
    <div className="mx-auto max-w-[1240px] px-3 py-4 sm:px-4 sm:py-6">
      <nav aria-label={t('web.a11y.primaryNavigation')} className="mb-3 text-sm text-ink-muted">
        <Link
          href={localePath(locale, '/')}
          className="inline-flex min-h-11 items-center py-2 hover:text-brand-800 hover:underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          {t('web.nav.home')}
        </Link>
        <span aria-hidden="true">{' / '}</span>
        <span className="font-semibold text-ink">{t('web.nav.categories')}</span>
        {q.trim() !== '' ? (
          <>
            <span aria-hidden="true">{' / '}</span>
            <span className="font-semibold text-ink">{q.trim()}</span>
          </>
        ) : null}
      </nav>
      {result.ok ? (
        <CatalogBrowser
          entries={result.data.entries}
          categories={result.data.categories}
          stores={result.data.stores}
          expandedTerms={result.data.expandedTerms}
          initial={{
            query: q,
            categoryId: category === '' ? null : category,
            flashOnly: first(query.flash) === '1',
            onOfferOnly: first(query.offer) === '1',
          }}
        />
      ) : (
        <SectionError title={t('web.catalog.errorTitle')} error={result.error} />
      )}
    </div>
  );
}
