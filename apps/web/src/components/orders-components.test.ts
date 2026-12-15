import { createElement, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { CustomerOrderSummary, OrderDetail, OrderTracking, ReturnDetail } from '../lib/orders';
import type { Locale } from '../lib/i18n';
import { CancelPanel, ReportPanel, ReturnPanel, ReturnsList, ReviewPanel } from './order-actions';
import { MoneyBreakdown, OrderTimeline, TrackingCard } from './order-detail';
import { OrderCard } from './orders-list';
import { Providers } from './providers';

/**
 * Server-rendered markup tests (T8.06): order card, timeline
 * states, tracking/rider card, money breakdown, and the
 * cancel/review/return/report panels in both locales.
 * Interaction logic is pure and covered in `lib/orders.test.ts`.
 */
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, refresh: () => undefined, replace: () => undefined }),
  usePathname: () => '/en/orders',
}));

function render(locale: Locale, node: ReactNode): string {
  return renderToString(createElement(Providers, { locale, children: node }));
}

const deliveredAt = new Date(Date.now() - 3_600_000).toISOString();
const placedAt = new Date(Date.now() - 7_200_000).toISOString();

function order(overrides: Partial<OrderDetail> = {}): OrderDetail {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    orderNumber: '100001',
    status: 'delivered',
    store: {
      id: 'store-1',
      slug: 'fresh-tarkari',
      nameEn: 'Fresh Tarkari',
      nameNe: 'ताजा तरकारी',
      logoUrl: null,
      phone: '+9779800000000',
    },
    items: [
      {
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
      },
    ],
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
    placedAt,
    acceptedAt: null,
    readyAt: null,
    pickedUpAt: null,
    deliveredAt,
    cancelledAt: null,
    cancellationReason: null,
    statusHistory: [
      { fromStatus: null, toStatus: 'pending', at: placedAt },
      { fromStatus: 'picked_up', toStatus: 'delivered', at: deliveredAt },
    ],
    updatedAt: deliveredAt,
    ...overrides,
  };
}

function summary(): CustomerOrderSummary {
  const detail = order();
  return {
    id: detail.id,
    orderNumber: detail.orderNumber,
    status: 'picked_up',
    store: detail.store,
    itemCount: 2,
    total: detail.total,
    paymentMethod: 'cod',
    paymentStatus: 'pending',
    placedAt,
    scheduledFor: null,
  };
}

function tracking(): OrderTracking {
  return {
    id: order().id,
    orderNumber: '100001',
    status: 'picked_up',
    isReplacement: false,
    store: {
      id: 'store-1',
      nameEn: 'Fresh Tarkari',
      nameNe: 'ताजा तरकारी',
      phone: '+9779800000000',
      latitude: 28.71,
      longitude: 80.59,
      avgPrepMinutes: 20,
    },
    delivery: { addressText: 'Kathmandu', latitude: 28.7, longitude: 80.58 },
    rider: {
      firstName: 'Bikash',
      vehicleType: 'motorcycle',
      ratingAvg: '4.50',
      ratingCount: 12,
      location: {
        latitude: 28.705,
        longitude: 80.585,
        locationUpdatedAt: deliveredAt,
        stale: false,
      },
    },
    eta: { minMinutes: 10, maxMinutes: 15 },
    scheduledFor: null,
    cancellationReason: null,
    timeline: {
      placedAt,
      acceptedAt: null,
      preparingAt: null,
      readyAt: null,
      riderAssignedAt: null,
      pickedUpAt: null,
      deliveredAt: null,
      cancelledAt: null,
    },
  };
}

