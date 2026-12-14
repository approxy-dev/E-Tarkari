# Phase 8 notes — customer web store

Recorded task by task as Phase 8 lands, in the style of
[`phase7-notes.md`](./phase7-notes.md): decisions where the roadmap was
silent, traps found by checking the running system, and exact verification
counts. Spec: [`ROADMAP.md`](./ROADMAP.md) §10.

Date: 2026-12-14
Branch: `main`
Base commit: `8af83d3` (Phase 7 exit)

---

## 1. T8.01 — App foundation

Locale routing + middleware, i18n from the shared dictionaries, typed-client
wiring, layout/header/footer, location state, design tokens, and the
no-hardcoded-strings gate. No API change, no new dependencies (Next 15.5.29,
React 19, Tailwind 4 already in the shell). The Phase 0 placeholder
`app/layout.tsx`/`app/page.tsx` are replaced by the `[locale]` segment.

### 1.1 Locale routing: URL is truth, preference is only a redirect hint

`apps/web/src/middleware.ts` + pure helpers in `src/lib/i18n.ts`:

- `/` and unprefixed pages (`/stores?q=…`) → **307** to the preferred locale
  (cookie `etarkari.language`, then `Accept-Language`, then `en`), route and
  query preserved. 307, not 308: the target is visitor-dependent and must
  never be cached as permanent.
- Regional spellings (`/en-US/stores`, `/ne-NP`) → 307 to the canonical
  `/en/…`, `/ne`, so one page has one URL per language.
- A two-letter first segment that is not a supported locale (`/xx`,
  `/fr/stores`) is an attempted locale → **404**, never a silent redirect
  into English (that would mint a duplicate URL per language code). Longer
  segments are page names and get prefixed (`/stores` → `/en/stores`).
- `app/[locale]/layout.tsx` is the root layout (no `app/layout.tsx`), so
  `<html lang>` always matches the URL. It re-validates the segment
  (`parseLocale` → `notFound()`) as defence in depth against matcher edits.
  `generateStaticParams` prerenders `/en` and `/ne` (SSG, 106 kB first load).
- Language switcher links to the same route in the other locale
  (`switchLocalePath`, unit-tested for route + query preservation) and
  records the preference cookie/localStorage on click. The URL still wins
  over the preference on every render, so shared links keep their language.

Trap found by curl, not by reading: a thrown `notFound()` under a root
layout that lives in the `[locale]` segment arrives as an empty
`__next_error__` shell — status 404, body only in the RSC payload, filled
in after JS. Two consequences, both deliberate:

- Unsupported locales are **rewritten** by middleware to a real page,
  `app/[locale]/404`, with `{ status: 404 }` — server-rendered shell +
  localised copy + real 404. (First attempt named it `__not-found`; Next
  treats `_`-prefixed folders as private and excludes them from routing.)
- Unmatched paths under a valid locale (`/ne/does-not-exist`) go through
  the `[...rest]` catch-all → `notFound()` boundary, which still serves
  the client-rendered shell. Status and localised copy are correct; the
  SSR body is empty. Accepted for the foundation — revisit if SEO on 404s
  ever matters (it should not), or when a Next upgrade changes this.
  `experimental.globalNotFound` was tried and did not trigger for the
  catch-all throw, so it is not enabled.

Second trap: `useSearchParams()` in the switcher bailed dynamic routes out
of SSR entirely. The switcher now server-renders route-preserving hrefs
and appends `window.location.search` after mount; query preservation is
therefore a post-hydration property (a click in the first paint keeps the
route, may drop the query).

### 1.2 i18n pattern

Server components call `translatorFor(locale)` (shared `createTranslator`);
client islands use `useI18n()` from `I18nProvider`, which receives the
locale from the server layout — never from storage, so SSR and hydration
agree. Missing-key behaviour is the shared `t()` contract: default-language
fallback, then the key itself (visible in QA, never a crash/blank).
New `web.*` namespace (meta, a11y, nav, language names, location, home,
footer, error, not-found, toast) added to **both** dictionaries;
`pnpm shared:check-i18n` green (90 error codes). Nepali copy is
machine-written and unreviewed, same standing risk as the rest (T11.08).

### 1.3 Typed client + error rendering

`src/lib/api.ts`: `createWebApiClient()` / lazy `getApiClient()` over
`@etarkari/shared/api-types`. `NEXT_PUBLIC_API_URL` is the API **origin**:
generated operation paths already carry `/api/v1`, and the Phase 0
`.env.example` spelled the env with that suffix, which would have doubled
it (`/api/v1/api/v1/…`) and 404'd every call. The example now shows the
origin; `normalizeApiBaseUrl` also strips a trailing `/api/v1` so a
deployed env with the old spelling keeps working (unit-tested, including
a fake-fetch call asserting the once-prefixed URL). `credentials:
'include'` from day one for T8.02's cookie session; T8.02 supplies
`getCsrfToken`, no call-site replumbing. No access token in JS for web.

`src/lib/errors.ts` `renderApiError(error, locale)` is the one funnel:
`ApiClientError` or a raw envelope object → `errors.<CODE>` localised with
params interpolated, `requestId` carried for the support reference line,
validation `params.fields` preserved (filtered) for per-field rendering,
transport failure (`status: 0`) → `common.networkError`, anything else →
generic `errors.INTERNAL_ERROR` (raw exception text never renders).
Toast seam (`ToastProvider`, `aria-live`, auto-dismiss) exposes
`pushError(error)` on top of it; `[locale]/error.tsx` + `global-error.tsx`
are the page-level boundaries with dictionary copy and digest reference.

### 1.4 Shell, location, tokens

Header (brand, location indicator, home/stores/account nav placeholders,
switcher), footer (tagline, help, payment methods, rights), skip link,
`lang` attr, labelled nav/search, visible focus rings. Home shell: hero,
search form targeting `/[locale]/stores?q=…` (page lands T8.03),
categories placeholder — all dictionary keys, both locales SSG.

Location state (`src/lib/location.ts` + `LocationProvider`): pin + label
(+ optional `addressId` for T8.07) in `localStorage`
`etarkari.location.v1`, validated against Nepal bounds, malformed/future
shapes read as "no location", cross-tab `storage` sync, storage failures
degrade silently. **No geolocation prompt** — manual state only; T8.03 owns
the prompt/picker and writes through `setLocation`. Header indicator links
to `/[locale]/stores` where the picker will live; browsing never blocks.

Tokens (`globals.css`, Tailwind 4 `@theme`): existing brand/accent palette
plus semantic `surface`/`surface-muted`/`ink`/`ink-muted`/`line`/`danger`
utilities. **Light-only pilot, decided:** the shell's
`prefers-color-scheme: dark` flip changed page background while components
kept light surfaces (unreadable mixes); a real dark theme needs the T8.08
contrast pass. `color-scheme: light` until then.

### 1.5 Hardcoded-string gate

`apps/web/scripts/check-hardcoded-strings.mjs`, wired into web `lint`
(and `check:strings`): scans `src/**/*.tsx` for JSX text with letters,
literal `placeholder`/`aria-label`/`alt`/`title`/`label` props, and string
literals rendered as children. Symbol-only text (`×`, `·`), dictionary
expressions and code comparisons pass; exceptions need an ALLOWLIST entry
with a reason (currently empty). Unit tests prove planted English/Nepali
strings are caught; CLI against a planted file exits 1 naming file:line,
clean tree exits 0 (16 tsx files).

### 1.6 Verification (exact)

- Web unit tests: **31 passed** (5 files: i18n 12, errors 6, location 5,
  hardcoded-strings 4, api 4). Web package no longer `--passWithNoTests`.
- Shared tests: **85 passed** (8 files); `shared:check-i18n` ok.
- Web lint (eslint + string gate), typecheck, prettier check: green.
- `next build`: green; `/en`, `/ne`, `/en/404`, `/ne/404` SSG,
  `/[locale]/[...rest]` dynamic, middleware 34.4 kB, first load 106 kB.
- Runtime smoke (`next start` + curl): `/` → 307 `/en` (cookie
  `etarkari.language=ne` and `Accept-Language: ne` → 307 `/ne`);
  `/en`, `/ne` → 200 with correct `lang`, title, hero, skip link,
  switcher in SSR HTML; `/xx`, `/fr/stores` → 404 server-rendered
  localised shell; `/stores?q=golbheda` → 307 `/en/stores?q=golbheda`;
  `/en-US/stores` → 307 `/en/stores`; `/ne-NP` → 307 `/ne`;
  `/ne/does-not-exist` → 404 (client-rendered body, see §1.1).
- API untouched; no API tests run. No commit/push in this task (push
  approval pending with Boss/main chat).

---

## 2. T8.02 — Customer web auth

Cookie OTP session for the storefront (closes G15), login page, session
bootstrap, route guards, logout. No new dependencies, no migration:
`refresh_tokens.client='web'` already existed (the console surface uses
it), which turned out to be the central design fact of the task.

### 2.1 Routes and the shared OTP service

- `POST /auth/web/otp/verify`, `POST /auth/web/refresh`,
  `POST /auth/web/logout` — mirroring the console naming
  (`/auth/console/…`) and shape (`{user, expiresIn}` + cookies, never a
  token in the body; logout 204 + cleared cookies). Operation ids
  `verifyWebOtp` / `webRefresh` / `webLogout`; OpenAPI 173 paths,
  224 operations.
- **OTP request is not duplicated.** The login page requests codes from
  the existing `POST /auth/otp/request`, so cooldown, daily caps, SMS
  budget and the anti-enumeration identical-body behaviour are one
  budget across surfaces — a web variant would be a second budget to
  split attempts across. Verify/refresh reuse the same rate-limit
  buckets as mobile/console (`otpVerify` per phone, `refresh` per IP).
- **Customer only, decided.** Riders work from the mobile app; there is
  no rider web surface in the roadmap. Signup always creates a
  `customer` (the verify schema has no `role` field at all — sending one
  is a strict 422 before the code is spent). A rider or console account
  presenting a valid code gets the same `401 OTP_INVALID` as a wrong
  code (audited `auth.login_blocked` reason `role_not_web`), exactly as
  a console account does on mobile. Suspension is named only after a
  proved code, as on mobile; note the request endpoint suppresses sends
  to suspended accounts, so in the common sequence the answer stays
  `OTP_INVALID`.
- The OTP exchange is not copied: `MobileAuthService.verifyOtp` gained
  an `OtpAuthSurface` parameter (session client + allowed roles + audit
  reason), mobile defaulting, web narrowing to customer/`client='web'`.
  `WebAuthService` is the thin surface layer (force signup role, refresh
  read-back, logout role check); `WebAuthController` owns only how the
  session reaches the browser.

### 2.2 Cookies: shared names, per-surface refresh path

`console-cookies.ts` became `session-cookies.ts`. The two browser
surfaces deliberately share cookie **names** — `et_at`/`et_csrf` at path
`/` — so the JWT/CSRF guards need no per-surface variant and a browser
holds exactly one signed-in identity at a time (signing into the console
replaces a customer session in the same browser, and vice versa; that is
the safer reading of one cookie jar). They differ only in the refresh
cookie's path: console `et_rt` at `/api/v1/auth/console`, web `et_rt` at
`/api/v1/auth/web`, so each refresh token is presented only to its own
routes and a browser can hold both. Attributes otherwise mirror console:
httpOnly tokens, readable CSRF (rotated every issue), `SameSite=Strict`,
`Secure` from `COOKIE_SECURE` (production refuses false), `Domain` from
`COOKIE_DOMAIN`, max-ages from the token TTLs.

