'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { guardRedirect } from '../lib/auth';
import { useI18n } from './i18n-provider';
import { useSession } from './session-provider';

/**
 * Route guard for account/checkout pages (T8.02).
 *
 * Client-side by necessity: the session cookie is httpOnly and scoped to
 * the API origin, so the Next server cannot read it to gate SSR. The
 * guard therefore renders a loading state while the bootstrap runs,
 * redirects anonymous visitors to login with a sanitised `next` back to
 * this route, and renders children only for a signed-in customer. This
 * is a UX gate, not a security boundary — every API route behind these
 * pages enforces its own roles server-side.
 */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { locale, t } = useI18n();
  const { status } = useSession();
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    // Query read from window, not useSearchParams: the hook would bail
    // these pages out of SSR entirely for a value only the redirect needs.
    const redirect = guardRedirect(status, locale, `${pathname}${window.location.search}`);
    if (redirect === null) return;
    // A short delay, cancelled on unmount: logout/account-deletion
    // (T8.07) clears the session and navigates home in the same
    // breath, and an immediate replace would race that push and
    // land the customer on login instead. If this page is still
    // mounted after the delay, the visit really is anonymous.
    const timer = window.setTimeout(() => router.replace(redirect), 100);
    return () => window.clearTimeout(timer);
  }, [status, locale, pathname, router]);

  if (status !== 'authenticated') {
    return (
      <div className="mx-auto max-w-6xl px-4 py-16" role="status">
        <p className="text-neutral-500">{t('common.loading')}</p>
      </div>
    );
  }
  return <>{children}</>;
}
