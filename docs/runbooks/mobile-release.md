# Runbook: mobile release (EAS, Play Store, force-update)

> **Two apps since the 2026-12-15 redesign.** E-Tarkari
> (`apps/mobile`, `np.etarkari.app`, slug `etarkari`) and E-Rider
> (`apps/rider`, `np.etarkari.rider`, slug `etarkari-rider`,
> scheme `etarkari-rider`) are separate Expo apps with separate
> EAS projects, Play listings, signing credentials and OTA
> channels. Both carry the same `eas.json` profile set
> (`development`, `preview`, `preview-lan`, `production`) and the
> same `EXPO_PUBLIC_API_URL` rule. Every step below applies
> **per app**: run `eas init`, set env origins, create the Play
> app and upload the first AAB manually for E-Rider exactly as
> for E-Tarkari, from `apps/rider`. Confirm **both** package ids
> are permanent before the first submission of either. The
> force-update gate (`min_app_version`) is shared platform config
> today; version the two apps independently in their own
> `app.json` (`version` / `versionCode` / `buildNumber`) and do
> not raise the gate past the older app's store version until
> both listings are live. E-Rider listing copy must describe
> partner onboarding (KYC documents: citizenship, licence,
> vehicle) and its data-safety section must declare the document
> uploads and location use; do not reuse the customer listing
> text for it.

T11.06. The app is release-shaped — `apps/mobile/app.json` +
`eas.json` audited below, bilingual listing copy in
[`../store-listing.md`](../store-listing.md), the
`min_app_version` force-update gate rehearsed — but **no EAS
account, store account or signing credential exists yet**. Every
step that needs one is an `OWNER ACTION`; nothing here invents an
account, URL or contact. Acceptance for this task was therefore
split: everything credential-free is done and proven, and the
internal-track installable build is the owner's first run of §3.

## 1. Current state (audited 2026-12-14)

| Item                       | State                                                                                                                                                                                                                                                                                                                |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App identity               | Name `E-Tarkari`, slug `etarkari`, scheme `etarkari`, Android package / iOS bundle id `np.etarkari.app`, version `1.0.0`, Android `versionCode` 1, iOS `buildNumber` 1 (`apps/mobile/app.json`)                                                                                                                      |
| EAS profiles (`eas.json`)  | `development` (dev client, APK, internal, localhost API), `preview` (APK, internal), `preview-lan` (extends preview; cleartext opt-in for APK-against-PC LAN testing, §3.1), `production` (AAB, store distribution); submit profile targets the Play **internal** track; `cli.appVersionSource: local`, EAS CLI ≥ 12 |
| EAS project                | **Absent on purpose**: no `extra.eas.projectId`, no owner slug. `eas init` is an owner action (§2); until then push-token fetch reports unavailable and no build can be produced                                                                                                                                     |
| Plugins                    | `expo-router`, `expo-splash-screen`, `expo-secure-store`, `expo-notifications` (brand colour, production mode), `expo-location` (foreground only), `expo-image-picker` — all packages installed (T11.01)                                                                                                             |
| API origin                 | `EXPO_PUBLIC_API_URL` per EAS environment; `app.json` `extra.apiUrl` is a `http://localhost:4000` development fallback. A production build without the env var talks to localhost and the config gate fails closed — set it (§2) and verify before building                                                          |
| OTA updates                | **Not installed** (`expo-updates` absent, decision §6). The `channel` fields in `eas.json` are inert until it is; every fix is a store build                                                                                                                                                                         |
| Force-update gate          | Live and rehearsed (§7): public config `minAppVersion` per platform, maintenance wins, Android update button deep-links the Play listing by package id                                                                                                                                                               |
| Online payments in app     | eSewa/Khalti checkout + top-up render only when public config enables the provider (T11.06 client handoff); COD pilot unchanged while both are off (`docs/runbooks/providers.md`)                                                                                                                                    |
| Listing copy / data safety | Drafted bilingual in `store-listing.md`, including the conditional online-payment copy that must not be used while providers are disabled                                                                                                                                                                            |

## 2. Owner actions before the first build (in order)