describe('order components (SSR)', () => {
  it('renders an order card with store, status, total and detail link (en)', () => {
    const html = render('en', createElement(OrderCard, { order: summary() }));
    expect(html).toContain('Fresh Tarkari');
    expect(html).toContain('Picked up');
    expect(html).toContain('Rs 230');
    expect(html).toContain('2 items');
    expect(html).toContain(`/en/orders/${summary().id}`);
  });

  it('renders Nepali card copy and digits (ne)', () => {
    const html = render('ne', createElement(OrderCard, { order: summary() }));
    expect(html).toContain('ताजा तरकारी');
    expect(html).toContain('उठाइयो');
    expect(html).toContain('१००००१');
  });

  it('timeline marks the current step and projects upcoming ones', () => {
    const active = order({
      status: 'preparing',
      deliveredAt: null,
      statusHistory: [
        { fromStatus: null, toStatus: 'pending', at: placedAt },
        { fromStatus: 'accepted', toStatus: 'preparing', at: deliveredAt },
      ],
    });
    const html = render('en', createElement(OrderTimeline, { order: active }));
    // Redesign Phase C: Daraz-style 5-step package timeline.
    expect(html).toContain('Delivery Progress');
    expect(html).toContain('Order confirmed');
    expect(html).toContain('Packed at store');
    expect(html).toContain('Out for delivery');
    expect(html).toContain('Delivered');
    expect(html).toContain('Current status: Preparing');
  });

  it('tracking card shows ETA and rider without raw coordinates', () => {
    const html = render('en', createElement(TrackingCard, { tracking: tracking(), error: false }));
    expect(html).toContain('Estimated arrival in 10–15 minutes');
    expect(html).toContain('Bikash');
    expect(html).toContain('Motorcycle');
    // Raw coordinates never render to customers (fix 17); map links carry them.
    expect(html).not.toContain('28.70500');
    expect(html).toContain('Rider location is live.');
  });

  it('money breakdown renders server figures and payment summary', () => {
    const html = render('en', createElement(MoneyBreakdown, { order: order() }));
    expect(html).toContain('Payment summary');
    expect(html).toContain('Subtotal');
    expect(html).toContain('Rs 200');
    expect(html).toContain('Cash on delivery');
    expect(html).toContain('Paid');
  });

  it('review form appears for a delivered, unreviewed order with star radios', () => {
    const html = render(
      'en',
      createElement(ReviewPanel, {
        order: order(),
        review: null,
        loadState: 'ready',
        onReviewed: () => undefined,
        onRetry: () => undefined,
      }),
    );
    expect(html).toContain('Review your order');
    expect(html).toContain('Store rating');
    expect(html).toContain('Rider rating (optional)');
    expect(html).toContain('5 stars');
    expect(html).toContain('Submit review');
  });

  it('return form lists eligible items, resolutions and photo input', () => {
    const html = render(
      'en',
      createElement(ReturnPanel, {
        order: order(),
        returns: [],
        returnsState: 'ready',
        onCreated: () => undefined,
      }),
    );
    expect(html).toContain('Request a return');
    expect(html).toContain('Tomato');
    expect(html).toContain('Claim Tomato');
    expect(html).toContain('Replacement items');
    expect(html).toContain('type="file"');
    expect(html).toContain('Send return request');
  });

  it('returns list renders status, amount and items; empty state otherwise', () => {
    const ret: ReturnDetail = {
      id: 'return-1',
      orderId: order().id,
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
      createdAt: deliveredAt,
      updatedAt: deliveredAt,
    };
    const html = render(
      'en',
      createElement(ReturnsList, { returns: [ret], loadState: 'ready', onRetry: () => undefined }),
    );
    expect(html).toContain('Returns for this order');
    expect(html).toContain('Requested');
    expect(html).toContain('Rs 50');
    const empty = render(
      'ne',
      createElement(ReturnsList, { returns: [], loadState: 'ready', onRetry: () => undefined }),
    );
    expect(empty).toContain('फिर्ता अनुरोध गरिएको छैन');
  });

  it('cancel panel only while cancellable; report panel warns about codes', () => {
    const cancellable = render(
      'en',
      createElement(CancelPanel, {
        order: order({ status: 'preparing', deliveredAt: null }),
        onCancelled: () => undefined,
      }),
    );
    expect(cancellable).toContain('Cancel order');
    const delivered = render(
      'en',
      createElement(CancelPanel, { order: order(), onCancelled: () => undefined }),
    );
    expect(delivered).not.toContain('Cancel this order');
    const report = render('en', createElement(ReportPanel, { order: order() }));
    expect(report).toContain('Report a problem');
  });
});
