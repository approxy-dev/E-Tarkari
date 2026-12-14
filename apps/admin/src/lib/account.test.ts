import { describe, expect, it } from 'vitest';
import {
  applyMarkAllRead,
  applyMarkRead,
  buildMfaStartBody,
  buildNotificationsQuery,
  buildProfileUpdate,
  mergeNotificationsPage,
  mfaRequirement,
  notificationHref,
  notificationText,
  unreadAfterMarkRead,
  validatePasswordChange,
  type NotificationItem,
  type Profile,
} from './account';

const ORDER_ID = '11111111-2222-4333-8444-555555555555';
const STORE_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

function notification(overrides: Partial<NotificationItem> = {}): NotificationItem {
  return {
    id: 'n1',
    type: 'storeNewOrder',
    templateKey: 'storeNewOrder',
    title: 'Snapshot title',
    body: 'Snapshot body',
    params: { orderNumber: '100001', amount: '500' },
    data: { orderId: ORDER_ID, storeId: STORE_ID },
    readAt: null,
    createdAt: '2026-12-15T00:00:00.000Z',
    ...overrides,
  };
}

function profile(overrides: Partial<Profile> = {}): Profile {
  return {
    id: 'u1',
    fullName: 'Sita Sharma',
    phone: '+9779812345678',
    phoneVerified: true,
    email: 'sita@shop.example',
    preferredLanguage: 'en',
    role: 'store_owner',
    status: 'active',
    ...overrides,
  };
}

describe('buildNotificationsQuery', () => {
  it('omits unread/cursor for the first all page', () => {
    expect(buildNotificationsQuery('all', null)).toEqual({ limit: 20 });
  });

  it('sends unread=true and the opaque cursor verbatim', () => {
    expect(buildNotificationsQuery('unread', 'cursor-abc', 50)).toEqual({
      limit: 50,
      unread: 'true',
      cursor: 'cursor-abc',
    });
  });
});

describe('notificationText', () => {
  it('re-renders in the current locale from templateKey + params', () => {
    const item = notification();
    expect(notificationText(item, 'en').title).not.toBe('Snapshot title');
    expect(notificationText(item, 'en').body).toContain('100001');
    expect(notificationText(item, 'ne').body).not.toContain('{');
  });

  it('falls back to the snapshot for an unknown or missing template', () => {
    expect(notificationText(notification({ templateKey: 'futureThing' }), 'ne').title).toBe(
      'Snapshot title',
    );
    expect(notificationText(notification({ templateKey: null }), 'en').body).toBe('Snapshot body');
  });

  it('falls back to the snapshot when params are missing', () => {
    expect(notificationText(notification({ params: {} }), 'en').title).toBe('Snapshot title');
  });
});

describe('notificationHref', () => {
  it('links a store order event to the order, order before store', () => {
    expect(notificationHref(notification(), 'store_owner', 'owner')).toBe(`/orders/${ORDER_ID}`);
    expect(notificationHref(notification(), 'store_staff', 'staff')).toBe(`/orders/${ORDER_ID}`);
  });

  it('never links an admin into store operations', () => {
    // The store half of the payload still lands somewhere an admin may open.
    expect(notificationHref(notification(), 'admin', null)).toBe('/stores');
    expect(
      notificationHref(notification({ data: { orderId: ORDER_ID } }), 'admin', null),
    ).toBeNull();
  });

  it('refuses a non-UUID order id instead of minting a path from payload data', () => {
    expect(
      notificationHref(notification({ data: { orderId: '../settings' } }), 'store_owner', 'owner'),
    ).toBeNull();
  });

  it('maps section events only where the caller may open the section', () => {
    const settlement = notification({ data: { settlementId: STORE_ID } });
    expect(notificationHref(settlement, 'store_owner', 'owner')).toBe('/settlements');
    expect(notificationHref(settlement, 'store_staff', 'staff')).toBeNull();
    expect(notificationHref(settlement, 'admin', null)).toBe('/settlements');

    expect(notificationHref(notification({ data: { payoutId: STORE_ID } }), 'admin', null)).toBe(
      '/payouts',
    );
    expect(
      notificationHref(notification({ data: { payoutId: STORE_ID } }), 'store_owner', 'owner'),
    ).toBeNull();
    expect(notificationHref(notification({ data: { offerId: STORE_ID } }), 'admin', null)).toBe(
      '/offers',
    );
    expect(
      notificationHref(notification({ data: { productId: STORE_ID } }), 'store_staff', 'staff'),
    ).toBe('/inventory');
    expect(notificationHref(notification({ data: {} }), 'admin', null)).toBeNull();
  });
});

