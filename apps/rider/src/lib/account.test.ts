import { describe, expect, it, vi } from 'vitest';
import {
  badgeLabel,
  canAddAddress,
  formatLedgerAmount,
  groupNotifications,
  inboxNotificationRoute,
  isTopupStubError,
  judgeProfileForm,
  judgeReportDescription,
  judgeTopupAmount,
  ledgerDirection,
  maskPhone,
  mergeLedgerPage,
  mergeNotificationsPage,
  notificationRoute,
  notificationText,
  NotificationTapGate,
  parsePushTap,
  unreadAfterMarkRead,
  unreadInPage,
  upsertAddress,
  type NotificationItem,
  type Profile,
  type WalletLedgerEntry,
} from './account';
import type { Address } from './checkout';
import { judgeAddressForm, emptyAddressForm } from './checkout';
import { subscribeNotificationTaps, type NotificationsModuleLike } from './expo-push-provider';

/**
 * T10.05 logic, tested without a device: profile validation
 * mirroring the API, address list merging + form validation
 * reuse, wallet ledger display/sign and top-up amount rules,
 * notification grouping/unread/badge, and the deep-link routing
 * table shared by the inbox tap and the push tap (incl. the
 * guarded expo-notifications response seam against a fake
 * module). The acceptance proxy: a payload carrying `orderId`
 * routes to `/(customer)/order/[id]`.
 */

const ORDER_ID = '123e4567-e89b-42d3-a456-426614174000';
const STORE_ID = '123e4567-e89b-42d3-a456-426614174001';
const PRODUCT_ID = '123e4567-e89b-42d3-a456-426614174002';
const OFFER_ID = '123e4567-e89b-42d3-a456-426614174003';
const REFUND_ID = '123e4567-e89b-42d3-a456-426614174004';

function profile(overrides: Partial<Profile> = {}): Profile {
  return {
    id: 'user-1',
    fullName: 'Sita Sharma',
    email: 'sita@example.com',
    phone: '+9779812345678',
    phoneVerified: true,
    preferredLanguage: 'ne',
    role: 'customer',
    status: 'active',
    ...overrides,
  };
}

function notification(overrides: Partial<NotificationItem> = {}): NotificationItem {
  return {
    id: 'n1',
    type: 'orderDelivered',
    templateKey: 'orderDelivered',
    title: 'Snapshot title',
    body: 'Snapshot body',
    params: { orderNumber: '1042' },
    data: { entityType: 'order', entityId: ORDER_ID, orderId: ORDER_ID, storeId: STORE_ID },
    readAt: null,
    createdAt: '2026-12-14T10:00:00.000Z',
    ...overrides,
  };
}

