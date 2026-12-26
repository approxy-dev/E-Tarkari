import { ApiClientError } from '@etarkari/shared/api-types';
import { isValidIdempotencyKey, type PaymentMethod, type PlaceBlocker } from './checkout';

/**
 * Offline / resilience logic (T10.09): the pure decisions behind
 * connectivity inference, the read cache, the cart-mutation queue,
 * the queue-and-confirm checkout draft, the rider location queue
 * and retry classification. Providers and screens only wire these
 * to the network and storage; every rule that could double-place
 * an order or silently drop a customer's intent is decided here
 * and unit-tested.
 *
 * Connectivity is *inferred* from request outcomes and corroborated
 * by a platform source: NetInfo (`@react-native-community/netinfo`)
 * on native and the web online/offline events on web, both wired in
 * connectivity-provider.tsx. Persistence goes through
 * persistent-store.ts (AsyncStorage, with web/memory fallbacks).
 * Nothing here invents connectivity, coordinates or server state.
 */

// ---- connectivity state machine ---------------------------------------------------

/**
 * Hysteresis is the point: one failed request is `suspect` (no
 * banner, no behaviour change — a single timeout on a flaky link
 * must not flap the UI), two consecutive transport failures are
 * `offline` (banner + queueing), and any answered request — even
 * a 500, the server demonstrably answered — returns to `online`.
 * A real connectivity source (NetInfo on native, the web
 * online/offline events on web) can declare `offline` at once, but
 * its "back online" only reaches `suspect`: a probe or a real
 * request must succeed before the app trusts the link again, and
 * one failure from there re-declares `offline` immediately.
 */
export type ConnectivityStatus = 'online' | 'suspect' | 'offline';

export interface ConnectivityState {
  status: ConnectivityStatus;
  consecutiveFailures: number;
  lastSuccessAtMs: number | null;
  lastFailureAtMs: number | null;
}

export const initialConnectivityState: ConnectivityState = {
  status: 'online',
  consecutiveFailures: 0,
  lastSuccessAtMs: null,
  lastFailureAtMs: null,
};

/** Consecutive transport failures before the offline banner shows. */
export const OFFLINE_FAILURE_THRESHOLD = 2;

export type ConnectivityEvent =
  | { type: 'request-success'; atMs: number }
  | { type: 'request-network-failure'; atMs: number }
  | { type: 'source'; connected: boolean | null; atMs: number };

export function connectivityReduce(
  state: ConnectivityState,
  event: ConnectivityEvent,
): ConnectivityState {
  switch (event.type) {
    case 'request-success':
      return {
        status: 'online',
        consecutiveFailures: 0,
        lastSuccessAtMs: event.atMs,
        lastFailureAtMs: state.lastFailureAtMs,
      };
    case 'request-network-failure': {
      const failures = state.consecutiveFailures + 1;
      return {
        status: failures >= OFFLINE_FAILURE_THRESHOLD ? 'offline' : 'suspect',
        consecutiveFailures: failures,
        lastSuccessAtMs: state.lastSuccessAtMs,
        lastFailureAtMs: event.atMs,
      };
    }
    case 'source': {
      if (event.connected === null) return state;
      if (!event.connected) {
        return {
          ...state,
          status: 'offline',
          consecutiveFailures: Math.max(state.consecutiveFailures, OFFLINE_FAILURE_THRESHOLD),
          lastFailureAtMs: event.atMs,
        };
      }
      if (state.status === 'offline') {
        // Link claims to be back; trust it only after a success.
        // One failure from here re-declares offline (failures = 1).
        return { ...state, status: 'suspect', consecutiveFailures: 1 };
      }
      return state;
    }
  }
}

/** The banner shows only for declared offline, never for suspect. */
export function offlineBannerVisible(state: ConnectivityState): boolean {
  return state.status === 'offline';
}

/**
 * Whether a failure means "no answer arrived" (transport), as
 * opposed to the server answering with an error. The shared
 * client marks transport failures `status: 0` (errors.ts); a raw
 * fetch TypeError/AbortError is the same fact before wrapping.
 */