Deployment consequence, same as console: the page's JS must be able to
read `et_csrf`, so in production the store, console and API need a
shared registrable domain with `COOKIE_DOMAIN` set to the parent (or a
same-origin proxy). On localhost the port difference does not matter —
cookies ignore ports.

### 2.3 Refresh is bound to the presenting surface

Trap found by reading `SessionService.rotate`: it checked neither the
stored `client` nor the account role, so any refresh token rotated at
any door — a mobile token at the web endpoint, a console session
(`client='web'`, like the storefront) at the customer endpoint, minting
a session whose body-shaping would then have to refuse after the token
was already retired. `rotate` now takes an audience: stored `client`
must match the presenting surface and the account role must be in the
surface's list (mobile customer+rider, console admin/owner/staff, web
customer), checked inside the rotation transaction after reuse
detection (a revoked token is theft evidence on any surface) and before
minting. A mismatch is `REFRESH_INVALID` and revokes nothing — the token
may be legitimate at its own door, and wrong-door presentation must not
be a logout. E2E proves all four cross-door directions leave the family
alive, and reuse still kills it.

### 2.4 CORS: the web origin was not credentialled

Second trap: `Access-Control-Allow-Credentials` went only to
`CONSOLE_ORIGINS`, and the web store origin (`:3000`) was explicitly the
"token-authenticated" example in the security suite. A credentialled
fetch from the storefront would have been blocked from reading every
response and storing the session cookies. New `WEB_ORIGINS` env
(default `http://localhost:3000`), validated like `CONSOLE_ORIGINS`
(subset of `CORS_ORIGINS`, no wildcard in staging/production, boot
refusal otherwise) and kept separate so either surface can be
credentialled without the other. `corsMiddleware`'s policy field is now
`credentialledOrigins`; ADR 0014 amended.

### 2.5 Web: login, bootstrap, guards

- `/[locale]/login`: explicit login/signup mode toggle (the OTP
  purposes are distinct and the request endpoint must not reveal
  account existence, so the page asks rather than guesses — a
  wrong-mode code simply never arrives/verifies), phone step (name on
  signup, preferred language from the locale), OTP step with resend
  countdown from `resendAfterSeconds`, change-number, errors via
  `renderApiError` with validation fields attached to inputs.
  Devanagari digits are accepted in phone/code and used for the
  countdown/phone display in Nepali. `next` is sanitised server-side to
  a same-site path in the active locale (`sanitizeNext`: protocol-
  relative, backslash, absolute-URL, whitespace/control and login-loop
  targets fall back to the locale home; the other locale is rewritten).
- Session bootstrap (`SessionProvider`): `GET /me`; on 401, one refresh
  - retry **only if** a localStorage hint says this browser signed in
    before, so anonymous loads never burn the per-IP refresh limit. The
    hint value is the last login/rotation timestamp and doubles as
    cross-tab coordination: refreshes serialise on a Web Lock, and a tab
    that finds a rotation <60s old re-checks `/me` instead of presenting
    the just-rotated token (which the API would treat as reuse and revoke
    the family for every tab). A timer refreshes ahead of access expiry
    (`expiresIn` − 60s; conservative 7 min after a plain bootstrap).
    Logout retries once through a rotation when the access cookie already
    expired, and always ends the local session.
- Guards: `RequireAuth` (loading state, anonymous → login with
  sanitised `next` back to the route incl. query) wraps the account
  stub (welcome, phone, logout; content T8.07) and a checkout stub
  (flow T8.05) so both roadmap routes exist behind the guard now. The
  guard is a UX gate — the cookie is httpOnly on the API origin, so SSR
  cannot read it; every API route enforces its own roles. Header shows
  log-in when anonymous, first name + log-out when signed in, neutral
  account link while loading.
- Typed client now supplies `getCsrfToken` reading `et_csrf` at call
  time; no call-site plumbing. New `web.auth/account/checkout` +
  `web.nav.login` keys in both dictionaries (Nepali machine-written,
  unreviewed, as before). The hardcoded-string gate false-positived on
  `=> Promise<boolean>` type annotations; the scanner now skips the
  arrow's `>` and a planted-interface test pins it.

### 2.6 Verification (exact)

- API unit (`vitest run src`): **160 files, 1790 passed, 19 skipped**
  (1809 total).
- API e2e serial (`test:e2e`, fresh `etarkari_test`): **65 files,
  1579 passed**. Includes `web-auth.e2e` (7): cookie attributes +
  `client='web'` row, rotation + reuse rejection killing the family,
  logout CSRF 403 then 204 clearing cookies and killing the session,
  customer cookie 403 on console/admin routes, cookie mutation without
  CSRF 403 / with 200, rider/store-owner valid code refused
  `OTP_INVALID` with no cookies, and cross-door refresh refusal in
  every direction leaving each family alive. Role matrix and security
  suites updated for the new routes and the credentialled web origin.
