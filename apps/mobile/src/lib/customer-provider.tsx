import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AppState, Platform } from 'react-native';
import { NOTIFICATION_POLL_MS, unreadAfterMarkRead } from './account';
import { getApiClient } from './api';
import {
  cartBadgeCount,
  mergeCartResponse,
  parseAttempt,
  priceChangeFingerprint,
  serializeAttempt,
  CHECKOUT_ATTEMPT_KEY,
  type CartListItem,
  type CartResponse,
  type CheckoutAttempt,
  type PlaceOrderResponse,
} from './checkout';
import { favoritesReducer, initialFavoritesState, type FavoritesState } from './discovery';
import { ExpoLocationProvider, loadExpoLocationModule } from './expo-location-provider';
import { ExpoPhotoPicker, loadExpoImagePickerModule } from './expo-photo-picker';
import {
  LOCATION_STORAGE_KEY,
  parseStoredLocation,
  serializeLocation,
  type ChosenLocation,
  type LocationProvider,
} from './location';
import { useConnectivity } from './connectivity-provider';
import {
  addAlreadyApplied,
  enqueueCartMutation,
  isNetworkFailure,
  parseCartQueue,
  parseCheckoutDraft,
  readCache,
  replayCartQueue,
  serializeCartQueue,
  serializeCheckoutDraft,
  CART_QUEUE_STORAGE_KEY,
  CHECKOUT_DRAFT_STORAGE_KEY,
  type CartMutation,
  type CartReplayConflict,
  type CheckoutDraft,
} from './offline';
import { useApp } from './app-provider';
import { renderApiError } from './errors';
import {
  addGuestLine,
  clearGuestStore,
  guestCarts,
  guestMergePlan,
  hydrateGuestLines,
  parseGuestCart,
  removeGuestLine,
  serializeGuestCart,
  setGuestLineQuantity,
  GUEST_CART_STORAGE_KEY,
  type GuestCartLine,
  type GuestCartSnapshot,
} from './guest-cart';
import { getPersistentStore } from './persistent-store';
import type { PhotoPicker } from './photo-picker';

/**
 * Customer-group state: the chosen location pin, favorite product
 * ids (T10.03), and the cart/checkout draft (T10.04) — the things
 * customer screens must agree on. Mounted by the (customer)
 * layout so rider/auth never pay for it. Guests (signed-out)
 * browse with a device-local guest cart (lib/guest-cart): no
 * account reads fire, favorites/orders/account ask for login at
 * their screens, and on sign-in guest lines merge into the
 * server cart (refusals surface as cart sync conflicts and stay
 * stored for the next sign-in).
 *
 * - Location: web persists in localStorage, native through the
 *   AsyncStorage persistent-store seam (location.ts). Precise
 *   coordinates are never logged.
 * - Favorites: loaded once, toggled optimistically with rollback.
 * - Carts: the full per-store list, seeded from `listCarts` and
 *   merged from each mutation's whole-cart envelope
 *   (`mergeCartResponse`); an envelope for an unknown store
 *   refetches the list. The badge is derived, never guessed.
 *   `cartsStatus`/`cartsError` let the cart tab and checkout show
 *   classified loading/error states; a failed refresh keeps the
 *   carts already on screen.
 * - Price-change acknowledgements: in memory only, by
 *   fingerprint (checkout.ts) — a fresh app start re-surfaces a
 *   moved price before placing.
 * - Checkout attempt: the idempotency key + order fingerprint,
 *   held here so it survives screen remounts and retries, and
 *   mirrored to web sessionStorage (dies with the tab, as on
 *   web); the in-process attempt covers double-taps and retries,
 *   which is where duplicates would come from.
 * - Last placement: the placed order (with its one-time delivery
 *   code) in memory only, for the confirmation screen. Never
 *   persisted, never logged; cleared when the customer leaves
 *   confirmation. An idempotent replay answers `deliveryCode:
 *   null` and confirmation says so honestly.
 * - Photo picker: the guarded-require expo-image-picker seam
 *   (photo-picker.ts); on runtimes without it, return without
 *   photos still works.
 * - Offline (T10.09): the cart list is read-cached (saved copy
 *   renders first, refresh replaces it); cart mutations made
 *   while declared offline queue in order and replay on
 *   reconnect (adds only queue when provably unsent, and replay
 *   reconciles against the recorded base quantity); the
 *   queue-and-confirm checkout draft persists with its
 *   idempotency key. Queue + draft persist through the
 *   persistent-store seam (AsyncStorage on native, localStorage
 *   on web) and are wiped on sign-out (app-provider).
 * - Unread notifications (T10.05): one count shared by the
 *   account tab badge, the hub row and the inbox, so marking
 *   read moves every badge immediately. Refresh triggers mirror
 *   web T8.07: mount, a 60s poll while foregrounded, and return
 *   to foreground — the cheap `unread-count` read, never the
 *   inbox list. Failures keep the last known count.
 */

