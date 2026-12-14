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
