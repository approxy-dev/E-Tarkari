import { useRouter, type Href } from 'expo-router';
import { useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  StyleSheet,
  View,
  type ImageStyle,
  type StyleProp,
} from 'react-native';
import { Text, TextInput } from './text';
import { apiBaseUrl } from '../lib/api';
import { useApp } from '../lib/app-provider';
import { useCustomer } from '../lib/customer-provider';
import {
  defaultVariant,
  formatCardMoney,
  localizedName,
  mrpSavingPercent,
  offerDiscountLabel,
  productPriceLabel,
  resolveImageUrl,
  stockLabel,
  storeCardMeta,
  variantStockState,
  type CatalogProduct,
  type CatalogVariant,
  type PublicStore,
} from '../lib/discovery';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import { guestSnapshotFromCatalog } from '../lib/guest-cart';
import { BADGE_MAX_FONT_SCALE, CHIP_MAX_FONT_SCALE } from '../lib/responsive';
import { cardShadow, stitch, theme, TOUCH_TARGET } from '../lib/theme';
import { HeartIcon, SearchIcon } from './icons';
import { ErrorBanner, InfoBanner, PrimaryButton, SecondaryButton } from './ui';

/**
 * Discovery building blocks (T10.03): classified loading/empty/
 * error states, remote images with placeholder fallback, store and
 * product cards, favorite heart, chips and search field. Brand
 * palette, ≥48dp targets, a11y labels on every control; money is
 * decimal strings formatted by the shared formatter.
 */

export function LoadingState({ label }: { label?: string }) {
  const { t } = useApp();
  return (
    <View style={styles.stateBox}>
      <ActivityIndicator size="large" color={theme.primary} />
      <Text style={styles.stateText} accessibilityLiveRegion="polite">
        {label ?? t('common.loading')}
      </Text>
    </View>
  );
}

export function EmptyState({
  title,
  body,
  actionLabel,
  onAction,
}: {
  title: string;
  body?: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <View style={styles.stateBox}>
      <Text style={styles.stateTitle} accessibilityRole="header">
        {title}
      </Text>
      {body !== undefined ? <Text style={styles.stateText}>{body}</Text> : null}
      {actionLabel !== undefined && onAction !== undefined ? (
        <SecondaryButton label={actionLabel} onPress={onAction} />
      ) : null}
    </View>
  );
}

/** Error + retry; network failures already read as offline copy. */
export function ErrorState({
  title,
  error,
  onRetry,
}: {
  title: string;
  error: RenderedApiError;
  onRetry: () => void;
}) {
  const { t } = useApp();
  // No saved copy and no connection: the friendly empty offline
  // state (saved pages would have rendered instead of this).
  const offlineEmpty = error.kind === 'network';
  return (
    <View style={styles.stateBox}>
      <Text style={styles.stateTitle} accessibilityRole="header">
        {offlineEmpty ? t('mobile.offlineEmptyTitle') : title}
      </Text>
      <Text style={styles.stateText}>
        {offlineEmpty ? t('mobile.offlineEmptyBody') : error.message}
      </Text>
      {error.retryable ? <PrimaryButton label={t('common.retry')} onPress={onRetry} /> : null}
    </View>
  );
}

export function SectionTitle({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <View style={styles.sectionRow}>
      <Text style={styles.sectionTitle} accessibilityRole="header">
        {title}
      </Text>
      {action}
    </View>
  );
}

/**
 * Remote image with honest fallback: no URL or a load failure
 * renders the brand placeholder (initial letter), never a broken
 * box. Decorative by default; pass `label` when it carries meaning.
 */
export function RemoteImage({
  url,
  label,
  fallbackText,
  style,
}: {
  url: string | null;
  label?: string;
  fallbackText: string;
  style?: StyleProp<ImageStyle>;
}) {
  // Keyed by URL: a failure belongs to the image that failed, so a
  // new URL (recycled card, updated photo) gets a fresh attempt
  // instead of inheriting the placeholder forever.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const resolved = resolveImageUrl(url, apiBaseUrl());
  const failed = resolved !== null && failedUrl === resolved;
  if (resolved === null || failed) {
    return (
      <View
        style={[styles.imageFallback, style]}
        accessibilityLabel={label}
        accessibilityRole={label === undefined ? undefined : 'image'}
      >
        <Text style={styles.imageFallbackText}>{fallbackText.slice(0, 1).toUpperCase()}</Text>
      </View>
    );
  }
  return (
    <Image
      source={{ uri: resolved }}
      style={[styles.image, style]}
      accessibilityLabel={label}
      accessibilityRole={label === undefined ? undefined : 'image'}
      onError={() => setFailedUrl(resolved)}
      resizeMode="cover"
    />
  );
}

