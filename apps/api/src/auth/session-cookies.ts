import { timingSafeEqual } from 'node:crypto';
import { randomToken } from '../crypto/random.js';
import { servedPath } from '../http/routing.js';

/**
 * The browser session cookies (spec D10, §7.4) and the CSRF double-submit
 * value that travels with them. Two surfaces share this shape: the console
 * (T2.13, admin/store password auth) and the customer web store (T8.02,
 * OTP auth). They deliberately share the cookie *names* — `et_at`/`et_csrf`
 * at path `/`, so the JWT and CSRF guards need no per-surface variant and a
 * browser holds exactly one signed-in identity at a time — and differ only
 * in the refresh cookie's path (below), so each surface's refresh token is
 * sent only to its own auth routes.
 *
 * ## The refresh cookie's path
 *
 * The spec writes `et_rt` with path `/auth/console`. The routes are actually
 * served under the global prefix, at `/api/v1/auth/console/...`, and a cookie
 * scoped to `/auth/console` would never be sent to them — refresh would fail
 * in every browser while passing every test that sets the header by hand.
 * The path is therefore derived from `servedPath('auth', 'console')`, the
 * same helper the OpenAPI document uses, so the cookie scope and the served
 * routes cannot drift apart. The intent of the spec — the refresh token is
 * only ever sent to its own surface's auth endpoints, not to the whole API —
 * is preserved; only the literal string changes. See §18 of
 * `docs/phase2-notes.md`. The customer web surface (T8.02) scopes its
 * `et_rt` to `servedPath('auth', 'web')` the same way: same cookie name,
 * different path, so a browser can hold both refresh cookies and each is
 * presented only where it belongs.
 *
 * ## Why the CSRF cookie is readable
 *
 * Double-submit: the server sets a random value in a cookie the page's
 * JavaScript can read, and requires the same value back in `X-CSRF-Token`.
 * A cross-site form can make the browser *send* cookies but cannot *read*
 * them, so it cannot produce the header. `SameSite=Strict` already blocks
 * most of this; the token is the second layer for the cases SameSite does
 * not cover (a compromised sibling subdomain, a future SameSite relaxation).
 * The CSRF value is not a credential — knowing it without the httpOnly
 * session cookies grants nothing — which is why it may be readable.
 */

/** Access-token cookie. httpOnly; sent to the whole API. */
export const ACCESS_COOKIE = 'et_at';
/** Refresh-token cookie. httpOnly; sent only to its surface's auth routes. */
export const REFRESH_COOKIE = 'et_rt';
/** CSRF double-submit cookie. Readable by the page's JavaScript. */
export const CSRF_COOKIE = 'et_csrf';
/** Header the page echoes the CSRF cookie value in. */
export const CSRF_HEADER = 'x-csrf-token';

/** Path the access and CSRF cookies are scoped to: the whole origin. */
export const ACCESS_COOKIE_PATH = '/';
/** Path the console refresh cookie is scoped to: the served console auth routes. */
export const CONSOLE_REFRESH_COOKIE_PATH = servedPath('auth', 'console');
/** Path the customer-web refresh cookie is scoped to: the served web auth routes. */
export const WEB_REFRESH_COOKIE_PATH = servedPath('auth', 'web');
/** The console refresh path, under its original (T2.13) name. */
export const REFRESH_COOKIE_PATH = CONSOLE_REFRESH_COOKIE_PATH;

/** Cookie attributes that come from configuration rather than the session. */
export interface CookieConfig {
  /** `COOKIE_DOMAIN`; undefined leaves the cookie host-only (the safer default). */
  domain?: string;
  /**
   * `COOKIE_SECURE`. The spec says Secure; configuration decides because a
   * Secure cookie is silently dropped over plain-http local development,
   * which would make the console unusable on a developer machine. Production
   * config validation already refuses `COOKIE_SECURE=false` there.
   */
  secure: boolean;
  /**
   * Which surface's refresh-cookie path to set/clear. Defaults to the
   * console path (the original caller); the customer web controller passes
   * `WEB_REFRESH_COOKIE_PATH`. Setting and clearing must agree, which is
   * why the path travels in the same config object both sides build.
   */
  refreshPath?: string;
}

/** The three values a session response sets. Tokens never appear in a body. */
export interface SessionCookies {
  accessToken: string;
  refreshToken: string;
  /** Access-token lifetime in seconds; the `et_at`/`et_csrf` max-age. */
  accessTtlSeconds: number;
  /** Refresh-token lifetime in seconds; the `et_rt` max-age. */
  refreshTtlSeconds: number;
}