1. **Confirm `np.etarkari.app` is permanent.** Package/bundle ids
   cannot change after the first store submission; the
   force-update deep link and push credentials bind to it too.
2. **Create the Expo account** (organisation account preferred —
   the project, credentials and push keys must not belong to a
   personal login that can leave). Then, from `apps/mobile`:
   `eas login`, `eas init`. This writes `extra.eas.projectId`
   and the owner slug into `app.json` — commit that change; it
   also unblocks Expo push tokens (`providers.md` §4).
3. **Set the API origins per EAS environment** (real deployed
   origins from T11.03 hosting; never localhost outside
   `development`):
   `eas env:create --environment preview --name EXPO_PUBLIC_API_URL --value https://<staging-api-host>`
   and the same for `production`. Set `EXPO_PUBLIC_WEB_URL` the
   same way (the web store origin) so the account-screen
   terms/privacy/refund links render (T11.08); unset hides them. Verify with
   `eas env:list --environment production` before every release
   build — a wrong origin ships silently and the gate screen is
   the only symptom.
4. **Google Play developer account** (organisation, D-U-N-S if
   required) + create the app with package `np.etarkari.app`.
   The **first AAB upload is manual** in Play Console — `eas
submit` cannot create the app or its first release.
5. **Play service-account key** for `eas submit` (Play Console →
   API access; grant release permissions for this app only).
   The key JSON stays out of the repo (EAS secret or local file
   referenced from `eas.json` `submit` config by the owner).
6. **Push credentials**: FCM `google-services.json` / APNs key
   uploaded to the EAS project (`eas credentials`), enhanced
   push security on, `EXPO_ACCESS_TOKEN` in the API env —
   procedure in `providers.md` §4.
7. **Listing prerequisites** from `store-listing.md`: privacy
   policy URL, account-deletion web URL, support email/phone,
   screenshots (Nepali first), feature graphic, data-safety and
   content-rating questionnaires. The app must not be submitted
   without the privacy policy URL.
8. **Apple Developer account** when iOS stops being
   non-launch-blocking: App Store Connect app with bundle id
   `np.etarkari.app`, APNs key, then the same profiles build iOS.

## 3. Build and submit

From `apps/mobile`, after §2 and a green CI run on the release
commit:

```sh
# Internal preview APK for the pilot phone (phase10-notes §10.5 checklist)
eas build --profile preview --platform android

# Production AAB for Play
eas build --profile production --platform android

# Submit the production build to the internal track
eas submit --profile production --platform android
```

- `preview` is an installable APK (internal distribution) — the
  real-device smoke in phase10-notes §10.5 runs on this build
  against a reachable staging API.
- `production` is an AAB (`app-bundle`) — Play requires it; it
  cannot be sideloaded, which is why the preview APK exists.
- `eas submit` targets the **internal** track
  (`submit.production.android.track`). Internal testers install
  from the Play link; that installable internal release is the
  T11.06 acceptance the owner completes here.
- iOS when ready: `eas build --profile production --platform ios`
  then `eas submit --profile production --platform ios`
  (TestFlight first, same promotion discipline).

Before promoting any build, record in `docs/phase11-notes.md`:
version, versionCode, EAS build id/URL, commit, and who tested
it on which device.

### 3.1 APK against a PC server on the LAN (local testing)

Use this when the API runs on your own PC (`pnpm dev` /
`run-everything.bat`) and you want the real installed APK on your
phone to talk to it over Wi-Fi. A release APK blocks plain
`http://` by default, so this uses the dedicated **`preview-lan`**
EAS profile, which sets `EXPO_PUBLIC_ALLOW_CLEARTEXT=1`.
`app.config.js` + `config/cleartext.js` enable Android cleartext
**only** when that flag is set **and** `EXPO_PUBLIC_API_URL` is
`http://` to a private-LAN/localhost address — a production
`https://` build always ships with cleartext off, even if the flag
leaks. The API URL is baked into the APK at build time, so **if
your PC's LAN IP changes, rebuild the APK**.

Steps (Windows PC + Android phone, same Wi-Fi):

1. **Start the server on the PC** and leave it running
   (`run-everything.bat`, or `pnpm dev`). The phone can only use
   the app while the PC server is up.
