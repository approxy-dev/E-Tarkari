import { ApiClientError } from '@etarkari/shared/api-types';
import { createTranslator } from '@etarkari/shared/i18n';
import { describe, expect, it } from 'vitest';
import {
  addAlreadyApplied,
  backoffDelayMs,
  connectivityReduce,
  emptyLocationQueue,
  enqueueCartMutation,
  enqueueLocationPoint,
  initialConnectivityState,
  isCacheableKey,
  isNetworkFailure,
  isPrivateCacheKey,
  judgeDraftOnReconnect,
  locationFlushDecision,
  offlineBannerVisible,
  parseCartQueue,
  parseCheckoutDraft,
  queueableBlockers,
  ReadCache,
  replayCartQueue,
  retryClassFor,
  serializeCartQueue,
  sanitizeForCache,
  serializeCheckoutDraft,
  serverActionBlocked,
  shouldRefreshOnReconnect,
  withRetry,
  type CartMutation,
  type CheckoutDraft,
  type ConnectivityState,
} from './offline';

/**
 * T10.09 pure logic: connectivity hysteresis, retry
 * classification/backoff, read-cache bounds/LRU/refusals,
 * cart-queue coalescing/ordering/replay conflicts, checkout
 * draft lifecycle with idempotency-key stability, location
 * queue bounds/flush decision, and the new bilingual strings.
 */

function networkError(): ApiClientError {
  return new ApiClientError({
    code: 'INTERNAL_ERROR',
    status: 0,
    messageKey: 'errors.INTERNAL_ERROR',
  } as never);
}

function serverError(status: number, code = 'VALIDATION_ERROR'): ApiClientError {
  return new ApiClientError({ code, status, messageKey: `errors.${code}` } as never);
}

describe('connectivity machine', () => {
  it('one failure is suspect without a banner; two declare offline', () => {
    let state: ConnectivityState = initialConnectivityState;
    state = connectivityReduce(state, { type: 'request-network-failure', atMs: 1 });
    expect(state.status).toBe('suspect');
    expect(offlineBannerVisible(state)).toBe(false);
    state = connectivityReduce(state, { type: 'request-network-failure', atMs: 2 });
    expect(state.status).toBe('offline');
    expect(offlineBannerVisible(state)).toBe(true);
  });

  it('any answered request clears offline and resets failures', () => {
    let state = connectivityReduce(initialConnectivityState, {
      type: 'source',
      connected: false,
      atMs: 1,
    });
    expect(state.status).toBe('offline');
    state = connectivityReduce(state, { type: 'request-success', atMs: 2 });
    expect(state).toMatchObject({ status: 'online', consecutiveFailures: 0, lastSuccessAtMs: 2 });
  });

  it('source reconnect only reaches suspect; one failure re-declares offline', () => {
    let state = connectivityReduce(initialConnectivityState, {
      type: 'source',
      connected: false,
      atMs: 1,
    });
    state = connectivityReduce(state, { type: 'source', connected: true, atMs: 2 });
    expect(state.status).toBe('suspect');
    expect(offlineBannerVisible(state)).toBe(false);
    state = connectivityReduce(state, { type: 'request-network-failure', atMs: 3 });
    expect(state.status).toBe('offline');
  });

  it('unknown source readings change nothing', () => {
    const state = connectivityReduce(initialConnectivityState, {
      type: 'source',
      connected: null,
      atMs: 1,
    });
    expect(state).toBe(initialConnectivityState);
  });

  it('classifies transport failures apart from server answers', () => {
    expect(isNetworkFailure(networkError())).toBe(true);
    expect(isNetworkFailure(serverError(500, 'INTERNAL_ERROR'))).toBe(false);
    expect(isNetworkFailure(new TypeError('Network request failed'))).toBe(true);
    expect(isNetworkFailure(new Error('boom'))).toBe(false);
  });
});