export function isNetworkFailure(error: unknown): boolean {
  if (error instanceof ApiClientError) return error.status === 0;
  if (typeof error === 'object' && error !== null) {
    const candidate = error as { status?: unknown; name?: unknown };
    if (candidate.status === 0) return true;
    if (candidate.name === 'AbortError') return true;
  }
  return error instanceof TypeError;
}

// ---- retry classification -----------------------------------------------------------

/**
 * Which operations may retry automatically. Only operations whose
 * repetition is semantically a no-op (reads, absolute-quantity
 * cart PATCH, cart/favorite removal, location ping — the server
 * keeps the latest pin) retry on their own. Everything that
 * spends something — a delivery-code attempt, an offer accept, a
 * payout — is manual. Placing an order is replay-safe *because*
 * of its idempotency key, but it is still never automatic: the
 * queue-and-confirm rule means a human taps confirm after
 * reconnecting, every time.
 */
export type RetryClass = 'automatic' | 'manual' | 'manual-confirm' | 'never-queue';

export type OperationKind =
  | 'read'
  | 'cart-add'
  | 'cart-update'
  | 'cart-remove'
  | 'cart-clear'
  | 'favorite-add'
  | 'favorite-remove'
  | 'location-ping'
  | 'place-order'
  | 'payout-request'
  | 'delivery-code-verify'
  | 'assignment-action'
  | 'other-mutation';

export function retryClassFor(kind: OperationKind): RetryClass {
  switch (kind) {
    case 'read':
    case 'cart-update':
    case 'cart-remove':
    case 'cart-clear':
    case 'favorite-add':
    case 'favorite-remove':
    case 'location-ping':
      return 'automatic';
    case 'cart-add':
      // Adding is quantity-relative, so a blind retry after a lost
      // response could double the line. It queues offline (where
      // it provably never sent) and replays once, in order.
      return 'manual';
    case 'place-order':
      return 'manual-confirm';
    case 'delivery-code-verify':
      // Each attempt spends from the lockout budget; queueing or
      // auto-retrying could burn it without the rider present.
      return 'never-queue';
    default:
      return 'manual';
  }
}

/** Exponential backoff with full jitter, Retry-After as a floor. */
export function backoffDelayMs(
  attempt: number,
  jitter01: number,
  retryAfterSeconds: number | null = null,
): number {
  const base = Math.min(30_000, 500 * 2 ** Math.max(0, attempt));
  const jittered = Math.round(base * (0.5 + Math.min(1, Math.max(0, jitter01)) * 0.5));
  const floor = retryAfterSeconds === null ? 0 : retryAfterSeconds * 1000;
  return Math.max(jittered, floor);
}

