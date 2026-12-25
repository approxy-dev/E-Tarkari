import { APP_ROLE } from './app-identity';

/**
 * Role routing decision: which route group a session state belongs
 * in. Pure and unit-tested; the root layout applies it with
 * expo-router segments so a signed-in user can never sit in auth,
 * whatever deep link or back-stack state arrives. Signed-out
 * shoppers are guests (production pass A): they browse home,
 * stores, products and their device-local cart in the customer
 * group and visit auth only when they choose to — checkout,
 * orders and account ask for login at the screen level.
 *
 * Phase E split: this binary serves only the `customer` role. Any
 * other signed-in role (the other app's users, staff) is
 * `unsupported`: the app says which app to use and offers logout
 * instead of guessing a home.
 */

export type SessionStatus = 'loading' | 'signed-out' | 'signed-in';
export type MobileRole = 'customer' | 'rider';

export type RouteGroup = '(auth)' | '(customer)' | 'unsupported' | 'wait';

export function homeGroupForRole(role: string): RouteGroup {
  return role === APP_ROLE ? '(customer)' : 'unsupported';
}

/**
 * The group the user should be in, or 'wait' while the session is
 * still resolving (splash stays up; no flash of login for a
 * signed-in user, no flash of home for a signed-out one).
 */
export function requiredGroup(status: SessionStatus, role: string | null): RouteGroup {
  if (status === 'loading') return 'wait';
  // Guests default to the customer group (browse first, login at
  // checkout); the auth group stays reachable by choice.
  if (status === 'signed-out' || role === null) return '(customer)';
  return homeGroupForRole(role);
}

/**
 * The redirect the root guard should apply, or null to stay.
 * Guests may sit in either the customer group (browsing/cart) or
 * the auth group (logging in); anywhere else (unsupported, an
 * unknown deep link) sends them to guest home. Signed-in users
 * are pinned to their role group exactly as before.
 */
export function routeRedirect(
  status: SessionStatus,
  role: string | null,
  currentGroup: string | undefined,
): string | null {
  if (status === 'loading') return null;
  if (status === 'signed-out' || role === null) {
    return currentGroup === '(customer)' || currentGroup === '(auth)'
      ? null
      : GROUP_HOME['(customer)'];
  }
  const required = homeGroupForRole(role);
  return currentGroup === required ? null : GROUP_HOME[required as Exclude<RouteGroup, 'wait'>];
}

/** Href of each group's entry screen (the redirect target). */
export const GROUP_HOME: Record<Exclude<RouteGroup, 'wait'>, string> = {
  '(auth)': '/(auth)/login',
  '(customer)': '/(customer)',
  unsupported: '/unsupported',
};
