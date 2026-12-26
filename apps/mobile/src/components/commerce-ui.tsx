import { PackageTimeline, Skeleton } from '@etarkari/ui/native';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from './text';
import { useApp } from '../lib/app-provider';
import { useCustomer } from '../lib/customer-provider';
import type { GuestCartSnapshot } from '../lib/guest-cart';
import {
  formatCardMoney,
  formatDistanceValue,
  localizedName,
  showDistance,
} from '../lib/discovery';
import { renderApiError } from '../lib/errors';
import {
  freeDeliveryProgress,
  packageSteps,
  type FeedProduct,
  type FlashDeal,
} from '../lib/redesign';
import { cardShadow, theme, TOUCH_TARGET } from '../lib/theme';
import { ActivityIndicator } from 'react-native';
import { Badge, RemoteImage } from './discovery-ui';

/**
 * Daraz-style commerce building blocks (redesign Phase E, designs
 * c1–c6): feed/flash product cards with orange price accents,
 * free-delivery progress and the 5-step package timeline. Shared
 * primitives (Price, PackageTimeline, Skeleton) come from
 * `@etarkari/ui/native`; every string via shared i18n.
 */

function useAddToCart(onNotice: (message: string, isError: boolean) => void) {
  const { t, locale } = useApp();
  const { addToCart } = useCustomer();
  const [addingId, setAddingId] = useState<string | null>(null);
  const add = async (input: {
    storeId: string;
    variantId: string;
    name: string;
    productId: string;
    snapshot: GuestCartSnapshot;
  }) => {
    if (addingId !== null) return;
    setAddingId(input.variantId);
    try {
      const outcome = await addToCart({
        storeId: input.storeId,
        variantId: input.variantId,
        quantity: '1',
        productId: input.productId,
        snapshot: input.snapshot,
      });
      onNotice(
        outcome === 'queued'
          ? t('mobile.addedToCartQueued', { name: input.name })
          : t('web.catalog.addedToCart', { name: input.name }),
        false,
      );
    } catch (error) {
      onNotice(renderApiError(error, locale).message || t('mobile.addFailed'), true);
    } finally {
      setAddingId(null);
    }
  };
  return { add, addingId };
}

