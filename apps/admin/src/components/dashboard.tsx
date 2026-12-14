'use client';

import { pickLocalized } from '@etarkari/shared/i18n';
import Link from 'next/link';
import { isConsoleRole } from '../lib/auth';
import { useI18n } from './i18n-provider';
import { useSession } from './session-provider';

/**
 * Console dashboard (T9.01 foundation state). Each audience lands on
 * an honest empty state: admin queues arrive with T9.07, the owner's
 * first store with T9.02 onboarding, store highlights with T9.03/T9.04.
 * The acceptance state — a freshly registered owner with no store —
 * is the `ownerEmpty` panel, not an error.
 */
export function Dashboard() {
  const { locale, t } = useI18n();
  const { user, stores, selectedStore, membership } = useSession();
  if (user === null || !isConsoleRole(user.role)) return null;

  const isAdmin = user.role === 'admin';
  const ownerWithoutStore = user.role === 'store_owner' && stores.length === 0;

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold">{t('console.dashboard.title')}</h1>
        <p className="mt-1 text-sm text-ink-muted">
          {t('console.dashboard.welcome', { name: user.fullName })}
          {' · '}
          {t('console.dashboard.yourRole', {
            role: membership
              ? `${t(`console.roles.${user.role}`)} (${t(`console.roles.${membership}`)})`
              : t(`console.roles.${user.role}`),
          })}
        </p>
        {selectedStore ? (
          <p className="mt-1 text-sm text-ink-muted">
            {t('console.dashboard.activeStore', {
              name: pickLocalized(locale, selectedStore.nameEn, selectedStore.nameNe),
            })}
          </p>
        ) : null}
      </header>

      <section className="rounded-2xl border border-line bg-surface p-6 shadow-card">
        {ownerWithoutStore ? (
          <>
            <h2 className="text-lg font-bold">{t('console.dashboard.ownerEmptyTitle')}</h2>
            <p className="mt-2 max-w-prose text-sm text-ink-muted">
              {t('console.dashboard.ownerEmptyHelp')}
            </p>
          </>
        ) : (
          <p className="max-w-prose text-sm text-ink-muted">
            {t(
              isAdmin
                ? 'console.dashboard.adminHelp'
                : membership === 'staff'
                  ? 'console.dashboard.staffHelp'
                  : 'console.dashboard.storeHelp',
            )}
          </p>
        )}
      </section>

      {!isAdmin ? (
        <section className="rounded-2xl border border-brand-600/30 bg-brand-50 p-6">
          <h2 className="text-lg font-bold">{t('console.dashboard.secureAccount')}</h2>
          <p className="mt-2 max-w-prose text-sm text-ink-muted">
            {t('console.dashboard.secureAccountHelp')}
          </p>
          <Link
            href="/enroll"
            className="mt-4 inline-block rounded-lg bg-brand-600 px-4 py-2.5 font-semibold text-white transition hover:bg-brand-700"
          >
            {t('console.enroll.title')}
          </Link>
        </section>
      ) : null}
    </div>
  );
}