export function Badge({ label, tone }: { label: string; tone: 'green' | 'orange' | 'muted' }) {
  return (
    <View
      style={[
        styles.badge,
        tone === 'green' && styles.badgeGreen,
        tone === 'orange' && styles.badgeOrange,
        tone === 'muted' && styles.badgeMuted,
      ]}
    >
      <Text
        maxFontSizeMultiplier={BADGE_MAX_FONT_SCALE}
        style={[
          styles.badgeText,
          tone === 'green' && styles.badgeTextGreen,
          tone === 'orange' && styles.badgeTextOrange,
          tone === 'muted' && styles.badgeTextMuted,
        ]}
      >
        {label}
      </Text>
    </View>
  );
}

export function Chip({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.chip, selected && styles.chipSelected]}
    >
      <Text
        maxFontSizeMultiplier={CHIP_MAX_FONT_SCALE}
        style={[styles.chipText, selected && styles.chipTextSelected]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function SearchField({
  value,
  onChangeText,
  placeholder,
  label,
}: {
  value: string;
  onChangeText: (value: string) => void;
  placeholder: string;
  label: string;
}) {
  return (
    <View style={styles.searchRow}>
      <SearchIcon color={theme.muted} size={20} />
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={theme.muted}
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        style={styles.searchInput}
      />
    </View>
  );
}

/** Heart toggle; optimistic via the customer provider, error inline. */
export function FavoriteButton({
  productId,
  productName,
  onError,
}: {
  productId: string;
  productName: string;
  onError?: (message: string) => void;
}) {
  const { t, locale } = useApp();
  const { favorites, toggleFavorite, isGuest } = useCustomer();
  const router = useRouter();
  const favorited = favorites.ids.has(productId);
  const pending = favorites.pending.has(productId);
  const label = favorited
    ? t('web.catalog.favoriteRemove', { name: productName })
    : t('web.catalog.favoriteAdd', { name: productName });
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: favorited, disabled: pending, busy: pending }}
      disabled={pending}
      onPress={() => {
        // Favorites sync to the account; guests log in first
        // (browsing and cart stay open without an account).
        if (isGuest) {
          router.push('/(auth)/login' as Href);
          return;
        }
        toggleFavorite(productId).catch((error: unknown) => {
          onError?.(renderApiError(error, locale).message || t('mobile.favoriteFailed'));
        });
      }}
      style={[styles.heart, favorited && styles.heartActive]}
    >
      <HeartIcon color={favorited ? theme.danger : theme.muted} size={24} filled={favorited} />
    </Pressable>
  );
}

export function StoreCard({
  store,
  hasPin,
  onPress,
}: {
  store: PublicStore;
  hasPin: boolean;
  onPress: () => void;
}) {
  const { t, locale } = useApp();
  const meta = storeCardMeta(store, locale, t, hasPin);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('mobile.viewStoreNamed', { name: meta.name })}
      onPress={onPress}
      style={({ pressed }) => [styles.storeCard, pressed && styles.cardPressed]}
    >
      <View>
        <RemoteImage
          url={store.bannerUrl ?? store.logoUrl}
          fallbackText={meta.name}
          style={styles.storeBanner}
        />
        <View style={styles.storeStatus}>
          <Badge label={meta.statusLabel} tone={meta.open ? 'green' : 'muted'} />
        </View>
      </View>
      <View style={styles.storeBody}>
        <Text style={styles.storeTitle} numberOfLines={2}>
          {meta.name}
        </Text>
        <Text style={styles.cardLine} numberOfLines={2}>
          {store.addressText}
        </Text>
        <Text style={styles.cardLine}>
          {[meta.ratingShort ?? meta.ratingLabel, meta.distanceLabel]
            .filter((part) => part !== null)
            .join(' · ')}
        </Text>
        {meta.verdict !== null ? <Text style={styles.cardLine}>{meta.verdict}</Text> : null}
        <Text style={styles.storeFee}>
          {[meta.feeLabel, meta.minOrderLabel].filter((part) => part !== null).join(' · ')}
        </Text>
        {meta.freeAboveLabel !== null ? (
          <Text style={styles.cardLine}>{meta.freeAboveLabel}</Text>
        ) : null}
      </View>
    </Pressable>
  );
}

