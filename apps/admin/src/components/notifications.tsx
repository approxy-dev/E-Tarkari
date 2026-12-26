'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  applyMarkAllRead,
  applyMarkRead,
  buildNotificationsQuery,
  mergeNotificationsPage,
  notificationHref,
  notificationText,
  unreadAfterMarkRead,
  type InboxFilter,
  type NotificationItem,
} from '../lib/account';
import { getApiClient } from '../lib/api';
import { isConsoleRole, type ConsoleRole } from '../lib/auth';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import { canAccessSection, sectionById } from '../lib/nav';
import { AdminPageHeader, LoadMoreButton } from './admin-shared';
import { ErrorBanner, secondaryButtonClassName } from './auth-shell';
import { useI18n } from './i18n-provider';
import { MetaChip, useMoneyFormatters } from './money-shared';
import { useSession } from './session-provider';
import { EmptyState, ErrorState, LoadingState } from './states';
import { StatusBadge } from './store-section';

/**
 * Notifications inbox (shared section): the caller's in-app
 * notifications, newest first, keyset load-more, all/unread filter,
 * mark one / mark all read, and the exact unread count from
 * `GET /me/notifications/unread-count`. Title/body re-render in the
 * current locale from `templateKey + params`, falling back to the
 * enqueue-time snapshot (`notificationText`); rows deep-link only
 * to console sections this role may open (`notificationHref`).
 * Marking read is not optimistic — the row updates from the API's
 * answer, so a refused mark never shows as read.
 */
