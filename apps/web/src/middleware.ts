import { NextResponse, type NextRequest } from 'next/server';
import {
  canonicalLocale,
  firstSegment,
  isLocale,
  LOCALE_COOKIE,
  looksLikeLocale,
  preferredLocale,
  switchLocalePath,
} from './lib/i18n';

/**
 * Locale routing (T8.01). The URL always carries the locale (`/en/…`,
 * `/ne/…`); this middleware is the only place unprefixed or mis-prefixed
 * paths are resolved:
 *
 *   - `/` and unprefixed pages (`/stores`) → 307 to the preferred locale
 *     (cookie, then `Accept-Language`, then `en`), route + query preserved.
 *     307, not 308: the target depends on the visitor, so it must never be
 *     cached as permanent by browsers or search engines.
 *   - regional spellings (`/en-US/stores`, `/ne-NP`) → 307 to the canonical
 *     segment, so one page has exactly one URL per language.
 *   - an unsupported locale-looking segment (`/fr`, `/de-AT/stores`) → 404,
 *     rendered by the default locale's not-found page via rewrite. Serving
 *     English under `/fr` would mint a duplicate URL per language code.
 *   - `/en/…` and `/ne/…` pass through untouched; the locale segment is
 *     validated again in `app/[locale]/layout.tsx` (defence in depth — a
 *     matcher change must not silently render a bogus locale).
 */
export function middleware(request: NextRequest): NextResponse {
  const { pathname, search } = request.nextUrl;

  // Same-origin API proxy (Render pilot): /api/v1/* is rewritten to
  // the API service by next.config and must never be locale-prefixed
  // (a 307 to /en/api/v1/... would break every call and the session
  // cookies with it). The matcher below already excludes it; this
  // guard is defence in depth so a matcher edit cannot silently
  // re-break login.
  if (pathname === '/api/v1' || pathname.startsWith('/api/v1/')) {
    return NextResponse.next();
  }

  const segment = firstSegment(pathname);

  if (isLocale(segment)) {
    // Stamp the locale for server components that get no params
    // (not-found boundary). Internal header; stripped from responses.
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set('x-etarkari-locale', segment);
    return NextResponse.next({ request: { headers: requestHeaders } });
  }

  const canonical = canonicalLocale(segment);
  if (canonical !== null && segment !== '') {
    const url = request.nextUrl.clone();
    url.pathname = switchLocalePath(pathname, '', canonical);
    return NextResponse.redirect(url, 307);
  }

  if (segment !== '' && looksLikeLocale(segment)) {
    const url = request.nextUrl.clone();
    // Rewrite (not redirect) to a path that does not exist under the
    // default locale: the response is a real 404 with the localised
    // not-found UI, and the typed URL stays in the address bar.
    url.pathname = '/en/404';
    url.search = '';
    return NextResponse.rewrite(url, { status: 404 });
  }

  const preferred = preferredLocale(
    request.cookies.get(LOCALE_COOKIE)?.value,
    request.headers.get('accept-language'),
  );
  const url = request.nextUrl.clone();
  url.pathname = switchLocalePath(pathname, '', preferred);
  url.search = search;
  return NextResponse.redirect(url, 307);
}

export const config = {
  // Everything except Next internals, files with an extension
  // (favicon.ico, robots.txt, images), and /api/v1/* — in same-origin
  // mode those are proxied to the API service by the next.config
  // rewrite and must not be locale-redirected; in cross-origin mode
  // they simply 404 on this host.
  matcher: ['/((?!_next/static|_next/image|api/v1(?:/|$)|.*\\..*).*)'],
};
