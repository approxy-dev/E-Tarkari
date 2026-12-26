import { describe, expect, it } from 'vitest';
import {
  addressFormValuesFrom,
  badgeLabel,
  canAddAddress,
  favoriteAvailability,
  formatLedgerAmount,
  groupNotifications,
  isTopupStubError,
  judgeProfileForm,
  judgeTopupAmount,
  ledgerDirection,
  maskPhone,
  mergeFavoritesPage,
  mergeLedgerPage,
  mergeNotificationsPage,
  notificationHref,
  notificationText,
  shouldPollNotifications,
  sortAddresses,
  unreadAfterMarkRead,
  upsertAddress,
  type FavoriteItem,
  type NotificationItem,
  type Profile,
  type WalletLedgerEntry,
} from './account';
import type { Address } from './checkout';

/**
 * Account logic tests (T8.07): profile judgement/diff, phone
 * masking, address merging, favorite availability, wallet
 * ledger/topup judgement, notification re-render/deep links,
 * and the unread badge.
 */

const profile: Profile = {
  id: '11111111-1111-4111-8111-111111111111',
  role: 'customer',
  fullName: 'Asha Sharma',
  phone: '+9779812345678',
  email: 'asha@example.com',
  preferredLanguage: 'en',
  status: 'active',
  phoneVerified: true,
};

