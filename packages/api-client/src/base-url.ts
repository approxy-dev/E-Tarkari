/**
 * API base URL normalization, shared by web, admin and mobile
 * (redesign Phase B; previously copied into all three surfaces).
 *
 * The configured URL is the API *origin* (scheme + host + port,
 * optional path prefix) — generated operation paths already carry
 * `/api/v1`, so a base URL ending in `/api/v1` would double the
 * prefix and 404 every call. A trailing `/api/v1` is stripped so
 * either spelling in a deployed env keeps working.
 *
 * ## Same-origin mode (web/admin only)
 *
 * `NEXT_PUBLIC_API_URL=same-origin` makes the browser call relative
 * `/api/v1/...` URLs on the page's own origin, and the Next.js server
 * proxies them to the API service (see {@link apiProxyRewrites}). This
 * exists for hosts where web, admin and API cannot share a registrable
 * domain — the Render pilot, where each service gets its own
 * `*.onrender.com` host and `onrender.com` is a public suffix, so the
 * three hosts are three different *sites*: `SameSite=Strict` session
 * cookies set by the API host would never be sent from the web/admin
 * hosts, and the readable CSRF cookie would be invisible to their
 * JavaScript. Proxied same-origin, the cookies are first-party and
 * host-only (`COOKIE_DOMAIN` unset), so Strict + CSRF double-submit
 * keep working unchanged — no `SameSite=None`, no shared parent
 * domain, no security relaxation. Mobile/rider must never use this
 * value: there is no page origin or proxy there, only a real API URL.
 */
export const DEFAULT_API_BASE_URL = 'http://localhost:4000';

/** The `NEXT_PUBLIC_API_URL` value that selects same-origin proxying. */
export const SAME_ORIGIN_API_URL = 'same-origin';

/** True when a configured API URL selects same-origin proxy mode. */
export function isSameOriginApiUrl(raw: string | undefined | null): boolean {
  return (raw ?? '').trim().toLowerCase() === SAME_ORIGIN_API_URL;
}

export function normalizeApiBaseUrl(raw: string | undefined | null): string {
  // Same-origin mode is an empty base: operation paths already start
  // with `/api/v1`, so `${base}${path}` stays a relative same-origin
  // URL the Next.js rewrite proxy forwards to the API service.
  if (isSameOriginApiUrl(raw)) return '';
  // '' is the already-normalized same-origin form and must be a fixed
  // point: web/admin derive the base from the env (apiBaseUrl()) and
  // the client factory normalizes again, so re-defaulting '' here
  // silently rewrote every same-origin browser call to
  // http://localhost:4000 in production (live defect 2026-12-24,
  // footer GET /app/support ERR_FAILED on every page). Only an
  // unset (undefined/null) or whitespace-blank value means "not
  // configured" and falls back to the local dev API origin.
  if (raw === '') return '';
  const trimmed = (raw ?? '').trim().replace(/\/+$/, '');
  if (trimmed === '') return DEFAULT_API_BASE_URL;
  return trimmed.replace(/\/api\/v1$/, '');
}

/** One Next.js rewrite rule, as `next.config` `rewrites()` returns. */
export interface ApiProxyRewrite {
  source: string;
  destination: string;
}

/**
 * The Next.js rewrites that make same-origin mode work, or `[]` when
 * the app is configured with a real API origin (local dev, the
 * single-domain VPS deploy) and must stay exactly as it was.
 *
 * In same-origin mode `API_INTERNAL_URL` (server-only) is where the
 * Next.js server forwards `/api/v1/*` — the API service's own URL,
 * e.g. `https://etarkari-api.onrender.com`. It is read when
 * `next.config` loads, i.e. at image build time, and baked into the
 * routes manifest; changing it needs a rebuild/redeploy of web/admin.
 * A missing or malformed value throws here so the build fails loudly
 * instead of shipping a storefront whose every API call 404s and
 * whose login can never stick.
 *
 * Only `/api/v1/*` is proxied: that is the whole browser-facing API
 * surface (operations, cookie auth, uploads, default images).
 * `/health`, webhooks and mobile traffic keep going to the API host
 * directly.
 */
export function apiProxyRewrites(
  nextPublicApiUrl: string | undefined | null,
  apiInternalUrl: string | undefined | null,
): ApiProxyRewrite[] {
  if (!isSameOriginApiUrl(nextPublicApiUrl)) return [];
  const internal = (apiInternalUrl ?? '').trim();
  if (internal === '' || isSameOriginApiUrl(internal)) {
    throw new Error(
      'NEXT_PUBLIC_API_URL=same-origin requires API_INTERNAL_URL to be set to ' +
        'the API service origin (e.g. https://etarkari-api.onrender.com) so ' +
        'the Next.js server can proxy /api/v1/* to it.',
    );
  }
  const destination = normalizeApiBaseUrl(internal);
  let parsed: URL;
  try {
    parsed = new URL(destination);
  } catch {
    throw new Error(
      `API_INTERNAL_URL is not a valid URL: ${JSON.stringify(internal)}. ` +
        'Set it to the API service origin, e.g. https://etarkari-api.onrender.com.',
    );
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`API_INTERNAL_URL must be http(s), got ${JSON.stringify(internal)}.`);
  }
  return [{ source: '/api/v1/:path*', destination: `${destination}/api/v1/:path*` }];
}
