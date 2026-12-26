'use client';

import { localizeDigits } from '@etarkari/shared/i18n';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { badgeLabel, maskPhone } from '../lib/account';
import { localePath } from '../lib/i18n';
import { LanguageSwitcher } from './language-switcher';
import { useI18n } from './i18n-provider';
import { useNotifications } from './notifications-provider';
import { useSession } from './session-provider';

/**
 * Account hub, clean grouped settings — same feel as Expo app:
 * My account / Preferences / Help & legal / Logout. No duplicate
 * descriptions or clutter rows.
 */
export function AccountHome() {
  const { locale, t } = useI18n();
  const { user, logout } = useSession();
  const { unreadCount } = useNotifications();
  const router = useRouter();
  if (user === null) return null;

  const badge = badgeLabel(unreadCount, locale);
  const groups: Array<{
    title: string;
    rows: Array<{ href: string; title: string; badge?: string | null }>;
  }> = [
    {
      title: t('mobile.myAccountTitle'),
      rows: [
        { href: localePath(locale, '/account/profile'), title: t('web.account.profile.title') },
        { href: localePath(locale, '/account/addresses'), title: t('web.account.addresses.title') },
        { href: localePath(locale, '/account/favorites'), title: t('web.account.favorites.title') },
        { href: localePath(locale, '/account/wallet'), title: t('web.account.wallet.title') },
        {
          href: localePath(locale, '/account/notifications'),
          title: t('web.account.notifications.title'),
          badge,
        },
        { href: localePath(locale, '/orders'), title: t('web.orders.title') },
      ],
    },
    {
      title: t('mobile.helpLegalTitle'),
      rows: [
        { href: localePath(locale, '/help'), title: t('web.footer.careTitle') },
        { href: localePath(locale, '/terms'), title: t('web.legal.terms.title') },
        { href: localePath(locale, '/privacy'), title: t('web.legal.privacy.title') },
        { href: localePath(locale, '/refund'), title: t('web.legal.refund.title') },
      ],
    },
  ];

  return (
    <div className="mx-auto max-w-3xl px-3 py-6 sm:px-4 sm:py-8">
      <h1 className="text-[26px] font-bold tracking-tight text-ink sm:text-[32px]">
        {t('web.account.welcome', { name: user.fullName })}
      </h1>
      <p className="mt-1 text-sm text-ink-muted">
        {t('web.account.phoneLabel')}
        {': '}
        {localizeDigits(maskPhone(user.phone), locale === 'ne')}
      </p>

      {groups.map((group) => (
        <section key={group.title} className="mt-7">
          <h2 className="text-sm font-bold uppercase tracking-wide text-ink-muted">{group.title}</h2>
          <ul className="mt-2 divide-y divide-line overflow-hidden rounded-[18px] border border-line bg-surface shadow-card">
            {group.rows.map((row) => (
              <li key={row.href}>
                <Link
                  href={row.href}
                  className="flex min-h-12 items-center justify-between gap-3 px-4 py-3 font-semibold text-ink hover:bg-brand-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-700"
                >
                  <span className="flex items-center gap-2">
                    {row.title}
                    {row.badge ? (
                      <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-accent-100 px-1 text-xs font-bold text-accent-800 ring-1 ring-accent-200">
                        {row.badge}
                      </span>
                    ) : null}
                  </span>
                  <span aria-hidden="true" className="text-ink-muted">›</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}

      <section className="mt-7">
        <h2 className="text-sm font-bold uppercase tracking-wide text-ink-muted">
          {t('mobile.preferencesTitle')}
        </h2>
        <div className="mt-2 flex min-h-12 items-center justify-between rounded-[18px] border border-line bg-surface px-4 py-2 shadow-card">
          <span className="font-semibold text-ink">{t('web.account.profile.language')}</span>
          <LanguageSwitcher />
        </div>
      </section>

      <button
        type="button"
        onClick={() => {
          void logout().then(() => router.push(localePath(locale, '/')));
        }}
        className="mt-8 inline-flex min-h-11 items-center rounded-xl border border-line bg-surface px-5 py-2.5 font-bold text-brand-800 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
      >
        {t('common.logout')}
      </button>
    </div>
  );
}
