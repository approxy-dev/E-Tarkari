'use client';

import type { ReactNode } from 'react';
import type { Locale } from '../lib/i18n';
import { CartDrawer } from './cart-drawer';
import { CartProvider } from './cart-provider';
import { I18nProvider } from './i18n-provider';
import { LocationProvider } from './location-provider';
import { NotificationsProvider } from './notifications-provider';
import { SessionProvider } from './session-provider';
import { ToastProvider } from './toast-provider';

/**
 * The client provider stack, mounted once by the locale layout.
 * Order matters: toasts render errors in the active locale, so
 * `ToastProvider` sits inside `I18nProvider`; the session bootstrap
 * (T8.02) runs inside the locale too, though it renders no copy itself.
 * The unread-notification count (T8.07) reads the session, so it sits
 * inside it; the cart (T8.05) sits innermost for the same reason, and
 * the drawer renders beside every page.
 */
export function Providers({ locale, children }: { locale: Locale; children: ReactNode }) {
  return (
    <I18nProvider locale={locale}>
      <SessionProvider>
        <NotificationsProvider>
          <LocationProvider>
            <ToastProvider>
              <CartProvider>
                {children}
                <CartDrawer />
              </CartProvider>
            </ToastProvider>
          </LocationProvider>
        </NotificationsProvider>
      </SessionProvider>
    </I18nProvider>
  );
}
