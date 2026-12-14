# ADR 0014: Bearer tokens for mobile, cookies + CSRF for the console

- **Date:** 2026-12-14
- **Status:** Accepted
- **Spec decision:** D10

## Context

The two client families store credentials in opposite worlds. A mobile app
has secure storage and no ambient credential problem; a browser sends
cookies automatically, which is both the convenience and the CSRF risk, and
anything in `localStorage` is readable by any script that reaches the page.
One token-delivery mechanism for both would be wrong for one of them.

## Decision

**Mobile clients get tokens in the JSON body; console (web) clients get
httpOnly cookies plus a CSRF double-submit token.** The session model
underneath is identical — same access JWT, same refresh family, same
deny-list (ADR 0010, ADR 0011); only delivery differs.

- Console cookies: `et_at` (access, httpOnly, path `/`), `et_rt` (refresh,
  httpOnly, path `/api/v1/auth/console` — the served console-auth prefix, so
  the refresh token is sent nowhere else), `et_csrf` (readable, path `/`).
  All `SameSite=Strict`; `Secure` from `COOKIE_SECURE` (required true in
  production); `Domain` from `COOKIE_DOMAIN`, host-only by default. A fresh
  CSRF value is minted on every issue/rotation; logout and password reset
  clear all three cookies at the paths they were set.
- Unsafe cookie-authenticated requests must echo `et_csrf` in the
  `X-CSRF-Token` header (`CsrfGuard`, `403 CSRF_INVALID`). Bearer requests
  are exempt — they carry no ambient credential to forge with.
  Login/register/refresh/reset have no session cookie yet and rely on
  SameSite + rate limits.
- Authentication accepts header-over-cookie: a presented bearer token wins,
  and a bad bearer token is not rescued by a good cookie.
- CORS credentials are granted only to `CONSOLE_ORIGINS`, a validated subset
  of `CORS_ORIGINS`, so a credentialled response can only be read by the
  console origins.
- **Amendment (T8.02, customer web auth):** the customer web store joined
  the cookie family — OTP verify/refresh/logout under `/auth/web` issuing
  the same three cookies, with `et_rt` scoped to `/api/v1/auth/web` (same
  name, different path, so each surface's refresh token is presented only
  to its own routes; `et_at`/`et_csrf` are shared, one identity per
  browser). CORS credentials are now granted to `CONSOLE_ORIGINS` plus
  `WEB_ORIGINS`, each a validated subset of `CORS_ORIGINS`, kept as
  separate variables so either surface can be credentialled without the
  other. Refresh rotation is bound to the presenting surface (stored
  `client` plus a role audience), so a console session cannot rotate
  through the customer endpoint or vice versa.

## Consequences

- Console JavaScript never sees a session token; an XSS bug cannot exfiltrate
  what it cannot read, and CSRF needs the readable token a cross-site form
  cannot obtain.
- The console client must handle cookie refresh and the CSRF header (the
  generated client supports both: `credentials: 'include'` +
  `getCsrfToken`).
- Mobile logout routes also accept the console cookie, since the session
  model is shared; harmless, and arguably correct.

## Alternatives rejected

- **Bearer tokens in `localStorage` for the console:** rejected. Any script
  injection becomes full session theft with a durable refresh token.
- **Cookies for mobile:** rejected. No browser cookie jar semantics worth
  emulating in a native app; explicit headers are simpler and auditable.
- **CSRF tokens on every route including bearer:** rejected. It would tax
  clients that have no ambient credential for no security gain.
