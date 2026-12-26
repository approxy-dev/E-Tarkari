import { useRouter, type Href } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { CustomerHeader } from '../../src/components/customer-header';
import { Text } from '../../src/components/text';
import { GuestPrompt } from '../../src/components/guest-prompt';
import { NotificationRow } from '../../src/components/account-ui';
import {
  Chip,
  EmptyState,
  ErrorState,
  LoadingState,
  Notice,
} from '../../src/components/discovery-ui';
import { SavedDataNote } from '../../src/components/offline-banner';
import { SecondaryButton } from '../../src/components/ui';
import {
  groupNotifications,
  inboxNotificationRoute,
  mergeNotificationsPage,
  unreadInPage,
  type NotificationGroupKey,
  type NotificationItem,
} from '../../src/lib/account';
import { getApiClient } from '../../src/lib/api';
import { useApp } from '../../src/lib/app-provider';
import { useCustomer } from '../../src/lib/customer-provider';
import { renderApiError, type RenderedApiError } from '../../src/lib/errors';
import { readCache } from '../../src/lib/offline';
import { CONTENT_MAX_WIDTH, theme } from '../../src/lib/theme';

const PAGE_SIZE = 20;
type InboxFilter = 'all' | 'unread';

type Row = { kind: 'group'; key: NotificationGroupKey } | { kind: 'item'; item: NotificationItem };

/**
 * Notifications inbox (T10.05, API T7.07): newest first under
 * Today / Yesterday / Earlier (Nepal days), keyset load-more,
 * all/unread filter, mark read / mark-all, and deep links from
 * the `data` payload via the shared routing decision
 * (`inboxNotificationRoute` — order detail / wallet / product /
 * offer / store, unknown types fall back safely). Tapping a row
 * marks it read and opens its target; a fallback row only marks
 * read. Title/body re-render in the current locale from
 * `templateKey + params`. Marking read updates the shared badge
 * immediately; opening the inbox refreshes it too. Mobile
 * counterpart of web T8.07's inbox.
 */
