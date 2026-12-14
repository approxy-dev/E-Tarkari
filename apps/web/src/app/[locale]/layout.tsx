import type { Metadata, Viewport } from 'next';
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
    // Brand §5.6: favicon/touch/manifest icons from the app-icon mark,
    // OG default is the primary lockup on a cream card.
    icons: {
      icon: [
        { url: '/brand/favicon-32.png', sizes: '32x32', type: 'image/png' },
        { url: '/brand/favicon-48.png', sizes: '48x48', type: 'image/png' },
        { url: '/brand/icon-192.png', sizes: '192x192', type: 'image/png' },
      ],
      apple: [{ url: '/brand/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
    },
    manifest: '/manifest.webmanifest',
    openGraph: {
      title: t('web.meta.title'),
      description: t('web.meta.description'),
      locale: locale === 'ne' ? 'ne_NP' : 'en_US',
      type: 'website',
      images: [
        {
          url: '/brand/og-image.png',
          width: 1200,
          height: 630,
          alt: t('web.brand.logoAlt'),
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title: t('web.meta.title'),
      description: t('web.meta.description'),
      images: ['/brand/og-image.png'],
    },
  };
}

/** Brand primary, so mobile browser chrome matches the header. */
export const viewport: Viewport = { themeColor: '#0B5D2E' };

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