describe('retry classification', () => {
  it('only semantically-idempotent operations retry automatically', () => {
    expect(retryClassFor('read')).toBe('automatic');
    expect(retryClassFor('cart-update')).toBe('automatic');
    expect(retryClassFor('cart-remove')).toBe('automatic');
    expect(retryClassFor('location-ping')).toBe('automatic');
    expect(retryClassFor('cart-add')).toBe('manual');
    expect(retryClassFor('place-order')).toBe('manual-confirm');
    expect(retryClassFor('delivery-code-verify')).toBe('never-queue');
    expect(retryClassFor('payout-request')).toBe('manual');
  });

  it('backoff grows, caps, jitters and honours Retry-After as a floor', () => {
    expect(backoffDelayMs(0, 0)).toBe(250);
    expect(backoffDelayMs(0, 1)).toBe(500);
    expect(backoffDelayMs(3, 1)).toBe(4000);
    expect(backoffDelayMs(20, 1)).toBe(30_000);
    expect(backoffDelayMs(0, 0, 10)).toBe(10_000);
  });

  it('withRetry retries reads through transport failures', async () => {
    let calls = 0;
    const result = await withRetry(
      'read',
      async () => {
        calls += 1;
        if (calls < 3) throw networkError();
        return 'ok';
      },
      { sleep: async () => undefined, random: () => 0 },
    );
    expect(result).toBe('ok');
    expect(calls).toBe(3);
  });

  it('withRetry never retries a classified refusal or a manual operation', async () => {
    let readCalls = 0;
    await expect(
      withRetry(
        'read',
        async () => {
          readCalls += 1;
          throw serverError(422);
        },
        { sleep: async () => undefined },
      ),
    ).rejects.toBeInstanceOf(ApiClientError);
    expect(readCalls).toBe(1);

    let placeCalls = 0;
    await expect(
      withRetry(
        'place-order',
        async () => {
          placeCalls += 1;
          throw networkError();
        },
        { sleep: async () => undefined },
      ),
    ).rejects.toBeInstanceOf(ApiClientError);
    expect(placeCalls).toBe(1);
  });
});