export default function NotificationsScreen() {
  const { t, locale, user, sessionStatus } = useApp();
  const { unreadCount, refreshUnreadCount, noteNotificationRead, noteAllNotificationsRead } =
    useCustomer();
  const router = useRouter();
  const [filter, setFilter] = useState<InboxFilter>('all');
  const [items, setItems] = useState<NotificationItem[] | null>(
    () =>
      readCache.get<{ items: NotificationItem[]; nextCursor: string | null }>('notifications')?.data
        .items ?? null,
  );
  const [savedAtMs, setSavedAtMs] = useState<number | undefined>(
    () => readCache.get('notifications')?.storedAtMs,
  );
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [pageError, setPageError] = useState<RenderedApiError | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [markingId, setMarkingId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);
  const [notice, setNotice] = useState<{ message: string; isError: boolean } | null>(null);
  const seq = useRef(0);
  const itemsRef = useRef<NotificationItem[] | null>(null);
  itemsRef.current = items;
  const refreshingRef = useRef(false);
  refreshingRef.current = refreshing;

  const load = useCallback(
    async (nextFilter: InboxFilter, cursor: string | null) => {
      const mine = ++seq.current;
      if (cursor !== null) setLoadingMore(true);
      else if (!refreshingRef.current && itemsRef.current === null) setItems(null);
      try {
        const page = await getApiClient().operations.listNotifications({
          query: {
            limit: PAGE_SIZE,
            ...(nextFilter === 'unread' ? { unread: 'true' as const } : {}),
            ...(cursor === null ? {} : { cursor }),
          },
        });
        if (mine !== seq.current) return;
        if (cursor === null && nextFilter === 'all') {
          readCache.set('notifications', { items: page.items, nextCursor: page.nextCursor });
          setSavedAtMs(undefined);
        }
        setItems((current) =>
          cursor === null || current === null
            ? page.items
            : mergeNotificationsPage(current, page.items),
        );
        setNextCursor(page.nextCursor);
        setError(null);
        setPageError(null);
      } catch (caught) {
        if (mine !== seq.current) return;
        if (cursor === null && itemsRef.current === null) setError(renderApiError(caught, locale));
        else setPageError(renderApiError(caught, locale));
      } finally {
        if (mine === seq.current) setLoadingMore(false);
      }
    },
    [locale],
  );

  useEffect(() => {
    if (sessionStatus !== 'signed-in') return;
    void load(filter, null);
    void refreshUnreadCount();
  }, [filter, load, refreshUnreadCount, sessionStatus]);

  const refresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([load(filter, null), refreshUnreadCount()]);
    } finally {
      setRefreshing(false);
    }
  };

  /** Marks one read (badge + row), resolving false on failure. */
  const markRead = useCallback(
    async (item: NotificationItem): Promise<boolean> => {
      if (item.readAt !== null) return true;
      try {
        const updated = await getApiClient().operations.markNotificationRead({
          path: { id: item.id },
        });
        noteNotificationRead(true);
        setItems((current) => {
          if (current === null) return current;
          // In the unread-only view the row leaves; in All it stays, now read.
          if (filter === 'unread') return current.filter((entry) => entry.id !== item.id);
          return current.map((entry) => (entry.id === item.id ? updated : entry));
        });
        return true;
      } catch (caught) {
        setNotice({ message: renderApiError(caught, locale).message, isError: true });
        return false;
      }
    },
    [filter, locale, noteNotificationRead],
  );

  const onMarkRead = async (item: NotificationItem) => {
    if (markingId !== null) return;
    setMarkingId(item.id);
    try {
      await markRead(item);
    } finally {
      setMarkingId(null);
    }
  };

  /**
   * Row tap: mark read on open, then navigate the routing
   * decision. A fallback decision (unknown type, no usable ids)
   * stays in the inbox — the tap still did its marking work.
   */
  const onOpen = async (item: NotificationItem) => {
    const route = inboxNotificationRoute(item, user?.role ?? null);
    await markRead(item);
    if (!route.fallback) router.push(route.href as Href);
  };

  const markAllRead = async () => {
    if (markingAll) return;
    setMarkingAll(true);
    try {
      await getApiClient().operations.markAllNotificationsRead();
      noteAllNotificationsRead();
      setNotice({ message: t('web.account.notifications.markedAll'), isError: false });
      await load(filter, null);
    } catch (caught) {
      setNotice({ message: renderApiError(caught, locale).message, isError: true });
    } finally {
      setMarkingAll(false);
    }
  };

  const hasUnread = (unreadCount ?? 0) > 0 || (items !== null && unreadInPage(items) > 0);

  const rows = useMemo<Row[]>(() => {
    if (items === null) return [];
    const out: Row[] = [];
    for (const group of groupNotifications(items, Date.now())) {
      out.push({ kind: 'group', key: group.key });
      for (const item of group.items) out.push({ kind: 'item', item });
    }
    return out;
  }, [items]);

  const groupLabel = (key: NotificationGroupKey): string =>
    key === 'today'
      ? t('mobile.notificationsToday')
      : key === 'yesterday'
        ? t('mobile.notificationsYesterday')
        : t('mobile.notificationsEarlier');

  const header = (
    <View style={styles.header}>
      <CustomerHeader bleed={20} showBack />
      <Text style={styles.title} accessibilityRole="header">
        {t('web.account.notifications.title')}
      </Text>
      <Text style={styles.subtitle}>{t('web.account.notifications.description')}</Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chipRow}
        accessibilityLabel={t('web.account.notifications.filterLabel')}
      >
        <Chip
          label={t('web.account.notifications.filterAll')}
          selected={filter === 'all'}
          onPress={() => setFilter('all')}
        />
        <Chip
          label={t('web.account.notifications.filterUnread')}
          selected={filter === 'unread'}
          onPress={() => setFilter('unread')}
        />
      </ScrollView>
      <SecondaryButton
        label={t('web.account.notifications.markAllRead')}
        onPress={() => void markAllRead()}
        disabled={!hasUnread}
        busy={markingAll}
      />
      {savedAtMs !== undefined ? <SavedDataNote savedAtMs={savedAtMs} /> : null}
      <Notice notice={notice} />
      <Notice notice={pageError === null ? null : { message: pageError.message, isError: true }} />
    </View>
  );

  if (sessionStatus === 'signed-out') return <GuestPrompt />;
  if (items === null && error === null) {
    return (
      <View style={styles.screen}>
        <View style={styles.body}>{header}</View>
        <LoadingState />
      </View>
    );
  }
  if (items === null && error !== null) {
    return (
      <View style={styles.screen}>
        <View style={styles.body}>{header}</View>
        <ErrorState
          title={t('web.account.notifications.errorTitle')}
          error={error}
          onRetry={() => void load(filter, null)}
        />
      </View>
    );
  }
  if (items === null) return null;

  return (
    <FlatList
      style={styles.screen}
      contentContainerStyle={styles.body}
      data={rows}
      keyExtractor={(row) => (row.kind === 'group' ? `group-${row.key}` : row.item.id)}
      ListHeaderComponent={header}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void refresh()}
          tintColor={theme.primary}
        />
      }
      renderItem={({ item: row }) =>
        row.kind === 'group' ? (
          <Text style={styles.groupTitle} accessibilityRole="header">
            {groupLabel(row.key)}
          </Text>
        ) : (
          <NotificationRow
            item={row.item}
            marking={markingId === row.item.id}
            onOpen={(item) => void onOpen(item)}
            onMarkRead={(item) => void onMarkRead(item)}
          />
        )
      }
      ListEmptyComponent={
        filter === 'unread' ? (
          <EmptyState
            title={t('web.account.notifications.emptyUnreadTitle')}
            body={t('web.account.notifications.emptyUnreadDescription')}
          />
        ) : (
          <EmptyState
            title={t('web.account.notifications.emptyTitle')}
            body={t('web.account.notifications.emptyDescription')}
          />
        )
      }
      ListFooterComponent={
        nextCursor !== null ? (
          <SecondaryButton
            label={
              loadingMore
                ? t('web.account.notifications.loadingMore')
                : t('web.account.notifications.loadMore')
            }
            onPress={() => void load(filter, nextCursor)}
            busy={loadingMore}
          />
        ) : undefined
      }
      onEndReachedThreshold={0.4}
      onEndReached={() => {
        if (nextCursor !== null && !loadingMore) void load(filter, nextCursor);
      }}
    />
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.cream },
  body: {
    padding: 20,
    gap: 12,
    paddingBottom: 32,
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    alignSelf: 'center',
  },
  header: { gap: 12 },
  title: { fontSize: 26, fontWeight: '700', color: theme.ink },
  subtitle: { fontSize: 16, lineHeight: 23, color: theme.muted },
  chipRow: { gap: 8, paddingRight: 8 },
  groupTitle: { fontSize: 15, fontWeight: '700', color: theme.muted, marginTop: 8 },
});
