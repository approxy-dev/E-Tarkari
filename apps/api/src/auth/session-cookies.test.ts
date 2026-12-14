import { describe, expect, it } from 'vitest';
import {
  ACCESS_COOKIE,
  CSRF_COOKIE,
  REFRESH_COOKIE,
  REFRESH_COOKIE_PATH,
  WEB_REFRESH_COOKIE_PATH,
  clearedCookieHeaders,
  cookieValue,
  csrfMatches,
  parseCookies,
  sessionCookieHeaders,
} from './session-cookies.js';

/**
 * The browser session cookie contract (console T2.13, customer web T8.02).
 *
 * The attributes are the security properties: httpOnly keeps tokens away
 * from page script, SameSite=Strict keeps them off cross-site requests, the
 * refresh cookie's path keeps it off every route except its own surface's
 * auth routes, and
 * the CSRF cookie is the one readable value. A regression in any of them is
 * silent in normal use, so they are asserted literally.
 */

const SESSION = {
  accessToken: 'access.token.value',
  refreshToken: 'refresh-token-value',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 30 * 24 * 60 * 60,
};

function headerFor(headers: string[], name: string): string {
  const found = headers.find((h) => h.startsWith(`${name}=`));
  if (!found) throw new Error(`no ${name} cookie in ${JSON.stringify(headers)}`);
  return found;
}

describe('sessionCookieHeaders', () => {
  it('scopes the refresh cookie to the served console auth path', () => {
    // Not the spec's literal `/auth/console`: routes are served under the
    // global prefix, and a cookie scoped elsewhere would never be sent.
    expect(REFRESH_COOKIE_PATH).toBe('/api/v1/auth/console');
    const headers = sessionCookieHeaders(SESSION, { secure: true });
    expect(headerFor(headers, REFRESH_COOKIE)).toContain('Path=/api/v1/auth/console');
    expect(headerFor(headers, ACCESS_COOKIE)).toContain('Path=/;');
  });

  it('scopes the customer-web refresh cookie to the served web auth path (T8.02)', () => {
    expect(WEB_REFRESH_COOKIE_PATH).toBe('/api/v1/auth/web');
    const headers = sessionCookieHeaders(SESSION, {
      secure: true,
      refreshPath: WEB_REFRESH_COOKIE_PATH,
    });
    expect(headerFor(headers, REFRESH_COOKIE)).toContain('Path=/api/v1/auth/web');
    expect(headerFor(headers, REFRESH_COOKIE)).toContain('HttpOnly');
    // Access/CSRF names and paths are shared with the console surface: one
    // signed-in identity per browser, one guard implementation.
    expect(headerFor(headers, ACCESS_COOKIE)).toContain('Path=/;');
    expect(headerFor(headers, CSRF_COOKIE)).not.toContain('HttpOnly');
  });

  it('makes both token cookies httpOnly and the CSRF cookie readable', () => {
    const headers = sessionCookieHeaders(SESSION, { secure: true });
    expect(headerFor(headers, ACCESS_COOKIE)).toContain('HttpOnly');
    expect(headerFor(headers, REFRESH_COOKIE)).toContain('HttpOnly');
    expect(headerFor(headers, CSRF_COOKIE)).not.toContain('HttpOnly');
  });

  it('sets SameSite=Strict on all three and Secure from config', () => {
    const secure = sessionCookieHeaders(SESSION, { secure: true });
    for (const header of secure) {
      expect(header).toContain('SameSite=Strict');
      expect(header).toContain('Secure');
    }
    const insecure = sessionCookieHeaders(SESSION, { secure: false });
    for (const header of insecure) {
      expect(header).not.toContain('Secure');
    }
  });

  it('max-ages follow the token lifetimes; the CSRF value follows the access token', () => {
    const headers = sessionCookieHeaders(SESSION, { secure: true });
    expect(headerFor(headers, ACCESS_COOKIE)).toContain('Max-Age=900');
    expect(headerFor(headers, REFRESH_COOKIE)).toContain(`Max-Age=${SESSION.refreshTtlSeconds}`);
    expect(headerFor(headers, CSRF_COOKIE)).toContain('Max-Age=900');
  });

  it('mints a fresh 32-byte CSRF value each time', () => {
    const first = headerFor(sessionCookieHeaders(SESSION, { secure: true }), CSRF_COOKIE);
    const second = headerFor(sessionCookieHeaders(SESSION, { secure: true }), CSRF_COOKIE);
    expect(first).not.toBe(second);
    const value = first.split(';')[0]?.split('=')[1] ?? '';
    // 32 random bytes, base64url: 43 characters.
    expect(decodeURIComponent(value)).toHaveLength(43);
  });

  it('includes the configured domain only when one is set', () => {
    const withDomain = sessionCookieHeaders(SESSION, { secure: true, domain: '.example.com' });
    for (const header of withDomain) expect(header).toContain('Domain=.example.com');
    const without = sessionCookieHeaders(SESSION, { secure: true });
    for (const header of without) expect(header).not.toContain('Domain=');
  });
});

