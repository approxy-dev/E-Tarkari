import { createTranslator } from '@etarkari/shared/i18n';
import { describe, expect, it } from 'vitest';
import {
  collectsCash,
  createStreamerState,
  deliveryStage,
  distanceM,
  judgeDeliveryCode,
  judgeReasonText,
  liveOffers,
  mapClaimError,
  mapCodeError,
  mapOfferError,
  nextOfferExpiryClientMs,
  offerExpired,
  offerSecondsRemaining,
  opsPollDelayMs,
  opsPollingFor,
  paisaToMoneyString,
  riderOpsSurface,
  sanitizeDeliveryCode,
  serverOffsetMs,
  shouldStream,
  signedMoneyToPaisa,
  streamerFailed,
  streamerOfferFix,
  streamerSent,
  streamerTick,
  todaySummary,
  type RiderAssignmentOffer,
  type RiderBalance,
  type RiderCurrentOrder,
  type RiderEarning,
} from './rider-ops';

/**
 * T10.07 pure logic: the server-clock offer countdown and expiry
 * recovery, the location streamer throttle (T6.03 pacing), the
 * assignment state machine the screens render, delivery-code
 * entry/lockout mapping, claim/offer conflict mapping, reason
 * judgement and today's summary in integer paisa.
 */

const T0 = Date.parse('2026-12-14T12:00:00.000Z');

function offer(overrides: Partial<RiderAssignmentOffer> = {}): RiderAssignmentOffer {
  return {
    id: 'offer-1',
    orderId: 'order-1',
    orderNumber: '1001',
    status: 'offered',
    offeredAt: new Date(T0).toISOString(),
    expiresAt: new Date(T0 + 30_000).toISOString(),
    readyAt: new Date(T0 - 60_000).toISOString(),
    pickupDistanceM: 800,
    deliveryDistanceM: 2400,
    riderFeeEstimate: '85.50',
    orderTotal: '640.00',
    paymentMethod: 'cod',
    itemCount: 3,
    store: {
      id: 'store-1',
      nameEn: 'Fresh Mart',
      nameNe: 'फ्रेस मार्ट',
      addressText: 'Kathmandu-2',
      latitude: 28.6833,
      longitude: 80.6,
    },
    ...overrides,
  };
}

function currentOrder(overrides: Partial<RiderCurrentOrder> = {}): RiderCurrentOrder {
  return {
    orderId: 'order-1',
    orderNumber: '1001',
    status: 'rider_assigned',
    readyAt: new Date(T0).toISOString(),
    pickedUpAt: null,
    deliveryVerifiedAt: null,
    deliveryFailure: null,
    itemCount: 1,
    items: [],
    paymentMethod: 'cod',
    paymentStatus: 'pending',
    orderTotal: '640.00',
    codAmountToCollect: '640.00',
    riderFeeEstimate: '85.50',
    store: {
      id: 'store-1',
      nameEn: 'Fresh Mart',
      nameNe: 'फ्रेस मार्ट',
      addressText: 'Kathmandu-2',
      phone: '+9779800000000',
      latitude: 28.6833,
      longitude: 80.6,
    },
    dropOff: {
      customerFirstName: 'Sita',
      customerPhone: '+977********678',
      customerPhoneMasked: true,
      addressText: 'Kathmandu-5',
      instructions: null,
      latitude: 28.69,
      longitude: 80.61,
      distanceM: 2400,
    },
    ...overrides,
  };
}

describe('offer countdown (server clock)', () => {
  it('derives the offset from the Date header and ignores junk', () => {
    expect(serverOffsetMs(new Date(T0 + 5_000).toUTCString(), T0)).toBe(5_000);
    expect(serverOffsetMs(null, T0)).toBe(0);
    expect(serverOffsetMs('not a date', T0)).toBe(0);
  });

  it('counts down on the server clock, ceiling the last second', () => {
    const o = offer();
    expect(offerSecondsRemaining(o, T0, 0)).toBe(30);
    expect(offerSecondsRemaining(o, T0 + 29_500, 0)).toBe(1);
    expect(offerSecondsRemaining(o, T0 + 30_000, 0)).toBe(0);
    // Phone clock 20 s slow: server offset still expires on time.
    expect(offerSecondsRemaining(o, T0 + 10_000, 20_000)).toBe(0);
    expect(offerExpired(o, T0 + 10_000, 20_000)).toBe(true);
    // Phone clock 20 s fast: the offer is not cut short.
    expect(offerSecondsRemaining(o, T0 + 30_000, -20_000)).toBe(20);
  });

  it('keeps only live offers, soonest first, and names the recovery instant', () => {
    const later = offer({ id: 'b', expiresAt: new Date(T0 + 25_000).toISOString() });
    const sooner = offer({ id: 'a', expiresAt: new Date(T0 + 10_000).toISOString() });
    const lapsed = offer({ id: 'c', expiresAt: new Date(T0 - 1_000).toISOString() });
    const decided = offer({ id: 'd', status: 'rejected' });
    expect(liveOffers([later, lapsed, sooner, decided], T0, 0).map((o) => o.id)).toEqual([
      'a',
      'b',
    ]);
    expect(nextOfferExpiryClientMs([later, sooner], T0, 2_000)).toBe(T0 + 8_000);
    expect(nextOfferExpiryClientMs([lapsed], T0, 0)).toBeNull();
  });
});

