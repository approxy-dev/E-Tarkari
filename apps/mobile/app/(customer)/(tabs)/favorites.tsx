import { useRouter, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import { CustomerHeader } from '../../../src/components/customer-header';
import { Text } from '../../../src/components/text';
import {
  Badge,
  EmptyState,
  ErrorState,
  FavoriteButton,
  LoadingState,
  Notice,
  RemoteImage,
} from '../../../src/components/discovery-ui';
import { GuestPrompt } from '../../../src/components/guest-prompt';
import { SecondaryButton } from '../../../src/components/ui';
import { getApiClient } from '../../../src/lib/api';
import { useApp } from '../../../src/lib/app-provider';
import { useCustomer } from '../../../src/lib/customer-provider';
import { formatCardMoney, localizedName, type FavoriteItem } from '../../../src/lib/discovery';
import { CONTENT_MAX_WIDTH, theme } from '../../../src/lib/theme';
import { SavedDataNote } from '../../../src/components/offline-banner';
import { usePagedList } from '../../../src/lib/use-paged-list';

const PAGE_SIZE = 20;

/**
 * Favorites tab (T10.03): saved products at today's price/stock,
 * newest first, cursor pagination + pull-to-refresh. Removing via
 * the heart updates the shared id set immediately; the row leaves
 * on the next refresh (and is hidden at once when unfavorited).
 */
export default function FavoritesScreen() {
  const { t, locale, sessionStatus } = useApp();
  const { favorites, noteFavorites } = useCustomer();
  const router = useRouter();
  const [notice, setNotice] = useState<{ message: string; isError: boolean } | null>(null);

  const list = usePagedList(
    'favorites',
    (cursor) =>
      getApiClient().operations.listFavorites({
        query: { ...(cursor ? { cursor } : {}), limit: PAGE_SIZE },
      }),
    locale,
    { cacheKey: 'favorites', enabled: sessionStatus === 'signed-in' },
  );

  // Merge page ids into the shared heart state.
  const items = list.state.status === 'ready' ? list.state.items : [];
  useEffect(() => {
    if (items.length > 0) noteFavorites(items.map((item) => item.productId));
  }, [items, noteFavorites]);

  const visible = items.filter((item) => !favorites.loaded || favorites.ids.has(item.productId));

  const header = (
    <View style={styles.header}>
      <CustomerHeader bleed={20} />
      <Text style={styles.title} accessibilityRole="header">
        {t('web.account.favorites.title')}
      </Text>
      <Text style={styles.subtitle}>{t('web.account.favorites.description')}</Text>
      <Notice notice={notice} />
      <Notice
        notice={list.pageError === null ? null : { message: list.pageError.message, isError: true }}
      />
      {list.state.status === 'ready' && list.state.fromCache ? (
        <SavedDataNote savedAtMs={list.state.savedAtMs} />
      ) : null}
    </View>
  );

  if (sessionStatus === 'signed-out') return <GuestPrompt />;
  if (list.state.status === 'loading') {
    return (
      <View style={styles.screen}>
        <View style={styles.body}>{header}</View>
        <LoadingState />
      </View>
    );
  }
  if (list.state.status === 'error') {
    return (
      <View style={styles.screen}>
        <View style={styles.body}>{header}</View>
        <ErrorState
          title={t('web.account.favorites.errorTitle')}
          error={list.state.error}
          onRetry={list.reload}
        />
      </View>
    );
  }

  const renderItem = ({ item }: { item: FavoriteItem }) => {
    const name = localizedName(item.nameEn, item.nameNe, locale);
    const storeName = localizedName(item.storeNameEn, item.storeNameNe, locale);
    return (
      <View style={styles.card}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('web.account.favorites.viewProductNamed', { name })}
          onPress={() => router.push(`/(customer)/product/${item.productId}` as Href)}
          style={styles.cardMain}
        >
          <RemoteImage
            url={item.imageUrl}
            label={t('web.product.imageAlt', { name })}
            fallbackText={name}
            style={styles.image}
          />
          <View style={styles.cardBody}>
            <Text style={styles.cardTitle} numberOfLines={2}>
              {name}
            </Text>
            <Text style={styles.cardLine}>
              {t('web.account.favorites.atStore', { store: storeName })}
            </Text>
            {item.minVariantPrice !== null ? (
              <Text style={styles.price}>
                {t('web.account.favorites.fromPrice', {
                  price: formatCardMoney(item.minVariantPrice, locale),
                })}
              </Text>
            ) : null}
            <View style={styles.badgeRow}>
              <Badge
                label={
                  item.bestVariant === null
                    ? t('web.account.favorites.unavailable')
                    : item.inStock
                      ? t('web.catalog.inStock')
                      : t('web.account.favorites.outOfStock')
                }
                tone={item.inStock && item.bestVariant !== null ? 'green' : 'muted'}
              />
            </View>
          </View>
        </Pressable>
        <FavoriteButton
          productId={item.productId}
          productName={name}
          onError={(message) => setNotice({ message, isError: true })}
        />
      </View>
    );
  };

  return (
    <FlatList
      style={styles.screen}
      contentContainerStyle={styles.body}
      data={visible}
      keyExtractor={(item) => item.productId}
      ListHeaderComponent={header}
      refreshControl={
        <RefreshControl
          refreshing={list.refreshing}
          onRefresh={list.refresh}
          tintColor={theme.primary}
        />
      }
      renderItem={renderItem}
      ListEmptyComponent={
        <EmptyState
          title={t('web.account.favorites.emptyTitle')}
          body={t('web.account.favorites.emptyDescription')}
          actionLabel={t('web.account.favorites.browseStores')}
          onAction={() => router.push('/(customer)/(tabs)/stores' as Href)}
        />
      }
      ListFooterComponent={
        list.state.nextCursor !== null ? (
          <SecondaryButton
            label={t('web.account.favorites.loadMore')}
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
  title: { fontSize: 26, fontWeight: '700', color: theme.ink },
  subtitle: { fontSize: 16, lineHeight: 23, color: theme.muted },
  card: {
    backgroundColor: theme.card,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    gap: 10,
  },
  cardMain: { flexDirection: 'row', gap: 12 },
  cardBody: { flex: 1, gap: 4 },
  cardTitle: { fontSize: 17, fontWeight: '700', color: theme.ink },
  cardLine: { fontSize: 15, lineHeight: 21, color: theme.muted },
  image: { width: 88, height: 88, borderRadius: 12 },
  price: { fontSize: 17, fontWeight: '700', color: theme.primary },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
});