export interface RetryOptions {
  maxAttempts?: number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

/**
 * Runs `work`, retrying only transport/server failures and only
 * when the operation's class allows it. A classified refusal
 * (4xx) is the server's answer and is never retried.
 */
export async function withRetry<T>(
  kind: OperationKind,
  work: () => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const maxAttempts = options.maxAttempts ?? 3;
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const random = options.random ?? Math.random;
  let attempt = 0;
  for (;;) {
    try {
      return await work();
    } catch (error) {
      attempt += 1;
      const status = error instanceof ApiClientError ? error.status : null;
      const retryableFailure =
        isNetworkFailure(error) || status === 429 || (status !== null && status >= 500);
      if (retryClassFor(kind) !== 'automatic' || !retryableFailure || attempt >= maxAttempts) {
        throw error;
      }
      const retryAfter = error instanceof ApiClientError ? error.retryAfterSeconds : null;
      await sleep(backoffDelayMs(attempt - 1, random(), retryAfter));
    }
  }
}

// ---- read cache -----------------------------------------------------------------------

/**
 * Bounded stale-while-revalidate cache for offline surfing: home
 * feed, categories, stores, store detail, catalog, product,
 * offer, favorites, cart, orders/order detail, account basics
 * and addresses (customer); profile basics, dashboard figures,
 * packages, current delivery and earnings (rider). Entries carry
 * their fetch time so the UI can say "saved data, updated …"
 * honestly; a failed refresh keeps the saved copy instead of
 * blanking the screen, and a cold start with no connection
 * serves the persisted copy (config-gate.ts lets the app in
 * whenever saved data exists).
 *
 * The allowlist is deliberate: only the keys below may enter.
 * Secret-shaped payload fields (delivery code, tokens, signed
 * URLs, identity numbers, KYC documents) are stripped before
 * storage — never persisted, even under an allowed key — so an
 * order or rider profile can be surfed offline without its
 * secrets ever touching disk. Wallet balances are not cached.
 * Private entries (cart/orders/account/rider) are wiped on
 * sign-out; the public catalog stays so guests can keep surfing
 * offline (clearPrivate in persistent-store.ts).
 */
export const CACHE_DEFAULT_TTL_MS = 5 * 60_000;
/** Saved data older than this is dropped rather than shown. */
export const CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60_000;
export const CACHE_MAX_ENTRIES = 120;
export const CACHE_MAX_BYTES = 2_000_000;

const CACHEABLE_PREFIXES = [
  'banners',
  'categories',
  'home-feed',
  'home-stores',
  'stores',
  'store',
  'catalog',
  'product',
  'offer',
  'reviews',
  'favorites',
  'carts',
  'orders',
  'order',
  'account-profile',
  'addresses',
  'notifications',
  'rider-profile',
  'rider-packages',
  'rider-current',
  'rider-offers',
  'rider-available',
  'rider-today',
  'rider-balance',
  'rider-earnings',
  'rider-payouts',
  'rider-cod-ledger',
] as const;

/** Entries that belong to the signed-in person, not the public catalog. */
const PRIVATE_CACHE_PREFIXES = [
  'favorites',
  'carts',
  'orders',
  'order',
  'account-profile',
  'addresses',
  'notifications',
  'rider-profile',
  'rider-packages',
  'rider-current',
  'rider-offers',
  'rider-available',
  'rider-today',
  'rider-balance',
  'rider-earnings',
  'rider-payouts',
  'rider-cod-ledger',
] as const;

const FORBIDDEN_KEY_PARTS = ['token', 'secret', 'deliverycode', 'signed'] as const;

const FORBIDDEN_PAYLOAD_KEYS = new Set([
  'deliveryCode',
  'accessToken',
  'refreshToken',
  'pushToken',
  'signedUrl',
  'downloadUrl',
  'uploadUrl',
  'documentUrl',
  'citizenshipNumber',
  'licenseNumber',
  'documents',
]);

export function isCacheableKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z|]/g, '');
  if (FORBIDDEN_KEY_PARTS.some((part) => normalized.includes(part))) return false;
  return CACHEABLE_PREFIXES.some((prefix) => key === prefix || key.startsWith(`${prefix}|`));
}

/** True for entries wiped on sign-out (the public catalog survives). */
export function isPrivateCacheKey(key: string): boolean {
  return PRIVATE_CACHE_PREFIXES.some((prefix) => key === prefix || key.startsWith(`${prefix}|`));
}

/**
 * Deep copy with secret-shaped fields removed. Applied on every
 * cache write and hydrate, so a delivery code, token, signed URL
 * or KYC document list can never reach persistent storage even
 * when the API payload carries one.
 */
