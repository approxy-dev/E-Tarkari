import { useRouter, type Href } from 'expo-router';
import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../../../src/components/text';
import { Card, CardTitle, CartLineRow, MoneyRow } from '../../../src/components/checkout-ui';
import { BackIcon } from '../../../src/components/icons';
import { FreeDeliveryBar } from '../../../src/components/commerce-ui';
import { EmptyState, ErrorState, LoadingState, Notice } from '../../../src/components/discovery-ui';
import { SavedDataNote } from '../../../src/components/offline-banner';
import {
  InfoBanner,
  PrimaryButton,
  ReplacementCallout,
  SecondaryButton,
  StickyActionBar,
} from '../../../src/components/ui';
import { getApiClient } from '../../../src/lib/api';
import { useApp } from '../../../src/lib/app-provider';
import {
  nonEmptyCarts,
  priceChangedLines,
  priceChangePending,
  type CartLine,
  type CartListItem,
} from '../../../src/lib/checkout';
import { useCustomer } from '../../../src/lib/customer-provider';
import { buildStoresQuery, formatCardMoney, localizedName } from '../../../src/lib/discovery';
import { renderApiError } from '../../../src/lib/errors';
import { formatCount } from '../../../src/lib/orders';
import { CONTENT_MAX_WIDTH, theme } from '../../../src/lib/theme';
import { useResource } from '../../../src/lib/use-resource';

/**
 * Cart tab (T10.04): per-store carts in API order, line steppers
 * on the min/max/step grid, remove, clear (confirmed inline),
 * server stock/price-change warnings with price acknowledgement,
 * and checkout per store. Signed-in figures are the server's;
 * mutations merge the whole-cart envelope back through the
 * provider. Guests edit their device-local cart here and log in
 * only at checkout (the guest cart merges on sign-in).
 */