/**
 * Builds the `Set-Cookie` values for a fresh or rotated session.
 *
 * A new CSRF value is minted on every session issue and rotation: the value
 * is cheap, and rotating it with the session means a leaked CSRF token has
 * the same lifetime as the access token it was issued beside.
 */
export function sessionCookieHeaders(cookies: SessionCookies, config: CookieConfig): string[] {
  return [
    serializeCookie(ACCESS_COOKIE, cookies.accessToken, {
      path: ACCESS_COOKIE_PATH,
      maxAgeSeconds: cookies.accessTtlSeconds,
      httpOnly: true,
      config,
    }),
    serializeCookie(REFRESH_COOKIE, cookies.refreshToken, {
      path: config.refreshPath ?? CONSOLE_REFRESH_COOKIE_PATH,
      maxAgeSeconds: cookies.refreshTtlSeconds,
      httpOnly: true,
      config,
    }),
    serializeCookie(CSRF_COOKIE, randomToken(32), {
      path: ACCESS_COOKIE_PATH,
      // The CSRF value only matters while the access cookie it guards is
      // live; a longer life would keep a stale value valid across logins.
      maxAgeSeconds: cookies.accessTtlSeconds,
      httpOnly: false,
      config,
    }),
  ];
}

/**
 * Builds the `Set-Cookie` values that clear the session.
 *
 * Clearing requires the same name, path and domain with an expired max-age;
 * a mismatched path would leave the real cookie in place while looking
 * cleared in the response. The paths come from the same constants the
 * setting side uses, so the two cannot disagree.
 */
export function clearedCookieHeaders(config: CookieConfig): string[] {
  return [
    serializeCookie(ACCESS_COOKIE, '', {
      path: ACCESS_COOKIE_PATH,
      maxAgeSeconds: 0,
      httpOnly: true,
      config,
    }),
    serializeCookie(REFRESH_COOKIE, '', {
      path: config.refreshPath ?? CONSOLE_REFRESH_COOKIE_PATH,
      maxAgeSeconds: 0,
      httpOnly: true,
      config,
    }),
    serializeCookie(CSRF_COOKIE, '', {
      path: ACCESS_COOKIE_PATH,
      maxAgeSeconds: 0,
      httpOnly: false,
      config,
    }),
  ];
}

function serializeCookie(
  name: string,
  value: string,
  options: { path: string; maxAgeSeconds: number; httpOnly: boolean; config: CookieConfig },
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${options.path}`,
    `Max-Age=${Math.max(0, Math.trunc(options.maxAgeSeconds))}`,
    'SameSite=Strict',
  ];
  if (options.httpOnly) parts.push('HttpOnly');
  if (options.config.secure) parts.push('Secure');
  if (options.config.domain) parts.push(`Domain=${options.config.domain}`);
  return parts.join('; ');
}

/**
 * Parses a `Cookie` request header into a name → value map.
 *
 * Deliberately small and strict: no cookie-parser dependency for three known
 * names, values are percent-decoded (the setting side encodes), and a
 * malformed pair is skipped rather than failing the request — a browser
 * sends every cookie for the origin, including ones other tools set badly,
 * and none of them should be able to break authentication. The first
 * occurrence of a name wins, matching how browsers order more specific
 * paths first.
 */
export function parseCookies(header: string | string[] | undefined): Map<string, string> {
  const cookies = new Map<string, string>();
  if (typeof header !== 'string') return cookies;
  for (const pair of header.split(';')) {
    const eq = pair.indexOf('=');
    if (eq <= 0) continue;
    const name = pair.slice(0, eq).trim();
    if (!name || cookies.has(name)) continue;
    const raw = pair.slice(eq + 1).trim();
    try {
      cookies.set(name, decodeURIComponent(raw));
    } catch {
      // A value that is not valid percent-encoding is kept verbatim; it will
      // simply not match any token this server issued.
      cookies.set(name, raw);
    }
  }
  return cookies;
}

/** One cookie's value from a request header, or null. */
export function cookieValue(header: string | string[] | undefined, name: string): string | null {
  const value = parseCookies(header).get(name);
  return value ? value : null;
}

/**
 * Whether a presented CSRF header matches the cookie, in constant time.
 *
 * Both must be present and non-empty: an absent cookie and an absent header
 * are not a match, they are the attack this check exists to stop.
 */
export function csrfMatches(cookie: string | null, header: string | string[] | undefined): boolean {
  if (!cookie || typeof header !== 'string' || header.length === 0) return false;
  const a = Buffer.from(cookie, 'utf8');
  const b = Buffer.from(header, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
