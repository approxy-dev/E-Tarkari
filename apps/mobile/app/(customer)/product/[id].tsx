import { useLocalSearchParams, useNavigation, useRouter, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Share, StyleSheet, View } from 'react-native';
import { CustomerHeader } from '../../../src/components/customer-header';
import { Text } from '../../../src/components/text';
import {
  Badge,
  Chip,
  ErrorState,
  FavoriteButton,
  LoadingState,
  Notice,
  RemoteImage,
} from '../../../src/components/discovery-ui';
import {
  CartIcon,
  CashIcon,
  RatingStars,
  ShareIcon,
  ShieldIcon,
  TruckIcon,
} from '../../../src/components/icons';
import { PrimaryButton, SecondaryButton } from '../../../src/components/ui';
import { getApiClient } from '../../../src/lib/api';
import { useApp } from '../../../src/lib/app-provider';
import { useCustomer } from '../../../src/lib/customer-provider';
import { guestSnapshotFromCatalog } from '../../../src/lib/guest-cart';
import {
  defaultVariant,
  formatCardMoney,
  formatQuantityLabel,
  initialQuantity,
  lineTotal,
  localizedName,
  mrpSavingPercent,
  offerDiscountLabel,
  productPriceLabel,
  stepQuantity,
  stepperState,
  stockLabel,
  variantStockState,
  type CatalogProduct,
  type CatalogVariant,
  type PublicProductDetail,
} from '../../../src/lib/discovery';
import { SavedDataNote } from '../../../src/components/offline-banner';
import { renderApiError } from '../../../src/lib/errors';
import { CONTENT_MAX_WIDTH, theme, TOUCH_TARGET } from '../../../src/lib/theme';
import { useResource } from '../../../src/lib/use-resource';

/**
 * Product detail (T10.03): gallery, organic/perishable badges,
 * variant picker, quantity stepper on the variant's min/max/step
 * grid (decimal strings, BigInt arithmetic), stock states, offers,
 * freshness/returns, favorite + real add-to-cart. Checkout is
 * T10.04; the cart count note says so honestly.
 */
export default function ProductScreen() {
  const { t, locale } = useApp();
  const params = useLocalSearchParams<{ id: string }>();
  const productId = typeof params.id === 'string' ? params.id : '';
  const product = useResource(
    `product|${productId}`,
    () => getApiClient().operations.getPublicProduct({ path: { id: productId } }),
    locale,
    { cacheKey: `product|${productId}` },
  );

  if (product.state.status === 'loading') {
    return (
      <View style={styles.screen}>
        <LoadingState />
      </View>
    );
  }
  if (product.state.status === 'error') {
    return (
      <View style={styles.screen}>
        <ErrorState
          title={
            product.state.error.kind === 'notFound'
              ? t('web.product.notFoundTitle')
              : t('web.product.errorTitle')
          }
          error={product.state.error}
          onRetry={product.reload}
        />
      </View>
    );
  }

  return (
    <ProductDetail
      product={product.state.data}
      refreshing={product.refreshing}
      onRefresh={product.refresh}
      savedAtMs={product.state.fromCache ? product.state.savedAtMs : undefined}
    />
  );
}

