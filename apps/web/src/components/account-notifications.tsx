'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  formatAccountDate,
  groupNotifications,
  mergeNotificationsPage,
  notificationHref,
  notificationText,
  type NotificationItem,
} from '../lib/account';
import { getApiClient } from '../lib/api';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import { AccountShell, accountCardClass } from './account-shell';
import { EmptyState, SectionError, secondaryButtonClass } from './discovery-states';
import { useI18n } from './i18n-provider';
import { useNotifications } from './notifications-provider';
import { useToast } from './toast-provider';

/**
 * Notifications inbox (T8.07, API T7.07): newest first, keyset
 * load-more, all/unread filter, mark read / read-all, and deep
 * links from the `data` payload (order first — an order event
 * also carries its store). Title/body re-render in the current
 * locale from `templateKey + params`, falling back to the
 * enqueue-time snapshot. Marking read updates the shared badge
 * state immediately; opening the inbox refreshes it too.
 */
export function NotificationRow({
  item,
  onMarkRead,
  marking,
}: {
  item: NotificationItem;
  onMarkRead: (item: NotificationItem) => void;
  marking: boolean;
}) {
  const { locale, t } = useI18n();
  const { title, body } = notificationText(item, locale);
  const href = notificationHref(item, locale);
  const unread = item.readAt === null;
  return (
    <li className={`${accountCardClass} ${unread ? 'border-brand-500 bg-brand-50' : ''}`}>
      <div className="flex flex-wrap items-center gap-2">
        <h2
          className={`text-base ${unread ? 'font-bold text-brand-900' : 'font-semibold text-ink'}`}
        >
          {title}
        </h2>
        {unread ? (
          <span className="rounded-full bg-accent-100 px-2 py-0.5 text-xs font-semibold text-accent-700">
            {t('web.account.notifications.unread')}
          </span>
        ) : null}
      </div>
      {body !== null && body !== '' ? <p className="mt-1 text-ink">{body}</p> : null}
      <p className="mt-2 text-sm text-ink-muted">{formatAccountDate(item.createdAt, locale)}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {href !== null ? (
          <Link
            href={href}
            aria-label={`${t('web.account.notifications.open')}: ${title}`}
            className="rounded-lg border border-brand-600 bg-surface px-4 py-2 text-sm font-medium text-brand-900 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            {t('web.account.notifications.open')}
          </Link>
        ) : null}
        {unread ? (
          <button
            type="button"
            disabled={marking}
            aria-label={t('web.account.notifications.markReadNamed', { title })}
            onClick={() => onMarkRead(item)}
            className={secondaryButtonClass}
          >
            {t('web.account.notifications.markRead')}
          </button>
        ) : null}
      </div>
    </li>
  );
}

type InboxFilter = 'all' | 'unread';

