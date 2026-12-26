import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { CustomerHeader } from '../../src/components/customer-header';
import { Text } from '../../src/components/text';
import { localizeDigits, translateError } from '@etarkari/shared/i18n';
import {
  AddressForm,
  AddressOption,
  Card,
  CardTitle,
  OptionRow,
  QuoteSummary,
  TextField,
} from '../../src/components/checkout-ui';
import { EmptyState, ErrorState, LoadingState, Notice } from '../../src/components/discovery-ui';
import { GuestPrompt } from '../../src/components/guest-prompt';
import { SavedDataNote } from '../../src/components/offline-banner';
import { ErrorBanner, InfoBanner, PrimaryButton, SecondaryButton } from '../../src/components/ui';
import { CheckIcon, HomeIcon } from '../../src/components/icons';
import { getApiClient } from '../../src/lib/api';
import { useApp } from '../../src/lib/app-provider';
import {
  addressFormValues,
  attemptFor,
  defaultAddressId,
  defaultPaymentMethod,
  displayedQuote,
  emptyAddressForm,
  freeDeliveryShortfall,
  judgeAddressForm,
  combineScheduleValue,
  formatScheduleInput,
  judgeSchedule,
  scheduleDayOptions,
  schedulePresets,
  scheduleTimeOptions,
  linesFingerprint,
  localScheduleValue,
  mintIdempotencyKey,
  minOrderShortfall,
  moneyShortfall,
  nonEmptyCarts,
  normalizeOfferCode,
  orderFingerprint,
  placeBlockers,
  priceChangePending,
  quoteInputsKey,
  quoteIsFresh,
  randomUuid,
  rotateAttempt,
  selectCart,
  type Address,
  type AddressFormValues,
  type AppConfig,
  type PaymentMethod,
  type QuoteInputs,
  type QuoteState,
} from '../../src/lib/checkout';
import { useConnectivity } from '../../src/lib/connectivity-provider';
import { useCustomer } from '../../src/lib/customer-provider';
import {
  isNetworkFailure,
  judgeDraftOnReconnect,
  queueableBlockers,
  readCache,
  type CheckoutDraft,
} from '../../src/lib/offline';
import { formatCardMoney, formatDistanceValue, localizedName } from '../../src/lib/discovery';
import {
  onlineMethodEnabled,
  onlineMethodSelectable,
  placeEsewaCheckout,
} from '../../src/lib/online-payment';
import { initiateAndOpen } from '../../src/components/online-payment-ui';
import { renderApiError, type RenderedApiError } from '../../src/lib/errors';
import { CONTENT_MAX_WIDTH, theme } from '../../src/lib/theme';

/**
 * Checkout (T10.04): one store cart, an address from the book (or
 * created/edited inline with a pin), an offer code, a server
 * quote refreshed whenever its inputs change, COD/wallet/eSewa
 * payment (eSewa selectable like COD: when configured,
 * placement initiates the payment and opens the provider
 * browser page, leaving the order pending until the payment is
 * verified server-side; when not configured yet, placing
 * answers with the not-configured message, creates no order
 * and keeps the cart. Khalti stays selectable only while
 * public config enables it, T11.06), and idempotent placement.
 *
 * Safety shape (checkout.ts): placing requires a fresh quote for
 * the exact inputs, accepted price changes, and no blockers; the
 * idempotency key is bound to the order fingerprint and held in
 * the customer provider so a double-tap, a retry after a lost
 * response, or a screen remount replays instead of
 * double-ordering. The delivery code from the 201 is handed to
 * confirmation in memory only, never persisted or logged. After
 * the first placed order, the deferred push ask fires
 * (`requestPushPermission('first-order')`, T10.02).
 */
