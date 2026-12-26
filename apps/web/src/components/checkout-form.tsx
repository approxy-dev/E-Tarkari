'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { localizeDigits } from '@etarkari/shared/i18n';
import { getApiClient } from '../lib/api';
import { moneyShortfall, nonEmptyCarts, priceChangePending, selectCart } from '../lib/cart';
import { localizedName } from '../lib/catalog';
import {
  CHECKOUT_ATTEMPT_KEY,
  addressSummary,
  attemptFor,
  defaultPaymentMethod,
  displayedQuote,
  judgeSchedule,
  linesFingerprint,
  mintIdempotencyKey,
  normalizeOfferCode,
  orderFingerprint,
  parseAttempt,
  placeBlockers,
  quoteInputsKey,
  rotateAttempt,
  serializeAttempt,
  type Address,
  type AppConfig,
  type PaymentMethod,
  type QuoteInputs,
  type QuoteState,
} from '../lib/checkout';
import { rememberPlacement } from '../lib/confirmation';
import {
  onlineMethodEnabled,
  onlineMethodSelectable,
  placeEsewaCheckout,
} from '../lib/online-payment';
import { initiateAndHandOff } from './online-payment-panel';
import { formatCardMoney, formatDistanceValue } from '../lib/discovery';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import { localePath } from '../lib/i18n';
import { AddressForm } from './address-form';
import { CheckoutSteps } from './checkout-steps';
import { useCart } from './cart-provider';
import { CartLines, PriceChangeBanner } from './cart-lines';
import { CartStoreSwitcher } from './cart-drawer';
import { EmptyState, primaryButtonClass, secondaryButtonClass } from './discovery-states';
import { useI18n } from './i18n-provider';
import { useToast } from './toast-provider';

/**
 * Checkout (T8.05): one store cart, an address from the book (or
 * created inline with a pin), optional schedule and offer code, a
 * server quote refreshed (debounced) whenever its inputs change,
 * COD/wallet/eSewa payment (eSewa selectable like COD: when it
 * is configured, placement initiates the payment and hands off
 * to the eSewa form, leaving the order pending until the
 * provider return is verified server-side; when it is not
 * configured yet, placing answers with the not-configured
 * message, creates no order and keeps the cart. Khalti stays
 * selectable only while public config enables it, T11.06), and
 * idempotent placement.
 *
 * Safety shape (see `lib/checkout`): placing requires a *fresh*
 * quote for the exact inputs, accepted price changes, and no
 * blockers; the idempotency key is bound to the order fingerprint
 * and kept in sessionStorage so a retry after a lost response —
 * or a refresh mid-checkout — replays instead of double-ordering.
 * The delivery code from the 201 response is handed to the
 * confirmation page in memory only, never persisted.
 */