describe('polling cadence', () => {
  it('sizes cadence to the buckets, backs off, honours Retry-After as a floor', () => {
    expect(opsPollDelayMs({ kind: 'offers', consecutiveFailures: 0 })).toBe(5_000);
    expect(opsPollDelayMs({ kind: 'available', consecutiveFailures: 0 })).toBe(15_000);
    expect(opsPollDelayMs({ kind: 'offers', consecutiveFailures: 2 })).toBe(20_000);
    expect(opsPollDelayMs({ kind: 'current', consecutiveFailures: 9 })).toBe(60_000);
    expect(opsPollDelayMs({ kind: 'offers', consecutiveFailures: 0, retryAfterSeconds: 45 })).toBe(
      45_000,
    );
  });

  it('polls offers/pull only online; current also offline when in hand', () => {
    expect(opsPollingFor('online', false)).toEqual({
      offers: true,
      available: true,
      current: true,
    });
    expect(opsPollingFor('busy', true)).toEqual({ offers: false, available: false, current: true });
    expect(opsPollingFor('offline', false)).toEqual({
      offers: false,
      available: false,
      current: false,
    });
    expect(opsPollingFor('offline', true).current).toBe(true);
  });
});

describe('location streamer throttle', () => {
  const home = { latitude: 28.6833, longitude: 80.6 };
  // ~111 m north.
  const moved = { latitude: 28.6843, longitude: 80.6 };
  // ~11 m north.
  const nudged = { latitude: 28.6834, longitude: 80.6 };

  it('measures distance sanely', () => {
    expect(distanceM(home, home)).toBe(0);
    expect(distanceM(home, moved)).toBeGreaterThan(100);
    expect(distanceM(home, moved)).toBeLessThan(125);
  });

  it('sends the first fix, then throttles by interval and distance', () => {
    let state = createStreamerState();
    const first = streamerOfferFix(state, home, T0, 'online');
    expect(first.send).toEqual(home);
    state = streamerSent(first.state, home, T0);

    // Moved far but inside the 15 s online interval: queued.
    const early = streamerOfferFix(state, moved, T0 + 5_000, 'online');
    expect(early.send).toBeNull();
    expect(early.state.pending?.pin).toEqual(moved);

    // Interval met and distance met: the queued fix flushes on tick.
    const flushed = streamerTick(early.state, T0 + 15_000, 'online', 'gps');
    expect(flushed.send).toEqual(moved);
    state = streamerSent(flushed.state, moved, T0 + 15_000);

    // Barely moved after the interval: still silent until heartbeat.
    const small = streamerOfferFix(
      state,
      { latitude: 28.6844, longitude: 80.6 },
      T0 + 35_000,
      'online',
    );
    expect(small.send).toBeNull();
    const heartbeat = streamerOfferFix(state, nudged, T0 + 75_000, 'online');
    expect(heartbeat.send).toEqual(nudged);
  });

  it('queues only the latest fix', () => {
    let state = streamerSent(createStreamerState(), home, T0);
    state = streamerOfferFix(state, moved, T0 + 1_000, 'busy').state;
    const latest = { latitude: 28.69, longitude: 80.61 };
    state = streamerOfferFix(state, latest, T0 + 2_000, 'busy').state;
    expect(state.pending?.pin).toEqual(latest);
    const flushed = streamerTick(state, T0 + 10_000, 'busy', 'gps');
    expect(flushed.send).toEqual(latest);
  });

  it('re-pings a manual area on the heartbeat but never a stale GPS pin', () => {
    const state = streamerSent(createStreamerState(), home, T0);
    expect(streamerTick(state, T0 + 59_000, 'online', 'manual').send).toBeNull();
    expect(streamerTick(state, T0 + 60_000, 'online', 'manual').send).toEqual(home);
    expect(streamerTick(state, T0 + 30_000, 'busy', 'manual').send).toEqual(home);
    expect(streamerTick(state, T0 + 120_000, 'online', 'gps').send).toBeNull();
  });

  it('backs off on failure with Retry-After as a floor, keeping the latest fix', () => {
    let state = streamerSent(createStreamerState(), home, T0);
    state = streamerFailed(state, moved, T0 + 15_000);
    expect(state.pending?.pin).toEqual(moved);
    expect(state.nextAttemptAtMs).toBe(T0 + 20_000);
    // Inside backoff nothing sends, even a far fix; it queues latest.
    const during = streamerOfferFix(state, nudged, T0 + 17_000, 'online');
    expect(during.send).toBeNull();
    expect(during.state.pending?.pin).toEqual(nudged);

    state = streamerFailed(state, moved, T0 + 20_000, 90);
    expect(state.nextAttemptAtMs).toBe(T0 + 110_000);
    const after = streamerTick(state, T0 + 110_000, 'online', 'gps');
    expect(after.send).toEqual(moved);
  });

  it('refuses unusable pins and streams only online/busy foregrounded', () => {
    const state = createStreamerState();
    expect(streamerOfferFix(state, { latitude: 0, longitude: 0 }, T0, 'online').send).toBeNull();
    expect(shouldStream('online', 'active')).toBe(true);
    expect(shouldStream('busy', 'active')).toBe(true);
    expect(shouldStream('online', 'background')).toBe(false);
    expect(shouldStream('offline', 'active')).toBe(false);
  });
});

