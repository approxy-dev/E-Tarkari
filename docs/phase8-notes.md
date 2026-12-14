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