function ProductDetail({
  product,
  refreshing,
  onRefresh,
  savedAtMs,
}: {
  product: PublicProductDetail;
  refreshing: boolean;
  onRefresh: () => void;
  savedAtMs?: number;
}) {
  const { t, locale } = useApp();
  const { addToCart, cartCounts, cartTotal } = useCustomer();
  const router = useRouter();
  const navigation = useNavigation();
  const name = localizedName(product.nameEn, product.nameNe, locale);
  const storeName = localizedName(product.store.nameEn, product.store.nameNe, locale);
  const [variantId, setVariantId] = useState<string | null>(null);
  const [quantity, setQuantity] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<{ message: string; isError: boolean } | null>(null);
  const [imageIndex, setImageIndex] = useState(0);

  const variant: CatalogVariant | null =
    product.variants.find((candidate) => candidate.id === variantId) ?? defaultVariant(product);
  const stepper =
    variant === null ? null : stepperState(variant, quantity ?? initialQuantity(variant));
  const orderable = variant !== null && stepper !== null && stepper.orderable;
  const saving = variant === null ? null : mrpSavingPercent(variant.price, variant.mrp);
  const total =
    variant === null || stepper === null ? null : lineTotal(variant.price, stepper.quantity);
  const images = [product.imageUrl, ...product.extraImageUrls].filter(
    (url): url is string => url !== null,
  );
  const otherName = locale === 'ne' ? product.nameEn : product.nameNe;
  useEffect(() => {
    navigation.setOptions({
      title: `${name} • ${otherName}`,
      headerRight: () => (
        <View style={styles.headerActions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={name}
            onPress={() =>
              void Share.share({ message: `${name} · ${storeName}` }).catch(() => undefined)
            }
            style={styles.headerIconButton}
          >
            <ShareIcon color={theme.deep} size={23} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('web.nav.cart')}
            onPress={() => router.push('/(customer)/(tabs)/cart' as Href)}
            style={styles.headerIconButton}
          >
            <CartIcon color={theme.deep} size={24} />
            {cartTotal > 0 ? (
              <View style={styles.headerBadge}>
                <Text style={styles.headerBadgeText}>{cartTotal}</Text>
              </View>
            ) : null}
          </Pressable>
        </View>
      ),
    });
  }, [navigation, name, otherName, storeName, cartTotal, router, t]);
  const description = locale === 'ne' ? product.descriptionNe : product.descriptionEn;
  const storageNote = locale === 'ne' ? product.storageNoteNe : product.storageNoteEn;
  const returnNote = locale === 'ne' ? product.returnPolicyNoteNe : product.returnPolicyNoteEn;

  const selectVariant = (next: CatalogVariant) => {
    setVariantId(next.id);
    setQuantity(initialQuantity(next));
  };

  const add = async () => {
    if (variant === null || stepper === null || adding) return;
    setAdding(true);
    try {
      const outcome = await addToCart({
        storeId: product.storeId,
        variantId: variant.id,
        quantity: stepper.quantity,
        productId: product.id,
        snapshot: guestSnapshotFromCatalog(product, variant, product.store),
      });
      setNotice({
        message:
          outcome === 'queued'
            ? t('mobile.addedToCartQueued', { name })
            : t('web.catalog.addedToCart', { name }),
        isError: false,
      });
    } catch (error) {
      setNotice({
        message: renderApiError(error, locale).message || t('mobile.addFailed'),
        isError: true,
      });
    } finally {
      setAdding(false);
    }
  };

  return (
    <View style={styles.screen}>
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.body}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.primary} />
        }
      >
        <CustomerHeader bleed={16} showBack />
        {savedAtMs !== undefined ? <SavedDataNote savedAtMs={savedAtMs} /> : null}
        <RemoteImage
          url={images[imageIndex] ?? null}
          label={t('web.product.imageAlt', { name })}
          fallbackText={name}
          style={styles.heroImage}
        />
        {images.length > 1 ? (
          <View
            style={styles.thumbRow}
            accessibilityLabel={t('web.product.galleryLabel', { name })}
          >
            {images.map((url, index) => (
              <Pressable
                key={`${url}-${index}`}
                accessibilityRole="button"
                accessibilityLabel={t('web.product.imageThumbLabel', {
                  index: index + 1,
                  total: images.length,
                  name,
                })}
                accessibilityState={{ selected: index === imageIndex }}
                onPress={() => setImageIndex(index)}
                style={[styles.thumb, index === imageIndex && styles.thumbSelected]}
              >
                <RemoteImage url={url} fallbackText={name} style={styles.thumbImage} />
              </Pressable>
            ))}
          </View>
        ) : null}

        <View style={styles.badgeRow}>
          <Badge
            label={stockLabel(product, variant, locale, t)}
            tone={orderable ? 'green' : 'muted'}
          />
          {product.isPerishable ? (
            <Badge label={t('web.product.harvestedBadge')} tone="orange" />
          ) : null}
          {product.isOrganic ? <Badge label={t('web.catalog.organic')} tone="green" /> : null}
        </View>
        <Text style={styles.title} accessibilityRole="header">
          {name + ' • ' + otherName}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('mobile.viewStoreNamed', { name: storeName })}
          onPress={() => router.push(`/(customer)/store/${product.store.id}` as Href)}
          style={styles.storeLink}
        >
          <Text style={styles.storeLinkText} numberOfLines={2}>
            {t('web.product.soldBy', { store: storeName })}
            {product.store.ratingCount > 0
              ? ' · ' +
                t('mobile.ratingOnly', {
                  rating: Number(product.store.ratingAvg).toFixed(1),
                }) +
                ' (' +
                product.store.ratingCount +
                ')'
              : ''}
            {` · ${product.store.openNow ? t('web.stores.openNow') : t('web.stores.closedNow')}`}
          </Text>
        </Pressable>

        {product.variants.length > 0 ? (
          <>
            <Text style={styles.sectionTitle}>{t('web.catalog.variantLabel', { name })}</Text>
            <View style={styles.variantRow}>
              {product.variants.map((candidate) => (
                <Chip
                  key={candidate.id}
                  label={`${localizedName(candidate.nameEn, candidate.nameNe, locale)} · ${formatCardMoney(candidate.price, locale)}${variantStockState(candidate) === 'out' ? ` · ${t('web.catalog.outOfStock')}` : ''}`}
                  selected={variant?.id === candidate.id}
                  onPress={() => selectVariant(candidate)}
                />
              ))}
            </View>
          </>
        ) : null}

        {productPriceLabel(product, variant, locale, t) !== null ? (
          <Text style={styles.price}>{productPriceLabel(product, variant, locale, t)}</Text>
        ) : null}
        {variant !== null && variant.mrp !== null && saving !== null ? (
          <Text style={styles.line}>
            {t('web.catalog.mrpLabel', { price: formatCardMoney(variant.mrp, locale) })} ·{' '}
            {t('web.catalog.savePercent', { percent: saving })}
          </Text>
        ) : null}
        {variant !== null ? (
          <Text style={styles.line}>
            {t('web.catalog.minQty', {
              quantity: formatQuantityLabel(variant.minOrderQty, variant.unit, locale, t),
            })}
            {variant.maxOrderQty !== null
              ? ` · ${t('web.catalog.maxQty', {
                  quantity: formatQuantityLabel(variant.maxOrderQty, variant.unit, locale, t),
                })}`
              : ''}
            {` · ${t('web.catalog.stepQty', {
              quantity: formatQuantityLabel(variant.qtyStep, variant.unit, locale, t),
            })}`}
          </Text>
        ) : null}

        <Notice notice={notice} />
        <View style={styles.actionRow}>
          <View style={styles.stickyRow}>
            {variant !== null && stepper !== null ? (
              <View style={styles.stepperRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('web.catalog.decreaseQty', { name })}
                  accessibilityState={{ disabled: !stepper.canDecrease }}
                  disabled={!stepper.canDecrease}
                  onPress={() => setQuantity(stepQuantity(variant, stepper.quantity, -1))}
                  style={[styles.stepButton, !stepper.canDecrease && styles.stepDisabled]}
                >
                  <Text style={styles.stepText}>−</Text>
                </Pressable>
                <Text
                  style={styles.quantity}
                  accessibilityLabel={`${t('web.catalog.quantityLabel', { name })}: ${formatQuantityLabel(stepper.quantity, variant.unit, locale, t)}`}
                >
                  {formatQuantityLabel(stepper.quantity, variant.unit, locale, t)}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('web.catalog.increaseQty', { name })}
                  accessibilityState={{ disabled: !stepper.canIncrease }}
                  disabled={!stepper.canIncrease}
                  onPress={() => setQuantity(stepQuantity(variant, stepper.quantity, 1))}
                  style={[styles.stepButton, !stepper.canIncrease && styles.stepDisabled]}
                >
                  <Text style={styles.stepText}>+</Text>
                </Pressable>
              </View>
            ) : null}
            <View style={styles.stickyCta}>
              <PrimaryButton
                label={
                  adding
                    ? t('web.catalog.adding')
                    : total !== null
                      ? `${t('web.catalog.addToCart')} — ${formatCardMoney(total, locale)}`
                      : t('web.catalog.addToCart')
                }
                onPress={() => void add()}
                disabled={!orderable}
                busy={adding}
              />
            </View>
            <FavoriteButton
              productId={product.id}
              productName={name}
              onError={(message) => setNotice({ message, isError: true })}
            />
          </View>
        </View>
        <View style={styles.trustBox}>
          <Text style={styles.trustTitle}>{t('web.product.deliveryTitle')}</Text>
          <View style={styles.trustRow}>
            <TruckIcon color={theme.primary} size={21} />
            <Text style={styles.trustText}>{t('web.product.deliveryBody')}</Text>
          </View>
          <View style={styles.trustRow}>
            <ShieldIcon color={theme.primary} size={21} />
            <Text style={styles.trustText}>{t('web.home.trustFresh')}</Text>
          </View>
          <View style={styles.trustRow}>
            <CashIcon color={theme.primary} size={21} />
            <Text style={styles.trustText}>{t('web.product.paymentBody')}</Text>
          </View>
        </View>
        {(cartCounts[product.storeId] ?? 0) > 0 ? (
          <>
            <Text style={styles.cartNote}>
              {(cartCounts[product.storeId] ?? 0) === 1
                ? t('mobile.cartAtStoreOne')
                : t('mobile.cartAtStore', { count: cartCounts[product.storeId] ?? 0 })}
            </Text>
            <SecondaryButton
              label={t('web.cart.viewCart')}
              onPress={() => router.push('/(customer)/(tabs)/cart' as Href)}
            />
          </>
        ) : null}

        {product.offers.length > 0 ? (
          <>
            <Text style={styles.sectionTitle} accessibilityRole="header">
              {t('web.product.offersTitle')}
            </Text>
            {product.offers.map((offer) => (
              <View key={offer.id} style={styles.offerCard}>
                <Text style={styles.offerTitle}>
                  {localizedName(offer.titleEn, offer.titleNe, locale)} ·{' '}
                  {offerDiscountLabel(offer, locale, t)}
                </Text>
                <Text style={styles.line}>
                  {offer.code !== null
                    ? t('web.catalog.offerCode', { code: offer.code })
                    : t('web.catalog.offerAuto')}
                  {offer.firstOrderOnly ? ` · ${t('web.catalog.offerFirstOrder')}` : ''}
                </Text>
              </View>
            ))}
          </>
        ) : null}

        <Text style={styles.sectionTitle} accessibilityRole="header">
          {t('web.product.descriptionTitle')}
        </Text>
        <Text style={styles.line}>{description ?? t('web.product.noDescription')}</Text>
        {product.origin !== null ? (
          <Text style={styles.line}>{t('web.product.origin', { origin: product.origin })}</Text>
        ) : null}

        <Text style={styles.sectionTitle} accessibilityRole="header">
          {t('web.product.freshnessTitle')}
        </Text>
        {product.shelfLifeDays !== null ? (
          <Text style={styles.line}>
            {t('web.product.shelfLife', { days: product.shelfLifeDays })}
          </Text>
        ) : null}
        {product.isPerishable ? (
          <Text style={styles.line}>{t('web.product.perishable')}</Text>
        ) : null}
        <Text style={styles.line}>
          {product.isReturnable
            ? t('web.product.returnable', { hours: product.returnWindowHours })
            : t('web.product.notReturnable')}
          {' · '}
          {product.isRefundable ? t('web.product.refundable') : t('web.product.notRefundable')}
        </Text>
        {storageNote !== null ? (
          <Text style={styles.line}>{t('web.product.storageNote', { note: storageNote })}</Text>
        ) : null}
        {returnNote !== null ? (
          <Text style={styles.line}>{t('web.product.returnNote', { note: returnNote })}</Text>
        ) : null}

        <StoreReviews storeId={product.store.id} />

        <MoreFromStore storeId={product.store.id} storeName={storeName} currentId={product.id} />
        <SecondaryButton
          label={t('web.product.backToStore', { store: storeName })}
          onPress={() => router.push(`/(customer)/store/${product.store.id}` as Href)}
        />
      </ScrollView>
    </View>
  );
}