export default function CheckoutScreen() {
  const { t, locale, config: appConfig, requestPushPermission, sessionStatus } = useApp();
  const router = useRouter();
  const params = useLocalSearchParams<{ storeId?: string }>();
  const {
    carts,
    cartsStatus,
    cartsError,
    cartsFromCache,
    cartsSavedAtMs,
    refreshCarts,
    location,
    acknowledgedPrices,
    acknowledgePrices,
    checkoutAttempt,
    setCheckoutAttempt,
    setLastPlacement,
    checkoutDraft,
    setCheckoutDraft,
    pendingCartMutations,
  } = useCustomer();
  const { offline } = useConnectivity();

  const [selectedStoreId, setSelectedStoreId] = useState<string | null>(params.storeId ?? null);
  const [addresses, setAddresses] = useState<Address[] | null>(
    () => readCache.get<Address[]>('addresses')?.data ?? null,
  );
  const [addressesError, setAddressesError] = useState<RenderedApiError | null>(null);
  const [addressId, setAddressId] = useState<string | null>(() => {
    const saved = readCache.get<Address[]>('addresses')?.data;
    return saved === undefined ? null : defaultAddressId(saved);
  });
  const [addressForm, setAddressForm] = useState<{
    editingId: string | null;
    values: AddressFormValues;
  } | null>(null);
  const [addressFormErrors, setAddressFormErrors] = useState<Record<string, string>>({});
  const [savingAddress, setSavingAddress] = useState(false);
  const [config, setConfig] = useState<AppConfig | null>(appConfig);
  const [configError, setConfigError] = useState<RenderedApiError | null>(null);
  const [walletBalance, setWalletBalance] = useState<string | null>(null);
  const [walletError, setWalletError] = useState<RenderedApiError | null>(null);
  const [offerInput, setOfferInput] = useState('');
  const [appliedCode, setAppliedCode] = useState<string | null>(null);
  const [instructions, setInstructions] = useState('');
  const [scheduleMode, setScheduleMode] = useState<'asap' | 'later'>('asap');
  const [scheduleValue, setScheduleValue] = useState('');
  const [scheduleDayOffset, setScheduleDayOffset] = useState(0);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cod');
  const [paymentTouched, setPaymentTouched] = useState(false);
  const [quoteState, setQuoteState] = useState<QuoteState>({ status: 'idle' });
  const [placing, setPlacing] = useState(false);
  const [esewaRedirecting, setEsewaRedirecting] = useState(false);
  const [placeError, setPlaceError] = useState<RenderedApiError | null>(null);
  const [notice, setNotice] = useState<{ message: string; isError: boolean } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const placingRef = useRef(false);
  const attemptRef = useRef(checkoutAttempt);
  attemptRef.current = checkoutAttempt;

  const usable = nonEmptyCarts(carts);
  const cart = selectCart(carts, selectedStoreId ?? params.storeId ?? null);

  const loadAddresses = useCallback(async () => {
    try {
      const list = await getApiClient().operations.listAddresses();
      readCache.set('addresses', list);
      setAddresses(list);
      setAddressesError(null);
      setAddressId((current) =>
        current !== null && list.some((address) => address.id === current)
          ? current
          : defaultAddressId(list),
      );
      if (list.length === 0) {
        setAddressForm((current) => current ?? { editingId: null, values: emptyAddressForm });
      }
    } catch (error) {
      setAddressesError(renderApiError(error, locale));
    }
  }, [locale]);

  const loadConfig = useCallback(async () => {
    try {
      const result = await getApiClient().operations.getAppConfig();
      setConfig(result);
      setConfigError(null);
      setPaymentMethod((current) => (paymentTouched ? current : defaultPaymentMethod(result)));
    } catch (error) {
      setConfigError(renderApiError(error, locale));
    }
    // paymentTouched is read for the initial default only.
  }, [locale]);

  const loadWallet = useCallback(async () => {
    try {
      const wallet = await getApiClient().operations.getWallet({ query: { limit: 1 } });
      setWalletBalance(wallet.balance);
      setWalletError(null);
    } catch (error) {
      setWalletError(renderApiError(error, locale));
    }
  }, [locale]);

  useEffect(() => {
    // Guests see the login prompt; no account reads fire for them.
    if (sessionStatus !== 'signed-in') return;
    void refreshCarts().catch(() => undefined);
    void loadAddresses();
    void loadConfig();
    void loadWallet();
    // Bootstrap per sign-in; the loaders are stable callbacks.
  }, [sessionStatus]);

  const schedule = judgeSchedule(scheduleMode, scheduleValue, new Date());
  const scheduledFor = schedule.ok ? schedule.scheduledFor : null;

  const quoteInputs: QuoteInputs | null = useMemo(() => {
    if (cart === null || cart.cart === null) return null;
    return {
      storeId: cart.storeId,
      cartId: cart.cart.id,
      linesFingerprint: linesFingerprint(cart),
      addressId,
      offerCode: appliedCode,
      scheduledFor,
    };
  }, [cart, addressId, appliedCode, scheduledFor]);

  const quoteKey = quoteInputs === null ? null : quoteInputsKey(quoteInputs);

  useEffect(() => {
    if (quoteInputs === null || quoteKey === null || quoteInputs.addressId === null) return;
    if (quoteState.status === 'ready' && quoteState.key === quoteKey) return;
    const inputs = { ...quoteInputs, addressId: quoteInputs.addressId };
    let cancelled = false;
    const timer = setTimeout(() => {
      setQuoteState((current) => ({
        status: 'loading',
        key: quoteKey,
        previous: displayedQuote(current),
      }));
      getApiClient()
        .operations.quoteCheckout({
          body: {
            storeId: inputs.storeId,
            cartId: inputs.cartId,
            addressId: inputs.addressId,
            ...(inputs.offerCode ? { offerCode: inputs.offerCode } : {}),
            ...(inputs.scheduledFor ? { scheduledFor: inputs.scheduledFor } : {}),
          },
        })
        .then((quote) => {
          if (!cancelled) setQuoteState({ status: 'ready', key: quoteKey, quote });
        })
        .catch((error: unknown) => {
          if (cancelled) return;
          setQuoteState((current) => ({
            status: 'error',
            key: quoteKey,
            previous: displayedQuote(current),
          }));
          setNotice({ message: renderApiError(error, locale).message, isError: true });
        });
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // quoteState is intentionally not a dependency: the effect is
    // driven by the inputs key, and re-running on its own writes
    // would loop. The ready-check above reads the latest render's.
  }, [quoteKey]);

  const quote = displayedQuote(quoteState);
  const pricePending = cart !== null && priceChangePending(cart, acknowledgedPrices);
  const blockers =
    cart !== null && quoteInputs !== null
      ? placeBlockers({
          config,
          addressId,
          quoteState,
          quoteInputs,
          priceChangePending: pricePending,
          paymentMethod,
          walletBalance,
          scheduleValid: schedule.ok,
        })
      : [];
  const freshQuote = quoteInputs !== null && quoteIsFresh(quoteState, quoteInputs) ? quote : null;

  // Queue-and-confirm draft (T10.09): restore its fields once so
  // the re-quote judges exactly the saved order, and keep the
  // checkout attempt bound to the draft's idempotency key.
  const restoredDraftRef = useRef<string | null>(null);
  useEffect(() => {
    if (checkoutDraft === null) return;
    if (restoredDraftRef.current === checkoutDraft.idempotencyKey) return;
    restoredDraftRef.current = checkoutDraft.idempotencyKey;
    setSelectedStoreId(checkoutDraft.storeId);
    setAddressId(checkoutDraft.addressId);
    setAppliedCode(checkoutDraft.offerCode);
    setOfferInput(checkoutDraft.offerCode ?? '');
    setInstructions(checkoutDraft.deliveryInstructions);
    if (checkoutDraft.scheduledFor !== null) {
      setScheduleMode('later');
      setScheduleValue(localScheduleValue(new Date(checkoutDraft.scheduledFor)));
    } else {
      setScheduleMode('asap');
      setScheduleValue('');
    }
    setPaymentMethod(checkoutDraft.paymentMethod);
    setPaymentTouched(true);
    attemptRef.current = {
      key: checkoutDraft.idempotencyKey,
      fingerprint: checkoutDraft.fingerprint,
    };
    setCheckoutAttempt(attemptRef.current);
  }, [checkoutDraft, setCheckoutAttempt]);

  const pendingForStore =
    cart === null
      ? 0
      : pendingCartMutations.filter((mutation) => mutation.storeId === cart.storeId).length;

  const currentFingerprint =
    cart !== null && cart.cart !== null && addressId !== null
      ? orderFingerprint({
          storeId: cart.storeId,
          cartId: cart.cart.id,
          lines: cart.items.map((line) => ({ variantId: line.variantId, quantity: line.quantity })),
          addressId,
          offerCode: appliedCode,
          paymentMethod,
          scheduledFor,
          deliveryInstructions: instructions,
        })
      : null;

  const draftJudgement =
    checkoutDraft !== null && !offline && pendingForStore === 0 && freshQuote !== null
      ? judgeDraftOnReconnect(checkoutDraft, currentFingerprint, freshQuote.total, Date.now())
      : null;

  // A draft whose cart moved (or that aged out) is discarded
  // loudly, never placed under a silently re-minted key.
  useEffect(() => {
    if (draftJudgement === null || draftJudgement.kind === 'confirm') return;
    setCheckoutDraft(null);
    restoredDraftRef.current = null;
    setNotice({
      message: t(
        draftJudgement.kind === 'expired'
          ? 'mobile.checkoutDraftExpired'
          : 'mobile.checkoutDraftCartChanged',
      ),
      isError: true,
    });
  }, [draftJudgement, setCheckoutDraft, t]);

  const saveAddress = async () => {
    if (addressForm === null || savingAddress) return;
    const judgement = judgeAddressForm(addressForm.values);
    if (judgement.body === null) {
      const errors: Record<string, string> = {};
      for (const field of judgement.errors) {
        errors[field] =
          field === 'addressText'
            ? t('web.checkout.addressRequired')
            : field === 'recipientPhone'
              ? t('web.checkout.phoneInvalid')
              : field === 'wardNo'
                ? t('web.checkout.wardInvalid')
                : t('web.checkout.invalidPin');
      }
      setAddressFormErrors(errors);
      return;
    }
    setSavingAddress(true);
    setAddressFormErrors({});
    try {
      const saved =
        addressForm.editingId === null
          ? await getApiClient().operations.createAddress({ body: judgement.body })
          : await getApiClient().operations.updateAddress({
              path: { id: addressForm.editingId },
              body: judgement.body,
            });
      setAddressForm(null);
      setNotice({
        message:
          addressForm.editingId === null
            ? t('web.checkout.addressSaved')
            : t('web.account.addresses.updated'),
        isError: false,
      });
      await loadAddresses();
      setAddressId(saved.id);
    } catch (error) {
      setNotice({ message: renderApiError(error, locale).message, isError: true });
    } finally {
      setSavingAddress(false);
    }
  };

  const saveDraft = (attempt: { key: string; fingerprint: string }) => {
    if (cart === null || cart.cart === null || addressId === null) return;
    const draft: CheckoutDraft = {
      storeId: cart.storeId,
      cartId: cart.cart.id,
      addressId,
      offerCode: appliedCode,
      paymentMethod,
      scheduledFor,
      deliveryInstructions: instructions.trim(),
      idempotencyKey: attempt.key,
      fingerprint: attempt.fingerprint,
      quotedTotal: quote?.total ?? null,
      createdAtMs: Date.now(),
    };
    restoredDraftRef.current = draft.idempotencyKey;
    setCheckoutDraft(draft);
  };

  const place = async () => {
    if (placingRef.current || cart === null || cart.cart === null || addressId === null) return;
    if (pendingForStore > 0) return;
    if (paymentMethod === 'esewa' && config !== null && !config.esewaEnabled) {
      // eSewa is selectable before it is configured: placing
      // creates no order (and queues no offline draft), keeps
      // the cart exactly as it is, and says plainly to choose
      // COD instead.
      setPlaceError({
        code: 'PAYMENT_METHOD_UNAVAILABLE',
        message: t('web.checkout.esewaNotConfigured'),
        status: null,
        kind: 'unknown',
        retryable: false,
        retryAfterSeconds: null,
        requestId: null,
        fields: [],
      });
      return;
    }
    if (offline) {
      // Queue-and-confirm: nothing is sent while offline. The
      // draft carries the attempt key minted below, so the
      // eventual confirm can only ever replay/create one order.
      if (!queueableBlockers(blockers)) return;
      const fingerprint = orderFingerprint({
        storeId: cart.storeId,
        cartId: cart.cart.id,
        lines: cart.items.map((line) => ({ variantId: line.variantId, quantity: line.quantity })),
        addressId,
        offerCode: appliedCode,
        paymentMethod,
        scheduledFor,
        deliveryInstructions: instructions,
      });
      const attempt = attemptFor(attemptRef.current, fingerprint, () =>
        mintIdempotencyKey(randomUuid),
      );
      attemptRef.current = attempt;
      setCheckoutAttempt(attempt);
      saveDraft(attempt);
      setPlaceError(null);
      return;
    }
    if (blockers.length > 0) return;
    placingRef.current = true;
    setPlacing(true);
    setPlaceError(null);
    const fingerprint = orderFingerprint({
      storeId: cart.storeId,
      cartId: cart.cart.id,
      lines: cart.items.map((line) => ({ variantId: line.variantId, quantity: line.quantity })),
      addressId,
      offerCode: appliedCode,
      paymentMethod,
      scheduledFor,
      deliveryInstructions: instructions,
    });
    const mint = () => mintIdempotencyKey(randomUuid);
    let attempt = attemptFor(attemptRef.current, fingerprint, mint);
    attemptRef.current = attempt;
    setCheckoutAttempt(attempt);
    const placeOrder = async () => {
      const order = await getApiClient().operations.placeOrder({
        headers: { 'Idempotency-Key': attempt.key },
        body: {
          storeId: cart.storeId,
          cartId: cart.cart.id,
          addressId,
          paymentMethod,
          ...(appliedCode ? { offerCode: appliedCode } : {}),
          ...(scheduledFor ? { scheduledFor } : {}),
          ...(instructions.trim() !== '' ? { deliveryInstructions: instructions.trim() } : {}),
        },
      });
      attemptRef.current = null;
      setCheckoutAttempt(null);
      setCheckoutDraft(null);
      restoredDraftRef.current = null;
      setLastPlacement(order);
      await refreshCarts().catch(() => undefined);
      return order;
    };
    try {
      let order: Awaited<ReturnType<typeof placeOrder>>;
      if (paymentMethod === 'esewa') {
        // Configured eSewa: place, then initiate and open the
        // provider browser page (Linking). The order/payment
        // stay pending until verified server-side — nothing
        // here marks it paid. Confirmation shows the pending
        // verification state, or the retry if initiation failed.
        const result = await placeEsewaCheckout({
          config,
          placeOrder,
          initiatePayment: async (placed) => {
            setEsewaRedirecting(true);
            return initiateAndOpen({
              kind: 'order',
              orderId: placed.id,
              method: 'esewa',
              amount: null,
            });
          },
        });
        if (result.kind === 'not-configured') {
          setPlaceError({
            code: 'PAYMENT_METHOD_UNAVAILABLE',
            message: t('web.checkout.esewaNotConfigured'),
            status: null,
            kind: 'unknown',
            retryable: false,
            retryAfterSeconds: null,
            requestId: null,
            fields: [],
          });
          return;
        }
        order = result.order;
      } else {
        order = await placeOrder();
      }
      router.replace(`/(customer)/confirmation/${order.id}` as Href);
      // Deferred push ask: after the first order, never at
      // install/login (T10.02). Fire-and-forget; denial is final
      // for automatic triggers and never blocks the order flow.
      void requestPushPermission('first-order').catch(() => undefined);
    } catch (error) {
      const rendered = renderApiError(error, locale);
      if (paymentMethod === 'esewa' && rendered.code === 'NOT_IMPLEMENTED') {
        // Config went stale (eSewa disabled after screen load)
        // and the API refused placement with 501: no order was
        // created, the cart is kept, say so plainly.
        setPlaceError({
          code: 'PAYMENT_METHOD_UNAVAILABLE',
          message: t('web.checkout.esewaNotConfigured'),
          status: null,
          kind: 'unknown',
          retryable: false,
          retryAfterSeconds: null,
          requestId: null,
          fields: [],
        });
        void loadConfig();
        return;
      }
      if (isNetworkFailure(error)) {
        // Outcome unknown: the order may have landed. Save the
        // draft with the SAME key — confirming after reconnect
        // replays that order instead of creating a duplicate.
        saveDraft(attempt);
        setPlaceError(null);
        return;
      }
      setPlaceError(rendered);
      if (rendered.code === 'IDEMPOTENCY_CONFLICT') {
        // The key already placed a different order; only a fresh
        // key can place this one. A saved draft gets the rotated
        // key and still needs an explicit confirm.
        attempt = rotateAttempt(fingerprint, mint);
        attemptRef.current = attempt;
        setCheckoutAttempt(attempt);
        if (checkoutDraft !== null) {
          setCheckoutDraft({
            ...checkoutDraft,
            idempotencyKey: attempt.key,
            fingerprint: attempt.fingerprint,
            quotedTotal: quote?.total ?? checkoutDraft.quotedTotal,
          });
          restoredDraftRef.current = attempt.key;
        }
      }
      if (rendered.code === 'MAINTENANCE_MODE' || rendered.code === 'PAYMENT_METHOD_UNAVAILABLE') {
        void loadConfig();
      }
      if (rendered.code === 'INSUFFICIENT_WALLET_BALANCE') void loadWallet();
      // State moved under us (stock, prices, coupon): resync the
      // cart and force a fresh quote for the next attempt. The
      // attempt key stays bound to its fingerprint — a retry of
      // the same order replays, a changed order re-mints.
      await refreshCarts().catch(() => undefined);
      setQuoteState({ status: 'idle' });
    } finally {
      placingRef.current = false;
      setPlacing(false);
      setEsewaRedirecting(false);
    }
  };

  const refresh = async () => {
    setRefreshing(true);
    try {
      await Promise.allSettled([refreshCarts(), loadAddresses(), loadConfig(), loadWallet()]);
      setQuoteState({ status: 'idle' });
    } finally {
      setRefreshing(false);
    }
  };

  if (sessionStatus === 'signed-out') return <GuestPrompt />;
  if (cartsStatus === 'loading' && carts.length === 0) {
    return (
      <View style={styles.screen}>
        <LoadingState label={t('web.checkout.loading')} />
      </View>
    );
  }
  if (cartsStatus === 'error' && carts.length === 0) {
    return (
      <View style={styles.screen}>
        <ErrorState
          title={t('web.cart.errorTitle')}
          error={renderApiError(cartsError, locale)}
          onRetry={() => void refresh()}
        />
      </View>
    );
  }
  if (cart === null) {
    return (
      <View style={styles.screen}>
        <View style={styles.body}>
          {checkoutDraft !== null ? (
            <Card>
              <CardTitle title={t('mobile.checkoutQueuedTitle')} />
              <Text style={styles.note}>{t('mobile.checkoutDraftCartChanged')}</Text>
              <SecondaryButton
                label={t('mobile.checkoutDiscardDraft')}
                onPress={() => {
                  setCheckoutDraft(null);
                  restoredDraftRef.current = null;
                }}
              />
            </Card>
          ) : null}
          <EmptyState
            title={t('web.checkout.emptyTitle')}
            body={t('web.checkout.emptyDescription')}
            actionLabel={t('web.checkout.backToCart')}
            onAction={() => router.push('/(customer)/(tabs)/cart' as Href)}
          />
        </View>
      </View>
    );
  }

  const storeName = localizedName(cart.store.nameEn, cart.store.nameNe, locale);
  const walletShortfall =
    paymentMethod === 'wallet' && walletBalance !== null && freshQuote?.total != null
      ? moneyShortfall(freshQuote.total, walletBalance)
      : null;

  return (
    <View style={styles.screen}>
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.body}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refresh()}
            tintColor={theme.primary}
          />
        }
      >
        <CustomerHeader bleed={16} showBack />
        <Text style={styles.pageTitle} accessibilityRole="header">
          {t('web.checkout.title')}
        </Text>
        <Notice notice={notice} />
        {cartsFromCache ? <SavedDataNote savedAtMs={cartsSavedAtMs} /> : null}
        {placeError !== null ? <ErrorBanner message={placeError.message} /> : null}
        {checkoutDraft !== null ? (
          <Card>
            <CardTitle
              title={t(offline ? 'mobile.checkoutQueuedTitle' : 'mobile.checkoutConfirmTitle')}
            />
            <Text style={styles.note}>
              {t(offline ? 'mobile.checkoutQueuedBody' : 'mobile.checkoutConfirmBody')}
            </Text>
            {draftJudgement?.kind === 'confirm' && draftJudgement.totalsChanged ? (
              <Text style={styles.warning} accessibilityRole="alert">
                {t('mobile.checkoutTotalsChanged', {
                  was: formatCardMoney(checkoutDraft.quotedTotal ?? '0.00', locale),
                  now: formatCardMoney(freshQuote?.total ?? '0.00', locale),
                })}
              </Text>
            ) : null}
            {pendingForStore > 0 ? (
              <Text style={styles.note}>{t('mobile.checkoutPendingCartSync')}</Text>
            ) : null}
            {!offline ? (
              <PrimaryButton
                label={placing ? t('web.checkout.placing') : t('mobile.checkoutConfirmPlace')}
                onPress={() => void place()}
                disabled={blockers.length > 0 || pendingForStore > 0}
                busy={placing}
              />
            ) : null}
            <SecondaryButton
              label={t('mobile.checkoutDiscardDraft')}
              onPress={() => {
                setCheckoutDraft(null);
                restoredDraftRef.current = null;
              }}
            />
          </Card>
        ) : null}
        {config !== null && config.maintenance ? (
          <Card>
            <CardTitle title={t('web.checkout.maintenanceTitle')} />
            <Text style={styles.note}>{t('web.checkout.maintenanceDescription')}</Text>
          </Card>
        ) : null}
        {configError !== null ? (
          <Card>
            <Text style={styles.note}>{t('web.checkout.configError')}</Text>
            <SecondaryButton label={t('common.retry')} onPress={() => void loadConfig()} />
          </Card>
        ) : null}

        {usable.length > 1 ? (
          <Card>
            <CardTitle title={t('web.checkout.storeTitle')} />
            <Text style={styles.note}>{t('web.checkout.chooseStore')}</Text>
            {usable.map((candidate) => (
              <OptionRow
                key={candidate.storeId}
                label={localizedName(candidate.store.nameEn, candidate.store.nameNe, locale)}
                detail={formatCardMoney(candidate.subtotal, locale)}
                selected={candidate.storeId === cart.storeId}
                onPress={() => setSelectedStoreId(candidate.storeId)}
              />
            ))}
          </Card>
        ) : (
          <Card>
            <CardTitle title={t('web.checkout.storeTitle')} />
            <Text style={styles.note}>{t('web.orders.fromStore', { store: storeName })}</Text>
          </Card>
        )}

        <Card>
          <View style={styles.cardHeaderRow}>
            <CardTitle title={t('web.checkout.addressTitle')} />
            {addresses !== null && addresses.length > 1 && addressForm === null ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('web.checkout.chooseAddress')}
                onPress={() => {
                  const list = addresses;
                  const index = list.findIndex((entry) => entry.id === addressId);
                  const next = list[(index + 1) % list.length];
                  if (next !== undefined) setAddressId(next.id);
                }}
                style={styles.changeButton}
              >
                <Text style={styles.changeText}>{t('common.edit')}</Text>
              </Pressable>
            ) : null}
          </View>
          {addressesError !== null ? (
            <>
              <Text style={styles.note}>{t('web.checkout.addressesError')}</Text>
              <SecondaryButton label={t('common.retry')} onPress={() => void loadAddresses()} />
            </>
          ) : addresses === null ? (
            <Text style={styles.note}>{t('common.loading')}</Text>
          ) : (
            <>
              {addresses.length > 0 ? (
                <Text style={styles.note}>{t('web.checkout.chooseAddress')}</Text>
              ) : null}
              {addresses.map((address) => (
                <AddressOption
                  key={address.id}
                  address={address}
                  selected={address.id === addressId}
                  onSelect={() => setAddressId(address.id)}
                  onEdit={() =>
                    setAddressForm({ editingId: address.id, values: addressFormValues(address) })
                  }
                />
              ))}
              <View style={styles.sameDayPill}>
                <HomeIcon color={theme.muted} size={17} />
                <Text style={styles.sameDayText}>{t('web.home.trustSameDay')}</Text>
              </View>
              {addressForm === null ? (
                <SecondaryButton
                  label={t('web.checkout.addAddress')}
                  onPress={() => setAddressForm({ editingId: null, values: emptyAddressForm })}
                />
              ) : (
                <>
                  <Text style={styles.blockTitle}>
                    {addressForm.editingId === null
                      ? t('web.checkout.newAddressTitle')
                      : t('web.account.addresses.edit')}
                  </Text>
                  <AddressForm
                    values={addressForm.values}
                    onChange={(values) => setAddressForm({ ...addressForm, values })}
                    errors={addressFormErrors}
                    deliveryPin={
                      location === null
                        ? null
                        : { latitude: location.latitude, longitude: location.longitude }
                    }
                    saving={savingAddress}
                    saveLabel={t('web.checkout.saveAddress')}
                    onSave={() => void saveAddress()}
                    onCancel={() => setAddressForm(null)}
                  />
                </>
              )}
            </>
          )}
        </Card>

        <Card>
          <CardTitle title={t('web.checkout.scheduleTitle')} />
          <OptionRow
            label={t('web.checkout.scheduleAsap')}
            selected={scheduleMode === 'asap'}
            onPress={() => setScheduleMode('asap')}
          />
          <OptionRow
            label={t('web.checkout.scheduleLater')}
            detail={t('web.checkout.scheduleHint')}
            selected={scheduleMode === 'later'}
            onPress={() => {
              setScheduleMode('later');
              if (scheduleValue === '') {
                setScheduleValue(schedulePresets(new Date())[0]?.value ?? '');
              }
            }}
          />
          {scheduleMode === 'later' ? (
            <>
              {schedulePresets(new Date()).map((preset) => (
                <OptionRow
                  key={preset.key}
                  label={t(
                    preset.key === 'inOneHour'
                      ? 'web.checkout.scheduleInOneHour'
                      : preset.key === 'inThreeHours'
                        ? 'web.checkout.scheduleInThreeHours'
                        : preset.key === 'tomorrowMorning'
                          ? 'web.checkout.scheduleTomorrowMorning'
                          : 'web.checkout.scheduleTomorrowEvening',
                  )}
                  detail={localizeDigits(preset.value.replace('T', ' '), locale === 'ne')}
                  selected={scheduleValue === preset.value}
                  onPress={() => setScheduleValue(preset.value)}
                />
              ))}
              <Text style={styles.blockTitle}>{t('web.checkout.schedulePickDay')}</Text>
              <View style={styles.chipRow}>
                {scheduleDayOptions(new Date()).map((day, offset) => {
                  const label =
                    offset === 0
                      ? t('web.checkout.scheduleToday')
                      : offset === 1
                        ? t('web.checkout.scheduleTomorrow')
                        : localizeDigits(
                            day.toLocaleDateString(locale === 'ne' ? 'ne-NP' : 'en-GB', {
                              weekday: 'short',
                              day: 'numeric',
                              month: 'short',
                            }),
                            locale === 'ne',
                          );
                  const selected = scheduleDayOffset === offset;
                  return (
                    <Pressable
                      key={day.toISOString()}
                      accessibilityRole="radio"
                      accessibilityLabel={label}
                      accessibilityState={{ selected }}
                      onPress={() => setScheduleDayOffset(offset)}
                      style={({ pressed }) => [
                        styles.chip,
                        selected && styles.chipSelected,
                        pressed && styles.chipPressed,
                      ]}
                    >
                      <Text style={[styles.chipText, selected && styles.chipTextSelected]}>
                        {label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <Text style={styles.blockTitle}>{t('web.checkout.schedulePickTime')}</Text>
              {(() => {
                const now = new Date();
                const day = scheduleDayOptions(now)[scheduleDayOffset] ?? now;
                const slots = scheduleTimeOptions(day, now);
                if (slots.length === 0) {
                  return <Text style={styles.note}>{t('web.checkout.scheduleNoTimesToday')}</Text>;
                }
                return (
                  <View style={styles.chipRow}>
                    {slots.map((slot) => {
                      const value = combineScheduleValue(day, slot);
                      const selected = scheduleValue === value;
                      const label = localizeDigits(slot, locale === 'ne');
                      return (
                        <Pressable
                          key={slot}
                          accessibilityRole="radio"
                          accessibilityLabel={label}
                          accessibilityState={{ selected }}
                          onPress={() => setScheduleValue(value)}
                          style={({ pressed }) => [
                            styles.chip,
                            selected && styles.chipSelected,
                            pressed && styles.chipPressed,
                          ]}
                        >
                          <Text style={[styles.chipText, selected && styles.chipTextSelected]}>
                            {label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                );
              })()}
              <TextField
                label={t('web.checkout.scheduleCustom')}
                value={scheduleValue.replace('T', ' ')}
                onChangeText={(value) => setScheduleValue(formatScheduleInput(value))}
                placeholder={t('web.checkout.scheduleCustomPlaceholder')}
                autoCapitalize="none"
                keyboardType="number-pad"
                maxLength={16}
              />
              <Text style={styles.note}>
                {t('web.checkout.scheduleCustomHint', {
                  example: localizeDigits(
                    formatScheduleInput(
                      combineScheduleValue(
                        scheduleDayOptions(new Date())[1] ?? new Date(),
                        '09:00',
                      ),
                    ),
                    locale === 'ne',
                  ),
                })}
              </Text>
              {!schedule.ok ? (
                <Text style={styles.warning} accessibilityRole="alert">
                  {t(
                    schedule.reason === 'too-soon'
                      ? 'web.checkout.scheduleTooSoon'
                      : schedule.reason === 'too-far'
                        ? 'web.checkout.scheduleTooFar'
                        : 'web.checkout.scheduleInvalid',
                  )}
                </Text>
              ) : null}
            </>
          ) : null}
        </Card>

        <Card>
          <CardTitle title={t('web.checkout.offerTitle')} />
          {appliedCode !== null ? (
            <>
              <Text style={styles.note}>
                {quote?.offer?.applied
                  ? t('web.checkout.offerApplied', { code: appliedCode })
                  : appliedCode}
              </Text>
              <SecondaryButton
                label={t('web.checkout.removeOffer')}
                onPress={() => {
                  setAppliedCode(null);
                  setOfferInput('');
                }}
              />
            </>
          ) : (
            <>
              <TextField
                label={t('web.checkout.offerCodeLabel')}
                value={offerInput}
                onChangeText={setOfferInput}
                placeholder={t('web.checkout.offerCodePlaceholder')}
                autoCapitalize="characters"
              />
              <SecondaryButton
                label={t('web.checkout.applyOffer')}
                onPress={() => setAppliedCode(normalizeOfferCode(offerInput))}
                disabled={normalizeOfferCode(offerInput) === null}
              />
            </>
          )}
          {quote?.offer !== null && quote?.offer !== undefined && !quote.offer.applied ? (
            <Text style={styles.warning} accessibilityRole="alert">
              {t('web.checkout.offerRejected', {
                reason:
                  quote.offer.rejectionCode !== null
                    ? translateError(quote.offer.rejectionCode, locale)
                    : '',
              })}
            </Text>
          ) : null}
          {quote?.offer?.applied && quote.offer.code === null ? (
            <Text style={styles.note}>{t('web.checkout.offerAutoApplied')}</Text>
          ) : null}
        </Card>

        <Card>
          <TextField
            label={t('web.checkout.instructions')}
            value={instructions}
            onChangeText={setInstructions}
            placeholder={t('web.checkout.instructionsPlaceholder')}
            multiline
            maxLength={500}
          />
          <Text style={styles.note}>
            {t('web.checkout.instructionsCount', { count: instructions.length })}
          </Text>
        </Card>

        <Card>
          <CardTitle title={t('web.checkout.paymentTitle')} />
          <OptionRow
            label={t('order.cod')}
            detail={
              config !== null && !config.codEnabled
                ? t('web.checkout.codUnavailable')
                : t('web.checkout.codHint')
            }
            selected={paymentMethod === 'cod'}
            meta={t('web.checkout.defaultAddress')}
            disabled={config !== null && !config.codEnabled}
            onPress={() => {
              setPaymentMethod('cod');
              setPaymentTouched(true);
              setPlaceError(null);
            }}
          />
          <OptionRow
            label={t('order.wallet')}
            detail={
              walletError !== null
                ? t('web.checkout.walletError')
                : walletBalance !== null
                  ? `${t('web.checkout.walletBalance', { amount: formatCardMoney(walletBalance, locale) })} · ${t('web.checkout.walletHint')}`
                  : t('web.checkout.walletHint')
            }
            selected={paymentMethod === 'wallet'}
            onPress={() => {
              setPaymentMethod('wallet');
              setPaymentTouched(true);
              setPlaceError(null);
            }}
          />
          {walletError !== null ? (
            <SecondaryButton label={t('common.retry')} onPress={() => void loadWallet()} />
          ) : null}
          {walletShortfall !== null && walletShortfall !== '0.00' ? (
            <Text style={styles.warning} accessibilityRole="alert">
              {t('web.checkout.walletInsufficient', {
                amount: formatCardMoney(walletShortfall, locale),
              })}
            </Text>
          ) : null}
          {(['esewa', 'khalti'] as const).map((method) => {
            const enabled = onlineMethodEnabled(config, method);
            const selectable = onlineMethodSelectable(config, method);
            return selectable ? (
              <OptionRow
                key={method}
                label={t(`order.${method}`)}
                detail={
                  enabled
                    ? t('web.checkout.onlineHint', { method: t(`order.${method}`) })
                    : t('web.checkout.esewaNotConfiguredHint')
                }
                selected={paymentMethod === method}
                onPress={() => {
                  setPaymentMethod(method);
                  setPaymentTouched(true);
                  setPlaceError(null);
                }}
              />
            ) : (
              <View key={method} style={styles.comingSoonBlock}>
                <OptionRow
                  label={t(`order.${method}`)}
                  meta={t('web.catalog.unavailable')}
                  selected={false}
                  disabled
                  onPress={() => undefined}
                />
              </View>
            );
          })}
          {blockers.includes('online-unavailable') ? (
            <Text style={styles.warning} accessibilityRole="alert">
              {t('web.checkout.onlineUnavailable', { method: t(`order.${paymentMethod}`) })}
            </Text>
          ) : null}
        </Card>

        <Card>
          <CardTitle title={t('web.checkout.summaryTitle')} />
          {addressId === null ? (
            <InfoBanner message={t('mobile.chooseAddressFirst')} />
          ) : quoteState.status === 'error' && quote === null ? (
            <>
              <Text style={styles.note}>{t('web.checkout.quoteError')}</Text>
              <SecondaryButton
                label={t('common.retry')}
                onPress={() => setQuoteState({ status: 'idle' })}
              />
            </>
          ) : quote === null ? (
            <Text style={styles.note}>{t('web.checkout.quoteLoading')}</Text>
          ) : (
            <>
              {quoteState.status === 'loading' ? (
                <Text style={styles.note}>{t('web.checkout.quoteLoading')}</Text>
              ) : null}
              <QuoteSummary quote={quote} />
              {quote.distanceM !== null ? (
                <Text style={styles.note}>
                  {t('web.checkout.distance', {
                    value: formatDistanceValue(quote.distanceM, locale, t),
                  })}
                </Text>
              ) : null}
              {quote.minOrderAmount !== null ? (
                <Text style={styles.note}>
                  {quote.minOrderMet
                    ? t('web.checkout.minOrderMet')
                    : t('web.checkout.minOrder', {
                        amount: formatCardMoney(quote.minOrderAmount, locale),
                      })}
                </Text>
              ) : null}
              {(() => {
                const gap = minOrderShortfall(quote);
                return gap !== null ? (
                  <Text style={styles.warning}>
                    {t('web.checkout.minOrderShort', { amount: formatCardMoney(gap, locale) })}
                  </Text>
                ) : null;
              })()}
              {(() => {
                const gap = freeDeliveryShortfall(quote);
                return gap !== null ? (
                  <Text style={styles.note}>
                    {t('web.checkout.freeAboveHint', { amount: formatCardMoney(gap, locale) })}
                  </Text>
                ) : null;
              })()}
              {quote.verdicts.length > 0 ? (
                <View style={styles.block}>
                  <Text style={styles.blockTitle}>{t('web.checkout.verdictsTitle')}</Text>
                  {quote.verdicts.map((verdict) => (
                    <Text key={verdict} style={styles.warning} accessibilityRole="alert">
                      {translateError(verdict, locale)}
                    </Text>
                  ))}
                </View>
              ) : null}
            </>
          )}

          {pricePending ? (
            <View style={styles.block}>
              <Text style={styles.blockTitle}>{t('web.cart.priceChangedTitle')}</Text>
              <Text style={styles.note}>{t('web.cart.priceChangedDescription')}</Text>
              <SecondaryButton
                label={t('web.cart.acceptPrices')}
                onPress={() => acknowledgePrices(cart)}
              />
            </View>
          ) : null}

          {pendingForStore > 0 && checkoutDraft === null ? (
            <Text style={styles.note}>{t('mobile.checkoutPendingCartSync')}</Text>
          ) : null}
          <SecondaryButton
            label={t('web.checkout.backToCart')}
            onPress={() => router.push('/(customer)/(tabs)/cart' as Href)}
          />
        </Card>
        {checkoutDraft === null ? (
          <View style={styles.placeBlock}>
            {placeError !== null && placeError.code === 'PAYMENT_METHOD_UNAVAILABLE' ? (
              <ErrorBanner message={placeError.message} />
            ) : null}
            <PrimaryButton
              label={
                esewaRedirecting
                  ? t('web.payments.redirecting', { method: t('order.esewa') })
                  : placing
                    ? t('web.checkout.placing')
                    : offline
                      ? t('mobile.checkoutSaveOffline')
                      : freshQuote?.total != null
                        ? `${t('web.checkout.placeTotal', {
                            total: formatCardMoney(freshQuote.total, locale),
                          })} →`
                        : t('web.checkout.placeOrder')
              }
              onPress={() => void place()}
              disabled={
                pendingForStore > 0 ||
                (offline ? !queueableBlockers(blockers) : blockers.length > 0)
              }
              busy={placing}
            />
            <View style={styles.promiseRow}>
              <View style={styles.promiseCheck}>
                <CheckIcon color={theme.onPrimary} size={12} />
              </View>
              <Text style={styles.promiseText}>{t('web.home.trustFresh')}</Text>
            </View>
          </View>
        ) : null}
      </ScrollView>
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
  pageTitle: { fontSize: 26, fontWeight: '800', color: theme.ink, letterSpacing: -0.4 },
  cardHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  changeButton: { minHeight: 40, justifyContent: 'center', paddingHorizontal: 6 },
  changeText: { fontSize: 15, fontWeight: '600', color: theme.freshText },
  sameDayPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    alignSelf: 'flex-start',
    backgroundColor: '#F1EFE6',
    borderRadius: 8,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  sameDayText: { fontSize: 13.5, fontWeight: '600', color: theme.ink },
  placeBlock: { gap: 14, marginTop: 2 },
  promiseRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    borderTopWidth: 1,
    borderTopColor: theme.hairline,
    paddingTop: 14,
  },
  promiseCheck: {
    width: 21,
    height: 21,
    borderRadius: 13,
    backgroundColor: theme.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  promiseText: { flex: 1, fontSize: 14, lineHeight: 20, color: theme.ink },
  note: { fontSize: 14, lineHeight: 20, color: theme.muted },
  warning: { fontSize: 14, lineHeight: 20, color: theme.danger },
  block: { gap: 8 },
  blockTitle: { fontSize: 16, fontWeight: '700', color: theme.ink },
  comingSoonBlock: {},
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    minHeight: 48,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 999,
    backgroundColor: theme.card,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  chipSelected: { backgroundColor: theme.primary, borderColor: theme.primary },
  chipPressed: { opacity: 0.85 },
  chipText: { fontSize: 15, fontWeight: '600', color: theme.ink },
  chipTextSelected: { color: theme.onPrimary },
});