export type CartsStatus = 'loading' | 'ready' | 'error';

interface CustomerState {
  location: ChosenLocation | null;
  setLocation: (location: ChosenLocation | null) => void;
  locationProvider: LocationProvider;
  favorites: FavoritesState;
  toggleFavorite: (productId: string) => Promise<boolean>;
  noteFavorites: (ids: readonly string[]) => void;
  carts: readonly CartListItem[];
  /** True while the shown carts are the device-local guest cart. */
  isGuest: boolean;
  cartsStatus: CartsStatus;
  cartsError: unknown;
  /** True while the shown carts are the saved copy, not a fresh read. */
  cartsFromCache: boolean;
  /** When the saved carts were fetched (offline note). */
  cartsSavedAtMs?: number;
  refreshCarts: () => Promise<void>;
  /** Merges a cart mutation envelope; refetches when the store is unknown. */
  applyCartResponse: (response: CartResponse) => void;
  cartCounts: Readonly<Record<string, number>>;
  cartTotal: number;
  addToCart: (input: {
    storeId: string;
    variantId: string;
    quantity: string;
    /** Guest snapshot (required signed-out; ignored signed-in). */
    productId?: string;
    snapshot?: GuestCartSnapshot;
  }) => Promise<'applied' | 'queued'>;
  /**
   * One cart mutation, online or queued offline (T10.09).
   * Resolves 'queued' when recorded for replay; rejects with the
   * server's refusal, or with a transport failure for an add
   * whose outcome is unknown (never queued — replay could
   * double the line; the cart resyncs instead).
   */
  mutateCart: (mutation: CartMutation) => Promise<'applied' | 'queued'>;
  pendingCartMutations: readonly CartMutation[];
  cartSyncConflicts: readonly CartReplayConflict[];
  dismissCartSyncConflicts: () => void;
  checkoutDraft: CheckoutDraft | null;
  setCheckoutDraft: (draft: CheckoutDraft | null) => void;
  acknowledgedPrices: ReadonlySet<string>;
  acknowledgePrices: (cart: CartListItem) => void;
  checkoutAttempt: CheckoutAttempt | null;
  setCheckoutAttempt: (attempt: CheckoutAttempt | null) => void;
  lastPlacement: PlaceOrderResponse | null;
  setLastPlacement: (order: PlaceOrderResponse | null) => void;
  photoPicker: PhotoPicker;
  /** Unread inbox count; null while unknown (first fetch in flight). */
  unreadCount: number | null;
  refreshUnreadCount: () => Promise<void>;
  /** Local badge adjustment after the inbox marks one/all read. */
  noteNotificationRead: (wasUnread: boolean) => void;
  noteAllNotificationsRead: () => void;
}

const CustomerContext = createContext<CustomerState | null>(null);

export function useCustomer(): CustomerState {
  const state = useContext(CustomerContext);
  if (state === null) throw new Error('useCustomer outside CustomerProvider');
  return state;
}

interface WebStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function webStorage(): WebStorage | null {
  if (Platform.OS !== 'web') return null;
  try {
    return (globalThis as { localStorage?: WebStorage }).localStorage ?? null;
  } catch {
    return null;
  }
}

/** Session storage on web (the attempt dies with the tab); null on native. */
function webSessionStorage(): WebStorage | null {
  if (Platform.OS !== 'web') return null;
  try {
    return (globalThis as { sessionStorage?: WebStorage }).sessionStorage ?? null;
  } catch {
    return null;
  }
}

