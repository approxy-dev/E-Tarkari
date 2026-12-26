import { localizeDigits } from '@etarkari/shared/i18n';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { CustomerHeader } from '../../src/components/customer-header';
import { LocationBar } from '../../src/components/location-bar';
import { Text, TextInput } from '../../src/components/text';
import { FeedSkeleton } from '../../src/components/commerce-ui';
import {
  Chip,
  EmptyState,
  ErrorState,
  Notice,
  ProductCard,
} from '../../src/components/discovery-ui';
import { SavedDataNote } from '../../src/components/offline-banner';
import { getApiClient } from '../../src/lib/api';
import { useApp } from '../../src/lib/app-provider';
import { useCustomer } from '../../src/lib/customer-provider';
import { buildStoresQuery, localizedName } from '../../src/lib/discovery';
import {
  EMPTY_CATALOG_FILTERS,
  filterCatalog,
  KATHMANDU_PIN,
  liveFlashDeals,
  sortCatalog,
  type CatalogEntry,
  type CatalogFilters,
  type CatalogSort,
  type FeedCategory,
} from '../../src/lib/redesign';
import { CONTENT_MAX_WIDTH, theme, TOUCH_TARGET } from '../../src/lib/theme';
import { useResource } from '../../src/lib/use-resource';

/**
 * Cross-store catalog (redesign Phase E, design c2): there is no
 * global product-search endpoint, so — like web Phase C — the
 * nearest stores' catalogues are aggregated (bounded: 8 stores ×
 * 50 products, pilot scale) and filtered/sorted on device.
 * Search synonyms expand through the suggestions endpoint
 * (golbheda → tomato). A store whose catalogue fails is skipped,
 * not fatal; only a total store-list failure errors the screen.
 */

interface CrossStoreCatalog {
  entries: CatalogEntry[];
  categories: FeedCategory[];
  expandedTerms: string[];
}

const SORTS: Array<{ key: CatalogSort; labelKey: string }> = [
  { key: 'best', labelKey: 'web.catalog.sortBest' },
  { key: 'price-asc', labelKey: 'web.catalog.sortPriceLow' },
  { key: 'price-desc', labelKey: 'web.catalog.sortPriceHigh' },
  { key: 'rating', labelKey: 'web.catalog.sortRating' },
];

