'use client';

import { localizeDigits } from '@etarkari/shared/i18n';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { badgeLabel, maskPhone } from '../lib/account';
import { localePath } from '../lib/i18n';
import { accountCardClass } from './account-shell';
import { useI18n } from './i18n-provider';
import { useNotifications } from './notifications-provider';
import { useSession } from './session-provider';

/**
 * Account hub (T8.07): who is signed in (phone masked), nav cards
 * to profile / addresses / favorites / wallet / notifications /
 * orders, and logout. Rendered only inside `RequireAuth`, so
 * `user` is present; the null branch is the type-level guard.
 * The notifications card carries the live unread badge, shared
 * with the header bell.
 */
export function AccountHome() {
  const { locale, t } = useI18n();
  const { user, logout } = useSession();
  const { unreadCount } = useNotifications();
  const router = useRouter();
  if (user === null) return null;

  const badge = badgeLabel(unreadCount, locale);
  const cards = [
    {
      href: localePath(locale, '/account/profile'),
      title: t('web.account.profile.title'),
      description: t('web.account.profile.description'),
      badge: null as string | null,
    },
    {
      href: localePath(locale, '/account/addresses'),
      title: t('web.account.addresses.title'),
      description: t('web.account.addresses.description'),
      badge: null,
    },
    {
      href: localePath(locale, '/account/favorites'),
      title: t('web.account.favorites.title'),
      description: t('web.account.favorites.description'),
      badge: null,
    },
    {
      href: localePath(locale, '/account/wallet'),
      title: t('web.account.wallet.title'),
      description: t('web.account.wallet.description'),
      badge: null,
    },
    {
      href: localePath(locale, '/account/notifications'),
      title: t('web.account.notifications.title'),
      description: t('web.account.notifications.description'),
      badge,
    },
    {
      href: localePath(locale, '/orders'),
      title: t('web.orders.title'),
      description: t('web.account.ordersDescription'),
      badge: null,
    },
  ];

  return (
    <div className="mx-auto max-w-6xl px-3 py-6 sm:px-4 sm:py-8">
      <h1 className="text-[26px] font-extrabold tracking-tight text-ink sm:text-[32px]">
        {t('web.account.welcome', { name: user.fullName })}
      </h1>
      <p className="mt-2 text-ink-muted">
        {t('web.account.phoneLabel')}
        {': '}
        {localizeDigits(maskPhone(user.phone), locale === 'ne')}
      </p>
      <p className="mt-1 text-ink-muted">{t('web.account.hubDescription')}</p>

      <nav aria-label={t('web.account.title')} className="mt-8">
        <ul className="grid gap-4 sm:grid-cols-2">
          {cards.map((card) => (
            <li key={card.href}>
              <Link
                href={card.href}
                className={`${accountCardClass} block h-full hover:border-brand-200 hover:shadow-card-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700`}
              >
                <span className="flex items-center gap-2 text-lg font-extrabold tracking-tight text-ink">
                  {card.title}
                  {card.badge !== null ? (
                    <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-accent-100 px-1 text-xs font-bold text-accent-800 ring-1 ring-accent-200">
                      {card.badge}
                    </span>
                  ) : null}
                </span>
                <span className="mt-1 block text-sm text-ink-muted">{card.description}</span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <div className={`${accountCardClass} mt-8 flex flex-wrap items-center justify-between gap-3`}>
        <p className="text-sm text-ink-muted">
          {t('web.account.logoutDescription', { appName: t('common.appName') })}
        </p>
        <button
          type="button"
          onClick={() => {
            void logout().then(() => router.push(localePath(locale, '/')));
          }}
          className="inline-flex min-h-11 items-center rounded-xl border border-line bg-surface px-5 py-2.5 font-bold text-brand-800 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          {t('common.logout')}
        </button>
      </div>
    </div>
  );
}
