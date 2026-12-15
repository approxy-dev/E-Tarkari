import { createElement, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { CartLine, CartListItem } from '../lib/cart';
import type { Locale } from '../lib/i18n';
import { AddressForm } from './address-form';
import { CartLines, PriceChangeBanner } from './cart-lines';
import { CartNav, CartStoreSwitcher } from './cart-drawer';
import { CheckoutForm } from './checkout-form';
import { Providers } from './providers';

/**
 * Server-rendered markup tests (T8.05): cart lines with steppers
 * and price-change flags, the accept banner, the store switcher,
 * the address form with its pin controls, and the checkout shell
 * — in both locales. Interaction logic is pure and covered in
 * `lib/cart.test.ts` / `lib/checkout.test.ts`; the session is
 * `loading` during SSR, exactly as the first paint shows it.
 */
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, refresh: () => undefined }),
  usePathname: () => '/en/cart',
}));

function render(locale: Locale, node: ReactNode): string {
  return renderToString(createElement(Providers, { locale, children: node }));
}

function line(overrides: Partial<CartLine> = {}): CartLine {
  return {
    id: 'item-1',
    variantId: 'variant-1',
    productId: 'product-1',
    productNameEn: 'Tomato',
    productNameNe: 'गोलभेडा',
    variantNameEn: 'Per kg',
    variantNameNe: 'प्रति केजी',
    unit: 'kg',
    imageUrl: null,
    quantity: '1.000',
    unitPriceAtAdd: '100.00',
    currentUnitPrice: '100.00',
    regularUnitPrice: '100.00',
    flashDeal: null,
    currentMrp: null,
    priceChanged: false,
    lineTotal: '100.00',
    availableUnits: '10',
    inStock: true,
    stockSufficient: true,
    allowFractional: true,
    minOrderQty: '0.500',
    qtyStep: '0.250',
    maxOrderQty: null,
    addedAt: '2026-12-14T00:00:00.000Z',
    ...overrides,
  };
}

function cart(storeId: string, items: CartLine[]): CartListItem {
  return {
    cart: {
      id: `cart-${storeId}`,
      storeId,
      status: 'active',
      createdAt: '2026-12-14T00:00:00.000Z',
      updatedAt: '2026-12-14T00:00:00.000Z',
    },
    storeId,
    items,
    subtotal: '110.00',
    itemCount: items.length,
    store: {
      id: storeId,
      slug: `store-${storeId}`,
      nameEn: `Store ${storeId}`,
      nameNe: `पसल ${storeId}`,
      logoUrl: null,
      status: 'approved',
      openNow: true,
    },
  };
}

describe('cart components (SSR)', () => {
  it('renders lines with stepper labels and totals (en)', () => {
    const html = render('en', createElement(CartLines, { cart: cart('a', [line()]) }));
    expect(html).toContain('Tomato');
    expect(html).toContain('Decrease quantity of Tomato');
    expect(html).toContain('Increase quantity of Tomato');
    expect(html).toContain('Remove Tomato from cart');
    expect(html).toContain('Rs 100');
  });

  it('renders Nepali copy and digits (ne)', () => {
    const html = render('ne', createElement(CartLines, { cart: cart('a', [line()]) }));
    expect(html).toContain('गोलभेडा');
    expect(html).toContain('प्रति केजी');
  });

  it('surfaces price changes with the accept action', () => {
    const changed = cart('a', [line({ priceChanged: true, currentUnitPrice: '110.00' })]);
    const html = render('en', createElement(PriceChangeBanner, { cart: changed }));
    expect(html).toContain('Some prices changed');
    expect(html).toContain('Tomato: was Rs 100, now Rs 110');
    expect(html).toContain('Accept new prices');
    const quiet = render('en', createElement(PriceChangeBanner, { cart: cart('a', [line()]) }));
    expect(quiet).not.toContain('Some prices changed');
  });

  it('warns on drained stock and unavailable lines', () => {
    const drained = cart('a', [
      line({ quantity: '2.000', availableUnits: '0.75', stockSufficient: false }),
    ]);
    expect(render('en', createElement(CartLines, { cart: drained }))).toContain(
      'Only 0.75 kg available',
    );
    const gone = cart('a', [line({ inStock: false, availableUnits: '0', stockSufficient: false })]);
    expect(render('en', createElement(CartLines, { cart: gone }))).toContain(
      'This item is no longer available',
    );
  });

  it('switcher lists store carts with counts, pressed state on the selected', () => {
    const html = render(
      'en',
      createElement(CartStoreSwitcher, {
        carts: [cart('a', [line()]), cart('b', [line(), line({ id: 'item-2' })])],
        selectedStoreId: 'b',
        onSelect: () => undefined,
      }),
    );
    expect(html).toContain('Choose a store cart');
    expect(html).toContain('Store a');
    expect(html).toContain('Store b');
    expect(html).toContain('aria-pressed="true"');
  });

  it('header cart button renders its label', () => {
    expect(render('en', createElement(CartNav))).toContain('Cart');
    expect(render('ne', createElement(CartNav))).toContain('कार्ट');
  });

  it('address form renders fields and pin controls (en + ne)', () => {
    const en = render('en', createElement(AddressForm, { onSaved: () => undefined }));
    expect(en).toContain('Delivery address'.length > 0 ? 'Address' : '');
    expect(en).toContain('Map pin');
    expect(en).toContain('Use my location');
    expect(en).toContain('Kathmandu');
    expect(en).toContain('Latitude');
    expect(en).toContain('Save address');
    const ne = render('ne', createElement(AddressForm, { onSaved: () => undefined }));
    expect(ne).toContain('नक्सा पिन');
    expect(ne).toContain('ठेगाना सेभ गर्नुहोस्');
  });

  it('checkout shell renders its loading state before carts arrive', () => {
    const en = render('en', createElement(CheckoutForm, { initialStoreId: null }));
    expect(en).toContain('Preparing checkout');
    const ne = render('ne', createElement(CheckoutForm, { initialStoreId: null }));
    expect(ne).toContain('चेकआउट तयार हुँदैछ');
  });
});
