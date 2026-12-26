import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { SectionError } from '../../../components/discovery-states';
import { apiBaseUrl } from '../../../lib/api';
import { flattenCategoryTree, localizedName, resolveImageUrl } from '../../../lib/discovery';
import { localePath, parseLocale, translatorFor } from '../../../lib/i18n';
import { pageMetadata } from '../../../lib/seo';
import { fetchCategories } from '../../../lib/server-discovery';

/**
 * Categories (parity with the Expo Categories tab): the full
 * category tree as tappable rows, children indented, each row
 * opening the cross-store catalog filtered to that category —
 * the same destination mobile rows push. Server-rendered from
 * the data-cached tree; an API outage renders the section error
 * with retry, never a 500.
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
  return pageMetadata({ locale, route: '/categories', title: t('mobile.categoriesBrowse') });
}

export default async function CategoriesPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = parseLocale((await params).locale);
  if (locale === null) notFound();
  const t = translatorFor(locale);
  const result = await fetchCategories(locale);
  const rows = result.ok ? flattenCategoryTree(result.data) : [];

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
      </nav>
      <h1 className="mb-4 text-2xl font-bold text-ink">{t('mobile.categoriesBrowse')}</h1>
      {!result.ok ? (
        <SectionError title={t('web.home.categoriesError')} error={result.error} />
      ) : rows.length === 0 ? (
        <p className="text-ink-muted">{t('web.home.categoriesEmpty')}</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {rows.map((row) => {
            const name = localizedName(row.nameEn, row.nameNe, locale);
            const imageUrl = resolveImageUrl(row.imageUrl, apiBaseUrl());
            return (
              <li key={row.id} style={{ marginLeft: Math.min(row.depth, 3) * 20 }}>
                <Link
                  href={`${localePath(locale, '/catalog')}?category=${row.id}`}
                  aria-label={t('mobile.categoryProducts', { name })}
                  className="flex min-h-[72px] items-center gap-3.5 rounded-[18px] border border-line bg-surface p-3.5 shadow-card transition hover:border-brand-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
                >
                  {imageUrl !== null ? (
                    <Image
                      src={imageUrl}
                      alt=""
                      width={64}
                      height={64}
                      className="h-16 w-16 shrink-0 rounded-[14px] object-cover"
                    />
                  ) : (
                    <span
                      aria-hidden="true"
                      className="flex h-16 w-16 shrink-0 items-center justify-center rounded-[14px] bg-brand-50 text-2xl font-bold text-brand-800"
                    >
                      {name.charAt(0)}
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-bold text-ink">{name}</span>
                    <span className="block truncate text-sm text-ink-muted">
                      {locale === 'ne' ? row.nameEn : row.nameNe}
                    </span>
                  </span>
                  <span aria-hidden="true" className="text-2xl text-ink-muted">
                    {'›'}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
