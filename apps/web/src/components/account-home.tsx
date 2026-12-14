'use client';

import { localizeDigits } from '@etarkari/shared/i18n';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { localePath } from '../lib/i18n';
import { useI18n } from './i18n-provider';
import { useSession } from './session-provider';

/**
 * Account stub (T8.02): proves the guard and shows who is signed in.
 * Profile, addresses, favorites, wallet and notifications land in T8.07.
 * Rendered only inside `RequireAuth`, so `user` is present; the null
 * branch is the type-level guard, not a state the UI expects.
 */
export function AccountHome() {
  const { locale, t } = useI18n();
  const { user, logout } = useSession();
  const router = useRouter();
  if (user === null) return null;

  return (
    <div className="mx-auto max-w-6xl px-4 py-12">
      <h1 className="text-3xl font-bold tracking-tight text-brand-900">
        {t('web.account.welcome', { name: user.fullName })}
      </h1>
      <p className="mt-3 text-neutral-600">
        {t('web.account.phoneLabel')}
        {': '}
        {localizeDigits(user.phone, locale === 'ne')}
      </p>
      <p className="mt-6">
        <Link
          href={localePath(locale, '/orders')}
          className="font-medium text-brand-900 underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          {t('web.orders.title')}
        </Link>
      </p>
      <p className="mt-6 text-neutral-500">{t('web.account.comingSoon')}</p>
      <button
        type="button"
        onClick={() => {
          void logout().then(() => router.push(localePath(locale, '/')));
        }}
        className="mt-8 rounded-lg border border-line bg-surface px-5 py-3 font-medium text-neutral-700 shadow-sm hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
      >
        {t('common.logout')}
      </button>
    </div>
  );
}