/** Compact sheet-style add button; full label stays in a11y. */
function CompactAddButton({
  name,
  busy,
  disabled = false,
  onPress,
}: {
  name: string;
  busy: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const { t } = useApp();
  const label = busy ? t('web.catalog.adding') : t('web.catalog.addToCart');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${name}`}
      accessibilityState={{ disabled: disabled || busy, busy }}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [
        styles.addButton,
        (disabled || busy) && styles.addButtonDisabled,
        pressed && !disabled && !busy && styles.addButtonPressed,
      ]}
    >
      {busy ? (
        <ActivityIndicator color={theme.onPrimary} />
      ) : (
        <Text style={styles.addButtonText}>+</Text>
      )}
    </Pressable>
  );
}

export function FeedProductCard({
  product,
  hasLocation,
  onPress,
  onNotice,
}: {
  product: FeedProduct;
  hasLocation: boolean;
  onPress: () => void;
  onNotice: (message: string, isError: boolean) => void;
}) {
  const { t, locale } = useApp();
  const { add, addingId } = useAddToCart(onNotice);
  const name = localizedName(product.nameEn, product.nameNe, locale);
  const storeName = localizedName(product.storeNameEn, product.storeNameNe, locale);
  return (
    <View style={styles.card}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('web.account.favorites.viewProductNamed', { name })}
        onPress={onPress}
        style={styles.cardPressable}
      >
        <RemoteImage
          url={product.imageUrl}
          label={t('web.product.imageAlt', { name })}
          fallbackText={name}
          style={styles.cardImage}
        />
        <View style={styles.cardBody}>
          <Text style={styles.cardName} numberOfLines={1}>
            {name}
          </Text>
          <Text style={styles.cardMeta} numberOfLines={1}>
            {localizedName(product.variantNameEn, product.variantNameNe, locale)}
          </Text>
        </View>
      </Pressable>
      <View style={styles.cardFooter}>
        <View style={styles.cardPriceBlock}>
          <Text style={styles.cardPrice}>{formatCardMoney(product.price, locale)}</Text>
          <Text style={styles.cardStore} numberOfLines={1}>
            {t('mobile.soldByShort', { store: storeName })}
            {showDistance(product.distanceM, hasLocation)
              ? ` · ${t('mobile.distanceAway', { distance: formatDistanceValue(product.distanceM as number, locale, t) })}`
              : ''}
          </Text>
        </View>
        <CompactAddButton
          name={name}
          onPress={() =>
            void add({
              storeId: product.storeId,
              variantId: product.variantId,
              name,
              productId: product.productId,
              // Feed cards carry no unit/rules; the provider
              // re-judges against the public product read before
              // storing a guest line.
              snapshot: {
                productNameEn: product.nameEn,
                productNameNe: product.nameNe,
                variantNameEn: product.variantNameEn,
                variantNameNe: product.variantNameNe,
                storeNameEn: product.storeNameEn,
                storeNameNe: product.storeNameNe,
                storeSlug: null,
                storeOpenNow: null,
                unit: 'piece',
                unitPrice: product.price,
                priceAtAdd: product.price,
                regularPrice: product.regularPrice,
                mrp: null,
                imageUrl: product.imageUrl,
                minOrderQty: '1',
                qtyStep: '1',
                maxOrderQty: null,
                availableUnits: '1',
                allowFractional: false,
              },
            })
          }
          busy={addingId === product.variantId}
        />
      </View>
    </View>
  );
}

export function FlashDealCard({
  deal,
  onPress,
  onNotice,
}: {
  deal: FlashDeal;
  onPress: () => void;
  onNotice: (message: string, isError: boolean) => void;
}) {
  const { t, locale } = useApp();
  const { add, addingId } = useAddToCart(onNotice);
  const name = localizedName(deal.nameEn, deal.nameNe, locale);
  const storeName = localizedName(deal.storeNameEn, deal.storeNameNe, locale);
  return (
    <View style={[styles.card, styles.flashCard]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('web.account.favorites.viewProductNamed', { name })}
        onPress={onPress}
        style={styles.cardPressable}
      >
        <RemoteImage
          url={deal.imageUrl}
          label={t('web.product.imageAlt', { name })}
          fallbackText={name}
          style={styles.cardImage}
        />
        <View style={styles.cardBody}>
          <Text style={styles.cardName} numberOfLines={1}>
            {name}
          </Text>
          <Text style={styles.cardMeta} numberOfLines={1}>
            {localizedName(deal.variantNameEn, deal.variantNameNe, locale)}
          </Text>
          {deal.stockRemaining !== null && deal.stockRemaining <= 0 ? (
            <Text style={styles.stockLeft}>{t('web.home.soldOut')}</Text>
          ) : null}
        </View>
      </Pressable>
      <View style={styles.cardFooter}>
        <View style={styles.cardPriceBlock}>
          <View style={styles.cardPriceRow}>
            <Text style={styles.cardPrice}>{formatCardMoney(deal.dealPrice, locale)}</Text>
            <Text style={styles.cardCompare}>{formatCardMoney(deal.originalPrice, locale)}</Text>
          </View>
          <Text style={styles.cardStore} numberOfLines={1}>
            {storeName}
          </Text>
        </View>
        <CompactAddButton
          name={name}
          onPress={() =>
            void add({
              storeId: deal.storeId,
              variantId: deal.variantId,
              name,
              productId: deal.productId,
              snapshot: {
                productNameEn: deal.nameEn,
                productNameNe: deal.nameNe,
                variantNameEn: deal.variantNameEn,
                variantNameNe: deal.variantNameNe,
                storeNameEn: deal.storeNameEn,
                storeNameNe: deal.storeNameNe,
                storeSlug: null,
                storeOpenNow: null,
                unit: 'piece',
                unitPrice: deal.dealPrice,
                priceAtAdd: deal.dealPrice,
                regularPrice: deal.regularPrice,
                mrp: null,
                imageUrl: deal.imageUrl,
                minOrderQty: '1',
                qtyStep: '1',
                maxOrderQty: null,
                availableUnits: '1',
                allowFractional: false,
              },
            })
          }
          busy={addingId === deal.variantId}
          disabled={deal.stockRemaining !== null && deal.stockRemaining <= 0}
        />
      </View>
    </View>
  );
}

/** Skeleton cards while the feed loads (never a blank screen). */
export function FeedSkeleton() {
  const { t } = useApp();
  return (
    <View style={styles.skeletonWrap} accessibilityLabel={t('common.loading')}>
      <Skeleton height={140} ariaLabel={t('common.loading')} />
      <Skeleton height={20} width="55%" />
      <View style={styles.skeletonRow}>
        <Skeleton height={170} width="48%" />
        <Skeleton height={170} width="48%" />
      </View>
    </View>
  );
}

export function FreeDeliveryBar({
  subtotal,
  threshold,
}: {
  subtotal: string;
  threshold: string | null;
}) {
  const { t, locale } = useApp();
  const progress = freeDeliveryProgress(subtotal, threshold);
  if (progress === null) return null;
  return (
    <View
      style={styles.freeWrap}
      accessible
      accessibilityLabel={
        progress.unlocked
          ? t('web.cart.freeDeliveryUnlocked')
          : t('web.cart.freeDeliveryProgress', {
              amount: formatCardMoney(progress.remaining ?? '0', locale),
            })
      }
    >
      <Text style={styles.freeText}>
        {progress.unlocked
          ? t('web.cart.freeDeliveryUnlocked')
          : t('web.cart.freeDeliveryProgress', {
              amount: formatCardMoney(progress.remaining ?? '0', locale),
            })}
      </Text>
      <View style={styles.freeTrack}>
        <View style={[styles.freeFill, { width: `${progress.percent}%` }]} />
      </View>
    </View>
  );
}

const STEP_KEYS = {
  confirmed: 'web.orders.stepConfirmed',
  packed: 'web.orders.stepPacked',
  pickedUp: 'web.orders.stepPickedUp',
  outForDelivery: 'web.orders.stepOutForDelivery',
  delivered: 'web.orders.stepDelivered',
} as const;

/** Daraz-style package card: "Package 1 of 1" + 5-step timeline. */
export function PackageTimelineCard({
  status,
  index = 1,
  total = 1,
}: {
  status: string;
  index?: number;
  total?: number;
}) {
  const { t } = useApp();
  const steps = packageSteps(status);
  if (steps === null) return null;
  return (
    <View style={styles.packageCard}>
      <View style={styles.packageHeader}>
        <Text style={styles.packageTitle} accessibilityRole="header">
          {t('mobile.packageTitle')}
        </Text>
        <Badge label={t('web.orders.packageOf', { index, total })} tone="green" />
      </View>
      <PackageTimeline
        ariaLabel={t('web.orders.timelineTitle')}
        steps={steps.map((step) => ({ label: t(STEP_KEYS[step.key]), state: step.state }))}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flex: 1,
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.hairline,
    borderRadius: 18,
    overflow: 'hidden',
    ...cardShadow,
  },
  flashCard: { width: 152, flexGrow: 0, flexShrink: 0, flexBasis: 'auto' },
  cardPressable: { width: '100%' },
  cardImage: { width: '100%', height: 108 },
  cardBody: { padding: 11, paddingBottom: 4, gap: 2, alignSelf: 'stretch' },
  cardName: { fontSize: 15, lineHeight: 20, fontWeight: '700', color: theme.ink },
  cardMeta: { fontSize: 13, lineHeight: 18, color: theme.muted },
  cardStore: { fontSize: 12.5, lineHeight: 17, color: theme.muted },
  cardPriceRow: { flexDirection: 'row', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' },
  cardPrice: { fontSize: 16, lineHeight: 21, fontWeight: '800', color: theme.orangeText },
  cardCompare: {
    fontSize: 13,
    lineHeight: 18,
    color: theme.muted,
    textDecorationLine: 'line-through',
  },
  stockLeft: { fontSize: 12.5, fontWeight: '700', color: theme.orangeText },
  cardFooter: {
    padding: 11,
    paddingTop: 2,
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardPriceBlock: { flex: 1, gap: 1 },
  addButton: {
    width: 44,
    height: 44,
    borderRadius: 10,
    backgroundColor: theme.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addButtonPressed: { backgroundColor: theme.deep },
  addButtonDisabled: { opacity: 0.5 },
  addButtonText: { color: theme.onPrimary, fontSize: 24, lineHeight: 28, fontWeight: '600' },
  skeletonWrap: { gap: 12 },
  skeletonRow: { flexDirection: 'row', gap: 12, justifyContent: 'space-between' },
  freeWrap: { gap: 8 },
  freeText: { fontSize: 14, fontWeight: '600', color: theme.primary },
  freeTrack: { height: 10, borderRadius: 999, backgroundColor: theme.border, overflow: 'hidden' },
  freeFill: { height: '100%', borderRadius: 999, backgroundColor: theme.fresh },
  packageCard: {
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 18,
    padding: 16,
    gap: 12,
  },
  packageHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    minHeight: TOUCH_TARGET - 12,
  },
  packageTitle: { fontSize: 17, fontWeight: '700', color: theme.ink },
});
