import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { stitch, theme } from './theme';

/**
 * Stitch customer screens (2026-12-26): the geometry/brand rules
 * that must not drift — cream page, white-tile logo only in the
 * dark header, transparent floating splash logo, 76dp bottom nav
 * (Home/Categories/Cart/Orders/Account), selectable language
 * cards, clean card-less email-code auth, pale offline saved-data
 * banner, and eSewa still selectable beside COD at checkout.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const mobileRoot = path.resolve(here, '..', '..');
const read = (relative: string): string => readFileSync(path.join(mobileRoot, relative), 'utf8');

describe('stitch customer UI', () => {
  it('uses Boss cream page and stitch geometry', () => {
    expect(theme.page).toBe('#FAF7F0');
    expect(theme.primary).toBe('#0B5D2E');
    expect(theme.inactive).toBe('#7A7F7A');
    expect(stitch.tabBarHeight).toBe(76);
    expect(stitch.cardRadius).toBe(18);
  });

  it('dark header carries the white-tile logo; splash floats transparent', () => {
    const header = read('src/components/customer-header.tsx');
    expect(header).toContain('<BrandLogo size={36} tile />');
    expect(header).toContain('theme.primary');
    const splash = read('src/components/brand-splash.tsx');
    expect(splash).toContain('<BrandLogo size={168} />');
    expect(splash).not.toContain('tile />');
    expect(splash).toContain('styles.dots');
  });

  it('bottom nav is 76dp with the five stitch tabs', () => {
    const layout = read('app/(customer)/(tabs)/_layout.tsx');
    expect(layout).toContain('height: 76 + insets.bottom');
    for (const label of [
      "t('web.nav.home')",
      "t('web.nav.categories')",
      "t('web.nav.cart')",
      "t('web.nav.orders')",
      "t('web.nav.account')",
    ]) {
      expect(layout).toContain(label);
    }
  });

  it('language pick is selectable cards with one continue', () => {
    const pick = read('src/components/language-pick.tsx');
    expect(pick).toContain('accessibilityRole="radio"');
    expect(pick).toContain("useState<Locale>('ne')");
    expect(pick).toContain('setLocale(selected)');
    expect(pick).not.toContain('produce-language');
  });

  it('auth is clean and card-less, guest browsing kept', () => {
    const auth = read('src/components/auth-screen.tsx');
    expect(auth).not.toContain('TrustStrip');
    expect(auth).toContain("t('mobile.browseAsGuest')");
    expect(auth).toContain("t('web.auth.subtitle')");
  });

  it('offline banner is the pale saved-data card with retry', () => {
    const banner = read('src/components/offline-banner.tsx');
    expect(banner).toContain('theme.offlineWash');
    expect(banner).toContain("t('common.retry')");
    expect(banner).toContain("t('mobile.offlineBody')");
  });

  it('every stitch screen mounts the dark header', () => {
    for (const screen of [
      'app/(customer)/(tabs)/stores.tsx',
      'app/(customer)/(tabs)/cart.tsx',
      'app/(customer)/(tabs)/orders.tsx',
      'app/(customer)/(tabs)/account.tsx',
      'app/(customer)/catalog.tsx',
      'app/(customer)/categories.tsx',
      'app/(customer)/store/[id].tsx',
      'app/(customer)/product/[id].tsx',
      'app/(customer)/checkout.tsx',
      'app/(customer)/order/[id].tsx',
      'app/(customer)/notifications.tsx',
    ]) {
      expect(read(screen), screen).toContain('<CustomerHeader');
    }
  });

  it('eSewa stays selectable like COD at checkout', () => {
    const checkout = read('app/(customer)/checkout.tsx');
    expect(checkout).toContain("selected={paymentMethod === 'cod'}");
    expect(checkout).toContain("(['esewa', 'khalti'] as const)");
    expect(checkout).toContain('selected={paymentMethod === method}');
  });
});
