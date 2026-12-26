import { normalizeNepaliPhone } from '@etarkari/shared/constants';
import { toAsciiDigits } from '@etarkari/shared/i18n';
import { localePath, type Locale } from './i18n';

/**
 * Customer web auth logic (T8.02): the pure decisions behind the login
 * and register pages, the session bootstrap and the route guard, kept out of the React
 * components so they are unit-testable without a DOM.
 *
 * The session itself is a cookie session (`et_at`/`et_rt` httpOnly,
 * `et_csrf` readable — see the API's web-auth controller). No token is
 * ever held in JS. The one piece of client state is a non-sensitive
 * "had a session" hint in localStorage: it decides whether a 401 from
 * `GET /me` is worth a refresh attempt, so anonymous page loads do not
 * burn the per-IP refresh rate limit that real sessions need.
 */

/** localStorage key for the session hint (not a credential). */
export const SESSION_HINT_KEY = 'etarkari.sessionHint.v1';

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

/**
 * Sanitises a `next` redirect target to a same-site path in the active
 * locale, or the locale home when it is anything else.
 *
 * Accepted: an absolute path on this site (`/en/checkout`, `/ne/account`),
 * optionally with query/hash. Rejected: protocol-relative (`//evil.com`),
 * backslash tricks (`/\evil.com`, which some browsers normalise to `//`),
 * absolute URLs, control characters, and the login page itself (a redirect
 * loop). A path in the *other* locale is rewritten to the active locale so
 * the language the user chose is the language they land in; an unprefixed
 * path gains the locale prefix.
 */