function address(overrides: Partial<Address> = {}): Address {
  return {
    id: '22222222-2222-4222-8222-222222222222',
    label: 'Home',
    recipientName: 'Asha',
    recipientPhone: '+9779812345678',
    addressText: 'Main road, Kathmandu',
    landmark: null,
    district: 'Kathmandu',
    municipality: 'Kathmandu',
    wardNo: 1,
    tole: null,
    latitude: 28.687,
    longitude: 80.589,
    isDefault: true,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

function favorite(overrides: Partial<FavoriteItem> = {}): FavoriteItem {
  return {
    productId: '33333333-3333-4333-8333-333333333333',
    storeId: '44444444-4444-4444-8444-444444444444',
    storeSlug: 'fresh-tarkari',
    storeNameEn: 'Fresh Tarkari',
    storeNameNe: 'ताजा तरकारी',
    nameEn: 'Tomato',
    nameNe: 'गोलभेडा',
    imageUrl: null,
    minVariantPrice: '100.00',
    inStock: true,
    bestVariant: {
      id: '55555555-5555-4555-8555-555555555555',
      nameEn: 'Per kg',
      nameNe: 'प्रति केजी',
      unit: 'kg',
      price: '100.00',
      mrp: null,
      availableUnits: '10',
    },
    favoritedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

function notification(overrides: Partial<NotificationItem> = {}): NotificationItem {
  return {
    id: '66666666-6666-4666-8666-666666666666',
    type: 'orderDelivered',
    title: 'Delivered',
    body: 'Order 100001 was delivered. Thank you!',
    templateKey: 'orderDelivered',
    params: { orderNumber: '100001' },
    data: {
      entityType: 'order',
      entityId: '77777777-7777-4777-8777-777777777777',
      orderId: '77777777-7777-4777-8777-777777777777',
      storeId: '44444444-4444-4444-8444-444444444444',
    },
    readAt: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('maskPhone', () => {
  it('masks like the auth responses, last three visible', () => {
    expect(maskPhone('+9779812345678')).toBe('+977********678');
    expect(maskPhone('+977********678')).toBe('+977********678');
  });
});

describe('judgeProfileForm', () => {
  it('diffs: unchanged form sends nothing', () => {
    const result = judgeProfileForm(
      { fullName: ' Asha Sharma ', email: 'ASHA@example.com', preferredLanguage: 'en' },
      profile,
    );
    expect(result).toEqual({ errors: [], body: null, unchanged: true });
  });

  it('sends only changed fields, email lowercased, blank email clears', () => {
    expect(
      judgeProfileForm(
        { fullName: 'Asha S.', email: 'asha@example.com', preferredLanguage: 'ne' },
        profile,
      ).body,
    ).toEqual({ fullName: 'Asha S.', preferredLanguage: 'ne' });
    expect(
      judgeProfileForm({ fullName: 'Asha Sharma', email: '  ', preferredLanguage: 'en' }, profile)
        .body,
    ).toEqual({ email: null });
    expect(
      judgeProfileForm(
        { fullName: 'Asha Sharma', email: 'New@Example.com', preferredLanguage: 'en' },
        profile,
      ).body,
    ).toEqual({ email: 'new@example.com' });
  });

  it('judges name length and email shape', () => {
    const result = judgeProfileForm(
      { fullName: 'A', email: 'not-an-email', preferredLanguage: 'en' },
      profile,
    );
    expect(result.errors).toEqual(['fullName', 'email']);
    expect(result.body).toBeNull();
  });
});

describe('addresses', () => {
  it('form values round-trip a saved address', () => {
    const values = addressFormValuesFrom(address({ wardNo: null, label: null }));
    expect(values.label).toBe('');
    expect(values.wardNo).toBe('');
    expect(values.latitude).toBe('28.687');
    expect(values.isDefault).toBe(true);
  });

  it('sorts default first, then newest', () => {
    const older = address({ id: 'a', isDefault: false, createdAt: '2026-12-01T00:00:00.000Z' });
    const newer = address({ id: 'b', isDefault: false, createdAt: '2026-12-02T00:00:00.000Z' });
    const fallback = address({ id: 'c', isDefault: true, createdAt: '2026-11-01T00:00:00.000Z' });
    expect(sortAddresses([older, newer, fallback]).map((entry) => entry.id)).toEqual([
      'c',
      'b',
      'a',
    ]);
  });

  it('upsert demotes the previous default and replaces by id', () => {
    const home = address({ id: 'home', isDefault: true });
    const office = address({ id: 'office', isDefault: false, label: 'Office' });
    const promoted = { ...office, isDefault: true };
    const result = upsertAddress([home, office], promoted);
    expect(result.map((entry) => [entry.id, entry.isDefault])).toEqual([
      ['office', true],
      ['home', false],
    ]);
    const renamed = upsertAddress(result, { ...promoted, label: 'Work' });
    expect(renamed).toHaveLength(2);
    expect(renamed[0]?.label).toBe('Work');
  });

  it('caps at the API limit', () => {
    expect(canAddAddress(Array.from({ length: 9 }, () => address()))).toBe(true);
    expect(canAddAddress(Array.from({ length: 10 }, () => address()))).toBe(false);
  });
});

describe('favorites', () => {
  it('classifies availability', () => {
    expect(favoriteAvailability(favorite())).toBe('available');
    expect(favoriteAvailability(favorite({ inStock: false }))).toBe('out-of-stock');
    expect(favoriteAvailability(favorite({ bestVariant: null, minVariantPrice: null }))).toBe(
      'unavailable',
    );
  });

  it('merges pages without duplicates', () => {
    const first = favorite();
    const second = favorite({ productId: '88888888-8888-4888-8888-888888888888' });
    expect(mergeFavoritesPage([first], [first, second])).toEqual([first, second]);
  });
});

describe('wallet', () => {
  it('directions and signed formatting, both locales', () => {
    expect(ledgerDirection('100.00')).toBe('credit');
    expect(ledgerDirection('-30.00')).toBe('debit');
    expect(ledgerDirection('0.00')).toBe('zero');
    expect(formatLedgerAmount('100.00', 'en')).toBe('+Rs 100');
    expect(formatLedgerAmount('-30.50', 'en')).toBe('-Rs 30.50');
    expect(formatLedgerAmount('100.00', 'ne')).toContain('१००');
  });

  it('merges ledger pages without duplicates', () => {
    const entry: WalletLedgerEntry = {
      id: '1',
      reason: 'refund',
      amount: '50.00',
      balanceAfter: '50.00',
      orderId: null,
      paymentId: null,
      createdAt: '2026-12-01T00:00:00.000Z',
    };
    const next = { ...entry, id: '2' };
    expect(mergeLedgerPage([entry], [entry, next])).toEqual([entry, next]);
  });

  it('judges top-up amounts: canonical, Devanagari, range', () => {
    expect(judgeTopupAmount('500')).toEqual({ amount: '500.00', error: null });
    expect(judgeTopupAmount('५००.५०')).toEqual({ amount: '500.50', error: null });
    expect(judgeTopupAmount('9.99')).toEqual({ amount: null, error: 'range' });
    expect(judgeTopupAmount('100000.01')).toEqual({ amount: null, error: 'range' });
    expect(judgeTopupAmount('abc')).toEqual({ amount: null, error: 'invalid' });
    expect(judgeTopupAmount('')).toEqual({ amount: null, error: 'invalid' });
    expect(judgeTopupAmount('-500')).toEqual({ amount: null, error: 'invalid' });
  });

  it('recognises the 501 stub and nothing else', () => {
    expect(isTopupStubError({ code: 'NOT_IMPLEMENTED', status: 501 })).toBe(true);
    expect(isTopupStubError({ status: 501 })).toBe(true);
    expect(isTopupStubError({ code: 'PAYMENT_FAILED', status: 402 })).toBe(false);
    expect(isTopupStubError(null)).toBe(false);
  });
});

describe('notifications', () => {
  it('re-renders in the current locale from templateKey + params', () => {
    expect(notificationText(notification(), 'en').title).toBe('Delivered');
    const ne = notificationText(notification(), 'ne');
    expect(ne.title).not.toBe('Delivered');
    // T11.08: numeric params render with Devanagari digits in Nepali.
    expect(ne.body).toContain('१००००१');
  });

  it('falls back to the snapshot for unknown templates or missing params', () => {
    expect(
      notificationText(notification({ templateKey: 'nope', title: 'Snapshot' }), 'ne').title,
    ).toBe('Snapshot');
    expect(notificationText(notification({ params: {}, title: 'Snapshot' }), 'en').title).toBe(
      'Snapshot',
    );
    expect(notificationText(notification({ templateKey: null }), 'en').body).toContain('100001');
  });

  it('deep links prefer the order over its store, UUID-checked', () => {
    expect(notificationHref(notification(), 'en')).toBe(
      '/en/orders/77777777-7777-4777-8777-777777777777',
    );
    expect(
      notificationHref(
        notification({
          data: { entityType: 'store', entityId: '44444444-4444-4444-8444-444444444444' },
        }),
        'ne',
      ),
    ).toBe('/ne/stores/44444444-4444-4444-8444-444444444444');
    expect(
      notificationHref(
        notification({
          data: { entityType: 'product', entityId: '33333333-3333-4333-8333-333333333333' },
        }),
        'en',
      ),
    ).toBe('/en/products/33333333-3333-4333-8333-333333333333');
    expect(
      notificationHref(notification({ data: { orderId: 'javascript:alert(1)' } }), 'en'),
    ).toBeNull();
    expect(notificationHref(notification({ data: {} }), 'en')).toBeNull();
  });

  it('merges pages, badge caps at 99+, polling gates on auth + visibility', () => {
    const first = notification();
    const second = notification({ id: '99999999-9999-4999-8999-999999999999' });
    expect(mergeNotificationsPage([first], [first, second])).toEqual([first, second]);
    expect(badgeLabel(null, 'en')).toBeNull();
    expect(badgeLabel(0, 'en')).toBeNull();
    expect(badgeLabel(3, 'en')).toBe('3');
    expect(badgeLabel(3, 'ne')).toBe('३');
    expect(badgeLabel(150, 'en')).toBe('99+');
    expect(unreadAfterMarkRead(2, true)).toBe(1);
    expect(unreadAfterMarkRead(0, true)).toBe(0);
    expect(unreadAfterMarkRead(null, true)).toBeNull();
    expect(shouldPollNotifications('authenticated', 'visible')).toBe(true);
    expect(shouldPollNotifications('authenticated', 'hidden')).toBe(false);
    expect(shouldPollNotifications('anonymous', 'visible')).toBe(false);
  });

  it('groups by Nepal calendar day, preserving API order (mobile parity)', () => {
    const now = Date.parse('2026-12-14T13:15:00.000Z'); // 19:00 Kathmandu
    const items = [
      notification({ id: 'a', createdAt: '2026-12-14T12:00:00.000Z' }),
      notification({ id: 'b', createdAt: '2026-12-13T10:00:00.000Z' }),
      notification({ id: 'c', createdAt: 'not-a-date' }),
    ];
    const groups = groupNotifications(items, now);
    expect(groups.map((group) => group.key)).toEqual(['today', 'yesterday', 'earlier']);
    expect(groupNotifications([], now)).toEqual([]);
  });
});