describe('inbox list updates', () => {
  it('merges pages deduped by id', () => {
    const first = [notification({ id: 'a' }), notification({ id: 'b' })];
    const second = [notification({ id: 'b' }), notification({ id: 'c' })];
    expect(mergeNotificationsPage(first, second).map((item) => item.id)).toEqual(['a', 'b', 'c']);
  });

  it('keeps a marked row in All (API answer) and drops it from Unread', () => {
    const items = [notification({ id: 'a' }), notification({ id: 'b' })];
    const updated = notification({ id: 'a', readAt: '2026-12-15T01:00:00.000Z' });
    expect(applyMarkRead(items, updated, 'all')[0]?.readAt).toBe('2026-12-15T01:00:00.000Z');
    expect(applyMarkRead(items, updated, 'unread').map((item) => item.id)).toEqual(['b']);
  });

  it('marks every loaded row read, preserving earlier readAt values', () => {
    const items = [
      notification({ id: 'a' }),
      notification({ id: 'b', readAt: '2026-12-14T01:00:00.000Z' }),
    ];
    const result = applyMarkAllRead(items, '2026-12-15T02:00:00.000Z');
    expect(result[0]?.readAt).toBe('2026-12-15T02:00:00.000Z');
    expect(result[1]?.readAt).toBe('2026-12-14T01:00:00.000Z');
  });

  it('floors the unread count at zero and keeps unknown unknown', () => {
    expect(unreadAfterMarkRead(3, true)).toBe(2);
    expect(unreadAfterMarkRead(0, true)).toBe(0);
    expect(unreadAfterMarkRead(3, false)).toBe(3);
    expect(unreadAfterMarkRead(null, true)).toBeNull();
  });
});

describe('buildProfileUpdate', () => {
  it('sends only changed fields, trimmed', () => {
    expect(
      buildProfileUpdate(profile(), {
        fullName: '  Sita K. Sharma ',
        email: 'sita@shop.example',
        preferredLanguage: 'ne',
      }),
    ).toEqual({ body: { fullName: 'Sita K. Sharma', preferredLanguage: 'ne' }, error: null });
  });

  it('clears the email with null and ignores a pure re-case', () => {
    expect(
      buildProfileUpdate(profile(), {
        fullName: 'Sita Sharma',
        email: '',
        preferredLanguage: 'en',
      }),
    ).toEqual({ body: { email: null }, error: null });
    expect(
      buildProfileUpdate(profile(), {
        fullName: 'Sita Sharma',
        email: 'SITA@shop.example',
        preferredLanguage: 'en',
      }),
    ).toEqual({ body: null, error: 'noChanges' });
  });

  it('validates name bounds and email shape like the API', () => {
    const base = { fullName: 'Sita Sharma', email: '', preferredLanguage: 'en' as const };
    expect(buildProfileUpdate(profile(), { ...base, fullName: ' S ' }).error).toBe('nameTooShort');
    expect(buildProfileUpdate(profile(), { ...base, fullName: 'x'.repeat(101) }).error).toBe(
      'nameTooLong',
    );
    expect(buildProfileUpdate(profile(), { ...base, email: 'not-an-email' }).error).toBe(
      'emailInvalid',
    );
  });
});

describe('validatePasswordChange', () => {
  it('accepts a well-shaped change', () => {
    expect(validatePasswordChange('old-password-1', 'new-password-2', 'new-password-2')).toBeNull();
  });

  it('refuses missing current, short/long new, mismatch and reuse', () => {
    expect(validatePasswordChange('', 'new-password-2', 'new-password-2')).toBe('currentRequired');
    expect(validatePasswordChange('old-password-1', 'short', 'short')).toBe('newTooShort');
    const long = 'x'.repeat(129);
    expect(validatePasswordChange('old-password-1', long, long)).toBe('newTooLong');
    expect(validatePasswordChange('old-password-1', 'new-password-2', 'new-password-3')).toBe(
      'mismatch',
    );
    expect(validatePasswordChange('same-password-1', 'same-password-1', 'same-password-1')).toBe(
      'sameAsCurrent',
    );
  });
});

describe('MFA enroll / rotate', () => {
  it('knows admins must be enrolled and store status is not exposed', () => {
    expect(mfaRequirement('admin')).toBe('required');
    expect(mfaRequirement('store_owner')).toBe('optional-unknown');
    expect(mfaRequirement('store_staff')).toBe('optional-unknown');
  });

  it('sends no proof for first-time enrollment', () => {
    expect(
      buildMfaStartBody({
        rotating: false,
        password: 'ignored',
        code: '123456',
        recoveryCode: '',
        useRecoveryCode: false,
      }),
    ).toEqual({ body: {}, error: null });
  });

  it('requires password plus exactly one current-factor proof to rotate', () => {
    const base = {
      rotating: true,
      password: 'account-password',
      code: '',
      recoveryCode: '',
      useRecoveryCode: false,
    };
    expect(buildMfaStartBody({ ...base, password: '', code: '123456' }).error).toBe(
      'passwordRequired',
    );
    expect(buildMfaStartBody({ ...base, code: '12345' }).error).toBe('codeInvalid');
    // Devanagari digits normalise like every other code input.
    expect(buildMfaStartBody({ ...base, code: '१२३४५६' })).toEqual({
      body: { password: 'account-password', code: '123456' },
      error: null,
    });
    expect(buildMfaStartBody({ ...base, useRecoveryCode: true }).error).toBe('recoveryRequired');
    expect(
      buildMfaStartBody({ ...base, useRecoveryCode: true, recoveryCode: ' abcd-1234 ' }),
    ).toEqual({
      body: { password: 'account-password', recoveryCode: 'abcd-1234' },
      error: null,
    });
  });
});
