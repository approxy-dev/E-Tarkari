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
