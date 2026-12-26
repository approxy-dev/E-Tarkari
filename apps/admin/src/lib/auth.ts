import { normalizeNepaliPhone } from '@etarkari/shared/constants';
import { toAsciiDigits } from '@etarkari/shared/i18n';

/**
 * Console auth logic (T9.01): the pure decisions behind the login /
 * register / enrollment pages, the session bootstrap and the route
 * guard, kept out of the React components so they are unit-testable
 * without a DOM. Adapted from the web store's T8.02 patterns with the
 * console differences that matter:
 *   - no locale URL prefix, so `next` sanitising is plain same-site;
 *   - login answers three shapes (session / TOTP owed / enrollment
 *     required for an admin with no factor) and the page is a state
 *     machine over them — no session cookie exists in the latter two;
 *   - only `admin` / `store_owner` / `store_staff` may hold a console
 *     session; a customer/rider profile behind the shared cookie names
 *     is a wrong-role state, not a signed-in console user.
 *
 * The session itself is the T2.13 cookie session. The one piece of
 * client state is a non-sensitive "had a session" hint in localStorage
 * (its own key, distinct from the web store's): it decides whether a
 * 401 from `GET /me` is worth a refresh attempt, so anonymous loads do
 * not burn the per-IP refresh rate limit real sessions need.
 */

/** localStorage key for the console session hint (not a credential). */
export const SESSION_HINT_KEY = 'etarkari.console.sessionHint.v1';

/** localStorage key for the selected store id (store picker, §11 exit). */
export const SELECTED_STORE_KEY = 'etarkari.console.selectedStore.v1';

/** The readable CSRF cookie the API sets beside the httpOnly session. */
export const CSRF_COOKIE_NAME = 'et_csrf';

