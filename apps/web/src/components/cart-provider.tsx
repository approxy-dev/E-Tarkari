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
} from '../lib/guest-cart';
import { useI18n } from './i18n-provider';
import { useSession } from './session-provider';
import { useToast } from './toast-provider';

/**
 * Cart state (T8.05 + guest browsing): signed-in customers sync
 * every active cart from `GET /me/carts`; anonymous guests hold a
 * device-local cart (`lib/guest-cart`) so home/store/product/cart
 * all work without an account and login is asked only at checkout.
 * Guest snapshots re-hydrate from the public product read on
 * refresh, and on login each guest line replays into the server
 * cart (successes clear from storage, refusals stay for the next
 * sign-in and are reported, never silently dropped).
 *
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
  /** True while the shown carts are the device-local guest cart. */
  isGuest: boolean;
  /** Store the drawer/checkout focus on (most recent non-empty by default). */
  selectedStoreId: string | null;
  selectStore: (storeId: string) => void;
  drawerOpen: boolean;
  openDrawer: (storeId?: string) => void;
  closeDrawer: () => void;
  refresh: () => Promise<void>;
  /** Merges a mutation envelope; refetches when the store is new to the list. */
  applyCart: (response: CartResponse) => Promise<void>;
  /**
   * Adds to the guest cart after re-judging price/stock against the
   * public product read. False when stock/rules refuse the add.
   */
  addGuest: (input: Omit<GuestCartLine, 'addedAt'>) => Promise<boolean>;
  setGuestQuantity: (itemId: string, quantity: string) => boolean;
  removeGuest: (itemId: string) => void;
  clearGuest: (storeId: string) => void;
  acknowledgedPrices: ReadonlySet<string>;
  acceptPrices: (cart: CartListItem) => Promise<void>;
}

const CartContext = createContext<CartContextValue | null>(null);

function readGuestStorage(): GuestCartLine[] {
  try {
    return parseGuestCart(window.localStorage.getItem(GUEST_CART_STORAGE_KEY));
  } catch {
    return [];
  }
}

function writeGuestStorage(lines: readonly GuestCartLine[]): void {
  try {
    if (lines.length === 0) window.localStorage.removeItem(GUEST_CART_STORAGE_KEY);
    else window.localStorage.setItem(GUEST_CART_STORAGE_KEY, serializeGuestCart(lines));
  } catch {
    // Private mode / quota: the in-memory guest cart still works
    // for this visit; it just will not survive a reload.
  }
}

