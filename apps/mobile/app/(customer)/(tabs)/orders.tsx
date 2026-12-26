import { useRouter, type Href } from 'expo-router';
import { CustomerHeader } from '../../../src/components/customer-header';
import { useState } from 'react';
import { FlatList, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../../../src/components/text';
import {
  Chip,
  EmptyState,
  ErrorState,
  LoadingState,
  Notice,
} from '../../../src/components/discovery-ui';
import { GuestPrompt } from '../../../src/components/guest-prompt';
import { SavedDataNote } from '../../../src/components/offline-banner';
import { OrderCard } from '../../../src/components/orders-ui';
import { SecondaryButton } from '../../../src/components/ui';
import { getApiClient } from '../../../src/lib/api';
import { useApp } from '../../../src/lib/app-provider';
import {
  buildOrdersQuery,
  formatCount,
  mergeOrdersPage,
  ORDER_STATUSES,
  type CustomerOrderSummary,
  type OrderFilter,
} from '../../../src/lib/orders';
import { CONTENT_MAX_WIDTH, theme } from '../../../src/lib/theme';
import { usePagedList } from '../../../src/lib/use-paged-list';

const PAGE_SIZE = 20;

/**
 * Orders tab (T10.04): the caller's orders newest first, status
 * filter chips, cursor pagination, pull-to-refresh. Changing the
 * filter restarts the keyset walk (a cursor is a position in one
 * ordering). Rows render in API order, never re-sorted.
 */
export default function OrdersScreen() {
  const { t, locale, sessionStatus } = useApp();
  const router = useRouter();
  const [filter, setFilter] = useState<OrderFilter>('all');

  const list = usePagedList(
    `orders-${filter}`,
    async (cursor) => {
      const page = await getApiClient().operations.listOrders({
        query: buildOrdersQuery(filter, cursor, PAGE_SIZE),
      });
      return { items: page.items, nextCursor: page.nextCursor };
    },
    locale,
    { enabled: sessionStatus === 'signed-in', cacheKey: `orders|${filter}` },
  );

  const items: CustomerOrderSummary[] =
    list.state.status === 'ready' ? mergeOrdersPage([], list.state.items) : [];

  const header = (
    <View style={styles.header}>
      <CustomerHeader bleed={20} />
      <Text style={styles.title} accessibilityRole="header">
        {t('web.orders.title')}
      </Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chipRow}
        accessibilityLabel={t('web.orders.filterLabel')}
      >
        <Chip
          label={t('web.orders.filterAll')}
          selected={filter === 'all'}
          onPress={() => setFilter('all')}
        />
        {ORDER_STATUSES.map((status) => (
          <Chip
            key={status}
            label={t(`order.status.${status}`)}
            selected={filter === status}
            onPress={() => setFilter(status)}
          />
        ))}
      </ScrollView>
      {list.state.status === 'ready' && items.length > 0 ? (
        <Text style={styles.count}>
          {items.length === 1
            ? t('web.orders.countOne')
            : t('web.orders.count', { count: formatCount(items.length, locale) })}
        </Text>
      ) : null}
      {list.state.status === 'ready' && list.state.fromCache ? (
        <SavedDataNote savedAtMs={list.state.savedAtMs} />
      ) : null}
      <Notice
        notice={list.pageError === null ? null : { message: list.pageError.message, isError: true }}
      />
    </View>
  );

  if (sessionStatus === 'signed-out') return <GuestPrompt />;
  if (list.state.status === 'loading') {
    return (
      <View style={styles.screen}>
        <View style={styles.body}>{header}</View>
        <LoadingState label={t('web.orders.loading')} />
      </View>
    );
  }
  if (list.state.status === 'error') {
    return (
      <View style={styles.screen}>
        <View style={styles.body}>{header}</View>
        <ErrorState
          title={t('web.orders.errorTitle')}
          error={list.state.error}
          onRetry={list.reload}
        />
      </View>
    );
  }

  return (
    <FlatList
      style={styles.screen}
      contentContainerStyle={styles.body}
      data={items}
      keyExtractor={(item) => item.id}
      ListHeaderComponent={header}
      refreshControl={
        <RefreshControl
          refreshing={list.refreshing}
          onRefresh={list.refresh}
          tintColor={theme.primary}
        />
      }
      renderItem={({ item }) => (
        <OrderCard
          order={item}
          onPress={() => router.push(`/(customer)/order/${item.id}` as Href)}
        />
      )}
      ListEmptyComponent={
        filter === 'all' ? (
          <EmptyState
            title={t('web.orders.emptyTitle')}
            body={t('web.orders.emptyDescription')}
            actionLabel={t('web.account.favorites.browseStores')}
            onAction={() => router.push('/(customer)/(tabs)/stores' as Href)}
          />
        ) : (
          <EmptyState
            title={t('web.orders.emptyFilteredTitle')}
            body={t('web.orders.emptyFilteredDescription')}
            actionLabel={t('web.orders.filterAll')}
            onAction={() => setFilter('all')}
          />
        )
      }
      ListFooterComponent={
        list.state.nextCursor !== null ? (
          <SecondaryButton
            label={list.loadingMore ? t('web.orders.loadingMore') : t('web.orders.loadMore')}
            onPress={list.loadMore}
            busy={list.loadingMore}
          />
        ) : undefined
      }
      onEndReachedThreshold={0.4}
      onEndReached={list.loadMore}
    />
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.cream },
  body: {
    padding: 20,
    gap: 14,
    paddingBottom: 32,
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    alignSelf: 'center',
  },
  header: { gap: 10 },
  title: { fontSize: 26, fontWeight: '800', color: theme.ink, letterSpacing: -0.4 },
  chipRow: { gap: 8, paddingRight: 8 },
  count: { fontSize: 14, color: theme.muted },
});
