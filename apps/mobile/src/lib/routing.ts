/**
 * Role routing decision (T10.01): which route group a session state
 * belongs in. Pure and unit-tested; the root layout applies it with
 * expo-router segments so a signed-in customer can never sit in the
 * rider group (or back in auth) and a signed-out user can never sit
 * in a role group, whatever deep link or back-stack state arrives.
 *
 * Only `customer` and `rider` self-register and use this app
 * (ROADMAP §12). A staff account that somehow holds a mobile
 * session (admin/store roles can OTP-verify too) is `unsupported`:
 * the app says so and offers logout instead of guessing a home.
 */

export type SessionStatus = 'loading' | 'signed-out' | 'signed-in';
export type MobileRole = 'customer' | 'rider';

export type RouteGroup = '(auth)' | '(customer)' | '(rider)' | 'unsupported' | 'wait';

export function homeGroupForRole(role: string): RouteGroup {
  if (role === 'customer') return '(customer)';
  if (role === 'rider') return '(rider)';
  return 'unsupported';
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
  '(rider)': '/(rider)',
  unsupported: '/unsupported',
};
