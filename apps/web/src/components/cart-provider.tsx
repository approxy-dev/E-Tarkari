'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { getApiClient } from '../lib/api';
import {
  cartBadgeCount,
  mergeCartResponse,
  priceChangeFingerprint,
  selectCart,
  type CartListItem,
  type CartResponse,
} from '../lib/cart';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import { useI18n } from './i18n-provider';
import { useSession } from './session-provider';

/**
 * Cart state (T8.05): every active cart the signed-in customer
 * holds, synced from `GET /me/carts`, shared by the header badge,
 * the drawer, the cart page and checkout.
 *
 * The API cart is the only cart — there is no guest/local cart to
 * merge (cart operations are customer-only), so anonymous visitors
 * hold nothing here and add-to-cart stays login-gated (T8.04).
 * Mutations answer the whole per-store envelope; those merge in
 * place (`mergeCartResponse`), and only a cart from a store the
 * list has never seen triggers a refetch (its store summary cannot
 * be invented locally).
 *
 * Price-change acknowledgements live here, in memory only: the
 * snapshot never refreshes server-side, so accepting is a
 * fingerprint the customer has seen (see `lib/cart`). A reload
 * re-surfaces the change — deliberate, checkout must not place
 * over an unseen price.
 */
export type CartStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface CartContextValue {
  status: CartStatus;
  carts: CartListItem[];
  error: RenderedApiError | null;
  badgeCount: number;
  /** Store the drawer/checkout focus on (most recent non-empty by default). */
  selectedStoreId: string | null;
  selectStore: (storeId: string) => void;
  drawerOpen: boolean;
  openDrawer: (storeId?: string) => void;
  closeDrawer: () => void;
  refresh: () => Promise<void>;
  /** Merges a mutation envelope; refetches when the store is new to the list. */
  applyCart: (response: CartResponse) => Promise<void>;
  acknowledgedPrices: ReadonlySet<string>;
  acceptPrices: (cart: CartListItem) => Promise<void>;
}

const CartContext = createContext<CartContextValue | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const { locale } = useI18n();
  const { status: sessionStatus } = useSession();
  const [status, setStatus] = useState<CartStatus>('idle');
  const [carts, setCarts] = useState<CartListItem[]>([]);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [selectedStoreId, setSelectedStoreId] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [acknowledgedPrices, setAcknowledgedPrices] = useState<ReadonlySet<string>>(new Set());
  const cartsRef = useRef<CartListItem[]>([]);
  cartsRef.current = carts;
  const requestSeq = useRef(0);

  const refresh = useCallback(async () => {
    const seq = ++requestSeq.current;
    setStatus((current) => (current === 'ready' ? current : 'loading'));
    try {
      const result = await getApiClient().operations.listCarts();
      if (seq !== requestSeq.current) return;
      setCarts(result.carts);
      setError(null);
      setStatus('ready');
      setSelectedStoreId((current) => selectCart(result.carts, current)?.storeId ?? null);
    } catch (caught) {
      if (seq !== requestSeq.current) return;
      setError(renderApiError(caught, locale));
      setStatus('error');
    }
  }, [locale]);

  useEffect(() => {
    if (sessionStatus === 'authenticated') {
      void refresh();
    } else if (sessionStatus === 'anonymous') {
      requestSeq.current += 1;
      setCarts([]);
      setError(null);
      setStatus('idle');
      setSelectedStoreId(null);
      setDrawerOpen(false);
      setAcknowledgedPrices(new Set());
    }
  }, [sessionStatus, refresh]);

  const applyCart = useCallback(
    async (response: CartResponse) => {
      const merged = mergeCartResponse(cartsRef.current, response);
      if (merged === null) {
        await refresh();
        return;
      }
      setCarts(merged);
      setStatus('ready');
      setSelectedStoreId((current) =>
        response.cart !== null && response.items.length > 0 ? response.storeId : current,
      );
    },
    [refresh],
  );

  const acceptPrices = useCallback(
    async (cart: CartListItem) => {
      // Refresh first so the customer accepts the prices as they
      // stand now, not as they stood when the banner rendered;
      // the fingerprint is taken from the refreshed cart.
      await refresh();
      const refreshed = cartsRef.current.find((candidate) => candidate.storeId === cart.storeId);
      const fingerprint = priceChangeFingerprint(refreshed ?? cart);
      if (fingerprint !== '') {
        setAcknowledgedPrices((current) => new Set(current).add(fingerprint));
      }
    },
    [refresh],
  );

  const value = useMemo<CartContextValue>(
    () => ({
      status,
      carts,
      error,
      badgeCount: cartBadgeCount(carts),
      selectedStoreId,
      selectStore: setSelectedStoreId,
      drawerOpen,
      openDrawer: (storeId?: string) => {
        if (storeId) setSelectedStoreId(storeId);
        setDrawerOpen(true);
      },
      closeDrawer: () => setDrawerOpen(false),
      refresh,
      applyCart,
      acknowledgedPrices,
      acceptPrices,
    }),
    [
      status,
      carts,
      error,
      selectedStoreId,
      drawerOpen,
      refresh,
      applyCart,
      acknowledgedPrices,
      acceptPrices,
    ],
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartContextValue {
  const value = useContext(CartContext);
  if (value === null) throw new Error('useCart must be used inside <CartProvider>');
  return value;
}
