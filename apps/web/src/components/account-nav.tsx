'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { loginPath } from '../lib/auth';
import { localePath } from '../lib/i18n';
import { useI18n } from './i18n-provider';
import { useSession } from './session-provider';

/**
 * Header account state (T8.02): log-in link when anonymous, account link
 * plus log-out when signed in. While the session bootstrap is in flight
 * it renders the neutral account link — the same placeholder the shell
 * shipped — so the header does not flash "Log in" at a signed-in user.
 */
export function AccountNav() {
  const { locale, t } = useI18n();
  const { status, user, logout } = useSession();
  const pathname = usePathname();
  const router = useRouter();

  const linkClass =
    'inline-flex min-h-10 items-center whitespace-nowrap rounded-md px-2 py-2 text-sm sm:px-3 font-medium text-neutral-700 hover:bg-neutral-100 hover:text-neutral-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700';

  if (status === 'anonymous') {
    return (
      <Link href={loginPath(locale, pathname)} className={linkClass}>
        {t('web.nav.login')}
      </Link>
    );
  }

  if (status === 'authenticated' && user !== null) {
    return (
      <span className="flex flex-nowrap items-center gap-1">
        <Link href={localePath(locale, '/account')} className={linkClass}>
          {user.fullName.split(' ')[0] ?? t('web.nav.account')}
        </Link>
        <button
          type="button"
          className={linkClass}
          onClick={() => {
            void logout().then(() => router.push(localePath(locale, '/')));
          }}
        >
          {t('common.logout')}
        </button>
      </span>
    );
  }

  return (
    <Link href={localePath(locale, '/account')} className={linkClass}>
      {t('web.nav.account')}
    </Link>
  );
}
