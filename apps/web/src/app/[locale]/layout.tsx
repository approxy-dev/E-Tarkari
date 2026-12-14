import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { Footer } from '../../components/footer';
import { Header } from '../../components/header';
import { Providers } from '../../components/providers';
import { LOCALES, parseLocale, translatorFor } from '../../lib/i18n';
import '../globals.css';

/**
 * Locale root layout (T8.01). This is the app's root layout — there is no
 * `app/layout.tsx` — because `<html lang>` must match the URL locale, and
 * only the `[locale]` segment knows it. Middleware guarantees the segment
 * is `en`/`ne` for real traffic; the `parseLocale` guard here is defence
 * in depth so a matcher change can never render a bogus locale shell.
 */
export function generateStaticParams(): Array<{ locale: string }> {
  return LOCALES.map((locale) => ({ locale }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const locale = parseLocale((await params).locale);
  if (locale === null) return {};
  const t = translatorFor(locale);
  return {
    title: t('web.meta.title'),
    description: t('web.meta.description'),
    alternates: {
      canonical: `/${locale}`,
      languages: { en: '/en', ne: '/ne' },
    },
  };
}

export default async function LocaleLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const locale = parseLocale((await params).locale);
  if (locale === null) notFound();
  const t = translatorFor(locale);

  return (
    <html lang={locale}>
      <body className="flex min-h-screen flex-col bg-surface-muted text-ink">
        <Providers locale={locale}>
          <a
            href="#main"
            className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-brand-700 focus:px-4 focus:py-2 focus:font-medium focus:text-white"
          >
            {t('web.a11y.skipToContent')}
          </a>
          <Header locale={locale} />
          <main id="main" className="flex-1">
            {children}
          </main>
          <Footer locale={locale} />
        </Providers>
      </body>
    </html>
  );
}
