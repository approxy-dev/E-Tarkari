import { describe, expect, it } from 'vitest';
import {
  admittedResolutions,
  buildOrdersQuery,
  canCancel,
  formatCoordinate,
  formatOrderDate,
  isActiveStatus,
  judgeCancelReason,
  judgeReport,
  judgeReturnForm,
  judgeReturnPhotos,
  judgeReview,
  mergeOrdersPage,
  paidByMethodRows,
  parseOrderFilter,
  parseQuantityInput,
  pollDelayMs,
  returnEligibility,
  reviewForOrder,
  shouldPoll,
  timelineSteps,
  uploadPutTarget,
  type CustomerOrderSummary,
  type OrderDetail,
  type OrderDetailItem,
  type ReturnDetail,
  type Review,
} from './orders';

/**
 * Orders logic (T8.06): filter/paging, timeline projection,
 * polling cadence/backoff, cancel/review/return/report
 * judgements, return eligibility against prior claims, photo
 * validation, and the upload PUT target split.
 */

function item(overrides: Partial<OrderDetailItem> = {}): OrderDetailItem {
  return {
    id: 'item-1',
    variantId: 'variant-1',
    productNameEn: 'Tomato',
    productNameNe: 'गोलभेडा',
    variantNameEn: 'Per kg',
    variantNameNe: 'प्रति केजी',
    unit: 'kg',
    quantity: '2.000',
    quantityFulfilled: '2.000',
    unitPrice: '100.00',
    originalUnitPrice: null,
    flashDealId: null,
    flashDealQty: null,
    discountAmount: '0.00',
    lineTotal: '200.00',
    isReturnable: true,
    isRefundable: true,
    returnWindowHours: 24,
    ...overrides,
  };
}

function order(overrides: Partial<OrderDetail> = {}): OrderDetail {
  return {
    id: 'order-1',
    orderNumber: '100001',
    status: 'delivered',
    store: {
      id: 'store-1',
      slug: 'fresh',
      nameEn: 'Fresh',
      nameNe: 'ताजा',
      logoUrl: null,
      phone: '+9779800000000',
    },
    items: [item()],
    subtotal: '200.00',
    discount: '0.00',
    deliveryFee: '30.00',
    deliveryDiscount: '0.00',
    packagingFee: '0.00',
    taxTotal: '0.00',
    total: '230.00',
    offerId: null,
    offerCode: null,
    paymentMethod: 'cod',
    paymentStatus: 'paid',
    paymentSummary: {
      method: 'cod',
      status: 'paid',
      total: '230.00',
      paidAmount: '230.00',
      paidByMethod: { cod: '230.00', esewa: '0.00', khalti: '0.00', wallet: '0.00' },
      refundedAmount: '0.00',
      pendingRefundAmount: '0.00',
      netPaidAmount: '230.00',
      amountDue: '0.00',
    },
    refunds: [],
    delivery: {
      addressId: null,
      recipientName: 'Asha',
      recipientPhone: '+9779812345678',
      addressText: 'Kathmandu',
      instructions: null,
      latitude: 28.7,
      longitude: 80.58,
      distanceM: 1200,
    },
    scheduledFor: null,
    placedAt: '2026-12-14T04:00:00.000Z',
    acceptedAt: null,
    readyAt: null,
    pickedUpAt: null,
    deliveredAt: '2026-12-14T06:00:00.000Z',
    cancelledAt: null,
    cancellationReason: null,
    statusHistory: [
      { fromStatus: null, toStatus: 'pending', at: '2026-12-14T04:00:00.000Z' },
      { fromStatus: 'pending', toStatus: 'accepted', at: '2026-12-14T04:05:00.000Z' },
      { fromStatus: 'picked_up', toStatus: 'delivered', at: '2026-12-14T06:00:00.000Z' },
    ],
    updatedAt: '2026-12-14T06:00:00.000Z',
    ...overrides,
  };
}

function summary(id: string): CustomerOrderSummary {
  return {
    id,
    orderNumber: '100001',
    status: 'pending',
    store: order().store,
    itemCount: 1,
    total: '230.00',
    paymentMethod: 'cod',
    paymentStatus: 'pending',
    placedAt: '2026-12-14T04:00:00.000Z',
    scheduledFor: null,
  };
}

