import Link from 'next/link';
import { notFound } from 'next/navigation';
import { localePath, parseLocale, translatorFor } from '../../lib/i18n';

/**
 * Home shell (T8.01): hero + search placeholder + categories placeholder,
 * fully dictionary-driven in both locales. T8.03 replaces the placeholders
 * with banners, category tiles and nearby stores; the search form already
 * targets the store list route it will filter (`/[locale]/stores?q=…`).
 */
export default async function HomePage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = parseLocale((await params).locale);
  if (locale === null) notFound();
  const t = translatorFor(locale);

  return (
    <div className="mx-auto max-w-6xl px-4">
      <section className="py-12 sm:py-16">
        <h1 className="max-w-2xl text-4xl font-bold tracking-tight text-brand-900 sm:text-5xl">
          {t('web.home.heroTitle')}
        </h1>
        <p className="mt-4 max-w-xl text-lg text-neutral-600">{t('web.home.heroSubtitle')}</p>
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
            className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-4 py-3 text-base shadow-sm placeholder:text-neutral-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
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
            className="font-medium text-brand-800 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            {t('web.home.browseStores')}
          </Link>
        </p>
      </section>
      <section aria-labelledby="home-categories" className="pb-16">
        <h2 id="home-categories" className="text-2xl font-semibold tracking-tight">
          {t('web.home.categoriesTitle')}
        </h2>
        <p className="mt-3 text-neutral-500">{t('web.home.comingSoon')}</p>
      </section>
    </div>
  );
}