export function sanitizeForCache(value: unknown, depth = 0): unknown {
  if (depth > 12 || typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) return value.map((item) => sanitizeForCache(item, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (key === 'documents') {
      // Shape-preserving: profile UIs iterate the list; the KYC
      // document rows (and any URLs in them) never persist.
      out[key] = [];
      continue;
    }
    if (FORBIDDEN_PAYLOAD_KEYS.has(key) || /token$/i.test(key)) continue;
    out[key] = sanitizeForCache(nested, depth + 1);
  }
  return out;
}

/**
 * Whether a server action (place order, OTP send/verify, rider
 * accept/confirm/pickup/deliver, KYC submit, payout) must be
 * blocked right now. Declared offline blocks with a clean
 * bilingual message and nothing sent; suspect still tries, so a
 * single flaky request never locks the user out.
 */
export function serverActionBlocked(offline: boolean): boolean {
  return offline;
}

/** Auto-refresh trigger: the link demonstrably came back. */
export function shouldRefreshOnReconnect(
  previous: ConnectivityStatus,
  next: ConnectivityStatus,
): boolean {
  return previous !== 'online' && next === 'online';
}

export interface CacheHit<T> {
  data: T;
  storedAtMs: number;
  ageMs: number;
  /** Older than the caller's TTL: show it, but say it is saved data. */
  stale: boolean;
}

interface StoredEntry {
  data: unknown;
  storedAtMs: number;
  bytes: number;
}

export class ReadCache {
  private entries = new Map<string, StoredEntry>();
  private totalBytes = 0;
  private listeners = new Set<() => void>();

  constructor(
    private readonly maxEntries: number = CACHE_MAX_ENTRIES,
    private readonly maxBytes: number = CACHE_MAX_BYTES,
    private readonly now: () => number = Date.now,
  ) {}

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }

  get<T>(key: string, ttlMs: number = CACHE_DEFAULT_TTL_MS): CacheHit<T> | null {
    const entry = this.entries.get(key);
    if (entry === undefined) return null;
    const ageMs = this.now() - entry.storedAtMs;
    if (ageMs > CACHE_MAX_AGE_MS) {
      this.delete(key);
      return null;
    }
    // LRU touch: re-insert at the newest end.
    this.entries.delete(key);
    this.entries.set(key, entry);
    return {
      data: entry.data as T,
      storedAtMs: entry.storedAtMs,
      ageMs,
      stale: ageMs > ttlMs,
    };
  }

  /** Stores a sanitized copy; false when the key may not be cached. */
  set(key: string, data: unknown): boolean {
    if (!isCacheableKey(key)) return false;
    let serialized: string;
    try {
      serialized = JSON.stringify(sanitizeForCache(data));
    } catch {
      return false;
    }
    if (serialized === undefined || serialized.length > this.maxBytes) return false;
    const previous = this.entries.get(key);
    if (previous !== undefined) {
      this.totalBytes -= previous.bytes;
      this.entries.delete(key);
    }
    this.entries.set(key, {
      data: JSON.parse(serialized) as unknown,
      storedAtMs: this.now(),
      bytes: serialized.length,
    });
    this.totalBytes += serialized.length;
    while (this.entries.size > this.maxEntries || this.totalBytes > this.maxBytes) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.delete(oldest, false);
    }
    this.notify();
    return true;
  }

  private delete(key: string, notify = true): void {
    const entry = this.entries.get(key);
    if (entry === undefined) return;
    this.entries.delete(key);
    this.totalBytes -= entry.bytes;
    if (notify) this.notify();
  }

  /** Drops every entry whose key starts with `prefix` (mutation invalidation). */
  invalidate(prefix: string): void {
    let changed = false;
    for (const key of [...this.entries.keys()]) {
      if (key.startsWith(prefix)) {
        this.delete(key, false);
        changed = true;
      }
    }
    if (changed) this.notify();
  }

  clear(): void {
    if (this.entries.size === 0) return;
    this.entries.clear();
    this.totalBytes = 0;
    this.notify();
  }

  /** Drops private (signed-in) entries; the public catalog stays. */
  clearPrivate(): void {
    let changed = false;
    for (const key of [...this.entries.keys()]) {
      if (isPrivateCacheKey(key)) {
        this.delete(key, false);
        changed = true;
      }
    }
    if (changed) this.notify();
  }

  /** True when any saved copy exists (the offline cold-start gate). */
  get hasSavedData(): boolean {
    return this.entries.size > 0;
  }

  get size(): number {
    return this.entries.size;
  }

  serialize(): string {
    return JSON.stringify(
      [...this.entries.entries()].map(([key, entry]) => ({
        key,
        data: entry.data,
        storedAtMs: entry.storedAtMs,
      })),
    );
  }

  /** Loads a persisted snapshot; returns how many entries survived validation. */
  hydrate(raw: string | null | undefined): number {
    if (!raw) return 0;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return 0;
    }
    if (!Array.isArray(parsed)) return 0;
    let loaded = 0;
    for (const item of parsed) {
      if (typeof item !== 'object' || item === null) continue;
      const { key, data, storedAtMs } = item as Record<string, unknown>;
      if (typeof key !== 'string' || typeof storedAtMs !== 'number') continue;
      if (this.now() - storedAtMs > CACHE_MAX_AGE_MS) continue;
      if (!isCacheableKey(key)) continue;
      const clean = sanitizeForCache(data);
      const bytes = JSON.stringify(clean)?.length ?? 0;
      if (bytes === 0 || bytes > this.maxBytes) continue;
      const previous = this.entries.get(key);
      if (previous !== undefined) this.totalBytes -= previous.bytes;
      this.entries.delete(key);
      this.entries.set(key, { data: clean, storedAtMs, bytes });
      this.totalBytes += bytes;
      loaded += 1;
    }
    while (this.entries.size > this.maxEntries || this.totalBytes > this.maxBytes) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.delete(oldest, false);
    }
    return loaded;
  }
}

