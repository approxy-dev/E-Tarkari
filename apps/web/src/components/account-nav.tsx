'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { loginPath } from '../lib/auth';
import { localePath } from '../lib/i18n';
import { useI18n } from './i18n-provider';
import { UserIcon } from './icons';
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
    'inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-2 text-[15px] font-medium text-white hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-lime';

  if (status === 'anonymous') {
    return (
      <Link href={loginPath(locale, pathname)} className={linkClass}>
        <UserIcon className="h-5 w-5" />
        <span className="hidden sm:inline">{t('web.nav.login')}</span>
      </Link>
    );
  }

  if (status === 'authenticated' && user !== null) {
    return (
      <span className="flex flex-nowrap items-center gap-1">
        <Link href={localePath(locale, '/account')} className={linkClass}>
          <UserIcon className="h-5 w-5" />
          <span className="hidden max-w-28 truncate sm:inline">
            {user.fullName.trim().split(' ')[0] || t('web.nav.account')}
          </span>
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
      <UserIcon className="h-5 w-5" />
      <span className="hidden sm:inline">{t('web.nav.account')}</span>
    </Link>
  );
}