/** Reads the CSRF cookie value out of a `document.cookie` string. */
export function csrfTokenFromCookie(cookieHeader: string): string | null {
  for (const pair of cookieHeader.split(';')) {
    const eq = pair.indexOf('=');
    if (eq <= 0) continue;
    if (pair.slice(0, eq).trim() !== CSRF_COOKIE_NAME) continue;
    const raw = pair.slice(eq + 1).trim();
    if (raw === '') return null;
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return null;
}

/** Browser wrapper: the CSRF token for the typed client's header, or null. */
export function readCsrfToken(): string | null {
  if (typeof document === 'undefined') return null;
  return csrfTokenFromCookie(document.cookie);
}

export const CONSOLE_ROLES = ['admin', 'store_owner', 'store_staff'] as const;
export type ConsoleRole = (typeof CONSOLE_ROLES)[number];

export function isConsoleRole(role: string): role is ConsoleRole {
  return (CONSOLE_ROLES as readonly string[]).includes(role);
}

/**
 * Sanitises a `next` redirect target to a same-site console path, or
 * `/dashboard` when it is anything else. Rejected: protocol-relative
 * (`//evil.com`), backslash tricks, absolute URLs, control characters,
 * and the auth pages themselves (a redirect loop back into login).
 */
export function sanitizeNext(next: string | null | undefined): string {
  const fallback = '/dashboard';
  if (typeof next !== 'string') return fallback;
  const trimmed = next.trim();
  if (trimmed === '' || !trimmed.startsWith('/')) return fallback;
  if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) return fallback;
  for (const char of trimmed) {
    const code = char.codePointAt(0) ?? 0;
    if (code <= 0x20 || code === 0x7f) return fallback;
  }
  const [pathPart, ...rest] = trimmed.split(/(?=[?#])/);
  const path = pathPart ?? '';
  if (path === '/' || path === '/login' || path === '/register' || path === '/reset-password') {
    return fallback;
  }
  return `${path}${rest.join('')}`;
}

/**
 * The login href for a protected route, carrying the sanitised return
 * path. `expired` marks a session that ended mid-work (T9.09) so the
 * login page can explain the bounce instead of looking like a bug;
 * it is a fixed flag, never user input echoed back.
 */
export function loginPath(next?: string | null, expired = false): string {
  const base = `/login?next=${encodeURIComponent(sanitizeNext(next))}`;
  return expired ? `${base}&expired=1` : base;
}

export type SessionStatus = 'loading' | 'authenticated' | 'anonymous';

/**
 * The guard decision for a console page: where to redirect, or null to
 * render. Loading renders neither content nor a redirect — bouncing a
 * signed-in user to login while `/me` is still in flight is the classic
 * session-bootstrap flash.
 */
export function guardRedirect(
  status: SessionStatus,
  currentPath: string,
  expired = false,
): string | null {
  if (status !== 'anonymous') return null;
  return loginPath(currentPath, expired);
}

/** Normalises a typed phone (Devanagari digits accepted) or returns null. */
export function normalizeEmailInput(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

export function normalizePhoneInput(raw: string): string | null {
  return normalizeNepaliPhone(toAsciiDigits(raw).replace(/[\s-]/g, ''));
}

/** A six-digit code as typed (Devanagari digits accepted), or null. */
export function normalizeCodeInput(raw: string): string | null {
  const code = toAsciiDigits(raw).replace(/\s/g, '');
  return /^[0-9]{6}$/.test(code) ? code : null;
}

/** The console user shape the auth responses carry (masked phone). */
export interface ConsoleUser {
  id: string;
  role: string;
  fullName: string;
  phone: string;
  email: string | null;
  preferredLanguage: 'en' | 'ne';
  status: string;
}

/** The profile shape the session bootstrap carries (`GET /me`). */
export interface SessionUser extends ConsoleUser {
  phoneVerified: boolean;
}

/**
 * The three answers `POST /auth/console/login` can give, discriminated
 * for the login page state machine. `mfaToken`/`enrollToken` are
 * short-lived purpose tokens held in component state only — never in
 * storage, never in a URL.
 */
export type LoginOutcome =
  | { kind: 'session'; user: ConsoleUser; expiresIn: number }
  | { kind: 'mfa_required'; mfaToken: string }
  | { kind: 'mfa_enrollment_required'; enrollToken: string };

export function classifyLoginResponse(response: unknown): LoginOutcome | null {
  if (typeof response !== 'object' || response === null) return null;
  const candidate = response as Record<string, unknown>;
  if (candidate.mfaRequired === true && typeof candidate.mfaToken === 'string') {
    return { kind: 'mfa_required', mfaToken: candidate.mfaToken };
  }
  if (candidate.mfaEnrollmentRequired === true && typeof candidate.enrollToken === 'string') {
    return { kind: 'mfa_enrollment_required', enrollToken: candidate.enrollToken };
  }
  if (
    typeof candidate.expiresIn === 'number' &&
    typeof candidate.user === 'object' &&
    candidate.user !== null
  ) {
    return {
      kind: 'session',
      user: candidate.user as ConsoleUser,
      expiresIn: candidate.expiresIn,
    };
  }
  return null;
}

/**
 * Maps an API validation field error to a dictionary key, or null when
 * the generic `errors.VALIDATION_ERROR` line is the honest rendering.
 * Password-policy rules arrive as `params.fields[].rule` values from the
 * API policy checker and map onto `validation.password.*`.
 */
export function fieldErrorKey(field: string, rule: string): string | null {
  if (field === 'password' || field === 'newPassword') {
    switch (rule) {
      case 'password_too_short':
        return 'validation.password.tooShort';
      case 'password_too_long':
        return 'validation.password.tooLong';
      case 'password_too_common':
        return 'validation.password.tooCommon';
      case 'password_contains_phone':
        return 'validation.password.containsPhone';
      case 'password_repeated':
        return 'validation.password.repeated';
      case 'password_sequential':
        return 'validation.password.sequential';
      default:
        return null;
    }
  }
  if (rule === 'required') return 'validation.requiredField';
  if (field === 'phone') return 'validation.invalidPhone';
  if (field === 'code') return 'validation.invalidOtp';
  if (field === 'fullName') return 'console.validation.nameTooShort';
  if (field === 'email') return 'console.validation.emailInvalid';
  return null;
}

/**
 * The downloadable recovery-codes file body. Built from the codes in
 * memory at enrollment-confirm time only; the codes are never stored
 * client-side beyond that screen.
 */
export function recoveryCodesFile(codes: string[], heading: string): string {
  return `${heading}\n\n${codes.join('\n')}\n`;
}

export interface BootstrapDeps {
  fetchProfile: () => Promise<SessionUser>;
  refreshSession: () => Promise<unknown>;
  hasSessionHint: () => boolean;
  isUnauthorized: (error: unknown) => boolean;
}

export type BootstrapResult =
  | { status: 'authenticated'; user: SessionUser }
  | { status: 'wrong_role'; user: SessionUser }
  | { status: 'anonymous'; clearHint: boolean };

/**
 * Session bootstrap: `GET /me`; on 401 with a session hint, one refresh
 * rotation and one retry; anything else is anonymous. A profile whose
 * role is not a console role (a customer/rider cookie presented on the
 * console origin) is `wrong_role`, so the login page can say so instead
 * of looping. A non-401 failure keeps the hint — the session may be
 * fine and the API merely unreachable.
 */
export async function bootstrapSession(deps: BootstrapDeps): Promise<BootstrapResult> {
  const judge = (user: SessionUser): BootstrapResult =>
    isConsoleRole(user.role) ? { status: 'authenticated', user } : { status: 'wrong_role', user };
  // No hint = never signed in here: skip the /me probe so the
  // login page stays console-clean (fix 21, admin twin).
  if (!deps.hasSessionHint()) return { status: 'anonymous', clearHint: false };
  try {
    return judge(await deps.fetchProfile());
  } catch (error) {
    if (!deps.isUnauthorized(error)) return { status: 'anonymous', clearHint: false };
  }
  try {
    await deps.refreshSession();
    return judge(await deps.fetchProfile());
  } catch {
    return { status: 'anonymous', clearHint: true };
  }
}

/**
 * Whether a reconnect should re-run the session bootstrap. A browser
 * reopened offline bootstraps to anonymous on a transport failure but
 * keeps the hint (the saved cookie session may be perfectly valid);
 * when the link returns, re-bootstrapping restores that session
 * automatically — no reload, no fresh login. No hint (never signed
 * in, logged out, or a definitively refused refresh cleared it)
 * means no probe, exactly like the mount bootstrap.
 */
export function shouldRebootstrapOnReconnect(status: SessionStatus, hasHint: boolean): boolean {
  return status === 'anonymous' && hasHint;
}