/**
 * Product card with variant picker (display + selection), price/
 * stock states, favorite heart and a real add-to-cart of the
 * selected variant's minimum quantity. The full quantity stepper
 * lives on product detail; checkout is T10.04.
 */
export function ProductCard({
  product,
  onPress,
  onNotice,
}: {
  product: CatalogProduct;
  onPress: () => void;
  onNotice: (message: string, isError: boolean) => void;
}) {
  const { t, locale } = useApp();
  const { addToCart } = useCustomer();
  const name = localizedName(product.nameEn, product.nameNe, locale);
  const [variantId, setVariantId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const variant: CatalogVariant | null =
    product.variants.find((candidate) => candidate.id === variantId) ?? defaultVariant(product);
  const priceLabel = productPriceLabel(product, variant, locale, t);
  const saving = variant === null ? null : mrpSavingPercent(variant.price, variant.mrp);
  const orderable = variant !== null && variantStockState(variant) !== 'out';

  const add = async () => {
    if (variant === null || adding) return;
    setAdding(true);
    try {
      const outcome = await addToCart({
        storeId: product.storeId,
        variantId: variant.id,
        quantity: variant.minOrderQty,
        productId: product.id,
        snapshot: guestSnapshotFromCatalog(product, variant),
      });
      onNotice(
        outcome === 'queued'
          ? t('mobile.addedToCartQueued', { name })
          : t('web.catalog.addedToCart', { name }),
        false,
      );
    } catch (error) {
      onNotice(renderApiError(error, locale).message || t('mobile.addFailed'), true);
    } finally {
      setAdding(false);
    }
  };

  return (
    <View style={styles.card}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('web.account.favorites.viewProductNamed', { name })}
        onPress={onPress}
        style={styles.productMain}
      >
        <RemoteImage
          url={product.imageUrl}
          label={t('web.product.imageAlt', { name })}
          fallbackText={name}
          style={styles.productImage}
        />
        <View style={styles.cardBody}>
          <Text style={styles.cardTitle} numberOfLines={2}>
            {name}
          </Text>
          <View style={styles.badgeRow}>
            {product.isOrganic ? <Badge label={t('web.catalog.organic')} tone="green" /> : null}
            {product.offers[0] !== undefined ? (
              <Badge label={offerDiscountLabel(product.offers[0], locale, t)} tone="orange" />
            ) : null}
          </View>
          {priceLabel !== null ? <Text style={styles.price}>{priceLabel}</Text> : null}
          {variant !== null && variant.mrp !== null && saving !== null ? (
            <Text style={styles.cardLine}>
              {t('web.catalog.mrpLabel', { price: formatCardMoney(variant.mrp, locale) })} ·{' '}
              {t('web.catalog.savePercent', { percent: saving })}
            </Text>
          ) : null}
          <Text style={orderable ? styles.stockIn : styles.stockOut}>
            {stockLabel(product, variant, locale, t)}
          </Text>
        </View>
      </Pressable>
      <FavoriteButton
        productId={product.id}
        productName={name}
        onError={(message) => onNotice(message, true)}
      />
      {product.variants.length > 1 ? (
        <View
          style={styles.variantRow}
          accessibilityLabel={t('web.catalog.variantLabel', { name })}
        >
          {product.variants.map((candidate) => (
            <Chip
              key={candidate.id}
              label={`${localizedName(candidate.nameEn, candidate.nameNe, locale)} · ${formatCardMoney(candidate.price, locale)}`}
              selected={variant?.id === candidate.id}
              onPress={() => setVariantId(candidate.id)}
            />
          ))}
        </View>
      ) : null}
      <PrimaryButton
        label={adding ? t('web.catalog.adding') : t('web.catalog.addToCart')}
        onPress={() => void add()}
        disabled={!orderable}
        busy={adding}
      />
    </View>
  );
}