export default function CatalogScreen() {
  const { t, locale } = useApp();
  const { location } = useCustomer();
  const router = useRouter();
  const params = useLocalSearchParams<{ q?: string; category?: string; flash?: string }>();
  const [query, setQuery] = useState(params.q ?? '');
  const [filters, setFilters] = useState<CatalogFilters>({
    ...EMPTY_CATALOG_FILTERS,
    query: params.q ?? '',
    categoryId: params.category ?? null,
    flashOnly: params.flash === '1',
  });
  const [sort, setSort] = useState<CatalogSort>('best');
  const [notice, setNotice] = useState<{ message: string; isError: boolean } | null>(null);

  const pin = location ?? { ...KATHMANDU_PIN, label: '', source: 'preset' as const };
  const pinKey = `${pin.latitude.toFixed(5)},${pin.longitude.toFixed(5)}`;
  const catalog = useResource<CrossStoreCatalog>(
    `catalog|${pinKey}|${params.q ?? ''}`,
    async () => {
      const client = getApiClient();
      const [storesPage, feed, suggestions] = await Promise.all([
        client.operations.listStores({
          query: buildStoresQuery({ location: pin, limit: 8 }),
        }),
        client.operations
          .getHomeFeed({
            query: {
              latitude: pin.latitude,
              longitude: pin.longitude,
              district: 'Kathmandu',
            },
          })
          .catch(() => null),
        (params.q ?? '').trim() === ''
          ? Promise.resolve(null)
          : client.operations
              .getSearchSuggestions({ query: { q: (params.q ?? '').trim() } })
              .catch(() => null),
      ]);
      const flashVariantIds = new Set(
        liveFlashDeals(feed?.flashDeals ?? [], Date.now()).map((deal) => deal.variantId),
      );
      const catalogs = await Promise.all(
        storesPage.items.map(async (store) => {
          try {
            const page = await client.operations.getStoreCatalog({
              path: { id: store.id },
              query: { limit: 50 },
            });
            return { store, items: page.items };
          } catch {
            return { store, items: [] };
          }
        }),
      );
      return {
        entries: catalogs.flatMap(({ store, items }) =>
          items.map((product) => ({
            product,
            storeId: store.id,
            storeNameEn: store.nameEn,
            storeNameNe: store.nameNe,
            storeRatingAvg: store.ratingAvg,
            isFlashDeal: product.variants.some((variant) => flashVariantIds.has(variant.id)),
          })),
        ),
        categories: feed?.categories ?? [],
        expandedTerms: suggestions?.expandedTerms ?? [],
      };
    },
    locale,
    {
      // Whole aggregated catalog saved per pin; search/filter/
      // sort already run on-device, so offline surfing searches
      // the saved copy. A query-specific load (synonym terms)
      // never overwrites the saved catalog.
      cacheKey: `catalog|cross|${pinKey}`,
      cacheWrite: (params.q ?? '').trim() === '',
    },
  );

  const visible = useMemo(() => {
    if (catalog.state.status !== 'ready') return [];
    return sortCatalog(
      filterCatalog(catalog.state.data.entries, {
        ...filters,
        expandedTerms: catalog.state.data.expandedTerms,
      }),
      sort,
    );
  }, [catalog.state, filters, sort]);

  const toggle = (patch: Partial<CatalogFilters>) =>
    setFilters((previous) => ({ ...previous, ...patch }));

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.body}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={catalog.refreshing}
          onRefresh={catalog.refresh}
          tintColor={theme.primary}
        />
      }
    >
      <CustomerHeader bleed={16} showBack />
      <Text style={styles.title} accessibilityRole="header">
        {t('web.catalog.pageTitle')}
      </Text>
      <Text style={styles.subtitle}>{t('mobile.catalogAllStores')}</Text>
      <LocationBar onPress={() => router.push('/(customer)/location' as Href)} />
      <TextInput
        accessibilityLabel={t('web.catalog.searchLabel')}
        autoCapitalize="none"
        autoCorrect={false}
        onChangeText={(value) => {
          setQuery(value);
          toggle({ query: value });
        }}
        placeholder={t('mobile.feedSearchPlaceholder')}
        placeholderTextColor={theme.muted}
        returnKeyType="search"
        style={styles.searchInput}
        value={query}
      />
      <Notice notice={notice} />
      {catalog.state.status === 'ready' && catalog.state.fromCache ? (
        <SavedDataNote savedAtMs={catalog.state.savedAtMs} />
      ) : null}

      {catalog.state.status === 'loading' ? <FeedSkeleton /> : null}
      {catalog.state.status === 'error' ? (
        <ErrorState
          title={t('web.catalog.errorTitle')}
          error={catalog.state.error}
          onRetry={catalog.reload}
        />
      ) : null}

      {catalog.state.status === 'ready' ? (
        <>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipRow}
          >
            <Chip
              label={t('web.catalog.allCategories')}
              selected={filters.categoryId === null}
              onPress={() => toggle({ categoryId: null })}
            />
            {catalog.state.data.categories.map((category) => (
              <Chip
                key={category.id}
                label={localizedName(category.nameEn, category.nameNe, locale)}
                selected={filters.categoryId === category.id}
                onPress={() => toggle({ categoryId: category.id })}
              />
            ))}
          </ScrollView>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipRow}
          >
            <Chip
              label={t('web.catalog.filterAll')}
              selected={
                !filters.flashOnly &&
                !filters.onOfferOnly &&
                !filters.organicOnly &&
                !filters.inStockOnly
              }
              onPress={() =>
                toggle({
                  flashOnly: false,
                  onOfferOnly: false,
                  organicOnly: false,
                  inStockOnly: false,
                })
              }
            />
            <Chip
              label={t('web.catalog.filterFlash')}
              selected={filters.flashOnly}
              onPress={() => toggle({ flashOnly: !filters.flashOnly })}
            />
            <Chip
              label={t('web.catalog.filterOnOffer')}
              selected={filters.onOfferOnly}
              onPress={() => toggle({ onOfferOnly: !filters.onOfferOnly })}
            />
            <Chip
              label={t('web.catalog.filterOrganic')}
              selected={filters.organicOnly}
              onPress={() => toggle({ organicOnly: !filters.organicOnly })}
            />
            <Chip
              label={t('web.catalog.onlyInStock')}
              selected={filters.inStockOnly}
              onPress={() => toggle({ inStockOnly: !filters.inStockOnly })}
            />
            <Chip
              label={t('web.catalog.filterUnder100')}
              selected={filters.maxPricePaisa !== null}
              onPress={() =>
                toggle({ maxPricePaisa: filters.maxPricePaisa === null ? 10000n : null })
              }
            />
          </ScrollView>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipRow}
            accessibilityLabel={t('web.catalog.sortBy')}
          >
            {SORTS.map((option) => (
              <Chip
                key={option.key}
                label={t(option.labelKey)}
                selected={sort === option.key}
                onPress={() => setSort(option.key)}
              />
            ))}
          </ScrollView>
          <Text style={styles.count}>
            {visible.length === 1
              ? t('web.catalog.resultsCountOne')
              : t('web.catalog.resultsCount', {
                  count: localizeDigits(String(visible.length), locale === 'ne'),
                })}
          </Text>
          {visible.length === 0 ? (
            <EmptyState
              title={t('web.catalog.emptyMatchTitle')}
              body={t('web.catalog.emptyMatchBody')}
              actionLabel={t('web.catalog.clearFilters')}
              onAction={() => {
                setQuery('');
                setFilters(EMPTY_CATALOG_FILTERS);
              }}
            />
          ) : (
            <View style={styles.grid}>
              {visible.map((entry) => (
                <View key={`${entry.storeId}-${entry.product.id}`} style={styles.gridItem}>
                  <Text style={styles.storeLine}>
                    {localizedName(entry.storeNameEn, entry.storeNameNe, locale)}
                    {entry.isFlashDeal ? ` · ${t('web.nav.flashDeals')}` : ''}
                  </Text>
                  <ProductCard
                    product={entry.product}
                    onPress={() => router.push(`/(customer)/product/${entry.product.id}` as Href)}
                    onNotice={(message, isError) => setNotice({ message, isError })}
                  />
                </View>
              ))}
            </View>
          )}
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.cream },
  body: {
    padding: 16,
    gap: 14,
    paddingBottom: 32,
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    alignSelf: 'center',
  },
  title: { fontSize: 24, fontWeight: '800', color: theme.ink, letterSpacing: -0.4 },
  subtitle: { fontSize: 14, color: theme.muted },
  searchInput: {
    minHeight: TOUCH_TARGET + 4,
    borderRadius: 13,
    borderWidth: 1.5,
    borderColor: theme.border,
    backgroundColor: theme.card,
    color: theme.ink,
    fontSize: 16,
    paddingHorizontal: 16,
  },
  chipRow: { gap: 8, paddingRight: 4 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  gridItem: { width: '48%', flexGrow: 1 },
  count: { fontSize: 14, fontWeight: '600', color: theme.muted },
  storeLine: {
    fontSize: 12,
    fontWeight: '700',
    color: theme.muted,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginBottom: 6,
  },
});