/**
 * More from this store (2026-12-23 sheet): real store catalogue,
 * current product excluded; an empty/failed read hides the rail
 * rather than inventing related items.
 */
function MoreFromStore({
  storeId,
  storeName,
  currentId,
}: {
  storeId: string;
  storeName: string;
  currentId: string;
}) {
  const { t, locale } = useApp();
  const router = useRouter();
  const catalog = useResource(
    `more-from-store|${storeId}`,
    () =>
      getApiClient().operations.getStoreCatalog({
        path: { id: storeId },
        query: { limit: 8 },
      }),
    locale,
    { cacheKey: `catalog|${storeId}`, cacheWrite: false },
  );
  if (catalog.state.status !== 'ready') return null;
  const items: CatalogProduct[] = catalog.state.data.items.filter((item) => item.id !== currentId);
  if (items.length === 0) return null;
  return (
    <View style={styles.moreWrap}>
      <View style={styles.moreHeader}>
        <Text style={styles.sectionTitle} accessibilityRole="header">
          {t('web.product.relatedTitle')}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('mobile.viewStoreNamed', { name: storeName })}
          onPress={() => router.push(`/(customer)/store/${storeId}` as Href)}
          style={styles.moreAction}
        >
          <Text style={styles.moreActionText}>{t('web.product.visitStore')}</Text>
        </Pressable>
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.moreRow}
      >
        {items.map((item) => {
          const itemName = localizedName(item.nameEn, item.nameNe, locale);
          const itemVariant = defaultVariant(item);
          return (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              accessibilityLabel={t('web.account.favorites.viewProductNamed', { name: itemName })}
              onPress={() => router.push(`/(customer)/product/${item.id}` as Href)}
              style={({ pressed }) => [styles.moreCard, pressed && styles.morePressed]}
            >
              <RemoteImage url={item.imageUrl} fallbackText={itemName} style={styles.moreImage} />
              <Text style={styles.moreName} numberOfLines={2}>
                {itemName}
              </Text>
              {itemVariant !== null ? (
                <Text style={styles.morePrice}>{formatCardMoney(itemVariant.price, locale)}</Text>
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

/**
 * Store ratings & reviews (design c3): public reviews for the
 * selling store, newest first. Empty/error states are honest —
 * no invented ratings.
 */
function StoreReviews({ storeId }: { storeId: string }) {
  const { t, locale } = useApp();
  const reviews = useResource(
    `store-reviews|${storeId}`,
    () =>
      getApiClient().operations.listStoreReviews({
        path: { id: storeId },
        query: { limit: 10 },
      }),
    locale,
    { cacheKey: `reviews|${storeId}` },
  );
  return (
    <View style={styles.reviewsWrap}>
      <Text style={styles.sectionTitle} accessibilityRole="header">
        {t('mobile.reviewsTitle')}
      </Text>
      {reviews.state.status === 'loading' ? <LoadingState /> : null}
      {reviews.state.status === 'error' ? (
        <ErrorState
          title={t('mobile.reviewsError')}
          error={reviews.state.error}
          onRetry={reviews.reload}
        />
      ) : null}
      {reviews.state.status === 'ready' && reviews.state.data.items.length === 0 ? (
        <Text style={styles.line}>{t('mobile.noReviews')}</Text>
      ) : null}
      {reviews.state.status === 'ready'
        ? reviews.state.data.items.map((review) => (
            <View key={review.id} style={styles.reviewCard}>
              <View accessibilityLabel={t('mobile.ratingOnly', { rating: review.storeRating })}>
                <RatingStars
                  rating={review.storeRating}
                  color={theme.orangeText}
                  mutedColor={theme.muted}
                />
              </View>
              {review.comment !== null ? <Text style={styles.line}>{review.comment}</Text> : null}
              <Text style={styles.reviewMeta}>
                {t('mobile.reviewBy', {
                  name: review.customerDisplayName,
                  date: review.createdAt.slice(0, 10),
                })}
              </Text>
            </View>
          ))
        : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.page },
  body: {
    padding: 16,
    gap: 12,
    paddingBottom: 32,
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    alignSelf: 'center',
  },
  headerActions: { flexDirection: 'row', gap: 2 },
  headerIconButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerBadge: {
    position: 'absolute',
    top: 1,
    right: 0,
    minWidth: 19,
    height: 19,
    borderRadius: 10,
    backgroundColor: theme.deep,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 5,
  },
  headerBadgeText: { fontSize: 11, fontWeight: '800', color: theme.onPrimary },
  heroImage: { width: '100%', aspectRatio: 1.45, maxHeight: 320, borderRadius: 18 },
  thumbRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  thumb: {
    borderRadius: 10,
    borderWidth: 2,
    borderColor: 'transparent',
    overflow: 'hidden',
  },
  thumbSelected: { borderColor: theme.deep },
  thumbImage: { width: 62, height: 62 },
  title: { fontSize: 23, lineHeight: 30, fontWeight: '800', color: theme.ink },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 2 },
  storeLink: { minHeight: 32, justifyContent: 'center' },
  storeLinkText: { fontSize: 14, lineHeight: 20, color: theme.muted },
  sectionTitle: { fontSize: 18, fontWeight: '800', color: theme.ink, marginTop: 8 },
  variantRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  price: { fontSize: 26, lineHeight: 32, fontWeight: '800', color: theme.orangeText },
  line: { fontSize: 14.5, lineHeight: 21, color: theme.muted },
  actionRow: { marginTop: 4 },
  stickyRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stickyCta: { flex: 1 },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: theme.border,
    borderRadius: 13,
    backgroundColor: theme.card,
    overflow: 'hidden',
  },
  stepButton: {
    width: 42,
    minHeight: 54,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepDisabled: { opacity: 0.35 },
  stepText: { fontSize: 22, fontWeight: '600', color: theme.primary },
  quantity: {
    fontSize: 15,
    fontWeight: '700',
    color: theme.ink,
    minWidth: 52,
    textAlign: 'center',
  },
  trustBox: {
    backgroundColor: '#F1F5EC',
    borderWidth: 1,
    borderColor: '#E2EAD8',
    borderRadius: 12,
    padding: 15,
    gap: 9,
  },
  trustTitle: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: theme.ink,
  },
  trustRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  trustText: { flex: 1, fontSize: 14.5, lineHeight: 20, color: theme.ink },
  cartNote: { fontSize: 15, lineHeight: 22, fontWeight: '600', color: theme.primary },
  offerCard: {
    backgroundColor: theme.card,
    borderColor: theme.hairline,
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    gap: 4,
  },
  offerTitle: { fontSize: 16, fontWeight: '700', color: theme.ink },
  moreWrap: { gap: 10 },
  moreHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  moreAction: { minHeight: TOUCH_TARGET, justifyContent: 'center', paddingHorizontal: 4 },
  moreActionText: { fontSize: 14.5, fontWeight: '700', color: theme.freshText },
  moreRow: { gap: 11, paddingRight: 4 },
  moreCard: {
    width: 132,
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.hairline,
    borderRadius: 13,
    padding: 9,
    gap: 5,
  },
  morePressed: { opacity: 0.85 },
  moreImage: { width: '100%', height: 80, borderRadius: 9 },
  moreName: { fontSize: 14, lineHeight: 18, fontWeight: '700', color: theme.ink },
  morePrice: { fontSize: 15, fontWeight: '800', color: theme.orangeText },
  reviewsWrap: { gap: 10 },
  reviewCard: {
    backgroundColor: theme.card,
    borderColor: theme.hairline,
    borderWidth: 1,
    borderRadius: 13,
    padding: 14,
    gap: 4,
  },
  reviewMeta: { fontSize: 13, color: theme.muted },
});