export function Notice({ notice }: { notice: { message: string; isError: boolean } | null }) {
  if (notice === null) return null;
  return notice.isError ? (
    <ErrorBanner message={notice.message} />
  ) : (
    <InfoBanner message={notice.message} />
  );
}

const styles = StyleSheet.create({
  stateBox: {
    alignItems: 'center',
    gap: 12,
    paddingVertical: 32,
    paddingHorizontal: 20,
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.hairline,
    borderRadius: stitch.cardRadius,
    ...cardShadow,
  },
  stateTitle: { fontSize: 19, fontWeight: '700', color: theme.ink, textAlign: 'center' },
  stateText: { fontSize: 16, lineHeight: 23, color: theme.muted, textAlign: 'center' },
  sectionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  sectionTitle: { flex: 1, fontSize: 21, fontWeight: '800', color: theme.ink, letterSpacing: -0.3 },
  image: { backgroundColor: theme.border },
  imageFallback: {
    backgroundColor: theme.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  imageFallbackText: { color: theme.onPrimary, fontSize: 24, fontWeight: '700' },
  badge: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  badgeGreen: { backgroundColor: theme.primary },
  badgeOrange: { backgroundColor: theme.orangeSoft },
  badgeMuted: { backgroundColor: theme.border },
  badgeText: {
    color: theme.onPrimary,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.4,
    textTransform: 'uppercase',
  },
  badgeTextGreen: { color: theme.onPrimary },
  badgeTextOrange: { color: theme.orangeText },
  badgeTextMuted: { color: theme.muted },
  chip: {
    minHeight: TOUCH_TARGET,
    flexShrink: 1,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: theme.border,
    backgroundColor: theme.card,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  chipSelected: { borderColor: theme.primary, backgroundColor: theme.primary },
  chipText: { color: theme.ink, fontSize: 15, fontWeight: '600', textAlign: 'center' },
  chipTextSelected: { color: theme.onPrimary },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 52,
    borderRadius: stitch.inputRadius,
    borderWidth: 1.5,
    borderColor: theme.border,
    backgroundColor: theme.card,
    paddingHorizontal: 14,
  },
  searchInput: {
    flex: 1,
    minHeight: 52,
    fontSize: 16,
    color: theme.ink,
    paddingHorizontal: 0,
  },
  heart: {
    minWidth: 52,
    minHeight: 52,
    borderRadius: 13,
    borderWidth: 1.5,
    borderColor: theme.border,
    backgroundColor: theme.card,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'flex-start',
  },
  heartActive: { borderColor: theme.danger },
  card: {
    backgroundColor: theme.card,
    borderColor: theme.hairline,
    borderWidth: 1,
    borderRadius: stitch.cardRadius,
    padding: 14,
    gap: 10,
    ...cardShadow,
  },
  storeCard: {
    backgroundColor: theme.card,
    borderColor: theme.hairline,
    borderWidth: 1,
    borderRadius: stitch.cardRadius,
    overflow: 'hidden',
    ...cardShadow,
  },
  storeBanner: { width: '100%', height: 152 },
  storeStatus: { position: 'absolute', top: 12, left: 12 },
  storeBody: { padding: 16, gap: 4 },
  storeTitle: { fontSize: 18, lineHeight: 24, fontWeight: '800', color: theme.ink },
  storeFee: { fontSize: 14.5, lineHeight: 20, fontWeight: '700', color: theme.primary },
  cardPressed: { backgroundColor: theme.cream },
  cardRow: { flexDirection: 'row' },
  cardBody: { flex: 1, gap: 4 },
  cardTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardTitle: { flex: 1, fontSize: 16, fontWeight: '700', color: theme.ink },
  cardLine: { fontSize: 13.5, lineHeight: 19, color: theme.muted },
  storeLogo: { width: 64, height: 64, borderRadius: 10 },
  productMain: { flexDirection: 'column', gap: 10 },
  productImage: { width: '100%', height: 128, borderRadius: 14 },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  price: { fontSize: 17, fontWeight: '800', color: theme.orangeText },
  stockIn: { fontSize: 14, fontWeight: '700', color: theme.freshText },
  stockOut: { fontSize: 15, fontWeight: '600', color: theme.danger },
  variantRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