describe('read cache', () => {
  it('allowlist admits offline-surfing keys and refuses the rest', () => {
    expect(isCacheableKey('banners')).toBe(true);
    expect(isCacheableKey('home-feed|27.71720,85.32400')).toBe(true);
    expect(isCacheableKey('stores|nopin|')).toBe(true);
    expect(isCacheableKey('catalog|store-1')).toBe(true);
    expect(isCacheableKey('catalog|cross|27.71720,85.32400')).toBe(true);
    expect(isCacheableKey('product|p-1')).toBe(true);
    expect(isCacheableKey('favorites')).toBe(true);
    expect(isCacheableKey('carts')).toBe(true);
    expect(isCacheableKey('orders|all')).toBe(true);
    expect(isCacheableKey('order|o-1')).toBe(true);
    expect(isCacheableKey('account-profile')).toBe(true);
    expect(isCacheableKey('addresses')).toBe(true);
    expect(isCacheableKey('rider-profile')).toBe(true);
    expect(isCacheableKey('rider-packages')).toBe(true);
    expect(isCacheableKey('rider-current')).toBe(true);
    expect(isCacheableKey('rider-balance')).toBe(true);
    expect(isCacheableKey('rider-earnings')).toBe(true);
    expect(isCacheableKey('wallet')).toBe(false);
    expect(isCacheableKey('store|signed-url')).toBe(false);
    expect(isCacheableKey('kyc-documents')).toBe(false);
    expect(isCacheableKey('auth-token')).toBe(false);
  });

  it('private entries are exactly the signed-in surfaces', () => {
    expect(isPrivateCacheKey('orders|all')).toBe(true);
    expect(isPrivateCacheKey('carts')).toBe(true);
    expect(isPrivateCacheKey('rider-earnings')).toBe(true);
    expect(isPrivateCacheKey('home-feed|pin')).toBe(false);
    expect(isPrivateCacheKey('catalog|s1')).toBe(false);
    expect(isPrivateCacheKey('categories')).toBe(false);
  });

  it('serves stale-while-revalidate with honest age and staleness', () => {
    let now = 1_000;
    const cache = new ReadCache(10, 10_000, () => now);
    expect(cache.set('banners', [{ id: 'b1' }])).toBe(true);
    now += 60_000;
    const fresh = cache.get('banners', 120_000);
    expect(fresh).toMatchObject({ ageMs: 60_000, stale: false, storedAtMs: 1_000 });
    const stale = cache.get('banners', 30_000);
    expect(stale?.stale).toBe(true);
    now += 8 * 24 * 60 * 60_000;
    expect(cache.get('banners')).toBeNull();
  });

  it('strips secret-shaped fields before storage, never persisting them', () => {
    const cache = new ReadCache();
    expect(cache.set('order|o1', { id: 'o1', deliveryCode: '1234' })).toBe(true);
    expect(cache.get('order|o1')?.data).toEqual({ id: 'o1' });
    expect(cache.serialize()).not.toContain('1234');
    expect(cache.set('product|p1', { signedUrl: 'https://x', nameEn: 'Tomato' })).toBe(true);
    expect(cache.get('product|p1')?.data).toEqual({ nameEn: 'Tomato' });
    expect(cache.set('rider-profile', { id: 'r1', documents: [{ url: 'https://x' }] })).toBe(true);
    expect(cache.get('rider-profile')?.data).toEqual({ id: 'r1', documents: [] });
    expect(
      sanitizeForCache({ nested: [{ accessToken: 't', refreshToken: 'r', keep: 1 }] }),
    ).toEqual({ nested: [{ keep: 1 }] });
  });

  it('offline surf: persisted copy hydrates and serves with no network', () => {
    let now = 10_000;
    const online = new ReadCache(120, 2_000_000, () => now);
    online.set('home-feed|pin', { categories: [{ id: 'c1' }], nearbyStores: [{ id: 's1' }] });
    online.set('orders|all', { items: [{ id: 'o1' }], nextCursor: null });
    online.set('rider-packages', { items: [{ orderId: 'o1' }] });
    const persisted = online.serialize();

    // Cold start, no connection: a fresh cache over the same disk copy.
    now += 3 * 24 * 60 * 60_000;
    const offline = new ReadCache(120, 2_000_000, () => now);
    expect(offline.hasSavedData).toBe(false);
    expect(offline.get('home-feed|pin')).toBeNull();
    expect(offline.hydrate(persisted)).toBe(3);
    expect(offline.hasSavedData).toBe(true);
    expect(offline.get('home-feed|pin')?.data).toMatchObject({
      nearbyStores: [{ id: 's1' }],
    });
    expect(offline.get('orders|all')?.storedAtMs).toBe(10_000);
    expect(offline.get('rider-packages')).not.toBeNull();
  });

  it('clearPrivate wipes signed-in data and keeps the public catalog', () => {
    const cache = new ReadCache();
    cache.set('home-feed|pin', { categories: [] });
    cache.set('orders|all', { items: [] });
    cache.set('carts', []);
    cache.set('rider-balance', { earningsUnpaid: '10.00' });
    cache.clearPrivate();
    expect(cache.get('home-feed|pin')).not.toBeNull();
    expect(cache.get('orders|all')).toBeNull();
    expect(cache.get('carts')).toBeNull();
    expect(cache.get('rider-balance')).toBeNull();
  });

  it('blocks server actions only when declared offline; reconnect refreshes', () => {
    expect(serverActionBlocked(true)).toBe(true);
    expect(serverActionBlocked(false)).toBe(false);
    expect(shouldRefreshOnReconnect('offline', 'online')).toBe(true);
    expect(shouldRefreshOnReconnect('suspect', 'online')).toBe(true);
    expect(shouldRefreshOnReconnect('online', 'online')).toBe(false);
    expect(shouldRefreshOnReconnect('offline', 'suspect')).toBe(false);
  });

  it('evicts least-recently-used beyond entry and byte bounds', () => {
    const cache = new ReadCache(3, 1_000_000, () => 0);
    cache.set('banners', [1]);
    cache.set('categories', [2]);
    cache.set('favorites', [3]);
    cache.get('banners'); // touch: categories is now oldest
    cache.set('carts', [4]);
    expect(cache.get('categories')).toBeNull();
    expect(cache.get('banners')).not.toBeNull();
    expect(cache.size).toBe(3);

    const small = new ReadCache(100, 40, () => 0);
    small.set('banners', { payload: 'x'.repeat(20) });
    small.set('categories', { payload: 'y'.repeat(20) });
    expect(small.size).toBe(1);
    expect(small.get('banners')).toBeNull();
  });

  it('invalidates by prefix and round-trips through persistence', () => {
    let now = 5_000;
    const cache = new ReadCache(10, 10_000, () => now);
    cache.set('catalog|s1', { items: [1] });
    cache.set('catalog|s2', { items: [2] });
    cache.set('banners', []);
    cache.invalidate('catalog|');
    expect(cache.size).toBe(1);

    cache.set('store|s1', { id: 's1' });
    const restored = new ReadCache(10, 10_000, () => now);
    expect(restored.hydrate(cache.serialize())).toBe(2);
    expect(restored.get('store|s1')?.data).toEqual({ id: 's1' });

    now += 8 * 24 * 60 * 60_000;
    const expired = new ReadCache(10, 10_000, () => now);
    expect(expired.hydrate(cache.serialize())).toBe(0);
    expect(restored.hydrate('not json')).toBe(0);
    expect(restored.hydrate('[{"key":"wallet","data":{},"storedAtMs":5000}]')).toBe(0);
  });
});

