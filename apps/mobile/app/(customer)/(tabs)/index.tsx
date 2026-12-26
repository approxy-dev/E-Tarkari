import { localizeDigits } from '@etarkari/shared/i18n';
import { useRouter, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useEffect, useState } from 'react';
import { Image, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '../../../src/components/text';
import { BannerCarousel } from '../../../src/components/banner-carousel';
import { FeedProductCard, FeedSkeleton, FlashDealCard } from '../../../src/components/commerce-ui';
import {
  EmptyState,
  ErrorState,
  Notice,
  RemoteImage,
  SectionTitle,
} from '../../../src/components/discovery-ui';
import { BellIcon, CartIcon, SearchIcon } from '../../../src/components/icons';
import { LocationBar } from '../../../src/components/location-bar';
import produceHero from '../../../assets/produce-hero.jpg';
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
  const { t, locale, existingAccountNotice, clearExistingAccountNotice } = useApp();
  const { location, cartTotal, unreadCount } = useCustomer();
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

  const heroBanner = banners[0];
  const dealEnd = earliestDealEnd(deals, nowMs);
  const countdown = dealEnd === null ? null : countdownLabel(dealEnd, nowMs);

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
      <View style={[styles.headerCard, { paddingTop: 14 + insets.top }]}>
        <View style={styles.brandRow}>
          <BrandLogo size={36} tile />
          <Text style={styles.brandName} accessibilityRole="header">
            {t('common.appName')}
          </Text>
          <View style={styles.headerActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('web.nav.notifications')}
              onPress={() => router.push('/(customer)/notifications' as Href)}
              style={styles.headerIconButton}
            >
              <BellIcon color={theme.onPrimary} size={25} />
              {unreadCount !== null && unreadCount > 0 ? (
                <View style={styles.headerBadge}>
                  <Text style={styles.headerBadgeText}>
                    {localizeDigits(
                      unreadCount > 99 ? '99+' : String(unreadCount),
                      locale === 'ne',
                    )}
                  </Text>
                </View>
              ) : null}
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('web.nav.cart')}
              onPress={() => router.push('/(customer)/(tabs)/cart' as Href)}
              style={styles.headerIconButton}
            >
              <CartIcon color={theme.onPrimary} size={25} />
              {cartTotal > 0 ? (
                <View style={[styles.headerBadge, styles.headerBadgeCart]}>
                  <Text style={[styles.headerBadgeText, styles.headerBadgeCartText]}>
                    {localizeDigits(String(cartTotal), locale === 'ne')}
                  </Text>
                </View>
              ) : null}
            </Pressable>
          </View>
        </View>
        <LocationBar onDark onPress={() => router.push('/(customer)/location' as Href)} />
        <View style={styles.searchRow}>
          <SearchIcon color={theme.muted} size={21} />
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
        </View>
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
        <View style={styles.heroCopy}>
          {deals.length > 0 ? (
            <View style={styles.heroBadge}>
              <Text style={styles.heroBadgeText}>{t('web.home.flashDealsTitle')}</Text>
            </View>
          ) : null}
          <Text style={styles.hero} accessibilityRole="header">
            {heroBanner !== undefined
              ? localizedName(heroBanner.titleEn, heroBanner.titleNe, locale)
              : t('web.home.heroTitle')}
          </Text>
          <Text style={styles.heroSub}>{t('web.home.heroBody')}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('web.home.shopNow')}
            onPress={() =>
              router.push(
                (deals.length > 0 ? '/(customer)/catalog?flash=1' : '/(customer)/catalog') as Href,
              )
            }
            style={({ pressed }) => [styles.heroCta, pressed && styles.tilePressed]}
          >
            <Text style={styles.heroCtaText}>{t('web.home.shopNow') + ' →'}</Text>
          </Pressable>
        </View>
        {heroBanner !== undefined && heroBanner.imageUrl !== null ? (
          <RemoteImage
            url={heroBanner.imageUrl}
            label={t('web.home.heroBody')}
            fallbackText={t('common.appName')}
            style={styles.heroPhoto}
          />
        ) : (
          <Image
            source={produceHero}
            accessibilityRole="image"
            accessibilityLabel={t('web.home.heroBody')}
            resizeMode="cover"
            style={styles.heroPhoto}
          />
        )}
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
      {feed.state.status === 'ready' && feed.state.fromCache ? (
        <SavedDataNote savedAtMs={feed.state.savedAtMs} />
      ) : null}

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
          <SectionTitle
            title={t('web.home.shopByCategory')}
            action={
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('web.home.seeAll')}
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
                    accessibilityLabel={t('mobile.categoryProducts', { name })}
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
                  {countdown !== null
                    ? ` · ${t('mobile.flashEndsIn', { time: localizeDigits(countdown, locale === 'ne') })}`
                    : ''}
                </Text>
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

          {banners.length > 0 ? (
            <BannerCarousel banners={banners} onRoute={openBannerRoute} />
          ) : null}

          <SectionTitle
            title={t(location !== null ? 'web.home.storesNearYou' : 'web.home.storesKathmandu')}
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
                    <Text style={styles.storeName} numberOfLines={1}>
                      {name}
                    </Text>
                    <Text style={styles.storeMeta} numberOfLines={1}>
                      {locale === 'ne' && store.addressTextNe !== null
                        ? store.addressTextNe
                        : store.addressText}
                      {showDistance(store.distanceM, location !== null)
                        ? ` · ${t('mobile.distanceAway', { distance: formatDistanceValue(store.distanceM as number, locale, t) })}`
                        : ''}
                      {store.ratingCount > 0
                        ? ' · ' +
                          t('mobile.ratingOnly', { rating: Number(store.ratingAvg).toFixed(1) })
                        : ''}
                    </Text>
                    <Text style={styles.storeMeta} numberOfLines={1}>
                      {store.isOpen ? t('web.stores.openNow') : t('web.stores.closedNow')}
                    </Text>
                  </View>
                </Pressable>
              );
            })
          )}

          <TrustStrip />
          <SectionTitle
            title={t('web.home.justForYou')}
            action={
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('web.home.seeAll')}
                onPress={() => router.push('/(customer)/catalog' as Href)}
                style={styles.seeAll}
              >
                <Text style={styles.seeAllText}>{t('web.home.seeAll')}</Text>
              </Pressable>
            }
          />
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
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.page },
  body: {
    padding: 16,
    gap: 18,
    paddingBottom: 32,
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    alignSelf: 'center',
  },
  headerCard: {
    backgroundColor: theme.primary,
    marginHorizontal: -16,
    marginTop: -16,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 16,
    gap: 10,
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  brandName: { flex: 1, fontSize: 22, fontWeight: '800', color: theme.onPrimary },
  headerActions: { flexDirection: 'row', gap: 4 },
  headerIconButton: {
    width: TOUCH_TARGET,
    height: TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerBadge: {
    position: 'absolute',
    top: 2,
    right: 0,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: theme.orangeSoft,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 5,
  },
  headerBadgeText: { fontSize: 12, fontWeight: '800', color: theme.orangeText },
  headerBadgeCart: { backgroundColor: theme.lime },
  headerBadgeCartText: { color: theme.deep },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 50,
    borderRadius: 13,
    backgroundColor: theme.card,
    paddingHorizontal: 14,
  },
  searchInput: {
    flex: 1,
    minHeight: 50,
    color: theme.ink,
    fontSize: 15.5,
    paddingHorizontal: 0,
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
  heroCard: {
    backgroundColor: theme.primary,
    borderRadius: 18,
    overflow: 'hidden',
    flexDirection: 'row',
    minHeight: 202,
  },
  heroCopy: {
    width: '58%',
    padding: 16,
    gap: 9,
    alignItems: 'flex-start',
    justifyContent: 'center',
    zIndex: 1,
  },
  heroPhoto: { position: 'absolute', right: 0, top: 0, bottom: 0, width: '42%', height: '100%' },
  heroBadge: {
    backgroundColor: theme.primary,
    borderRadius: 7,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  heroBadgeText: { color: theme.onPrimary, fontSize: 12.5, fontWeight: '700' },
  hero: { fontSize: 21, lineHeight: 27, fontWeight: '800', color: theme.onPrimary },
  heroSub: { fontSize: 13.5, lineHeight: 19, color: '#DCE9DC' },
  heroCta: {
    minHeight: 44,
    backgroundColor: theme.card,
    borderRadius: 10,
    paddingHorizontal: 16,
    justifyContent: 'center',
    marginTop: 2,
  },
  heroCtaText: { color: theme.deep, fontSize: 15, fontWeight: '700' },
  noticeCard: {
    backgroundColor: theme.card,
    borderColor: theme.fresh,
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    gap: 10,
  },
  noticeText: { fontSize: 15, lineHeight: 21, color: theme.ink },
  seeAll: { minHeight: TOUCH_TARGET, justifyContent: 'center', paddingHorizontal: 4 },
  seeAllText: { fontSize: 15, fontWeight: '600', color: theme.freshText },
  categoryRow: { gap: 10, paddingRight: 4 },
  categoryTile: {
    width: 88,
    backgroundColor: theme.card,
    borderColor: theme.hairline,
    borderWidth: 1,
    borderRadius: 13,
    padding: 7,
    gap: 7,
    alignItems: 'center',
  },
  tilePressed: { opacity: 0.85 },
  categoryImage: { width: '100%', height: 72, borderRadius: 9 },
  categoryName: {
    fontSize: 13.5,
    lineHeight: 17,
    fontWeight: '700',
    color: theme.ink,
    textAlign: 'center',
    minHeight: 34,
  },
  flashHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: -8,
  },
  flashTitle: { flex: 1, fontSize: 20, fontWeight: '800', color: theme.ink },
  flashRow: { gap: 11, paddingRight: 4 },
  storeCard: {
    flexDirection: 'row',
    gap: 13,
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.hairline,
    borderRadius: 16,
    padding: 14,
    alignItems: 'center',
    marginTop: -8,
  },
  storeLogo: { width: 64, height: 64, borderRadius: 10 },
  storeBody: { flex: 1, gap: 2 },
  storeName: { fontSize: 16, fontWeight: '700', color: theme.ink },
  storeMeta: { fontSize: 13.5, lineHeight: 19, color: theme.muted },
  productGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 11 },
  productCell: { flexBasis: '47%', flexGrow: 1, maxWidth: 320 },
});
