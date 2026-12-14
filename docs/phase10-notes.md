# Phase 10 notes — Mobile customer + rider

Recorded task by task as Phase 10 lands, in the style of
[`phase9-notes.md`](./phase9-notes.md): decisions where the roadmap was
silent, traps found by checking the running system, and exact
verification counts. Spec: [`ROADMAP.md`](./ROADMAP.md) §12.

Date: 2026-12-14
Branch: `main`
Base commit: `6559614` (Phase 9 exit)

---

## 1. T10.01 — App foundation

Navigation (expo-router groups per role), i18n, typed client + token
storage + refresh-on-401, config gate (maintenance/force-update),
error-code rendering, brand icon/splash. No API change: the Phase 2
mobile auth (`POST /auth/otp/request|verify`, `POST /auth/refresh`,
`POST /auth/logout`) and `GET /app/config` already carry everything.
Cold start → splash → config gate → language pick (first run) → OTP
login → role group; an expired access token refreshes transparently.

### 1.1 Dependency inventory and the secure-store gap (read first)

Installed for `apps/mobile` (package.json, verified against
node_modules): `expo ~58.1.3`, `expo-router ~58.1.0`,
`expo-constants`, `expo-linking`, `expo-splash-screen`,
`expo-status-bar`, `react-native 0.88.2`, gesture-handler, reanimated,
safe-area-context, screens, react-native-web; dev: vitest, typescript.
**Not installed: `expo-secure-store`, `@react-native-async-storage/
async-storage`, `expo-notifications`, `expo-location`, maps, image
picker** — the native deps ROADMAP §12 says are "added per task".
`pnpm install/add` fails in this environment (filesystem EPERM on
lockfile chown) and was not attempted.

Tokens therefore sit behind the `TokenStore` interface
(`apps/mobile/src/lib/token-store.ts`) with the only honest backing
available today: **memory**. Nothing secret is written to disk; a cold
start lands on login. Plaintext AsyncStorage/localStorage for tokens
was explicitly not faked. **Gap for T11.01/CI (or whoever can run
install): add `expo-secure-store` (SDK 58 line, `~58.0.x` — resolve
exact with `npx expo install expo-secure-store`), implement
`TokenStore` over it in that one file, flip `createTokenStore()`.**
The language preference (not a secret) persists in localStorage on
web and is process-lifetime on native until then; the same package
(or AsyncStorage, if added for T10.09's catalog cache) fixes that.
Later tasks will hit the same wall for notifications (T10.02),
location (T10.03/T10.07) and image picker (T10.04/T10.06) — each
records its package the same way rather than faking the capability.

### 1.2 Decisions where the roadmap was silent

- **App version bumped `0.1.0` → `1.0.0`.** The seeded
  `minAppVersion` is `1.0.0` on both platforms, so the Phase 0
  version would have force-updated itself on first launch — the
  gate working as designed against a placeholder version.
- **Gate order: maintenance > force-update > proceed; config fetch
  failure is its own retry state.** Never a white screen, and never
  silently proceeding offline past a maintenance/force-update the
  app failed to hear about. Version compare is numeric per segment
  (`1.10.0 > 1.9.9`); a malformed server minimum never gates, a
  malformed app version always updates.
- **Refresh-on-401 is the console's T9.09 coordinator adapted to
  bearer tokens** (`src/lib/session-refresh.ts`): single-flight
  (concurrent 401s share one rotation — presenting the single-use
  refresh token twice would trip reuse detection and revoke the
  family), one replay with the fresh `Authorization` header, auth
  endpoints excluded, transient refresh failure keeps the session,
  only a definitive 401 refusal (`REFRESH_INVALID`/`REFRESH_REUSED`/
  `ACCOUNT_UNAVAILABLE`) logs out, with a session-expired notice on
  the login screen. Unlike the console, `GET /me` is refresh-eligible
  (no cookie bootstrap probe to protect).
- **Role groups `(auth)` / `(customer)` / `(rider)` with a pure
  guard decision** (`src/lib/routing.ts`) applied in the root layout
  from expo-router segments, so deep links/back-stack cannot park a
  user in the wrong group. Staff roles (admin/store) holding a mobile
  session land on an honest `unsupported` screen with logout — this
  app is customer+rider only. Customer/rider homes are honest shells
  naming the task that fills them (T10.03 / T10.06), not fake UI.
- **Login is wired now, device registration is not.** The acceptance
  path (cold start → gate → login → role split) needs a real OTP
  screen; push registration stays T10.02. Signup carries the
  customer/rider role choice; login's role comes from the account.
- **Strings in the shared dictionaries under `mobile.*`** (21 keys,
  en+ne), reusing `common.*`/`auth.*`/`web.auth.*` where they exist,
  so `shared:check-i18n` covers mobile too. Nepali is machine-written
  and unreviewed (T11.08). System fonts only (Devanagari-safe); no
  font package installed.
- **`EXPO_PUBLIC_API_URL` is the API origin**, same normalization as
  web/admin (trailing `/api/v1` stripped — the Phase 0 `.env.example`
  and `app.json` `extra.apiUrl` spelled it with the suffix and would
  have doubled the prefix). Dev default `http://localhost:4000`;
  physical device needs the dev machine's LAN IP, Android emulator
  `10.0.2.2` (documented in `.env.example`).
- **Brand assets derived from the mark-only app icon**: exterior
  white flood-filled to cream `#FAF7F0` so icon/splash/adaptive
  surfaces blend, resized to `assets/icon.png` + `adaptive-icon.png`
  (1024, ~122 kB each), `splash-icon.png` (512), `favicon.png` (196).
  `userInterfaceStyle: light` (brand cream; no dark theme designed),
  tablet support off (Phase 10 exit is phone-only).

### 1.3 Verification (2026-12-14, no emulator/device available)

- Mobile unit tests: **30 passed** (`src/lib/foundation.test.ts` —
  version compare, config-gate decision incl. maintenance-over-update
  and per-platform minimum, role routing, refresh coordinator
  single-flight/latch/transient/orphan, bearer fetch replay/logout/
  excluded endpoints, error-code rendering en+ne, base-URL
  normalization, token store round-trip). First mobile tests in the
  repo; vitest was already a devDependency.
- Shared tests **87 passed** (dictionary change); `shared:check-i18n`
  ok (90 error codes en+ne).
- Repo-wide `pnpm lint` **6/6 tasks**, `pnpm typecheck` **6/6 tasks**
  (mobile lint script widened to `eslint app src`).
- `expo config --type public` validates (version 1.0.0, icon/splash/
  adaptive/favicon wired); `expo export --platform web` bundles all
  routes (`login`, customer/rider `index`, `unsupported`, `_layout`).
  Native (Android/iOS) bundle not attempted — no device/emulator.
- HTTP smoke of the exact calls the app makes, fresh phones, dev API
  on :4000: **13/13** — config gate payload (maintenance false,
  min 1.0.0, defaultLanguage ne), customer signup OTP → role
  customer + pair (expiresIn 900), `GET /me` bearer, invalid access
  → 401 `UNAUTHORIZED`, refresh rotation, rotated access works,
  rider signup → role rider, rider refresh rotation, logout 204,
  refresh after logout → 401, wrong OTP → 401 `OTP_INVALID`, reuse
  of rotated-away refresh → 401 `REFRESH_REUSED`.
- Not verified: on-device rendering, splash/icon appearance,
  secure-store persistence (gap above), maintenance/force-update
  screens against a live flipped setting (decision logic unit-tested;
  flipping platform settings on the shared dev API was not done).

---

## 2. T10.02 — Auth + device registration

OTP signup/login completed from the T10.01 shell; push registration
via `PUT /me/devices` behind a provider interface, because the
notifications package is not installed (below). No API change: the
Phase 2 endpoints (`POST /auth/otp/request|verify`,
`PUT|DELETE /me/devices`, `POST /auth/logout` with `pushToken`)
already carry everything, exactly as T2.16 designed them.

### 2.1 Dependency gap: exact packages/config for T11.01 (read first)

`expo-notifications` and `expo-device` are **not installed** and
`pnpm install/add` remains forbidden here (EPERM, §1.1). Versions
below are from the installed SDK's own
`expo/bundledNativeModules.json`, not guessed:

- **`expo-notifications` `~58.1.11`** — the provider implementation
  (`apps/mobile/src/lib/expo-push-provider.ts`) is already written
  against it and activates unchanged when the package lands (see
  guarded-require note below).
- **`expo-device` `~58.0.5`** — for `Device.isDevice`
  (simulator/emulator detection). `Constants.isDevice` no longer
  exists in SDK 58. Until it lands the provider is constructed
  with `isDevice: null` (unknown) and a simulator token failure
  surfaces as `provider-error` instead of `not-a-device`.
- (From §1.1, now with exact versions: `expo-secure-store`
  `~58.0.4`, `@react-native-async-storage/async-storage` `2.2.0`.)

Config that must land **with** the package (adding the plugin
entry before the package exists breaks `expo config`, so it is
recorded here, not in `app.json`):

- `app.json` `plugins`: add `"expo-notifications"` (optionally
  `{ "icon": "./assets/icon.png", "color": "#0B5D2E", "mode":
"production" }`). The plugin adds the Android
  `POST_NOTIFICATIONS` permission and the iOS
  `aps-environment` entitlement.
- `app.json` `extra.eas.projectId`: set by `eas init` (T11.06).
  `getExpoPushTokenAsync` requires it; the app reads it via
  `easProjectId()` (`Constants.easConfig` or `extra.eas`) and
  reports `no-project-id` until then — never a guessed id.
- Push credentials (EAS): FCM `google-services.json` for Android,
  APNs key for iOS. And server-side, the Phase 7 push provider is
  still a fail-loud stub: registering device rows does not deliver
  anything until a real Expo/FCM sender + credentials exist.

**Guarded require, verified:** the provider loads the module with
`require('expo-notifications')` inside try/catch. Metro treats a
require in a try block as an optional dependency: `expo export
--platform web` bundles successfully today, and the bundled Metro
runtime throws `Requiring unknown module … [unknown optional
import]` for the missing package, which the catch turns into
`unavailable / module-missing`. So the real registration code path
(permission check/request, Android `default` channel at MAX
importance, `getExpoPushTokenAsync({ projectId })`, rotation
listener) is in the bundle and activates when the package lands;
today every flow degrades silently and **no token is ever
invented** — the coordinator only calls `PUT /me/devices` with a
provider-issued token, and the unavailable/denied unit tests
assert zero registrar calls.

### 2.2 Decisions where the roadmap was silent

- **Permission timing is a state machine, not a call site
  convention** (`src/lib/push.ts`): triggers are typed
  `'first-order' | 'first-assignment' | 'settings'` — there is no
  install/login trigger to call by mistake. `requestPushPermission`
  on the app provider is the hook T10.04 (first order) and T10.07
  (first assignment) call; the home-shell notifications row is the
  settings path. Denial is final for automatic triggers; only an
  explicit settings tap re-asks. On login, registration syncs
  **only if permission was already granted** (`currentToken` never
  prompts).
- **Logout ordering:** `DELETE /me/devices` first, while the
  access token is still valid; then `POST /auth/logout` carrying
  `{ refreshToken, pushToken }` as a second chance (the API
  unregisters owner-only there — also the fallback for stacks that
  strip DELETE bodies); then the local session ends. A failed
  unregister never blocks logout (`performSignOut`, unit-tested).
  Session _expiry_ cannot unregister (no valid token); the row is
  reassigned on the next login or pruned server-side (20-device
  cap) — recorded, not hidden.
- **Dedupe keyed by user + token + platform.** Repeat syncs are
  no-ops; a different user signing in on a shared phone
  re-registers so the API reassigns the row. Rotation registers
  the new token first, then best-effort deletes the old row.
  Registrar failures are silent and retried on next sync; tokens
  are never logged.
- **`PUT /me/devices` accepts only `{ pushToken, platform }`**
  (strict schema, T2.16) — app version/locale cannot ride there.
  They travel truthfully in the verify body's `deviceInfo`
  (`"android · E-Tarkari 1.0.0 · ne"`, from `Platform.OS` /
  Expo config / active locale). Platform mapping is exactly the
  API enum `ios|android|web`; anything else registers nothing.
  Web reports `unsupported-platform` (no service worker/VAPID
  setup) even though the API enum has `web`.
- **Existing-account signup semantics are the API's, surfaced
  honestly.** A signup code for an existing phone is never sent
  (identical request body; verify answers `OTP_INVALID` — no
  `PHONE_TAKEN`/role leak). If the account appears between request
  and verify, the API logs into it with its existing role; the app
  compares against the chosen role and the home shell shows
  `mobile.existingAccountNotice` once instead of silently landing
  a would-be rider in the customer home.
- **Validation mirrors the API** (`src/lib/auth-flow.ts`): any
  Nepali mobile spelling, **Devanagari digits converted
  client-side** for phone and code (the API speaks ASCII; the web
  store does the same — T10.01's shell rejected Devanagari phone
  input and stripped Devanagari code digits). The normalized
  E.164 phone is what travels. Signup name 2–100 trimmed with
  inline errors, checked before a code is requested so a shape
  error never burns a code. `OTP_INVALID` clears the code and,
  after repeat failures, shows a hint — the API deliberately does
  not distinguish wrong/expired/exhausted/never-sent, so neither
  does the app. `RATE_LIMITED`/`OTP_LOCKED` retry-after extends
  the resend countdown; `ACCOUNT_SUSPENDED` returns to the phone
  step. Role choice exists only on signup.
- **Cold start → login, with honest copy** (`mobile.coldStartNote`)
  while tokens are memory-only (§1.1); remove the note when
  secure store lands. Session restore (when it exists) also syncs
  device registration.
- **Profile basics on both home shells:** name, masked phone as
  the API returns it, role, notifications state (on / deferred
  explainer / denied-with-settings-guidance / unavailable in this
  build), language toggle, version, logout. 13 new `mobile.*`
  keys, en+ne, Nepali machine-written (T11.08).

### 2.3 Verification (2026-12-14, no emulator/device available)

- Mobile unit tests: **64 passed** (30 foundation + 34 new in
  `src/lib/auth-push.test.ts` — phone spellings incl. Devanagari,
  code sanitizing, name rules, login-flow reducer, error-action
  mapping, sign-out ordering/failure tolerance, permission state
  machine, token shape, coordinator login-sync/dedupe/user-switch/
  deferred-ask/rotation/logout/unavailable-never-registers/retry
  with fakes, Expo provider against a fake module incl.
  module-missing loader, no-project-id, simulator, web, malformed
  token).
- Shared tests **87 passed**; `shared:check-i18n` ok (90 error
  codes en+ne).
- Repo-wide `pnpm lint` **6/6 tasks**, `pnpm typecheck` **6/6
  tasks**; prettier clean on changed files.
- `expo config --type public` validates; `expo export --platform
web` bundles all routes with the guarded require (stub-throw
  verified in the bundle, §2.1). Native bundle not attempted.
- HTTP smoke of the exact calls the app makes, fresh phones, dev
  API on :4000, clearly-marked test push tokens, device rows
  asserted in the DB (DELETE is always 204 by design): **30/30** —
  config gate; customer signup (wrong OTP 401, short-name 422
  before code consumed, same code then succeeds, masked phone);
  `PUT /me/devices` 200 without token echo + DB row, idempotent
  re-PUT (1 row), bad platform/whitespace token 422, unauth 401;
  DELETE 204 + row gone; app logout sequence (unregister →
  logout with pushToken → row gone, refresh 401, access 401);
  existing-account signup (identical request body, verify
  `OTP_INVALID`); login returns existing customer role; rider
  signup + iOS device row + logout-with-pushToken unregister +
  refresh 401; shared-phone token reassignment to the customer.
- Not verified: on-device permission prompt and real Expo token
  issuance (package absent), push delivery (server provider stub,
  no credentials), native rendering/bundle.

---

## 3. T10.03 — Customer discovery

Location permission + manual pin, home (banners, categories,
nearby stores), store list/search, store catalog/search, product
detail, favorites — same ranking/states as web T8.03/T8.04 (API
order rendered verbatim; serviceable buckets then distance with a
pin, rating order without). No API change: `GET /banners`,
`GET /categories`, `GET /stores` (pin/query/category/cursor),
`GET /stores/by-id/{id}`, `GET /stores/{id}/catalog`,
`GET /products/{id}`, `GET /offers/{id}`, favorites CRUD and the
cart writes already carry everything.

### 3.1 Dependency gap: expo-location (read first)

`expo-location` is **not installed** and `pnpm install/add`
remains forbidden here (EPERM, §1.1). Exact version from the
installed SDK's `expo/bundledNativeModules.json`:
**`expo-location` `~58.0.24`**. The provider implementation
(`apps/mobile/src/lib/expo-location-provider.ts`) is already
written against it behind the `LocationProvider` interface
(`src/lib/location.ts`) with the same guarded-`require` pattern
as push (§2.1): permission status/request, services-enabled
check, one Balanced-accuracy fix raced against a 10 s timeout,
judged against Nepal bounds. It activates unchanged when the
package lands; today it reports `unavailable / module-missing`,
the picker says so honestly (`mobile.gpsUnavailable`), and **no
coordinates are ever invented** — the manual pin flow is primary.

Config that must land **with** the package (adding the plugin
entry before the package exists breaks `expo config`):

- `app.json` `plugins`: add `"expo-location"` (optionally
  `{ "locationAlwaysAndWhenInUsePermission": false,
"locationWhenInUsePermission": "Allow E-Tarkari to use your
location to show stores that deliver to you." }` — foreground
  only for discovery; T10.07 rider streaming revisits background).
  Android `ACCESS_FINE/COARSE_LOCATION` are already declared in
  `app.json`; the plugin adds the iOS usage-description strings.
- AsyncStorage (`2.2.0`, §2.1) for pin persistence on native:
  today the pin persists in web localStorage and is
  process-lifetime on native (same interim as language, §1.1).
  The pin is not a secret; precise coordinates are never logged
  or printed back in the UI.

### 3.2 Decisions where the roadmap was silent

- **Manual pin is a first-class flow, not a fallback apology:**
  the admin console's twelve city presets (T9.02, same
  coordinates and `console.store.cities.*` labels, Dhangadhi
  first as the pilot area) plus typed coordinates with
  Devanagari-digit conversion and strict decimal shape
  (`0x1c`/`1e2` refused), validated against the API's Nepal box
  before they can be sent. GPS permission is asked only from
  the picker's explicit tap, never on launch. Browsing never
  requires a pin.