2. **Find the PC's LAN IP**: `ipconfig` → the Wi-Fi adapter's
   `IPv4 Address` (e.g. `192.168.1.10`). Test from the phone
   browser: `http://192.168.1.10:4000/health` must answer. If it
   does not, allow Node.js / port **4000** in Windows Firewall
   (Private network) and check the router has no AP/client
   isolation.
3. **Point the build at that IP** (never commit a LAN IP; it lives
   in the EAS `preview` environment):
   ```powershell
   cd apps\mobile
   eas login            # once; also `eas init` once, see §2
   eas env:create --environment preview --name EXPO_PUBLIC_API_URL --value http://192.168.1.10:4000 --force
   ```
   (Use your real IP from step 2. Change it back to the staging
   HTTPS origin before any normal `preview` build.)
4. **Build the APK**:
   ```powershell
   eas build --profile preview-lan --platform android
   ```
5. **Install**: open the EAS build link/QR on the phone, download
   the APK, allow "install unknown apps" for the browser, install.
6. **Use it**: open E-Tarkari on the phone, log in with a seeded
   account (dev OTP `123456`). Same Wi-Fi + PC server running =
   full app against your PC database.

Local-build alternative (no EAS queue; needs Android Studio SDK +
JDK 17): from `apps/mobile`, set the same two env vars in the
shell, then `npx expo prebuild --platform android` and
`cd android && .\gradlew.bat assembleRelease`; the APK lands in
`android\app\build\outputs\apk\release\`. Delete the generated
`android\` folder afterwards — it is build output, not source.

## 4. Signing and key custody

Two different keys; do not confuse them:

- **Play App Signing key** — Google holds it (enrol at first
  upload; this is the default and the right choice). Google
  signs the APKs users install. Losing access to the Play
  account is the risk here, so the account is organisational
  with at least two admins and recovery options recorded.
- **Upload key** — EAS generates and stores it by default
  (managed credentials). It only proves uploads come from us;
  if it is lost or compromised, Play support can reset it
  (unlike the app signing key, which is why Google holds that
  one).

Custody rules:

1. **Who holds**: the owner (Boss) holds the Expo and Play
   accounts; day-to-day build access is granted to named
   collaborators, never by sharing the owner login. No keystore,
   service-account JSON or password ever enters git, chat or
   tickets.
2. **Backup**: after the first production build, download the
   upload keystore + passwords once
   (`eas credentials` → Android → download) and store them in
   the owner's password manager / offline backup, so leaving
   EAS never strands the app. Record the keystore SHA-1/SHA-256
   fingerprints in the release notes (they are not secret; FCM
   and Maps-style restrictions bind to them).
3. **Rotation**: a leaked upload key is reset via Play Console
   (request upload-key reset, generate a new one in EAS,
   re-upload). A leaked Play service-account key is revoked in
   Google Cloud IAM and re-issued. A leaked Expo token is
   revoked in the Expo dashboard. Revoke first, investigate
   second — the providers runbook rule applies here too.
4. **iOS**: distribution certificate + provisioning profile are
   EAS-managed the same way; the APNs key is backed up with the
   upload keystore. Apple IDs are organisational, two admins.

## 5. Version bumps and promotion

`appVersionSource: local` means versions live in `app.json` and
are bumped by hand — deliberately, so a release is a reviewed
diff:

1. Bump `expo.version` (semver: patch for fixes, minor for
   features), Android `versionCode` (+1, always — Play rejects
   a reused code), iOS `buildNumber` (+1). Commit with the
   release notes.
2. Build production, submit to **internal**, install from Play
   on the pilot phone, run the phase10-notes §10.5 checklist
   (Nepali first) plus a payment smoke if providers are enabled.
3. Promote internal → closed testing (pilot stores/riders) →
   production with a **staged rollout** (start 10–20%, watch
   crash/ANR and support for a day, then 50%, then 100%).
   Promotion reuses the same AAB — never rebuild for promotion,
   or the tested artifact is not the shipped one.
4. Only after the new version is live on production for
   everyone may `min_app_version` be raised to it (§7) — raising
   it earlier gates users onto a version they cannot install.

## 6. OTA updates vs store builds (decision)

`expo-updates` is **not installed**, so there is no OTA channel:
every JS or native change ships as a store build through §3/§5.
That is the right default for the pilot — one artifact, tested
on the internal track, promoted unchanged; no update server to
operate; the force-update gate covers retiring a bad client.

Revisit when: a JS-only fix needs to reach users faster than
Play review + staged rollout allows, or release cadence makes
store builds the bottleneck. Adopting it then means: install
`expo-updates`, set `updates.url` + `runtimeVersion` policy
(fingerprint or app-version), publish per channel
(`eas update --channel production`), and keep the rule that
native changes still need a store build with a new runtime
version. Until that decision is taken and recorded here, do not
publish OTA updates — the `channel` fields in `eas.json` alone
do nothing.

## 7. Force-update gate: operation and rehearsal

How it works: the app reads `GET /api/v1/app/config` at cold
start. `maintenance` shows the maintenance screen (it wins over
force-update — updating into a maintenance window helps nobody);
else an app version below `minAppVersion[platform]` shows the
update screen (Android: Play deep-link button by package id;
iOS: retry + support call until an App Store id exists); else
the app proceeds. Retry re-reads config, so lowering the minimum
un-gates installed apps with no reinstall. A config fetch
failure is its own retry screen — never a silent proceed.

Operating the lever (admin console → platform settings, or
`PATCH /api/v1/admin/settings`):

- Raise `min_app_version` only to a version already live on
  production for all users (§5 step 4), per platform
  independently (`{ "android": "1.1.0", "ios": "1.0.0" }`).
- Announce before raising when the change is planned; the gate
  is a hard stop with no "later" button by design.
- Rollback is lowering it back — effective on the next cold
  start / retry tap.

Rehearsal (T11.06, proven 2026-12-14):
`node --env-file=/tmp/api.env scripts/smoke-force-update.mjs`
creates a throwaway admin (create-admin CLI + console TOTP),
snapshots the settings, raises the minimum to `99.0.0` through
the admin API and verifies public config publishes it
immediately (shipped 1.0.0 is below it on both platforms),
flips maintenance on alongside, then restores the snapshot in a
`finally` and verifies the restore — **6/6 checks**. The gate
decision itself (maintenance precedence, platform minimum,
exact-version does not gate, restore un-gates) is unit-proven
in `apps/mobile/src/lib/foundation.test.ts`. What remains
owner-side is seeing the gate screen on a real device build —
add it to the §10.5 device checklist run: raise the minimum on
staging, cold-start the preview APK, confirm the update screen
and Play button, lower it, retry, confirm entry.

## 8. Rollback

- **Bad build in staged rollout**: halt the rollout in Play
  Console immediately (existing installs keep the bad version;
  nobody new gets it). Fix forward with a new versionCode —
  Play cannot re-serve a previous AAB as an update.
- **Bad version already widespread**: ship the fix, promote it
  fast (internal → production, staged only as far as safety
  allows), then raise `min_app_version` to the fixed version to
  move everyone off the bad one (§7). Never raise the minimum
  to a version users cannot yet install.
- **Server-side breakage**: maintenance mode is the brake
  (config flip, no release needed); it outranks force-update.
- **Provider breakage**: disable the provider in API env
  (`providers.md` rollback) — the app hides the method on next
  config read; no app release involved.

## 9. Release checklist (copy per release)

- [ ] CI green on the release commit; version/versionCode bumped
- [ ] `EXPO_PUBLIC_API_URL` and `EXPO_PUBLIC_WEB_URL` verified for the target environment
- [ ] Production AAB built; build id + commit recorded in notes
- [ ] Submitted to internal; installed from Play on pilot phone
- [ ] §10.5 device checklist passed (Nepali first); payment smoke
      if providers enabled; force-update gate spot-checked
- [ ] Listing copy still accurate (payment methods only claimed
      when enabled — `store-listing.md`)
- [ ] Promoted staged; crash/ANR + support watched per step
- [ ] `min_app_version` raised only after full production rollout
