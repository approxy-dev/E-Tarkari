import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { fontVariables } from '../lib/fonts';
import { I18nProvider } from '../components/i18n-provider';
import { SessionProvider } from '../components/session-provider';
import { translatorFor } from '../lib/i18n';
import { THEME_INIT_SCRIPT } from '../lib/theme';
import './globals.css';

/**
 * Console root layout (T9.01). No locale segment: SSR renders the
 * default language and the i18n provider applies the stored/profile
 * preference after mount (see lib/i18n). The console is never indexed.
 */
const t = translatorFor('en');


export const metadata: Metadata = {
  title: t('console.meta.title'),
  description: t('console.meta.description'),
  robots: { index: false, follow: false },
  icons: {
    icon: [
      { url: '/brand/logo-mark.svg', type: 'image/svg+xml' },
      { url: '/brand/favicon-32.png', sizes: '32x32', type: 'image/png' },
      { url: '/brand/favicon-48.png', sizes: '48x48', type: 'image/png' },
      { url: '/brand/icon-192.png', sizes: '192x192', type: 'image/png' },
    ],
    apple: [{ url: '/brand/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  applicationName: t('console.meta.title'),
};

/** Brand primary, so browser chrome matches the header. */
export const viewport: Viewport = { themeColor: '#0B5D2E', width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={fontVariables} suppressHydrationWarning>
      <head>
        {/* Before paint: saved/system theme, no light flash. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-screen bg-surface-muted text-ink">
        <I18nProvider>
          <SessionProvider>{children}</SessionProvider>
        </I18nProvider>
      </body>
    </html>
  );
}