const add = (variantId: string, quantity = '1'): CartMutation => ({
  kind: 'add',
  storeId: 's1',
  variantId,
  quantity,
  baseQuantity: '0',
  queuedAtMs: 1,
});
const update = (itemId: string, quantity: string): CartMutation => ({
  kind: 'update',
  storeId: 's1',
  itemId,
  quantity,
  queuedAtMs: 1,
});
const remove = (itemId: string): CartMutation => ({
  kind: 'remove',
  storeId: 's1',
  itemId,
  queuedAtMs: 1,
});

describe('cart mutation queue', () => {
  it('coalesces updates and removals without reordering adds', () => {
    let queue: CartMutation[] = [];
    queue = enqueueCartMutation(queue, add('v1'));
    queue = enqueueCartMutation(queue, update('i1', '2'));
    queue = enqueueCartMutation(queue, update('i1', '3'));
    expect(queue).toHaveLength(2);
    expect(queue[1]).toMatchObject({ kind: 'update', quantity: '3' });
    queue = enqueueCartMutation(queue, remove('i1'));
    expect(queue.map((mutation) => mutation.kind)).toEqual(['add', 'remove']);
  });

  it('clear drops that store\u2019s queued adds/updates only', () => {
    let queue: CartMutation[] = [add('v1'), update('i1', '2'), remove('i2')];
    queue = enqueueCartMutation(queue, { kind: 'clear', storeId: 's1', queuedAtMs: 2 });
    expect(queue.map((mutation) => mutation.kind)).toEqual(['remove', 'clear']);
  });

  it('replays in order and surfaces server conflicts without blocking later intent', async () => {
    const seen: string[] = [];
    const outcome = await replayCartQueue(
      [add('v1'), update('i1', '2'), remove('i2')],
      async (m) => {
        seen.push(m.kind);
        if (m.kind === 'update') throw serverError(422, 'INSUFFICIENT_STOCK');
        return m.kind;
      },
    );
    expect(seen).toEqual(['add', 'update', 'remove']);
    expect(outcome.applied).toBe(2);
    expect(outcome.remaining).toEqual([]);
    expect(outcome.conflicts).toHaveLength(1);
    expect(outcome.conflicts[0]?.code).toBe('INSUFFICIENT_STOCK');
    expect(outcome.stoppedOffline).toBe(false);
  });

  it('a transport failure stops replay with order preserved', async () => {
    const outcome = await replayCartQueue([add('v1'), update('i1', '2')], async (m) => {
      if (m.kind === 'add') return 'ok';
      throw networkError();
    });
    expect(outcome.applied).toBe(1);
    expect(outcome.stoppedOffline).toBe(true);
    expect(outcome.remaining).toEqual([update('i1', '2')]);
  });

  it('serializes and parses with validation', () => {
    const queue = [add('v1'), update('i1', '1.5')];
    expect(parseCartQueue(serializeCartQueue(queue))).toEqual(queue);
    expect(parseCartQueue('[{"kind":"add","storeId":"s1"}]')).toEqual([]);
    expect(parseCartQueue('garbage')).toEqual([]);
    expect(parseCartQueue(null)).toEqual([]);
  });

  it('reconciles a replayed add against its base quantity', () => {
    expect(addAlreadyApplied('2', '1', '1')).toBe(true);
    expect(addAlreadyApplied('1', '1', '1')).toBe(false);
    expect(addAlreadyApplied('1.5', '0.5', '1')).toBe(true);
    expect(addAlreadyApplied(null, '0', '1')).toBe(false);
    expect(addAlreadyApplied('x', '0', '1')).toBe(false);
  });
});

const draft: CheckoutDraft = {
  storeId: 's1',
  cartId: 'c1',
  addressId: 'a1',
  offerCode: null,
  paymentMethod: 'cod',
  scheduledFor: null,
  deliveryInstructions: 'ring twice',
  idempotencyKey: 'mobile-12345678-1234-4234-8234-123456789abc',
  fingerprint: 'fp-1',
  quotedTotal: '430.00',
  createdAtMs: 1_000,
};