/** The app-wide read cache (one per process; persisted where storage exists). */
export const readCache = new ReadCache();

// ---- cart mutation queue ---------------------------------------------------------------

/**
 * Cart intent recorded while offline. The server cart stays
 * authoritative: queued mutations replay in order on reconnect
 * and the whole-cart envelope from each replay replaces local
 * state, so stock/price truth comes from the server, with any
 * refusal or warning surfaced rather than swallowed.
 *
 * Coalescing keeps the queue minimal without changing meaning:
 * a newer quantity for a line replaces the queued one, removing
 * a line drops its queued quantity changes, and clearing a store
 * drops that store's queued adds/updates. Adds never coalesce
 * (quantity-relative), and nothing reorders across stores.
 */
export type CartMutation =
  | {
      kind: 'add';
      storeId: string;
      variantId: string;
      quantity: string;
      /**
       * Line quantity when queued ('0' when absent). Add is
       * quantity-relative server-side, so replay reconciles
       * against this base: if the line already reached
       * base + quantity, a previous replay landed but its answer
       * was lost, and adding again would double the line.
       */
      baseQuantity: string;
      queuedAtMs: number;
    }
  | { kind: 'update'; storeId: string; itemId: string; quantity: string; queuedAtMs: number }
  | { kind: 'remove'; storeId: string; itemId: string; queuedAtMs: number }
  | { kind: 'clear'; storeId: string; queuedAtMs: number };

export const CART_QUEUE_MAX = 50;

export function enqueueCartMutation(
  queue: readonly CartMutation[],
  mutation: CartMutation,
): CartMutation[] {
  let next = [...queue];
  if (mutation.kind === 'update') {
    next = next.filter(
      (queued) => !(queued.kind === 'update' && queued.itemId === mutation.itemId),
    );
  } else if (mutation.kind === 'remove') {
    next = next.filter(
      (queued) =>
        !(queued.kind === 'update' && queued.itemId === mutation.itemId) &&
        !(queued.kind === 'remove' && queued.itemId === mutation.itemId),
    );
  } else if (mutation.kind === 'clear') {
    next = next.filter(
      (queued) =>
        !(
          queued.storeId === mutation.storeId &&
          (queued.kind === 'add' || queued.kind === 'update' || queued.kind === 'clear')
        ),
    );
  }
  next.push(mutation);
  // Bounded: the oldest intent drops first (the cart tab shows
  // the pending count, so a drop is never invisible for long).
  return next.slice(-CART_QUEUE_MAX);
}