- Gate-blocking pre-existing flake found and fixed on the way: the
  refund queue's and reconciliation's `age_seconds` cast epoch seconds
  to int4, which overflows (422) on a `created_at` more than ~68 years
  out — `reports.e2e` seeds a pending refund on a random 1940–1967 day,
  so a full serial run failed `admin-queues` + `payments-report`
  whenever the sequencer ran reports first and the random day landed
  before ~1958 (this run: 1955). Both casts are now capped at int4 max
  with a comment; the three affected suites pass against the polluted
  database that failed, and the full serial e2e above is green. (The
  plain parallel `pnpm test` run also showed 5s-timeout failures under
  file parallelism plus the same overflow; the serial unit+e2e split
  above is the gate, per the e2e config's own rationale.)
- Web: **6 test files, 49 passed** (auth 18: `next` sanitisation,
  guard redirect, CSRF cookie parsing, Devanagari normalisation, login
  reducer, bootstrap refresh/hint rules); lint + hardcoded-string gate
  ok (24 tsx files); typecheck ok; build ok — `/[locale]/login`
  2.57 kB / 125 kB first load, `/[locale]/account` 883 B / 123 kB,
  `/[locale]/checkout` 512 B / 123 kB, en+ne prerendered.
- Shared: **8 files, 85 passed** (operation-count pin 221 → 224);
  `shared:check-i18n` ok (90 error codes, en+ne); OpenAPI regenerated
  **173 paths / 224 operations**, `openapi:check` ok;
  `check:api-types` ok.
- API lint + typecheck ok; root `format:check` ok (all files).
- Curl smoke (`next start`): `/en/login` 200 "Log in or create an
  account", `/ne/login` 200 Nepali title, `/en/account` 200,
  `/ne/checkout` 200, hostile `next=//evil.example.com` 200 (falls
  back, no off-site redirect).
- No commit, no push (per task); HEAD remains `1ffdf7f`.

---

## 3. T8.03 — Home + discovery

Banners carousel, category tiles, nearby stores, store list + search,
geolocation with manual fallback. No API change, no new dependencies.
Pure decisions live in `lib/discovery.ts` / `lib/geolocation.ts`
(unit-tested); components are layout over them.

### 3.1 Rendering split: SSR what is shared, client what needs the pin

- **Banners + categories: server fetch, 60s Next data cache**
  (`lib/server-discovery.ts`, typed client with a fetch wrapper adding
  `next: { revalidate: 60 }` and a 5s timeout; the API already sends
  `Cache-Control: public` 30s/60s). Same for every visitor, so real
  content lands in the first paint for SEO at ~one API call a minute.
- **Store list first page: server fetch, uncached.** `/stores?q=&category=`
  SSR-renders the point-less (rating-ordered) list so shared links and
  crawlers see stores; the client island refetches priced for the
  visitor's pin. If the SSR fetch fails the island retries on mount.
- **Home nearby stores: client only** — meaningless without the
  `localStorage` pin SSR cannot read. Without a pin it shows the
  rating-ordered list as "Popular stores" with the compact picker above;
  browsing never blocks on location.
- Pages are **dynamic SSR, not ISR**, deliberately: an API outage at
  build/deploy can never bake an error section (or stale banners) into
  static HTML. The data cache still bounds API load. Section failures
  render in place via `renderApiError` with a retry (`router.refresh`
  for SSR sections, refetch for client ones); the rest of the page
  serves. `API_INTERNAL_URL` (server-only) overrides the public origin
  for SSR when the API sits at a different address from the web server.
- API order is rendered verbatim everywhere: banners in carousel order,
  categories in tree order, stores in the API's buckets
  (serviceable+open, serviceable+closed, unserviceable, then distance;
  rating without a pin). Closed/unserviceable stores keep their cards —
  muted, with the verdict in words — rather than being hidden or
  re-sorted client-side.

### 3.2 Banners, categories, search — and two honest gaps

- Carousel: labelled region/slides, prev/next + dot buttons, inactive
  slides `aria-hidden` with links out of the tab order, auto-advance
  (6s) paused on hover/focus and never under `prefers-reduced-motion`.
  Link handling per `link_type`: `category` → `/stores?category=<id>`,
  `product` → `/products/<id>` (T8.04), `url` → external https in a new
  tab that says so in its accessible name, `none`/malformed → not a
  link (targets are shape-checked client-side too, so banner data can
  never mint a `javascript:` href).
- **Gap 1 — store/offer banners land on the store list.** Their target
  is a UUID, the store route is `/stores/[slug]`, and no public endpoint
  resolves id → slug (nor is there a public offer page). Rather than
  grow the API in this task, those banners link to `/stores`; T8.04
  should decide between a public store-by-id read, slug in the banner
  payload, or accepting the list landing.
- **Gap 2 — hero search is store-name search.** There is no global
  product search endpoint (catalog search is per-store,
  `GET /stores/{id}/catalog?query=`, T8.04), so `?q=` filters store
  names via `GET /stores?query=` and the copy now says so ("Search
  stores by name") instead of promising vegetables it cannot find.
- Category tiles are the tree roots (children named under the tile),
  linking to `/stores?category=<id>`; the API rolls subcategories up.
  Store-list chips are the roots too, plus the selected leaf when a
  banner/tile deep link selects one, so the active filter is always
  visible and removable. Filter state mirrors into the URL with
  `history.replaceState` (shareable, no RSC refetch per keystroke; the
  language switcher reads `window.location.search`, so it preserves
  filters). Search debounces 300ms; submit is immediate. Keyset
  load-more appends; any pin/filter change restarts the walk and aborts
  the in-flight request.
- Store cards: logo (or initial), bilingual name, open/closed badge,
  verdict (`delivers` / out-of-range / no-fee-tier / closed — the
  roadmap's explained out-of-range state, both languages), fee
  (free-delivery and free-above-threshold included), min order, rating,
  distance. Money via shared `formatMoney` (paisa only when non-zero),
  Devanagari digits in Nepali, distance m/km. Whole card is one
  stretched link to `/stores/[slug]` (T8.04), one tab stop per store.
  A point-less SSR page shown while the pin refetch runs guesses no
  verdict (`serviceable: null` renders nothing, never "closed").

### 3.3 Location: prompt on tap, presets, manual pin

- **No unsolicited geolocation prompt.** "Use my location" is a button;
  the browser dialog answers a tap. Denied / unavailable / timeout /
  unsupported / fix-outside-Nepal are values with dictionary
  explanations, and the fallbacks are revealed beside them: popular-area
  presets (Dhangadhi, Attariya, Kathmandu, Pokhara — one tap, pilot
  first) and manual latitude/longitude entry (Devanagari digits
  accepted, Nepal bounds validated, optional label). Coordinates are
  validated with `isInsideNepal` before they can become a pin, so the
  API never 422s a discovery call for a pin we accepted. Everything
  writes through the T8.01 location state; clear returns to
  browse-everything. The stored preset label is in the locale active
  when tapped (switching language does not rename a saved pin).
- Empty states name their cause and the way out: no stores at all, no
  match for search/filters (clear filters), none near the pin (clear
  location to browse all). Loading is skeletons with `aria-busy` +
  sr-only status; result counts are `aria-live` polite.

### 3.4 Images

Trap found by reading the storage adapters: local uploads mint
**relative** image URLs (`/api/v1/uploads/<key>`) against the API
origin — rendered verbatim on the web origin they would 404.
`resolveImageUrl` absolutises them against `NEXT_PUBLIC_API_URL`, keeps
absolute http(s) (S3 public base), and refuses protocol-relative /
`data:` / garbage (placeholder initial instead). `next/image`
remote patterns allowlist exactly the API origin's
`/api/v1/uploads/**` plus optional `NEXT_PUBLIC_IMAGE_BASE_URL` —
derived from env in `next.config.ts`, no wildcard open proxy. Verified
live: optimizer accepts the API host, rejects a foreign host with 400.

### 3.5 Verification (exact)

- Web unit + server-rendered component tests: **9 files, 82 passed**
  (discovery 17: banner hrefs incl. malformed/`javascript:` targets,
  image URL resolution, carousel wrap/auto-advance rules, query/param
  building, money/distance formatting, card meta for
  serviceable/out-of-range/no-fee-tier/closed/no-pin/free/unrated;
  geolocation 6: fix accepted, denied/unavailable/timeout/unsupported/
  outside-Nepal fallbacks, manual pin ASCII+Devanagari, presets in
  bounds; components 10: carousel labels/hrefs/tab order/external-tab
  in en+ne, tiles, card en+ne out-of-range, picker full/compact,
  store-list SSR markup). Vitest gained `esbuild.jsx: 'automatic'` so
  components can server-render in tests; still no DOM environment
  (T8.08 tooling decision).
- Shared: **8 files, 85 passed**; `shared:check-i18n` ok (90 codes).
  New `web.home/stores/location/a11y` keys in both dictionaries
  (Nepali machine-written, unreviewed, as before); hero search copy
  corrected to store-name search; `web.home.comingSoon` removed.
- Web lint (eslint + hardcoded-string gate, 32 tsx files), typecheck,
  root `format:check`: green. `next build` green — `/[locale]` and
  `/[locale]/stores` dynamic SSR, stores 1.7 kB / 141 kB first load.
- Live smoke (API on seeded dev DB + `next start`, curl): `/en`, `/ne`
  200 with banner carousel (two temporary banners inserted in the dev
  DB, deleted after), category tiles and popular-stores section in SSR
  HTML; `/en/stores`, `/ne/stores?q=fresh` 200 with the seeded
  Fresh Tarkari Dhangadhi card (open, min order, set-location fee
  invite) in SSR HTML; `?q=zzzz` renders the no-match empty state.
  API-side verdicts behind the cards: Dhangadhi pin → serviceable,
  fee Rs 30, distance 0; pin ~8.1 km out → listed `out_of_range`;
  Kathmandu pin → empty (beyond the discovery window), which the UI
  renders as the explained empty-near-pin state. Geolocation-denied is
  code-tested (no browser in this environment); the picker markup for
  the fallback is render-tested.
- API untouched; no API tests run. No commit, no push (per task);
  HEAD remains `24d10bf`.

---

## 4. T8.04 — Store catalog + product detail

Store page, in-store trigram search, category chips, product cards
with variant selection and a fractional stepper, product page,
favorite toggle, add-to-cart wiring, and the two banner gaps from
§3.2 closed. Pure decisions live in `lib/catalog.ts` (unit-tested);
components are layout over them. Two minimal public API reads were
added — the only way to land UUID banner targets honestly (§4.1).
No new dependencies, no migration.

### 4.1 Banner resolution: two public by-id reads, canonical redirects

Gap 1 (§3.2) is closed on the API, not papered over in the UI:

- `GET /stores/by-id/:id` (`getStoreById`) returns the exact slug
  profile (`PublicStoreDetail`) for an approved store; pending,
  suspended, closed, deleted, missing and malformed ids are the
  same 404 as by slug, so it is not an oracle for unapproved
  stores. The console read (`GET /stores/{id}`) is untouched and
  keeps its audience; the two-segment path shadows nothing.
- `GET /offers/:id` (`getPublicOffer`) returns one currently
  public offer (`PublicOfferDetail` = `PublicOffer` + store
  summary `{id, slug, nameEn, nameNe, openNow}`, `store: null` for
  platform offers). Pending/rejected, inactive, out-of-window,
  total-exhausted, and store offers of a non-approved store are
  the same 404 as missing — the public list's applicability,
  addressed by id. No creator/usage fields cross.
- Both are `x-roles: ['public']`, rate-limited in the existing
  public buckets, briefly cacheable like the catalog, in the
  role-matrix public allowlist, with e2e proving the 404 sameness.
  OpenAPI regenerated: **175 paths / 226 operations**; shared
  client regenerated, operation-count pin 224 → 226.

Web landings: a store banner links to `/stores/<uuid>`, which the
store route accepts, resolves server-side, and **307-redirects to
the canonical slug** (filters preserved) — one URL per store per
language. An offer banner links to `/offers/<uuid>`, a real offer
page (terms, code/auto note) whose CTA goes to the store with
`?offer=<id>` highlighted in the offers strip, or to the store
list for a platform offer. A product banner keeps
`/products/<uuid>`, now a resolver that redirects to the canonical
nested product page. Accepting a UUID in the slug route _without_
the by-id read was rejected: the catalog is id-addressed but the
store header (name, hours, tiers) has no public id read, so the
page could not render its own header.

### 4.2 Routes and rendering split

- `/[locale]/stores/[slug]` — header (bilingual name, other
  language beneath; open/closed badge; rating; prep time; min
  order; free-above; address; phone; today's hours in the store's
  timezone with the week in a disclosure; fee tiers, zones and
  radius), offers strip, catalog. Header/offers/catalog first page
  are dynamic SSR (uncached — open verdicts, stock and prices are
  minute-live), so shared links and crawlers see products in the
  first paint. The pin-priced delivery quote is a client island in
  the header (SSR cannot read the `localStorage` pin); without a
  pin it invites setting one and the tiers are the SSR truth.
- `/[locale]/stores/[slug]/products/[productId]` — **a page, not a
  modal**, decided: shareable, crawlable, back-button sane, and
  the landing deep links need. A wrong/UUID store segment
  redirects to the canonical nested URL. Bilingual
  name/description (nullable columns fall back to the other
  language, never blank), gallery with thumbnails, attributes,
  freshness/return policy from the product payload (shelf life,
  perishable, returnable window, refundable, storage/return
  notes), offer badges with terms, sold-by + open verdict.
- `/[locale]/offers/[offerId]` and `/[locale]/products/[productId]`
  as above. An API 404 is the page 404 (`notFound()`); other
  failures render in place via `renderApiError` with retry, shell
  intact — the §3 pattern. Metadata titles carry the store/
  product/offer name per locale (one extra public read per page;
  the T8.08 metadata pass can revisit).

### 4.3 Catalog island, cards, stepper

- Search (`?q=`, 300 ms debounce, submit immediate) and category
  chips (`?category=`, roots plus the selected leaf) mirror into
  the URL with `history.replaceState`, `?offer=` preserved;
  keyset load-more appends, any filter change restarts the walk
  and aborts in-flight requests. API order renders verbatim
  (relevance with a query — `golbheda` finds the tomato — shelf
  order without). Skeletons, filtered-vs-empty-store empty states,
  result count `aria-live`.
- Cards: image/title link (not a stretched link — the card carries
  controls), organic badge, first offer badge + "+n more", MRP
  strikethrough with floored whole-percent saving, variant select
  (radio list on the product page), stock state, stepper,
  line-total estimate, add-to-cart, favorite heart.
- **Stepper arithmetic is decimal-string/BigInt, never float**
  (`lib/catalog.ts`): quantities scale to milli-units, money to
  paisa. The grid mirrors the DB — step multiples anchored at
  zero, minimum itself a multiple, cap = largest multiple ≤
  `maxOrderQty` and ≤ `availableUnits` (already step-rounded by
  `v_variant_stock`). `stepQuantity` refuses to cross min/max/
  stock by construction, not only by disabled buttons; off-grid
  values clamp down. Line total rounds half-up to the paisa (the
  `order_items` arithmetic), labelled "before offers" — offers are
  summarized, never applied client-side.
- Stock states: `out` (available 0), `low` (a documented display
  heuristic — ≤2 kg/litre, ≤500 g, ≤5 countable units — with the
  exact remaining quantity printed, since the inventory threshold
  is in base units and not public), `in`; a product with no
  variants is "not available yet", distinct from sold out.
  Default variant is the first orderable one.

### 4.4 Favorites and cart: gated, wired, T8.05 owns the drawer

- Favorite hearts are login-gated (`favoriteAction`): anonymous →
  login with `next` back to the exact page+query; session-loading
  → inert (never bounce a signed-in user on a guess);
  authenticated → toggle. There is no per-product favorite read,
  so a signed-in visitor's favorites are walked once (100/page,
  five pages = the 500 cap) into an id set; toggles are
  optimistic with rollback and a rendered-error toast. Anonymous
  visitors fetch nothing.
- Add-to-cart is wired to the real cart API
  (`POST /me/cart/items` with the decimal-string quantity), same
  gate shape; success is a toast, since the cart drawer/checkout
  surface is T8.05. The selection does not survive the login
  round-trip (the cart does, once added). A closed store still
  accepts adds, matching the API — the header notice says checkout
  waits for opening, where `STORE_CLOSED` is judged.
- New `web.store/catalog/product/offer` keys in both dictionaries
  (Nepali machine-written, unreviewed, as before); the
  hardcoded-string gate covers the new pages.

### 4.5 Verification (exact)

- Web unit + server-rendered component tests: **11 files, 115
  passed** (catalog 24: decimal scaling, stepper grid/min/max/
  stock cap/whole-only/clamping/no-drift, stock states, default
  variant, MRP percent, offer labels en+ne, URL contract, gates,
  store-timezone hours; components 9: card en+ne with
  price/MRP/offer/stock/stepper labels, out/low/unavailable,
  stepper disabled bounds, catalog SSR + empty-filtered, header
  en+ne closed notice, offer card). Banner href tests updated to
  the UUID landings.
- Shared: **8 files, 85 passed**; `shared:check-i18n` ok (90
  codes); `openapi:check` and `check:api-types` ok (175 paths /
  226 operations).
- Web lint (eslint + hardcoded-string gate, 45 tsx files),
  typecheck: green. `next build` green — `/[locale]/stores/[slug]`
  4.1 kB / 148 kB first load, product page 1.14 kB / 145 kB,
  offer page 946 B / 125 kB, product resolver 932 B / 122 kB, all
  dynamic SSR.
- API: lint + typecheck green; unit **160 files, 1792 passed, 19
  skipped** (1811 total; +2 `getById`); targeted e2e
  (store-discovery + offers + role-matrix) **3 files, 1191
  passed**, including by-id 200/404-sameness and public-offer
  pending→approved→platform→deactivated. Full serial e2e:
  **65 files, 1581 passed** (fresh `etarkari_test`).
- Live smoke (API on seeded dev DB + `next start`, curl):
  `/en` + `/ne` store page 200 with bilingual header, open badge,
  tiers, offers strip and catalog (Tomato/Potato, stepper,
  add-to-cart) in SSR HTML; `?q=golbheda` SSR-renders exactly the
  tomato (1 product, no Potato in HTML); category deep link
  filters SSR-side; product page en+ne 200 with freshness/return
  policy and variant list; offer page en+ne 200 with code and
  store CTA. Temporary smoke offer + store/offer/product banners
  were inserted in the dev DB and deleted after: home SSR carries
  `/en/stores/<uuid>`, `/en/offers/<uuid>`, `/en/products/<uuid>`
  hrefs; the store UUID 307-redirects to
  `/en/stores/fresh-tarkari-dhangadhi` and lands 200 with the
  catalog; the product UUID 307-redirects to the nested product
  page; missing store/product are 404. API-side: by-id 200 for the
  seeded store, 404 for the pending store; catalog
  `query=golbheda` returns the tomato.
- Root `format:check`: green (all files).
- No commit, no push (per task); HEAD remains `84aea4b`.

---

## 5. T8.05 — Cart + checkout

Cart drawer + cart page synced to the API cart, checkout with
address book, offer code, server quote, COD/wallet payment,
idempotent placement, and a confirmation page carrying the
one-time delivery code. Pure decisions live in `lib/cart.ts` /
`lib/checkout.ts` (unit-tested); components are layout over them.
One minimal API read was added — the only way to discover
multi-store carts honestly (§5.1). No new dependencies, no
migration.

### 5.1 The gap: carts were undiscoverable, so `GET /me/carts`

Carts are per store (T4.04) and the only read was
`GET /me/cart?storeId` — which needs a store id a returning
customer may not remember. A cart built on mobile, or last week,
was unfindable on web, and no header badge could count it.
Tracking store ids in `localStorage` on add was rejected: it
misses other surfaces/devices and lies after expiry. So:
`GET /me/carts` (`listCarts`, customer-only, cart-read rate
limit) answers every active cart, most-recently-active first, in
the per-store envelope shape plus a store summary (slug,
bilingual name, logo, status, `openNow` via `store_is_open_now`).
Empty active carts are included (deleting the last line keeps
the cart; the list is the complete answer and clients decide
what empty means); converted/abandoned are not. The cart view
query gained the store join, so a listed cart and a read cart
are the same statement and cannot disagree. OpenAPI regenerated:
**176 paths / 227 operations**; shared client regenerated,
operation-count pin 226 → 227; role-matrix entry added.

### 5.2 Cart surfaces

- **State** (`CartProvider`): fetched on authentication, cleared
  on logout/anonymous. There is no guest cart — the API cart is
  customer-only — so anonymous add-to-cart stays login-gated
  with `next` back to the page (the T8.04 seam; the selection
  still does not survive the login round-trip, the cart does
  once added). Mutations merge their whole-cart envelope in
  place; only a cart from a store the list has never seen
  refetches (its summary cannot be invented). Add-to-cart now
  syncs state and opens the drawer.
- **Header badge** counts distinct lines across all carts
  (quantities never summed across units — the API `itemCount`
  rule), localised digits, count in the accessible name.
  Anonymous: the button routes to login with `next=/cart`.
- **Drawer** (modal dialog: overlay/Esc close, focus to close
  button, scroll lock; full focus trap is T8.08's a11y pass) and
  **cart page** (`/[locale]/cart`, guarded) share line editing:
  stepper targets from `cartLineStep`, which picks
  PATCH-acceptable quantities even when stock drained after
  adding (decrease drops straight to the covered quantity;
  stock below the minimum leaves removal as the way out, said
  in words), remove, clear-with-confirm (abandon), subtotal
  (server figure, labelled before-offers-and-delivery). No
  optimistic quantities: edits sync from the API envelope,
  failures toast localised and refetch.
- **Multi-store**: drawer/checkout switch between non-empty
  carts (most-recently-active default, `?store=` preselects);
  the cart page shows every store cart with its own checkout
  entry. Checkout is per store; other carts stay untouched.
- **`PRICE_CHANGED`**: banner wherever a cart is reviewed,
  naming each moved line was→now, with an accept action that
  refreshes and acknowledges exactly that fingerprint
  (line:was→now). Acknowledgement is in-memory only — a reload
  re-surfaces it — and a further price move re-arms it.
  Checkout blocks placing while it is pending.

### 5.3 Checkout

- **Address book**: radio picker (default preselected) plus
  inline create — label, recipient name/phone, address text,
  landmark, municipality/district/tole/ward, default flag, and
  a pin chosen the T8.03 way (geolocation on tap, area presets,
  manual coordinates; no map-tiles library), prefilled from
  the browsing pin. Validation is pure (`judgeAddressForm`,
  Devanagari digits accepted); server field errors attach to
  inputs. Delivery instructions (500-char counter) ride along.
- **Schedule**: ASAP or a `datetime-local` instant judged
  against placement's 30-minute–7-day window before quoting,
  so the quote judges store-open at that instant.
- **Offer code**: applied explicitly (typing alone never
  quotes a half-typed code), normalised upper-case; the quote
  then applies it or rejects it with its verdict — rendered
  localised, never silently replaced. Auto-applied offers are
  named as such. Removing the code re-quotes.
- **Quote**: debounced 400 ms after any input change (cart
  contents/prices, address, code, schedule), aborted when
  superseded. Placing requires a _fresh_ quote for the exact
  inputs (`quoteIsFresh`); a stale quote may display while
  refreshing but cannot place. Breakdown renders the server
  figures verbatim: subtotal, discount, delivery fee (free /
  unpriced named), delivery discount, packaging/tax when
  non-zero, total, distance, minimum-order met/shortfall,
  free-delivery-threshold hint, and every verdict localised
  from `errors.<CODE>`. Client money math is BigInt
  paisa comparison only (shortfalls); totals are never
  computed client-side.
- **Payment**: COD (disabled with reason when `codEnabled` is
  false) and wallet (balance shown, shortfall named to the
  paisa, unknown-balance blocks wallet only) from
  `GET /app/config` + `GET /me/wallet`; eSewa/Khalti render
  disabled "coming soon" — they are 501 until T11.05, and no
  config flag invents otherwise. Maintenance mode banners and
  blocks; unknown config blocks with a retry (placement would
  refuse anyway, but the customer should not discover it by
  failing). Default method: COD when offered, else wallet;
  never switched silently after the customer chooses.
- **Blockers** (`placeBlockers`, pure): maintenance, unknown
  config, no address, invalid schedule, unaccepted price
  changes, stale quote, quote verdicts, COD off, wallet
  unknown/insufficient — each named beside the button.

### 5.4 Idempotency and the delivery code

The key is bound to the order fingerprint (store, cart, lines,
address, code, method, schedule, trimmed instructions — the
API's semantic replay fields): minted on first complete
fingerprint, reused across retries and refreshes (kept in
`sessionStorage`, never `localStorage` — it dies with the tab
and is customer-scoped server-side), re-minted on any order
change, cleared after success, rotated on
`IDEMPOTENCY_CONFLICT`. Double-submit is refused by a ref guard
plus the disabled button; the API's replay is the backstop.
After a placement error the cart resyncs and the quote is
forced fresh; config/wallet reload on their specific codes.

Confirmation (`/[locale]/checkout/confirmation/[orderId]`)
receives the placement response **in memory only**
(`lib/confirmation`): the delivery code is never persisted and
never in the URL. It renders large with a save-it warning.
Refresh/direct visit falls back to `GET /me/orders/{id}` and
says the code cannot be shown again (only its HMAC exists).
There is no orders-list link yet — that route is T8.06; the
page links to stores and account instead. The placed cart is
converted server-side and disappears from the list on refresh.

Trap found live, not by reading: the seeded demo ids
(`00000000-…-0000-…`) are not versioned UUIDs, so cart/checkout
writes against the seeded store 422 on `format_uuid` — the
seeded store can be browsed but not ordered from. The smoke
therefore used temporary real-UUID fixtures (below). Fixing the
seed ids is a seed-data change for whoever next reseeds; noted
here so the next smoke does not rediscover it.

### 5.5 Verification (exact)

- Web unit + server-rendered component tests: **14 files, 157
  passed** (cart 16: badge/selection/merge, stepper targets
  incl. drained stock and raised minimum, price-change
  fingerprint, BigInt money; checkout 18: quote freshness,
  blockers incl. COD-off/wallet-exact, idempotency lifecycle —
  reuse on retry, re-mint on every order change, rotate on
  conflict, stored-attempt parsing — schedule window, address
  form incl. Devanagari; components 8: lines/stepper labels
  en+ne, price banner, stock warnings, switcher, address form,
  checkout shell). New `web.cart/checkout` + `web.nav.cart`
  keys in both dictionaries (Nepali machine-written,
  unreviewed, as before); `web.checkout.comingSoon` (stub copy)
  removed.
- Shared: **8 files, 85 passed**; `shared:check-i18n` ok (90
  codes); `openapi:check` and `check:api-types` ok (176 paths /
  227 operations).
- Web lint (eslint + hardcoded-string gate, 54 tsx files),
  typecheck: green. `next build` green — `/[locale]/cart`
  1.5 kB / 151 kB first load, `/[locale]/checkout` 8.89 kB /
  159 kB, confirmation 1.93 kB / 141 kB, en+ne prerendered
  where static.
- API: lint + typecheck green; unit **160 files, 1794 passed,
  19 skipped** (1813 total; +2 `list`); targeted e2e (cart +
  role-matrix) **2 files, 1191 passed**, including list
  discovery/ordering/clear/isolation/audience. Full serial e2e
  on a fresh `etarkari_test`: **65 files, 1588 passed**.
- Live smoke (API on seeded dev DB + `next start`, curl +
  cookie session via dev OTP `123456`, log SMS): signup →
  add tomato 1 kg (Rs 100) → `GET /me/carts` lists it with
  store summary/openNow → PATCH 1.5 kg (Rs 150) → create
  address at the Dhangadhi pin → quote subtotal 150, fee 30,
  total 180, placeable, distance 0 → wallet balance 0.00 →
  place COD **201** (order 100063, total 180.00, delivery code
  present) → replay same key **200** same order, code null →
  cart list empty (converted) → cancel as cleanup. Separately:
  re-add, price edited 100→110 in DB, list flags
  `priceChanged` with subtotal 110; bad coupon quote verdicts
  `['COUPON_INVALID']`, not placeable; clear answers the empty
  envelope. Web SSR: `/en/cart`, `/ne/cart`, `/en/checkout`,
  `/ne/checkout`, confirmation and the smoke store page all
  200 with localised titles; catalog SSR carries the product
  and add-to-cart. Limits: no browser in this environment, so
  drawer interaction, geolocation prompt and the
  placement→confirmation in-memory handoff are code- and
  unit-tested, not click-tested; the API+SSR evidence above is
  the end-to-end proof available here. Smoke fixtures were
  temporary real-UUID rows (seed-id trap above); the cancelled
  smoke order and its store/product remain in the dev DB
  because order history is append-only — the store was closed
  and the product deactivated so discovery is unpolluted.
- Root `format:check`: green (all files).
- No commit, no push (per task); HEAD remains `9d55250`.

### 5.6 Brand integration (Boss's logo + palette, web only)

Not a roadmap task: Boss's real logo (pin + leaf + e-swirl, dark-green
wordmark, orange tagline "From Farm to Your Door") and the `BRAND.md`
palette landed on the customer web store between T8.05 and T8.06, so it
is recorded here rather than renumbering §6+. Visual changes + assets
only; no API, behaviour, or dependency change. Admin (Phase 9) and
mobile (Phase 10) get the same assets in their phases — the dark
stacked lockup (`etarkari-logo-dark.png`) was deliberately not copied
yet, and the 1.3–1.5 MB `logo*-original.jpg` references stay out of the
repo.

- **Assets** (`apps/web/public/brand/`, derived with PIL from the two
  rebuilt PNGs — the sources are mostly white padding, content box
  1679×503 of 2112×1168, so they were trimmed before resizing or the
  header logo would render as a speck): `logo-primary.png` 720×230,
  83 KB (header display height 40 px, footer 48 px — 720w is ~3×
  retina headroom); `logo-mark.png` 256×256, 38 KB (mark only, small
  screens); `favicon-32/48.png` (1.7/3.0 KB), `apple-touch-icon.png`
  180×180 (20 KB), `icon-192/512.png` (22/86 KB) from the app icon;
  `og-image.png` 1200×630, 122 KB (lockup on a white card over cream).
  Total shipped: ~380 KB. `public/manifest.webmanifest` (theme
  `#0B5D2E`, background cream, 192/512 any+maskable).
- **Header/footer**: white header (the primary lockup ships on white;
  the dark-header option waits for the dark lockup in a later phase)
  with a 4 px primary→fresh→lime gradient strip, lockup at `h-10`,
  mark-only below `sm` so nav/account controls keep their room; footer
  lockup at `h-12` beside the existing localised tagline. Alt text is
  the new `web.brand.logoAlt` dictionary key (en + ne), so the
  hardcoded-string gate stays green.
- **Metadata** (`[locale]/layout.tsx`): favicon 32/48/192,
  apple-touch-icon 180, manifest link, `themeColor #0B5D2E`, OG +
  Twitter `summary_large_image` defaulting to `og-image.png` with the
  localised alt.
- **Theme tokens** (`globals.css`): Tailwind v4 `@theme` remapped to
  the palette — brand scale anchors on it (300 lime `#9ACD32`, 500
  fresh `#1E9E4A`, 600/800 primary `#0B5D2E`, 900 deep `#073F1F`;
  50/100/200 tints, 400/700 steps), named `--color-brand-*` tokens,
  `--brand-*` `:root` variables verbatim from `BRAND.md`, cream
  `#FAF7F0` page (`surface-muted`), white cards, ink `#14261A`, muted
  `#5A6B5E`, border `#E3E8DF`, radius 12/16 px, soft green
  `shadow-card` on cards, deep-green headings (base layer; utilities
  still win), Devanagari font stack untouched. Because components
  already used the semantic/scale tokens, the palette swap needed only
  targeted class changes: offer surfaces amber→accent orange, organic
  badge→lime with deep text, saving-%→accent-700, rating star→brand
  orange, card shadows→`shadow-card`. Amber remains for warnings
  (price-changed, low stock) — that is semantics, not branding.
- **Contrast (WCAG AA, computed)**: white/primary **8.02**, white/deep
  **12.07**, primary/cream **7.49**, deep/cream **11.28**, ink/cream
  **14.85**, muted/cream **5.31**, muted/white **5.68**, deep/lime
  **6.41**, accent-700 (`#9A540E`)/accent-100 **4.64**,
  accent-700/white **5.76** — all pass AA normal text. Palette colours
  that fail are usage-restricted, not changed: orange `#D97A16`/white
  **3.11** and fresh `#1E9E4A`/white **3.47** are large/bold or
  decorative only (offer badge text and saving-% use the darker
  accent-700 shade instead; prices stay ink), lime/white **1.88**
  never carries text — it is a badge background under deep text.
- **Verification (exact)**: web **15 files, 161 passed** (new
  `brand.test.ts` 4: footer lockup + localised alt en/ne, every
  referenced asset ships non-empty, manifest colours/icons resolve);
  shared **8 files, 85 passed** (rebuilt so the new dictionary key
  reaches `dist`), `shared:check-i18n` ok (90 codes); web lint
  (eslint + hardcoded-string gate, 54 tsx files), typecheck, and
  `next build` green. Live `next start` + curl: `/en` and `/ne` both
  200 carrying the logo/mark `<img>`s with localised alt, favicon
  32/48/192 + apple-touch + manifest + `og:image` + `theme-color`
  links; all 8 brand assets and the manifest served 200 with correct
  content types/sizes. Root `format:check` green. No browser in this
  environment, so the small-screen mark swap is class-verified, not
  click/viewport-tested. No commit, no push (per task); HEAD remains
  `c0e4347`.

---

## 6. T8.06 — Orders

Orders list + detail with live status, cancel, reorder, review,
return request with photo upload, returns list, and report-issue.
Pure decisions live in `lib/orders.ts` (unit-tested); components
are layout over them (`orders-list`, `order-detail`,
`order-actions`). No API change, no migration, no new
dependencies. One shared-client extension was needed (§6.2).

### 6.1 Routes and list

- `/[locale]/orders` and `/[locale]/orders/[id]`, both behind
  `RequireAuth` (anonymous → login with `next` back; the API
  enforces ownership, another customer's order is the same 404).
  A malformed id segment is the page 404. Header nav gains
  Orders; the account stub links to the list; the T8.05
  confirmation page's primary action now links to the order
  detail (live status/tracking), with continue-shopping and
  account kept beside it.
- List: status filter chips (All + every status, one status per
  API query — the API has no multi-status/group filter, so no
  invented "active" grouping), mirrored into `?status=` with
  `history.replaceState`. The route prerenders as a static
  shell, so the deep-link filter is read client-side on mount
  (reading it in first render would mismatch hydration).
  Keyset load-more appends with id dedupe; a failed load-more
  keeps the loaded cards and names the error, only a first-page
  failure replaces the list. Cards carry store (logo/initial,
  bilingual name), status badge, order number, placed date
  (Asia/Kathmandu, Devanagari digits in Nepali), item count,
  payment method, scheduled time when set, and the server total.
  API order (newest first) renders verbatim.

### 6.2 Polling: ETag revalidation needed a client seam

ADR 0022 polling is `GET /me/orders/{id}` +
`GET /me/orders/{id}/tracking` with weak ETags — there is no
separate status endpoint. The typed client discarded response
headers and treated 304 as an error, so ETag polling was
impossible through it. The shared client gained
`requestWithMeta` (`{status, headers, body, notModified}`):
304 resolves as `notModified` with a null body, errors reject
exactly as `request` does, and plain `request` still rejects
304 so existing callers see no change. Two shared tests pin it.
API untouched.

Detail polling: while the order is active, detail + tracking
revalidate together (10s while `rider_assigned`/`picked_up`,
20s earlier), sending `If-None-Match` per resource; a 304 keeps
the rendered copy. Failures back off doubling to a 2-minute
cap, honouring `Retry-After` as a floor; a hidden tab pauses
(and says so), visibility return polls immediately; unmount
aborts; a terminal status stops the loop. A tracking failure
never blanks a loaded detail, and vice versa. Status changes
are announced via an `aria-live` current-status line; the
timeline's current step carries `aria-current="step"`.

**Delivery code:** the roadmap's "shown only pre-delivery"
cannot be honoured on detail — the code exists only in the
placement 201 (only its HMAC is stored, T4.08) and no read
returns it. It stays confirmation-page-only, in memory, never
persisted and never in a URL; the detail page does not pretend
otherwise.

### 6.3 Detail sections

- **Timeline from history**, oldest first, repeats kept (a
  dropped rider walks the order back to ready and the history
  saying so is the truth); last entry is current/terminal,
  upcoming steps projected along the happy path. Cancellation
  reason renders when present.
- **Items**: snapshot names (bilingual), ordered vs packed
  quantity when they differ, unit price, line discount, line
  total — decimal strings throughout, server figures verbatim.
- **Money**: subtotal, discount, delivery fee/discount,
  packaging/tax when non-zero, total, offer code; then the
  `paymentSummary` — method, status, paid, non-zero paid-by
  split, refunded, pending refund, amount due — and the refund
  rows (destination/status/reason).
- **Delivery**: recipient, address snapshot, instructions, pin
  coordinates as text (5dp, localised digits — no map library),
  store-to-door distance.
- **Tracking card** while active: ETA range (or honest
  unknown), rider first name/vehicle/rating, rider pin with
  live-vs-last-known wording and update time, store + delivery
  pins. No external map link: the rider's pin is not handed to
  a third party for a click.

### 6.4 Actions

- **Cancel** (pending/accepted/preparing only): inline confirm
  (not `window.confirm`), canned reasons as radios whose
  localised label is the text sent (the API stores the reason
  verbatim; it is not an enum) plus free-text "other", 500-char
  cap judged client-side. Success swaps in the returned detail.
- **Reorder** (any status, per T5.07): a non-empty existing
  cart at the store asks first (reorder replaces it). A clean
  reorder syncs cart state, toasts, and opens the cart drawer;
  skips stay on the page as a named report (item, quantity,
  localised reason incl. available quantity) with a view-cart
  action — never silently dropped, never clamped. Nothing
  added says the existing cart was untouched.
- **Review** (delivered only): the caller's reviews are walked
  (100/page, five pages) to find this order's; unknown state
  shows a retry instead of a form that would 409. Star radios
  (store required, rider optional + clear), comment with
  counter, blank-as-null. An existing review renders read-only;
  a 409 reloads the review state. Reviews are public and
  uneditable, said in the hint.
- **Return request** (delivered only): per-item eligibility
  mirrors the API — frozen window from `deliveredAt`, policy
  flags, remaining quantity after prior claims (rejected/
  cancelled claims free theirs, the API's own exclusion).
  Ineligible items are listed with the reason (window closed /
  policy / fully claimed) rather than hidden. The form is gated
  on the returns load: eligibility depends on prior claims, so
  offering it early could promise claimed quantities. Quantity
  inputs accept Devanagari digits and are judged in milli-units
  against the remaining amount; resolution radios disable when
  the chosen items do not admit them (money needs refundable,
  replacement needs returnable). Photos (≤5, JPEG/PNG/WebP,
  ≤5 MiB) upload grant → PUT bytes → confirm before the claim;
  the byte PUT is a direct fetch (the typed client is JSON-only)
  carrying session + CSRF only when the grant target is the API
  itself — a presigned S3 URL is signed as-is and gets neither.
  Confirmed photo ids are kept by file signature so a retry
  after a failed claim does not re-upload. The API re-judges
  everything on submit.
- **Returns list** on the detail: this order's claims (the
  customer list has no order filter, so it is walked 100/page,
  five pages, and matching details read — a customer with >500
  returns could miss an older claim here; the API still judges
  on submit). Status, amount, reason/resolution, items, photo
  count, store note, replacement-order link.
- **Report issue**: category select (`support.issueCategory.*`),
  description with the do-not-include-codes warning, success
  reference id, same-day duplicate wording from the
  `deduplicated` flag, and the published support phone
  (`GET /app/support`, hidden when unconfigured) as a tel link.
- New `web.orders.*` + `web.nav.orders` + `web.checkout.viewOrder`
  keys in both dictionaries (Nepali machine-written, unreviewed,
  as before); brand theme classes throughout (deep-green
  headings, brand/accent/danger tokens, `shadow-card`).

### 6.5 Verification (exact)

- Web unit + server-rendered component tests: **17 files, 191
  passed** (orders 21: filter/query/merge, timeline
  current/upcoming/terminal/repeats, poll cadence/backoff/
  Retry-After/visibility, cancel/report/review judgements,
  return eligibility incl. rejected-claim freeing and
  Devanagari quantities, photo validation, upload-target
  session split, date/coordinate formatting, payment rows;
  components 9: card en+ne, timeline `aria-current`, tracking
  ETA/rider/pins, money summary, review form stars, return
  form, returns list en+ne empty, cancel gating, report).
- Shared: **8 files, 87 passed** (+2 `requestWithMeta`);
  `shared:check-i18n` ok (90 codes); shared lint + typecheck
  green; shared rebuilt so the new keys/client reach `dist`.
- Web lint (eslint + hardcoded-string gate, 59 tsx files),
  typecheck: green. `next build` green — `/[locale]/orders`
  179 B / 155 kB first load (en+ne prerendered),
  `/[locale]/orders/[id]` 10.8 kB / 166 kB dynamic,
  confirmation 1.95 kB / 147 kB. Root `format:check` green.
- Live smoke (API on seeded dev DB + `next start`, curl +
  cookie session via dev OTP `123456`, log SMS; the T8.05
  smoke store/product temporarily reopened/reactivated and
  closed/deactivated again after): signup → address → add
  1 kg → place COD **201** (order 100074, total 130.00, code
  present) → list + `status=pending` filter contain it →
  detail ETag then `If-None-Match` **304**, tracking ETag
  **304** (rider null pre-assignment), `paymentSummary`
  amountDue 130.00 → second order placed and cancelled with
  reason → reorder from the cancelled order added 1 line at
  current price, no skips, cart cleared → first order walked
  to delivered in SQL (transition trigger enforced each step:
  weigh, rider assignment to a seeded approved rider, code
  verification stamp — the store/rider surfaces are other
  phases', so this leg is SQL, documented) → review **201**,
  duplicate **409** → return photo grant → PUT → confirm →
  return **201** (0.5 kg, amount 50.00, 1 photo, `requested`),
  listed in `GET /me/returns` → report-issue filed, repeat
  `deduplicated: true`. Web SSR: `/en/orders`, `/ne/orders`,
  `/en/orders/<id>`, `/ne/orders/<id>` all 200 with localised
  titles and the Orders nav link; malformed id 404;
  confirmation route 200. Limits: no browser in this
  environment, so polling cadence, drawer opening, star/photo
  interaction and the confirmation→detail click are code- and
  unit-tested, not click-tested; the API walk + SSR evidence
  above is the end-to-end proof available here. Smoke orders
  100064–100075 and their returns/reviews remain in the dev DB
  (order history is append-only); the store was closed and the
  product deactivated so discovery is unpolluted.
- API untouched; no API tests run. No commit, no push (per
  task); HEAD remains `505043e`.

---

## 7. T8.07 — Account

Account hub + profile, addresses, favorites, wallet,
notifications inbox with header unread badge, language
preference persisted to profile, logout, and account deletion.
Pure decisions live in `lib/account.ts` (unit-tested);
components are layout over them (`account-home`,
`account-profile`, `account-addresses`, `account-favorites`,
`account-wallet`, `account-notifications`). No API change, no
migration, no new dependencies — every Phase 2/5/7 account API
was already reachable through the typed client. Device-token
registration is deliberately not wired: web push is out of
Phase 8 scope (exit note), so there is no token to register.

### 7.1 Routes and hub

- `/[locale]/account` hub plus sub-routes `profile`,
  `addresses`, `favorites`, `wallet`, `notifications`, each
  behind `RequireAuth` with localised metadata, prerendered
  en+ne as static shells (the session is client truth, as
  before). The hub shows the masked phone, nav cards (orders
  included), the live unread badge on the notifications card,
  and logout.
- One guard fix fell out of deletion: `RequireAuth` now delays
  its anonymous redirect 100 ms, cancelled on unmount. Logout
  and account deletion clear the session and navigate home in
  the same breath; an immediate `replace` to login raced that
  push. A genuinely anonymous visit still redirects, 100 ms
  later.

### 7.2 Profile and deletion

- Name / email / preferred language; phone masked
  (`+977********678`, the API's own mask shape) and read-only —
  it is the OTP login identifier and `PATCH /me` cannot change
  it. Only changed fields are sent (`judgeProfileForm` diffs;
  blank email clears, email lowercased, an untouched email
  never re-sends and so never clears its verification; an
  unchanged form sends nothing and says so). `EMAIL_TAKEN`
  renders localised from `errors.<CODE>`.
- Saving a new language persists `preferredLanguage` to the
  profile **and** switches the route locale (preference cookie
  - localStorage too), landing on the same page in the chosen
    language. The radio starts from the profile preference, not
    the URL locale, so saving a name while browsing the other
    language does not silently rewrite the preference. A saved
    profile is adopted into session state (`applyProfile`) so
    the header name agrees immediately.
- Danger zone on the profile page: consequences first
  (anonymisation, address scrub, order history kept for
  accounting, wallet balance lost, active orders block,
  re-register with the same phone), then an explicit
  acknowledge checkbox arms the destructive button.
  `DELETE /me` 409 `ACCOUNT_HAS_ACTIVE_ORDERS` renders
  localised; on 204 the local session is dropped without a
  logout call (the API already revoked every session —
  `clearSession`) and the customer lands home.

### 7.3 Addresses, favorites

- Addresses: list in API order (default first), add/edit
  through the checkout `AddressForm` — extended with `initial`
  (PATCH edit), `onCancel`, and `idPrefix`; pin presets /
  manual / geolocation come with it. Make-default merges
  locally (previous default demoted, mirroring the atomic API
  switch); delete (inline confirm) and un-defaulting refetch,
  because the API promotes another address and the client must
  not guess which. The 10-address cap is stated, and the add
  button gives way to the limit message at the cap (the API's
  409 remains the backstop).
- Favorites: keyset load-more, live price/stock, unfavorite
  (optimistic with rollback), and add-to-cart. The favorite's
  `bestVariant` carries price/stock but not min/step rules, so
  add-to-cart re-reads the public product and adds the default
  orderable variant at its minimum, opening the drawer like
  every other add; a product that went unorderable between
  list and tap says so and refetches instead of guessing a
  quantity. Unavailable (no active variant) and out-of-stock
  are distinct states with add disabled; non-live products
  never reach the list (API drops them, save kept server-side).

### 7.4 Wallet and the top-up stub

- Balance + keyset ledger, newest first, signed amounts
  (decimal strings, BigInt paisa), running `balanceAfter`,
  bilingual reason labels for all six reasons, order link when
  the entry carries one.
- Top-up: amount + eSewa/Khalti rendered **disabled
  coming-soon**, exactly like checkout's provider methods —
  initiation is a 501 stub until T11.05 and records nothing,
  so no success is faked and nothing can be charged. The
  amount judgement (Rs 10–100,000, Devanagari digits,
  canonical decimal string) and the submit handler (fresh
  idempotency key, 501 surfaced as the localised
  coming-soon line, other errors via `renderApiError`) are
  wired and unit-tested behind the one-line `topupLive` gate
  T11.05 flips when the adapters and redirect handoff land.

### 7.5 Notifications inbox and badge

- `NotificationsProvider` owns the unread count shared by the
  header bell and the hub/inbox: fetched on sign-in, polled
  every 60 s while the tab is visible, refreshed on window
  focus and visibility return. Failures keep the last known
  count; anonymous visitors fetch nothing and see no bell.
  The badge caps at `99+` (digits localised); the accessible
  name carries the exact count.
- Inbox: all/unread filter, keyset load-more, mark read
  (row leaves the unread view, stays read in All), mark all
  read; both update the badge immediately. Title/body
  re-render in the **current** locale from
  `templateKey + params` (shared `renderNotification`), with
  the enqueue-time snapshot as fallback for unknown templates
  or missing params (a `{placeholder}` leak never renders).
- Deep links from `data`, UUID-checked before any href is
  minted, order first (an order event also carries `storeId`),
  then product, offer, store (UUID store route redirects to
  the slug, T8.04). No payload, no link — the row is still
  readable and markable.

### 7.6 Verification (exact)

- Web unit + server-rendered component tests: **19 files, 221
  passed** (account logic 18: phone mask incl. already-masked,
  profile diff/email-clear/judgement, address sort/upsert/
  limit/form round-trip, favorite availability/merge, wallet
  direction/signed formatting/merge, top-up judgement incl.
  Devanagari + range, stub-error recognition, notification
  re-render/fallback/deep-link priority + UUID refusal, badge
  cap/digits, poll gate; components 12: profile form en+ne
  masked phone, danger zone consequences, address card
  default/non-default, favorite available/out/unavailable,
  ledger row en+ne, disabled top-up, notification row
  unread/read en+ne, bell badge). New `web.account.*` +
  `web.nav.notifications` keys in both dictionaries (Nepali
  machine-written, unreviewed, as before); the stub
  `web.account.comingSoon` key removed.
- Shared: **8 files, 87 passed**; `shared:check-i18n` ok (90
  codes); shared lint + typecheck green; shared rebuilt so
  the new keys reach `dist`.
- Web lint (eslint + hardcoded-string gate, 72 tsx files),
  typecheck: green. `next build` green — `/[locale]/account`
  2.2 kB / 154 kB first load, profile 4.3 kB / 156 kB,
  addresses 4.09 kB / 160 kB, favorites 5.01 kB / 162 kB,
  wallet 5.3 kB / 157 kB, notifications 3.97 kB / 156 kB,
  en+ne prerendered. Root `format:check` green.
- Live smoke (API on seeded dev DB + `next start`, curl +
  cookie session via dev OTP `123456`, log SMS; the T8.05
  smoke store/product temporarily reopened/reactivated and
  closed/deactivated again after): signup → profile PATCH
  (name, email lowercased, language en→ne→en) → two addresses,
  default switch, edit, delete-default promotion → favorite
  add/list (Rs 100, in stock, best variant) → wallet `0.00`
  empty ledger, top-up initiation **501 `NOT_IMPLEMENTED`**
  with balance untouched → COD order 100076 (Rs 130) →
  unread-count 1, inbox `orderPlaced` with order/store data,
  mark-read, read-all, unread 0 → delete blocked **409
  `ACCOUNT_HAS_ACTIVE_ORDERS`** → cancel, unfavorite, delete
  **204**, `GET /me` then **401**. Web SSR: all six account
  routes 200 in both locales with localised titles. Limits:
  no browser in this environment, so badge polling cadence,
  language-switch navigation, drawer opening from favorites
  and the deletion redirect are code- and unit-tested, not
  click-tested; the live wallet ledger was the empty state
  (ledger rows are component-tested — seeding money movement
  needs a provider/refund flow outside this task). The smoke
  account deleted itself; its cancelled order remains in the
  dev DB (append-only history), store closed and product
  deactivated after.
- API untouched; no API tests run. No commit, no push (per
  task); HEAD remains `e2bef73`.

---

## 8. T8.08 — Quality (metadata, sitemap/robots, accessibility, smoke, budget)

Last Phase 8 task before the exit smoke. No API change, no migration,
no new dependencies. Decisions where the roadmap was silent are
recorded inline; the Playwright/Lighthouse tooling decisions are
§8.5/§8.6.

### 8.1 Metadata / OG per locale, every route

One builder, `lib/seo.ts` `pageMetadata`, now backs **every** route —
before this task most pages hand-rolled `{ title }` and inherited the
layout's home canonical, which told crawlers every page was the home
page. The builder emits, per locale: title through the new dictionary
template `web.meta.titleTemplate` (`{page} — {app}`, so the suffix is
`ई-तरकारी` in Nepali; home keeps its full brand title), a clamped
(160-char, word-boundary) description, self-canonical, `en`/`ne`/
`x-default` hreflang alternates for the same route, Open Graph
(`og:locale` `en_US`/`ne_NP` + alternate, site name, URL) and a
Twitter `summary_large_image` card. Query strings never enter a
canonical (`?q=`, `?store=`, tracking params canonicalise to the bare
route).

- **Origin**: `NEXT_PUBLIC_SITE_URL` (in `.env.example` since Phase 0,
  read by nothing until now) is `metadataBase`, so canonical/OG URLs
  serve absolute. Malformed/non-http values fall back to
  `http://localhost:3000`; a path prefix is stripped to the origin so
  canonicals never double-prefix. Production must set it to the real
  origin — that is a deploy env item (Phase 11), recorded here so it
  is not rediscovered.
- **Dynamic**: store pages title/description from the bilingual store
  fields (fallback template `web.meta.storeDescription`), OG image =
  banner else logo when the API has one, else the brand card
  (§5.6 `og-image.png` 1200×630); canonical is the slug even when
  arrived by UUID. Product pages: `Name — Store — App`, description
  fallback `web.meta.productDescription`, OG image = product photo
  with the localised `imageAlt`, canonical nested URL. Offer pages
  likewise (`web.meta.offerDescription`). API-down/unknown dynamic
  pages still self-canonicalise with a generic localised title —
  never the inherited home canonical.
- **Private routes** (login, cart, checkout, confirmation, orders,
  order detail, all six account routes, the product redirector, the
  404 page) are `noindex, nofollow` **and** robots-disallowed (§8.2):
  robots keeps crawlers out, noindex covers a shared/linked URL.
  Descriptions come from existing dictionary copy where it existed
  (auth subtitle, account section descriptions) and new
  `web.meta.*Description` keys where it did not, both locales.
- Layout keeps icons/manifest/theme and gains `applicationName`;
  everything else moved into the builder.

### 8.2 Sitemap, robots, and the dead help link

- **`app/sitemap.ts`** (dynamic metadata route, `revalidate = 3600`
  over the 60 s data cache): static routes (`/`, `/stores`, `/help`)
  plus every category landing (`/stores?category=<id>` — there is no
  category page; the filtered store list is where tiles/banners
  already link) and every store slug, each in both locales with
  hreflang alternates. Store slugs cursor-walk `GET /stores` at
  limit 100, bounded at 20 pages (2,000 stores — past pilot scale;
  raise the bound before the catalogue approaches it, a sitemap file
  also caps at 50,000 URLs). No `lastModified`: the API publishes no
  updated-at for stores/categories and stamping "now" would be a lie.
  **API down → static routes only**, never a 500; stale-while-
  revalidate then heals it (observed live, §8.7). Products are not in
  the sitemap: the roadmap asks for store/category pages, and product
  URLs are discoverable from store catalogs; revisit if product SEO
  becomes a goal (it needs a catalogue-wide product read the API does
  not publish).
- **`app/robots.ts`**: `Allow: /`, disallow `/api/`, the 404 rewrite
  target, and login/cart/checkout/orders/account in **both** locales;
  absolute `Sitemap:` line. Content is the pure `buildRobots` /
  `buildSitemapEntries` in `lib/seo.ts`, unit-tested; the app files
  are only the Next seams. Middleware already excluded dotted paths,
  so neither file gets a locale prefix.
- **`/help` built**: the footer has linked there since T8.01 and the
  roadmap inventory lists it, but no task built it — it 404'd. Now a
  real page (ordering / payment incl. COD + delivery code / returns /
  support, dictionary copy both locales, published support number
  from `GET /app/config` when configured, hidden on API failure).
  It is also the sitemap's third static route.

### 8.3 Accessibility pass

- **Drawer focus trap + return focus** (the T8.05 deferral):
  `lib/focus-trap.ts` — Tab/Shift+Tab wrap inside the dialog, escaped
  focus is pulled back in, middle-of-dialog Tab stays native,
  disabled/`tabindex=-1`/hidden controls never enter the cycle.
  Closing returns focus to the opener when it is still mounted. The
  overlay left the tab order (it was a full-screen duplicate close
  button; mouse click still dismisses, keyboard is Esc/close).
  Trap logic is pure/duck-typed and unit-tested with fakes — there is
  still no DOM test environment (§8.5).
- **Focus visible floor**: global `:focus-visible` outline
  (brand-700, >9:1 on cream/white) under every control, so a
  component that forgets its own ring cannot strand keyboard users.
  Skip link already existed; `<main id="main">` is now
  `tabIndex={-1}` so the skip actually moves focus, not just scroll.
- **Toasts**: errors announce through a separate assertive live
  region; info/success stay polite. (An `alert` nested inside a
  polite region announces inconsistently.)
- **Keyboard**: carousel Left/Right/Home/End from anywhere inside it,
  with a screen-reader-only hint (`web.a11y.carouselKeyboard`, both
  locales); auto-advance also pauses while the tab is hidden
  (`shouldAutoAdvance` gained `documentHidden`). Quantity steppers
  (catalog + cart lines) step on ArrowUp/Right and ArrowDown/Left.
  Star rating was already a native radio group (arrow keys free);
  gallery thumbnails now label position (`Photo 2 of 3 of …` instead
  of three identical names); carousel dots gained a 24 px hit area
  around the visual pill (WCAG target size).
- **Contrast** (computed, within the §5.6 palette — usage changed,
  palette colours did not): decorative stars brand-orange
  `#D97A16` (3.11 on white, **2.91 on cream — fail**) → accent-700
  `#9A540E` (5.76 / 5.38); selected/review stars accent-600 (4.31)
  → accent-700, unselected neutral-300 (1.48) → neutral-500 (4.74);
  count badges white-on-accent-600 (4.31, fails AA normal text at
  `text-xs`) → accent-700 background (5.76); placeholders
  neutral-400 (2.52) / neutral-500 → ink-muted `#5A6B5E` (5.68 on
  white); small muted text neutral-500 on cream (4.43 — fail) →
  ink-muted (5.31). Everything else audited already passed (§5.6
  table); disabled controls remain opacity-dimmed (WCAG-exempt, and
  every disabled state also has a text reason beside it).
- **Labels / headings / alt** audited, no structural change needed:
  every input is labelled (explicit `htmlFor`, wrapping label, or
  `aria-label`); heading order is h1 → h2 sections → h3 cards on
  every route (drawer h2 inside the dialog); `alt=""` only where the
  adjacent text already names the image (store logo beside the store
  name, category tile label, banner title, gallery thumbnail button
  label) — decorative by design, not missing.
- **Reduced motion**: global `prefers-reduced-motion` block makes
  transitions/animations near-instant (skeleton pulses, hover zooms);
  the carousel already refused auto-advance and slide transitions.
- **Dark theme**: re-decided light-only for the pilot. A real dark
  theme is a design task, not a contrast fix; `color-scheme: light`
  stays so form controls/scrollbars stay consistent.

### 8.4 Component-test coverage audit

Cart/checkout logic was already well covered (cart 16, checkout 18,
cart components 8 — badge/selection/merge, stepper targets incl.
drained stock, price-change fingerprint, quote freshness, blockers,
idempotency lifecycle, address form). The gaps were exactly this
task's surfaces, now covered: `lib/seo.test.ts` 13 (site-URL
normalisation, alternates, title template en/ne, private noindex,
photo-vs-brand OG, description clamp, sitemap static-fallback +
store/category dedupe + no-private-routes, robots disallows),
`lib/focus-trap.test.ts` 8 (wrap both ways, escaped focus,
middle-Tab native, disabled/hidden filtering, empty dialog),
`components/quality-components.test.ts` 5 (toast live regions,
carousel hint + dot target en/ne, stepper labels, star radio labels

- contrast classes), plus a `documentHidden` case in discovery.
  No existing test weakened; one expectation set extended.

### 8.5 Playwright decision + scripted smoke + manual checklist

**Decision: no Playwright.** It is not in `node_modules`, this task
forbids new dependencies, and adding a browser-automation stack
(plus browser binaries) is a tooling decision for whoever owns CI,
not a quality-task side effect. The roadmap's fallback applies:
scripted HTTP smoke + manual checklist.

- `scripts/smoke-web.mjs` (`pnpm smoke:web`, plain Node like
  `smoke:api`): root 307, home/stores/help metadata + skip link in
  both locales, five private routes noindex, robots disallows,
  sitemap static routes + no private routes (+ the
  `SMOKE_STORE_SLUG` store entry when set), store + product dynamic
  metadata in both locales discovered from the sitemap/store page
  (SKIP with reason when the API is down and the sitemap is
  static-only), unknown-locale/route 404s, brand OG asset + manifest.
  Exit 0 only when nothing failed.
- **Manual checklist** (needs a real browser; run before Phase 8
  exit sign-off and after any drawer/carousel/checkout change):
  1. Phone viewport (~375 px): home, store, product, cart drawer,
     checkout, orders, account — no horizontal scroll, mark-only
     header logo, tap targets comfortable.
  2. Keyboard only: skip link lands on main; drawer traps Tab both
     directions, Esc closes and focus returns to the cart button;
     carousel arrows/Home/End; stepper arrows; star rating arrows;
     focus ring visible everywhere.
  3. Screen reader spot-check (one of NVDA/VoiceOver/TalkBack):
     home landmarks/headings, carousel slide announcements, toast
     announcement, drawer dialog name, quantity live output.
  4. `prefers-reduced-motion`: carousel does not auto-advance, no
     slide/pulse animation.
  5. Nepali locale end-to-end on the phone viewport (the Phase 8
     exit criterion): landing → OTP → COD order → delivered →
     review, digits localised, no English leakage.
  6. Share unfurl: paste a store and a product URL into a chat app;
     title/description/image render (needs the production
     `NEXT_PUBLIC_SITE_URL`).

### 8.6 Lighthouse budget (recorded, tool absent)

No Lighthouse tool is installed and none was added (§8.5 reasoning).
The budget is therefore recorded as first-load JS from the production
build plus local TTFB, to be re-measured with real Lighthouse in
Phase 11 hardening against a deployed origin:

| Route                         | Size       | First load JS |
| ----------------------------- | ---------- | ------------- |
| shared by all                 | —          | 103 kB        |
| `/[locale]` home              | 2.46 kB    | 159 kB        |
| `/[locale]/stores`            | 1.69 kB    | 159 kB        |
| `/[locale]/stores/[slug]`     | 4.11 kB    | 164 kB        |
| product                       | 1.17 kB    | 161 kB        |
| `/[locale]/help`, `/404`      | 167 B      | 106 kB        |
| `/[locale]/login`             | 3.62 kB    | 146 kB        |
| `/[locale]/cart`              | 1.52 kB    | 162 kB        |
| `/[locale]/checkout`          | 5.64 kB    | **175 kB**    |
| confirmation                  | 2.62 kB    | 152 kB        |
| `/[locale]/orders`            | 179 B      | 160 kB        |
| `/[locale]/orders/[id]`       | 10.8 kB    | 171 kB        |
| account (hub → wallet)        | 2.2–5.3 kB | 155–163 kB    |
| `/robots.txt`, `/sitemap.xml` | 130 B      | 103 kB        |
| middleware                    | —          | 34.4 kB       |

**Budget set**: shared ≤ 110 kB, public routes (home/stores/store/
product/help) ≤ 170 kB first load, any route ≤ 180 kB. All routes
are inside budget today; checkout (175 kB) and order detail
(171 kB) are the watch items — the shared 103 kB is mostly the
provider stack (session/cart/notifications/i18n dictionaries) every
page pays for. A route crossing its budget needs a recorded reason
or a split, not a silent bump. Local warm TTFB (`curl
time_starttransfer`, `next start` + seeded API, 3 samples): home
16–21 ms, stores 20–23 ms, store 39–52 ms, help 13–70 ms,
sitemap/robots ~3 ms. These are localhost numbers — they prove no
server-side pathology, not production performance.

### 8.7 Verification (exact)

- Web unit + server-rendered component tests: **22 files, 247
  passed** (was 19/221; +seo 13, focus-trap 8, quality components 5).
  Shared: **8 files, 87 passed** (rebuilt for the new dictionary
  keys); `shared:check-i18n` ok (90 codes). New keys:
  `web.meta.titleTemplate` + 6 `web.meta.*Description`,
  `web.help.*` (11), `web.a11y.carouselKeyboard`,
  `web.product.imageThumbLabel`, both locales (Nepali
  machine-written, unreviewed, as before).
- Web lint (eslint + hardcoded-string gate, 73 tsx files),
  typecheck, root `format:check`: green. `next build` green
  (33 static pages; table §8.6; `/robots.txt` + `/sitemap.xml`
  static metadata routes, sitemap revalidate 1m/expire 1y from the
  data cache).
- Live smoke (API on seeded dev DB + `next start`, final build):
  `SMOKE_STORE_SLUG=fresh-tarkari-dhangadhi pnpm smoke:web` —
  **20 passed, 0 failed, 0 skipped**. Sitemap served **26 entries**
  (3 static + 8 categories + 2 stores, ×2 locales, hreflang
  alternates, no private routes); it was generated static-only
  while the API was down at build time and stale-while-revalidate
  healed it to the full set once the API was up — the fallback
  working as designed, observed rather than assumed. Robots served
  the exact disallow set (§8.2) with the absolute sitemap line.
  Dynamic metadata by curl: store en `Fresh Tarkari Dhangadhi —
E-Tarkari` / ne `फ्रेस तरकारी धनगढी — ई-तरकारी` with localised
  descriptions and self-canonicals; product en `Banana — Fresh
Tarkari Dhangadhi — E-Tarkari` / ne `केरा — फ्रेस तरकारी धनगढी —
ई-तरकारी`, `og:locale` `en_US`/`ne_NP`.
- Limits: no browser in this environment, so the drawer trap,
  carousel/stepper/star keyboard behaviour, toast announcement and
  phone-viewport layout are logic-/markup-tested and on the §8.5
  manual checklist, not click-tested; Lighthouse itself was not run
  (tool absent, §8.6).
- API untouched; no API tests run. No commit, no push (per task);
  HEAD remains `2a2e584`.

---

## 9. Phase exit verification

Roadmap exit (ROADMAP §10): _a new customer can go from landing → OTP →
COD order → delivered status → review, in Nepali, on a phone-sized
viewport._ Verified at `82213e7` (T8.01–T8.08 + brand, §5.6) on
2026-12-14, browser-less: production builds (`next start` + API
`node dist/main.js`, `RUN_JOBS=false`, in-process cache — no Redis in
this environment) against the seeded dev DB, scripted HTTP with a
cookie jar, then the full gate suite. No commit/push in this task.

### 9.1 Exit journey (scripted HTTP, Nepali leg is the exit leg)

One clean run, new customer, `preferredLanguage: 'ne'` throughout.
The orderable store is the T8.05 real-UUID smoke fixture
(`smoke-store-t805`, temporarily reopened/reactivated, closed again
after) because the seeded store's non-versioned ids still 422 on
cart/checkout writes (§5.4 trap, unchanged); the seeded store carries
the discovery/catalog/SSR evidence.

- **Landing en/ne**: `GET /` with `Accept-Language: ne` → 307 `/ne`;
  `/en` + `/ne` 200 with matching `<html lang>` and localised titles
  (नेपाली: `ई-तरकारी — ताजा तरकारी, घरमै डेलिभरी`); `/en/stores` +
  `/ne/stores` SSR carries the seeded Fresh Tarkari card;
  `/[locale]/stores/fresh-tarkari-dhangadhi?q=golbheda` SSR-renders
  the tomato in both locales; `/ne/login` 200
  (`लगइन गर्नुहोस् वा खाता बनाउनुहोस् — ई-तरकारी`); smoke store
  `/ne/stores/smoke-store-t805` 200 with Nepali name in SSR.
- **Discovery**: `GET /stores?latitude=28.687&longitude=80.589` —
  smoke and seeded stores both `serviceable`, fee Rs 30, distance 0;
  catalog `query=golbheda` on the seeded store returns Tomato; smoke
  catalog 1 kg tomato Rs 100, 47–50 units available across runs.
- **OTP signup (web cookie session)**: request 200
  (`resendAfterSeconds` 60, dev OTP seam `123456`, log SMS) → web
  verify 200, `et_at` + `et_csrf` cookies set, **no token in body**,
  profile language `ne`; `GET /me` 200. Returning-customer web login
  (purpose `login`) also 200 in the return leg below.
- **Cart → quote → COD**: add 1 kg (subtotal 100.00) → `GET /me/carts`
  lists it with store summary → address create 201 (default, Dhangadhi
  pin) → quote subtotal 100.00, fee 30.00, total **130.00**,
  `placeable`, no verdicts → place COD **201, order 100081**,
  `pending`, 4-digit delivery code in the placement body only →
  idempotent replay 200, same order, code `null`.
- **Confirmation/orders/account SSR (ne)**: confirmation, orders,
  order detail, cart, checkout, account, notifications, wallet all
  200 with Nepali titles. Orders list `status=pending` contains the
  order; detail 200 (`amountDue` 130.00) with weak ETag, then
  `If-None-Match` → **304**; tracking 200 (rider `null`
  pre-assignment) with ETag → **304**. That is the ADR 0022 polling
  contract the detail page consumes (§6.2).
- **Notifications/wallet/favorites**: unread 1 after placement, inbox
  first row `orderPlaced` titled `अर्डर प्राप्त भयो` (Nepali snapshot
  for a Nepali profile); wallet `0.00`; favorite PUT 200 and listed.
- **Delivered walk — API transitions only, no SQL this time** (the
  §6.5 leg was SQL; exit improves on it): seeded owner has no
  password (Phase 2 seed rule), so console password reset via dev OTP
  (204) → console login 200 (separate cookie jar) → accept 200 →
  preparing 200 → ready refused **409 `ORDER_ITEMS_UNWEIGHED`** until
  weigh 1 kg PATCH 200 → ready 200 `ready_for_pickup`. Rider Two
  (mobile OTP bearer; Rider One was busy on a prior assignment) →
  online 200 (KYC approved, pin set) → available-orders contains the
  order → claim 201 → customer tracking shows `rider_assigned` with
  rider first name/vehicle/rating and live pin → picked-up 200 →
  verify-code with the placement code 200 → delivered 200
  (`paymentStatus: paid`). Customer detail: `delivered`,
  `amountDue` 0.00, history
  `pending>accepted>preparing>ready_for_pickup>rider_assigned>picked_up>delivered`.
- **Review + return**: review 201 (store 5, rider 5, Nepali comment),
  duplicate **409 `REVIEW_ALREADY_EXISTS`**, listed in `GET
/me/reviews`. Return 0.5 kg `poor_quality`/`refund` **201
  `requested`**, listed in `GET /me/returns` (first attempt with
  reason `quality` correctly 422'd — enum is `poor_quality`; script
  bug, not product). Unread notifications 7 by delivery, templates
  `orderPlaced, orderAccepted, orderPreparing, orderReady,
riderAssigned, orderPickedUp, orderDelivered`.
- **Committed smokes**: `SMOKE_STORE_SLUG=fresh-tarkari-dhangadhi
pnpm smoke:web` **20 passed, 0 failed, 0 skipped**;
  `pnpm smoke:api` with the authenticated leg (login purpose, dev
  OTP) **16 passed, 0 failed, 1 skipped** (cart read skipped: seed
  store id is not an RFC 4122 UUID — the §5.4 trap, named by the
  smoke itself).
- Residue: orders 100077–100080 from script iterations before the
  clean run (pending/preparing/ready) plus delivered 100081, its
  review/return, and the new customers remain in the dev DB —
  append-only history; the smoke store/product were closed/
  deactivated again, then `db:verify` (§9.2) rebuilt the dev DB from
  seed anyway, so none of it survives. The per-IP 120/min rate limit
  was hit twice by repeated script runs (429 with `Retry-After`) —
  the limiter working, waited out, not a bug. Booting the API with
  `.env.example` verbatim 500s OTP requests (example `REDIS_URL`
  points at a Redis that is not running here; unset it for the
  in-process store — empty string is refused at boot). Recorded so
  the next smoke does not rediscover it.

### 9.2 Full gates (exact)

- Root lint + typecheck **forced uncached** (turbo `--force`, 11
  tasks): green, incl. web hardcoded-string gate (73 tsx files).
  Root `format:check`: green.
- Web tests **22 files, 247 passed**; web production build green
  (checkout 175 kB, order detail 171 kB, shared 103 kB — inside the
  §8.6 budget).
- Shared **8 files, 87 passed**; `shared:check-i18n` ok (90 error
  codes, en+ne); `openapi:check` + `check:api-types` ok
  (**176 paths / 227 operations**).
- API unit (`vitest run src`): **160 files, 1794 passed, 19 skipped**
  (1813 total).
- API e2e serial on a **fresh** `etarkari_test` (dropped +
  recreated, schema only): **65 files, 1588 passed**. Serial is the
  authoritative gate (parallel-timeout precedent, §2.6); no parallel
  run was used as evidence.
- `db:verify`: green — 20 migrations, seed, **370 SQL checks across
  19 suites**, hardening 49, concurrency 13. Note it rebuilds the
  dev DB from scratch (its documented behaviour): the journey
  evidence above is from the pre-verify seeded DB, and the dev DB
  left behind is a fresh seed.
- No product bug found; no code changed. This section is the only
  file change.

### 9.3 What HTTP cannot prove — exit caveat

Proven above: every server-side leg of the exit journey in Nepali,
plus SSR HTML/titles/metadata in both locales and the ETag polling
contract. **Not proven here, still owed before sign-off**: the
phone-sized viewport itself and all interaction — drawer focus trap,
carousel/stepper/star keyboard behaviour, geolocation prompt,
placement→confirmation in-memory code handoff, polling cadence in a
live tab, screen-reader announcements, reduced motion, share unfurl.
That is exactly the §8.5 manual checklist (item 5 is this exit
journey on a ~375 px viewport in Nepali); it needs a real browser,
which this environment does not have, and Lighthouse remains
unrun (§8.6 budget stands). Nepali copy is still machine-written and
unreviewed (T11.08). Phase 8 is therefore **exit-verified as far as
browser-less verification can go**; the manual checklist is the
remaining sign-off step, not a code gap found by this pass.