export function Notifications() {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const { user, membership } = useSession();
  const [filter, setFilter] = useState<InboxFilter>('all');
  const [items, setItems] = useState<NotificationItem[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [unreadCount, setUnreadCount] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<RenderedApiError | null>(null);
  const [actionError, setActionError] = useState<RenderedApiError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [markingId, setMarkingId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);
  const seq = useRef(0);

  const allowed =
    user !== null &&
    isConsoleRole(user.role) &&
    (() => {
      const section = sectionById('notifications');
      return section !== null && canAccessSection(section, user.role, membership);
    })();

  const load = useCallback(
    async (activeFilter: InboxFilter, cursor: string | null) => {
      const mine = ++seq.current;
      if (cursor !== null) setLoadingMore(true);
      else setItems(null);
      try {
        const page = await getApiClient().operations.listNotifications({
          query: buildNotificationsQuery(activeFilter, cursor),
        });
        if (mine !== seq.current) return;
        setItems((current) =>
          cursor === null || current === null
            ? page.items
            : mergeNotificationsPage(current, page.items),
        );
        setNextCursor(page.nextCursor);
        setLoadError(null);
      } catch (caught) {
        if (mine !== seq.current) return;
        // A failed load-more keeps the rows already on screen; the
        // error panel sits above them and its retry re-runs page one.
        setLoadError(renderApiError(caught, locale));
      } finally {
        if (mine === seq.current) setLoadingMore(false);
      }
    },
    [locale],
  );

  const loadUnreadCount = useCallback(async () => {
    try {
      const result = await getApiClient().operations.getUnreadNotificationCount();
      setUnreadCount(result.unreadCount);
    } catch {
      // The badge count is decoration next to the list itself; a
      // failed count leaves it unknown rather than failing the page.
      setUnreadCount(null);
    }
  }, []);

  useEffect(() => {
    if (!allowed) return;
    void load(filter, null);
    void loadUnreadCount();
  }, [allowed, filter, load, loadUnreadCount]);

  if (user === null || !isConsoleRole(user.role)) return null;
  const role: ConsoleRole = user.role;
  if (!allowed) {
    return (
      <section className="rounded-[18px] border border-line bg-surface shadow-card p-6">
        <h1 className="console-page-title">{t('console.shell.forbiddenTitle')}</h1>
        <Link
          href="/dashboard"
          className="mt-4 inline-flex min-h-11 items-center rounded-lg bg-brand-900 px-4 py-2.5 font-bold text-white transition hover:bg-brand-700"
        >
          {t('console.shell.backToDashboard')}
        </Link>
      </section>
    );
  }

  const markRead = async (item: NotificationItem) => {
    if (markingId !== null || item.readAt !== null) return;
    setMarkingId(item.id);
    setActionError(null);
    setNotice(null);
    try {
      const updated = await getApiClient().operations.markNotificationRead({
        path: { id: item.id },
      });
      setItems((current) => (current === null ? current : applyMarkRead(current, updated, filter)));
      setUnreadCount((count) => unreadAfterMarkRead(count, true));
    } catch (caught) {
      setActionError(renderApiError(caught, locale));
    } finally {
      setMarkingId(null);
    }
  };

  const markAllRead = async () => {
    if (markingAll) return;
    setMarkingAll(true);
    setActionError(null);
    setNotice(null);
    try {
      const result = await getApiClient().operations.markAllNotificationsRead();
      setUnreadCount(0);
      setNotice(
        t('console.notifications.markedAll', { count: fmt.digits(String(result.markedRead)) }),
      );
      if (filter === 'unread') {
        // Every row just left this view; reload page one honestly
        // (it should now be empty) instead of guessing locally.
        await load(filter, null);
      } else {
        setItems((current) =>
          current === null ? current : applyMarkAllRead(current, new Date().toISOString()),
        );
      }
    } catch (caught) {
      setActionError(renderApiError(caught, locale));
    } finally {
      setMarkingAll(false);
    }
  };

  const hasUnread =
    (unreadCount ?? 0) > 0 || (items?.some((item) => item.readAt === null) ?? false);

  return (
    <div className="space-y-5">
      <AdminPageHeader
        title={t('console.nav.notifications')}
        subtitle={t('console.notifications.subtitle')}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="group"
          aria-label={t('console.notifications.filterLabel')}
          className="flex gap-2"
        >
          {(['all', 'unread'] as const).map((candidate) => (
            <button
              key={candidate}
              type="button"
              aria-pressed={filter === candidate}
              onClick={() => setFilter(candidate)}
              className={`inline-flex min-h-11 items-center rounded-full border px-4 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 ${
                filter === candidate
                  ? 'border-brand-700 bg-brand-600 text-white'
                  : 'border-line bg-surface text-ink hover:bg-brand-50'
              }`}
            >
              {t(
                candidate === 'all'
                  ? 'console.notifications.filterAll'
                  : 'console.notifications.filterUnread',
              )}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {unreadCount !== null ? (
            <span role="status">
              <MetaChip tone={unreadCount > 0 ? 'danger' : 'ok'}>
                {unreadCount > 0
                  ? t('console.notifications.unreadCount', {
                      count: fmt.digits(String(unreadCount)),
                    })
                  : t('console.notifications.allRead')}
              </MetaChip>
            </span>
          ) : null}
          <button
            type="button"
            disabled={!hasUnread || markingAll}
            onClick={() => void markAllRead()}
            className={secondaryButtonClassName}
          >
            {t(markingAll ? 'console.admin.common.working' : 'console.notifications.markAllRead')}
          </button>
        </div>
      </div>

      <ErrorState error={loadError} onRetry={() => void load(filter, null)} />
      <ErrorBanner error={actionError} />
      {notice !== null ? (
        <p
          role="status"
          className="rounded-[14px] border border-brand-600/40 bg-brand-50 px-4 py-3 text-sm font-medium text-brand-900"
        >
          {notice}
        </p>
      ) : null}

      {items === null ? (
        loadError === null ? (
          <LoadingState message={t('console.notifications.loading')} />
        ) : null
      ) : items.length === 0 ? (
        <EmptyState>
          {t(
            filter === 'unread'
              ? 'console.notifications.emptyUnread'
              : 'console.notifications.empty',
          )}
        </EmptyState>
      ) : (
        <>
          <ul className="space-y-3">
            {items.map((item) => {
              const { title, body } = notificationText(item, locale);
              const href = notificationHref(item, role, membership);
              const unread = item.readAt === null;
              return (
                <li
                  key={item.id}
                  className={`rounded-[18px] border bg-surface p-5 shadow-card ${
                    unread ? 'border-brand-500 bg-brand-50' : 'border-line'
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <h2
                      className={`min-w-0 break-words text-base ${unread ? 'font-bold text-brand-900' : 'font-semibold text-ink'}`}
                    >
                      {title}
                    </h2>
                    {unread ? (
                      <StatusBadge tone="danger">{t('console.notifications.unread')}</StatusBadge>
                    ) : null}
                  </div>
                  {body !== null && body !== '' ? (
                    <p className="mt-1 break-words text-sm text-ink">{body}</p>
                  ) : null}
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <MetaChip>{fmt.timestamp(item.createdAt)}</MetaChip>
                  </div>
                  {href !== null || unread ? (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {href !== null ? (
                        <Link
                          href={href}
                          aria-label={`${t('console.notifications.open')}: ${title}`}
                          className="inline-flex min-h-11 items-center rounded-lg border border-brand-600 bg-surface px-3 py-2 text-sm font-medium text-brand-900 transition hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
                        >
                          {t('console.notifications.open')}
                        </Link>
                      ) : null}
                      {unread ? (
                        <button
                          type="button"
                          disabled={markingId !== null}
                          aria-label={t('console.notifications.markReadNamed', { title })}
                          onClick={() => void markRead(item)}
                          className={secondaryButtonClassName}
                        >
                          {t(
                            markingId === item.id
                              ? 'console.admin.common.working'
                              : 'console.notifications.markRead',
                          )}
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
          <LoadMoreButton
            nextCursor={nextCursor}
            loading={loadingMore}
            onLoadMore={() => void load(filter, nextCursor)}
          />
        </>
      )}
    </div>
  );
}