function address(overrides: Partial<Address> = {}): Address {
  return {
    id: 'a1',
    label: 'Home',
    recipientName: null,
    recipientPhone: null,
    addressText: 'Main road',
    landmark: null,
    municipality: null,
    district: null,
    tole: null,
    wardNo: null,
    latitude: 28.7,
    longitude: 80.6,
    isDefault: false,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

function ledgerEntry(overrides: Partial<WalletLedgerEntry> = {}): WalletLedgerEntry {
  return {
    id: '1',
    amount: '500.00',
    balanceAfter: '500.00',
    reason: 'topup',
    orderId: null,
    paymentId: null,
    createdAt: '2026-12-14T10:00:00.000Z',
    ...overrides,
  };
}

describe('profile judgement mirrors the API', () => {
  it('masks the full phone, keeps an already-masked one', () => {
    expect(maskPhone('+9779812345678')).toBe('+977********678');
    expect(maskPhone('+977********678')).toBe('+977********678');
    expect(maskPhone('123')).toBe('***');
  });

  it('unchanged form sends nothing', () => {
    const judgement = judgeProfileForm(
      { fullName: 'Sita Sharma', email: 'sita@example.com', preferredLanguage: 'ne' },
      profile(),
    );
    expect(judgement).toEqual({ errors: [], body: null, unchanged: true });
  });

  it('sends only changed fields; blank email clears; email lowercased', () => {
    expect(
      judgeProfileForm(
        { fullName: ' Sita K. Sharma ', email: 'SITA@example.com', preferredLanguage: 'en' },
        profile(),
      ).body,
    ).toEqual({ fullName: 'Sita K. Sharma', preferredLanguage: 'en' });
    expect(
      judgeProfileForm({ fullName: 'Sita Sharma', email: '  ', preferredLanguage: 'ne' }, profile())
        .body,
    ).toEqual({ email: null });
    expect(
      judgeProfileForm(
        { fullName: 'Sita Sharma', email: 'New@Example.com', preferredLanguage: 'ne' },
        profile({ email: null }),
      ).body,
    ).toEqual({ email: 'new@example.com' });
  });

  it('rejects short/long names and malformed or overlong email', () => {
    expect(
      judgeProfileForm({ fullName: 'S', email: '', preferredLanguage: 'ne' }, profile()).errors,
    ).toEqual(['fullName']);
    expect(
      judgeProfileForm(
        { fullName: 'x'.repeat(101), email: 'not-an-email', preferredLanguage: 'ne' },
        profile(),
      ).errors,
    ).toEqual(['fullName', 'email']);
    expect(
      judgeProfileForm(
        {
          fullName: 'Sita Sharma',
          email: `${'a'.repeat(250)}@example.com`,
          preferredLanguage: 'ne',
        },
        profile(),
      ).errors,
    ).toEqual(['email']);
  });
});

describe('addresses', () => {
  it('upsert demotes the previous default and sorts default-first, newest next', () => {
    const older = address({ id: 'a1', isDefault: true, createdAt: '2026-12-01T00:00:00.000Z' });
    const newer = address({ id: 'a2', createdAt: '2026-12-10T00:00:00.000Z' });
    const merged = upsertAddress([older, newer], { ...newer, isDefault: true });
    expect(merged.map((entry) => entry.id)).toEqual(['a2', 'a1']);
    expect(merged.find((entry) => entry.id === 'a1')?.isDefault).toBe(false);
  });

  it('caps at the API limit of 10', () => {
    expect(canAddAddress(Array.from({ length: 9 }, (_, i) => address({ id: `a${i}` })))).toBe(true);
    expect(canAddAddress(Array.from({ length: 10 }, (_, i) => address({ id: `a${i}` })))).toBe(
      false,
    );
  });

  it('reuses T10.04 form validation: pin required in Nepal, Devanagari ward', () => {
    expect(judgeAddressForm(emptyAddressForm).errors).toContain('pin');
    const judged = judgeAddressForm({
      ...emptyAddressForm,
      addressText: 'Main road',
      latitude: '२८.७',
      longitude: '८०.६',
      wardNo: '५',
      recipientPhone: '9812345678',
    });
    expect(judged.errors).toEqual([]);
    expect(judged.body?.wardNo).toBe(5);
    expect(judged.body?.recipientPhone).toBe('+9779812345678');
    expect(
      judgeAddressForm({ ...emptyAddressForm, addressText: 'X', latitude: '10', longitude: '80' })
        .errors,
    ).toContain('pin');
  });
});

describe('wallet ledger display', () => {
  it('classifies credit/debit/zero from the signed decimal string', () => {
    expect(ledgerDirection('500.00')).toBe('credit');
    expect(ledgerDirection('-80.00')).toBe('debit');
    expect(ledgerDirection('0.00')).toBe('zero');
    expect(ledgerDirection('-0.00')).toBe('zero');
    expect(ledgerDirection('garbage')).toBe('zero');
  });

  it('formats signed amounts, paisa only when non-zero, Devanagari in Nepali', () => {
    expect(formatLedgerAmount('500.00', 'en')).toBe('+Rs 500');
    expect(formatLedgerAmount('-80.50', 'en')).toBe('-Rs 80.50');
    expect(formatLedgerAmount('0.00', 'en')).toBe('Rs 0');
    expect(formatLedgerAmount('500.00', 'ne')).toContain('५००');
    expect(formatLedgerAmount('-80.00', 'ne')).toContain('८०');
  });

  it('merges ledger pages deduped by id', () => {
    const first = [ledgerEntry({ id: '2' }), ledgerEntry({ id: '1' })];
    const merged = mergeLedgerPage(first, [ledgerEntry({ id: '1' }), ledgerEntry({ id: '0' })]);
    expect(merged.map((entry) => entry.id)).toEqual(['2', '1', '0']);
  });

  it('judges top-up amounts against Rs 10–100,000, Devanagari accepted', () => {
    expect(judgeTopupAmount('500')).toEqual({ amount: '500.00', error: null });
    expect(judgeTopupAmount('५००.५०')).toEqual({ amount: '500.50', error: null });
    expect(judgeTopupAmount('9.99')).toEqual({ amount: null, error: 'range' });
    expect(judgeTopupAmount('100000.01')).toEqual({ amount: null, error: 'range' });
    expect(judgeTopupAmount('')).toEqual({ amount: null, error: 'invalid' });
    expect(judgeTopupAmount('1e3')).toEqual({ amount: null, error: 'invalid' });
  });

  it('recognises the 501 top-up stub', () => {
    expect(isTopupStubError({ code: 'NOT_IMPLEMENTED', status: 501 })).toBe(true);
    expect(isTopupStubError({ status: 501 })).toBe(true);
    expect(isTopupStubError({ code: 'VALIDATION_ERROR', status: 422 })).toBe(false);
    expect(isTopupStubError(null)).toBe(false);
  });
});

describe('notification text, unread and grouping', () => {
  it('re-renders in the current locale, falls back to the snapshot', () => {
    const item = notification();
    const en = notificationText(item, 'en');
    expect(en.title).not.toBe('Snapshot title');
    expect(en.title).not.toContain('{');
    const ne = notificationText(item, 'ne');
    expect(ne.title).not.toContain('{');
    expect(ne.title).not.toBe(en.title);
    // Unknown template and missing params both keep the snapshot.
    expect(notificationText(notification({ templateKey: 'futureThing' }), 'en').title).toBe(
      'Snapshot title',
    );
    expect(notificationText(notification({ params: {} }), 'en').title).toBe('Snapshot title');
    expect(notificationText(notification({ templateKey: null }), 'en').body).toBe('Snapshot body');
  });

  it('badge and unread arithmetic', () => {
    expect(badgeLabel(null, 'en')).toBeNull();
    expect(badgeLabel(0, 'en')).toBeNull();
    expect(badgeLabel(3, 'en')).toBe('3');
    expect(badgeLabel(150, 'en')).toBe('99+');
    expect(badgeLabel(3, 'ne')).toBe('३');
    expect(unreadAfterMarkRead(2, true)).toBe(1);
    expect(unreadAfterMarkRead(0, true)).toBe(0);
    expect(unreadAfterMarkRead(null, true)).toBeNull();
    expect(unreadAfterMarkRead(2, false)).toBe(2);
    expect(
      unreadInPage([notification(), notification({ id: 'n2', readAt: '2026-12-14T11:00:00Z' })]),
    ).toBe(1);
  });

  it('merges inbox pages deduped by id', () => {
    const merged = mergeNotificationsPage(
      [notification({ id: 'n2' })],
      [notification({ id: 'n2' }), notification({ id: 'n1' })],
    );
    expect(merged.map((item) => item.id)).toEqual(['n2', 'n1']);
  });

  it('groups by Nepal calendar day, preserving API order', () => {
    // 2026-12-14 19:00 Kathmandu = 13:15Z. 18:30Z is already
    // 2026-12-15 00:15 in Kathmandu — still "today" there.
    const now = Date.parse('2026-12-14T13:15:00.000Z');
    const items = [
      notification({ id: 'today-late', createdAt: '2026-12-14T12:00:00.000Z' }),
      notification({ id: 'today-early', createdAt: '2026-12-13T19:00:00.000Z' }), // 12-14 00:45 NPT
      notification({ id: 'yesterday', createdAt: '2026-12-13T10:00:00.000Z' }),
      notification({ id: 'earlier', createdAt: '2026-12-01T10:00:00.000Z' }),
      notification({ id: 'broken', createdAt: 'not-a-date' }),
    ];
    const groups = groupNotifications(items, now);
    expect(groups.map((group) => group.key)).toEqual(['today', 'yesterday', 'earlier']);
    expect(groups[0]?.items.map((item) => item.id)).toEqual(['today-late', 'today-early']);
    expect(groups[2]?.items.map((item) => item.id)).toEqual(['earlier', 'broken']);
    expect(groupNotifications([], now)).toEqual([]);
  });
});

describe('deep-link routing decision', () => {
  it('order types land on order detail (acceptance payload)', () => {
    for (const type of ['orderPlaced', 'orderDelivered', 'riderAssigned', 'returnApproved']) {
      const route = notificationRoute({
        type,
        data: { entityType: 'order', entityId: ORDER_ID, orderId: ORDER_ID, storeId: STORE_ID },
        role: 'customer',
      });
      expect(route).toEqual({
        kind: 'order',
        orderId: ORDER_ID,
        href: `/(customer)/order/${ORDER_ID}`,
        fallback: false,
      });
    }
  });

  it('wallet types land on the wallet even with an order id present', () => {
    for (const type of ['refundProcessed', 'refundFailed', 'payoutProcessed']) {
      const route = notificationRoute({
        type,
        data: { entityType: 'refund', entityId: REFUND_ID, refundId: REFUND_ID, orderId: ORDER_ID },
        role: 'customer',
      });
      expect(route).toEqual({ kind: 'wallet', href: '/(customer)/wallet', fallback: false });
    }
  });

  it('push payloads (no type) route from data ids, order before store', () => {
    expect(
      notificationRoute({
        data: { entityType: 'order', entityId: ORDER_ID, orderId: ORDER_ID, storeId: STORE_ID },
        role: 'customer',
      }).href,
    ).toBe(`/(customer)/order/${ORDER_ID}`);
    expect(
      notificationRoute({ data: { entityType: 'refund', entityId: REFUND_ID }, role: 'customer' })
        .kind,
    ).toBe('wallet');
    expect(
      notificationRoute({
        data: { entityType: 'product', entityId: PRODUCT_ID, storeId: STORE_ID },
        role: 'customer',
      }).href,
    ).toBe(`/(customer)/product/${PRODUCT_ID}`);
    expect(notificationRoute({ data: { offerId: OFFER_ID }, role: 'customer' }).href).toBe(
      `/(customer)/offer/${OFFER_ID}`,
    );
    expect(
      notificationRoute({ data: { entityType: 'store', entityId: STORE_ID }, role: 'customer' })
        .href,
    ).toBe(`/(customer)/store/${STORE_ID}`);
  });

  it('unknown types route from data; unusable payloads fall back home safely', () => {
    expect(
      notificationRoute({ type: 'futureThing', data: { orderId: ORDER_ID }, role: 'customer' })
        .kind,
    ).toBe('order');
    for (const input of [
      { type: 'futureThing', data: {}, role: 'customer' },
      { type: 'orderPlaced', data: { orderId: 'not-a-uuid' }, role: 'customer' },
      { type: 'orderPlaced', data: {}, role: 'customer' },
      { data: { orderId: '../../etc' }, role: 'customer' },
      { data: null, role: 'customer' },
      {},
    ]) {
      const route = notificationRoute(input);
      expect(route.kind).toBe('home');
      expect(route.fallback).toBe(true);
      expect(route.href).toBe('/(customer)/(tabs)');
    }
  });

  it('entityId spelling works; non-string ids never mint a path', () => {
    expect(notificationRoute({ data: { entityType: 'order', entityId: ORDER_ID } }).href).toBe(
      `/(customer)/order/${ORDER_ID}`,
    );
    expect(notificationRoute({ data: { orderId: 42 } }).kind).toBe('home');
    expect(notificationRoute({ data: { orderId: { id: ORDER_ID } } }).kind).toBe('home');
  });

  it('riders land on rider home until offer/earnings screens exist', () => {
    const route = notificationRoute({
      type: 'offerAvailable',
      data: { assignmentId: ORDER_ID },
      role: 'rider',
    });
    expect(route).toEqual({ kind: 'home', href: '/(rider)/(tabs)', fallback: true });
  });

  it('inbox rows route by templateKey, falling back to type', () => {
    expect(inboxNotificationRoute(notification(), 'customer').href).toBe(
      `/(customer)/order/${ORDER_ID}`,
    );
    expect(
      inboxNotificationRoute(
        notification({ templateKey: null, type: 'refundProcessed' }),
        'customer',
      ).kind,
    ).toBe('wallet');
  });
});

describe('report-issue description judgement', () => {
  it('trims and bounds 1–1000 like the API', () => {
    expect(judgeReportDescription('  missing tomatoes  ')).toBe('missing tomatoes');
    expect(judgeReportDescription('')).toBeNull();
    expect(judgeReportDescription('   ')).toBeNull();
    expect(judgeReportDescription('x'.repeat(1000))).toBe('x'.repeat(1000));
    expect(judgeReportDescription('x'.repeat(1001))).toBeNull();
  });
});

describe('push tap parsing and the guarded seam', () => {
  const response = (identifier: string, data: unknown) => ({
    notification: { request: { identifier, content: { title: 'T', body: 'B', data } } },
  });

  it('parses the expo response shape; malformed answers null', () => {
    expect(parsePushTap(response('id-1', { orderId: ORDER_ID }))).toEqual({
      identifier: 'id-1',
      data: { orderId: ORDER_ID },
    });
    expect(parsePushTap(response('id-2', undefined))).toEqual({ identifier: 'id-2', data: {} });
    expect(parsePushTap(null)).toBeNull();
    expect(parsePushTap({})).toBeNull();
    expect(parsePushTap({ notification: { request: {} } })).toBeNull();
    expect(parsePushTap('order')).toBeNull();
  });

  it('tap gate claims each identifier once', () => {
    const gate = new NotificationTapGate();
    expect(gate.claim('a')).toBe(true);
    expect(gate.claim('a')).toBe(false);
    expect(gate.claim('b')).toBe(true);
    expect(gate.claim(null)).toBe(true);
    expect(gate.claim(null)).toBe(false);
    gate.reset();
    expect(gate.claim('a')).toBe(true);
  });

  function fakeModule(overrides: Partial<NotificationsModuleLike> = {}): NotificationsModuleLike {
    return {
      getPermissionsAsync: vi.fn(async () => ({ status: 'granted' as const, canAskAgain: true })),
      requestPermissionsAsync: vi.fn(async () => ({
        status: 'granted' as const,
        canAskAgain: true,
      })),
      getExpoPushTokenAsync: vi.fn(async () => ({ data: 'ExponentPushToken[x]' })),
      addPushTokenListener: vi.fn(() => ({ remove: vi.fn() })),
      setNotificationChannelAsync: vi.fn(async () => null),
      ...overrides,
    };
  }

  it('absent module: no-op subscription, no tap invented', () => {
    const onTap = vi.fn();
    const unsubscribe = subscribeNotificationTaps(null, onTap);
    unsubscribe();
    expect(onTap).not.toHaveBeenCalled();
  });

  it('cold-start last response and listener dedupe to one tap', async () => {
    const holder: { listener: ((response: unknown) => void) | null } = { listener: null };
    const remove = vi.fn();
    const mod = fakeModule({
      addNotificationResponseReceivedListener: (fn) => {
        holder.listener = fn;
        return { remove };
      },
      getLastNotificationResponseAsync: async () => response('cold-1', { orderId: ORDER_ID }),
    });
    const onTap = vi.fn();
    const unsubscribe = subscribeNotificationTaps(mod, onTap);
    await vi.waitFor(() => expect(onTap).toHaveBeenCalledTimes(1));
    expect(onTap.mock.calls[0]?.[0]).toEqual({
      identifier: 'cold-1',
      data: { orderId: ORDER_ID },
    });
    // The same response via the listener is not handled twice.
    holder.listener?.(response('cold-1', { orderId: ORDER_ID }));
    expect(onTap).toHaveBeenCalledTimes(1);
    // A new tap while running routes too.
    holder.listener?.(response('live-2', { entityType: 'refund', entityId: REFUND_ID }));
    expect(onTap).toHaveBeenCalledTimes(2);
    unsubscribe();
    expect(remove).toHaveBeenCalledTimes(1);
    holder.listener?.(response('live-3', { orderId: ORDER_ID }));
    expect(onTap).toHaveBeenCalledTimes(2);
  });

  it('module without the response surface still subscribes safely', async () => {
    const onTap = vi.fn();
    const unsubscribe = subscribeNotificationTaps(fakeModule(), onTap);
    await Promise.resolve();
    unsubscribe();
    expect(onTap).not.toHaveBeenCalled();
  });

  it('a throwing cold-start lookup never breaks subscription', async () => {
    const mod = fakeModule({
      getLastNotificationResponseAsync: async () => {
        throw new Error('boom');
      },
    });
    const onTap = vi.fn();
    const unsubscribe = subscribeNotificationTaps(mod, onTap);
    await Promise.resolve();
    unsubscribe();
    expect(onTap).not.toHaveBeenCalled();
  });
});