describe('checkout draft', () => {
  it('round-trips with the idempotency key intact', () => {
    const parsed = parseCheckoutDraft(serializeCheckoutDraft(draft));
    expect(parsed).toEqual(draft);
    expect(parsed?.idempotencyKey).toBe(draft.idempotencyKey);
  });

  it('rejects malformed drafts, including a malformed key', () => {
    expect(parseCheckoutDraft(null)).toBeNull();
    expect(parseCheckoutDraft('{}')).toBeNull();
    expect(parseCheckoutDraft(JSON.stringify({ ...draft, idempotencyKey: 'short' }))).toBeNull();
    expect(parseCheckoutDraft(JSON.stringify({ ...draft, quotedTotal: '430' }))).toBeNull();
    expect(parseCheckoutDraft(JSON.stringify({ ...draft, paymentMethod: 'card' }))).toBeNull();
  });

  it('only quote/config blockers may queue offline', () => {
    expect(queueableBlockers([])).toBe(true);
    expect(queueableBlockers(['quote-not-fresh', 'config-unknown'])).toBe(true);
    expect(queueableBlockers(['maintenance'])).toBe(false);
    expect(queueableBlockers(['no-address'])).toBe(false);
    expect(queueableBlockers(['price-changed'])).toBe(false);
    expect(queueableBlockers(['wallet-insufficient'])).toBe(false);
  });

  it('reconnect judgement: confirm, totals-changed, cart-changed, expired', () => {
    expect(judgeDraftOnReconnect(draft, 'fp-1', '430.00', 2_000)).toEqual({
      kind: 'confirm',
      totalsChanged: false,
    });
    expect(judgeDraftOnReconnect(draft, 'fp-1', '455.00', 2_000)).toEqual({
      kind: 'confirm',
      totalsChanged: true,
    });
    expect(judgeDraftOnReconnect(draft, 'fp-2', '430.00', 2_000)).toEqual({
      kind: 'cart-changed',
    });
    expect(judgeDraftOnReconnect(draft, null, null, 2_000)).toEqual({ kind: 'cart-changed' });
    expect(judgeDraftOnReconnect(draft, 'fp-1', '430.00', 1_000 + 25 * 60 * 60_000)).toEqual({
      kind: 'expired',
    });
  });
});

describe('rider location queue', () => {
  it('bounds to the latest points and counts drops', () => {
    let queue = emptyLocationQueue;
    for (let index = 0; index < 25; index += 1) {
      queue = enqueueLocationPoint(queue, {
        latitude: 28 + index / 1000,
        longitude: 80,
        atMs: index,
      });
    }
    expect(queue.points).toHaveLength(20);
    expect(queue.droppedCount).toBe(5);
    expect(queue.points[0]?.atMs).toBe(5);
    expect(queue.points[19]?.atMs).toBe(24);
  });

  it('flush sends only the newest point, respecting the ping interval', () => {
    let queue = emptyLocationQueue;
    queue = enqueueLocationPoint(queue, { latitude: 28.1, longitude: 80.1, atMs: 1 });
    queue = enqueueLocationPoint(queue, { latitude: 28.2, longitude: 80.2, atMs: 2 });

    const tooEarly = locationFlushDecision(queue, 10_000, 5_000, 15_000);
    expect(tooEarly.send).toBeNull();
    expect(tooEarly.queue.points).toHaveLength(2);

    const flush = locationFlushDecision(queue, 25_000, 5_000, 15_000);
    expect(flush.send).toMatchObject({ latitude: 28.2, atMs: 2 });
    expect(flush.supersededCount).toBe(1);
    expect(flush.queue.points).toEqual([]);

    expect(locationFlushDecision(emptyLocationQueue, 0, null, 0).send).toBeNull();
  });
});

describe('offline strings', () => {
  it('resolve in English and Nepali', () => {
    const keys = [
      'common.offline',
      'mobile.offlineBody',
      'mobile.savedData',
      'mobile.savedDataOffline',
      'mobile.cartChangeQueued',
      'mobile.checkoutQueuedTitle',
      'mobile.checkoutConfirmPlace',
      'mobile.checkoutDiscardDraft',
      'mobile.checkoutDraftReady',
      'mobile.riderCodeNeedsConnection',
      'mobile.offlineEmptyTitle',
      'mobile.offlineEmptyBody',
      'mobile.needsConnection',
      'mobile.offlineActionBlocked',
    ];
    for (const locale of ['en', 'ne'] as const) {
      const t = createTranslator(locale);
      for (const key of keys) {
        expect(t(key as never), `${locale}:${key}`).not.toBe(key);
      }
      expect(t('mobile.cartPendingSync' as never, { count: 2 })).toContain('2');
      expect(
        t('mobile.checkoutTotalsChanged' as never, { was: '430.00', now: '455.00' }),
      ).toContain('455.00');
      expect(t('mobile.savedDataAt' as never, { time: '9:41' })).toContain('9:41');
    }
  });
});