export function AccountNotifications() {
  const { locale, t } = useI18n();
  const toast = useToast();
  const { unreadCount, refresh, noteMarkedRead, noteMarkedAllRead } = useNotifications();
  const [filter, setFilter] = useState<InboxFilter>('all');
  const [items, setItems] = useState<NotificationItem[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<RenderedApiError | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [markingId, setMarkingId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);
  const seq = useRef(0);

  const load = useCallback(
    async (nextFilter: InboxFilter, cursor: string | null) => {
      const mine = ++seq.current;
      if (cursor !== null) setLoadingMore(true);
      else setItems(null);
      try {
        const page = await getApiClient().operations.listNotifications({
          query: {
            limit: 20,
            ...(nextFilter === 'unread' ? { unread: 'true' as const } : {}),
            ...(cursor === null ? {} : { cursor }),
          },
        });
        if (mine !== seq.current) return;
        setItems((current) =>
          cursor === null || current === null
            ? page.items
            : mergeNotificationsPage(current, page.items),
        );
        setNextCursor(page.nextCursor);
        setError(null);
        setLoadMoreError(null);
      } catch (caught) {
        if (mine !== seq.current) return;
        if (cursor === null) setError(renderApiError(caught, locale));
        else setLoadMoreError(renderApiError(caught, locale));
      } finally {
        if (mine === seq.current) setLoadingMore(false);
      }
    },
    [locale],
  );

  useEffect(() => {
    void load(filter, null);
    void refresh();
  }, [filter, load, refresh]);

  const markRead = async (item: NotificationItem) => {
    if (markingId !== null || item.readAt !== null) return;
    setMarkingId(item.id);
    try {
      const updated = await getApiClient().operations.markNotificationRead({
        path: { id: item.id },
      });
      noteMarkedRead(true);
      setItems((current) => {
        if (current === null) return current;
        // In the unread-only view the row leaves; in All it stays, now read.
        if (filter === 'unread') return current.filter((entry) => entry.id !== item.id);
        return current.map((entry) => (entry.id === item.id ? updated : entry));
      });
    } catch (caught) {
      toast.pushError(caught);
    } finally {
      setMarkingId(null);
    }
  };

  const markAllRead = async () => {
    if (markingAll) return;
    setMarkingAll(true);
    try {
      await getApiClient().operations.markAllNotificationsRead();
      noteMarkedAllRead();
      toast.push(t('web.account.notifications.markedAll'), 'success');
      await load(filter, null);
    } catch (caught) {
      toast.pushError(caught);
    } finally {
      setMarkingAll(false);
    }
  };

  const hasUnread =
    (unreadCount ?? 0) > 0 || (items?.some((item) => item.readAt === null) ?? false);

  return (
    <AccountShell
      title={t('web.account.notifications.title')}
      description={t('web.account.notifications.description')}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="group"
          aria-label={t('web.account.notifications.filterLabel')}
          className="flex gap-2"
        >
          {(['all', 'unread'] as const).map((candidate) => (
            <button
              key={candidate}
              type="button"
              aria-pressed={filter === candidate}
              onClick={() => setFilter(candidate)}
              className={`rounded-full border px-4 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 ${
                filter === candidate
                  ? 'border-brand-700 bg-brand-600 text-white'
                  : 'border-line bg-surface text-ink hover:bg-brand-50'
              }`}
            >
              {t(
                candidate === 'all'
                  ? 'web.account.notifications.filterAll'
                  : 'web.account.notifications.filterUnread',
              )}
            </button>
          ))}
        </div>
        <button
          type="button"
          disabled={!hasUnread || markingAll}
          onClick={() => void markAllRead()}
          className={`${secondaryButtonClass} disabled:cursor-not-allowed disabled:opacity-60`}
        >
          {t('web.account.notifications.markAllRead')}
        </button>
      </div>

      <div className="mt-6">
        {items === null && error === null ? (
          <p role="status" className="text-ink-muted">
            {t('common.loading')}
          </p>
        ) : error !== null && items === null ? (
          <SectionError
            title={t('web.account.notifications.errorTitle')}
            error={error}
            onRetry={() => void load(filter, null)}
          />
        ) : items !== null && items.length === 0 ? (
          <EmptyState
            title={t(
              filter === 'unread'
                ? 'web.account.notifications.emptyUnreadTitle'
                : 'web.account.notifications.emptyTitle',
            )}
            description={t(
              filter === 'unread'
                ? 'web.account.notifications.emptyUnreadDescription'
                : 'web.account.notifications.emptyDescription',
            )}
          />
        ) : items !== null ? (
          <>
            {groupNotifications(items, Date.now()).map((group) => (
              <section key={group.key} className="mt-6 first:mt-0">
                <h2 className="text-sm font-bold uppercase tracking-wide text-ink-muted">
                  {t(
                    group.key === 'today'
                      ? 'mobile.notificationsToday'
                      : group.key === 'yesterday'
                        ? 'mobile.notificationsYesterday'
                        : 'mobile.notificationsEarlier',
                  )}
                </h2>
                <ul className="mt-3 space-y-4">
                  {group.items.map((item) => (
                    <NotificationRow
                      key={item.id}
                      item={item}
                      marking={markingId === item.id}
                      onMarkRead={(target) => void markRead(target)}
                    />
                  ))}
                </ul>
              </section>
            ))}
            {loadMoreError !== null ? (
              <p role="alert" className="mt-4 text-sm text-danger-700">
                {loadMoreError.message}
              </p>
            ) : null}
            {nextCursor !== null ? (
              <div className="mt-6 text-center">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => void load(filter, nextCursor)}
                  className={secondaryButtonClass}
                >
                  {loadingMore
                    ? t('web.account.notifications.loadingMore')
                    : t('web.account.notifications.loadMore')}
                </button>
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    </AccountShell>
  );
}