export default function CartScreen() {
  const { t, locale } = useApp();
  const router = useRouter();
  const {
    carts,
    cartsStatus,
    cartsError,
    cartsFromCache,
    refreshCarts,
    mutateCart,
    pendingCartMutations,
    cartSyncConflicts,
    dismissCartSyncConflicts,
    acknowledgedPrices,
    acknowledgePrices,
    location,
    isGuest,
  } = useCustomer();
  const [refreshing, setRefreshing] = useState(false);
  const [busyLineId, setBusyLineId] = useState<string | null>(null);
  const [clearConfirmStoreId, setClearConfirmStoreId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ message: string; isError: boolean } | null>(null);

  const usable = nonEmptyCarts(carts);
  // Free-delivery thresholds live on the store list, not the cart
  // summary; a failed read simply hides the progress bar.
  const stores = useResource(
    'cart-stores',
    () =>
      getApiClient().operations.listStores({
        query: buildStoresQuery({ location, limit: 50 }),
      }),
    locale,
  );
  const thresholdByStore = new Map(
    stores.state.status === 'ready'
      ? stores.state.data.items.map((store) => [store.id, store.freeDeliveryAbove])
      : [],
  );

  const refresh = async () => {
    setRefreshing(true);
    try {
      await refreshCarts();
    } catch {
      // The classified error is already in cartsError; a failed
      // refresh keeps the carts on screen.
    } finally {
      setRefreshing(false);
    }
  };

  // Mutations go through the provider so offline intent queues
  // and replays in order (T10.09); 'queued' is a success state
  // with its own copy, not an error.
  const mutateLine = async (
    cart: CartListItem,
    line: CartLine,
    mutation: { kind: 'update'; quantity: string } | { kind: 'remove' },
    done?: string,
  ) => {
    if (busyLineId !== null) return;
    setBusyLineId(line.id);
    setNotice(null);
    try {
      const outcome = await mutateCart({
        ...mutation,
        storeId: cart.storeId,
        itemId: line.id,
        queuedAtMs: Date.now(),
      });
      if (outcome === 'queued') {
        setNotice({ message: t('mobile.cartChangeQueued'), isError: false });
      } else if (done !== undefined) {
        setNotice({ message: done, isError: false });
      }
    } catch (error) {
      setNotice({ message: renderApiError(error, locale).message, isError: true });
      void refreshCarts().catch(() => undefined);
    } finally {
      setBusyLineId(null);
    }
  };

  const clearCart = async (cart: CartListItem) => {
    setBusyLineId(`clear-${cart.storeId}`);
    setNotice(null);
    try {
      const outcome = await mutateCart({
        kind: 'clear',
        storeId: cart.storeId,
        queuedAtMs: Date.now(),
      });
      setClearConfirmStoreId(null);
      setNotice({
        message: outcome === 'queued' ? t('mobile.cartChangeQueued') : t('web.cart.cleared'),
        isError: false,
      });
    } catch (error) {
      setNotice({ message: renderApiError(error, locale).message, isError: true });
    } finally {
      setBusyLineId(null);
    }
  };

  const totalLines = usable.reduce((sum, cart) => sum + cart.itemCount, 0);
  const headerCart = usable.length === 1 ? usable[0] : undefined;
  const header = (
    <View style={styles.header}>
      <View style={styles.headerRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('common.back')}
          onPress={() => router.push('/(customer)/(tabs)' as Href)}
          style={styles.headerBack}
        >
          <BackIcon color={theme.deep} size={24} />
        </Pressable>
        <Text style={styles.title} accessibilityRole="header" numberOfLines={1}>
          {totalLines > 0
            ? `${t('web.cart.title')} (${t('web.cart.itemsCount', { count: formatCount(totalLines, locale) })})`
            : t('web.cart.title')}
        </Text>
        {headerCart !== undefined ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('web.cart.clearCart')}
            onPress={() => setClearConfirmStoreId(headerCart.storeId)}
            style={styles.clearAll}
          >
            <Text style={styles.clearAllText}>{t('web.cart.clearCart')}</Text>
          </Pressable>
        ) : (
          <View style={styles.headerBack} />
        )}
      </View>
      <Notice notice={notice} />
      {isGuest ? <InfoBanner message={t('web.cart.guestNote')} /> : null}
      {cartsFromCache ? <SavedDataNote /> : null}
      {pendingCartMutations.length > 0 ? (
        <InfoBanner message={t('mobile.cartPendingSync', { count: pendingCartMutations.length })} />
      ) : null}
      {cartSyncConflicts.length > 0 ? (
        <>
          <InfoBanner message={t('mobile.cartSyncFailed', { count: cartSyncConflicts.length })} />
          <SecondaryButton label={t('common.confirm')} onPress={dismissCartSyncConflicts} />
        </>
      ) : null}
    </View>
  );

  if (cartsStatus === 'loading') {
    return (
      <View style={styles.screen}>
        <View style={styles.body}>{header}</View>
        <LoadingState label={t('web.cart.loading')} />
      </View>
    );
  }
  if (cartsStatus === 'error') {
    return (
      <View style={styles.screen}>
        <View style={styles.body}>{header}</View>
        <ErrorState
          title={t('web.cart.errorTitle')}
          error={renderApiError(cartsError, locale)}
          onRetry={() => void refresh()}
        />
      </View>
    );
  }

  const singleCart = usable.length === 1 ? usable[0] : undefined;
  return (
    <View style={styles.screen}>
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.body}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refresh()}
            tintColor={theme.primary}
          />
        }
      >
        {header}
        {usable.length === 0 ? (
          <EmptyState
            title={t('web.cart.emptyTitle')}
            body={t('web.cart.emptyDescription')}
            actionLabel={t('web.cart.continueShopping')}
            onAction={() => router.push('/(customer)/(tabs)/stores' as Href)}
          />
        ) : (
          usable.map((cart, cartIndex) => {
            const storeName = localizedName(cart.store.nameEn, cart.store.nameNe, locale);
            const pricePending = priceChangePending(cart, acknowledgedPrices);
            const changed = priceChangedLines(cart);
            const storeUnavailable = cart.store.status !== 'approved';
            return (
              <View key={cart.storeId} style={styles.cartBlock}>
                {usable.length > 1 ? (
                  <Text style={styles.packageLabel}>
                    {t('web.cart.packageOf', { index: cartIndex + 1, total: usable.length })}
                    {` · ${storeName}`}
                  </Text>
                ) : null}
                {storeUnavailable || !cart.store.openNow ? (
                  <InfoBanner message={t('web.cart.storeUnavailable')} />
                ) : null}
                <View style={styles.linesCard}>
                  {cart.items.map((line, lineIndex) => (
                    <CartLineRow
                      key={line.id}
                      line={line}
                      storeName={storeName}
                      last={lineIndex === cart.items.length - 1}
                      busy={busyLineId !== null}
                      onStep={(quantity) =>
                        void mutateLine(cart, line, { kind: 'update', quantity })
                      }
                      onRemove={() =>
                        void mutateLine(
                          cart,
                          line,
                          { kind: 'remove' },
                          t('web.cart.removedItem', {
                            name: localizedName(line.productNameEn, line.productNameNe, locale),
                          }),
                        )
                      }
                    />
                  ))}
                </View>

                {pricePending ? (
                  <Card>
                    <CardTitle title={t('web.cart.priceChangedTitle')} />
                    <Text style={styles.note}>{t('web.cart.priceChangedDescription')}</Text>
                    {changed.map((line) => (
                      <Text key={line.id} style={styles.note}>
                        {t('web.cart.priceChangedLine', {
                          name: localizedName(line.productNameEn, line.productNameNe, locale),
                          was: formatCardMoney(line.unitPriceAtAdd, locale),
                          now: formatCardMoney(line.currentUnitPrice, locale),
                        })}
                      </Text>
                    ))}
                    <SecondaryButton
                      label={t('web.cart.acceptPrices')}
                      onPress={() => acknowledgePrices(cart)}
                    />
                  </Card>
                ) : null}

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('web.cart.continueShopping')}
                  onPress={() => router.push(`/(customer)/store/${cart.storeId}` as Href)}
                  style={({ pressed }) => [styles.addMoreCard, pressed && styles.pressed]}
                >
                  <Text style={styles.addMoreEyebrow}>{t('common.add')}</Text>
                  <View style={styles.addMoreRow}>
                    <Text style={styles.addMoreText} numberOfLines={1}>
                      {t('web.cart.continueShopping') + ' · ' + storeName + ' →'}
                    </Text>
                    <Text style={styles.addMoreAction}>{t('web.home.shopNow')}</Text>
                  </View>
                </Pressable>
                <Card>
                  <FreeDeliveryBar
                    subtotal={cart.subtotal}
                    threshold={thresholdByStore.get(cart.storeId) ?? null}
                  />
                  <MoneyRow
                    label={t('web.cart.itemsCount', {
                      count: formatCount(cart.itemCount, locale),
                    })}
                    value={formatCardMoney(cart.subtotal, locale)}
                  />
                  <View style={styles.summaryDivider} />
                  <MoneyRow
                    label={t('order.total')}
                    value={formatCardMoney(cart.subtotal, locale)}
                    emphasis
                  />
                  <Text style={styles.note}>{t('web.cart.subtotalNote')}</Text>
                  {usable.length > 1 ? (
                    <PrimaryButton
                      label={`${isGuest ? t('web.cart.loginToCheckout') : t('web.cart.checkout')} — ${formatCardMoney(cart.subtotal, locale)} →`}
                      onPress={() =>
                        router.push(
                          (isGuest
                            ? '/(auth)/login'
                            : `/(customer)/checkout?storeId=${cart.storeId}`) as Href,
                        )
                      }
                    />
                  ) : null}
                  {clearConfirmStoreId === cart.storeId ? (
                    <>
                      <Text style={styles.note}>{t('web.cart.clearConfirm')}</Text>
                      <SecondaryButton
                        label={t('web.cart.clearYes')}
                        onPress={() => void clearCart(cart)}
                        busy={busyLineId === `clear-${cart.storeId}`}
                      />
                      <SecondaryButton
                        label={t('common.cancel')}
                        onPress={() => setClearConfirmStoreId(null)}
                      />
                    </>
                  ) : usable.length > 1 ? (
                    <SecondaryButton
                      label={t('web.cart.clearCart')}
                      onPress={() => setClearConfirmStoreId(cart.storeId)}
                    />
                  ) : null}
                </Card>
                <ReplacementCallout />
              </View>
            );
          })
        )}
      </ScrollView>
      {singleCart !== undefined ? (
        <StickyActionBar>
          <PrimaryButton
            label={`${isGuest ? t('web.cart.loginToCheckout') : t('web.cart.checkout')} — ${formatCardMoney(singleCart.subtotal, locale)} →`}
            onPress={() =>
              router.push(
                (isGuest
                  ? '/(auth)/login'
                  : `/(customer)/checkout?storeId=${singleCart.storeId}`) as Href,
              )
            }
          />
        </StickyActionBar>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.page },
  body: {
    padding: 16,
    gap: 14,
    paddingBottom: 32,
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    alignSelf: 'center',
  },
  header: { gap: 10, marginHorizontal: -16, marginTop: -16, paddingHorizontal: 8 },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 56,
    backgroundColor: theme.card,
    borderBottomWidth: 1,
    borderBottomColor: theme.hairline,
    marginHorizontal: -8,
    paddingHorizontal: 8,
  },
  headerBack: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { flex: 1, fontSize: 17, fontWeight: '700', color: theme.ink, textAlign: 'center' },
  clearAll: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 8 },
  clearAllText: { fontSize: 15, fontWeight: '600', color: theme.freshText },
  cartBlock: { gap: 14 },
  linesCard: {
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.hairline,
    borderRadius: 14,
    paddingHorizontal: 15,
    paddingTop: 2,
    paddingBottom: 11,
  },
  addMoreCard: {
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.hairline,
    borderRadius: 14,
    padding: 15,
    gap: 5,
  },
  pressed: { opacity: 0.85 },
  addMoreEyebrow: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: theme.muted,
  },
  addMoreRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  addMoreText: { flex: 1, fontSize: 15, fontWeight: '600', color: theme.ink },
  addMoreAction: { fontSize: 15, fontWeight: '700', color: theme.freshText },
  summaryDivider: { height: 1, backgroundColor: theme.hairline, marginVertical: 2 },
  note: { fontSize: 13.5, lineHeight: 19, color: theme.muted },
  packageLabel: { fontSize: 13, fontWeight: '800', color: theme.orangeText },
});
