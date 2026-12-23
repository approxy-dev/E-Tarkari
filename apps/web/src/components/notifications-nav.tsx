'use client';

import Link from 'next/link';
import { badgeLabel } from '../lib/account';
import { localePath } from '../lib/i18n';
import { formatCount } from '../lib/orders';
import { useI18n } from './i18n-provider';
import { useNotifications } from './notifications-provider';
import { useSession } from './session-provider';

/**
 * Header notification bell (T8.07): signed-in customers only,
 * linking to the inbox with the unread badge. The accessible
 * name carries the exact count; the badge itself caps at 99+.
 * Presentational core is exported for server-rendered tests.
 */
export function NotificationBell({ unreadCount }: { unreadCount: number | null }) {
  const { locale, t } = useI18n();
  const badge = badgeLabel(unreadCount, locale);
  return (
    <Link
      href={localePath(locale, '/account/notifications')}
      aria-label={
        unreadCount !== null && unreadCount > 0
          ? t('web.account.notifications.badgeLabel', {
              count: formatCount(unreadCount, locale),
            })
          : t('web.account.notifications.badgeLabelNone')
      }
      className="relative flex h-11 w-11 items-center justify-center rounded-lg text-white hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-lime"
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        className="h-5 w-5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
        <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
      </svg>
      {badge !== null ? (
        <span
          aria-hidden="true"
          className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-accent-100 px-1 text-xs font-bold text-accent-800 ring-1 ring-accent-200"
        >
          {badge}
        </span>
      ) : null}
    </Link>
  );
}

export function NotificationsNav() {
  const { status } = useSession();
  const { unreadCount } = useNotifications();
  if (status !== 'authenticated') return null;
  return <NotificationBell unreadCount={unreadCount} />;
}
