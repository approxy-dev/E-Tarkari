import { PackageTimeline, Price, Skeleton } from '@etarkari/ui/native';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from './text';
import { useApp } from '../lib/app-provider';
import { useCustomer } from '../lib/customer-provider';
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
import { theme, TOUCH_TARGET } from '../lib/theme';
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
  const add = async (input: { storeId: string; variantId: string; name: string }) => {
    if (addingId !== null) return;
    setAddingId(input.variantId);
    try {
      const outcome = await addToCart({
        storeId: input.storeId,
        variantId: input.variantId,
        quantity: '1',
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
        <Text style={styles.addButtonText}>{t('common.add')}</Text>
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
  const otherName = locale === 'ne' ? product.nameEn : product.nameNe;
  const storeName = localizedName(product.storeNameEn, product.storeNameNe, locale);
  return (
    <View style={styles.card}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('web.account.favorites.viewProductNamed', { name })}
        onPress={onPress}
      >
        <RemoteImage
          url={product.imageUrl}
          label={t('web.product.imageAlt', { name })}
          fallbackText={name}
          style={styles.cardImage}
        />
        <View style={styles.cardBody}>
          <Text style={styles.cardName} numberOfLines={2}>
            {name}
          </Text>
          <Text style={styles.cardMeta} numberOfLines={1}>
            {otherName} · {localizedName(product.variantNameEn, product.variantNameNe, locale)}
          </Text>
          <Text style={styles.cardMeta} numberOfLines={1}>
            {t('mobile.soldByShort', { store: storeName })}
            {showDistance(product.distanceM, hasLocation)
              ? ` · ${t('mobile.distanceAway', { distance: formatDistanceValue(product.distanceM as number, locale, t) })}`
              : ''}
          </Text>
          <Price amount={formatCardMoney(product.price, locale)} size="small" />
        </View>
      </Pressable>
      <View style={styles.cardFooter}>
        <CompactAddButton
          name={name}
          onPress={() => void add({ storeId: product.storeId, variantId: product.variantId, name })}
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
      >
        <RemoteImage
          url={deal.imageUrl}
          label={t('web.product.imageAlt', { name })}
          fallbackText={name}
          style={styles.cardImage}
        />
        <View style={styles.cardBody}>
          <Badge label={t('web.home.discountBadge', { pct: deal.discountPct })} tone="orange" />
          <Text style={styles.cardName} numberOfLines={2}>
            {name}
          </Text>
          <Text style={styles.cardMeta} numberOfLines={1}>
            {localizedName(deal.variantNameEn, deal.variantNameNe, locale)} · {storeName}
          </Text>
          <Price
            amount={formatCardMoney(deal.dealPrice, locale)}
            compareAt={formatCardMoney(deal.originalPrice, locale)}
            size="small"
          />
          {deal.stockRemaining !== null ? (
            <Text style={styles.stockLeft}>
              {deal.stockRemaining <= 0
                ? t('web.home.soldOut')
                : t('web.home.stockLeft', { count: deal.stockRemaining })}
            </Text>
          ) : null}
        </View>
      </Pressable>
      <View style={styles.cardFooter}>
        <CompactAddButton
          name={name}
          onPress={() => void add({ storeId: deal.storeId, variantId: deal.variantId, name })}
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
    borderColor: theme.border,
    borderRadius: 16,
    overflow: 'hidden',
  },
  flashCard: { width: 168, flex: 0 },
  cardImage: { width: '100%', height: 118 },
  cardBody: { padding: 12, gap: 4, alignItems: 'flex-start' },
  cardName: { fontSize: 15, fontWeight: '700', color: theme.ink, minHeight: 36 },
  cardMeta: { fontSize: 12.5, color: theme.muted },
  stockLeft: { fontSize: 12.5, fontWeight: '700', color: theme.orangeText },
  cardFooter: { padding: 12, paddingTop: 0, alignItems: 'flex-end' },
  addButton: {
    minHeight: TOUCH_TARGET,
    minWidth: 84,
    borderRadius: 12,
    backgroundColor: theme.primary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  addButtonPressed: { backgroundColor: theme.deep },
  addButtonDisabled: { opacity: 0.5 },
  addButtonText: { color: theme.onPrimary, fontSize: 15, fontWeight: '800' },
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
    borderRadius: 16,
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
