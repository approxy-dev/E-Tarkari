import { localizeDigits } from '@etarkari/shared/i18n';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { FlatList, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../../../src/components/text';
import {
  Chip,
  EmptyState,
  ErrorState,
  LoadingState,
  Notice,
  SearchField,
  StoreCard,
} from '../../../src/components/discovery-ui';
import { LocationBar } from '../../../src/components/location-bar';
import { CustomerHeader } from '../../../src/components/customer-header';
import { SecondaryButton } from '../../../src/components/ui';
import { getApiClient } from '../../../src/lib/api';
import { useApp } from '../../../src/lib/app-provider';
import { useCustomer } from '../../../src/lib/customer-provider';
import {
  buildStoresQuery,
  filterCachedStores,
  findCategory,
  isUuid,
  localizedName,
} from '../../../src/lib/discovery';
import { SavedDataNote } from '../../../src/components/offline-banner';
import { CONTENT_MAX_WIDTH, theme } from '../../../src/lib/theme';
import { usePagedList } from '../../../src/lib/use-paged-list';
import { useResource } from '../../../src/lib/use-resource';

const PAGE_SIZE = 20;

/**
 * Store list / search tab (T10.03): name search + category filter
 * over the API's ranked discovery (pin = serviceable buckets then
 * distance; no pin = rating order), cursor pagination,
 * pull-to-refresh, classified states. A `category` route param
 * (home tiles / banner links) seeds the filter.
 */
export default function StoresScreen() {
  const { t, locale } = useApp();
  const { location } = useCustomer();
  const router = useRouter();
  const params = useLocalSearchParams<{ category?: string }>();
  const paramCategory =
    typeof params.category === 'string' && isUuid(params.category) ? params.category : null;

  const [searchText, setSearchText] = useState('');
  const [query, setQuery] = useState('');
  const [categoryId, setCategoryId] = useState<string | null>(paramCategory);
  const [quick, setQuick] = useState<'all' | 'open' | 'free' | 'rating'>('all');

  // Home tiles / banners re-enter this tab with a new category.
  useEffect(() => {
    if (paramCategory !== null) setCategoryId(paramCategory);
  }, [paramCategory]);

  // Debounce typing into the ranked query; the walk restarts.
  useEffect(() => {
    const timer = setTimeout(() => setQuery(searchText.trim()), 350);
    return () => clearTimeout(timer);
  }, [searchText]);

  const categories = useResource(
    'categories',
    () => getApiClient().operations.getCategoryTree(),
    locale,
    { cacheKey: 'categories' },
  );
  const activeCategory =
    categoryId !== null && categories.state.status === 'ready'
      ? findCategory(categories.state.data, categoryId)
      : null;

  const pinKey =
    location === null
      ? 'nopin'
      : `${location.latitude.toFixed(5)},${location.longitude.toFixed(5)}`;
  const stores = usePagedList(
    `stores|${pinKey}|${categoryId ?? ''}|${query}`,
    (cursor) =>
      getApiClient().operations.listStores({
        query: buildStoresQuery({ location, query, categoryId, cursor, limit: PAGE_SIZE }),
      }),
    locale,
    {
      // Saved page per pin+category; offline search filters it
      // on-device and never overwrites it with a filtered result.
      cacheKey: `stores|${pinKey}|${categoryId ?? ''}`,
      cacheWrite: query === '',
      cacheTransform: (page) => ({
        items: filterCachedStores(page.items, query),
        nextCursor: null,
      }),
    },
  );

  const filtered = query !== '' || categoryId !== null || quick !== 'all';
  const clearFilters = () => {
    setSearchText('');
    setQuery('');
    setCategoryId(null);
    setQuick('all');
  };

  const visibleItems =
    stores.state.status === 'ready'
      ? stores.state.items.filter((store) =>
          quick === 'open'
            ? store.openNow
            : quick === 'free'
              ? store.freeDeliveryAbove !== null
              : quick === 'rating'
                ? Number(store.ratingAvg) >= 4.5
                : true,
        )
      : [];

  const header = (
    <View style={styles.header}>
      <CustomerHeader bleed={20} />
      <Text style={styles.title} accessibilityRole="header">
        {t('web.stores.title')}
      </Text>
      <Text style={styles.subtitle}>{t('web.stores.subtitle')}</Text>
      <LocationBar onPress={() => router.push('/(customer)/location' as Href)} />
      <SearchField
        value={searchText}
        onChangeText={setSearchText}
        placeholder={t('web.stores.searchPlaceholder')}
        label={t('web.stores.searchLabel')}
      />
      {categories.state.status === 'ready' && categories.state.data.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipRow}
          accessibilityLabel={t('web.stores.categoryFilterLabel')}
        >
          <Chip
            label={t('web.stores.allCategories')}
            selected={categoryId === null}
            onPress={() => setCategoryId(null)}
          />
          {categories.state.data.map((category) => (
            <Chip
              key={category.id}
              label={localizedName(category.nameEn, category.nameNe, locale)}
              selected={categoryId === category.id}
              onPress={() => setCategoryId(category.id)}
            />
          ))}
        </ScrollView>
      ) : null}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chipRow}
        accessibilityLabel={t('web.stores.title')}
      >
        {(
          [
            ['all', t('web.stores.filterAll')],
            ['open', t('web.stores.filterOpen')],
            ['free', t('web.stores.filterFreeDelivery')],
            ['rating', t('web.stores.filterRating')],
          ] as const
        ).map(([value, label]) => (
          <Chip
            key={value}
            label={label}
            selected={quick === value}
            onPress={() => setQuick(value)}
          />
        ))}
      </ScrollView>
      {activeCategory !== null ? (
        <Text style={styles.filterNote}>
          {t('mobile.categoryFilterActive', {
            name: localizedName(activeCategory.nameEn, activeCategory.nameNe, locale),
          })}
        </Text>
      ) : null}
      {stores.state.status === 'ready' ? (
        <Text style={styles.count}>
          {visibleItems.length === 1
            ? t('web.stores.resultsCountOne')
            : t('web.stores.resultsCount', {
                count: localizeDigits(String(visibleItems.length), locale === 'ne'),
              })}
        </Text>
      ) : null}
      {stores.state.status === 'ready' && stores.state.fromCache ? (
        <SavedDataNote savedAtMs={stores.state.savedAtMs} />
      ) : null}
      <Notice
        notice={
          stores.pageError === null ? null : { message: stores.pageError.message, isError: true }
        }
      />
    </View>
  );

  if (stores.state.status === 'loading') {
    return (
      <View style={styles.screen}>
        <View style={styles.body}>{header}</View>
        <LoadingState label={t('web.stores.loading')} />
      </View>
    );
  }
  if (stores.state.status === 'error') {
    return (
      <View style={styles.screen}>
        <View style={styles.body}>{header}</View>
        <ErrorState
          title={t('web.stores.errorTitle')}
          error={stores.state.error}
          onRetry={stores.reload}
        />
      </View>
    );
  }

  const { nextCursor } = stores.state;
  const items = visibleItems;
  return (
    <FlatList
      style={styles.screen}
      contentContainerStyle={styles.body}
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      data={items}
      keyExtractor={(store) => store.id}
      ListHeaderComponent={header}
      refreshControl={
        <RefreshControl
          refreshing={stores.refreshing}
          onRefresh={stores.refresh}
          tintColor={theme.primary}
        />
      }
      renderItem={({ item: store }) => (
        <StoreCard
          store={store}
          hasPin={location !== null}
          onPress={() => router.push(`/(customer)/store/${store.id}` as Href)}
        />
      )}
      ListEmptyComponent={
        <EmptyState
          title={t('web.stores.emptyTitle')}
          body={
            filtered
              ? t('web.stores.emptyFiltered')
              : location === null
                ? t('web.stores.emptyNoStores')
                : t('web.stores.emptyNearPin')
          }
          actionLabel={filtered ? t('web.stores.clearFilters') : undefined}
          onAction={filtered ? clearFilters : undefined}
        />
      }
      ListFooterComponent={
        nextCursor !== null ? (
          <SecondaryButton
            label={t('web.stores.loadMore')}
            onPress={stores.loadMore}
            busy={stores.loadingMore}
          />
        ) : undefined
      }
      onEndReachedThreshold={0.4}
      onEndReached={stores.loadMore}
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
  header: { gap: 14 },
  title: { fontSize: 26, fontWeight: '700', color: theme.ink },
  subtitle: { fontSize: 16, lineHeight: 23, color: theme.muted },
  chipRow: { flexDirection: 'row', gap: 8, paddingVertical: 2 },
  filterNote: { fontSize: 15, fontWeight: '600', color: theme.primary },
  count: { fontSize: 15, color: theme.muted },
});
