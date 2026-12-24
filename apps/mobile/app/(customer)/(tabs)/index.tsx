import { useRouter, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '../../../src/components/text';
import { BannerCarousel } from '../../../src/components/banner-carousel';
import { FeedProductCard, FeedSkeleton, FlashDealCard } from '../../../src/components/commerce-ui';
import {
  Badge,
  EmptyState,
  ErrorState,
  Notice,
  RemoteImage,
  SectionTitle,
} from '../../../src/components/discovery-ui';
import { LocationBar } from '../../../src/components/location-bar';
import { SavedDataNote } from '../../../src/components/offline-banner';
import { BrandLogo, SecondaryButton, TrustStrip } from '../../../src/components/ui';
import { getApiClient } from '../../../src/lib/api';
import { useApp } from '../../../src/lib/app-provider';
import { useCustomer } from '../../../src/lib/customer-provider';
import {
  formatDistanceValue,
  showDistance,
  localizedName,
  type BannerRoute,
  type PublicBanner,
} from '../../../src/lib/discovery';
import {
  countdownLabel,
  earliestDealEnd,
  KATHMANDU_PIN,
  liveFlashDeals,
  type SearchSuggestions,
} from '../../../src/lib/redesign';
import { CONTENT_MAX_WIDTH, theme, TOUCH_TARGET } from '../../../src/lib/theme';
import { useResource } from '../../../src/lib/use-resource';

/**
 * Customer home feed (redesign Phase E, design c1): green header
 * with location + product search (synonym suggestions —
 * golbheda/aalu/pyaj), banners, category grid, flash deals with a
 * live countdown, nearby Kathmandu stores and Just For You, all
 * from `GET /home/feed`. Skeleton/empty/error/offline states per
 * section; pull-to-refresh refetches the feed.
 */
export default function CustomerHomeScreen() {
  const { t, locale, user, existingAccountNotice, clearExistingAccountNotice } = useApp();
  const { location } = useCustomer();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [notice, setNotice] = useState<{ message: string; isError: boolean } | null>(null);
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState<SearchSuggestions | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Debounced synonym suggestions; a stale response never wins.
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setSuggestions(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      getApiClient()
        .operations.getSearchSuggestions({ query: { q } })
        .then((result) => {
          if (!cancelled) setSuggestions(result);
        })
        .catch(() => {
          if (!cancelled) setSuggestions(null);
        });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  const pin = location ?? KATHMANDU_PIN;
  const pinKey = `${pin.latitude.toFixed(5)},${pin.longitude.toFixed(5)}`;
  const feed = useResource(
    `home-feed|${pinKey}`,
    () =>
      getApiClient().operations.getHomeFeed({
        query: {
          latitude: pin.latitude,
          longitude: pin.longitude,
          district: 'Kathmandu',
          audience: 'all',
        },
      }),
    locale,
    { cacheKey: `home-feed|${pinKey}` },
  );

  const openBannerRoute = (
    route: Exclude<BannerRoute, { kind: 'none' } | { kind: 'external' }>,
  ) => {
    switch (route.kind) {
      case 'store':
        router.push(`/(customer)/store/${route.storeId}` as Href);
        break;
      case 'product':
        router.push(`/(customer)/product/${route.productId}` as Href);
        break;
      case 'offer':
        router.push(`/(customer)/offer/${route.offerId}` as Href);
        break;
      case 'category':
        router.push(`/(customer)/catalog?category=${route.categoryId}` as Href);
        break;
    }
  };

  const submitSearch = () => {
    const q = query.trim();
    if (q === '') return;
    setSuggestions(null);
    router.push(`/(customer)/catalog?q=${encodeURIComponent(q)}` as Href);
  };

  const data = feed.state.status === 'ready' ? feed.state.data : null;
  const deals = data === null ? [] : liveFlashDeals(data.flashDeals, nowMs);
  const dealEnd = earliestDealEnd(deals, nowMs);
  const countdown = dealEnd === null ? null : countdownLabel(dealEnd, nowMs);
  const banners: PublicBanner[] =
    data?.banners
      .filter((banner) => banner.placement === 'home_top')
      .map((banner, index) => ({
        id: banner.id,
        imageUrl: banner.imageUrl,
        linkTarget: banner.linkTarget,
        linkType: (['none', 'product', 'category', 'store', 'offer', 'url'].includes(
          banner.linkType,
        )
          ? banner.linkType
          : 'none') as PublicBanner['linkType'],
        sortOrder: index,
        titleEn: banner.titleEn,
        titleNe: banner.titleNe,
      })) ?? [];

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.body}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={feed.refreshing}
          onRefresh={feed.refresh}
          tintColor={theme.primary}
        />
      }
    >
      <View style={[styles.headerCard, { paddingTop: 18 + insets.top }]}>
        <View style={styles.brandRow}>
          <BrandLogo size={42} />
          <View style={styles.brandText}>
            <Text style={styles.brandName} accessibilityRole="header">
              {t('common.appName')}
            </Text>
            <Text style={styles.brandTagline}>{t('mobile.tagline')}</Text>
          </View>
        </View>
        {user !== null ? (
          <Text style={styles.greeting}>{t('web.account.welcome', { name: user.fullName })}</Text>
        ) : null}
        <LocationBar onDark onPress={() => router.push('/(customer)/location' as Href)} />
        <TextInput
          accessibilityLabel={t('web.catalog.searchLabel')}
          autoCapitalize="none"
          autoCorrect={false}
          onChangeText={setQuery}
          onSubmitEditing={submitSearch}
          placeholder={t('mobile.feedSearchPlaceholder')}
          placeholderTextColor={theme.muted}
          returnKeyType="search"
          style={styles.searchInput}
          value={query}
        />
        {suggestions !== null && suggestions.suggestions.length > 0 ? (
          <View style={styles.suggestions}>
            <Text style={styles.suggestionsTitle}>{t('mobile.searchSuggestions')}</Text>
            {suggestions.suggestions.slice(0, 6).map((suggestion) => {
              const name = localizedName(suggestion.nameEn, suggestion.nameNe, locale);
              return (
                <Pressable
                  key={suggestion.productId}
                  accessibilityRole="button"
                  accessibilityLabel={name}
                  onPress={() => {
                    setSuggestions(null);
                    router.push(`/(customer)/product/${suggestion.productId}` as Href);
                  }}
                  style={styles.suggestionRow}
                >
                  <Text style={styles.suggestionText}>{name}</Text>
                  <Text style={styles.suggestionMeta}>
                    {locale === 'ne' ? suggestion.nameEn : suggestion.nameNe}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}
      </View>

      <View style={styles.heroCard}>
        <View style={styles.heroBadge}>
          <Text style={styles.heroBadgeText}>{t('web.home.heroBadge')}</Text>
        </View>
        <Text style={styles.hero} accessibilityRole="header">
          {t('web.home.heroHeadline')}
        </Text>
        <Text style={styles.heroSub}>{t('web.home.heroBody')}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('web.home.shopFreshDeals')}
          onPress={() => router.push('/(customer)/catalog?flash=1' as Href)}
          style={({ pressed }) => [styles.heroCta, pressed && styles.tilePressed]}
        >
          <Text style={styles.heroCtaText}>{t('web.home.shopFreshDeals')}</Text>
        </Pressable>
      </View>

      {existingAccountNotice ? (
        <View style={styles.noticeCard}>
          <Text style={styles.noticeText}>
            {t('mobile.existingAccountNotice', { role: t('mobile.roleCustomerShort') })}
          </Text>
          <SecondaryButton label={t('common.confirm')} onPress={clearExistingAccountNotice} />
        </View>
      ) : null}
      <Notice notice={notice} />
      {feed.state.status === 'ready' && feed.state.fromCache ? <SavedDataNote /> : null}

      {feed.state.status === 'loading' ? <FeedSkeleton /> : null}
      {feed.state.status === 'error' ? (
        <ErrorState
          title={t('web.home.feedError')}
          error={feed.state.error}
          onRetry={feed.reload}
        />
      ) : null}

      {data !== null ? (
        <>
          {banners.length > 0 ? (
            <BannerCarousel banners={banners} onRoute={openBannerRoute} />
          ) : null}

          <SectionTitle
            title={t('web.home.shopByCategory')}
            action={
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('web.nav.allCategories')}
                onPress={() => router.push('/(customer)/categories' as Href)}
                style={styles.seeAll}
              >
                <Text style={styles.seeAllText}>{t('web.home.seeAll')}</Text>
              </Pressable>
            }
          />
          {data.categories.length === 0 ? (
            <EmptyState title={t('web.home.categoriesEmpty')} />
          ) : (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.categoryRow}
            >
              {data.categories.map((category) => {
                const name = localizedName(category.nameEn, category.nameNe, locale);
                return (
                  <Pressable
                    key={category.id}
                    accessibilityRole="button"
                    accessibilityLabel={t('mobile.categoryStores', { name })}
                    onPress={() =>
                      router.push(`/(customer)/catalog?category=${category.id}` as Href)
                    }
                    style={({ pressed }) => [styles.categoryTile, pressed && styles.tilePressed]}
                  >
                    <RemoteImage
                      url={category.imageUrl}
                      fallbackText={name}
                      style={styles.categoryImage}
                    />
                    <Text style={styles.categoryName} numberOfLines={2}>
                      {name}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}

          {deals.length > 0 ? (
            <>
              <View style={styles.flashHeader}>
                <Text style={styles.flashTitle} accessibilityRole="header">
                  {t('web.home.flashDealsTitle')}
                </Text>
                {countdown !== null ? (
                  <Badge label={t('mobile.flashEndsIn', { time: countdown })} tone="orange" />
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('web.home.shopAllDeals')}
                  onPress={() => router.push('/(customer)/catalog?flash=1' as Href)}
                  style={styles.seeAll}
                >
                  <Text style={styles.seeAllText}>{t('web.home.seeAll')}</Text>
                </Pressable>
              </View>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.flashRow}
              >
                {deals.map((deal) => (
                  <FlashDealCard
                    key={deal.dealId}
                    deal={deal}
                    onPress={() => router.push(`/(customer)/product/${deal.productId}` as Href)}
                    onNotice={(message, isError) => setNotice({ message, isError })}
                  />
                ))}
              </ScrollView>
            </>
          ) : null}

          <SectionTitle
            title={t('web.home.storesNearYou')}
            action={
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('web.home.seeAllStores')}
                onPress={() => router.push('/(customer)/(tabs)/stores' as Href)}
                style={styles.seeAll}
              >
                <Text style={styles.seeAllText}>{t('web.home.seeAll')}</Text>
              </Pressable>
            }
          />
          {data.nearbyStores.length === 0 ? (
            <EmptyState
              title={t('web.stores.emptyTitle')}
              body={t('web.stores.emptyNearPin')}
              actionLabel={t('web.stores.browseAllStores')}
              onAction={() => router.push('/(customer)/(tabs)/stores' as Href)}
            />
          ) : (
            data.nearbyStores.map((store) => {
              const name = localizedName(store.nameEn, store.nameNe, locale);
              return (
                <Pressable
                  key={store.id}
                  accessibilityRole="button"
                  accessibilityLabel={t('mobile.viewStoreNamed', { name })}
                  onPress={() => router.push(`/(customer)/store/${store.id}` as Href)}
                  style={({ pressed }) => [styles.storeCard, pressed && styles.tilePressed]}
                >
                  <RemoteImage url={store.logoUrl} fallbackText={name} style={styles.storeLogo} />
                  <View style={styles.storeBody}>
                    <View style={styles.storeTitleRow}>
                      <Text style={styles.storeName} numberOfLines={2}>
                        {name}
                      </Text>
                      <Badge
                        label={store.isOpen ? t('mobile.openStore') : t('mobile.closedStore')}
                        tone={store.isOpen ? 'green' : 'muted'}
                      />
                    </View>
                    <Text style={styles.storeMeta} numberOfLines={2}>
                      {t('mobile.ratingOnly', { rating: Number(store.ratingAvg).toFixed(1) })}
                      {showDistance(store.distanceM, location !== null)
                        ? ` · ${t('mobile.distanceAway', { distance: formatDistanceValue(store.distanceM as number, locale, t) })}`
                        : ''}
                    </Text>
                    <Text style={styles.storeMeta} numberOfLines={2}>
                      {locale === 'ne' && store.addressTextNe !== null
                        ? store.addressTextNe
                        : store.addressText}
                    </Text>
                  </View>
                </Pressable>
              );
            })
          )}

          <SectionTitle title={t('web.home.justForYou')} />
          {data.justForYou.length === 0 ? (
            <EmptyState
              title={t('web.catalog.emptyTitle')}
              body={t('web.catalog.emptyMatchBody')}
            />
          ) : (
            <View style={styles.productGrid}>
              {data.justForYou.map((product) => (
                <View key={`${product.storeId}-${product.variantId}`} style={styles.productCell}>
                  <FeedProductCard
                    product={product}
                    hasLocation={location !== null}
                    onPress={() => router.push(`/(customer)/product/${product.productId}` as Href)}
                    onNotice={(message, isError) => setNotice({ message, isError })}
                  />
                </View>
              ))}
            </View>
          )}

          <TrustStrip />
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.cream },
  body: {
    padding: 16,
    gap: 16,
    paddingBottom: 32,
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    alignSelf: 'center',
  },
  headerCard: {
    backgroundColor: theme.primary,
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
    marginHorizontal: -16,
    marginTop: -16,
    paddingHorizontal: 16,
    paddingTop: 18,
    paddingBottom: 18,
    gap: 12,
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  brandText: { flex: 1, gap: 1 },
  brandName: { fontSize: 21, fontWeight: '800', color: theme.onPrimary },
  brandTagline: { fontSize: 13, color: theme.onPrimary },
  greeting: { fontSize: 15, fontWeight: '600', color: theme.onPrimary },
  heroCard: {
    backgroundColor: theme.deep,
    borderRadius: 20,
    padding: 20,
    gap: 10,
    alignItems: 'flex-start',
  },
  heroBadge: {
    backgroundColor: theme.orangeSoft,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  heroBadgeText: { color: theme.orangeText, fontSize: 13, fontWeight: '800' },
  hero: { fontSize: 24, lineHeight: 30, fontWeight: '800', color: theme.onPrimary },
  heroSub: { fontSize: 15, lineHeight: 21, color: theme.onPrimary },
  heroCta: {
    minHeight: TOUCH_TARGET,
    backgroundColor: theme.card,
    borderRadius: 999,
    paddingHorizontal: 20,
    justifyContent: 'center',
  },
  heroCtaText: { color: theme.primary, fontSize: 15, fontWeight: '800' },
  searchInput: {
    minHeight: TOUCH_TARGET + 4,
    borderRadius: 13,
    backgroundColor: theme.card,
    color: theme.ink,
    fontSize: 16,
    paddingHorizontal: 16,
  },
  suggestions: { backgroundColor: theme.card, borderRadius: 13, padding: 8, gap: 2 },
  suggestionsTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    color: theme.muted,
    paddingHorizontal: 10,
    paddingTop: 6,
  },
  suggestionRow: {
    minHeight: TOUCH_TARGET,
    justifyContent: 'center',
    paddingHorizontal: 10,
    borderRadius: 10,
  },
  suggestionText: { fontSize: 15, fontWeight: '600', color: theme.ink },
  suggestionMeta: { fontSize: 12.5, color: theme.muted },
  noticeCard: {
    backgroundColor: theme.card,
    borderColor: theme.fresh,
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    gap: 10,
  },
  noticeText: { fontSize: 15, lineHeight: 21, color: theme.ink },
  seeAll: { minHeight: TOUCH_TARGET, justifyContent: 'center', paddingHorizontal: 8 },
  seeAllText: { fontSize: 15, fontWeight: '700', color: theme.primary },
  categoryRow: { gap: 10, paddingRight: 4 },
  categoryTile: {
    width: 96,
    minHeight: 112,
    backgroundColor: theme.card,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: 16,
    padding: 10,
    gap: 8,
    alignItems: 'center',
  },
  tilePressed: { opacity: 0.85 },
  categoryImage: { width: 52, height: 52, borderRadius: 26 },
  categoryName: { fontSize: 14, fontWeight: '600', color: theme.ink, textAlign: 'center' },
  flashHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 10,
  },
  flashTitle: { flex: 1, fontSize: 20, fontWeight: '800', color: theme.ink },
  flashRow: { gap: 12, paddingRight: 4 },
  storeCard: {
    flexDirection: 'row',
    gap: 12,
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 16,
    padding: 14,
    alignItems: 'center',
  },
  storeLogo: { width: 56, height: 56, borderRadius: 14 },
  storeBody: { flex: 1, gap: 3 },
  storeTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  storeName: { flex: 1, fontSize: 16, fontWeight: '700', color: theme.ink },
  storeMeta: { fontSize: 13, color: theme.muted },
  productGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  productCell: { flexBasis: '47%', flexGrow: 1, maxWidth: 320 },
});
