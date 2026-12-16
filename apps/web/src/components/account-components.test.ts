import { createElement, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { FavoriteItem, NotificationItem, Profile, WalletLedgerEntry } from '../lib/account';
import type { Address } from '../lib/checkout';
import type { Locale } from '../lib/i18n';
import { AddressCard } from './account-addresses';
import { FavoriteCard } from './account-favorites';
import { NotificationRow } from './account-notifications';
import { DangerZone, ProfileForm } from './account-profile';
import { LedgerRow, TopupForm } from './account-wallet';
import { NotificationBell } from './notifications-nav';
import { Providers } from './providers';

/**
 * Server-rendered markup tests (T8.07): profile form (masked
 * phone, language radios), danger zone, address card, favorite
 * card states, wallet ledger row + disabled top-up, notification
 * row, and the header bell badge — in both locales. Interaction
 * logic is pure and covered in `lib/account.test.ts`.
 */
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, refresh: () => undefined, replace: () => undefined }),
  usePathname: () => '/en/account/profile',
}));

function render(locale: Locale, node: ReactNode): string {
  return renderToString(createElement(Providers, { locale, children: node }));
}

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

const address: Address = {
  id: '22222222-2222-4222-8222-222222222222',
  label: 'Home',
  recipientName: 'Asha',
  recipientPhone: '+9779812345678',
  addressText: 'Main road, Kathmandu',
  landmark: 'Near the chowk',
  district: 'Kathmandu',
  municipality: 'Kathmandu',
  wardNo: 1,
  tole: null,
  latitude: 28.687,
  longitude: 80.589,
  isDefault: false,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

const favorite: FavoriteItem = {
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
};

const entry: WalletLedgerEntry = {
  id: '1',
  reason: 'refund',
  amount: '50.00',
  balanceAfter: '150.00',
  orderId: '77777777-7777-4777-8777-777777777777',
  paymentId: null,
  createdAt: '2026-12-01T00:00:00.000Z',
};

const notification: NotificationItem = {
  id: '66666666-6666-4666-8666-666666666666',
  type: 'orderDelivered',
  title: 'Delivered',
  body: 'Order 100001 was delivered. Thank you!',
  templateKey: 'orderDelivered',
  params: { orderNumber: '100001' },
  data: { orderId: '77777777-7777-4777-8777-777777777777' },
  readAt: null,
  createdAt: '2026-12-01T00:00:00.000Z',
};

describe('profile form', () => {
  it('renders name/email, masked read-only phone, language radios (en)', () => {
    const html = render('en', createElement(ProfileForm, { profile }));
    expect(html).toContain('Asha Sharma');
    expect(html).toContain('asha@example.com');
    expect(html).toContain('+977********678');
    expect(html).not.toContain('9812345678');
    expect(html).toContain('readOnly');
    expect(html).toContain('Preferred language');
    expect(html).toContain('नेपाली');
    expect(html).toContain('Save profile');
  });

  it('renders in Nepali with Devanagari digits in the masked phone', () => {
    const html = render('ne', createElement(ProfileForm, { profile }));
    expect(html).toContain('पूरा नाम');
    expect(html).toContain('प्रोफाइल सुरक्षित गर्नुहोस्');
    expect(html).toContain('६७८');
  });
});

describe('danger zone', () => {
  it('states consequences before any destructive button (en + ne)', () => {
    const en = render('en', createElement(DangerZone));
    expect(en).toContain('Delete your account');
    expect(en).toContain('Past orders are kept for accounting');
    expect(en).toContain('Delete my account');
    expect(en).not.toContain('Yes, delete my account');
    const ne = render('ne', createElement(DangerZone));
    expect(ne).toContain('तपाईंको खाता मेटाउनुहोस्');
  });
});

describe('address card', () => {
  it('shows summary, recipient and actions, no raw pin; make-default when not default', () => {
    const html = render(
      'en',
      createElement(AddressCard, {
        address,
        busy: false,
        onEdit: () => undefined,
        onMakeDefault: () => undefined,
        onDelete: () => undefined,
      }),
    );
    expect(html).toContain('Home');
    expect(html).toContain('Main road, Kathmandu');
    expect(html).toContain('Make default');
    expect(html).not.toContain('28.68700');
  });

  it('default address carries the badge and no make-default (ne)', () => {
    const html = render(
      'ne',
      createElement(AddressCard, {
        address: { ...address, isDefault: true },
        busy: false,
        onEdit: () => undefined,
        onMakeDefault: () => undefined,
        onDelete: () => undefined,
      }),
    );
    expect(html).toContain('पूर्वनिर्धारित');
    expect(html).not.toContain('पूर्वनिर्धारित बनाउनुहोस्');
  });
});

describe('favorite card', () => {
  const props = {
    onRemove: () => undefined,
    onAdd: () => undefined,
    removing: false,
    adding: false,
  };

  it('available: price, store, add-to-cart enabled (en)', () => {
    const html = render('en', createElement(FavoriteCard, { item: favorite, ...props }));
    expect(html).toContain('Tomato');
    expect(html).toContain('From Rs 100');
    expect(html).toContain('at Fresh Tarkari');
    expect(html).toContain('Add to cart');
    expect(html).toContain('/en/stores/fresh-tarkari/products/');
  });

  it('out of stock and unavailable disable add, in Nepali', () => {
    const out = render(
      'ne',
      createElement(FavoriteCard, { item: { ...favorite, inStock: false }, ...props }),
    );
    expect(out).toContain('गोलभेडा');
    expect(out).toContain('स्टक सकियो');
    expect(out).toContain('disabled');
    const gone = render(
      'en',
      createElement(FavoriteCard, {
        item: { ...favorite, bestVariant: null, minVariantPrice: null, inStock: false },
        ...props,
      }),
    );
    expect(gone).toContain('Not available right now');
  });
});

describe('wallet', () => {
  it('ledger row: bilingual reason, signed amount, balance after, order link', () => {
    const en = render('en', createElement(LedgerRow, { entry }));
    expect(en).toContain('Refund');
    expect(en).toContain('+Rs 50');
    expect(en).toContain('Balance after: Rs 150');
    expect(en).toContain('/en/orders/77777777-7777-4777-8777-777777777777');
    const ne = render(
      'ne',
      createElement(LedgerRow, {
        entry: { ...entry, reason: 'order_payment', amount: '-30.00', orderId: null },
      }),
    );
    expect(ne).toContain('अर्डर भुक्तानी');
    expect(ne).toContain('-Rs ३०');
  });

  it('top-up renders amount + eSewa/Khalti disabled coming-soon, no fake success', () => {
    const html = render('en', createElement(TopupForm));
    expect(html).toContain('Amount (Rs)');
    expect(html).toContain('eSewa');
    expect(html).toContain('Khalti');
    expect(html).toContain('Coming soon');
    expect(html).toContain('Top-ups are coming soon');
    expect(html).toContain('disabled');
  });
});

describe('notifications', () => {
  it('unread row: re-rendered text, badge, deep link, mark-read (en)', () => {
    const html = render(
      'en',
      createElement(NotificationRow, {
        item: notification,
        marking: false,
        onMarkRead: () => undefined,
      }),
    );
    expect(html).toContain('Delivered');
    expect(html).toContain('Order 100001 was delivered');
    expect(html).toContain('Unread');
    expect(html).toContain('/en/orders/77777777-7777-4777-8777-777777777777');
    expect(html).toContain('Mark read');
  });

  it('read row in Nepali re-renders and offers no mark-read', () => {
    const html = render(
      'ne',
      createElement(NotificationRow, {
        item: { ...notification, readAt: '2026-12-02T00:00:00.000Z' },
        marking: false,
        onMarkRead: () => undefined,
      }),
    );
    expect(html).not.toContain('Delivered');
    expect(html).not.toContain('पढिएको चिन्ह लगाउनुहोस्');
    expect(html).toContain('/ne/orders/');
  });

  it('bell badge: count in accessible name, capped badge, hidden at zero', () => {
    const three = render('en', createElement(NotificationBell, { unreadCount: 3 }));
    expect(three).toContain('Notifications, 3 unread');
    expect(three).toContain('/en/account/notifications');
    const many = render('en', createElement(NotificationBell, { unreadCount: 150 }));
    expect(many).toContain('99+');
    expect(many).toContain('150 unread');
    const none = render('ne', createElement(NotificationBell, { unreadCount: 0 }));
    expect(none).toContain('सूचनाहरू');
    expect(none).not.toContain('99+');
  });
});