- **Navigation:** `(customer)` is a stack over tabs — home /
  stores (search) / favorites / account (profile shell stays
  until T10.05) — with store, product, offer and location
  pushed above. Category tiles and banner `category` links land
  on the store list filtered to that category (no cross-store
  catalog endpoint exists; catalog is per-store, as on web).
  Banner `offer` links get a real offer screen
  (`GET /offers/{id}`) rather than a dead tap; external links
  are https-only via Linking, malformed targets are not links
  (web's `bannerRoute` contract, unit-tested).
- **Favorites are products only.** The API has no store-favorite
  endpoint, so store cards carry no heart — recorded here
  rather than faked locally. Hearts are optimistic with
  rollback and a double-tap guard, shared app-wide via the
  customer provider so catalog/detail/favorites agree.
- **Add-to-cart is real, checkout is not yet.** Cards add the
  selected variant's minimum quantity; product detail has the
  full min/max/step stepper (BigInt milli-unit arithmetic,
  decimal strings end to end, same grid rules as web). Counts
  seed from `GET /me/carts` and update from each add's
  whole-cart envelope — the badge (account tab + per-store
  note) is never guessed, and copy says checkout arrives in
  T10.04 while items stay saved. This makes the acceptance
  ("seeded store orderable") true at the API level today.
- **States everywhere, classified like admin T9.09:**
  loading / empty (filtered vs unfiltered vs near-pin copy) /
  error+retry with network failures reading as
  `common.networkError`; home sections fail independently;
  pull-to-refresh on every list; cursor pagination that
  restarts when pin/query/category changes (a cursor is a
  position in one ordering). Images are RN `Image` with a
  brand-initial placeholder on missing/failed URLs; relative
  API image URLs are absolutized, unsafe schemes refused.
- **Strings:** 17 new `mobile.*` keys en+ne (Nepali
  machine-written, T11.08); everything else reuses `web.*` /
  `common.*` / `units.*` / `console.store.cities.*` so mobile
  and web say the same thing. `mobile.customerHomeBody` now
  describes the account placeholder honestly.

### 3.3 Verification (2026-12-14, no emulator/device available)

- Mobile unit tests: **93 passed** (64 prior + 29 new in
  `src/lib/discovery.test.ts` — presets/manual-pin validation
  incl. Devanagari and bounds, stored-pin re-validation, GPS
  provider against a fake module incl. module-missing, denial,
  services-off, timeout, provider-error; banner routing per
  type incl. javascript:/http refusal; image URL rules; store
  query/card meta incl. serviceability verdicts and distance
  formatting en+ne; category flatten/find, catalog
  signature/grouping; stock/price/MRP/offer display; stepper
  grid/caps and half-up line totals; favorites reducer
  optimistic/rollback/double-tap; cart line totals).
- Shared tests **87 passed**; `shared:check-i18n` ok (90 error
  codes en+ne); shared rebuilt for the new keys.
- Repo-wide `pnpm lint` **6/6 tasks**, `pnpm typecheck` **6/6
  tasks**; prettier clean on changed files.
- `expo config --type public` validates; `expo export
--platform web` bundles all 17 routes (tabs, store/product/
  offer/location, login, rider, unsupported) with the guarded
  `expo-location` require. Native bundle not attempted.
- HTTP smoke of the exact calls the app makes, fresh phone, dev
  API on :4000: **29/29** — config gate; banner list (empty in
  dev seed; carousel hides); category tree; nearby at the
  Dhangadhi preset pin returns the seeded store serviceable +
  open with priced fee, and a real-UUID fixture store ranked
  beside it; far pin (Kathmandu) returns no Dhangadhi stores;
  outside-Nepal pin 422; store search + detail; seeded catalog
  browsable; fixture catalog/search/category-filter/product
  detail; signup; favorites unauth 401, empty → add →
  idempotent re-add → list once → remove 204 → empty;
  add-to-cart at minimum quantity with decimal-string subtotal,
  `GET /me/cart` line present, `GET /me/carts` badge seed.
- **Seed trap rediscovered and worked around, not hidden:**
  the seeded demo ids (`00000000-…-0000-…`) are not versioned
  UUIDs, so cart writes against the seeded store 422 on
  `format_uuid` (phase8-notes §5.4) — the seeded store is
  browsable/favoritable but not orderable. The smoke therefore
  cloned it into a real-UUID fixture store (same pin, tiers,
  tomato + variant + opening stock; slug `t1003-smoke-*`,
  remains in the dev DB as a fixture like earlier phases') and
  ordered from that. Fixing seed ids remains a seed-data change
  for whoever next reseeds. Acceptance "seeded store orderable
  from emulator location" is thus proxied, not literally met:
  no emulator exists here, GPS package absent, and the seed id
  trap blocks the literal store — all three recorded.
- Not verified: on-device GPS permission/fix, native
  rendering/bundle, banner carousel against a live banner
  (none seeded; routing logic unit-tested), image rendering
  against uploaded media (none in dev seed).

---

## 4. T10.04 — Customer cart/checkout/orders

Cart (per-store, steppers, warnings), address picker with inline
create/edit, server quote with offer code, COD/wallet checkout
with idempotency, confirmation with the one-time delivery code,
orders list/detail/tracking with ETag polling, cancel, reorder,
review, and return request with photo picker — the mobile
counterpart of web T8.05/T8.06, same rules. No API change:
`listCarts`, cart item PATCH/DELETE, `clearCart`, addresses CRUD,
`quoteCheckout`, `placeOrder` (Idempotency-Key), `getWallet`,
`listOrders`, `getOrder`/`getOrderTracking` (ETag/304),
`cancelOrder`, `reorderOrder`, `createReview`, `createReturn`,
returns/reviews lists and the upload grant flow already carry
everything. After the first placed order the checkout screen
calls `requestPushPermission('first-order')` (T10.02 hook).

### 4.1 Dependency gap: expo-image-picker (read first)

`expo-image-picker` is **not installed** and `pnpm install/add`
remains forbidden here (EPERM, §1.1). Exact version from the
installed SDK's `expo/bundledNativeModules.json`:
**`expo-image-picker` `~58.0.10`** (camera capture rides the same
package; no separate `expo-camera` needed for the return flow).
The provider implementation
(`apps/mobile/src/lib/expo-photo-picker.ts`) is already written
against it behind the `PhotoPicker` interface
(`src/lib/photo-picker.ts`) with the same guarded-`require`
pattern as push/location: media-library and camera permission
requests inside the pick calls only, multi-select capped at the
remaining slots, full quality (the grant judges exact bytes).
It activates unchanged when the package lands; today it reports
`unavailable / module-missing`, the return form says so honestly
(`mobile.returnPhotosUnavailable`), and **a return can still be
sent without photos**, which the API allows (`photoUploadIds`
optional). No photo is ever invented. The upload flow itself
(grant → PUT bytes → confirm, bearer only when the target is the
API itself, never on a presigned URL) is implemented and
unit-tested against fakes, and smoke-verified end to end.

Config that must land **with** the package (adding the plugin
entry before the package exists breaks `expo config`, so it is
recorded here, not in `app.json`):

- `app.json` `plugins`: add `"expo-image-picker"` with
  `{ "photosPermission": "Allow E-Tarkari to access your photos
so you can attach evidence to a return request.",
"cameraPermission": "Allow E-Tarkari to use the camera so you
can photograph items for a return request." }` — permissions
  scoped to the return flow: they are requested only from the
  return form's explicit add/take-photo taps, never at launch or
  login (roadmap note for T10.04).
- Android `CAMERA` / `READ_MEDIA_IMAGES` permissions come from
  the plugin; do not hand-add broader storage permissions.
- `expo-crypto` `~58.0.9` is also absent: idempotency keys use
  the platform CSPRNG when present (`crypto.randomUUID` /
  `getRandomValues`) with a Math.random v4 fallback
  (`randomUuid` in `src/lib/checkout.ts`). The key only needs
  per-attempt uniqueness (the API scopes keys to the customer);
  adopt `expo-crypto` with the other packages if desired.
- AsyncStorage (`2.2.0`, §2.1) for checkout-attempt persistence
  on native: today the attempt lives in the customer provider
  (survives screen remounts, double-taps and retries) and mirrors
  to web sessionStorage. A process kill mid-checkout on native
  loses the key, so a re-place after relaunch could double-order
  if the first placement actually landed — the same interim as
  the pin/language (§1.1/§3.1), closed by the same package.
  T10.09's persisted draft should carry the attempt with it.

### 4.2 Decisions where the roadmap was silent

- **Navigation:** cart and orders become tabs (home / stores /
  favorites / cart / orders / account; the badge moves from
  account to cart), with checkout, confirmation and order detail
  pushed above. Store/product screens replace the T10.03
  "checkout arrives later" note with a view-cart button;
  `mobile.cartSavedNote` is removed and `mobile.customerHomeBody`
  no longer promises saved items.
- **Carts live in the customer provider** (web's cart-provider
  shape): seeded from `listCarts`, merged from each mutation's
  whole-cart envelope, refetched when an envelope names an
  unknown store. Cart tab and checkout therefore always agree,
  and the badge is derived, never guessed. Price-change
  acknowledgements are in-memory by fingerprint, as on web.
- **Delivery code shown once, honestly.** The placement 201's
  code is handed to confirmation in provider memory only (never
  persisted, never logged, cleared on leaving confirmation) and
  rendered large with a save-it warning. The API never returns
  it again (only its HMAC is stored — checked against
  `OrderDetail`), so confirmation without the handoff (replay
  `deliveryCode: null`, refresh, deep link) and active order
  detail both say it cannot be shown again, with a support call
  button when a support phone is configured.
- **eSewa/Khalti disabled with explanation**, never selectable:
  placement answers 501 `NOT_IMPLEMENTED` until T11.05
  (smoke-verified). COD honours `codEnabled`; wallet shows the
  live balance and the exact shortfall against the fresh quote.
- **Scheduled delivery is not offered on mobile yet** — no
  date-time picker package is installed, and a typed datetime
  would be a worse trap than ASAP-only. The API's
  `scheduledFor` is simply not sent; orders still display a
  schedule when one exists (e.g. placed on web). Recorded here
  rather than faked; revisit with the picker package or T10.09.
- **Tracking privacy rendered as exposed:** rider card (first
  name, vehicle, rating) and pin only while `rider_assigned` /
  `picked_up`, live/stale honesty, ETA range or its absence,
  external Google Maps links for rider/store/delivery pins
  (roadmap: external link, no in-app navigation). Polling is
  web's ADR 0022 shape: ETag revalidation on detail + tracking,
  10s with a rider moving / 20s earlier, backoff with
  Retry-After floor, paused while backgrounded (`AppState`),
  immediate poll on foreground, terminal orders never poll.
- **Review is rating + text only** — `CreateReviewBody` has no
  photo field (checked), so none is offered. Returns mirror the
  API: eligibility from deliveredAt + frozen window/policy/prior
  claims (rejected/cancelled free quantity), resolution admitted
  per frozen policy, quantities judged in BigInt milli-units
  with Devanagari input accepted.
- **Address create/edit is checkout-scoped and minimal** (full
  address book is T10.05): label, recipient, address text,
  optional landmark/tole/municipality/district/ward, make-default,
  and a required pin from the chosen delivery location, a city
  preset, or typed coordinates — never invented. Validation
  mirrors the API (Nepal box, phone normalization, ward 1–35).
- **Strings:** 16 new `mobile.*` keys en+ne (Nepali
  machine-written, T11.08); everything else reuses
  `web.cart/checkout/orders`, `order.*`, `common.*` and
  `errors.<CODE>` (quote verdicts render from the error
  dictionary) so mobile and web say the same thing.

### 4.3 Verification (2026-12-14, no emulator/device available)

- Mobile unit tests: **139 passed** (93 prior + 46 new in
  `src/lib/checkout-orders.test.ts` — cart list/merge/badge,
  stepper grid incl. drained stock and below-minimum, warning
  precedence, price-change fingerprint/re-ask, money
  covers/shortfall, quote freshness/display rows/free-delivery
  and minimum gaps, place blockers incl. COD-off/wallet-exact,
  idempotency lifecycle (fingerprint, reuse, re-mint on change,
  rotate on conflict, stored-attempt parsing, key shape),
  address form incl. Devanagari ward, order list/query/merge,
  timeline projection/repeats/terminal, poll cadence/backoff/
  Retry-After/background pause, cancel/review/return validation
  incl. eligibility windows and photo judging, upload-target
  session split, photo-picker seam against a fake module incl.
  module-missing/denied/cancelled, upload grant flow against
  fakes incl. presigned-no-auth).
- Shared tests **87 passed**; `shared:check-i18n` ok (90 error
  codes en+ne); shared rebuilt for the new keys.
- Repo-wide `pnpm lint` **6/6 tasks**, `pnpm typecheck` **6/6
  tasks**; prettier clean on changed files.
- `expo config --type public` validates; `expo export
--platform web` bundles all routes (tabs incl. cart/orders,
  checkout, confirmation, order detail) with the guarded
  `expo-image-picker` require. Native bundle not attempted.
- HTTP smoke of the exact calls the app makes, fresh customer
  phone, dev API on :4000, store/rider legs via API:
  **67/67** — fixture store (T10.03 real-UUID clone; seeded ids
  still not orderable) catalog; signup; empty carts/addresses,
  wallet 0.00; add 1 kg (100.00) → step 1.5 kg (150.00); address
  create/edit at the store pin; quote 150 + 30 = **180.00**
  placeable, bad-offer verdict `COUPON_INVALID`, clean re-quote;
  eSewa placement **501**; COD place **201 total = quote** with
  code present, replay **200** same order code null, same key +
  different order **409**; cart converted; list/detail (no code
  field, amountDue 180.00), ETag → **304** on detail and
  tracking, rider null pre-assignment; second order 80.00 →
  cancel with reason → reorder 1 line → clear; store leg via
  console session (fresh owner registered, fixture ownership
  pointed at them for the leg and restored — mobile OTP auth is
  customer/rider only): accept → preparing → weigh 1.4 kg →
  customer total **170.00** → ready; rider leg (seeded approved
  rider): online → claim **201** → tracking rider card (no
  phone) → location ping → pin live + ETA → picked up → wrong
  code **422** → correct code → delivered, COD collected
  **170.00**; customer delivered (due 0.00, paid-by-cod 170.00,
  rider null again); review **201**, duplicate **409**; return
  photo grant → PUT → confirm → return **201 amount 50.00**
  (140 × 0.5/1.4) with photo; wallet leg (marked ledger fixture
  credit 500.00 — top-ups are 501 until T11.05): quote 80.00 →
  wallet place paid → balance **420.00** → cancel queues 80.00
  refund. Smoke orders/returns/reviews remain in the dev DB
  (append-only history), as in earlier phases.
- Not verified: on-device rendering/native bundle, real photo
  picking (package absent), push prompt after first order
  (package absent; hook wired and state machine unit-tested in
  T10.02), background/foreground polling on a real device
  (decision logic unit-tested; ETag behaviour smoke-verified).

---

## 5. T10.05 — Customer account

Profile, addresses, wallet/ledger, notifications inbox + push
deep links — the mobile counterpart of web T8.07, same rules.
No API change: `getProfile`/`updateProfile`/`deleteAccount`,
addresses CRUD, `getWallet` (keyset ledger), `initiateWalletTopup`
(501 stub), notifications list/unread-count/mark-read/mark-all
and `reportOrderIssue` already carry everything. The account
tab is now the hub (profile summary, nav rows with the live
unread badge, settings, logout); profile/addresses/wallet/inbox
are pushed above the tabs.

### 5.1 Decisions where the roadmap was silent

- **Account deletion is customer self-service** — checked, not
  assumed: `DELETE /me` anonymises, scrubs addresses, removes
  device tokens and revokes every session, answering 409
  `ACCOUNT_HAS_ACTIVE_ORDERS` while an order is in progress. The
  danger zone mirrors web (consequences, acknowledge checkbox,
  local session dropped with no logout call). No support-contact
  workaround was needed; support is the settings row below.
- **Phone masked read-only even though `GET /me` returns it
  full** (web's rule): the account screen is the screenshot
  surface, and nothing needs the digits. `applyProfile` also
  keeps only the masked form in the stored session user.
- **Deep-link routing is one pure decision**
  (`notificationRoute`, `src/lib/account.ts`) shared by the
  inbox tap and the push tap. Known wallet types
  (refund/payout) land on the wallet even though a refund
  payload carries its order id (the ledger row links back);
  known order/return types land on order detail; unknown types
  and push payloads route from the `data` ids alone — order
  first (an order event also carries its store), then
  refund/payout entity → wallet, product, offer, store. Every
  id is UUID-checked and every href is built in the decision,
  so payload data can never mint a path; anything unusable is
  the safe home fallback (the inbox then only marks the row
  read instead of yanking the customer home). Riders land on
  rider home until T10.07/T10.08 give them offer/earnings
  screens.
- **Push payloads carry no type.** The Phase 7 dispatcher sends
  `data` (allowlisted ids) only — no `templateKey` — so the
  push half of the decision is data-driven by necessity, and
  the inbox half adds the type. Recorded because it is the
  kind of asymmetry a future "just switch on type" would break.
- **Push-tap handling rides the existing guarded seam.**
  `subscribeNotificationTaps` (expo-push-provider.ts) wires
  `addNotificationResponseReceivedListener` plus the cold-start
  `getLastNotificationResponseAsync`, parses the response
  defensively (`parsePushTap`), and dedupes the overlap by
  notification identifier (`NotificationTapGate`) so the launch
  tap cannot push the order screen twice. The root layout holds
  the tap until the config gate passes and a session sits in
  its correct role group — a cold start lands on login while
  tokens are memory-only (§1.1), and the destination applies
  after sign-in. Navigation is `router.navigate`, so a second
  tap for the same order pops back to the open detail. With
  `expo-notifications` absent the subscription is a no-op and
  no tap is invented; it activates unchanged when the package
  lands (§2.1 config still applies).
- **Unread badge state lives in the customer provider** (web's
  notifications-provider shape): account-tab badge + hub row +
  inbox share one count; marking read adjusts it immediately;
  refresh on mount, 60 s poll while foregrounded, and return to
  foreground; failures keep the last known count.
- **Inbox grouping is Nepal calendar days** (Today / Yesterday
  / Earlier, UTC+5:45 arithmetic, API order preserved inside
  groups). Title/body re-render in the current locale from
  `templateKey + params`, snapshot fallback (web's rule).
  Tapping a row marks it read on open, then navigates.
- **Wallet top-up disabled with explanation**, never
  submittable: amount field, eSewa/Khalti options and button
  all disabled coming-soon (initiation is 501 until T11.05,
  smoke-verified for both methods, balance untouched). The
  amount judgement (Rs 10–100,000, Devanagari digits) is pinned
  in pure logic for the enabled form later. Ledger rows show
  reason label, signed decimal-string amount, balance-after and
  a view-order link when the entry names an order.
- **Addresses reuse T10.04 wholesale**: the checkout
  `AddressForm` + `judgeAddressForm` (pin from delivery
  location, city preset or typed coordinates; Nepal box;
  Devanagari ward/phone), list merging/sorting and the 10-cap
  from web's account logic. Deleting or un-defaulting refetches
  (server-side promotion is never guessed).
- **Settings rows**: notifications permission state + enable
  via the T10.02 `requestPushPermission('settings')` hook;
  language switch (immediate + saved to profile best-effort, a
  failed save keeps the local switch and says so); app version;
  support phone from `GET /app/config` `supportPhone` with a
  tel: link, or honest copy when none is configured (the dev
  seed configures none). **No terms/privacy rows**: no such
  URLs exist in app config, the API config, or the web store —
  checked; none invented. If T11 adds legal pages, the rows
  belong here with config-carried URLs. Report-issue is
  order-scoped (`POST /me/orders/{id}/report-issue`); it was
  not in the mobile app yet, so T10.05 adds the report panel to
  order detail (category + description, deduplicated answer
  quotes the original reference). There is no general
  support-ticket endpoint, so the settings support row is the
  phone/report path, recorded rather than faked.
- **Strings:** 11 new `mobile.*` keys en+ne (settings, support
  unavailable, grouping, ledger credit/debit, top-up method,
  open/address-added); everything else reuses `web.account.*` /
  `web.help.*` / `common.*` so mobile and web say the same
  thing. `mobile.customerHomeBody` no longer promises a later
  update. Nepali machine-written (T11.08).

### 5.2 Verification (2026-12-14, no emulator/device available)

- Mobile unit tests: **169 passed** (139 prior + 30 new in
  `src/lib/account.test.ts` — profile judgement incl.
  changed-fields-only/email-clear/masking, address upsert/
  default-demotion/cap + T10.04 form-validation reuse incl.
  Devanagari pin/ward, wallet ledger direction/sign formatting
  en+ne/page merge, top-up amount rules + 501 recognition,
  notification re-render/snapshot fallback, badge/unread
  arithmetic, Nepal-day grouping, the full deep-link routing
  table (order types, wallet types overriding order id, push
  data-only routing, unknown-type and malformed-id fallback,
  rider home, inbox templateKey/type), push-response parsing,
  tap-gate dedupe, and the guarded response seam against a fake
  module incl. absent module, cold-start+listener dedupe,
  missing response surface, throwing cold-start lookup,
  report-description bounds).
- Shared tests **87 passed**; `shared:check-i18n` ok (90 error
  codes en+ne); shared rebuilt for the new keys.
- Repo-wide `pnpm lint` **6/6 tasks**, `pnpm typecheck` **6/6
  tasks**; prettier clean on changed files.
- `expo config --type public` validates; `expo export
--platform web` bundles all routes incl. profile, addresses,
  wallet and notifications, with the guarded
  `expo-notifications` require. Native bundle not attempted.
- HTTP smoke of the exact calls the app makes, fresh customer,
  dev API on :4000: **55/55** — signup (masked auth phone);
  profile get (full phone, masked by the app), patch
  name/email/language, email clear + re-set, short-name/bad-
  email 422, email-taken 409; addresses empty → first auto-
  default + E.164 recipient, second non-default, default-first
  list, make-default (exactly one), edit, outside-Nepal 422,
  delete default → promotion; wallet empty 0.00, eSewa + Khalti
  top-up **501** with balance untouched, marked fixture credits
  (500.00 adjustment + 25.50 store_credit) → ledger keyset walk
  at limit=1 exact (25.50/balanceAfter 525.50 → 500.00/500.00,
  cursor ends); notifications seeded by order lifecycle against
  the T10.03 fixture store: unread 0 → COD order 130.00 →
  unread 1, inbox `orderPlaced` with payload
  `data.orderId` = the order (the routing acceptance), unread
  filter, mark-read → 0, idempotent re-mark, unknown id 404;
  second order + cancel → unread 2, inbox paging newest-first
  exact, mark-all `markedRead=2` then 0; report-issue 201 with
  reference; delete blocked **409** with the active order,
  cancel, delete **204**, profile 401 after, rejoin with the
  same phone as a new account. Smoke orders/notifications
  remain in the dev DB (append-only history); the smoke
  customer was deleted by the flow itself.
- Acceptance proxy: push tap → order detail is unit-tested
  end to end except the OS delivery (routing decision +
  response parsing + seam dedupe), the inbox tap navigates the
  same decision, and the scripted payload assertion proves
  `data.orderId` names the placed order. A real push tap needs
  the package + credentials (§2.1/T11.05).
- Not verified: on-device rendering/native bundle, real push
  delivery/tap (package absent, server provider stub), badge
  polling on a real device (decision logic unit-tested; counts
  smoke-verified).

---

## 6. T10.06 — Rider onboarding/KYC

Rider navigation (stack over home / earnings / account tabs, the
onboarding/edit screen pushed above), the onboarding gate, the
form, private document capture/upload, KYC status states and the
online toggle. No API change: `getMyRiderProfile`,
`onboardRider`, `updateMyRiderProfile`, `attachRiderDocument`,
the upload grant flow, `goRiderOnline`/`goRiderOffline` and
`recordRiderLocation` already carry everything (phase6-notes
§1–§3). Pure logic in `src/lib/rider.ts`, upload flow in
`src/lib/rider-document-upload.ts`, profile state + polling in
`src/lib/rider-provider.tsx`, screens in
`src/components/rider-ui.tsx` + `app/(rider)/`.

### 6.1 Decisions where the roadmap was silent

- **There is no submit-for-review endpoint, and no payout
  account in onboarding — checked, not assumed.** `POST
/me/rider` creates the profile already `pending`; documents
  attach afterwards, and editing identity/vehicle/licence
  fields or replacing a document on a non-pending profile
  returns KYC to `pending` and forces offline (the resubmission
  path). The rider-visible "submit" is create/patch + attach
  the required documents. Payout method/account has no field
  on `CreateRiderBody`/`UpdateRiderBody`: the account reference
  is collected per payout request (T6.08), encrypted and
  answered masked only, so the earnings placeholder (T10.08)
  says when it will be asked instead of the onboarding form
  inventing a field the API would refuse.
- **Required documents are the admin rule, mirrored:**
  `nid_front` + `license` present and not rejected
  (admin-riders.rules.ts); `nid_back`, `vehicle_registration`
  and `selfie` are optional, and a required document still
  `pending` does not block approval. The checklist shows all
  five types with required/optional and per-document status;
  the gate splits pending into documents-incomplete (rider's
  move) vs pending-review (reviewer's).
- **Gate on the home tab:** not onboarded → onboarding form;
  pending → status + checklist; rejected → reason + fix/
  resubmit; expired → licence-renewal copy + fix; approved →
  online toggle. Pending profiles poll every 20 s foregrounded
  (reads allow 120/min) plus manual/pull refresh, so an admin
  decision lands without a tap. The earnings tab is an honest
  T10.08 placeholder (commission terms from the profile are
  real; no invented figures); the account tab mirrors the
  customer hub (masked phone, profile/vehicle + documents nav,
  notifications/language/support/version, logout). The T10.01
  home shell is deleted — both role groups have real homes now.
- **Validation mirrors the API exactly** (`rider.ts`):
  citizenship/licence canonicalisation (uppercase, separators
  stripped, 5–30 ASCII alphanumerics, typed 5–40), vehicle
  canonicalisation (Unicode letters kept for Devanagari
  plates, 2–30), address 1–500, home pin inside the Nepal box,
  licence expiry a real `YYYY-MM-DD` strictly after Kathmandu
  today and ≤20 years out. Devanagari digits convert
  client-side everywhere numbers are typed (identity, licence
  expiry, vehicle, coordinates). Bicycle riders get the frame-
  number copy up front, and `VEHICLE_NUMBER_TAKEN` (likewise
  citizenship/licence conflicts) lands under its own field —
  the UNIQUE-column trap is surfaced, never worked around with
  a shared placeholder.
- **Numbers are entry-only.** The edit form prefills everything
  the API returns and leaves identity numbers blank beside
  their masked current value (blank = keep; re-entering counts
  as a change, the API no-ops a same-value resend). Submitted
  values are cleared from state on save; summaries show masked
  forms with localised digits. Changed-fields-only PATCH, with
  the KYC-reset warning shown before an identity/vehicle/
  licence edit on a non-pending profile. Nothing logs identity
  numbers, account references, document URLs or coordinates.
- **Documents are staged, then uploaded:** pick (library or
  camera, permission only from the explicit tap) → staged card
  with remove → grant (`rider_document`, private, ≤10 MiB,
  JPEG/PNG/WebP; PDF admitted by the grant but the image
  picker cannot yield one) → PUT bytes (bearer only to the API
  origin, never on a presigned URL) → confirm → attach, with
  per-stage progress labels. Replace is pick-new-then-upload;
  there is no detach endpoint, so an attached document can
  only be replaced — removal exists for the staged pick, which
  is the honest boundary. Signed URLs are an admin surface;
  the rider app never receives, persists or shows one.
  `expo-image-picker` is still absent (§4.1 config unchanged),
  so in this build capture reports unavailable with the
  required-documents explanation beside it; the profile still
  reaches pending and the upload flow is unit- and
  smoke-verified end to end.
- **Approval unlocks the toggle; the toggle makes the real
  call.** Only approved + un-lapsed + non-busy may go online
  (busy refuses both flips; offline is never KYC-gated).
  Going online is one tap → one GPS fix via the location seam
  → `goRiderOnline` with the pin; when GPS is
  unavailable/denied (package absent today, §3.1) the rider
  explicitly chooses their current area (city preset or typed
  coordinates) and the copy says live streaming arrives in
  T10.07 and to stay in the chosen area — coordinates are
  never invented. `LOCATION_REQUIRED` reopens the manual pin,
  `KYC_REQUIRED`/`RIDER_BUSY` refresh the profile so the gate
  re-renders from server truth.
- **Strings:** 110 new `mobile.*` keys en+ne (Nepali
  machine-written, T11.08), reusing `console.admin.kyc.*`
  (doc types/statuses, vehicle types, masked labels),
  `rider.goOnline/goOffline`, `web.location.*` and `common.*`
  so rider, console and web say the same thing.
  `mobile.riderHomeBody` no longer promises a later update.

### 6.2 Verification (2026-12-14, no emulator/device available)

- Mobile unit tests: **199 passed** (169 prior + 30 new in
  `src/lib/rider.test.ts` — identity/vehicle canonicalisation
  incl. Devanagari digits and plates, masking display en+ne,
  licence-expiry format/calendar/future/20-year bounds and
  Kathmandu date, create-form body + every-field errors +
  bicycle frame rule, edit changed-fields-only/blank-keeps/
  no-change/KYC-reset flag/pin pair, document checklist vs the
  admin approval rule + grant judgement, status gate +
  polling decision, availability unlock/busy/offline-always/
  merge/online body, conflict + server-field mapping, upload
  grant→PUT→confirm→attach stages with session-on-API-target
  and presigned-no-auth, rider strings en+ne).
- Shared tests **87 passed**; `shared:check-i18n` ok (90 error
  codes en+ne); shared rebuilt for the new keys.
- Repo-wide `pnpm lint` **6/6 tasks**, `pnpm typecheck` **6/6
  tasks**; prettier clean on changed files.
- `expo config --type public` validates; `expo export
--platform web` bundles all routes incl. rider tabs +
  onboarding, with the guarded image-picker/location requires.
  Native bundle not attempted.
- HTTP smoke of the exact calls the app makes plus the admin
  console calls, fresh riders, dev API on :4000, fixture PNG
  document bytes through the grant PUT: **47/47** — config;
  rider signup (masked phone); profile 404 before onboarding;
  past-expiry 422 with field; onboard 201 pending/offline
  (bicycle frame number) with masked identity and full numbers
  absent from the answer; second onboard 409; online-while-
  pending 403 `KYC_REQUIRED`; second rider's duplicate frame
  409 `VEHICLE_NUMBER_TAKEN`; `nid_front`/`license`/`selfie`
  grant→PUT→confirm→attach; pending with required documents
  complete; `create-admin` CLI admin → enrollment-required
  login → TOTP enroll → session+CSRF; KYC queue masked with
  no missing required; detail signed URL fetched and bytes
  matched the fixture (URL never printed); admin approve →
  rider approved and still offline; online without pin 422
  `LOCATION_REQUIRED`; online with pin 200 (the acceptance:
  approval unlocks the toggle), idempotent re-online, ping,
  offline; rejected path (second rider onboard + documents →
  reject-without-reason 422 → reject with reason → rider sees
  reason → online 403 → PATCH fix resubmits to pending with
  reason cleared → licence replace → approve → online →
  offline); approved identity edit resets to pending/offline
  → re-approve; address-only edit keeps approval. Two earlier
  attempts hit the global 120/min IP limit from back-to-back
  runs; the recorded run is the clean one. Smoke riders/admin
  and documents remain in the dev DB, as in earlier phases.
- Not verified: on-device rendering/native bundle, real
  document capture (package absent; staged/upload logic
  unit-tested, server flow smoke-verified), GPS fix for the
  online toggle (package absent; manual-pin path is primary),
  background/foreground polling on a real device (decision
  logic unit-tested).

---

## 7. T10.07 — Rider operations

Online/offline with location streaming, the assignment offer
with expiry countdown, the claimable-deliveries list, the
current delivery (pickup → code → delivered, drop and
failed-delivery exits) and today's summary on the rider home.
No API change: `listRiderAssignments`, accept/reject,
`listRiderAvailableOrders`, claim, `getRiderCurrentOrder`,
pickup/verify-code/delivered/drop/failed,
`recordRiderLocation`, `getMyRiderBalance` and
`listMyRiderEarnings` already carry everything (phase6-notes
§3–§6, §8). Pure logic in `src/lib/rider-ops.ts`, polling +
streamer + actions in `src/lib/rider-ops-provider.tsx`
(mounted inside the rider group so streaming survives tab
switches), screens in `src/components/rider-ops-ui.tsx` on the
home tab under the availability toggle.

### 7.1 Decisions where the roadmap was silent

- **Countdown judged on the server clock via the HTTP `Date`
  header.** Offers live 30 s from the DB clock and the payload
  carries no server-time field, so the offers read goes through
  `requestWithMeta` and the header offset (sub-second accurate)
  judges `expiresAt` — a skewed phone clock can neither stretch
  nor shrink an offer. The card ticks at 500 ms, shows ceil
  seconds in large type with a timer role + polite live region,
  and at the lapse instant the provider re-reads offers + the
  pull list and says the offer expired: recovery to the
  available list is timed, not left to the next poll. A new
  offer vibrates (React Native core `Vibration`, no dependency)
  and announces itself; there is no sound dependency to fake.
  Push permission is asked after the first assignment is
  secured (accept/claim), never against the countdown (T10.02).
- **Streamer pacing mirrors T6.03, battery-conscious.** GPS
  fixes (location seam, only when permission was already
  granted or granted at the online tap — never prompted from a
  background effect) are judged by a pure throttle: movement
  pings at most every 15 s online / 10 s busy and only after
  50 m / 25 m, a heartbeat at least every 60 s online (dispatch
  freshness is 5 min) / 30 s busy (customer tracking), only the
  latest fix ever queued, failures backing off 5 s → 60 s with
  Retry-After as a floor. The manual-pin path re-pings the
  rider's chosen area on the heartbeat with an explicit
  update-area control; a stale GPS pin is never re-sent as if
  fresh — sharing shows paused and offers the manual area
  instead. Streaming pauses offline and in the background;
  **background location needs the `expo-location` task API**
  (`startLocationUpdatesAsync` + `expo-task-manager`, neither
  installed, §3.1 config unchanged) — recorded as the gap
  rather than faked, and the sharing indicator says sharing
  runs while online/on a delivery with the app open. A
  cold start already online/busy adopts GPS only if permission
  is already granted, else asks for the current area (the
  profile pin is the home pin and is never pinged as current).
- **Polling sized to the buckets.** Offers every 5 s while
  online (the 120/min bucket's designed cadence), pull list
  and current delivery every 15 s, foreground-only with
  immediate re-read on return, failure backoff to 60 s,
  Retry-After floors, single-flight per surface. Offers/pull
  poll only while `online` (the endpoints refuse busy/offline
  distinctly — polling them would manufacture errors); the
  current delivery also polls offline when one is in hand, and
  one read at approved mount finds a forced-offline delivery.
  A current order vanishing without our own deliver/drop (store
  confirmed the failed delivery, admin cancel) surfaces a
  notice and re-reads profile + today.
- **Privacy and money render exactly as exposed.** Offer/pull
  cards show store, distances, fee estimate, total, payment
  method and item count — no customer fields exist in those
  payloads. Current delivery shows first name only, phone
  masked until pickup then full with a call button, external
  Maps links for store and drop pins, items with fulfilled
  quantities, `codAmountToCollect` verbatim (prepaid says
  collect nothing). Completion shows the server's
  `codCollectedAmount` and `riderFee` exact. Primary actions
  are ≥56 dp for the riding context.
- **Code entry never persists.** Devanagari digits convert,
  only exactly four digits may submit (a malformed code never
  spends an attempt), the field clears on every outcome, and
  lockout/attempts/rate-limit map to door-side copy
  (`attemptsRemaining` shown, locked state offers the
  failed-delivery exit). Drop (before pickup) and
  failed-delivery (after pickup) reasons are canned choices in
  the rider's language plus free text — the stored text is the
  label tapped, like order cancellation; drop reason optional,
  failure reason required, both judged to the API's 1–500.
  A reported failure keeps the delivery screen in
  waiting-for-store state with report update, and code/deliver
  stay available if the customer appears.
- **Today's summary is real, not a placeholder.** The balance
  read's server-judged `codToday` (orders + cash collected)
  plus the newest earnings page summed in integer paisa on the
  Kathmandu calendar (deliveries + earnings today); a full page
  of today's rows flags the figures as a floor. History,
  COD-outstanding and payouts remain T10.08. Claim conflicts
  map distinctly: taken (list refreshes), previously-dropped
  (never re-claimable, support can reassign), out-of-range,
  stale-location (update area), gate errors re-read the
  profile. 101 new `mobile.*` keys en+ne (Nepali
  machine-written, T11.08), reusing `rider.*`, `order.*`,
  `console.orders.paymentMethod.*` and `units.*`; the manual
  online-pin hint no longer promises streaming later.

### 7.2 Verification (2026-12-14, no emulator/device available)

- Mobile unit tests: **221 passed** (199 prior + 22 new in
  `src/lib/rider-ops.test.ts` — server-offset countdown
  incl. skewed phone clocks, live-offer filtering and recovery
  instant, poll cadence/backoff/Retry-After and per-status
  polling, streamer first-fix/interval+distance throttle/
  heartbeat/latest-only queue/manual re-ping vs stale-GPS
  silence/failure backoff, delivery stage + surface priority,
  code sanitize/judge and lockout mapping, claim/offer
  conflict mapping, reason judgement, today summary across the
  Kathmandu midnight in paisa, rider-ops strings en+ne).
- Shared tests **87 passed**; `shared:check-i18n` ok (90 error
  codes en+ne); shared rebuilt for the new keys.
- Repo-wide `pnpm lint` **6/6 tasks**, `pnpm typecheck` **6/6
  tasks**; prettier clean on changed files.
- `expo config --type public` validates; `expo export
--platform web` bundles all routes. Native bundle not
  attempted.
- HTTP smoke of the exact calls the app makes, fresh phones,
  dev API on :4000, fixture store cloned in the DB (seeded ids
  still not versioned UUIDs), store/customer legs via API and
  console session, admin leg via `create-admin` CLI + TOTP
  enrollment: **51/51** — owner register; rider signup,
  onboard pending, `nid_front`/`license` grant→PUT→confirm→
  attach; admin login → TOTP enroll → KYC approve; customer
  signup + address; rider online at manual pin, streamer ping
  with throttle fields; order1 COD placed → store accept/
  preparing/weigh/ready → offer created in the ready
  transaction (30 s TTL, fee/distances, no customer phone/
  address, `Date` header present, offered order excluded from
  pull list) → accept → busy → current masked/first-name/COD
  exact/no code leak → verify-before-pickup 409 → pickup
  unmasks → deliver-unverified 409 → wrong code 422
  (attemptsRemaining 9, then 8) → verify → delivered with COD
  collected exact + fee + back online → current 404 →
  `codToday` exact (1 order, order total) and earnings page at
  the completion fee; order2 ready → offer → **real 30 s expiry**
  → offers list empty → order recoverable in available list →
  claim 201 → drop with reason → excluded for the dropper →
  reclaim 409 `previously_dropped`; order3 offer → accept →
  pickup → drop-after-pickup 409 → failed report (stays
  picked_up, reason attached) → store confirm → current 404 →
  online, totalDeliveries 1; offline → available list 409
  `RIDER_OFFLINE`. Two earlier attempts hit the global
  120/min IP limit from back-to-back runs; the recorded run is
  the clean one. Smoke store/orders/rider/admin remain in the
  dev DB, as in earlier phases.
- Not verified: on-device rendering/native bundle, real GPS
  streaming and background location (package absent; throttle
  logic unit-tested, ping call smoke-verified, manual-pin
  re-ping is the primary path), vibration/announce on a device,
  push prompt after first assignment (package absent; hook
  wired, T10.02 state machine unit-tested).

---

## 8. T10.08 — Rider money

The earnings tab is real: balance card, COD cash-to-hand-in
guidance, payout request, earnings history grouped by Kathmandu
day, and payout/remittance history with expandable bundled
deliveries. No API change: `getMyRiderBalance`,
`listMyRiderEarnings`, `requestMyRiderPayout`,
`listMyRiderPayouts` and `getMyRiderPayout` already carry
everything (phase6-notes §8). Pure logic in
`src/lib/rider-money.ts`, screens in
`src/components/rider-money-ui.tsx` on the earnings tab.

### 8.1 Decisions where the roadmap was silent

- **The payout amount is never the client's, and there is no
  minimum — checked, not assumed.** A request bundles every
  unpaid, unbundled earning (`create_rider_payout`); the form
  therefore shows the bundle as the amount with method +
  account entry only, no amount field and no invented threshold
  (T6.08 deliberately has none). Eligibility is pre-judged from
  the balance read exactly as `judgePayoutRequest` judges it:
  bundle = `earningsUnpaid − openPayoutAmount` (unpaid counts
  bundled earnings until paid; an open payout's amount is its
  bundle), and the bundle fits the available balance exactly
  when no COD cash is held — so any cash held blocks with the
  remit-first explanation naming the amount, an empty bundle
  beside an open payout says the earnings are already being
  processed (the API names that refusal `nothing_to_pay_out`;
  the pre-flight distinguishes it, the refusal mapping renders
  the server's reason and amounts either way), and new earnings
  beside an open payout stay requestable — there is no
  one-pending rule to enforce. The server remains authoritative:
  refusals render from the 422 params and re-read the balance.
- **Figures render verbatim, sign is never colour alone.** Net
  payable carries its sign plus a label that flips with it
  ("Net payable to you" / "Net balance — cash to hand in") and
  an explanation of the negative case; paisa always shown,
  Devanagari digits in Nepali. BigInt-paisa arithmetic is
  display cross-checks (net = unpaid − COD outstanding,
  available = net − open) and the eligibility pre-flight only —
  no balance is recomputed to act on. Status/method/type labels
  reuse the console's `console.admin.payouts.*` words (same
  lifecycle: `requested|processing|paid|rejected|cancelled` —
  there is no rider-facing `approved`/`failed` payout state);
  the rider explanation per status is new `mobile.*` copy, and
  remittance rows read as cash handed in (absolute amount,
  operations-recorded note), not as negative payouts.
- **Account reference is entry-only, like KYC numbers.** Masked
  input (`secureTextEntry` with a show/hide toggle) judged
  exactly as `CreateRiderPayoutBodySchema` (rails require 6–100
  account-shape chars, cash refuses one, Devanagari digits
  convert), shown masked (`****1234`, the API's own mask) on
  the confirm summary, cleared from state on success, never
  persisted or logged. The idempotency key follows the checkout
  attempt lifecycle (T10.04): one key per method+account
  fingerprint, reused across network retries so a retry replays
  (200) instead of double-requesting, rotated on
  `IDEMPOTENCY_CONFLICT`, cleared on success. The fingerprint
  contains the account reference and lives only in component
  state for the attempt.
- **COD guidance invents no location.** No remit endpoint,
  location or hours exist in the API/config, so the card states
  the outstanding amount, that operations record the hand-in
  (partial hand-ins allowed), that this screen updates once
  recorded, and that payouts open after the full amount is
  handed in — plus server-judged today/recent-days collection.
  Pull-to-refresh re-reads balance + both histories so an
  admin-recorded remittance or payout decision lands here.
  Money needs a rider profile but no KYC approval (T6.08: a
  lapsed rider must still reach their money), so the only gate
  is onboarding, with a route into it; each section loads and
  fails independently. 84 new `mobile.riderMoney*` keys en+ne
  (Nepali machine-written, T11.08); the placeholder earnings
  copy and the home today-hint now describe the real tab.

### 8.2 Verification (2026-12-14, no emulator/device available)

- Mobile unit tests: **242 passed** (221 prior + 21 new in
  `src/lib/rider-money.test.ts` — sign classification and the
  balance cross-check, exact-money formatting en+ne, payout
  eligibility mirroring `judgePayoutRequest` incl. a-paisa-held
  blocking and new-earnings-beside-open-payout, account-ref
  validation mirroring the schema incl. Devanagari digits and
  cash refusal, masking, attempt-key lifecycle, refusal mapping
  from server params, Kathmandu-day earnings grouping with
  shown-row totals, page merge, status tones and en+ne string
  resolution). One transient collect failure under parallel
  export load; clean 242/242 on both re-runs.
- Shared tests **87 passed**; `shared:check-i18n` ok (90 error
  codes en+ne); shared rebuilt for the new keys.
- Repo-wide `pnpm lint` **6/6 tasks**, `pnpm typecheck` **6/6
  tasks**; prettier clean on changed files.
- `expo config --type public` validates; `expo export
--platform web` bundles all routes incl. `earnings`. Native
  bundle not attempted.
- HTTP smoke of the exact calls the app makes, fresh phones,
  dev API on :4000, fixture store cloned in the DB, store leg
  via console session, admin leg via `create-admin` CLI + TOTP
  enrollment: **80/80** — admin CLI/login/enroll/confirm;
  rider signup, money read 404 before onboarding, onboard
  pending, `nid_front`/`license` grant→PUT→confirm→attach,
  admin KYC approve, zero balance, nothing-to-pay-out refusal;
  order1 COD 130.00 (100 + 30 fee) placed → store accept/
  preparing/weigh/ready → offer accept → pickup → code →
  delivered COD 130.00, rider fee exactly 30.00 (100%
  commission, no bonus) → balance exact (unpaid 30.00, COD
  held 130.00, net/available −100.00, codToday 130.00/1),
  earnings row exact with breakdown summing to total, cash+
  account and short-account 422s, payout refused
  `cod_cash_held` with exact params; over-remittance 422,
  admin partial remit 50.00 (negative paid row) → outstanding
  80.00, still refused, remainder 80.00 → net/available 30.00;
  eSewa payout 201 amount 30.00 masked `****4567`, replay 200
  same payout, same-key-different-account 409, second request
  refused with bundle 0.00/open 30.00 named, open-payout
  balance exact, history payout + 2 remittances, detail bundled
  earning exact; admin queue masked → process paid with
  reference → double-process 409 → rider history paid exact,
  earning flipped paid, balance paid-out 30.00; order2 COD
  delivered (fee 30.00 again) → remit 130.00 → cash payout
  requested (no masked account) → admin reject with reason →
  rider sees reason, earnings released unpaid → re-request →
  process paid → final balance exact (collected/remitted
  260.00, outstanding 0.00, paid out 60.00), history 3 payouts
  - 3 remittances, earnings keyset walk 1+1, rider offline.
    Smoke rider/customer/store-owner/admin remain in the dev DB,
    as in earlier phases; the fixture store owner was restored
    to the previous smoke owner after a crashed first attempt
    (ready requires the weigh step) left it repointed.
- Not verified: on-device rendering/native bundle, masked-input
  behaviour on a real keyboard, push notification on payout
  decision (server provider stub, §2.1).

---

## 9. T10.09 — Offline / resilience

Cached catalog/cart, queued cart mutations and rider location
points, offline banners, and queue-and-confirm checkout whose
idempotency key persists with the draft — an airplane-mode
checkout attempt cannot create a duplicate on reconnect. No API
change: cart mutations, checkout quote/place (semantic
idempotency replay) and the location ping already carry
everything. Pure logic in `src/lib/offline.ts`, wiring in
`connectivity-provider.tsx` / `customer-provider.tsx` /
`rider-ops-provider.tsx`, banner in
`src/components/offline-banner.tsx`.

### 9.1 Dependency gaps: NetInfo + AsyncStorage (read first)

Neither `@react-native-community/netinfo` nor
`@react-native-async-storage/async-storage` is installed and
`pnpm install/add` remains forbidden here (EPERM, §1.1). Exact
versions from the installed SDK's `expo/bundledNativeModules.json`:
**NetInfo `12.0.1`**, **AsyncStorage `2.2.0`** (the latter already
recorded in §2.1). Both real implementations are written behind
guarded `require` seams (`loadNetInfoModule`,
`loadAsyncStorageModule` — same optional-dependency pattern as
push/location, stub-throw verified in the web bundle) and
activate unchanged when the packages land; neither needs an
`app.json` plugin entry (autolinked native modules, no config
plugin). Until then, honestly:

- **Connectivity is inferred** from request outcomes (the API
  fetch seam reports answered vs transport-failed on a bus) plus
  the web `online`/`offline` events, which are real today.
- **Persistence is web localStorage, process-lifetime on
  native**: read-cache snapshot, cart queue and checkout draft
  survive a web reload but not a native cold start. The
  in-process state still covers the acceptance path (offline tap
  → reconnect → confirm in one session); a native kill mid-draft
  loses the draft, never duplicates an order.

### 9.2 Decisions where the roadmap was silent

- **Hysteresis, both directions.** One transport failure is
  `suspect` (no banner, no queueing behaviour change); two
  consecutive declare `offline` (banner + queueing). Any answered
  request — even a 500 — proves the link and clears to `online`.
  A platform source declaring offline is believed at once; its
  "back online" only reaches `suspect` until a probe
  (`GET /app/config`, banner retry + foreground return) or a real
  request succeeds, and one failure from there re-declares
  offline. The banner (`common.offline` + retry, polite live
  region, ≥48dp) mounts above both role stacks and never blocks
  cached browsing.
- **Read cache is allowlisted, bounded and secret-refusing.**
  Home banners/categories/stores, store, unfiltered catalog
  first page, product, favorites first page and the cart list
  are stale-while-revalidate (saved copy renders first, a failed
  refresh keeps it, screens show the saved-data note); 60
  entries / ~512 kB LRU, 24 h maximum age. Wallet, orders,
  addresses, rider money, KYC and anything signed are never
  cached, and a payload carrying secret-shaped fields
  (`deliveryCode`, tokens, `signedUrl`, identity numbers) is
  refused even under an allowed key. Cart/favorite mutations
  invalidate their entries; sign-out/session-end/user-switch
  wipes cache + queue + draft so a shared phone leaks nothing.
- **Cart mutations queue only when provably safe.** While
  declared offline, adds/updates/removes/clears queue in order
  (coalesced: latest quantity wins, remove drops queued updates,
  clear drops that store's queued adds) and replay on reconnect;
  server refusals drop only that mutation and surface as a
  conflict count in the cart tab, later intent still applies,
  and the refreshed cart carries stock/price warnings. An add
  attempted online whose answer is lost is **not** queued (add
  increments server-side; replay could double the line) — it
  errors and the cart resyncs. Queued adds record the base line
  quantity and replay reconciles first: if the line already
  reached base + quantity, a previous replay landed and its
  answer was lost, so the add is skipped. Absolute mutations
  (update/remove/clear) may queue on a lost answer. The queue
  clears on logout; switching store in checkout discards a saved
  draft for the other store, while queued cart mutations are
  per-store intent and replay for their own store regardless.
- **Checkout is queue-and-confirm, never silent.** Offline (or a
  lost placement answer) saves a draft — cart, address, offer,
  payment, instructions, last-seen total and the attempt's
  idempotency key — and places nothing. Only quote/config
  blockers may queue; maintenance, no address, unaccepted price
  changes and payment refusals still block. On reconnect a
  banner points at checkout, the draft's fields restore, a fresh
  quote is required, totals-changed is called out with both
  figures, and an explicit confirm tap places with the **same
  key** — so a secretly-landed original replays instead of
  duplicating, even when totals are unchanged (confirm is still
  required). A changed cart fingerprint or a >24 h draft is
  discarded loudly, never placed under a silently re-minted key;
  `IDEMPOTENCY_CONFLICT` rotates the key into the draft and
  still needs a fresh confirm. Pending cart sync for the store
  blocks both queueing and confirming until replay settles.
- **Location queue flushes latest-only.** Points gathered
  offline queue bounded (latest 20, oldest dropped, count shown
  in the sharing card; memory-only, never persisted or logged).
  The ping endpoint moves the current pin on every call and
  appends history at most once per 30 s server-side, accepting
  no trail or client timestamp — replaying a backlog would walk
  the pin backwards and flood the history gate, so reconnect
  sends only the newest point once the streamer's minimum
  interval allows; superseded/dropped counts are recorded
  locally (the API has no field for them). Delivery-code verify
  is `never-queue`: offline it refuses before sending, with copy
  saying no attempt was spent.
- **Retry classes are explicit.** Reads, absolute cart
  mutations, favorite toggles and location pings auto-retry
  transport/server failures with backoff + jitter and
  Retry-After floors (`withRetry`, wired into
  `useResource`/`usePagedList`); cart adds and payouts are
  manual, order placement is manual-confirm, code verify never
  queues. 21 new `mobile.*` keys en+ne (Nepali machine-written,
  T11.08), reusing `common.offline`/`common.retry`.

### 9.3 Verification (2026-12-14, no emulator/device available)

- Mobile unit tests: **269 passed** (242 prior + 27 new in
  `src/lib/offline.test.ts` — connectivity hysteresis both
  directions, transport classification, retry classes/backoff/
  `withRetry` refusals, cache allowlist/staleness/LRU/byte
  bounds/secret-payload refusal/persistence round-trip, queue
  coalescing/replay order/conflict-vs-transport stop/add
  reconciliation, draft round-trip/key stability/queueable
  blockers/reconnect judgement, location bounds/latest-only
  flush, offline strings en+ne). One transient ENOSPC collect
  failure from a full `/tmp` tmpfs; clean 269/269 after clearing
  metro/node caches only.
- Shared tests **87 passed**; `shared:check-i18n` ok (90 error
  codes en+ne); shared rebuilt for the new keys.
- Repo-wide `pnpm lint` **6/6 tasks**, `pnpm typecheck` **6/6
  tasks**; prettier clean on changed files.
- `expo config --type public` validates; `expo export
--platform web` bundles all routes with the guarded
  NetInfo/AsyncStorage requires (optional-import stubs verified
  in the bundle). Native bundle not attempted.
- HTTP smoke of the exact calls the app makes, fresh phones, dev
  API on :4000, fixture store, admin leg via `create-admin` CLI
  - TOTP enrollment: **38/38** — config; fixture tomato;
    customer signup/address/cart/quote 130.00; **airplane proxy:
    the place call aimed at a dead port fails at transport and
    creates no order (DB count 0)**; reconnect re-quote unchanged;
    confirm with the draft's key places 201 (code once); same-key
    retry replays the same order with `deliveryCode: null`;
    **exactly one order row** in the DB; same key + different
    order 409 `IDEMPOTENCY_CONFLICT`, still one row; cart replay
    sequence (update 2 → reconcile read → add lands qty 3 /
    subtotal 300.00, reconcile predicate, conflicting 422 dropped,
    later remove applies, cart empty); rider signup/onboard/
    documents/KYC approve/online; location flush sends the newest
    queued point, 5-ping flood all 200 with history appends
    throttled to ≤1 per 30 s window; rider offline. Smoke
    customer/rider/admin/order remain in the dev DB, as in earlier
    phases.
- Not verified: real airplane mode / on-device rendering and
  native bundle (no device; dead-port + DB counts are the honest
  proxy), NetInfo/AsyncStorage behaviour (packages absent; seams
  unit-shaped and bundle-verified), native draft survival across
  a cold start (process-lifetime until AsyncStorage lands, §9.1).

---

## 10. T10.10 — Mobile quality, EAS profiles, store listing

Component/logic tests, EAS preview profile for the Android pilot,
iOS build config, store-listing assets drafted
([`store-listing.md`](./store-listing.md)). Acceptance is "installable
preview build passes smoke checklist" — **that cannot be literally
met in this environment**: no EAS account or credentials, no device
or emulator, and package installs remain forbidden (EPERM, §1.1).
Everything that does not need credentials is delivered and verified
below; the checklist in §10.5 is the exact script the Phase 10 exit
runs on a real Android device, and §10.6 lists the owner actions
that unblock the build. Nothing was faked: no invented account,
project id, URL or credential anywhere in the new config (a unit
test asserts their absence).

### 10.1 EAS profiles (`apps/mobile/eas.json`, new)

- **development**: development client, internal distribution, APK,
  iOS simulator, channel/environment `development`,
  `EXPO_PUBLIC_API_URL=http://localhost:4000` pinned (physical-device
  use still needs the LAN IP override, `.env.example`).
- **preview** (the pilot): internal distribution, **Android APK**,
  iOS device build, channel/environment `preview`.
- **production**: store distribution, **Android app-bundle (AAB)**,
  iOS device build, channel/environment `production`.
- **API URL wiring:** preview/production deliberately carry no
  `env.EXPO_PUBLIC_API_URL` — the value comes from the EAS
  environment of the same name, set by the owner to the real API
  origin (`eas env:create --environment preview …`). Baking a
  guessed production URL into the repo would ship a broken or wrong
  backend; the app already normalizes the origin (§1.2).
- **Versioning:** `cli.appVersionSource: "local"` — `app.json` is
  the source of truth until an EAS account exists. Scheme:
  `expo.version` is the user-facing semver (bump minor for features,
  patch for fixes; the force-update gate compares it, §1.2);
  `android.versionCode` (now `1`) and `ios.buildNumber` (now `"1"`)
  increase by 1 on **every** store/preview submission, never reused.
  After `eas init` the owner may switch to `"remote"` +
  `autoIncrement` (T11.06); doing it before the account exists
  would strand version state.
- **Submit config** is a placeholder with intent only:
  `submit.production.android.track: "internal"`, empty iOS block.
  No `appleId`/`ascAppId`/`appleTeamId`/`serviceAccountKeyPath` —
  those are owner credentials (§10.6), and the service-account key
  file must never enter the repo.
- Channels are named per profile so a future `expo-updates` install
  (not present, not added) has stable update channels; no OTA is
  configured or claimed today.

### 10.2 app.json audit

- **Ids were already set and are unchanged:** Android package and
  iOS bundle id both `np.etarkari.app` (sensible Nepal-domain form;
  changing a published id later is impossible, so this is now the
  permanent id — owner to confirm before first submission, §10.6).
  Scheme `etarkari`, slug `etarkari`, name `E-Tarkari`, version
  `1.0.0`. Added: `android.versionCode: 1`, `ios.buildNumber: "1"`.
- **Permissions are minimal:** Android declares only
  `ACCESS_FINE_LOCATION` + `ACCESS_COARSE_LOCATION` (foreground;
  customer pin + rider streaming while online with the app open).
  No background location, storage, microphone, contacts or
  `POST_NOTIFICATIONS` is hand-declared — notifications, camera and
  photos arrive via their config plugins when those packages land
  (§2.1/§4.1), scoped to the flows that ask. iOS now carries the
  three usage strings (`NSLocationWhenInUse…`, `NSCamera…`,
  `NSPhotoLibrary…`) worded for both flows that use them (return
  evidence + rider documents; this supersedes the return-only
  wording recorded in §4.1 for the eventual image-picker plugin
  props). No `NSLocationAlways…` string: background location is
  still the §7 gap (`expo-location` task API + `expo-task-manager`),
  and declaring it before it exists would fail review honesty.
  Usage strings are English-only until localized plugin config
  lands with the packages (recorded, T11.08 reviews copy).
- **Plugins list only installed packages:** `expo-router`,
  `expo-splash-screen`. Guarded/absent packages and the config that
  must land **with** each install (adding a plugin entry first
  breaks `expo config`): `expo-secure-store ~58.0.4` (§1.1),
  `expo-notifications ~58.1.11` + `expo-device ~58.0.5` (§2.1,
  plugin + `extra.eas.projectId` + FCM/APNs credentials),
  `expo-location ~58.0.24` (§3.1, foreground-only plugin props),
  `expo-image-picker ~58.0.10` (§4.1, scoped permission props),
  `expo-crypto ~58.0.9` (optional, §4.1),
  `@react-native-community/netinfo 12.0.1` and
  `@react-native-async-storage/async-storage 2.2.0` (§9.1, no plugin
  needed). T11.01 installs; every guarded seam activates unchanged.
- **Assets verified by dimension:** `icon.png` 1024×1024,
  `adaptive-icon.png` 1024×1024 on cream `#FAF7F0`,
  `splash-icon.png` 512×512 contain on cream, `favicon.png`
  196×196. `userInterfaceStyle: light`, portrait, tablet off —
  unchanged (§1.2).

### 10.3 Tests, string gate, accessibility

- **New logic tests** (`src/lib/quality.test.ts`, 14): the two
  untested pure seams (connectivity bus subscribe/unsubscribe/
  independence; theme contrast — every text colour ≥ WCAG AA 4.5:1
  on cream and white, white-on-primary included, 48dp touch target)
  plus build-config invariants read from the real files (matching
  ids, semver + integer build numbers, location-only Android
  permissions, iOS usage strings present and no Always-location,
  plugins ⊆ installed dependencies, icon/splash/adaptive wiring,
  EAS profile shapes, and no invented URL/account/credential in
  preview/production). The remaining untested modules are wiring
  (providers, `api.ts`, hooks) whose logic already lives in tested
  pure modules; `persistent-store`/`i18n` import React Native and
  are covered through the offline/foundation suites' seams.
- **Component tests: not possible honestly.** No renderer is
  installed (`@testing-library/react-native`, `jest-expo` absent)
  and installs are forbidden; adding a hand-rolled renderer would
  test the mock. Recorded for T11.01 alongside the native packages:
  install the testing stack, then render-test the gate, login,
  checkout-confirm and rider-offer screens first.
- **Hardcoded-string gate for mobile** (`apps/mobile/scripts/
check-hardcoded-strings.mjs`, wired into mobile `lint` +
  `check:strings`): the web/admin checker adapted — JSX text,
  literal `placeholder`/`accessibilityLabel`/`accessibilityHint`/
  `title`/`label`/`headerTitle` props, string-literal children;
  generic type annotations (`ReturnType<…>['t']`) are not JSX text.
  Result: **47 tsx files, zero violations** — the bilingual rule
  held through T10.01–T10.09 and is now enforced, with planted-
  string tests proving the gate bites.
- **Accessibility sweep:** every `Pressable` carries role + label
  and every `TextInput` a label (scripted audit, zero misses — the
  two apparent misses were `=>` truncation in the audit regex and
  are labelled); no `allowFontScaling={false}`, no sub-48dp
  heights, live regions on banners/alerts already present. No
  code change was needed; the contrast/touch-target tests lock the
  palette rules in.

### 10.4 Store listing

[`store-listing.md`](./store-listing.md): bilingual (en/ne) app
name, short/full descriptions within store limits, keywords,
Shopping category, screenshot checklist (8 screens, Nepali set
first, no real customer data, delivery code never real), and
data-safety/privacy answers drafted from actual behaviour (phone,
name, addresses, foreground location, orders/wallet, return photos,
rider KYC documents + masked numbers, encrypted payout reference,
push token; no ads/analytics/sale; in-app account deletion exists).
Privacy-policy URL, support contact, deletion-request URL and
feature graphic are explicit owner actions — no URL or contact was
invented.

### 10.5 Real-device smoke checklist (Phase 10 exit script)

Run on a physical Android phone with the preview APK, API on a
reachable origin, seeded store + admin available, **app language
Nepali throughout**. Record device model/Android version, build
versionCode, and pass/fail per step; any fail blocks exit.

Setup: install preview APK → splash (cream, mark) → config gate
passes → language pick shows, choose नेपाली → login screen in
Nepali, cold-start note visible (until secure store lands).

Customer leg:

1. Signup with a fresh Nepali number (Devanagari digits accepted),
   OTP arrives/logs, role customer; wrong OTP rejected in Nepali.
2. Location: deny GPS first — manual pin (Dhangadhi preset) still
   shows the seeded store serviceable; then allow GPS and confirm
   the pin updates. (GPS step needs `expo-location` installed,
   §10.2; until then the honest unavailable copy is the expected
   result and exit waits for T11.01.)
3. Home banners/categories/nearby render; store catalog, search,
   product detail, weight stepper, favourite toggle.
4. Add to cart, cart warnings, address create, quote with fee,
   COD checkout → confirmation shows the delivery code once.
5. Orders list/detail tracking updates as the rider leg progresses;
   cancel/reorder/review/return paths reachable (return photo step
   needs `expo-image-picker`, §10.2 — without it the honest
   unavailable copy + photo-less return is expected).
6. Airplane mode: offline banner, cached catalog browsable, cart
   mutation queues, checkout queues a draft and places nothing;
   reconnect → confirm with the same key → exactly one order.
7. Push permission is asked only after the first order (needs
   `expo-notifications` + project id, §10.2); notification tap
   opens the order. Wallet, addresses, notifications inbox,
   profile, language switch to English and back, logout
   (device row removed), cold start lands on login.

Rider leg (second account, same or second phone): 8. Signup as rider → onboarding form, document capture/upload
(needs image picker), pending state; admin approves in the
console → online toggle unlocks. 9. Go online (location sharing indicator honest), receive the
customer leg's assignment offer with countdown; let one offer
expire → recover to available list; accept the next. 10. Pickup → navigate via external maps link → at drop, enter the
customer's delivery code (wrong code refused, correct code
completes) → collect the exact COD amount shown. 11. Earnings/COD-due figures match the console; payout request
with masked account reference; go offline; logout.

Exit criteria: both legs complete in Nepali on the real device,
COD amount collected equals the order total, exactly one order
exists for the airplane-mode attempt, and figures match the
console. Steps marked as needing a package are exit blockers until
T11.01 installs land — the checklist says so at each step rather
than passing silently.

### 10.6 Owner actions to an installable preview build

1. Confirm `np.etarkari.app` as the permanent package/bundle id.
2. Create the EAS account/project and run `eas init` (writes
   `extra.eas.projectId` + owner; also unblocks push tokens, §2.1).
3. T11.01 installs (exact versions §10.2) + their plugin entries,
   then `expo prebuild` sanity on a machine that may generate
   `android/`/`ios/` (not committed here; `.gitignore` has no
   native-dir convention yet — decide managed vs bare at T11.06).
4. Set `EXPO_PUBLIC_API_URL` in EAS `preview`/`production`
   environments to the real API origins.
5. `eas build --profile preview --platform android` → install the
   APK on the pilot phone → run §10.5.
6. Store accounts/credentials, privacy-policy + deletion URLs,
   support contact, screenshots/feature graphic
   (`store-listing.md`), FCM/APNs push credentials.

### 10.7 Verification (2026-12-14, no device/emulator/EAS account)

- Mobile unit tests: **283 passed** (269 prior + 14 quality).
  Shared tests **87 passed**; `shared:check-i18n` ok.
- Repo-wide `pnpm lint` **6/6 tasks** (mobile lint now includes the
  hardcoded-string gate: 47 tsx files clean), `pnpm typecheck`
  **6/6 tasks**; prettier clean on changed files.
- `expo config --type public` validates (ids, versionCode 1,
  buildNumber "1", usage strings, location-only permissions);
  `expo config --type prebuild` resolves the full mod config
  without generating `android/`/`ios/` (none committed).
- `expo export --platform web` bundles all routes (dist-web
  2.4 MB; entry 1.1 MB + common 0.94 MB before gzip).
- `expo export --platform android` **succeeds offline**: Metro
  bundles 1214 modules to a 3.5 MB Hermes bytecode bundle
  (`entry-*.hbc`, 3,451,657 bytes) + 26 assets — the JS half of
  the preview build is proven; the native compile/sign half is
  exactly what EAS credentials (§10.6) unblock. iOS export also
  succeeds (3.5 MB Hermes bundle), so the iOS config is more than
  present-on-paper at bundle level. Export dirs were removed after
  measuring; no native dirs generated.
- Bundle-size note: 3.5 MB Hermes is the whole app (both roles,
  both languages, shared dictionaries) before native libraries;
  no code-splitting exists on native (web splits per route).
  Nothing anomalous to trim pre-pilot; revisit if the APK/AAB
  download size matters on pilot connections.
- Not verified, by construction: EAS build/submit (no account),
  install/launch on a device, §10.5 checklist, push/GPS/camera on
  hardware (packages absent), store review. The acceptance
  "installable preview build passes smoke checklist" is therefore
  **proxied, not met** — config, bundles, tests and the checklist
  are ready; §10.6 is the remaining path.

---

## 11. Phase exit verification

Roadmap exit (ROADMAP §12): _customer and rider complete the seeded
COD lifecycle on a real Android device in Nepali._ Verified at
`57817d9` (T10.01–T10.10) on 2026-12-14. **No real Android device,
emulator, or EAS credentials exist in this environment, so the
literal criterion cannot be met here.** The accepted proxy, stated
honestly: scripted HTTP making the exact calls the app makes
(bearer tokens, `preferredLanguage: 'ne'`, `deviceInfo` android ·
1.0.0 · ne) plus the console calls for the store/admin legs,
against the running API (:4000) on the seeded dev DB, with Nepali
locale assertions throughout and the Android JS bundle exported
offline. On-device rendering, GPS, push, camera, and install/launch
are not proven here — §10.5 is that checklist, and §11.4 lists what
unblocks it. No commit/push in this task; this section and a README
status correction are the only file changes, left uncommitted for
the coordinator.

### 11.1 Nepali COD lifecycle smoke (one continuous scenario, 70/70)

One clean recorded run, **70 passed, 0 failed**, fresh phones,
sessions reused per actor, paced under the global 120/min IP
bucket. The store is the T10.03 real-UUID fixture clone of the
seeded store (seeded demo ids are not versioned UUIDs and cart
writes 422 on them, §3.3) with ownership pointed at a fresh console
owner for the store leg and restored after. Money is exact to the
paisa throughout. Two earlier attempts failed on smoke-script bugs
only (a `/me/profile` path that does not exist — the app calls
`GET /me`; and the rider coming online after `ready`, which yields
the claim path instead of a dispatch offer, so the recorded run
brings the rider online before the store marks ready) — fixed in
the script, no product change.

- **Nepali surface first**: i18n dictionaries at key parity
  (3,049 keys en = ne), 406 `mobile.*` keys in both languages, all
  but one placeholder string in Devanagari; spot keys
  (`common.offline`, `errors.OTP_INVALID`, `order.status.delivered`,
  `mobile.chooseLanguage`) render Nepali. Config gate:
  maintenance off, `minAppVersion` android 1.0.0,
  `defaultLanguage: 'ne'`, COD enabled.
- **Admin morning**: CLI-created admin (`create-admin`) → login
  answers `mfaEnrollmentRequired` → TOTP enroll start/confirm →
  session + CSRF. **Owner**: console register → fixture store
  ownership for the leg.
- **Customer in Nepali**: OTP signup with
  `preferredLanguage: 'ne'` → role customer, locale `ne` on the
  auth answer and on `GET /me`; notifications unread 0. Discovery
  at the Dhangadhi pin: fixture store serviceable + open with a
  Devanagari `nameNe`; catalog tomato Rs 100.00 with Nepali name.
  Cart 1 kg (100.00) → step 1.5 kg (150.00); address at the store
  pin; quote 150.00 + 30.00 fee = **180.00** placeable; COD place
  **201 total = quote**, delivery code present once (4 digits),
  replay same key **200** same order with `deliveryCode: null`,
  detail pending with no code field and amount due 180.00.
- **Store leg (console)**: accept → preparing → weigh **1.400 kg**
  → customer total follows to **170.00** exactly (140.00 + 30.00).
- **Rider in Nepali**: OTP signup `preferredLanguage: 'ne'` →
  onboard `pending` → `nid_front` + `license` grant→PUT→confirm→
  attach → online while pending refused **403 `KYC_REQUIRED`** →
  **admin approves KYC** → online at the manual pin → location
  ping. Store marks ready with the rider online, so dispatch
  creates the offer: present with fee/total and no customer phone
  → **offer accepted** → current delivery COD to collect
  **170.00** → picked up → wrong code **422** → correct code
  verified → delivered, COD collected **170.00** exact, rider fee
  **30.00**.
- **Customer close-out**: delivered, amount due 0.00; review
  **201** (store 5, rider 5); return photo grant→PUT→confirm →
  return **201 amount 50.00** (140 × 0.5/1.4) with photo,
  `requested`.
- **Rider money**: balance exact — earnings unpaid 30.00, COD
  collected/outstanding 170.00, net/available **−140.00**,
  `codToday` 170.00 / 1 order; earnings one exact 30.00 `pending`
  row; payout request refused **422 `cod_cash_held`** with exact
  params (bundle 30.00, outstanding 170.00).
- **Admin money**: remittance 170.00 recorded as a −170.00 `paid`
  row → rider net/available **30.00** → eSewa payout request
  **201 amount 30.00**, account masked `****4567`, replay same key
  **200** same payout → admin queue shows it masked → process paid
  with reference → rider history paid exact with the earning
  flipped `paid`; final balance all-zero with paid-out **30.00**,
  collected = remitted = 170.00. Rider offline.
- **Notifications inbox**: customer unread > 0 after the
  lifecycle; inbox contains the `orderPlaced` row for this order,
  unread, with the snapshot title rendered in Nepali (Devanagari);
  mark-one-read decrements unread by exactly 1; mark-all
  `markedRead` equals the remaining unread exactly; unread **0**
  after.
- Residue: the smoke customer/rider/owner/admin/order/return/
  payout remain in the dev DB as fixtures until `db:verify`
  (§11.2) rebuilt it from seed, so none of it survives.

### 11.2 Full gates (exact)

- Root lint + typecheck **forced uncached** (turbo `--force`, 11
  tasks, 0 cached; root `eslint scripts` included): green, incl.
  hardcoded-string gates — mobile 47 tsx, web 73 tsx, admin 82
  tsx, all clean. Root `format:check`: green.
- Mobile tests: **10 files, 283 passed**. Web tests (regression):
  **22 files, 247 passed**. Admin tests (regression): **14 files,
  225 passed**. Shared: **8 files, 87 passed**;
  `shared:check-i18n` ok (90 error codes, en+ne).
- API unit (`vitest run src`): **160 files, 1794 passed, 19
  skipped** (1813 total).
- API e2e **serial** (the config's `fileParallelism: false`, the
  authoritative gate) on a **fresh** `etarkari_test`
  (`db:test-create`, schema only): **65 files, 1588 passed**.
- `db:verify`: green — 20 migrations, seed, **370 SQL checks
  across 19 suites**, hardening 49, concurrency 13. It rebuilds
  the dev DB from scratch (documented behaviour): the lifecycle
  evidence above is from the pre-verify seeded DB, and the dev DB
  left behind is a fresh seed. API (:4000) and console (:3001)
  stayed healthy across the rebuild.
- Builds: `pnpm build` (turbo, 5/5 tasks, 1 cached — shared from
  the lint/typecheck dependency) green: shared, api, admin, web,
  mobile (web export).
- OpenAPI: **176 paths / 227 operations**, unchanged from the
  Phase 8/9 exits — Phase 10 added no API surface, as every task
  recorded. `openapi:check` and shared `check:api-types` both up
  to date.
- Expo: `expo config --type public` validates (E-Tarkari,
  `np.etarkari.app` both platforms, version 1.0.0, versionCode 1,
  buildNumber "1", plugins `expo-router` + `expo-splash-screen`
  only). `expo export --platform android` succeeds offline:
  1,214 modules to a **3,451,683-byte** Hermes bundle + 26 assets.
  The first export attempt failed with `ENOSPC` on the full
  `/tmp` tmpfs — environment, not code; caches were cleared and
  the recorded export ran with workspace scratch, removed after.
- No product bug found; no code changed, no test weakened.

### 11.3 Acceptance verdict and what the proxy cannot prove

Against the roadmap exit criterion: **proxied, not literally
met** — the same standing T10.10 recorded for its acceptance
(§10.7). The seeded COD lifecycle itself is proven end to end in
Nepali at the exact-call level both roles' screens use, with the
role boundaries (KYC gate on the online toggle, offer privacy,
delivery-code once-only, payout blocked while COD cash is held)
and money exactness asserted, and the full gate suite is green at
the counts above. What remains unproven is everything that needs
hardware or credentials:

- The §10.5 real-device checklist in full: install/launch,
  splash/icon as rendered, Nepali UI on screen, Devanagari input,
  GPS permission/fix, return/rider document capture, push
  permission timing and tap-to-order, airplane-mode behaviour,
  vibration/announce on an offer, background/foreground polling
  and streaming.
- The installable preview APK itself: native compile/sign needs
  the EAS account (§10.6); only the JS/Hermes half is proven.
- Seeded-store orderability literally: the demo seed ids are
  still not versioned UUIDs, so the lifecycle ran on the fixture
  clone (§3.3); fixing seed ids is a seed-data change for whoever
  next reseeds.

### 11.4 Remaining gaps and Phase 11 handoff

Carried forward, recorded rather than faked:

- **Eight absent native packages** (installs forbidden here,
  §1.1; versions from the installed SDK's
  `bundledNativeModules.json`, re-verified at exit). T11.01
  installs; every guarded seam activates unchanged, and each
  plugin entry lands **with** its package (§10.2):
  `expo-secure-store ~58.0.4` (token persistence — cold start
  currently lands on login), `expo-notifications ~58.1.11` +
  `expo-device ~58.0.5` (push registration/taps; also needs
  `extra.eas.projectId` and FCM/APNs credentials, §2.1),
  `expo-location ~58.0.24` (GPS; manual pin is primary today),
  `expo-image-picker ~58.0.10` (return/rider-document capture;
  photo-less return and pending-without-documents are the honest
  interim), `expo-crypto ~58.0.9` (optional; platform CSPRNG +
  fallback today), `@react-native-community/netinfo 12.0.1` and
  `@react-native-async-storage/async-storage 2.2.0` (connectivity
  source + native persistence of pin/language/cache/queue/draft;
  web localStorage + process-lifetime native today, §9.1).
  Background rider location additionally needs the
  `expo-location` task API + `expo-task-manager ~58.0.15` (§7.1);
  OTA would need `expo-updates ~58.0.23` (channels already named,
  §10.1); component tests need the testing stack
  (`@testing-library/react-native`, `jest-expo`, §10.3).
- **EAS owner actions** (§10.6, unchanged): confirm
  `np.etarkari.app` as the permanent id; create the EAS
  account/project and `eas init`; T11.01 installs + plugin
  entries + prebuild sanity (managed vs bare decision);
  `EXPO_PUBLIC_API_URL` in EAS preview/production environments;
  `eas build --profile preview --platform android`; store
  accounts/credentials, privacy-policy + deletion URLs, support
  contact, screenshots/feature graphic (`store-listing.md`),
  FCM/APNs credentials. Then run §10.5 on the pilot phone — its
  package-dependent steps are exit blockers until the installs
  land, as the checklist itself states.
- **Nepali copy is machine-written and unreviewed** across the
  mobile app (406 `mobile.*` keys), web, and console, as recorded
  every task — native-speaker review is T11.08. iOS usage strings
  are English-only until localized plugin config lands (§10.2).
- **Server-side stubs the app already handles honestly** wait on
  T11.05 credentials: push sending (device rows register, nothing
  delivers), SMS, eSewa/Khalti payments and wallet top-up (501,
  UI disabled with explanation); object storage is local-disk
  dev only until T11.04.
- Phase 11 (hardening/deployment/launch) starts from a complete
  backend + web + console + mobile: the Nepali COD lifecycle the
  pilot must walk on a real Android device already runs end to
  end here at the API boundary, and the remaining path to the
  literal exit is installs + EAS + the §10.5 checklist, in that
  order. The dev API's raised OTP cap lives only in its
  `/tmp/api.env`; fresh phones per smoke remain the rule.