export interface CartReplayConflict {
  mutation: CartMutation;
  /** Server error code that refused the replay (never prose). */
  code: string;
}

export interface CartReplayOutcome<R> {
  /** Mutations still queued (a transport failure stopped replay). */
  remaining: CartMutation[];
  applied: number;
  conflicts: CartReplayConflict[];
  /** Whole-cart envelopes from applied mutations, in order. */
  responses: R[];
  stoppedOffline: boolean;
}

/**
 * Replays the queue in order through `execute`. A transport
 * failure stops replay with the rest intact (order preserved for
 * the next reconnect); a server refusal drops only that mutation
 * and records a conflict to surface — one stale line must not
 * block every later intent.
 */
export async function replayCartQueue<R>(
  queue: readonly CartMutation[],
  execute: (mutation: CartMutation) => Promise<R>,
): Promise<CartReplayOutcome<R>> {
  const responses: R[] = [];
  const conflicts: CartReplayConflict[] = [];
  let applied = 0;
  for (let index = 0; index < queue.length; index += 1) {
    const mutation = queue[index] as CartMutation;
    try {
      responses.push(await execute(mutation));
      applied += 1;
    } catch (error) {
      if (isNetworkFailure(error)) {
        return {
          remaining: queue.slice(index),
          applied,
          conflicts,
          responses,
          stoppedOffline: true,
        };
      }
      conflicts.push({
        mutation,
        code: error instanceof ApiClientError ? error.code : 'INTERNAL_ERROR',
      });
    }
  }
  return { remaining: [], applied, conflicts, responses, stoppedOffline: false };
}

const QUANTITY_SHAPE = /^\d+(\.\d{1,3})?$/;

function quantityMilli(value: string): bigint | null {
  if (!QUANTITY_SHAPE.test(value)) return null;
  const [intPart = '0', fracPart = ''] = value.split('.');
  return BigInt(intPart) * 1000n + BigInt(fracPart.padEnd(3, '0') || '0');
}

/**
 * Whether a queued add already landed: the server line reached
 * base + added quantity. Judged in milli-units; malformed input
 * answers false (replay and let the server judge).
 */
export function addAlreadyApplied(
  currentQuantity: string | null,
  baseQuantity: string,
  addQuantity: string,
): boolean {
  if (currentQuantity === null) return false;
  const current = quantityMilli(currentQuantity);
  const base = quantityMilli(baseQuantity);
  const add = quantityMilli(addQuantity);
  if (current === null || base === null || add === null) return false;
  return current >= base + add;
}

function isCartMutation(value: unknown): value is CartMutation {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  if (typeof candidate.storeId !== 'string' || candidate.storeId === '') return false;
  if (typeof candidate.queuedAtMs !== 'number') return false;
  switch (candidate.kind) {
    case 'add':
      return (
        typeof candidate.variantId === 'string' &&
        candidate.variantId !== '' &&
        typeof candidate.quantity === 'string' &&
        QUANTITY_SHAPE.test(candidate.quantity) &&
        typeof candidate.baseQuantity === 'string' &&
        QUANTITY_SHAPE.test(candidate.baseQuantity)
      );
    case 'update':
      return (
        typeof candidate.itemId === 'string' &&
        candidate.itemId !== '' &&
        typeof candidate.quantity === 'string' &&
        QUANTITY_SHAPE.test(candidate.quantity)
      );
    case 'remove':
      return typeof candidate.itemId === 'string' && candidate.itemId !== '';
    case 'clear':
      return true;
    default:
      return false;
  }
}

export const CART_QUEUE_STORAGE_KEY = 'etarkari.offline.cartQueue.v1';

export function serializeCartQueue(queue: readonly CartMutation[]): string {
  return JSON.stringify(queue);
}

export function parseCartQueue(raw: string | null | undefined): CartMutation[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isCartMutation).slice(-CART_QUEUE_MAX);
  } catch {
    return [];
  }
}