function returnDetail(overrides: Partial<ReturnDetail> = {}): ReturnDetail {
  return {
    id: 'return-1',
    orderId: 'order-1',
    orderNumber: '100001',
    storeId: 'store-1',
    customer: { id: 'user-1', fullName: 'Asha', phone: '+9779812345678' },
    status: 'requested',
    reason: 'damaged',
    resolution: 'refund',
    description: null,
    amount: '50.00',
    items: [
      {
        orderItemId: 'item-1',
        variantId: 'variant-1',
        productNameEn: 'Tomato',
        productNameNe: 'गोलभेडा',
        variantNameEn: 'Per kg',
        variantNameNe: 'प्रति केजी',
        unit: 'kg',
        quantity: '0.500',
        quantityFulfilled: '2.000',
        unitPrice: '100.00',
        lineTotal: '200.00',
        amount: '50.00',
      },
    ],
    photos: [],
    reviewNote: null,
    reviewedBy: null,
    reviewedAt: null,
    refundId: null,
    replacementOrderId: null,
    replacementOrderNumber: null,
    createdAt: '2026-12-14T07:00:00.000Z',
    updatedAt: '2026-12-14T07:00:00.000Z',
    ...overrides,
  };
}

describe('status classification and filters', () => {
  it('active excludes terminal; cancel only early', () => {
    expect(isActiveStatus('picked_up')).toBe(true);
    expect(isActiveStatus('delivered')).toBe(false);
    expect(isActiveStatus('cancelled')).toBe(false);
    expect(canCancel('preparing')).toBe(true);
    expect(canCancel('ready_for_pickup')).toBe(false);
  });

  it('parses filter and builds keyset query', () => {
    expect(parseOrderFilter('delivered')).toBe('delivered');
    expect(parseOrderFilter('bogus')).toBe('all');
    expect(parseOrderFilter(undefined)).toBe('all');
    expect(buildOrdersQuery('all', null)).toEqual({ limit: 20 });
    expect(buildOrdersQuery('pending', 'cur')).toEqual({
      status: 'pending',
      cursor: 'cur',
      limit: 20,
    });
  });

  it('merges pages without duplicates', () => {
    const merged = mergeOrdersPage([summary('a'), summary('b')], [summary('b'), summary('c')]);
    expect(merged.map((entry) => entry.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('timeline', () => {
  it('marks history done/current and projects upcoming steps', () => {
    const steps = timelineSteps(
      order({
        status: 'preparing',
        deliveredAt: null,
        statusHistory: [
          { fromStatus: null, toStatus: 'pending', at: '2026-12-14T04:00:00.000Z' },
          { fromStatus: 'pending', toStatus: 'accepted', at: '2026-12-14T04:05:00.000Z' },
          { fromStatus: 'accepted', toStatus: 'preparing', at: '2026-12-14T04:10:00.000Z' },
        ],
      }),
    );
    expect(steps.map((step) => `${step.status}:${step.state}`)).toEqual([
      'pending:done',
      'accepted:done',
      'preparing:current',
      'ready_for_pickup:upcoming',
      'rider_assigned:upcoming',
      'picked_up:upcoming',
      'delivered:upcoming',
    ]);
  });

  it('terminal orders project nothing; repeats are kept', () => {
    const steps = timelineSteps(
      order({
        status: 'cancelled',
        statusHistory: [
          { fromStatus: null, toStatus: 'pending', at: '2026-12-14T04:00:00.000Z' },
          {
            fromStatus: 'rider_assigned',
            toStatus: 'ready_for_pickup',
            at: '2026-12-14T05:00:00.000Z',
          },
          { fromStatus: 'ready_for_pickup', toStatus: 'cancelled', at: '2026-12-14T05:30:00.000Z' },
        ],
      }),
    );
    expect(steps.at(-1)).toMatchObject({ status: 'cancelled', state: 'terminal' });
    expect(steps).toHaveLength(3);
  });
});

describe('polling cadence', () => {
  it('10s en route, 20s earlier, doubling backoff capped, Retry-After floor', () => {
    expect(pollDelayMs({ status: 'picked_up', consecutiveFailures: 0 })).toBe(10_000);
    expect(pollDelayMs({ status: 'pending', consecutiveFailures: 0 })).toBe(20_000);
    expect(pollDelayMs({ status: 'pending', consecutiveFailures: 2 })).toBe(80_000);
    expect(pollDelayMs({ status: 'pending', consecutiveFailures: 9 })).toBe(120_000);
    expect(
      pollDelayMs({ status: 'picked_up', consecutiveFailures: 0, retryAfterSeconds: 45 }),
    ).toBe(45_000);
    expect(pollDelayMs({ status: 'delivered', consecutiveFailures: 0 })).toBeNull();
  });

  it('pauses when hidden or terminal', () => {
    expect(shouldPoll('pending', 'visible')).toBe(true);
    expect(shouldPoll('pending', 'hidden')).toBe(false);
    expect(shouldPoll('delivered', 'visible')).toBe(false);
  });
});

describe('cancel and report judgements', () => {
  it('canned label, free text, and refusals', () => {
    expect(judgeCancelReason('changedMind', '', () => 'I changed my mind')).toBe(
      'I changed my mind',
    );
    expect(judgeCancelReason('other', '  duplicate  ', () => 'x')).toBe('duplicate');
    expect(judgeCancelReason('other', '   ', () => 'x')).toBeNull();
    expect(judgeCancelReason(null, 'x', () => 'x')).toBeNull();
    expect(judgeCancelReason('other', 'x'.repeat(501), () => 'x')).toBeNull();
  });

  it('report description bounds', () => {
    expect(judgeReport(' missing ')).toBe('missing');
    expect(judgeReport('')).toBeNull();
    expect(judgeReport('x'.repeat(1001))).toBeNull();
  });
});

describe('review judgement', () => {
  it('requires store stars, rider optional, comment trimmed', () => {
    expect(judgeReview({ storeRating: null, riderRating: null, comment: '' }).ok).toBe(false);
    expect(judgeReview({ storeRating: 6, riderRating: null, comment: '' }).ok).toBe(false);
    const ok = judgeReview({ storeRating: 5, riderRating: null, comment: '  fresh  ' });
    expect(ok.body).toEqual({ storeRating: 5, riderRating: null, comment: 'fresh' });
    expect(judgeReview({ storeRating: 5, riderRating: 4, comment: ' ' }).body?.comment).toBeNull();
    expect(
      judgeReview({ storeRating: 5, riderRating: null, comment: 'x'.repeat(1001) }).errorKey,
    ).toBe('reviewCommentTooLong');
  });

  it('finds the review for an order', () => {
    const review = { orderId: 'order-1' } as Review;
    expect(reviewForOrder([review], 'order-1')).toBe(review);
    expect(reviewForOrder([review], 'other')).toBeNull();
  });
});

describe('return eligibility', () => {
  const now = new Date('2026-12-14T12:00:00.000Z');

  it('eligible inside window with remaining after prior claims', () => {
    const [entry] = returnEligibility(order(), [returnDetail()], now);
    expect(entry).toMatchObject({ eligible: true, remaining: '1.5' });
    expect(entry?.windowEndsAt).toBe('2026-12-15T06:00:00.000Z');
  });

  it('rejected claims free their quantities', () => {
    const [entry] = returnEligibility(order(), [returnDetail({ status: 'rejected' })], now);
    expect(entry?.remaining).toBe('2');
  });

  it('window closed, policy, fully claimed, undelivered', () => {
    const late = new Date('2026-12-16T00:00:00.000Z');
    expect(returnEligibility(order(), [], late)[0]?.ineligibleReason).toBe('window_closed');
    expect(
      returnEligibility(
        order({ items: [item({ isReturnable: false, isRefundable: false })] }),
        [],
        now,
      )[0]?.ineligibleReason,
    ).toBe('policy');
    const claimedAll = returnDetail({
      items: [{ ...returnDetail().items[0]!, quantity: '2.000' }],
    });
    expect(returnEligibility(order(), [claimedAll], now)[0]?.ineligibleReason).toBe(
      'fully_claimed',
    );
    expect(
      returnEligibility(order({ status: 'picked_up', deliveredAt: null }), [], now)[0]
        ?.ineligibleReason,
    ).toBe('not_delivered');
  });

  it('resolutions need every item admitted', () => {
    expect(admittedResolutions([item()])).toEqual(['refund', 'store_credit', 'replacement']);
    expect(admittedResolutions([item({ isRefundable: false })])).toEqual(['replacement']);
    expect(admittedResolutions([item({ isReturnable: false })])).toEqual([
      'refund',
      'store_credit',
    ]);
    expect(admittedResolutions([])).toEqual([]);
  });

  it('judges selections incl. Devanagari quantities', () => {
    const eligibility = returnEligibility(order(), [returnDetail()], now);
    const ok = judgeReturnForm({
      eligibility,
      selected: new Map([['item-1', '१.५']]),
      resolution: 'refund',
      description: '',
    });
    expect(ok).toMatchObject({ ok: true, items: [{ orderItemId: 'item-1', quantity: '1.5' }] });
    expect(
      judgeReturnForm({
        eligibility,
        selected: new Map([['item-1', '2']]),
        resolution: 'refund',
        description: '',
      }).errorKey,
    ).toBe('returnQuantityInvalid');
    expect(
      judgeReturnForm({
        eligibility,
        selected: new Map(),
        resolution: 'refund',
        description: '',
      }).errorKey,
    ).toBe('returnNoItems');
    const refundOnly = returnEligibility(
      order({ items: [item({ isReturnable: false })] }),
      [],
      now,
    );
    expect(
      judgeReturnForm({
        eligibility: refundOnly,
        selected: new Map([['item-1', '1']]),
        resolution: 'replacement',
        description: '',
      }).errorKey,
    ).toBe('returnResolutionInvalid');
  });

  it('parses quantity input strictly', () => {
    expect(parseQuantityInput('0.250')).toBe(250n);
    expect(parseQuantityInput('1.2345')).toBeNull();
    expect(parseQuantityInput('-1')).toBeNull();
    expect(parseQuantityInput('abc')).toBeNull();
  });
});

describe('photo upload', () => {
  it('validates type, size and count', () => {
    expect(judgeReturnPhotos([{ type: 'image/jpeg', size: 1000 }])).toBe(true);
    expect(judgeReturnPhotos([{ type: 'image/gif', size: 1000 }])).toBe(false);
    expect(judgeReturnPhotos([{ type: 'image/png', size: 6 * 1024 * 1024 }])).toBe(false);
    expect(
      judgeReturnPhotos(Array.from({ length: 6 }, () => ({ type: 'image/png', size: 1 }))),
    ).toBe(false);
  });

  it('relative grant keeps session; presigned foreign URL does not', () => {
    expect(
      uploadPutTarget({ uploadUrl: '/api/v1/me/uploads/x/content' }, 'http://localhost:4000'),
    ).toEqual({ url: 'http://localhost:4000/api/v1/me/uploads/x/content', withSession: true });
    expect(
      uploadPutTarget(
        { uploadUrl: 'https://bucket.s3.example.com/key?sig=1' },
        'https://api.example.com',
      ),
    ).toEqual({ url: 'https://bucket.s3.example.com/key?sig=1', withSession: false });
    expect(
      uploadPutTarget(
        { uploadUrl: 'https://api.example.com/api/v1/me/uploads/x/content' },
        'https://api.example.com',
      ).withSession,
    ).toBe(true);
    // Same-origin mode (empty base): the relative grant stays relative
    // and session-carrying, proxied by Next; presigned stays bare.
    expect(uploadPutTarget({ uploadUrl: '/api/v1/me/uploads/x/content' }, '')).toEqual({
      url: '/api/v1/me/uploads/x/content',
      withSession: true,
    });
    expect(uploadPutTarget({ uploadUrl: 'https://bucket.s3.example.com/key?sig=1' }, '')).toEqual({
      url: 'https://bucket.s3.example.com/key?sig=1',
      withSession: false,
    });
  });
});

describe('formatting and payment rows', () => {
  it('dates render in Nepal time; coordinates localise', () => {
    expect(formatOrderDate('2026-12-14T04:00:00.000Z', 'en')).toContain('2026');
    expect(formatCoordinate(28.7, 'en')).toBe('28.70000');
    expect(formatCoordinate(28.7, 'ne')).toContain('२८');
  });

  it('paid-by rows skip zero methods', () => {
    expect(paidByMethodRows(order().paymentSummary)).toEqual([{ method: 'cod', amount: '230.00' }]);
  });
});
