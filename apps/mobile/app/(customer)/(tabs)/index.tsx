import { useRouter, type Href } from 'expo-router';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { BannerCarousel } from '../../../src/components/banner-carousel';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  RemoteImage,
  SectionTitle,
  StoreCard,
} from '../../../src/components/discovery-ui';
import { LocationBar } from '../../../src/components/location-bar';
import { SavedDataNote } from '../../../src/components/offline-banner';
import { SecondaryButton } from '../../../src/components/ui';
import { getApiClient } from '../../../src/lib/api';
import { useApp } from '../../../src/lib/app-provider';
import { useCustomer } from '../../../src/lib/customer-provider';
import { buildStoresQuery, localizedName, type BannerRoute } from '../../../src/lib/discovery';
import {
  categoryColumns,
  contentInnerWidth,
  gridTileWidth,
  CATEGORY_GRID_GAP,
} from '../../../src/lib/responsive';
import { CONTENT_MAX_WIDTH, theme, TOUCH_TARGET } from '../../../src/lib/theme';
import { useResource } from '../../../src/lib/use-resource';

/**
 * Customer home (T10.03): location bar, banners, categories,
 * nearby stores — same sections/order as web home (T8.03). Each
 * section carries its own loading/empty/error+retry state so one
 * failing section never blanks the screen; pull-to-refresh
 * refetches all three.
 */