// ---- checkout draft (queue-and-confirm) -------------------------------------------------

/**
 * A checkout the customer tried to place with no connection (or
 * whose placement answer was lost). It is *not* an order: nothing
 * is placed until the customer reconnects, sees a fresh quote,
 * and taps confirm — even when totals are unchanged. The
 * idempotency key minted for the original attempt travels with
 * the draft, so if the first attempt secretly landed, the confirm
 * replays that same order instead of creating a second one. That
 * key stability across the offline gap is the whole acceptance
 * criterion (airplane-mode checkout cannot duplicate).
 */
export interface CheckoutDraft {
  storeId: string;
  cartId: string;
  addressId: string;
  offerCode: string | null;
  paymentMethod: PaymentMethod;
  /** Scheduled delivery ISO instant, or null for ASAP (web parity). */
  scheduledFor: string | null;
  deliveryInstructions: string;
  idempotencyKey: string;
  /** Order fingerprint the key was minted for (checkout.ts). */
  fingerprint: string;
  /** Total the customer last saw, decimal string; null if never quoted. */
  quotedTotal: string | null;
  createdAtMs: number;
}

/** A draft older than this is review-from-scratch, not confirm. */
export const CHECKOUT_DRAFT_MAX_AGE_MS = 24 * 60 * 60_000;

export const CHECKOUT_DRAFT_STORAGE_KEY = 'etarkari.offline.checkoutDraft.v1';
export const READ_CACHE_STORAGE_KEY = 'etarkari.offline.readCache.v1';

const MONEY_SHAPE = /^-?\d+\.\d{2}$/;

export function serializeCheckoutDraft(draft: CheckoutDraft): string {
  return JSON.stringify(draft);
}

export function parseCheckoutDraft(raw: string | null | undefined): CheckoutDraft | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const payment = parsed.paymentMethod;
    if (
      typeof parsed.storeId !== 'string' ||
      parsed.storeId === '' ||
      typeof parsed.cartId !== 'string' ||
      parsed.cartId === '' ||
      typeof parsed.addressId !== 'string' ||
      parsed.addressId === '' ||
      !(parsed.offerCode === null || typeof parsed.offerCode === 'string') ||
      !(payment === 'cod' || payment === 'wallet' || payment === 'esewa' || payment === 'khalti') ||
      !(
        parsed.scheduledFor === undefined ||
        parsed.scheduledFor === null ||
        (typeof parsed.scheduledFor === 'string' && !Number.isNaN(Date.parse(parsed.scheduledFor)))
      ) ||
      typeof parsed.deliveryInstructions !== 'string' ||
      typeof parsed.idempotencyKey !== 'string' ||
      !isValidIdempotencyKey(parsed.idempotencyKey) ||
      typeof parsed.fingerprint !== 'string' ||
      parsed.fingerprint === '' ||
      !(
        parsed.quotedTotal === null ||
        (typeof parsed.quotedTotal === 'string' && MONEY_SHAPE.test(parsed.quotedTotal))
      ) ||
      typeof parsed.createdAtMs !== 'number'
    ) {
      return null;
    }
    return {
      storeId: parsed.storeId,
      cartId: parsed.cartId,
      addressId: parsed.addressId,
      offerCode: parsed.offerCode as string | null,
      paymentMethod: payment,
      scheduledFor: (parsed.scheduledFor as string | null | undefined) ?? null,
      deliveryInstructions: parsed.deliveryInstructions,
      idempotencyKey: parsed.idempotencyKey,
      fingerprint: parsed.fingerprint,
      quotedTotal: parsed.quotedTotal as string | null,
      createdAtMs: parsed.createdAtMs,
    };
  } catch {
    return null;
  }
}

/**
 * Blockers that still allow queueing a draft while offline. A
 * stale quote and an unknown config are exactly what reconnect
 * fixes; maintenance, no address, unaccepted price changes and
 * an unavailable/insufficient payment method are real refusals
 * the customer must resolve first — queueing past them would
 * promise an order the server will not take.
 */
