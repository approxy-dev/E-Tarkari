import { APP_ROLE } from './app-identity';

/**
 * Role routing decision: which route group a session state belongs
 * in. Pure and unit-tested; the root layout applies it with
 * expo-router segments so a signed-in user can never sit in auth
 * and a signed-out user can never sit in the app group, whatever
 * deep link or back-stack state arrives.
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
  if (status === 'signed-out' || role === null) return '(auth)';
  return homeGroupForRole(role);
}

/** Href of each group's entry screen (the redirect target). */
export const GROUP_HOME: Record<Exclude<RouteGroup, 'wait'>, string> = {
  '(auth)': '/(auth)/login',
  '(customer)': '/(customer)',
  unsupported: '/unsupported',
};
