import type { ConsoleRole } from './auth';

/**
 * Role-based console navigation (T9.01).
 *
 * One registry drives the sidebar, the placeholder routes and the
 * access check, so a section cannot appear in nav but 404, or be
 * reachable by URL while hidden. Visibility is by account role plus,
 * for store people, the membership role on the *selected* store
 * (`myRole` from `GET /stores/mine`): an owner of one store who is
 * plain staff at another sees money sections only while their own
 * store is selected. The API remains the authority — hiding a section
 * is UX, and every later task's endpoints re-check server-side — but
 * the registry mirrors the API's own rules where they exist:
 *   - settlements are owner/manager money (T6.09); plain staff never;
 *   - sales is a T9.05 money page, hidden from plain staff even though
 *     the sales-report endpoint itself would answer them (stricter UI,
 *     recorded in phase9-notes §1);
 *   - staff management writes are owner-only (T3.03); a manager may
 *     list staff, so the section shows for managers read-only later;
 *   - offers show for plain staff read-only (the API's management view
 *     answers them; writes are owner/manager).
 *
 * Admin and store sections share the `offers`/`settlements`/`dashboard`
 * routes: the same path renders the platform or the store variant by
 * role in later tasks. `profile`/`notifications` are the shared
 * sections from the §11 inventory.
 */

export type StoreMembershipRole = 'owner' | 'manager' | 'staff' | 'admin';

export type NavAudience = 'admin' | 'store' | 'shared';
/** Minimum store standing for a store section. */
export type StoreStanding = 'staff' | 'manager' | 'owner';

export type NavGroup = 'operations' | 'people' | 'money' | 'platform' | 'store' | 'account';

export interface NavSection {
  /** Route segment and dictionary suffix (`console.nav.<id>`). */
  id: string;
  audience: NavAudience;
  /** Sidebar group heading (`console.navGroups.<group>`), redesign Phase D. */
  group: NavGroup;
  /** For store sections: the least standing that may see it. */
  minStanding?: StoreStanding;
}

export const NAV_SECTIONS: readonly NavSection[] = [
  { id: 'dashboard', audience: 'shared', group: 'operations' },
  // Orders board is shared: platform admin sees every store's board
  // (sheet Orders), store people see their store queue. The API
  // authorises admin reads per store; assignment is admin-only.
  { id: 'orders', audience: 'shared', minStanding: 'staff', group: 'operations' },
  // Platform admin (§11 Admin row).
  { id: 'queues', audience: 'admin', group: 'operations' },
  { id: 'stores', audience: 'admin', group: 'operations' },
  { id: 'offers', audience: 'shared', minStanding: 'staff', group: 'operations' },
  { id: 'kyc', audience: 'admin', group: 'people' },
  // Rider Admin 360 + flash deals (redesign Phase D/F): platform-only,
  // store roles never see rider identity/COD or platform deal pricing.
  { id: 'rider-admin', audience: 'admin', group: 'people' },
  { id: 'flash-deals', audience: 'admin', group: 'operations' },
  { id: 'users', audience: 'admin', group: 'people' },
  { id: 'refunds', audience: 'admin', group: 'money' },
  { id: 'payouts', audience: 'admin', group: 'money' },
  { id: 'settlements', audience: 'shared', minStanding: 'manager', group: 'money' },
  { id: 'categories', audience: 'admin', group: 'platform' },
  { id: 'banners', audience: 'admin', group: 'platform' },
  { id: 'settings', audience: 'admin', group: 'platform' },
  { id: 'audit', audience: 'admin', group: 'platform' },
  { id: 'reports', audience: 'admin', group: 'platform' },
  // Store operations (§11 Store row).
  { id: 'catalog', audience: 'store', minStanding: 'staff', group: 'store' },
  { id: 'inventory', audience: 'store', minStanding: 'staff', group: 'store' },
  { id: 'sales', audience: 'store', minStanding: 'manager', group: 'money' },
  { id: 'staff', audience: 'store', minStanding: 'manager', group: 'people' },
  // Store settings (T9.02): every store member may view; writes are
  // owner (profile) / owner+manager (hours, tiers, zones) per the API,
  // so plain staff get the read-only rendering, not a hidden section.
  { id: 'store-settings', audience: 'store', minStanding: 'staff', group: 'store' },
  // Shared.
  { id: 'notifications', audience: 'shared', group: 'account' },
  { id: 'profile', audience: 'shared', group: 'account' },
] as const;

const STANDING_RANK: Record<StoreStanding, number> = { staff: 1, manager: 2, owner: 3 };

/**
 * The caller's standing on the selected store. An owner with no store
 * yet keeps owner standing (their empty dashboard still shows the full
 * store nav — onboarding is T9.02, and hiding everything would make
 * the acceptance state look broken); a staff account with no selected
 * store is plain staff until a membership says otherwise.
 */
export function standingFor(
  role: ConsoleRole,
  membership: StoreMembershipRole | null,
): StoreStanding | null {
  if (role === 'admin') return null;
  if (membership === 'owner' || membership === 'manager' || membership === 'staff') {
    return membership;
  }
  return role === 'store_owner' ? 'owner' : 'staff';
}

export function canAccessSection(
  section: NavSection,
  role: ConsoleRole,
  membership: StoreMembershipRole | null,
): boolean {
  if (section.audience === 'admin') return role === 'admin';
  if (role === 'admin') {
    // Admin sees the shared sections; store-only operations belong to
    // the store's people (the admin reaches a store via Stores).
    return section.audience === 'shared';
  }
  if (section.audience === 'shared' && section.minStanding === undefined) return true;
  const standing = standingFor(role, membership);
  if (standing === null) return false;
  return STANDING_RANK[standing] >= STANDING_RANK[section.minStanding ?? 'staff'];
}

/**
 * Sidebar order per audience: the shared sections sit at different
 * places for admin (offers/settlements are approval/money queues) and
 * for store people (offers/settlements follow inventory), so order is
 * not the registry's declaration order.
 */
const NAV_ORDER: Record<'admin' | 'store', readonly string[]> = {
  // Sheet order exactly. Admin notifications/profile stay routable
  // (bell + user footer) but off the sidebar, as drawn.
  admin: [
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
  ],
  store: [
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
  ],
};

/** Sidebar sections for this caller, in audience order. */
export function visibleNav(
  role: ConsoleRole,
  membership: StoreMembershipRole | null,
): NavSection[] {
  const order = NAV_ORDER[role === 'admin' ? 'admin' : 'store'];
  return order
    .map((id) => sectionById(id))
    .filter((section): section is NavSection => section !== null)
    .filter((section) => canAccessSection(section, role, membership));
}

export function sectionById(id: string): NavSection | null {
  return NAV_SECTIONS.find((section) => section.id === id) ?? null;
}

export function sectionPath(section: NavSection): string {
  return `/${section.id}`;
}