export function queueableBlockers(blockers: readonly PlaceBlocker[]): boolean {
  return blockers.every((blocker) => blocker === 'quote-not-fresh' || blocker === 'config-unknown');
}

export type DraftReconnectJudgement =
  { kind: 'confirm'; totalsChanged: boolean } | { kind: 'cart-changed' } | { kind: 'expired' };

/**
 * What reconnect may do with a draft. Confirm is offered only
 * when the cart still fingerprints to the exact order the key
 * was minted for; a changed cart invalidates the draft (placing
 * a different order under the old key could conflict with a
 * secretly-landed original, and silently re-minting would break
 * the no-duplicate guarantee). Totals are compared as decimal
 * strings — the server's figures, never recomputed.
 */
export function judgeDraftOnReconnect(
  draft: CheckoutDraft,
  currentFingerprint: string | null,
  freshTotal: string | null,
  nowMs: number,
): DraftReconnectJudgement {
  if (nowMs - draft.createdAtMs > CHECKOUT_DRAFT_MAX_AGE_MS) return { kind: 'expired' };
  if (currentFingerprint === null || currentFingerprint !== draft.fingerprint) {
    return { kind: 'cart-changed' };
  }
  return {
    kind: 'confirm',
    totalsChanged: draft.quotedTotal !== null && freshTotal !== draft.quotedTotal,
  };
}

// ---- rider location queue -----------------------------------------------------------------

/**
 * Location points gathered while the link is down. The ping
 * endpoint (T6.03) moves the rider's *current* pin on every call
 * and appends to retained history at most once per 30 s, judged
 * server-side; it accepts no trail and no client timestamp.
 * Replaying a backlog would therefore walk the current pin
 * backwards through stale points and flood the history gate for
 * nothing. So the queue is bounded (latest points kept, oldest
 * dropped, count recorded for the UI) and a flush sends only the
 * newest point — the one dispatch and the customer need — once,
 * respecting the streamer's own throttle. Recorded decision,
 * docs/phase10-notes.md §9.
 */
export interface QueuedLocationPoint {
  latitude: number;
  longitude: number;
  atMs: number;
}

export interface LocationQueue {
  points: QueuedLocationPoint[];
  /** Points dropped by the bound since the last flush. */
  droppedCount: number;
}

export const LOCATION_QUEUE_MAX = 20;

export const emptyLocationQueue: LocationQueue = { points: [], droppedCount: 0 };

export function enqueueLocationPoint(
  queue: LocationQueue,
  point: QueuedLocationPoint,
): LocationQueue {
  const points = [...queue.points, point];
  const overflow = points.length - LOCATION_QUEUE_MAX;
  if (overflow <= 0) return { points, droppedCount: queue.droppedCount };
  return {
    points: points.slice(overflow),
    droppedCount: queue.droppedCount + overflow,
  };
}

export interface LocationFlushDecision {
  /** The single point to send now, or null to stay silent. */
  send: QueuedLocationPoint | null;
  /** Points the flush supersedes (all but the newest). */
  supersededCount: number;
  queue: LocationQueue;
}

/**
 * Decides a reconnect flush: send the newest point only, and
 * only when the streamer's minimum ping interval has passed
 * (the caller supplies it per mode). A too-early flush keeps the
 * queue intact for the next tick.
 */
export function locationFlushDecision(
  queue: LocationQueue,
  nowMs: number,
  lastSentAtMs: number | null,
  minIntervalMs: number,
): LocationFlushDecision {
  const newest = queue.points[queue.points.length - 1];
  if (newest === undefined) {
    return { send: null, supersededCount: 0, queue };
  }
  if (lastSentAtMs !== null && nowMs - lastSentAtMs < minIntervalMs) {
    return { send: null, supersededCount: 0, queue };
  }
  return {
    send: newest,
    supersededCount: queue.points.length - 1 + queue.droppedCount,
    queue: emptyLocationQueue,
  };
}