describe('assignment state machine', () => {
  it('maps the current order to its stage', () => {
    expect(deliveryStage(currentOrder())).toBe('pickup');
    expect(deliveryStage(currentOrder({ status: 'picked_up' }))).toBe('drop');
    expect(
      deliveryStage(
        currentOrder({ status: 'picked_up', deliveryVerifiedAt: new Date(T0).toISOString() }),
      ),
    ).toBe('deliver');
    expect(
      deliveryStage(
        currentOrder({
          status: 'picked_up',
          deliveryFailure: {
            reason: 'Customer unreachable',
            reportedAt: new Date(T0).toISOString(),
          },
        }),
      ),
    ).toBe('failure-pending');
  });

  it('leads with the delivery, then offer, then pull list', () => {
    expect(
      riderOpsSurface({
        status: 'busy',
        hasCurrentOrder: true,
        liveOfferCount: 1,
        availableCount: 2,
      }),
    ).toBe('delivery');
    expect(
      riderOpsSurface({
        status: 'offline',
        hasCurrentOrder: false,
        liveOfferCount: 0,
        availableCount: 0,
      }),
    ).toBe('offline');
    expect(
      riderOpsSurface({
        status: 'online',
        hasCurrentOrder: false,
        liveOfferCount: 1,
        availableCount: 2,
      }),
    ).toBe('offer');
    expect(
      riderOpsSurface({
        status: 'online',
        hasCurrentOrder: false,
        liveOfferCount: 0,
        availableCount: 2,
      }),
    ).toBe('available');
    expect(
      riderOpsSurface({
        status: 'online',
        hasCurrentOrder: false,
        liveOfferCount: 0,
        availableCount: 0,
      }),
    ).toBe('online-idle');
  });

  it('collects cash only for COD', () => {
    expect(collectsCash(currentOrder())).toBe(true);
    expect(collectsCash(currentOrder({ paymentMethod: 'wallet' }))).toBe(false);
    // eSewa (and Khalti) orders are prepaid online: the rider
    // must never be told to collect cash for them.
    expect(collectsCash(currentOrder({ paymentMethod: 'esewa' }))).toBe(false);
    expect(collectsCash(currentOrder({ paymentMethod: 'khalti' }))).toBe(false);
  });
});

describe('delivery code entry', () => {
  it('sanitizes Devanagari digits and judges exactly four', () => {
    expect(sanitizeDeliveryCode('१२३४')).toBe('1234');
    expect(sanitizeDeliveryCode('12a3 45')).toBe('1234');
    expect(judgeDeliveryCode('१२३४')).toEqual({ ok: true, code: '1234' });
    expect(judgeDeliveryCode('123')).toEqual({ ok: false });
    expect(judgeDeliveryCode('')).toEqual({ ok: false });
  });

  it('maps lockout, attempts, rate limit and state errors', () => {
    expect(mapCodeError('DELIVERY_CODE_INVALID', { attemptsRemaining: 7 })).toEqual({
      kind: 'wrong-code',
      attemptsRemaining: 7,
    });
    expect(mapCodeError('DELIVERY_CODE_LOCKED')).toEqual({ kind: 'locked', attemptsRemaining: 0 });
    expect(mapCodeError('RATE_LIMITED').kind).toBe('rate-limited');
    expect(mapCodeError('DELIVERY_CODE_NOT_VERIFIED').kind).toBe('not-verified');
    expect(mapCodeError('INVALID_ORDER_STATE').kind).toBe('invalid-state');
    expect(mapCodeError('NOT_FOUND').kind).toBe('gone');
    expect(mapCodeError('INTERNAL_ERROR').kind).toBe('generic');
  });
});

