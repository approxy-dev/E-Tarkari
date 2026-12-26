import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { Footer } from '../../components/footer';
import { Header } from '../../components/header';
import { Providers } from '../../components/providers';
import { OfflineBanner } from '../../components/offline-banner';
import { BottomNav } from '../../components/site-nav';
import { fontVariables } from '../../lib/fonts';
import { LOCALES, parseLocale, translatorFor } from '../../lib/i18n';
import { pageMetadata } from '../../lib/seo';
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
  // Home/default metadata via the one builder (T8.08); every child route
  // overrides it with its own canonical/alternates/OG. Icons + manifest
  // are layout-only and merge into every page.
  return {
    ...pageMetadata({ locale, route: '/' }),
    icons: {
      icon: [
        { url: '/brand/logo-mark.svg', type: 'image/svg+xml' },
        { url: '/brand/favicon-32.png', sizes: '32x32', type: 'image/png' },
        { url: '/brand/favicon-48.png', sizes: '48x48', type: 'image/png' },
        { url: '/brand/icon-192.png', sizes: '192x192', type: 'image/png' },
      ],
      apple: [{ url: '/brand/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
    },
    manifest: '/manifest.webmanifest',
    applicationName: t('common.appName'),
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
    <html lang={locale} className={fontVariables}>
      <body className="flex min-h-screen flex-col bg-surface-muted text-ink">
        <Providers locale={locale}>
          <a
            href="#main"
            className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-brand-700 focus:px-4 focus:py-2 focus:font-medium focus:text-white"
          >
            {t('web.a11y.skipToContent')}
          </a>
          <Header locale={locale} />
          <OfflineBanner />
          <main id="main" tabIndex={-1} className="flex-1 pb-16 focus:outline-none md:pb-0">
            {children}
          </main>
          <Footer locale={locale} />
          <BottomNav />
        </Providers>
      </body>
    </html>
  );
}