describe('clearedCookieHeaders', () => {
  it('expires all three cookies at the same paths they were set with', () => {
    const headers = clearedCookieHeaders({ secure: true });
    expect(headers).toHaveLength(3);
    for (const header of headers) expect(header).toContain('Max-Age=0');
    expect(headerFor(headers, REFRESH_COOKIE)).toContain('Path=/api/v1/auth/console');
    expect(headerFor(headers, ACCESS_COOKIE)).toContain('Path=/;');
  });

  it('clears the customer-web refresh cookie at the web path it was set with', () => {
    const headers = clearedCookieHeaders({ secure: true, refreshPath: WEB_REFRESH_COOKIE_PATH });
    expect(headerFor(headers, REFRESH_COOKIE)).toContain('Path=/api/v1/auth/web');
    expect(headerFor(headers, REFRESH_COOKIE)).toContain('Max-Age=0');
  });
});

describe('parseCookies / cookieValue', () => {
  it('parses the three session cookies out of a browser header', () => {
    const header = 'theme=dark; et_at=aaa.bbb.ccc; et_rt=refresh123; et_csrf=csrf456';
    expect(cookieValue(header, ACCESS_COOKIE)).toBe('aaa.bbb.ccc');
    expect(cookieValue(header, REFRESH_COOKIE)).toBe('refresh123');
    expect(cookieValue(header, CSRF_COOKIE)).toBe('csrf456');
  });

  it('decodes percent-encoded values and keeps malformed ones verbatim', () => {
    expect(cookieValue('et_csrf=a%20b', CSRF_COOKIE)).toBe('a b');
    expect(cookieValue('et_csrf=%E0%A4%A', CSRF_COOKIE)).toBe('%E0%A4%A');
  });

  it('skips malformed pairs and lets the first occurrence win', () => {
    const cookies = parseCookies('nonsense; =empty; et_at=first; et_at=second');
    expect(cookies.get(ACCESS_COOKIE)).toBe('first');
    expect(cookies.size).toBe(1);
  });

  it('returns null for absent, empty and repeated headers', () => {
    expect(cookieValue(undefined, ACCESS_COOKIE)).toBeNull();
    expect(cookieValue('', ACCESS_COOKIE)).toBeNull();
    expect(cookieValue('et_at=', ACCESS_COOKIE)).toBeNull();
    expect(cookieValue(['et_at=a', 'et_at=b'], ACCESS_COOKIE)).toBeNull();
  });
});

describe('csrfMatches', () => {
  it('accepts an exact match', () => {
    expect(csrfMatches('abc123', 'abc123')).toBe(true);
  });

  it('refuses mismatch, absence and empty values on either side', () => {
    expect(csrfMatches('abc123', 'abc124')).toBe(false);
    expect(csrfMatches('abc123', 'abc12')).toBe(false);
    expect(csrfMatches(null, 'abc123')).toBe(false);
    expect(csrfMatches('abc123', undefined)).toBe(false);
    expect(csrfMatches('', '')).toBe(false);
    expect(csrfMatches('abc123', ['abc123'])).toBe(false);
  });
});
