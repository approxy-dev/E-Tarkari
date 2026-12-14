'use client';

import type { ReactNode } from 'react';
import type { Locale } from '../lib/i18n';
import { I18nProvider } from './i18n-provider';
import { LocationProvider } from './location-provider';
import { ToastProvider } from './toast-provider';

/**
 * The client provider stack, mounted once by the locale layout.
 * Order matters: toasts render errors in the active locale, so
 * `ToastProvider` sits inside `I18nProvider`.
 */
export function Providers({ locale, children }: { locale: Locale; children: ReactNode }) {
  return (
    <I18nProvider locale={locale}>
      <LocationProvider>
        <ToastProvider>{children}</ToastProvider>
      </LocationProvider>
    </I18nProvider>
  );
}
