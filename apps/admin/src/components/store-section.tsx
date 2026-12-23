'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { isConsoleRole } from '../lib/auth';
import { canAccessSection, sectionById } from '../lib/nav';
import { canCreateStore } from '../lib/store';
import { useI18n } from './i18n-provider';
import { useSession, type ConsoleStore } from './session-provider';

/**
 * Shared gate for store sections (T9.03, pattern from T9.01/T9.02):
 * a section hidden from this role answers the forbidden panel when
 * typed by URL, and a store person with no selected store gets the
 * no-store panel (with the create call to action for owners) instead
 * of an empty screen. Returns the selected store when the section may
 * render, or the panel to render instead.
 */
export function useStoreSection(sectionId: string): {
  store: ConsoleStore | null;
  panel: React.ReactNode;
} {
  const { t } = useI18n();
  const router = useRouter();
  const { user, selectedStore, membership } = useSession();
  const section = sectionById(sectionId);
  const forbidden =
    user !== null &&
    isConsoleRole(user.role) &&
    (section === null || !canAccessSection(section, user.role, membership));
  // Direct-URL visits to a section this role cannot use (e.g.
  // platform admin typing /orders or /catalog) land on the
  // dashboard instead of a dead-end panel (fix 22).
  useEffect(() => {
    if (forbidden) router.replace('/dashboard');
  }, [forbidden, router]);

  if (user === null || !isConsoleRole(user.role)) return { store: null, panel: null };

  if (forbidden) {
    return {
      store: null,
      panel: (
        <section className="console-card p-6">
          <h1 className="console-page-title">{t('console.shell.forbiddenTitle')}</h1>
          <p className="mt-2 max-w-prose text-sm text-ink-muted">
            {t('console.shell.forbiddenHelp')}
          </p>
          <Link
            href="/dashboard"
            className="mt-4 inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 py-2.5 font-bold text-white transition hover:bg-brand-700"
          >
            {t('console.shell.backToDashboard')}
          </Link>
        </section>
      ),
    };
  }

  if (selectedStore === null) {
    const isOwner = canCreateStore(user.role);
    return {
      store: null,
      panel: (
        <section className="console-card p-6">
          <h1 className="console-page-title">{t('console.store.noStoreTitle')}</h1>
          <p className="mt-2 max-w-prose text-sm text-ink-muted">
            {t(isOwner ? 'console.store.noStoreHelp' : 'console.store.noStoreStaffHelp')}
          </p>
          {isOwner ? (
            <Link
              href="/new-store"
              className="mt-4 inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 py-2.5 font-bold text-white transition hover:bg-brand-700"
            >
              {t('console.dashboard.createStore')}
            </Link>
          ) : null}
        </section>
      ),
    };
  }

  return { store: selectedStore, panel: null };
}

/** The one saved-note shape, shared by catalog/inventory editors. */
export function SavedNote({ show, message }: { show: boolean; message: string }) {
  if (!show) return null;
  return (
    <p
      role="status"
      className="rounded-lg border border-brand-600/40 bg-brand-50 px-4 py-3 text-sm font-medium text-brand-900"
    >
      {message}
    </p>
  );
}

const BADGE_TONES = {
  ok: 'bg-brand-50 text-brand-800 ring-1 ring-inset ring-brand-600/25',
  warn: 'bg-accent-50 text-accent-700 ring-1 ring-inset ring-accent-600/30',
  danger: 'bg-danger-50 text-danger-700 ring-1 ring-inset ring-danger-600/25',
  muted: 'bg-surface-muted text-ink-muted ring-1 ring-inset ring-line',
} as const;

const BADGE_DOTS = {
  ok: 'bg-brand-500',
  warn: 'bg-accent-500',
  danger: 'bg-danger-600',
  muted: 'bg-ink-muted',
} as const;

/**
 * Status badge: colour is never the only signal — the label text
 * always names the state (low stock, overdue, inactive…).
 */
export function StatusBadge({
  tone,
  children,
}: {
  tone: keyof typeof BADGE_TONES;
  children: React.ReactNode;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ${BADGE_TONES[tone]}`}
    >
      <span
        aria-hidden="true"
        className={`h-1.5 w-1.5 shrink-0 rounded-full ${BADGE_DOTS[tone]}`}
      />
      {children}
    </span>
  );
}
