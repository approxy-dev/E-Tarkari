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
import type { PhotoPicker } from './photo-picker';

/**
 * Customer-group state: the chosen location pin, favorite product
 * ids (T10.03), and the cart/checkout draft (T10.04) — the things
 * customer screens must agree on. Mounted by the (customer)
 * layout so rider/auth never pay for it.
 *
 * - Location: web persists in localStorage, native is
 *   process-lifetime until AsyncStorage lands (location.ts).
 *   Precise coordinates are never logged.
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
 *   web). Native persistence waits for AsyncStorage
 *   (phase10-notes §4); the in-process attempt covers double-taps
 *   and retries, which is where duplicates would come from.
 * - Last placement: the placed order (with its one-time delivery
 *   code) in memory only, for the confirmation screen. Never
 *   persisted, never logged; cleared when the customer leaves
 *   confirmation. An idempotent replay answers `deliveryCode:
 *   null` and confirmation says so honestly.
 * - Photo picker: the guarded-require expo-image-picker seam
 *   (photo-picker.ts); unavailable in this build, return without
 *   photos still works.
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
  cartsStatus: CartsStatus;
  cartsError: unknown;
  refreshCarts: () => Promise<void>;
  /** Merges a cart mutation envelope; refetches when the store is unknown. */
  applyCartResponse: (response: CartResponse) => void;
  cartCounts: Readonly<Record<string, number>>;
  cartTotal: number;
  addToCart: (input: {
    storeId: string;
    variantId: string;
    quantity: string;
  }) => Promise<CartResponse>;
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
  const [location, setLocationState] = useState<ChosenLocation | null>(() =>
    parseStoredLocation(webStorage()?.getItem(LOCATION_STORAGE_KEY) ?? null),
  );
  const [favorites, dispatchFavorites] = useReducer(favoritesReducer, initialFavoritesState);
  const [carts, setCarts] = useState<CartListItem[]>([]);
  const [cartsStatus, setCartsStatus] = useState<CartsStatus>('loading');
  const [cartsError, setCartsError] = useState<unknown>(null);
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

  const setLocation = useCallback((next: ChosenLocation | null) => {
    setLocationState(next);
    try {
      if (next === null) webStorage()?.removeItem(LOCATION_STORAGE_KEY);
      else webStorage()?.setItem(LOCATION_STORAGE_KEY, serializeLocation(next));
    } catch {
      // A failed preference write must never break the pin.
    }
  }, []);

  const refreshCarts = useCallback(async (): Promise<void> => {
    try {
      const result = await getApiClient().operations.listCarts();
      setCarts(result.carts);
      setCartsStatus('ready');
      setCartsError(null);
    } catch (error) {
      // Keep whatever is on screen; only an empty first load is
      // the error state (the cart tab's retry re-runs this).
      setCartsError(error);
      setCartsStatus((previous) => (previous === 'ready' ? 'ready' : 'error'));
      throw error;
    }
  }, []);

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
    },
    [refreshCarts],
  );

  // Seed hearts + carts. Favorites failure is silent here (the
  // favorites tab surfaces its own classified error); carts
  // failure lands in cartsStatus for the cart tab/checkout.
  useEffect(() => {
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
  }, [refreshCarts]);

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
  }, [refreshUnreadCount]);

  const toggleFavorite = useCallback(async (productId: string): Promise<boolean> => {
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

  const addToCart = useCallback(
    async (input: { storeId: string; variantId: string; quantity: string }) => {
      const cart = await getApiClient().operations.addCartItem({ body: input });
      applyCartResponse(cart);
      return cart;
    },
    [applyCartResponse],
  );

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

  const cartCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const cart of carts) counts[cart.storeId] = cart.itemCount;
    return counts;
  }, [carts]);

  const value = useMemo<CustomerState>(
    () => ({
      location,
      setLocation,
      locationProvider,
      favorites,
      toggleFavorite,
      noteFavorites,
      carts,
      cartsStatus,
      cartsError,
      refreshCarts,
      applyCartResponse,
      cartCounts,
      cartTotal: cartBadgeCount(carts),
      addToCart,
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
      carts,
      cartsStatus,
      cartsError,
      refreshCarts,
      applyCartResponse,
      cartCounts,
      addToCart,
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
