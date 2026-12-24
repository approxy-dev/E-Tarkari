import { dictionaries } from '@etarkari/shared/i18n';
import { describe, expect, it } from 'vitest';
import { NAV_SECTIONS, canAccessSection, sectionById, standingFor, visibleNav } from './nav';

const ids = (
  role: Parameters<typeof visibleNav>[0],
  membership: Parameters<typeof visibleNav>[1],
) => visibleNav(role, membership).map((section) => section.id);

describe('visibleNav (T9.01 staff restriction)', () => {
  it('admin sees platform sections, not store operations', () => {
    expect(ids('admin', null)).toEqual([
      'dashboard',
      'orders',
      'queues',
      'stores',
      'offers',
      'flash-deals',
      'kyc',
      'rider-admin',
      'users',
      'refunds',
      'payouts',
      'settlements',
      'categories',
      'banners',
      'settings',
      'audit',
      'reports',
    ]);
  });

  it('owner sees the full store nav, even before creating a store', () => {
    const expected = [
      'dashboard',
      'orders',
      'catalog',
      'inventory',
      'offers',
      'staff',
      'sales',
      'settlements',
      'store-settings',
      'notifications',
      'profile',
    ];
    expect(ids('store_owner', 'owner')).toEqual(expected);
    expect(ids('store_owner', null)).toEqual(expected);
  });

  it('manager sees money and staff sections', () => {
    expect(ids('store_staff', 'manager')).toContain('settlements');
    expect(ids('store_staff', 'manager')).toContain('sales');
    expect(ids('store_staff', 'manager')).toContain('staff');
  });

  it('plain staff sees operations plus read-only store settings — no money, no staff management', () => {
    expect(ids('store_staff', 'staff')).toEqual([
      'dashboard',
      'orders',
      'catalog',
      'inventory',
      'offers',
      'store-settings',
      'notifications',
      'profile',
    ]);
    // No selected store yet: still plain staff until membership says otherwise.
    expect(ids('store_staff', null)).toEqual(ids('store_staff', 'staff'));
  });

  it('membership on the selected store decides, not the account role alone', () => {
    // An owner who is plain staff at the selected store loses money nav there.
    expect(ids('store_owner', 'staff')).not.toContain('settlements');
    expect(ids('store_owner', 'staff')).not.toContain('staff');
  });
});

describe('canAccessSection (URL forcing)', () => {
  const section = (id: string) => {
    const found = sectionById(id);
    if (found === null) throw new Error(`unknown section ${id}`);
    return found;
  };

  it('staff cannot reach money/admin sections by URL', () => {
    for (const id of ['settlements', 'sales', 'staff', 'queues', 'users', 'settings', 'audit']) {
      expect(canAccessSection(section(id), 'store_staff', 'staff')).toBe(false);
    }
  });

  it('admin cannot reach store-only operations; store people cannot reach admin', () => {
    // Orders is the shared board (platform sheet + store queue).
    expect(canAccessSection(section('orders'), 'admin', null)).toBe(true);
    expect(canAccessSection(section('inventory'), 'admin', null)).toBe(false);
    expect(canAccessSection(section('stores'), 'store_owner', 'owner')).toBe(false);
    expect(canAccessSection(section('offers'), 'admin', null)).toBe(true);
    expect(canAccessSection(section('settlements'), 'store_staff', 'manager')).toBe(true);
    // Store settings are visible to every store member (read-only for
    // plain staff, T9.02) but never to the platform admin.
    expect(canAccessSection(section('store-settings'), 'store_staff', 'staff')).toBe(true);
    expect(canAccessSection(section('store-settings'), 'admin', null)).toBe(false);
  });

  it('standingFor falls back by account role', () => {
    expect(standingFor('admin', null)).toBeNull();
    expect(standingFor('store_owner', null)).toBe('owner');
    expect(standingFor('store_staff', null)).toBe('staff');
    expect(standingFor('store_staff', 'manager')).toBe('manager');
  });
});

describe('nav i18n coverage', () => {
  it('every section and role has an en + ne label', () => {
    for (const section of NAV_SECTIONS) {
      expect(
        dictionaries.en.console.nav[section.id as keyof typeof dictionaries.en.console.nav],
      ).toBeTruthy();
      expect(
        dictionaries.ne.console.nav[section.id as keyof typeof dictionaries.ne.console.nav],
      ).toBeTruthy();
    }
    for (const role of [
      'admin',
      'store_owner',
      'store_staff',
      'owner',
      'manager',
      'staff',
    ] as const) {
      expect(dictionaries.en.console.roles[role]).toBeTruthy();
      expect(dictionaries.ne.console.roles[role]).toBeTruthy();
    }
  });
});
