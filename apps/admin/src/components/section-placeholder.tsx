'use client';

import Link from 'next/link';
import { isConsoleRole } from '../lib/auth';
import { canAccessSection, sectionById } from '../lib/nav';
import { useI18n } from './i18n-provider';
import { useSession } from './session-provider';

/**
 * Placeholder for a nav section whose screens land in a later Phase 9
 * task (T9.01). Access is re-checked here, not just hidden in nav: a
 * staff account typing `/settlements` gets the forbidden panel, which
 * is the T9.05 acceptance shape arriving early. Unknown sections are
 * handled by the route's `notFound()` before this renders.
 */
export function SectionPlaceholder({ sectionId }: { sectionId: string }) {
  const { t } = useI18n();
  const { user, membership } = useSession();
  const section = sectionById(sectionId);
  if (section === null || user === null || !isConsoleRole(user.role)) return null;

  if (!canAccessSection(section, user.role, membership)) {
    return (
      <section className="rounded-[18px] border border-line bg-surface p-6 shadow-card">
        <h1 className="text-[26px] font-extrabold tracking-tight">
          {t('console.shell.forbiddenTitle')}
        </h1>
        <p className="mt-2 max-w-prose text-sm text-ink-muted">
          {t('console.shell.forbiddenHelp')}
        </p>
        <Link
          href="/dashboard"
          className="mt-4 inline-block rounded-lg bg-brand-600 px-4 py-2.5 font-semibold text-white transition hover:bg-brand-700"
        >
          {t('console.shell.backToDashboard')}
        </Link>
      </section>
    );
  }

  const label = t(`console.nav.${section.id}`);
  return (
    <section className="rounded-[18px] border border-line bg-surface p-6 shadow-card">
      <h1 className="text-[26px] font-extrabold tracking-tight">{label}</h1>
      <h2 className="mt-4 text-lg font-semibold">
        {t('console.shell.placeholderTitle', { section: label })}
      </h2>
      <p className="mt-2 max-w-prose text-sm text-ink-muted">
        {t('console.shell.placeholderHelp')}
      </p>
      <Link
        href="/dashboard"
        className="mt-4 inline-block rounded-lg border border-line px-4 py-2.5 font-semibold transition hover:bg-brand-50"
      >
        {t('console.shell.backToDashboard')}
      </Link>
    </section>
  );
}