export function sanitizeNext(next: string | null | undefined, locale: Locale): string {
  const fallback = localePath(locale, '/');
  if (typeof next !== 'string') return fallback;
  const trimmed = next.trim();
  if (trimmed === '' || !trimmed.startsWith('/')) return fallback;
  if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) return fallback;
  // Control characters and whitespace inside the path are never legitimate
  // here and are how redirect filters get confused.
  for (const char of trimmed) {
    const code = char.codePointAt(0) ?? 0;
    if (code <= 0x20 || code === 0x7f) return fallback;
  }

  const [pathPart, ...rest] = trimmed.split(/(?=[?#])/);
  const suffix = rest.join('');
  const segments = (pathPart ?? '').split('/').filter(Boolean);
  const first = segments[0];
  if (first === 'en' || first === 'ne') {
    segments[0] = locale;
  } else {
    segments.unshift(locale);
  }
  const path = `/${segments.join('/')}`;
  // Neither auth page is a return target: landing back on login/register
  // after verifying would loop (or strand a signed-in user on a form).
  if (path === localePath(locale, '/login') || path === localePath(locale, '/register')) {
    return fallback;
  }
  return `${path}${suffix}`;
}

/** The login href for a protected route, carrying the sanitised return path. */
export function loginPath(locale: Locale, next?: string | null): string {
  const target = sanitizeNext(next, locale);
  return `${localePath(locale, '/login')}?next=${encodeURIComponent(target)}`;
}

export type SessionStatus = 'loading' | 'authenticated' | 'anonymous';

/**
 * The guard decision for a protected page: where to redirect, or null to
 * render. Loading renders neither content nor a redirect — bouncing a
 * signed-in user to login while `/me` is still in flight is the classic
 * session-bootstrap flash.
 */
export function guardRedirect(
  status: SessionStatus,
  locale: Locale,
  currentPath: string,
): string | null {
  if (status !== 'anonymous') return null;
  return loginPath(locale, currentPath);
}

/** Normalises a typed email or returns null. */
export function normalizeEmailInput(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

/** Normalises a typed phone (Devanagari digits accepted) or returns null. */
export function normalizePhoneInput(raw: string): string | null {
  return normalizeNepaliPhone(toAsciiDigits(raw).replace(/[\s-]/g, ''));
}

/** A six-digit OTP code as typed (Devanagari digits accepted), or null. */
export function normalizeCodeInput(raw: string): string | null {
  const code = toAsciiDigits(raw).replace(/\s/g, '');
  return /^[0-9]{6}$/.test(code) ? code : null;
}

/**
 * Which auth page a form instance serves. Fixed by the page — login and
 * register are separate routes (`/[locale]/login`, `/[locale]/register`),
 * never a toggle — because the OTP purposes are distinct server-side and
 * the request endpoint must not reveal whether an account exists: the
 * page asks, the API answers identically either way, and a wrong-purpose
 * code simply never arrives / never verifies.
 */
export type AuthMode = 'login' | 'signup';
export type AuthStep = 'details' | 'code';

export interface AuthFlowState {
  step: AuthStep;
  /** Seconds until resend is allowed; 0 means resend now. */
  resendInSeconds: number;
  busy: boolean;
}

export const initialAuthFlow: AuthFlowState = {
  step: 'details',
  resendInSeconds: 0,
  busy: false,
};

export type AuthFlowEvent =
  | { type: 'requestStarted' }
  | { type: 'codeSent'; resendAfterSeconds: number }
  | { type: 'requestFailed' }
  | { type: 'verifyStarted' }
  | { type: 'verifyFailed' }
  | { type: 'changeDetails' }
  | { type: 'tick' };

/** The auth form's state machine: details → send code → code → verify. */
export function authFlowReducer(state: AuthFlowState, event: AuthFlowEvent): AuthFlowState {
  switch (event.type) {
    case 'requestStarted':
    case 'verifyStarted':
      return { ...state, busy: true };
    case 'codeSent':
      return {
        ...state,
        step: 'code',
        busy: false,
        resendInSeconds: Math.max(0, Math.trunc(event.resendAfterSeconds)),
      };
    case 'requestFailed':
    case 'verifyFailed':
      return { ...state, busy: false };
    case 'changeDetails':
      return { ...state, step: 'details', busy: false, resendInSeconds: 0 };
    case 'tick':
      return state.resendInSeconds > 0
        ? { ...state, resendInSeconds: state.resendInSeconds - 1 }
        : state;
  }
}

/**
 * Maps an API validation field error to a dictionary key, or null when the
 * generic `errors.VALIDATION_ERROR` line is the honest rendering.
 */
export function fieldErrorKey(field: string, rule: string): string | null {
  if (rule === 'required') return 'validation.requiredField';
  if (field === 'phone') return 'validation.invalidPhone';
  if (field === 'email') return 'validation.invalidEmail';
  if (field === 'code') return 'validation.invalidOtp';
  return null;
}

/**
 * Which visible input an API validation field attaches to: the email
 * field, the register page's mobile field, or the code field. Anything
 * unrecognised renders only as the generic line.
 */
export function authFieldTarget(field: string): 'email' | 'phone' | 'code' | null {
  if (field === 'email' || field === 'phone' || field === 'code') return field;
  return null;
}

/** The profile shape the session bootstrap carries (`GET /me`). */
export interface SessionUser {
  id: string;
  role: string;
  fullName: string;
  phone: string;
  email: string | null;
  preferredLanguage: Locale;
  status: string;
  phoneVerified: boolean;
}

export interface BootstrapDeps {
  fetchProfile: () => Promise<SessionUser>;
  refreshSession: () => Promise<unknown>;
  hasSessionHint: () => boolean;
  /** True when the error is the API's 401 (no/expired access cookie). */
  isUnauthorized: (error: unknown) => boolean;
}

export type BootstrapResult =
  { status: 'authenticated'; user: SessionUser } | { status: 'anonymous'; clearHint: boolean };

/**
 * Session bootstrap: `GET /me`; on 401 with a session hint, one refresh
 * rotation and one retry; anything else is anonymous. A non-401 failure
 * (network, 5xx) keeps the hint — the session may be fine and the API
 * merely unreachable — while a failed refresh clears it, so later loads
 * stop trying.
 */
export async function bootstrapSession(deps: BootstrapDeps): Promise<BootstrapResult> {
  // No hint = this browser never signed in (or signed out): skip
  // the /me probe entirely so public pages stay console-clean
  // instead of logging a 401 on every anonymous load (fix 21).
  if (!deps.hasSessionHint()) return { status: 'anonymous', clearHint: false };
  try {
    return { status: 'authenticated', user: await deps.fetchProfile() };
  } catch (error) {
    if (!deps.isUnauthorized(error)) return { status: 'anonymous', clearHint: false };
  }
  try {
    await deps.refreshSession();
    return { status: 'authenticated', user: await deps.fetchProfile() };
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
