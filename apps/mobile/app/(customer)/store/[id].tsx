import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { localizeDigits } from '@etarkari/shared/i18n';
import {
  FlatList,
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { CustomerHeader } from '../../../src/components/customer-header';
import { Text } from '../../../src/components/text';
import {
  Badge,
  Chip,
  EmptyState,
  ErrorState,
  LoadingState,
  Notice,
  ProductCard,
  RemoteImage,
  SearchField,
} from '../../../src/components/discovery-ui';
import { SavedDataNote } from '../../../src/components/offline-banner';
import { ReplacementCallout, SecondaryButton } from '../../../src/components/ui';
import { getApiClient } from '../../../src/lib/api';
import { useApp } from '../../../src/lib/app-provider';
import { useCustomer } from '../../../src/lib/customer-provider';
import {
  buildCatalogQuery,
  catalogSignature,
  dayName,
  formatDayHours,
  formatDistanceValue,
  todayIntervals,
  filterCachedCatalog,
  flattenCategories,
  formatCardMoney,
  isUuid,
  localizedName,
  type CatalogFilter,
} from '../../../src/lib/discovery';
import { CONTENT_MAX_WIDTH, theme } from '../../../src/lib/theme';
import { usePagedList } from '../../../src/lib/use-paged-list';
import { useResource } from '../../../src/lib/use-resource';

const PAGE_SIZE = 20;

/**
 * Store detail + catalog (T10.03): store header (open verdict,
 * rating, prep, minimum/free-delivery), in-store ranked search,
 * category filter chips, cursor pagination, product cards with
 * variant picker + favorite + add-to-cart. Same ranking/states as
 * web T8.04; checkout remains T10.04 (cart counts show here).
 */
export default function StoreScreen() {
  const { t, locale } = useApp();
  const { cartCounts } = useCustomer();
  const router = useRouter();
  const params = useLocalSearchParams<{ id: string; category?: string }>();
  const storeId = typeof params.id === 'string' ? params.id : '';
  const paramCategory =
    typeof params.category === 'string' && isUuid(params.category) ? params.category : null;

  const [searchText, setSearchText] = useState('');
  const [filter, setFilter] = useState<CatalogFilter>({
    query: '',
    categoryId: paramCategory,
  });
  const [notice, setNotice] = useState<{ message: string; isError: boolean } | null>(null);

  useEffect(() => {
    const timer = setTimeout(
      () => setFilter((previous) => ({ ...previous, query: searchText.trim() })),
      350,
    );
    return () => clearTimeout(timer);
  }, [searchText]);

  const store = useResource(
    `store|${storeId}`,
    () => getApiClient().operations.getStoreById({ path: { id: storeId } }),
    locale,
    { cacheKey: `store|${storeId}` },
  );
  const categories = useResource(
    'categories',
    () => getApiClient().operations.getCategoryTree(),
    locale,
    { cacheKey: 'categories' },
  );
  const catalog = usePagedList(
    catalogSignature(storeId, filter),
    (cursor) =>
      getApiClient().operations.getStoreCatalog({
        path: { id: storeId },
        query: buildCatalogQuery(filter, cursor, PAGE_SIZE),
      }),
    locale,
    {
      // The unfiltered first page is the saved catalog; offline
      // search/category filters it on-device and a filtered
      // result never overwrites the saved page.
      cacheKey: `catalog|${storeId}`,
      cacheWrite: filter.query === '' && filter.categoryId === null,
      cacheTransform: (page) => ({
        items: filterCachedCatalog(page.items, filter),
        nextCursor: null,
      }),
    },
  );

  const filtered = filter.query !== '' || filter.categoryId !== null;
  const clearFilters = () => {
    setSearchText('');
    setFilter({ query: '', categoryId: null });
  };

  const header = (
    <View style={styles.header}>
      <CustomerHeader bleed={20} showBack />
      {store.state.status === 'loading' ? <LoadingState /> : null}
      {store.state.status === 'error' ? (
        <ErrorState
          title={t('web.store.errorTitle')}
          error={store.state.error}
          onRetry={store.reload}
        />
      ) : null}
      {(store.state.status === 'ready' && store.state.fromCache) ||
      (catalog.state.status === 'ready' && catalog.state.fromCache) ? (
        <SavedDataNote
          savedAtMs={
            catalog.state.status === 'ready' && catalog.state.fromCache
              ? catalog.state.savedAtMs
              : store.state.status === 'ready'
                ? store.state.savedAtMs
                : undefined
          }
        />
      ) : null}
      {store.state.status === 'ready' ? (
        <View style={styles.storeHeader}>
          <RemoteImage
            url={store.state.data.bannerUrl ?? store.state.data.logoUrl}
            fallbackText={localizedName(store.state.data.nameEn, store.state.data.nameNe, locale)}
            style={styles.banner}
          />
          <View style={styles.titleRow}>
            <Text style={styles.title} accessibilityRole="header">
              {localizedName(store.state.data.nameEn, store.state.data.nameNe, locale)}
            </Text>
            <Badge
              label={store.state.data.openNow ? t('web.stores.openNow') : t('web.stores.closedNow')}
              tone={store.state.data.openNow ? 'green' : 'muted'}
            />
          </View>
          <Text style={styles.line}>
            {store.state.data.ratingCount > 0
              ? t('web.stores.rating', {
                  rating: localizeDigits(
                    Number(store.state.data.ratingAvg).toFixed(1),
                    locale === 'ne',
                  ),
                  count: localizeDigits(String(store.state.data.ratingCount), locale === 'ne'),
                })
              : t('web.stores.noRatings')}
            {' · '}
            {t('web.store.prepTime', {
              minutes: localizeDigits(String(store.state.data.avgPrepMinutes), locale === 'ne'),
            })}
          </Text>
          <Text style={styles.line}>
            {t('web.stores.minOrder', {
              amount: formatCardMoney(store.state.data.minOrderAmount, locale),
            })}
            {store.state.data.freeDeliveryAbove !== null
              ? ` · ${t('web.stores.freeAbove', {
                  amount: formatCardMoney(store.state.data.freeDeliveryAbove, locale),
                })}`
              : ''}
          </Text>
          <Text style={styles.line}>{store.state.data.addressText}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('web.store.callStore', {
              phone: localizeDigits(store.state.data.phone, locale === 'ne'),
            })}
            onPress={() =>
              void Linking.openURL(
                `tel:${store.state.status === 'ready' ? store.state.data.phone : ''}`,
              ).catch(() => undefined)
            }
            style={styles.callRow}
          >
            <Text style={styles.callText}>
              {t('web.store.callStore', {
                phone: localizeDigits(store.state.data.phone, locale === 'ne'),
              })}
            </Text>
          </Pressable>
          <Text style={styles.blockTitle}>{t('web.store.hoursTitle')}</Text>
          {store.state.data.hours.configured ? (
            <>
              <Text style={styles.line}>
                {todayIntervals(store.state.data, new Date()).length > 0
                  ? t('web.store.todayHours', {
                      hours: formatDayHours(
                        todayIntervals(store.state.data, new Date()),
                        locale,
                        t,
                      ),
                    })
                  : t('web.store.closedToday')}
              </Text>
              {store.state.data.hours.days.map((day) => (
                <Text key={day.dayOfWeek} style={styles.line}>
                  {dayName(day.dayOfWeek, t)}
                  {': '}
                  {formatDayHours(day.intervals, locale, t)}
                </Text>
              ))}
            </>
          ) : (
            <Text style={styles.line}>{t('web.store.hoursNotConfigured')}</Text>
          )}
          <Text style={styles.blockTitle}>{t('web.store.deliveryTitle')}</Text>
          <Text style={styles.line}>
            {t('web.store.maxDistance', {
              distance: formatDistanceValue(store.state.data.maxDeliveryDistanceM, locale, t),
            })}
          </Text>
          {store.state.data.deliveryTiers.map((tier) => (
            <Text key={tier.upToDistanceM} style={styles.line}>
              {t('web.store.tierUpTo', {
                distance: formatDistanceValue(tier.upToDistanceM, locale, t),
                fee:
                  Number(tier.fee) === 0
                    ? t('web.stores.freeDelivery')
                    : formatCardMoney(tier.fee, locale),
              })}
            </Text>
          ))}
          {store.state.data.deliveryZones.map((zone) => (
            <Text key={zone.id} style={styles.line}>
              {t('web.store.zoneLine', {
                name: zone.name,
                fee:
                  Number(zone.fee) === 0
                    ? t('web.stores.freeDelivery')
                    : formatCardMoney(zone.fee, locale),
                minOrder: formatCardMoney(zone.minOrderAmount, locale),
              })}
            </Text>
          ))}
          {!store.state.data.openNow ? (
            <Text style={styles.closedNote}>{t('web.store.closedNotice')}</Text>
          ) : null}
          {(cartCounts[storeId] ?? 0) > 0 ? (
            <>
              <Text style={styles.cartNote}>
                {(cartCounts[storeId] ?? 0) === 1
                  ? t('mobile.cartAtStoreOne')
                  : t('mobile.cartAtStore', {
                      count: localizeDigits(String(cartCounts[storeId] ?? 0), locale === 'ne'),
                    })}
              </Text>
              <SecondaryButton
                label={t('web.cart.viewCart')}
                onPress={() => router.push('/(customer)/(tabs)/cart' as Href)}
              />
            </>
          ) : null}
        </View>
      ) : null}

      {store.state.status === 'ready' ? <ReplacementCallout /> : null}
      <SearchField
        value={searchText}
        onChangeText={setSearchText}
        placeholder={t('web.catalog.searchPlaceholder')}
        label={t('web.catalog.searchLabel')}
      />
      {categories.state.status === 'ready' && categories.state.data.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipRow}
          accessibilityLabel={t('web.catalog.categoryFilterLabel')}
        >
          <Chip
            label={t('web.catalog.allCategories')}
            selected={filter.categoryId === null}
            onPress={() => setFilter((previous) => ({ ...previous, categoryId: null }))}
          />
          {flattenCategories(categories.state.data).map((chip) => (
            <Chip
              key={chip.id}
              label={`${chip.depth > 0 ? '— ' : ''}${localizedName(chip.nameEn, chip.nameNe, locale)}`}
              selected={filter.categoryId === chip.id}
              onPress={() => setFilter((previous) => ({ ...previous, categoryId: chip.id }))}
            />
          ))}
        </ScrollView>
      ) : null}
      {catalog.state.status === 'ready' ? (
        <Text style={styles.count}>
          {catalog.state.items.length === 1
            ? t('web.catalog.resultsCountOne')
            : t('web.catalog.resultsCount', {
                count: localizeDigits(String(catalog.state.items.length), locale === 'ne'),
              })}
        </Text>
      ) : null}
      <Notice notice={notice} />
      <Notice
        notice={
          catalog.pageError === null ? null : { message: catalog.pageError.message, isError: true }
        }
      />
    </View>
  );

  if (catalog.state.status === 'loading') {
    return (
      <View style={styles.screen}>
        <View style={styles.body}>{header}</View>
        <LoadingState label={t('web.catalog.loading')} />
      </View>
    );
  }
  if (catalog.state.status === 'error') {
    return (
      <View style={styles.screen}>
        <View style={styles.body}>{header}</View>
        <ErrorState
          title={t('web.catalog.errorTitle')}
          error={catalog.state.error}
          onRetry={catalog.reload}
        />
      </View>
    );
  }

  const { items, nextCursor } = catalog.state;
  return (
    <FlatList
      style={styles.screen}
      numColumns={2}
      columnWrapperStyle={styles.gridRow}
      contentContainerStyle={styles.body}
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      data={items}
      keyExtractor={(product) => product.id}
      ListHeaderComponent={header}
      refreshControl={
        <RefreshControl
          refreshing={catalog.refreshing}
          onRefresh={catalog.refresh}
          tintColor={theme.primary}
        />
      }
      renderItem={({ item: product }) => (
        <View style={styles.gridItem}>
          <ProductCard
            product={product}
            onPress={() => router.push(`/(customer)/product/${product.id}` as Href)}
            onNotice={(message, isError) => setNotice({ message, isError })}
          />
        </View>
      )}
      ListEmptyComponent={
        <EmptyState
          title={t('web.catalog.emptyTitle')}
          body={filtered ? t('web.catalog.emptyFiltered') : t('web.catalog.emptyStore')}
          actionLabel={filtered ? t('web.catalog.clearFilters') : undefined}
          onAction={filtered ? clearFilters : undefined}
        />
      }
      ListFooterComponent={
        nextCursor !== null ? (
          <SecondaryButton
            label={t('web.catalog.loadMore')}
            onPress={catalog.loadMore}
            busy={catalog.loadingMore}
          />
        ) : undefined
      }
      onEndReachedThreshold={0.4}
      onEndReached={catalog.loadMore}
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
  storeHeader: {
    gap: 8,
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.hairline,
    borderRadius: 18,
    padding: 16,
  },
  banner: { width: '100%', aspectRatio: 2.2, maxHeight: 240, borderRadius: 16 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { flex: 1, fontSize: 26, fontWeight: '700', color: theme.ink },
  line: { fontSize: 15, lineHeight: 22, color: theme.muted },
  closedNote: { fontSize: 15, lineHeight: 22, color: theme.danger },
  cartNote: { fontSize: 15, lineHeight: 22, fontWeight: '600', color: theme.primary },
  chipRow: { flexDirection: 'row', gap: 8, paddingVertical: 2 },
  count: { fontSize: 15, color: theme.muted },
  blockTitle: { fontSize: 16, fontWeight: '700', color: theme.ink, marginTop: 6 },
  callRow: { minHeight: 44, justifyContent: 'center' },
  callText: { fontSize: 15, fontWeight: '600', color: theme.primary },
  gridRow: { gap: 10 },
  gridItem: { flex: 1 },
});