export default function CustomerHomeScreen() {
  const { t, locale, user, existingAccountNotice, clearExistingAccountNotice } = useApp();
  const { location } = useCustomer();
  const router = useRouter();
  // Category tiles: exact widths for the current window (the old
  // 31% tiles + gaps wrapped to two columns below ~390pt).
  const { width: windowWidth } = useWindowDimensions();
  const categoryInner = contentInnerWidth(windowWidth);
  const categoryTileWidth = gridTileWidth(
    categoryInner,
    categoryColumns(categoryInner),
    CATEGORY_GRID_GAP,
  );

  const banners = useResource(
    'banners',
    () => getApiClient().operations.listPublicBanners(),
    locale,
    {
      cacheKey: 'banners',
    },
  );
  const categories = useResource(
    'categories',
    () => getApiClient().operations.getCategoryTree(),
    locale,
    { cacheKey: 'categories' },
  );
  const pinKey =
    location === null
      ? 'nopin'
      : `${location.latitude.toFixed(5)},${location.longitude.toFixed(5)}`;
  const stores = useResource(
    `home-stores|${pinKey}`,
    () =>
      getApiClient().operations.listStores({
        query: buildStoresQuery({ location, limit: 10 }),
      }),
    locale,
    { cacheKey: `home-stores|${pinKey}` },
  );

  const refreshing = banners.refreshing || categories.refreshing || stores.refreshing;
  const refreshAll = () => {
    banners.refresh();
    categories.refresh();
    stores.refresh();
  };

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
        router.push({
          pathname: '/(customer)/(tabs)/stores',
          params: { category: route.categoryId },
        } as Href);
        break;
    }
  };

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.body}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={refreshAll} tintColor={theme.primary} />
      }
    >
      {user !== null ? (
        <Text style={styles.greeting} accessibilityRole="header">
          {t('web.account.welcome', { name: user.fullName })}
        </Text>
      ) : null}
      <Text style={styles.hero}>{t('web.home.heroTitle')}</Text>
      <Text style={styles.heroSub}>{t('web.home.heroSubtitle')}</Text>

      {existingAccountNotice ? (
        <View style={styles.notice}>
          <Text style={styles.noticeText}>
            {t('mobile.existingAccountNotice', { role: t('mobile.roleCustomerShort') })}
          </Text>
          <SecondaryButton label={t('common.confirm')} onPress={clearExistingAccountNotice} />
        </View>
      ) : null}

      <LocationBar onPress={() => router.push('/(customer)/location' as Href)} />
      {(banners.state.status === 'ready' && banners.state.fromCache) ||
      (categories.state.status === 'ready' && categories.state.fromCache) ||
      (stores.state.status === 'ready' && stores.state.fromCache) ? (
        <SavedDataNote />
      ) : null}

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('web.home.searchLabel')}
        onPress={() => router.push('/(customer)/(tabs)/stores' as Href)}
        style={styles.searchBar}
      >
        <Text style={styles.searchPlaceholder}>{t('web.home.searchPlaceholder')}</Text>
      </Pressable>

      {banners.state.status === 'loading' ? <LoadingState /> : null}
      {banners.state.status === 'error' ? (
        <ErrorState
          title={t('web.home.bannersError')}
          error={banners.state.error}
          onRetry={banners.reload}
        />
      ) : null}
      {banners.state.status === 'ready' && banners.state.data.length > 0 ? (
        <BannerCarousel banners={banners.state.data} onRoute={openBannerRoute} />
      ) : null}

      <SectionTitle title={t('web.home.categoriesTitle')} />
      {categories.state.status === 'loading' ? <LoadingState /> : null}
      {categories.state.status === 'error' ? (
        <ErrorState
          title={t('web.home.categoriesError')}
          error={categories.state.error}
          onRetry={categories.reload}
        />
      ) : null}
      {categories.state.status === 'ready' && categories.state.data.length === 0 ? (
        <EmptyState title={t('web.home.categoriesEmpty')} />
      ) : null}
      {categories.state.status === 'ready' && categories.state.data.length > 0 ? (
        <View style={styles.categoryGrid}>
          {categories.state.data.map((category) => {
            const name = localizedName(category.nameEn, category.nameNe, locale);
            return (
              <Pressable
                key={category.id}
                accessibilityRole="button"
                accessibilityLabel={t('mobile.categoryStores', { name })}
                onPress={() =>
                  router.push({
                    pathname: '/(customer)/(tabs)/stores',
                    params: { category: category.id },
                  } as Href)
                }
                style={({ pressed }) => [
                  styles.categoryTile,
                  { width: categoryTileWidth },
                  pressed && styles.tilePressed,
                ]}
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
        </View>
      ) : null}

      <SectionTitle
        title={location === null ? t('web.home.topRatedTitle') : t('web.home.nearbyTitle')}
        action={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('web.home.seeAllStores')}
            onPress={() => router.push('/(customer)/(tabs)/stores' as Href)}
            style={styles.seeAll}
          >
            <Text style={styles.seeAllText}>{t('web.home.seeAllStores')}</Text>
          </Pressable>
        }
      />
      {stores.state.status === 'loading' ? <LoadingState label={t('web.stores.loading')} /> : null}
      {stores.state.status === 'error' ? (
        <ErrorState
          title={t('web.stores.errorTitle')}
          error={stores.state.error}
          onRetry={stores.reload}
        />
      ) : null}
      {stores.state.status === 'ready' && stores.state.data.items.length === 0 ? (
        <EmptyState
          title={t('web.stores.emptyTitle')}
          body={location === null ? t('web.stores.emptyNoStores') : t('web.stores.emptyNearPin')}
          actionLabel={t('web.stores.browseAllStores')}
          onAction={() => router.push('/(customer)/(tabs)/stores' as Href)}
        />
      ) : null}
      {stores.state.status === 'ready'
        ? stores.state.data.items.map((store) => (
            <StoreCard
              key={store.id}
              store={store}
              hasPin={location !== null}
              onPress={() => router.push(`/(customer)/store/${store.id}` as Href)}
            />
          ))
        : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.cream },
  body: {
    padding: 20,
    gap: 16,
    paddingBottom: 32,
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    alignSelf: 'center',
  },
  greeting: { fontSize: 17, fontWeight: '600', color: theme.primary },
  hero: { fontSize: 28, fontWeight: '700', color: theme.ink },
  heroSub: { fontSize: 16, lineHeight: 23, color: theme.muted },
  notice: {
    backgroundColor: theme.card,
    borderColor: theme.fresh,
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    gap: 10,
  },
  noticeText: { fontSize: 15, lineHeight: 21, color: theme.ink },
  searchBar: {
    minHeight: TOUCH_TARGET,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: theme.border,
    backgroundColor: theme.card,
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  searchPlaceholder: { fontSize: 16, color: theme.muted },
  categoryGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: CATEGORY_GRID_GAP },
  categoryTile: {
    minHeight: 104,
    backgroundColor: theme.card,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: 16,
    padding: 10,
    gap: 8,
    alignItems: 'center',
  },
  tilePressed: { backgroundColor: theme.cream },
  categoryImage: { width: 52, height: 52, borderRadius: 26 },
  categoryName: { fontSize: 14, fontWeight: '600', color: theme.ink, textAlign: 'center' },
  seeAll: { minHeight: TOUCH_TARGET, justifyContent: 'center', paddingHorizontal: 8 },
  seeAllText: { fontSize: 15, fontWeight: '700', color: theme.primary },
});
