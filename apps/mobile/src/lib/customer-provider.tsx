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
import { Platform } from 'react-native';
import { getApiClient } from './api';
import {
  favoritesReducer,
  initialFavoritesState,
  totalCartLines,
  type CartResponse,
  type FavoritesState,
} from './discovery';
import { ExpoLocationProvider, loadExpoLocationModule } from './expo-location-provider';
import {
  LOCATION_STORAGE_KEY,
  parseStoredLocation,
  serializeLocation,
  type ChosenLocation,
  type LocationProvider,
} from './location';

/**
 * Customer-group state (T10.03): the chosen location pin, favorite
 * product ids, and per-store cart line counts — the three things
 * discovery screens must agree on. Mounted by the (customer)
 * layout so rider/auth never pay for it.
 *
 * - Location: web persists in localStorage, native is
 *   process-lifetime until AsyncStorage lands (location.ts).
 *   Precise coordinates are never logged.
 * - Favorites: loaded once (first page of ids is enough to light
 *   hearts; the favorites tab pages the full list itself and
 *   merges ids back via `noteFavorites`), toggled optimistically
 *   with rollback. A failed toggle rethrows so the screen can show
 *   the classified error.
 * - Cart: real `addCartItem` calls (the cart screen/checkout is
 *   T10.04); counts seed from `listCarts` and update from each
 *   add's whole-cart envelope, so the badge is never guessed.
 */

interface CustomerState {
  location: ChosenLocation | null;
  setLocation: (location: ChosenLocation | null) => void;
  locationProvider: LocationProvider;
  favorites: FavoritesState;
  toggleFavorite: (productId: string) => Promise<boolean>;
  noteFavorites: (ids: readonly string[]) => void;
  cartCounts: Readonly<Record<string, number>>;
  cartTotal: number;
  addToCart: (input: {
    storeId: string;
    variantId: string;
    quantity: string;
  }) => Promise<CartResponse>;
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

export function CustomerProvider({ children }: { children: ReactNode }) {
  const [location, setLocationState] = useState<ChosenLocation | null>(() =>
    parseStoredLocation(webStorage()?.getItem(LOCATION_STORAGE_KEY) ?? null),
  );
  const [favorites, dispatchFavorites] = useReducer(favoritesReducer, initialFavoritesState);
  const [cartCounts, setCartCounts] = useState<Record<string, number>>({});
  const favoritesRef = useRef(favorites);
  favoritesRef.current = favorites;

  const locationProviderRef = useRef<LocationProvider | null>(null);
  locationProviderRef.current ??= new ExpoLocationProvider({
    location: loadExpoLocationModule(),
  });
  const locationProvider = locationProviderRef.current;

  const setLocation = useCallback((next: ChosenLocation | null) => {
    setLocationState(next);
    try {
      if (next === null) webStorage()?.removeItem(LOCATION_STORAGE_KEY);
      else webStorage()?.setItem(LOCATION_STORAGE_KEY, serializeLocation(next));
    } catch {
      // A failed preference write must never break the pin.
    }
  }, []);

  // Seed hearts + cart badge. Failures are silent here: the
  // favorites tab and each add surface their own classified errors,
  // and a badge that failed to seed simply starts at the next add.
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
    getApiClient()
      .operations.listCarts()
      .then((carts) => {
        if (cancelled) return;
        const counts: Record<string, number> = {};
        for (const cart of carts.carts) counts[cart.storeId] = cart.itemCount;
        setCartCounts(counts);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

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
      setCartCounts((previous) => ({ ...previous, [cart.storeId]: cart.itemCount }));
      return cart;
    },
    [],
  );

  const value = useMemo<CustomerState>(
    () => ({
      location,
      setLocation,
      locationProvider,
      favorites,
      toggleFavorite,
      noteFavorites,
      cartCounts,
      cartTotal: totalCartLines(cartCounts),
      addToCart,
    }),
    [
      location,
      setLocation,
      locationProvider,
      favorites,
      toggleFavorite,
      noteFavorites,
      cartCounts,
      addToCart,
    ],
  );

  return <CustomerContext.Provider value={value}>{children}</CustomerContext.Provider>;
}