export function CustomerProvider({ children }: { children: ReactNode }) {
  const { sessionStatus, locale } = useApp();
  const isGuest = sessionStatus === 'signed-out';
  const isGuestRef = useRef(isGuest);
  isGuestRef.current = isGuest;
  const [location, setLocationState] = useState<ChosenLocation | null>(() =>
    parseStoredLocation(webStorage()?.getItem(LOCATION_STORAGE_KEY) ?? null),
  );
  const [favorites, dispatchFavorites] = useReducer(favoritesReducer, initialFavoritesState);
  const { offline, state: connectivityState } = useConnectivity();
  const offlineRef = useRef(offline);
  offlineRef.current = offline;
  const [carts, setCarts] = useState<CartListItem[]>(
    () => readCache.get<CartListItem[]>('carts')?.data ?? [],
  );
  const [cartsStatus, setCartsStatus] = useState<CartsStatus>(() =>
    readCache.get('carts') === null ? 'loading' : 'ready',
  );
  const [cartsFromCache, setCartsFromCache] = useState<boolean>(
    () => readCache.get('carts') !== null,
  );
  const [cartsSavedAtMs, setCartsSavedAtMs] = useState<number | undefined>(
    () => readCache.get('carts')?.storedAtMs,
  );
  const [cartsError, setCartsError] = useState<unknown>(null);
  const [guestLines, setGuestLines] = useState<GuestCartLine[]>([]);
  const [guestLoaded, setGuestLoaded] = useState(false);
  const guestLinesRef = useRef<GuestCartLine[]>([]);
  guestLinesRef.current = guestLines;
  const mergingGuestRef = useRef(false);
  const [cartQueue, setCartQueue] = useState<CartMutation[]>([]);
  const cartQueueRef = useRef<CartMutation[]>([]);
  const replayingRef = useRef(false);
  const [cartSyncConflicts, setCartSyncConflicts] = useState<CartReplayConflict[]>([]);
  const [checkoutDraft, setCheckoutDraftState] = useState<CheckoutDraft | null>(null);
  const [acknowledgedPrices, setAcknowledgedPrices] = useState<ReadonlySet<string>>(new Set());
  const [checkoutAttempt, setCheckoutAttemptState] = useState<CheckoutAttempt | null>(() =>
    parseAttempt(webSessionStorage()?.getItem(CHECKOUT_ATTEMPT_KEY)),
  );
  const [lastPlacement, setLastPlacement] = useState<PlaceOrderResponse | null>(null);
  const [unreadCount, setUnreadCount] = useState<number | null>(null);
  const unreadSeq = useRef(0);
  const favoritesRef = useRef(favorites);
  favoritesRef.current = favorites;
  const cartsRef = useRef(carts);
  cartsRef.current = carts;

  const locationProviderRef = useRef<LocationProvider | null>(null);
  locationProviderRef.current ??= new ExpoLocationProvider({
    location: loadExpoLocationModule(),
  });
  const locationProvider = locationProviderRef.current;

  const photoPickerRef = useRef<PhotoPicker | null>(null);
  photoPickerRef.current ??= new ExpoPhotoPicker({
    imagePicker: loadExpoImagePickerModule(),
  });
  const photoPicker = photoPickerRef.current;

  const locationTouchedRef = useRef(false);
  const setLocation = useCallback((next: ChosenLocation | null) => {
    locationTouchedRef.current = true;
    setLocationState(next);
    try {
      if (next === null) webStorage()?.removeItem(LOCATION_STORAGE_KEY);
      else webStorage()?.setItem(LOCATION_STORAGE_KEY, serializeLocation(next));
    } catch {
      // A failed preference write must never break the pin.
    }
    void (
      next === null
        ? getPersistentStore().removeItem(LOCATION_STORAGE_KEY)
        : getPersistentStore().setItem(LOCATION_STORAGE_KEY, serializeLocation(next))
    ).catch(() => undefined);
  }, []);

  // Hydrate the native pin (AsyncStorage seam) unless the customer
  // already chose one in this process or web storage had it.
  useEffect(() => {
    let cancelled = false;
    void getPersistentStore()
      .getItem(LOCATION_STORAGE_KEY)
      .then((stored) => {
        if (cancelled || locationTouchedRef.current) return;
        const pin = parseStoredLocation(stored);
        if (pin !== null) setLocationState(pin);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const persistGuest = useCallback((lines: GuestCartLine[]) => {
    setGuestLines(lines);
    void (
      lines.length === 0
        ? getPersistentStore().removeItem(GUEST_CART_STORAGE_KEY)
        : getPersistentStore().setItem(GUEST_CART_STORAGE_KEY, serializeGuestCart(lines))
    ).catch(() => undefined);
  }, []);

  // Sign-out: account state must not leak into the guest session
  // (favorites hearts, unread badge, server carts). The guest
  // cart itself is device-local and stays.
  useEffect(() => {
    if (sessionStatus !== 'signed-out') return;
    dispatchFavorites({ type: 'loaded', ids: [] });
    setCarts([]);
    setUnreadCount(null);
    setCartSyncConflicts([]);
    setAcknowledgedPrices(new Set());
  }, [sessionStatus]);

  // Hydrate the stored guest cart once (persistent-store seam).
  useEffect(() => {
    let cancelled = false;
    void getPersistentStore()
      .getItem(GUEST_CART_STORAGE_KEY)
      .then((stored) => {
        if (cancelled) return;
        setGuestLines(parseGuestCart(stored));
        setGuestLoaded(true);
      })
      .catch(() => {
        if (!cancelled) setGuestLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  /** Re-judge guest snapshots against the public catalog. */
  const hydrateGuest = useCallback(async (): Promise<void> => {
    const lines = guestLinesRef.current;
    if (lines.length === 0) return;
    const productIds = [...new Set(lines.map((line) => line.productId))];
    let next = lines;
    await Promise.all(
      productIds.map(async (productId) => {
        try {
          const product = await getApiClient().operations.getPublicProduct({
            path: { id: productId },
          });
          next = hydrateGuestLines(next, product);
        } catch (caught) {
          if (renderApiError(caught, locale).code === 'NOT_FOUND') {
            next = next.map((line) =>
              line.productId === productId
                ? { ...line, snapshot: { ...line.snapshot, availableUnits: '0' } }
                : line,
            );
          }
        }
      }),
    );
    if (next !== lines) persistGuest(next);
  }, [locale, persistGuest]);

  // Adopt saved carts if cache hydration lands after mount
  // (offline cold start), until a fresh read replaces them.
  useEffect(
    () =>
      readCache.subscribe(() => {
        if (isGuestRef.current) return;
        const hit = readCache.get<CartListItem[]>('carts');
        if (hit === null) return;
        setCarts((previous) => (previous.length === 0 ? hit.data : previous));
        setCartsStatus((previous) => (previous === 'loading' ? 'ready' : previous));
        setCartsFromCache((previous) => previous || cartsRef.current.length === 0);
        setCartsSavedAtMs((previous) => previous ?? hit.storedAtMs);
      }),
    [],
  );

  const refreshCarts = useCallback(async (): Promise<void> => {
    if (isGuestRef.current) {
      await hydrateGuest();
      return;
    }
    try {
      const result = await getApiClient().operations.listCarts();
      setCarts(result.carts);
      setCartsStatus('ready');
      setCartsFromCache(false);
      setCartsSavedAtMs(undefined);
      setCartsError(null);
      readCache.set('carts', result.carts);
    } catch (error) {
      // Keep whatever is on screen; only an empty first load is
      // the error state (the cart tab's retry re-runs this).
      setCartsError(error);
      setCartsStatus((previous) => (previous === 'ready' ? 'ready' : 'error'));
      throw error;
    }
  }, [hydrateGuest]);

  const applyCartResponse = useCallback(
    (response: CartResponse) => {
      const merged = mergeCartResponse(cartsRef.current, response);
      if (merged === null) {
        // First add from a store the list does not know yet: the
        // store summary cannot be invented locally, refetch.
        void refreshCarts().catch(() => undefined);
        return;
      }
      setCarts(merged);
      setCartsStatus('ready');
      setCartsFromCache(false);
      setCartsSavedAtMs(undefined);
      readCache.set('carts', merged);
    },
    [refreshCarts],
  );

  // Seed hearts + carts. Favorites failure is silent here (the
  // favorites tab surfaces its own classified error); carts
  // failure lands in cartsStatus for the cart tab/checkout.
  useEffect(() => {
    if (isGuest) {
      void hydrateGuest();
      return;
    }
    if (sessionStatus !== 'signed-in') return;
    let cancelled = false;
    getApiClient()
      .operations.listFavorites({ query: { limit: 100 } })
      .then((page) => {
        if (!cancelled) {
          dispatchFavorites({
            type: 'loaded',
            ids: page.items.map((item) => item.productId),
          });
        }
      })
      .catch(() => undefined);
    void refreshCarts().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [refreshCarts, isGuest, sessionStatus, hydrateGuest]);

  const refreshUnreadCount = useCallback(async (): Promise<void> => {
    const mine = ++unreadSeq.current;
    try {
      const result = await getApiClient().operations.getUnreadNotificationCount();
      if (mine === unreadSeq.current) setUnreadCount(result.unreadCount);
    } catch {
      // Keep the last known count; the next poll/foreground retries.
    }
  }, []);

  const noteNotificationRead = useCallback((wasUnread: boolean) => {
    setUnreadCount((current) => unreadAfterMarkRead(current, wasUnread));
  }, []);

  const noteAllNotificationsRead = useCallback(() => {
    setUnreadCount((current) => (current === null ? null : 0));
  }, []);

  // Badge refresh: mount, 60s poll while foregrounded, and on
  // return to foreground (a push may have landed meanwhile).
  useEffect(() => {
    if (sessionStatus !== 'signed-in') return;
    void refreshUnreadCount();
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void refreshUnreadCount();
    }, NOTIFICATION_POLL_MS);
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') void refreshUnreadCount();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [refreshUnreadCount, sessionStatus]);

  const toggleFavorite = useCallback(async (productId: string): Promise<boolean> => {
    // Favorites are account-bound; the heart routes guests to
    // login before calling this. Never fire an account write.
    if (isGuestRef.current) return false;
    const before = favoritesRef.current;
    if (before.pending.has(productId)) return before.ids.has(productId);
    const favoritedBefore = before.ids.has(productId);
    dispatchFavorites({ type: 'toggle-start', productId });
    try {
      if (favoritedBefore) {
        await getApiClient().operations.removeFavorite({ path: { productId } });
      } else {
        await getApiClient().operations.addFavorite({ path: { productId } });
      }
      readCache.invalidate('favorites');
      dispatchFavorites({ type: 'toggle-success', productId, favorited: !favoritedBefore });
      return !favoritedBefore;
    } catch (error) {
      dispatchFavorites({ type: 'toggle-failure', productId, favoritedBefore });
      throw error;
    }
  }, []);

  const noteFavorites = useCallback((ids: readonly string[]) => {
    const current = favoritesRef.current;
    const merged = new Set([...current.ids, ...ids]);
    if (merged.size !== current.ids.size || !current.loaded) {
      dispatchFavorites({ type: 'loaded', ids: [...merged] });
    }
  }, []);

  const persistQueue = useCallback((queue: CartMutation[]) => {
    cartQueueRef.current = queue;
    setCartQueue(queue);
    void getPersistentStore()
      .setItem(CART_QUEUE_STORAGE_KEY, serializeCartQueue(queue))
      .catch(() => undefined);
  }, []);

  const executeCartMutation = useCallback(
    async (mutation: CartMutation, reconcileAdd: boolean): Promise<CartResponse | null> => {
      const operations = getApiClient().operations;
      switch (mutation.kind) {
        case 'add': {
          // Reconcile before replaying an increment: if the line
          // already reached base + quantity, an earlier replay
          // landed and its answer was lost — adding again would
          // double it. A failed reconcile read is a transport
          // failure and stops replay with the queue intact.
          if (!reconcileAdd) {
            return operations.addCartItem({
              body: {
                storeId: mutation.storeId,
                variantId: mutation.variantId,
                quantity: mutation.quantity,
              },
            });
          }
          const current = await operations.listCarts();
          const line = current.carts
            .find((cart) => cart.storeId === mutation.storeId)
            ?.items.find((item) => item.variantId === mutation.variantId);
          if (addAlreadyApplied(line?.quantity ?? null, mutation.baseQuantity, mutation.quantity)) {
            setCarts(current.carts);
            readCache.set('carts', current.carts);
            return null;
          }
          return operations.addCartItem({
            body: {
              storeId: mutation.storeId,
              variantId: mutation.variantId,
              quantity: mutation.quantity,
            },
          });
        }
        case 'update':
          return operations.patchCartItem({
            path: { id: mutation.itemId },
            body: { quantity: mutation.quantity },
          });
        case 'remove':
          return operations.removeCartItem({ path: { id: mutation.itemId } });
        case 'clear':
          return operations.clearCart({ query: { storeId: mutation.storeId } });
      }
    },
    [],
  );

  const replayQueue = useCallback(async (): Promise<void> => {
    if (replayingRef.current || cartQueueRef.current.length === 0) return;
    replayingRef.current = true;
    try {
      const outcome = await replayCartQueue(cartQueueRef.current, (mutation) =>
        executeCartMutation(mutation, true),
      );
      persistQueue(outcome.remaining);
      for (const response of outcome.responses) {
        if (response !== null) applyCartResponse(response);
      }
      if (outcome.conflicts.length > 0) {
        setCartSyncConflicts((previous) => [...previous, ...outcome.conflicts]);
      }
      if (outcome.applied > 0 || outcome.conflicts.length > 0) {
        // Server truth after replay (stock/price warnings ride
        // the refreshed lines; conflicts surface in the cart tab).
        await refreshCarts().catch(() => undefined);
      }
    } finally {
      replayingRef.current = false;
    }
  }, [applyCartResponse, executeCartMutation, persistQueue, refreshCarts]);

  const mutateCart = useCallback(
    async (mutation: CartMutation): Promise<'applied' | 'queued'> => {
      if (isGuestRef.current) {
        // Guest lines edit locally under snapshot rules; a refused
        // target renders the same OUT_OF_STOCK copy a server
        // refusal would.
        const refused = () => {
          throw { code: 'OUT_OF_STOCK', messageKey: 'errors.OUT_OF_STOCK', statusCode: 409 };
        };
        switch (mutation.kind) {
          case 'update': {
            const next = setGuestLineQuantity(
              guestLinesRef.current,
              mutation.itemId,
              mutation.quantity,
            );
            if (next === null) refused();
            else persistGuest(next);
            return 'applied';
          }
          case 'remove':
            persistGuest(removeGuestLine(guestLinesRef.current, mutation.itemId));
            return 'applied';
          case 'clear':
            persistGuest(clearGuestStore(guestLinesRef.current, mutation.storeId));
            return 'applied';
          case 'add':
            // Adds carry a snapshot and go through addToCart.
            return refused();
        }
      }
      if (offlineRef.current) {
        // Declared offline: the mutation provably never sent, so
        // even a quantity-relative add may queue safely.
        persistQueue(enqueueCartMutation(cartQueueRef.current, mutation));
        return 'queued';
      }
      try {
        const response = await executeCartMutation(mutation, false);
        if (response !== null) applyCartResponse(response);
        return 'applied';
      } catch (error) {
        if (isNetworkFailure(error) && mutation.kind !== 'add') {
          // Absolute/idempotent mutations queue safely even when
          // the outcome is unknown. An add does not: it may have
          // landed, and replaying would increment twice. The
          // caller surfaces the error and the cart resyncs.
          persistQueue(enqueueCartMutation(cartQueueRef.current, mutation));
          return 'queued';
        }
        throw error;
      }
    },
    [applyCartResponse, executeCartMutation, persistQueue, persistGuest],
  );

  const addToCart = useCallback(
    async (input: {
      storeId: string;
      variantId: string;
      quantity: string;
      productId?: string;
      snapshot?: GuestCartSnapshot;
    }) => {
      if (isGuestRef.current) {
        if (input.productId === undefined || input.snapshot === undefined) {
          throw { code: 'OUT_OF_STOCK', messageKey: 'errors.OUT_OF_STOCK', statusCode: 409 };
        }
        // Re-judge price/stock/rules against the public catalog
        // (feed cards carry none); transport failure falls back to
        // the caller's snapshot so offline guest adds still work.
        let judged: Omit<GuestCartLine, 'addedAt'> = {
          storeId: input.storeId,
          productId: input.productId,
          variantId: input.variantId,
          quantity: input.quantity,
          snapshot: input.snapshot,
        };
        try {
          const product = await getApiClient().operations.getPublicProduct({
            path: { id: input.productId },
          });
          const hydrated = hydrateGuestLines(
            [{ ...judged, addedAt: new Date().toISOString() }],
            product,
          )[0];
          if (hydrated === undefined || hydrated.snapshot.availableUnits === '0') {
            throw { code: 'OUT_OF_STOCK', messageKey: 'errors.OUT_OF_STOCK', statusCode: 409 };
          }
          judged = hydrated;
        } catch (caught) {
          if (renderApiError(caught, locale).code === 'NOT_FOUND') throw caught;
          if (
            typeof caught === 'object' &&
            caught !== null &&
            (caught as { code?: string }).code === 'OUT_OF_STOCK'
          ) {
            throw caught;
          }
        }
        const result = addGuestLine(guestLinesRef.current, judged);
        if (!result.ok) {
          throw { code: 'OUT_OF_STOCK', messageKey: 'errors.OUT_OF_STOCK', statusCode: 409 };
        }
        persistGuest(result.lines);
        return 'applied' as const;
      }
      const baseQuantity =
        cartsRef.current
          .find((cart) => cart.storeId === input.storeId)
          ?.items.find((item) => item.variantId === input.variantId)?.quantity ?? '0';
      return mutateCart({
        kind: 'add',
        storeId: input.storeId,
        variantId: input.variantId,
        quantity: input.quantity,
        baseQuantity,
        queuedAtMs: Date.now(),
      });
    },
    [mutateCart, persistGuest, locale],
  );

  const dismissCartSyncConflicts = useCallback(() => setCartSyncConflicts([]), []);

  const setCheckoutDraft = useCallback((draft: CheckoutDraft | null) => {
    setCheckoutDraftState(draft);
    void (
      draft === null
        ? getPersistentStore().removeItem(CHECKOUT_DRAFT_STORAGE_KEY)
        : getPersistentStore().setItem(CHECKOUT_DRAFT_STORAGE_KEY, serializeCheckoutDraft(draft))
    ).catch(() => undefined);
  }, []);

  // Hydrate queue + draft once (AsyncStorage on native,
  // localStorage on web — persistent-store.ts).
  useEffect(() => {
    if (sessionStatus !== 'signed-in') return;
    let cancelled = false;
    void (async () => {
      const [queueRaw, draftRaw] = await Promise.all([
        getPersistentStore().getItem(CART_QUEUE_STORAGE_KEY),
        getPersistentStore().getItem(CHECKOUT_DRAFT_STORAGE_KEY),
      ]);
      if (cancelled) return;
      const queue = parseCartQueue(queueRaw);
      if (queue.length > 0 && cartQueueRef.current.length === 0) {
        persistQueue(queue);
        if (!offlineRef.current) void replayQueue();
      }
      const draft = parseCheckoutDraft(draftRaw);
      if (draft !== null) {
        setCheckoutDraftState((current) => current ?? draft);
        // The draft's key is the checkout attempt: confirming
        // must reuse it so a secretly-landed original replays.
        setCheckoutAttemptState(
          (current) => current ?? { key: draft.idempotencyKey, fingerprint: draft.fingerprint },
        );
      }
    })().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [persistQueue, replayQueue, sessionStatus]);

  // Replay on reconnect (and on mount when already online with a
  // hydrated queue). Suspect does not replay: one failure is not
  // proof of a link worth spending mutations on.
  const previousConnectivityRef = useRef(connectivityState.status);
  useEffect(() => {
    const previous = previousConnectivityRef.current;
    previousConnectivityRef.current = connectivityState.status;
    if (connectivityState.status === 'online' && previous !== 'online') {
      void replayQueue();
    }
  }, [connectivityState.status, replayQueue]);
  useEffect(() => {
    if (!offlineRef.current) void replayQueue();
    // Mount-only: hydrated queue from a previous session.
  }, [replayQueue]);

  // Login merge: replay guest lines into the server cart once per
  // sign-in. Refusals stay stored for the next sign-in and surface
  // in the cart tab as sync conflicts (same banner as offline
  // replay), never silently dropped.
  useEffect(() => {
    if (sessionStatus !== 'signed-in' || !guestLoaded || mergingGuestRef.current) return;
    const lines = guestLinesRef.current;
    if (lines.length === 0) return;
    mergingGuestRef.current = true;
    void (async () => {
      const refused: CartReplayConflict[] = [];
      for (const step of guestMergePlan(lines)) {
        try {
          await getApiClient().operations.addCartItem({ body: step });
        } catch (caught) {
          refused.push({
            mutation: {
              kind: 'add',
              storeId: step.storeId,
              variantId: step.variantId,
              quantity: step.quantity,
              baseQuantity: '0',
              queuedAtMs: Date.now(),
            },
            code: renderApiError(caught, locale).code,
          });
        }
      }
      const refusedKeys = new Set(
        refused.map((conflict) =>
          conflict.mutation.kind === 'add'
            ? `${conflict.mutation.storeId}:${conflict.mutation.variantId}`
            : '',
        ),
      );
      persistGuest(
        guestLinesRef.current.filter((line) =>
          refusedKeys.has(`${line.storeId}:${line.variantId}`),
        ),
      );
      if (refused.length > 0) {
        setCartSyncConflicts((previous) => [...previous, ...refused]);
      }
      mergingGuestRef.current = false;
      await refreshCarts().catch(() => undefined);
    })();
  }, [sessionStatus, guestLoaded, guestLines, persistGuest, refreshCarts, locale]);

  const acknowledgePrices = useCallback((cart: CartListItem) => {
    const fingerprint = priceChangeFingerprint(cart);
    if (fingerprint === '') return;
    setAcknowledgedPrices((previous) => new Set(previous).add(fingerprint));
  }, []);

  const setCheckoutAttempt = useCallback((attempt: CheckoutAttempt | null) => {
    setCheckoutAttemptState(attempt);
    try {
      if (attempt === null) webSessionStorage()?.removeItem(CHECKOUT_ATTEMPT_KEY);
      else webSessionStorage()?.setItem(CHECKOUT_ATTEMPT_KEY, serializeAttempt(attempt));
    } catch {
      // Private mode: the in-memory attempt still covers retries.
    }
  }, []);

  const displayedCarts = useMemo(
    () => (isGuest ? guestCarts(guestLines) : carts),
    [isGuest, guestLines, carts],
  );

  const cartCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const cart of displayedCarts) counts[cart.storeId] = cart.itemCount;
    return counts;
  }, [displayedCarts]);

  const value = useMemo<CustomerState>(
    () => ({
      location,
      setLocation,
      locationProvider,
      favorites,
      toggleFavorite,
      noteFavorites,
      carts: displayedCarts,
      isGuest,
      cartsStatus: isGuest ? (guestLoaded ? 'ready' : 'loading') : cartsStatus,
      cartsError: isGuest ? null : cartsError,
      cartsFromCache: isGuest ? false : cartsFromCache,
      cartsSavedAtMs: isGuest ? undefined : cartsSavedAtMs,
      refreshCarts,
      applyCartResponse,
      cartCounts,
      cartTotal: cartBadgeCount(displayedCarts),
      addToCart,
      mutateCart,
      pendingCartMutations: cartQueue,
      cartSyncConflicts,
      dismissCartSyncConflicts,
      checkoutDraft,
      setCheckoutDraft,
      acknowledgedPrices,
      acknowledgePrices,
      checkoutAttempt,
      setCheckoutAttempt,
      lastPlacement,
      setLastPlacement,
      photoPicker,
      unreadCount,
      refreshUnreadCount,
      noteNotificationRead,
      noteAllNotificationsRead,
    }),
    [
      location,
      setLocation,
      locationProvider,
      favorites,
      toggleFavorite,
      noteFavorites,
      displayedCarts,
      isGuest,
      guestLoaded,
      cartsStatus,
      cartsError,
      cartsFromCache,
      cartsSavedAtMs,
      refreshCarts,
      applyCartResponse,
      cartCounts,
      addToCart,
      mutateCart,
      cartQueue,
      cartSyncConflicts,
      dismissCartSyncConflicts,
      checkoutDraft,
      setCheckoutDraft,
      acknowledgedPrices,
      acknowledgePrices,
      checkoutAttempt,
      setCheckoutAttempt,
      lastPlacement,
      photoPicker,
      unreadCount,
      refreshUnreadCount,
      noteNotificationRead,
      noteAllNotificationsRead,
    ],
  );

  return <CustomerContext.Provider value={value}>{children}</CustomerContext.Provider>;
}