export function CartProvider({ children }: { children: ReactNode }) {
  const { locale, t } = useI18n();
  const { status: sessionStatus } = useSession();
  const toast = useToast();
  const [status, setStatus] = useState<CartStatus>('idle');
  const [serverCarts, setServerCarts] = useState<CartListItem[]>([]);
  const [guestLines, setGuestLines] = useState<GuestCartLine[]>([]);
  const [guestLoaded, setGuestLoaded] = useState(false);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [selectedStoreId, setSelectedStoreId] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [acknowledgedPrices, setAcknowledgedPrices] = useState<ReadonlySet<string>>(new Set());
  const requestSeq = useRef(0);
  const mergingRef = useRef(false);
  const guestLinesRef = useRef(guestLines);
  guestLinesRef.current = guestLines;

  const isGuest = sessionStatus === 'anonymous';
  const carts = useMemo(
    () => (isGuest ? guestCarts(guestLines) : serverCarts),
    [isGuest, guestLines, serverCarts],
  );
  const cartsRef = useRef(carts);
  cartsRef.current = carts;

  const persistGuest = useCallback((lines: GuestCartLine[]) => {
    setGuestLines(lines);
    writeGuestStorage(lines);
  }, []);

  // Load the device guest cart once (client-only; SSR renders the
  // empty badge and hydration fills it, never a mismatch).
  useEffect(() => {
    setGuestLines(readGuestStorage());
    setGuestLoaded(true);
  }, []);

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
          // A 404 product is no longer live: its lines read as
          // unavailable (removable), not as a cart error. Transport
          // failures keep the snapshot — offline browsing still works.
          const rendered = renderApiError(caught, locale);
          if (rendered.code === 'NOT_FOUND') {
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

  const refresh = useCallback(async () => {
    if (sessionStatus === 'anonymous') {
      setStatus('ready');
      await hydrateGuest();
      return;
    }
    if (sessionStatus !== 'authenticated') return;
    const seq = ++requestSeq.current;
    setStatus((current) => (current === 'ready' ? current : 'loading'));
    try {
      const result = await getApiClient().operations.listCarts();
      if (seq !== requestSeq.current) return;
      setServerCarts(result.carts);
      setError(null);
      setStatus('ready');
      setSelectedStoreId((current) => selectCart(result.carts, current)?.storeId ?? null);
    } catch (caught) {
      if (seq !== requestSeq.current) return;
      setError(renderApiError(caught, locale));
      setStatus('error');
    }
  }, [locale, sessionStatus, hydrateGuest]);

  useEffect(() => {
    if (sessionStatus === 'authenticated') {
      void refresh();
    } else if (sessionStatus === 'anonymous') {
      requestSeq.current += 1;
      setServerCarts([]);
      setError(null);
      setStatus(guestLoaded ? 'ready' : 'idle');
      setAcknowledgedPrices(new Set());
      void hydrateGuest();
    }
  }, [sessionStatus, refresh, hydrateGuest, guestLoaded]);

  // Login merge: replay guest lines into the server cart once per
  // sign-in. Lines the server refuses stay stored (reported by
  // count) and retry on the next sign-in; they never block checkout
  // of what did merge.
  useEffect(() => {
    if (sessionStatus !== 'authenticated' || !guestLoaded || mergingRef.current) return;
    const lines = guestLinesRef.current;
    if (lines.length === 0) return;
    mergingRef.current = true;
    void (async () => {
      const plan = guestMergePlan(lines);
      const refused = new Set<string>();
      for (const step of plan) {
        try {
          await getApiClient().operations.addCartItem({ body: step });
        } catch {
          refused.add(`${step.storeId}:${step.variantId}`);
        }
      }
      const remaining = guestLinesRef.current.filter((line) =>
        refused.has(`${line.storeId}:${line.variantId}`),
      );
      persistGuest(remaining);
      mergingRef.current = false;
      await refresh();
      if (refused.size === 0) {
        toast.push(t('web.cart.guestMerged'), 'success');
      } else {
        toast.push(t('web.cart.guestMergeFailed', { count: refused.size }), 'error');
      }
    })();
  }, [sessionStatus, guestLoaded, guestLines, persistGuest, refresh, toast, t]);

  const applyCart = useCallback(
    async (response: CartResponse) => {
      const merged = mergeCartResponse(cartsRef.current, response);
      if (merged === null) {
        await refresh();
        return;
      }
      setServerCarts(merged);
      setStatus('ready');
      setSelectedStoreId((current) =>
        response.cart !== null && response.items.length > 0 ? response.storeId : current,
      );
    },
    [refresh],
  );

  const addGuest = useCallback(
    async (input: Omit<GuestCartLine, 'addedAt'>): Promise<boolean> => {
      // Re-judge against the live catalog first (feed cards carry
      // no unit/rules); a transport failure falls back to the
      // caller's snapshot so offline guest adds still work.
      let judged = input;
      try {
        const product = await getApiClient().operations.getPublicProduct({
          path: { id: input.productId },
        });
        const hydrated = hydrateGuestLines(
          [{ ...input, addedAt: new Date().toISOString() }],
          product,
        );
        const line = hydrated[0];
        if (line === undefined || line.snapshot.availableUnits === '0') return false;
        judged = line;
      } catch (caught) {
        if (renderApiError(caught, locale).code === 'NOT_FOUND') return false;
      }
      const result = addGuestLine(guestLinesRef.current, judged);
      if (!result.ok) return false;
      persistGuest(result.lines);
      setSelectedStoreId(input.storeId);
      return true;
    },
    [locale, persistGuest],
  );

  const setGuestQuantity = useCallback(
    (itemId: string, quantity: string): boolean => {
      const next = setGuestLineQuantity(guestLinesRef.current, itemId, quantity);
      if (next === null) return false;
      persistGuest(next);
      return true;
    },
    [persistGuest],
  );

  const removeGuest = useCallback(
    (itemId: string) => {
      persistGuest(removeGuestLine(guestLinesRef.current, itemId));
    },
    [persistGuest],
  );

  const clearGuest = useCallback(
    (storeId: string) => {
      persistGuest(clearGuestStore(guestLinesRef.current, storeId));
    },
    [persistGuest],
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
      status: isGuest && !guestLoaded ? 'idle' : status,
      carts,
      error,
      badgeCount: cartBadgeCount(carts),
      isGuest,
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
      addGuest,
      setGuestQuantity,
      removeGuest,
      clearGuest,
      acknowledgedPrices,
      acceptPrices,
    }),
    [
      status,
      isGuest,
      guestLoaded,
      carts,
      error,
      selectedStoreId,
      drawerOpen,
      refresh,
      applyCart,
      addGuest,
      setGuestQuantity,
      removeGuest,
      clearGuest,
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