describe('claim and offer conflict mapping', () => {
  it('distinguishes taken, dropped and out-of-range claims', () => {
    expect(mapClaimError('ASSIGNMENT_NOT_AVAILABLE', { orderStatus: 'rider_assigned' }).kind).toBe(
      'taken',
    );
    expect(mapClaimError('ASSIGNMENT_NOT_AVAILABLE', { reason: 'previously_dropped' })).toEqual({
      kind: 'previously-dropped',
      refreshList: true,
      refreshProfile: false,
    });
    expect(mapClaimError('ASSIGNMENT_NOT_AVAILABLE', { reason: 'out_of_range' }).kind).toBe(
      'out-of-range',
    );
    expect(mapClaimError('RIDER_BUSY')).toEqual({
      kind: 'busy',
      refreshList: true,
      refreshProfile: true,
    });
    expect(mapClaimError('RIDER_OFFLINE').kind).toBe('offline');
    expect(mapClaimError('KYC_REQUIRED').kind).toBe('kyc');
    expect(mapClaimError('LOCATION_REQUIRED').kind).toBe('location');
    expect(mapClaimError('NOT_FOUND').kind).toBe('gone');
  });

  it('recovers an expired offer to the list', () => {
    expect(mapOfferError('ASSIGNMENT_NOT_AVAILABLE', { reason: 'expired' })).toEqual({
      kind: 'expired',
      refreshList: true,
      refreshProfile: false,
    });
    expect(mapOfferError('ASSIGNMENT_NOT_AVAILABLE', { status: 'cancelled' }).kind).toBe('taken');
    expect(mapOfferError('RIDER_OFFLINE').refreshProfile).toBe(true);
  });
});

describe('reasons', () => {
  it('sends the tapped label, free text for other, null for nothing', () => {
    const label = (key: string) => `label:${key}`;
    expect(judgeReasonText('vehicleProblem', '', label)).toBe('label:vehicleProblem');
    expect(judgeReasonText('other', '  flat tyre  ', label)).toBe('flat tyre');
    expect(judgeReasonText('other', '   ', label)).toBeNull();
    expect(judgeReasonText(null, 'text', label)).toBeNull();
    expect(judgeReasonText('other', 'x'.repeat(501), label)).toBeNull();
  });
});

describe("today's summary", () => {
  const balance = {
    codToday: { date: '2026-12-14', orders: 2, codCollected: '1280.00' },
  } as RiderBalance;
  const earning = (deliveredAt: string, totalAmount: string): RiderEarning =>
    ({ deliveredAt, totalAmount }) as RiderEarning;

  it('sums today in paisa on the Kathmandu calendar', () => {
    // 2026-12-14 10:00 Kathmandu = 04:15 UTC.
    const now = new Date('2026-12-14T04:15:00.000Z');
    const summary = todaySummary({
      earnings: [
        earning('2026-12-14T03:00:00.000Z', '85.50'),
        earning('2026-12-13T19:00:00.000Z', '60.25'), // 00:45 KTM on the 14th
        earning('2026-12-13T18:00:00.000Z', '99.99'), // 23:45 KTM on the 13th
      ],
      earningsHasMore: false,
      balance,
      now,
    });
    expect(summary).toEqual({
      deliveries: 2,
      earnings: '145.75',
      codCollected: '1280.00',
      codOrders: 2,
      truncated: false,
    });
  });

  it('flags a full page of today as truncated, signed money included', () => {
    const now = new Date('2026-12-14T04:15:00.000Z');
    const summary = todaySummary({
      earnings: [earning('2026-12-14T03:00:00.000Z', '-10.00')],
      earningsHasMore: true,
      balance,
      now,
    });
    expect(summary.earnings).toBe('-10.00');
    expect(summary.truncated).toBe(true);
    expect(signedMoneyToPaisa('0.5')).toBe(50n);
    expect(signedMoneyToPaisa('12.345')).toBeNull();
    expect(paisaToMoneyString(-5n)).toBe('-0.05');
  });
});

describe('rider ops strings', () => {
  it('renders the new keys in both languages', () => {
    const en = createTranslator('en');
    const ne = createTranslator('ne');
    for (const key of [
      'mobile.riderOfferTitle',
      'mobile.riderOfferExpiresIn',
      'mobile.riderClaim',
      'mobile.riderCurrentTitle',
      'mobile.riderCodeTitle',
      'mobile.riderDropReason.vehicleProblem',
      'mobile.riderFailureReason.customerUnreachable',
      'mobile.riderTodayTitle',
      'mobile.riderSharingPaused',
      'mobile.riderDeliveredTitle',
    ]) {
      expect(en(key)).not.toBe(key);
      expect(ne(key)).not.toBe(key);
      expect(ne(key)).not.toBe(en(key));
    }
  });
});