export function CheckoutForm({ initialStoreId }: { initialStoreId: string | null }) {
  const { locale, t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const {
    status: cartStatus,
    carts,
    error: cartError,
    refresh: refreshCarts,
    selectedStoreId,
    selectStore,
    acknowledgedPrices,
  } = useCart();

  const [addresses, setAddresses] = useState<Address[] | null>(null);
  const [addressesError, setAddressesError] = useState<RenderedApiError | null>(null);
  const [addressId, setAddressId] = useState<string | null>(null);
  const [showAddressForm, setShowAddressForm] = useState(false);
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [configError, setConfigError] = useState<RenderedApiError | null>(null);
  const [walletBalance, setWalletBalance] = useState<string | null>(null);
  const [walletError, setWalletError] = useState<RenderedApiError | null>(null);
  const [offerInput, setOfferInput] = useState('');
  const [appliedCode, setAppliedCode] = useState<string | null>(null);
  const [scheduleMode, setScheduleMode] = useState<'asap' | 'later'>('asap');
  const [scheduleValue, setScheduleValue] = useState('');
  const [instructions, setInstructions] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cod');
  const [paymentTouched, setPaymentTouched] = useState(false);
  const [quoteState, setQuoteState] = useState<QuoteState>({ status: 'idle' });
  const [placing, setPlacing] = useState(false);
  const [esewaRedirecting, setEsewaRedirecting] = useState(false);
  const [placeError, setPlaceError] = useState<RenderedApiError | null>(null);
  const placingRef = useRef(false);
  const attemptRef = useRef(parseAttempt(null));

  const usable = nonEmptyCarts(carts);
  const cart = selectCart(carts, selectedStoreId ?? initialStoreId);
  const schedule = judgeSchedule(scheduleMode, scheduleValue, new Date());

  const loadAddresses = useCallback(async () => {
    try {
      const list = await getApiClient().operations.listAddresses();
      setAddresses(list);
      setAddressesError(null);
      setAddressId((current) =>
        current !== null && list.some((address) => address.id === current)
          ? current
          : (list.find((address) => address.isDefault)?.id ?? list[0]?.id ?? null),
      );
      if (list.length === 0) setShowAddressForm(true);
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
    if (initialStoreId) selectStore(initialStoreId);
    try {
      attemptRef.current = parseAttempt(window.sessionStorage.getItem(CHECKOUT_ATTEMPT_KEY));
    } catch {
      attemptRef.current = null;
    }
    void refreshCarts();
    void loadAddresses();
    void loadConfig();
    void loadWallet();
    // Mount-only bootstrap; the loaders are stable callbacks.
  }, []);

  const quoteInputs: QuoteInputs | null = useMemo(() => {
    if (cart === null || cart.cart === null || !schedule.ok) return null;
    return {
      storeId: cart.storeId,
      cartId: cart.cart.id,
      linesFingerprint: linesFingerprint(cart),
      addressId,
      offerCode: appliedCode,
      scheduledFor: schedule.scheduledFor,
    };
  }, [cart, addressId, appliedCode, schedule]);

  const quoteKey = quoteInputs === null ? null : quoteInputsKey(quoteInputs);

  useEffect(() => {
    if (quoteInputs === null || quoteKey === null || quoteInputs.addressId === null) return;
    if (quoteState.status === 'ready' && quoteState.key === quoteKey) return;
    const inputs = { ...quoteInputs, addressId: quoteInputs.addressId };
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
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
          signal: controller.signal,
        })
        .then((quote) => setQuoteState({ status: 'ready', key: quoteKey, quote }))
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          setQuoteState((current) => ({
            status: 'error',
            key: quoteKey,
            previous: displayedQuote(current),
          }));
          toast.pushError(error);
        });
    }, 400);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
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

  const place = async () => {
    if (placingRef.current || cart === null || cart.cart === null || addressId === null) return;
    if (paymentMethod === 'esewa' && config !== null && !config.esewaEnabled) {
      // eSewa is selectable before it is configured: placing
      // creates no order, keeps the cart exactly as it is, and
      // says plainly to choose COD instead.
      setPlaceError({
        code: 'PAYMENT_METHOD_UNAVAILABLE',
        message: t('web.checkout.esewaNotConfigured'),
        status: null,
        requestId: null,
        fields: [],
      });
      return;
    }
    if (!schedule.ok || blockers.length > 0) return;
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
      scheduledFor: schedule.scheduledFor,
      deliveryInstructions: instructions,
    });
    const mint = () => mintIdempotencyKey(() => window.crypto.randomUUID());
    let attempt = attemptFor(attemptRef.current, fingerprint, mint);
    attemptRef.current = attempt;
    try {
      window.sessionStorage.setItem(CHECKOUT_ATTEMPT_KEY, serializeAttempt(attempt));
    } catch {
      // Private mode: the in-memory attempt still covers retries
      // on this page; only refresh-recovery is lost.
    }
    const placeOrder = async () => {
      const order = await getApiClient().operations.placeOrder({
        headers: { 'Idempotency-Key': attempt.key },
        body: {
          storeId: cart.storeId,
          cartId: cart.cart.id,
          addressId,
          paymentMethod,
          ...(appliedCode ? { offerCode: appliedCode } : {}),
          ...(schedule.scheduledFor ? { scheduledFor: schedule.scheduledFor } : {}),
          ...(instructions.trim() !== '' ? { deliveryInstructions: instructions.trim() } : {}),
        },
      });
      attemptRef.current = null;
      try {
        window.sessionStorage.removeItem(CHECKOUT_ATTEMPT_KEY);
      } catch {
        // Nothing to clean up if storage is unavailable.
      }
      rememberPlacement(order);
      await refreshCarts();
      return order;
    };
    try {
      if (paymentMethod === 'esewa') {
        // Configured eSewa: place, then initiate and POST the
        // signed provider form. The order/payment stay pending
        // until the provider return is verified server-side —
        // nothing here marks it paid. If initiation fails, the
        // unpaid order's confirmation page offers the retry.
        const result = await placeEsewaCheckout({
          config,
          placeOrder,
          initiatePayment: async (order) => {
            setEsewaRedirecting(true);
            return initiateAndHandOff({
              kind: 'order',
              orderId: order.id,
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
            requestId: null,
            fields: [],
          });
          return;
        }
        if (result.kind === 'initiation-failed') {
          setEsewaRedirecting(false);
          router.push(localePath(locale, `/checkout/confirmation/${result.order.id}`));
        }
        // Pending: the browser is leaving for eSewa; keep the
        // redirecting state so the button cannot race it.
        return;
      }
      const order = await placeOrder();
      router.push(localePath(locale, `/checkout/confirmation/${order.id}`));
    } catch (error) {
      if (paymentMethod === 'esewa' && renderApiError(error, locale).code === 'NOT_IMPLEMENTED') {
        // Config went stale (eSewa disabled after page load) and
        // the API refused placement with 501: no order was
        // created, the cart is kept, say so plainly.
        setPlaceError({
          code: 'PAYMENT_METHOD_UNAVAILABLE',
          message: t('web.checkout.esewaNotConfigured'),
          status: null,
          requestId: null,
          fields: [],
        });
        void loadConfig();
        return;
      }
      const rendered = renderApiError(error, locale);
      setPlaceError(rendered);
      toast.pushError(error);
      if (rendered.code === 'IDEMPOTENCY_CONFLICT') {
        // The key already placed a different order; only a fresh
        // key can place this one.
        attempt = rotateAttempt(fingerprint, mint);
        attemptRef.current = attempt;
        try {
          window.sessionStorage.setItem(CHECKOUT_ATTEMPT_KEY, serializeAttempt(attempt));
        } catch {
          // In-memory attempt still applies.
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
      await refreshCarts();
      setQuoteState({ status: 'idle' });
    } finally {
      placingRef.current = false;
      setPlacing(false);
    }
  };

  if (cartStatus === 'loading' || cartStatus === 'idle') {
    return (
      <div className="mx-auto max-w-4xl px-4 py-12" role="status">
        <p className="text-ink-muted">{t('web.checkout.loading')}</p>
      </div>
    );
  }
  if (cartStatus === 'error' && cartError !== null) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-12">
        <div role="alert" className="rounded-xl border border-line bg-surface p-6 text-center">
          <p className="font-medium text-ink">{t('web.cart.errorTitle')}</p>
          <p className="mt-1 text-sm text-ink-muted">{cartError.message}</p>
          <button
            type="button"
            onClick={() => void refreshCarts()}
            className={`${secondaryButtonClass} mt-4`}
          >
            {t('common.retry')}
          </button>
        </div>
      </div>
    );
  }
  if (cart === null) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-12">
        <EmptyState
          title={t('web.checkout.emptyTitle')}
          description={t('web.checkout.emptyDescription')}
        >
          <Link
            href={localePath(locale, '/stores')}
            className={`${primaryButtonClass} mt-4 inline-block`}
          >
            {t('web.stores.browseAllStores')}
          </Link>
        </EmptyState>
      </div>
    );
  }

  const sectionClass = 'rounded-[18px] border border-line bg-surface p-4 shadow-card sm:p-6';
  const headingClass = 'text-lg font-bold tracking-tight text-ink';
  const walletShort =
    quote?.total != null && walletBalance !== null
      ? moneyShortfall(quote.total, walletBalance)
      : null;

  return (
    <div className="mx-auto max-w-6xl px-3 py-6 sm:px-4 sm:py-8">
      <h1 className="text-[26px] font-bold tracking-tight text-ink sm:text-[32px]">
        {t('web.checkout.title')}
      </h1>
      <Link
        href={localePath(locale, '/cart')}
        className="mt-2 inline-flex min-h-11 items-center py-2 font-medium text-brand-800 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
      >
        {t('web.checkout.backToCart')}
      </Link>
      <div className="mt-3">
        <CheckoutSteps current={2} />
      </div>

      {config?.maintenance ? (
        <div role="alert" className="mt-6 rounded-xl border border-amber-300 bg-amber-50 p-4">
          <p className="font-semibold text-amber-900">{t('web.checkout.maintenanceTitle')}</p>
          <p className="mt-1 text-sm text-amber-900">{t('web.checkout.maintenanceDescription')}</p>
        </div>
      ) : null}
      {configError !== null ? (
        <div role="alert" className="mt-6 rounded-xl border border-line bg-surface p-4">
          <p className="font-medium text-ink">{t('web.checkout.configError')}</p>
          <p className="mt-1 text-sm text-ink-muted">{configError.message}</p>
          <button
            type="button"
            onClick={() => void loadConfig()}
            className={`${secondaryButtonClass} mt-3`}
          >
            {t('common.retry')}
          </button>
        </div>
      ) : null}

      <div className="mt-6 flex flex-col gap-6 lg:grid lg:grid-cols-[minmax(0,1fr)_24rem] lg:items-start">
        <section aria-labelledby="checkout-store" className={sectionClass}>
          <h2 id="checkout-store" className={headingClass}>
            {t('web.checkout.storeTitle')}
          </h2>
          {usable.length > 1 ? (
            <p className="mt-1 text-sm text-ink-muted">{t('web.checkout.chooseStore')}</p>
          ) : null}
          <div className="mt-3">
            <CartStoreSwitcher
              carts={usable}
              selectedStoreId={cart.storeId}
              onSelect={selectStore}
            />
          </div>
          <p className="mt-3 font-semibold text-ink">
            {localizedName(cart.store.nameEn, cart.store.nameNe, locale)}
            <span className="ml-2 text-sm font-medium text-ink-muted">
              {cart.store.openNow ? t('web.stores.openNow') : t('web.stores.closedNow')}
            </span>
          </p>
          {cart.store.status !== 'approved' ? (
            <p role="alert" className="mt-2 rounded-lg bg-red-50 p-3 text-sm text-danger-700">
              {t('web.cart.storeUnavailable')}
            </p>
          ) : null}
          <div className="mt-3">
            <PriceChangeBanner cart={cart} />
          </div>
          <CartLines cart={cart} readOnly />
        </section>

        <section aria-labelledby="checkout-address" className={sectionClass}>
          <h2 id="checkout-address" className={headingClass}>
            {t('web.checkout.addressTitle')}
          </h2>
          {addressesError !== null ? (
            <div role="alert" className="mt-3">
              <p className="font-medium text-ink">{t('web.checkout.addressesError')}</p>
              <p className="mt-1 text-sm text-ink-muted">{addressesError.message}</p>
              <button
                type="button"
                onClick={() => void loadAddresses()}
                className={`${secondaryButtonClass} mt-3`}
              >
                {t('common.retry')}
              </button>
            </div>
          ) : addresses === null ? (
            <p role="status" className="mt-3 text-ink-muted">
              {t('common.loading')}
            </p>
          ) : (
            <>
              {addresses.length > 0 ? (
                <fieldset className="mt-3">
                  <legend className="text-sm font-medium text-ink">
                    {t('web.checkout.chooseAddress')}
                  </legend>
                  <div className="mt-2 space-y-2">
                    {addresses.map((address) => (
                      <label
                        key={address.id}
                        className={`flex min-h-11 cursor-pointer gap-3 rounded-[18px] border p-4 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand-700 ${
                          addressId === address.id
                            ? 'border-brand-600 bg-brand-50 ring-1 ring-brand-600'
                            : 'border-line bg-surface hover:bg-brand-50'
                        }`}
                      >
                        <input
                          type="radio"
                          name="checkout-address"
                          value={address.id}
                          checked={addressId === address.id}
                          onChange={() => setAddressId(address.id)}
                          className="mt-0.5 h-5 w-5 shrink-0 accent-[#0B5D2E]"
                        />
                        <span>
                          <span className="font-bold text-ink">
                            {address.label ?? t('web.checkout.addressTitle')}
                            {address.isDefault ? (
                              <span className="ml-2 rounded-full bg-brand-100 px-2 py-0.5 text-xs font-medium text-brand-900">
                                {t('web.checkout.defaultAddress')}
                              </span>
                            ) : null}
                          </span>
                          <span className="block text-sm text-ink-muted">
                            {addressSummary(address)}
                          </span>
                          {address.landmark ? (
                            <span className="block text-sm text-ink-muted">{address.landmark}</span>
                          ) : null}
                          {address.recipientPhone ? (
                            <span className="block text-sm text-ink-muted">
                              {localizeDigits(address.recipientPhone, locale === 'ne')}
                            </span>
                          ) : null}
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              ) : null}
              {showAddressForm ? (
                <div className="mt-4 border-t border-line pt-4">
                  <h3 className="mb-3 font-semibold text-ink">
                    {t('web.checkout.newAddressTitle')}
                  </h3>
                  <AddressForm
                    onSaved={(address) => {
                      setAddresses((current) => [address, ...(current ?? [])]);
                      setAddressId(address.id);
                      setShowAddressForm(false);
                    }}
                  />
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowAddressForm(true)}
                  className={`${secondaryButtonClass} mt-4`}
                >
                  {t('web.checkout.addAddress')}
                </button>
              )}
            </>
          )}
          <div className="mt-5">
            <label htmlFor="checkout-instructions" className="block text-sm font-medium text-ink">
              {t('web.checkout.instructions')}{' '}
              <span className="font-normal text-ink-muted">({t('common.optional')})</span>
            </label>
            <textarea
              id="checkout-instructions"
              rows={2}
              maxLength={500}
              value={instructions}
              placeholder={t('web.checkout.instructionsPlaceholder')}
              aria-describedby="checkout-instructions-count"
              onChange={(event) => setInstructions(event.target.value)}
              className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-base text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            />
            <p id="checkout-instructions-count" className="mt-1 text-xs text-ink-muted">
              {t('web.checkout.instructionsCount', {
                count: localizeDigits(String(instructions.length), locale === 'ne'),
              })}
            </p>
          </div>
        </section>

        <section aria-labelledby="checkout-schedule" className={sectionClass}>
          <h2 id="checkout-schedule" className={headingClass}>
            {t('web.checkout.scheduleTitle')}
          </h2>
          <div className="mt-3 space-y-2">
            {[
              { mode: 'asap' as const, label: t('web.checkout.scheduleAsap') },
              { mode: 'later' as const, label: t('web.checkout.scheduleLater') },
            ].map((option) => (
              <label
                key={option.mode}
                className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-2 text-ink hover:bg-brand-50"
              >
                <input
                  type="radio"
                  name="checkout-schedule"
                  checked={scheduleMode === option.mode}
                  onChange={() => setScheduleMode(option.mode)}
                  className="h-5 w-5 shrink-0 accent-brand-700"
                />
                {option.label}
              </label>
            ))}
          </div>
          {scheduleMode === 'later' ? (
            <div className="mt-3">
              <label
                htmlFor="checkout-scheduled-for"
                className="block text-sm font-medium text-ink"
              >
                {t('web.checkout.scheduleLabel')}
              </label>
              <input
                id="checkout-scheduled-for"
                type="datetime-local"
                value={scheduleValue}
                aria-invalid={!schedule.ok}
                aria-describedby="checkout-schedule-hint"
                onChange={(event) => setScheduleValue(event.target.value)}
                className="mt-1 rounded-lg border border-line bg-surface px-3 py-2 text-base text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
              />
              <p id="checkout-schedule-hint" className="mt-1 text-sm text-ink-muted">
                {t('web.checkout.scheduleHint')}
              </p>
              {!schedule.ok ? (
                <p role="alert" className="mt-1 text-sm text-danger-700">
                  {t(
                    schedule.reason === 'too-soon'
                      ? 'web.checkout.scheduleTooSoon'
                      : schedule.reason === 'too-far'
                        ? 'web.checkout.scheduleTooFar'
                        : 'web.checkout.scheduleInvalid',
                  )}
                </p>
              ) : null}
            </div>
          ) : null}
        </section>

        <section aria-labelledby="checkout-offer" className={sectionClass}>
          <h2 id="checkout-offer" className={headingClass}>
            {t('web.checkout.offerTitle')}
          </h2>
          {appliedCode === null ? (
            <form
              className="mt-3 flex flex-wrap gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                setAppliedCode(normalizeOfferCode(offerInput));
              }}
            >
              <div className="min-w-48 flex-1">
                <label htmlFor="checkout-offer-code" className="sr-only">
                  {t('web.checkout.offerCodeLabel')}
                </label>
                <input
                  id="checkout-offer-code"
                  type="text"
                  value={offerInput}
                  placeholder={t('web.checkout.offerCodePlaceholder')}
                  autoComplete="off"
                  onChange={(event) => setOfferInput(event.target.value)}
                  className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-base uppercase text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
                />
              </div>
              <button
                type="submit"
                disabled={normalizeOfferCode(offerInput) === null}
                className={secondaryButtonClass}
              >
                {t('web.checkout.applyOffer')}
              </button>
            </form>
          ) : (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <span className="rounded-lg bg-brand-50 px-3 py-2 font-semibold text-brand-900">
                {appliedCode}
              </span>
              <button
                type="button"
                onClick={() => {
                  setAppliedCode(null);
                  setOfferInput('');
                }}
                className="inline-flex min-h-11 items-center rounded-md px-2 py-1 text-sm font-medium text-danger-700 hover:bg-red-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
              >
                {t('web.checkout.removeOffer')}
              </button>
            </div>
          )}
          {quote?.offer ? (
            quote.offer.applied ? (
              <p className="mt-2 text-sm font-medium text-brand-800" aria-live="polite">
                {quote.offer.code
                  ? t('web.checkout.offerApplied', { code: quote.offer.code })
                  : t('web.checkout.offerAutoApplied')}
                {quote.offer.titleEn
                  ? ` ${localizedName(quote.offer.titleEn, quote.offer.titleNe ?? quote.offer.titleEn, locale)}`
                  : ''}
              </p>
            ) : (
              <p role="alert" className="mt-2 text-sm text-danger-700">
                {t('web.checkout.offerRejected', {
                  reason: t(`errors.${quote.offer.rejectionCode ?? 'COUPON_INVALID'}`),
                })}
              </p>
            )
          ) : null}
        </section>

        <section aria-labelledby="checkout-payment" className={sectionClass}>
          <h2 id="checkout-payment" className={headingClass}>
            {t('web.checkout.paymentTitle')}
          </h2>
          <div className="mt-3 space-y-2">
            <label
              className={`flex min-h-11 gap-3 rounded-[18px] border p-4 ${
                config !== null && !config.codEnabled
                  ? 'cursor-not-allowed border-line opacity-60'
                  : 'cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand-700 ' +
                    (paymentMethod === 'cod'
                      ? 'border-brand-600 bg-brand-50 ring-1 ring-brand-600'
                      : 'border-line hover:bg-brand-50')
              }`}
            >
              <input
                type="radio"
                name="checkout-payment"
                checked={paymentMethod === 'cod'}
                disabled={config !== null && !config.codEnabled}
                onChange={() => {
                  setPaymentMethod('cod');
                  setPaymentTouched(true);
                  setPlaceError(null);
                }}
                className="mt-0.5 h-5 w-5 shrink-0 accent-[#0B5D2E]"
              />
              <span>
                <span className="font-bold text-ink">{t('order.cod')}</span>
                <span className="block text-sm text-ink-muted">
                  {config !== null && !config.codEnabled
                    ? t('web.checkout.codUnavailable')
                    : t('web.checkout.codHint')}
                </span>
              </span>
            </label>
            <label
              className={`flex min-h-11 cursor-pointer gap-3 rounded-[18px] border p-4 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand-700 ${
                paymentMethod === 'wallet'
                  ? 'border-brand-600 bg-brand-50 ring-1 ring-brand-600'
                  : 'border-line hover:bg-brand-50'
              }`}
            >
              <input
                type="radio"
                name="checkout-payment"
                checked={paymentMethod === 'wallet'}
                onChange={() => {
                  setPaymentMethod('wallet');
                  setPaymentTouched(true);
                  setPlaceError(null);
                }}
                className="mt-0.5 h-5 w-5 shrink-0 accent-[#0B5D2E]"
              />
              <span>
                <span className="font-bold text-ink">{t('order.wallet')}</span>
                <span className="block text-sm text-ink-muted">
                  {walletBalance !== null
                    ? `${t('web.checkout.walletBalance', { amount: formatCardMoney(walletBalance, locale) })} · ${t('web.checkout.walletHint')}`
                    : t('web.checkout.walletHint')}
                </span>
                {walletShort !== null && walletShort !== '0.00' ? (
                  <span className="block text-sm font-medium text-danger-700">
                    {t('web.checkout.walletInsufficient', {
                      amount: formatCardMoney(walletShort, locale),
                    })}
                  </span>
                ) : null}
                {walletError !== null ? (
                  <span className="block text-sm text-danger-700">
                    {t('web.checkout.walletError')} {walletError.message}
                  </span>
                ) : null}
              </span>
            </label>
            {(['esewa', 'khalti'] as const).map((method) => {
              const enabled = onlineMethodEnabled(config, method);
              const selectable = onlineMethodSelectable(config, method);
              return (
                <label
                  key={method}
                  className={`flex min-h-11 gap-3 rounded-[18px] border p-4 ${
                    selectable
                      ? 'cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand-700 ' +
                        (paymentMethod === method
                          ? 'border-brand-600 bg-brand-50 ring-1 ring-brand-600'
                          : 'border-line hover:bg-brand-50')
                      : 'cursor-not-allowed border-line opacity-60'
                  }`}
                >
                  <input
                    type="radio"
                    name="checkout-payment"
                    checked={paymentMethod === method}
                    disabled={!selectable}
                    onChange={() => {
                      setPaymentMethod(method);
                      setPaymentTouched(true);
                      setPlaceError(null);
                    }}
                    className="mt-0.5 h-5 w-5 shrink-0 accent-[#0B5D2E]"
                  />
                  <span>
                    <span className="flex flex-wrap items-center gap-2 font-bold text-ink">
                      {t(`order.${method}`)}
                      {!enabled && method === 'khalti' ? (
                        <span className="rounded-full border border-line bg-surface px-2 py-0.5 text-xs font-semibold text-ink-muted">
                          {t('web.checkout.comingSoon')}
                        </span>
                      ) : null}
                    </span>
                    <span className="block text-sm text-ink-muted">
                      {enabled
                        ? t('web.checkout.onlineHint', { method: t(`order.${method}`) })
                        : method === 'esewa'
                          ? t('web.checkout.esewaNotConfiguredHint')
                          : t('web.checkout.comingSoon')}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
          {walletError !== null ? (
            <button
              type="button"
              onClick={() => void loadWallet()}
              className={`${secondaryButtonClass} mt-3`}
            >
              {t('common.retry')}
            </button>
          ) : null}
        </section>

        <section
          aria-labelledby="checkout-summary"
          className={`${sectionClass} lg:sticky lg:top-24 lg:col-start-2 lg:row-span-6 lg:row-start-1`}
        >
          <h2 id="checkout-summary" className={headingClass}>
            {t('web.checkout.summaryTitle')}
          </h2>
          {addressId === null ? (
            <p className="mt-3 text-sm text-ink-muted">{t('web.checkout.chooseAddress')}</p>
          ) : quoteState.status === 'error' && quote === null ? (
            <div role="alert" className="mt-3">
              <p className="font-medium text-ink">{t('web.checkout.quoteError')}</p>
              <button
                type="button"
                onClick={() => setQuoteState({ status: 'idle' })}
                className={`${secondaryButtonClass} mt-3`}
              >
                {t('common.retry')}
              </button>
            </div>
          ) : quote === null ? (
            <p role="status" className="mt-3 text-ink-muted">
              {t('web.checkout.quoteLoading')}
            </p>
          ) : (
            <div aria-live="polite">
              {quoteState.status === 'loading' ? (
                <p role="status" className="mt-2 text-sm text-ink-muted">
                  {t('web.checkout.quoteLoading')}
                </p>
              ) : null}
              <dl className="mt-3 space-y-2 text-ink">
                <div className="flex justify-between">
                  <dt>{t('order.subtotal')}</dt>
                  <dd>{formatCardMoney(quote.subtotal, locale)}</dd>
                </div>
                {quote.discount !== '0.00' ? (
                  <div className="flex justify-between text-brand-800">
                    <dt>{t('order.discount')}</dt>
                    <dd>−{formatCardMoney(quote.discount, locale)}</dd>
                  </div>
                ) : null}
                <div className="flex justify-between">
                  <dt>{t('order.deliveryFee')}</dt>
                  <dd>
                    {quote.deliveryFee === null
                      ? t('web.stores.noFeeTier')
                      : quote.deliveryFee === '0.00'
                        ? t('web.checkout.freeDelivery')
                        : formatCardMoney(quote.deliveryFee, locale)}
                  </dd>
                </div>
                {quote.deliveryDiscount !== '0.00' ? (
                  <div className="flex justify-between text-brand-800">
                    <dt>{t('web.checkout.deliveryDiscount')}</dt>
                    <dd>−{formatCardMoney(quote.deliveryDiscount, locale)}</dd>
                  </div>
                ) : null}
                {quote.packagingFee !== '0.00' ? (
                  <div className="flex justify-between">
                    <dt>{t('order.packaging')}</dt>
                    <dd>{formatCardMoney(quote.packagingFee, locale)}</dd>
                  </div>
                ) : null}
                {quote.taxTotal !== '0.00' ? (
                  <div className="flex justify-between">
                    <dt>{t('order.tax')}</dt>
                    <dd>{formatCardMoney(quote.taxTotal, locale)}</dd>
                  </div>
                ) : null}
                <div className="flex justify-between border-t border-line pt-3 text-lg font-bold">
                  <dt>{t('order.total')}</dt>
                  <dd className="tabular-nums text-accent-700">
                    {quote.total === null ? '—' : formatCardMoney(quote.total, locale)}
                  </dd>
                </div>
              </dl>
              <div className="mt-3 space-y-1 text-sm text-ink-muted">
                {quote.distanceM !== null ? (
                  <p>
                    {t('web.checkout.distance', {
                      value: formatDistanceValue(quote.distanceM, locale, t),
                    })}
                  </p>
                ) : null}
                {quote.minOrderAmount !== null && Number(quote.minOrderAmount) > 0 ? (
                  quote.minOrderMet ? (
                    <p>
                      {t('web.checkout.minOrder', {
                        amount: formatCardMoney(quote.minOrderAmount, locale),
                      })}{' '}
                      {t('web.checkout.minOrderMet')}
                    </p>
                  ) : (
                    <p className="font-medium text-danger-700">
                      {t('web.checkout.minOrderShort', {
                        amount: formatCardMoney(
                          moneyShortfall(quote.minOrderAmount, quote.subtotal) ??
                            quote.minOrderAmount,
                          locale,
                        ),
                      })}
                    </p>
                  )
                ) : null}
                {quote.freeDeliveryAbove !== null &&
                quote.deliveryFee !== null &&
                quote.deliveryFee !== '0.00' &&
                moneyShortfall(quote.freeDeliveryAbove, quote.subtotal) !== '0.00' ? (
                  <p>
                    {t('web.checkout.freeAboveHint', {
                      amount: formatCardMoney(
                        moneyShortfall(quote.freeDeliveryAbove, quote.subtotal) ??
                          quote.freeDeliveryAbove,
                        locale,
                      ),
                    })}
                  </p>
                ) : null}
              </div>
              {quote.verdicts.length > 0 ? (
                <div role="alert" className="mt-4 rounded-lg bg-red-50 p-3">
                  <p className="font-semibold text-danger-700">{t('web.checkout.verdictsTitle')}</p>
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-danger-700">
                    {quote.verdicts.map((verdict) => (
                      <li key={verdict}>{t(`errors.${verdict}`)}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          )}

          {placeError !== null ? (
            <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-danger-700">
              {placeError.message}
              {placeError.requestId !== null
                ? ` ${t('web.error.reference', { requestId: placeError.requestId })}`
                : ''}
            </p>
          ) : null}

          <button
            type="button"
            disabled={placing || esewaRedirecting || blockers.length > 0}
            aria-describedby={blockers.length > 0 ? 'checkout-blockers' : undefined}
            onClick={() => void place()}
            className={`${primaryButtonClass} mt-5 min-h-12 w-full text-[15px]`}
          >
            {esewaRedirecting
              ? t('web.payments.redirecting', { method: t('order.esewa') })
              : placing
                ? t('web.checkout.placing')
                : quote?.total != null
                  ? t('web.checkout.placeTotal', { total: formatCardMoney(quote.total, locale) })
                  : t('web.checkout.placeOrder')}
          </button>
          {blockers.length > 0 ? (
            <ul
              id="checkout-blockers"
              className="mt-3 list-disc space-y-1 pl-5 text-sm text-ink-muted"
            >
              {blockers
                .filter((blocker) => blocker !== 'maintenance' && blocker !== 'quote-verdicts')
                .map((blocker) => (
                  <li key={blocker}>
                    {blocker === 'config-unknown'
                      ? t('web.checkout.configError')
                      : blocker === 'no-address'
                        ? t('web.checkout.chooseAddress')
                        : blocker === 'quote-not-fresh'
                          ? t('web.checkout.quoteLoading')
                          : blocker === 'price-changed'
                            ? t('web.cart.priceChangedTitle')
                            : blocker === 'cod-unavailable'
                              ? t('web.checkout.codUnavailable')
                              : blocker === 'online-unavailable'
                                ? t('web.checkout.onlineUnavailable', {
                                    method: t(`order.${paymentMethod}`),
                                  })
                                : blocker === 'wallet-insufficient'
                                  ? t('web.checkout.walletInsufficient', {
                                      amount: formatCardMoney(walletShort ?? '0.00', locale),
                                    })
                                  : blocker === 'wallet-unknown'
                                    ? t('web.checkout.walletError')
                                    : t('web.checkout.scheduleHint')}
                  </li>
                ))}
            </ul>
          ) : null}
        </section>
      </div>
    </div>
  );
}
