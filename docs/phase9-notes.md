# Phase 9 notes — Admin + store console

Recorded task by task as Phase 9 lands, in the style of
[`phase8-notes.md`](./phase8-notes.md): decisions where the roadmap was
silent, traps found by checking the running system, and exact
verification counts. Spec: [`ROADMAP.md`](./ROADMAP.md) §11.

Date: 2026-12-14
Branch: `main`
Base commit: `ed288ec` (Phase 8 exit)

---

## 1. T9.01 — Console foundation

Typed client with cookie credentials + CSRF, auth pages including MFA
enrollment and one-time recovery-code display, role-based shell/nav,
bilingual i18n, brand theme. No API change (the T2.13 console auth
already had every endpoint, including owner registration), no new
dependencies. The Phase 0 placeholder shell is replaced.

### 1.1 Decisions where the roadmap was silent

- **No locale URL segment.** The web store routes `/en/…` `/ne/…`
  because its URLs are shared/indexed; §11 instead puts the console
  locale in the profile preference with a header switcher. So routes
  are plain (`/login`, `/dashboard`, `/orders`, …), the active locale
  is provider state seeded from the stored preference after mount and
  overridden by the profile's `preferredLanguage` at session
  bootstrap, and the switcher persists locally plus PATCHes `/me`
  when signed in. Accepted cost: SSR renders English, so a
  Nepali-preferring user can see one English paint; the stored
  preference applies in the first effect, before the session resolves.
- **Owner registration exists and is wired.** `POST
/auth/console/register` (T2.13) registers a `store_owner` with a
  `signup` SMS code + password and issues the cookie session, so
  `/register` is phone → details → optional enrollment → empty
  dashboard, which is the T9.01 acceptance path verbatim. Enrollment
  is skippable for owners (only admins are forced by the API) and
  re-offered from the dashboard/`/enroll`.
- **Password reset ships in the foundation.** §11 lists it in the auth
  inventory and it is the provisioned-staff first-login path (T3.03
  staff accounts have no password), so `/reset-password`
  (`reset_password` code + new password) lands now rather than
  stranding staff until T9.06. Password _change_ waits for the
  profile/security screens.
- **Recovery-code login is wired** (`login/totp` accepts exactly one
  of `code`/`recoveryCode`): the TOTP step toggles between
  authenticator code and single-use recovery code.
- **One nav registry** (`src/lib/nav.ts`) drives the sidebar, the
  placeholder routes and the access check, so a section cannot be in
  nav but 404, or reachable by URL while hidden. Admin: dashboard,
  queues, stores, offers, kyc, users, refunds, payouts, settlements,
  categories, banners, settings, audit, reports (+ notifications,
  profile). Store: dashboard, orders, catalog, inventory, offers,
  settlements, sales, staff (+ notifications, profile).
  `offers`/`settlements`/`dashboard` are shared routes whose variant
  renders by role in later tasks.
- **Visibility = account role + selected-store membership**
  (`myRole` from `GET /stores/mine`; the §11 store picker is in the
  header and persists the selection). Plain staff see operations
  only: settlements (owner/manager money, T6.09), sales (a T9.05
  money page — hidden from staff even though the sales-report
  endpoint itself would answer them; stricter UI, deliberate) and
  staff management are hidden, and typing the URL answers a forbidden
  panel, not content. Managers see money + staff (staff writes stay
  owner-only server-side). An owner with no store yet keeps full
  store nav over the empty dashboard; an owner who is plain staff at
  the _selected_ store loses money nav while that store is selected.
  Hiding is UX only — endpoints re-check server-side.
- **Placeholder sections are one dynamic route**
  (`app/(console)/[section]`, `dynamicParams = false` so unknown
  segments are a real 404 — the first build answered `/nope` with a
  200 shell, caught by curl). Each later task replaces its section
  with a static route, which takes precedence automatically.
- **QR rendering is in-house** (`src/lib/qr.ts`): no QR library
  exists in the workspace and no-new-deps is a project rule. Byte
  mode, EC level M, versions 1–10 (213-byte capacity; a realistic
  otpauth URI is ~138 bytes → version 8). Verified against the
  reference `qrcode` library during development: exact module
  equality at the chosen mask for inputs spanning versions 1–10
  (mask _choice_ can differ between penalty-rule variants; both are
  valid codes). A known-answer matrix is pinned in `qr.test.ts`. The
  manual secret is always shown beside the QR, and an over-long URI
  falls back to it.
- **Brand**: same tokens/assets as web (phase8-notes §5.6) — logo
  lockup in auth/shell headers, mark favicons, cream background,
  `themeColor #0B5D2E`, light-only. `globals.css` is copied from web,
  not shared, so the apps can diverge deliberately; palette changes
  must be kept in step manually.

### 1.2 Auth/session shape

- Typed client (`src/lib/api.ts`) mirrors T8.01: `NEXT_PUBLIC_API_URL`
  is the API **origin** (generated paths carry `/api/v1`; a legacy
  trailing `/api/v1` is stripped), `credentials: 'include'`, CSRF
  token read from the `et_csrf` cookie at call time and sent as
  `X-CSRF-Token` on unsafe methods. `.env.example` fixed from the
  Phase 0 suffixed spelling and now warns about the origin trap:
  credentialled CORS is allowlisted per origin (`CONSOLE_ORIGINS`,
  default `http://localhost:3001`), so serving the console from
  another origin fails every browser call while curl still works.
- Session bootstrap (`session-provider.tsx`, adapted from T8.02):
  `GET /me`, one refresh rotation on 401 only when the localStorage
  hint (console-specific key) says this browser signed in before,
  refresh timer ahead of access-cookie expiry, Web Locks
  serialisation across tabs. Two console additions: a customer/rider
  profile behind the cookie is a **wrong-role** anonymous state the
  login page explains (never a signed-in console), and owner/staff
  sessions load `GET /stores/mine` for the picker/membership (failure
  is non-fatal; nav falls back to account-role standing).
- Login is a state machine over the API's three answers (session /
  `mfaRequired` / `mfaEnrollmentRequired`). The enrollment-required
  interstitial is the admin-without-TOTP state: no session cookie
  exists until enrollment confirms, and the enroll token lives in
  component state only — never storage, never a URL. Same hygiene for
  the MFA token, the enrollment secret (dropped from state on
  confirm) and recovery codes (shown once, download/copy, explicit
  "I have saved these" gate before continuing; nothing is logged).
- Guard: loading renders a status line (no login flash), anonymous
  redirects to `/login?next=…` with the target sanitised to a
  same-site path (open-redirect and auth-loop shapes rejected,
  unit-tested). Logout rotates once on 401 before giving up, so it
  ends the server session, not just the UI.
- Errors funnel through `renderApiError` exactly like web:
  `errors.<CODE>` localised with params, validation `params.fields`
  mapped per-field (including password-policy rules →
  `validation.password.*`), transport failure →
  `common.networkError`, raw exception text never renders, request id
  shown as the support reference.
- i18n: new `console.*` namespace in both shared dictionaries
  (meta/brand/a11y/roles/nav/shell/dashboard/auth/enroll/validation);
  the hardcoded-string gate is copied from web and part of `lint`
  (21 tsx files clean). Nepali copy is machine-written and
  unreviewed, same standing risk as the rest (T11.08).

### 1.3 Verification (exact counts)

- Admin unit tests: **36 passed** (5 files: auth 16, nav 9, api/errors
  4, qr 4, string gate 3) — including staff nav restriction and
  URL-forcing access checks, login-response classification,
  enrollment-required classification, bootstrap wrong-role/refresh
  discipline, CSRF-header-only-on-unsafe wiring.
- Lint (eslint + string gate), typecheck, build: green. Build routes:
  `/` 307 → `/dashboard`; `/login`, `/register`, `/reset-password`,
  `/enroll`, `/dashboard` and 20 placeholder sections static/SSG,
  first load 152–163 kB; unknown section 404 (curl-verified after
  the `dynamicParams` fix); brand assets 200.
- Shared: `pnpm shared:check-i18n` green (90 error codes, en+ne);
  shared rebuilt so the console keys typecheck.
- Live API smoke (API on the seeded dev DB, scripted HTTP with the
  console `Origin` header, **19 passed, 0 failed**): owner OTP →
  register (session cookies + credentialled CORS headers asserted) →
  `/me` → empty `/stores/mine` → enroll start **403 without CSRF** →
  enroll start/confirm with a computed TOTP → 10 recovery codes →
  logout → login `mfaRequired` with no session cookie →
  recovery-code login → logout → email login → TOTP login (fresh
  step, replay avoided) → refresh rotation; plus a `create-admin`
  CLI admin: login answers `mfaEnrollmentRequired` with no cookie →
  enroll via token → confirm → admin `/me`. The smoke owner/admin
  remain in the dev DB as fixtures, like earlier phases' smokes.
- Not verified: real-browser interaction (no browser in this
  environment) — form behaviour is covered by the pure-logic tests
  and the HTTP smoke of the exact endpoints the forms call; a human
  pass over login/enroll in a browser is still worth doing.

---

## 2. T9.02 — Store onboarding + settings

Create-store form, approval-state banners, profile/hours/tiers/zones
editors and the open/close switch, on the T3.03/T3.04/T3.10 APIs as
they stand. No API change, no new dependencies. Pure logic lives in
`apps/admin/src/lib/store.ts` (validation mirroring the API schemas,
slug derivation, hours/tiers/zones rules, closed-reason precedence,
permission predicates) so it is unit-tested without a DOM; components
are `store-form.tsx` (create + profile), `store-config.tsx`
(hours/tiers/zones), `store-status.tsx` (banner + switch, shared by
dashboard and settings) and `store-settings.tsx` (the two screens).

### 2.1 Decisions where the roadmap was silent

- **Routes**: `/new-store` (owner-only create; a staff account typing
  it gets the explanation, not a form that 403s) and
  `/store-settings`, a new nav section visible to every store member.
  After creation the new store is selected in the picker and the owner
  lands on settings — pending banner plus already-usable editors —
  rather than the dashboard. Switching stores in the header remounts
  the editors (`key` on store id) so no draft leaks across stores.
  "Create another store" is linked from settings; multi-store owners
  are otherwise the T9.01 picker, as scoped.
- **Visibility mirrors the API exactly**: profile writes are
  owner-only (manager/staff read-only), hours/tiers/zones writes are
  owner/manager (plain staff read-only — they answer "why is delivery
  priced like this?", so the setup is shown disabled, not hidden),
  open/close is any staff. Read-only renderings carry a notice saying
  who can change what. Hiding/disabling is UX; endpoints re-check.
- **No map library** (no-new-deps rule): the pin is twelve city
  presets (city centres, hint says adjust), manual latitude/longitude
  (Devanagari digits accepted), and browser geolocation, validated
  against `NEPAL_BOUNDS` exactly like the API. The form defaults to
  Kathmandu so the pin is never empty.
- **Slug preview is the real derivation**, copied from
  `apps/api/src/modules/stores/slug.ts` including the `store`
  fallback and reserved-word suffix, and unit-tested against those
  cases. An explicit slug is validated client-side (format +
  reserved); a taken explicit slug's 409 `SLUG_TAKEN` lands on the
  slug field. A taken _derived_ slug is suffixed server-side, which
  the preview cannot know — the hint says a number may be added.
  Slug editing is enabled only while `pending`, matching the API.
- **Commission is read-only, with one honest gap**: the value is
  shown from `StoreResponse.commissionRate` in settings and never
  sent. Before creation there is no owner-readable endpoint for the
  platform default (`default_store_commission_pct` lives in admin
  settings; `GET /app/config` does not publish it), so the create
  form explains that the default is copied at creation and shown
  afterwards instead of inventing a number. Publishing it on
  app-config is a possible later API change; not justified here.
- **Status reasons have the same shape of gap**: `StoreResponse`
  carries no suspend/reject reason (it exists only in the admin audit
  log), so the banners name the state precisely — pending, rejected
  (inferred: `closed` with `approvedAt` null), suspended,
  admin-closed, switched off, outside hours, open — and direct the
  owner to support for the reason rather than fabricating one.
  Precedence is lifecycle → switch → hours, unit-tested; the switch
  only renders for an approved store, so the UI never invites the 409. If T9.07 wants owners to see reasons, the API needs a field.
- **Tiers are distance tiers, because that is the API** (T3.04):
  rows are `upToDistanceM` + `fee`, saved as one sync (deletes, then
  updates, then creates, so a freed threshold can be reused in the
  same save). The min-subtotal / free-above knobs are store fields
  and live in the profile form's delivery section. All money is
  decimal strings end to end; normalisation is string arithmetic
  (`500.5` → `"500.50"`, Devanagari digits folded, three decimals
  refused rather than rounded).
- **Zones are the coordinate-list polygon editor** the roadmap
  allowed when the map library is deferred — the API shape is a
  GeoJSON polygon, not radius zones. One `lat, lng` per line,
  point-count preview, ≥3 distinct points, inside Nepal, and
  self-intersection checked client-side (segment crossing) before
  the ring is closed as `[lng, lat]`. The editor edits the exterior
  ring only; holes on an existing zone are carried through an edit
  untouched rather than silently dropped.
- **Hours**: seven days, closed toggle, split intervals (add/remove,
  max 8), close-after-open with no midnight crossing, no overlaps,
  and the all-closed week refused with the reason (an empty grid
  reads as "open 24/7" server-side; closing entirely is the switch).
  An unconfigured store starts from a 06:00–21:00 default week with a
  notice, so saving is deliberate. Dashboard and settings fetch the
  grid so "closed" can distinguish switch from clock.
- **Logo/banner** use the T3.02 grant flow (grant → PUT bytes with
  session+CSRF only when the target is the API itself → confirm →
  `fileKey` on the form), JPEG/PNG/WebP ≤5 MiB checked before the
  grant, local preview, remove = `null` on save. Uploads happen on
  pick, so a confirmed-but-unattached image can exist if the owner
  abandons the form — same standing as web return photos.
- **Dashboard** now carries the store lifecycle: owner-with-no-store
  gets the create call to action (the T9.01 "arrives next task" copy
  is gone), a selected store gets the same status banner + switch as
  settings, and the secure-account panel stays.
- i18n: `console.store.*` (fields/status/hours/tiers/zones/
  validation/cities) plus `console.nav.store-settings` and dashboard
  CTAs, en+ne; Nepali machine-written and unreviewed, as before.

### 2.2 Verification (exact counts)

- Admin unit tests: **57 passed** (6 files; 21 new in
  `store.test.ts` — permissions, slug preview/validity, money
  normalisation, pin bounds + city i18n, draft validation and
  create/update bodies incl. slug lock and no commission field,
  closed-reason precedence, hours rules incl. midnight/overlap/
  all-closed, tier validation + sync plan, zone parse/polygon/
  self-intersection/holes, upload gate + PUT target, store i18n
  coverage — plus nav expectations updated for the new section).
- Lint (eslint + hardcoded-string gate, 27 tsx files), typecheck,
  build: green. New routes `/new-store` and `/store-settings`
  (175 kB first load); unknown section still 404. The running
  console on :3001 was restarted on the new build; both routes 200.
- Shared: rebuilt; `pnpm shared:check-i18n` green (90 error codes,
  en+ne).
- Live API smoke (API on the seeded dev DB, scripted HTTP with the
  console `Origin` header, **28 passed, 0 failed**): owner OTP →
  register → empty `stores/mine` → logo grant/PUT/confirm → create
  store (201 `pending`, commission copied, logo attached) →
  duplicate slug 409 `SLUG_TAKEN` → open-while-pending 409 →
  profile PATCH with slug rename while pending → hours save →
  two tiers → polygon zone → `create-admin` CLI admin (migration
  URL derived from the dev `.env` owner role) → enrollment-required
  login → TOTP enroll → admin approve → picker shows approved/owner
  → owner opens → hours moved outside now (`openNow` false while
  switched on) → toggle close → hours restored → tier/zone PATCH
  after approval → slug change refused after approval. The smoke
  owner/admin/store remain in the dev DB as fixtures.
- Not verified: real-browser interaction (no browser here) —
  geolocation, file picker and form behaviour are covered by the
  pure-logic tests plus the HTTP smoke of the exact endpoints; a
  human pass over `/new-store` in a browser is still worth doing.

---

## 3. T9.03 — Catalog + inventory UI

Product/variant CRUD with image upload, stock list with low-stock
highlighting, restock/spoilage/return/adjustment movement forms, batch
receiving and the near-expiry list, on the T3.06–T3.09 APIs as they
stand. No API change, no new dependencies. Pure logic lives in
`apps/admin/src/lib/catalog.ts` (decimal-string normalisation and
BigInt comparison, product/variant/movement/batch validation mirroring
the API rules, category flattening, low-stock/expiry state, server-rule
→ i18n mapping); screens are `components/catalog.tsx`,
`components/inventory.tsx` and a shared store-section gate
(`components/store-section.tsx`: forbidden panel / no-store panel,
extracted from the T9.02 pattern).

### 3.1 Decisions where the roadmap was silent

- **Routes**: `/catalog` and `/inventory` replace their T9.01
  placeholders (static routes over the dynamic segment). Admin typing
  either URL gets the forbidden panel — the sections are store
  sections in the nav registry and the admin reaches a store through
  Stores (T9.07), even though the API would also answer an admin.
- **Visibility mirrors the API exactly**: every catalog/inventory
  write (product/variant CRUD, movements, threshold, batches) is
  owner/manager in the API, plain staff 403 — so staff see the same
  lists read-only with a notice, and write controls are not rendered.
  Reads (products incl. inactive, variants incl. inactive, inventory,
  movements, batches, near-expiry) are any store member.
- **Movement form cannot offer a refused sign**: the form takes an
  unsigned amount plus the reason (and an add/remove direction for
  `adjustment` only); the signed wire quantity is derived in
  `lib/catalog.ts`. The reason select is `STORE_INVENTORY_REASONS`
  itself, not a copy; history filtering may use every
  `INVENTORY_REASONS` value, including the database-written ones.
- **Batch receiving offers a same-step restock** (checkbox, default
  on): recording a batch alone does not move stock (T3.09), which
  would surprise anyone "receiving" a delivery, so the form can post
  the batch and then a `restock` movement for the same quantity
  (supplier name as the movement note). If the movement fails, the
  batch exists and the error banner says why — the two writes are not
  atomic and the UI does not pretend otherwise. Unticking records the
  batch only.
- **Variant unit select only offers compatible units** (the API's
  compatibility table copied into `lib/catalog.ts`), and picking a
  cross-family unit (g of kg stock, dozen of piece stock) pre-fills
  the exact-conversion `baseQty` with a hint; validation still
  enforces it. `piece` of dozen stock is not offered (the API refuses
  it outright).
- **Product `attributes` are not edited in the console yet** and are
  preserved by omission on PATCH (the API replaces wholesale only
  when sent). Everything else on the product is editable; `baseUnit`
  is shown locked on edit, with the delete-and-recreate explanation.
- **Images**: main + up to 8 extras through the T3.02 grant flow
  (`product_image` purpose), same type/size gate, preview and remove
  as the T9.02 logo upload. Uploads happen on pick, so a
  confirmed-but-unattached image can exist if the form is abandoned.
- **Category picker** is the public category tree flattened with
  depth indentation; a product filed under a since-deactivated
  category (absent from the tree) keeps its value as an explicit
  "not in the public tree" option instead of being silently
  uncategorized on save. The list filter uses the same tree.
- **Stock highlighting is never colour alone**: low-stock rows get an
  accent wash plus a "Low stock" badge, out-of-stock a danger badge,
  near-expiry batches overdue/today/soon badges with the day count.
  Orange is the accent-700 text shade on accent-50/100 washes (prices
  and warnings), lime/fresh never carry text, per §1 brand rules.
- **Product selects** (movement/batch forms) are fed by walking the
  whole inventory list (cursor loop, like T9.02 tiers), so they are
  not limited to the visible stock page.
- i18n: `console.catalog.*` and `console.inventory.*` (forms,
  reasons, batch statuses, validation) en+ne; Nepali machine-written
  and unreviewed, as before.

### 3.2 Verification (exact counts)

- Admin unit tests: **79 passed** (7 files; 22 new in
  `catalog.test.ts` — permissions, decimal normalisation/column-width
  caps/BigInt scaling, category flattening, product validation +
  create/update bodies incl. `baseUnit`/`attributes` omission,
  variant compatibility/exact-conversion/whole-only/step/mrp rules,
  movement reason limiting + signed-quantity derivation, low-stock
  definition + threshold input, batch validation/status coherence/
  expiry states/Kathmandu day, catalog+inventory i18n coverage).
- Repo-wide `pnpm lint` (6/6 tasks; admin hardcoded-string gate ok,
  32 tsx files) and `pnpm typecheck` (6/6) green. Shared rebuilt;
  `pnpm shared:check-i18n` green (90 error codes, en+ne). Admin build
  green: `/catalog` 185 kB and `/inventory` 186 kB first load;
  console restarted on the new build, both routes 200, unknown
  section still 404. Prettier clean on changed files.
- Environment: the cell restart had killed PostgreSQL and the API;
  restored with the proven recipe (cached debs → `/tmp/pgroot`,
  fresh `initdb` — `/tmp/pgdata` had not survived — `db:up`,
  `db:verify` green incl. concurrency 13, `db:test-create`). API
  restarted on :4000 with dev-placeholder secrets from
  `apps/api/.env.example` plus DB URLs derived from the gitignored
  root `.env`; console on :3001.
- Live API smoke (scripted HTTP with the console `Origin` header,
  exact calls the UI makes, **50 passed, 0 failed**): owner OTP →
  register → create store (pending) → `create-admin` CLI admin →
  enrollment-required login → TOTP enroll → approve → owner opens →
  category tree → product-image grant/PUT/confirm → create product
  (image + category) → duplicate name 409 `PRODUCT_NAME_TAKEN` →
  pack + kg variants → list shows min price → **customer catalog
  before restock: `inStock` false, both variants `availableUnits`
  "0"** → inventory zero/no alert → threshold 5.000 → `lowStock`
  true + `?lowStock=true` lists it → **restock 10.500 → customer
  catalog `inStock` true, pack `availableUnits` "21", kg "10.5"**
  (the T9.03 acceptance) → spoilage −0.500 → adjustment −1.000 →
  return +0.500 → `sale` reason 422 → spoilage beyond stock 409
  `OUT_OF_STOCK` → history newest-first → batch receive (expiry
  +2 days) + same-step restock → near-expiry lists it → per-product
  batch list → remaining PATCH → discard → variant price PATCH →
  deactivate (DELETE) → inactive in management list → reactivate →
  product PATCH → staff provisioned → reset-password first login →
  staff reads inventory/near-expiry, movement and product writes
  403 → product soft-delete leaves the management list. Smoke
  owners/admins/stores remain in the dev DB as fixtures.
- Not verified: real-browser interaction (no browser here) — file
  picker, form behaviour and highlighting are covered by the
  pure-logic tests plus the HTTP smoke of the exact endpoints; a
  human pass over `/catalog` and `/inventory` in a browser is still
  worth doing.

---

## 4. T9.04 — Order operations UI

Live queue by status with polling + sound/badge on new pending, order
detail with the weighing bench, accept/reject/preparing/ready,
reject-with-reason, and returns review, on the T4.09/T5.06 APIs as
they stand. No API change, no new dependencies. Pure logic lives in
`apps/admin/src/lib/orders.ts` (queue grouping, new-pending diff,
permissions, actions-by-status, BigInt weighing tolerance mirroring
`store-orders.rules`, base-unit equivalents, reason/note validation,
return walk); screens are `components/orders.tsx` (queue + tabs),
`components/order-detail.tsx` (bench), `components/returns-review.tsx`
and the shell-level `components/pending-orders.tsx` (badge/sound).

### 4.1 Decisions where the roadmap was silent

- **Routes**: `/orders` (queue, with returns review as the
  `?tab=returns` tab — the nav registry has one store orders section)
  and `/orders/[orderId]` (detail bench). Admin typing either gets
  the forbidden panel, as with catalog/inventory.
- **"Cancel with reason" is reject-with-reason**: the API has no
  store cancel after acceptance by design (T4.09 — once accepted the
  exit is the customer's cancel or support). The UI offers reject
  (required reason, shown to the customer) while pending and says
  plainly afterwards that the store can no longer cancel, instead of
  a button that would 409.
- **Visibility mirrors the API exactly**: any store member operates
  (accept/preparing/weigh/ready; return schedule-pickup/receive);
  reject and return approve/reject/complete are owner/manager
  (plain staff 403, controls not rendered, with a note saying who
  decides).
- **Polling** (ADR 0022): queue and detail re-read every 12 s, nav
  badge every 20 s, all paused while the tab is hidden and resumed
  on return, in-flight-guarded so polls never stack. The store
  queue/detail carry no ETag yet (ADR 0022 names this extension), so
  no `If-None-Match` is sent — recorded gap, not faked. Queue polls
  walk up to 5×100 rows so grouping is complete; detail polls stop
  at terminal states and never clobber weighing drafts (separate
  state).
- **Sound/badge**: the shell provider polls the pending queue
  console-wide, so the nav badge, `(n)` document title, aria-live
  announcement and beep work on any page. First load/store switch is
  a silent baseline (unit-tested diff). The beep is a Web Audio
  two-tone oscillator (no asset/deps), only after a user interaction
  (autoplay policy), degrading silently; mute toggle on the queue
  persists in localStorage.
- **Weighing tolerance hint**: `weight_tolerance_pct` is not
  published to store clients (admin settings only), so the UI
  pre-validates COD against the seeded 5% and prepaid against 0%
  excess, showing the per-line maximum and blocking over-tolerance
  with the explanation before any request; the server refusal
  (`WEIGHT_TOLERANCE_EXCEEDED`) is still surfaced on the line and in
  the banner if an admin has tightened the setting. Publishing the
  setting to store clients is a possible later API change.
- **Base unit + sold unit**: the order-item snapshot carries no
  variant `baseQty`, so beside the sold unit the UI shows the exact
  unit conversion (kg↔g, dozen↔piece, litre→ml; bunch/pack have
  none) in BigInt/string arithmetic — not stock arithmetic, which
  the snapshot cannot support. Recorded gap.
- **Keyboard bench**: each weighing line is a labelled form; Enter
  saves and focus advances to the next unweighed line; ready stays
  disabled with the remaining count until every line is weighed
  (`0` counts). Status is never colour alone (labelled badges).
- **Privacy**: the delivery code is never returned by the store API
  and never displayed/logged; customer phone/address render only as
  the detail returns them; precise lat/lng are not shown (distance
  only). Return evidence photos download only for customer/admin, so
  the store sees the photo count — recorded gap.
- i18n: `console.orders.*` and `console.returns.*` en+ne; Nepali
  machine-written and unreviewed, as before.

### 4.2 Verification (exact counts)

- Admin unit tests: **93 passed** (8 files; 14 new in
  `orders.test.ts` — permission mirror, single-transition actions,
  return walk, queue grouping, new-pending baseline/diff, poll/sound
  predicates, tolerance boundary in exact BigInt incl. the 2.100/
  2.101 kg edge, weigh validation incl. Devanagari digits and
  zero/under, ready gating, base-unit equivalents, reason/note
  rules, orders+returns i18n coverage en+ne).
- Repo-wide `pnpm lint` (6/6; admin hardcoded-string gate ok, 39 tsx
  files) and `pnpm typecheck` (6/6) green. Shared rebuilt;
  `pnpm shared:check-i18n` green (90 error codes, en+ne). Admin
  build green: `/orders` 190 kB and `/orders/[orderId]` 189 kB
  first load; console restarted on the new build, both routes 200,
  unknown section still 404. Prettier clean on changed files.
- Live API smoke (scripted HTTP with the console `Origin` header,
  exact calls the UI makes, **55 passed, 0 failed**): owner OTP →
  register → create store → `create-admin` CLI admin →
  enrollment-required login → TOTP enroll → approve → open →
  delivery tier → returnable product + kg variant → restock → staff
  provisioned → reset-password first login → customer OTP signup →
  address → **COD order 2 kg placed (total 250.00, delivery code
  returned once)** → queue pending-first + pending-filter poll →
  staff detail (no delivery code in the payload) → staff accept →
  double-accept 409 → preparing → ready-before-weigh 409 →
  **over-tolerance weigh 2.200 refused `WEIGHT_TOLERANCE_EXCEEDED`**
  → weigh at the 2.100 ceiling (total follows to 260.00) →
  **ready_for_pickup (pending→ready acceptance)** → second order:
  staff reject 403 → owner reject with trimmed reason → third order
  customer-cancelled with reason → queue statuses reflect all three
  → rider signup/onboard/documents/KYC-approve/online → claim →
  pickup → code verify → delivered (COD paid) → customer return
  claim → review queue → staff approve 403 → owner approve with
  note → staff schedule-pickup/receive → staff complete 403 → owner
  complete (refund queued) → second claim → owner reject with
  reason. Smoke fixtures remain in the dev DB, as before. Two
  earlier smoke attempts hit a rider-phone-prefix validation error
  and then the per-IP rate limit (429) from back-to-back runs; the
  recorded run is the clean one after the window reset.
- Not verified: real-browser interaction (no browser here) — sound,
  keyboard focus advance, title/nav badge and form behaviour are
  covered by the pure-logic tests plus the HTTP smoke of the exact
  endpoints; a human pass over `/orders` in a browser (including
  hearing the beep and weighing with Enter only) is still worth
  doing. Prepaid over-weigh refusal is unit-tested client-side and
  enforced server-side, but the smoke drove COD only.

---

## 5. T9.05 — Store money UI

Offers CRUD + approval status, settlements list/detail and the sales
report, on the T4.06/T6.09/report APIs as they stand. No API change,
no new dependencies. Pure logic lives in
`apps/admin/src/lib/store-money.ts` (permission predicates, offer
validation mirroring the merged-state rules, Kathmandu wall-clock
conversion, material-edit detection, signed BigInt-paisa money,
settlement reconciliation, sales range rules + CSV); screens are
`components/offers.tsx`, `components/settlements.tsx`,
`components/sales.tsx` and shared `components/money-shared.tsx`
(formatters/badges). Routes `/offers`, `/settlements`,
`/settlements/[settlementId]`, `/sales` replace their T9.01
placeholders.

### 5.1 Decisions where the roadmap was silent

- **Role mirror is per endpoint, checked against the operation
  descriptions**: offer management reads answer any store member, so
  plain staff see offers read-only (writes owner/manager, 403 —
  controls not rendered, notice shown); settlements are
  owner/manager only (nav hidden for staff, direct URL — list and
  detail — answers the forbidden panel, API 403); the sales page
  stays owner/manager in the console even though the endpoint would
  answer plain staff (the T9.01 stricter-UI decision; the smoke
  asserts the endpoint's 200 so the gap is on record, and the page
  carries no commission/net figures either way). Managers get full
  money access, matching the API. An admin typing `/offers` or
  `/settlements` gets the placeholder — the platform variants
  (approval queue, settlement creation) are T9.07; `/sales` is a
  store section, so admin gets the forbidden panel.
- **Offer form sends the full merged state** on PATCH. The API
  compares values, so restating unchanged fields is a no-op and an
  `isActive`-only change never re-pends; a material edit of an
  approved/rejected offer shows a warning before saving and the
  saved-note says it went back for approval when the response
  confirms `pending`. `isMaterialOfferEdit` mirrors
  `changedOfferFields` client-side for that warning. Deactivate is
  the DELETE (confirm step, approval untouched); reactivate is the
  `isActive: true` PATCH. `fundedBy` is never sent (store-funded by
  rule).
- **Rejected offers show no reason, because the API exposes none**:
  `OfferResponse` has `approval`/`approvedBy` but no decision
  reason (it lives only in the admin audit log, like the T9.02
  store-status gap). The UI names the state, directs the owner to
  support, and offers the edit-to-resubmit path. If T9.07 wants
  owners to see reasons, the API needs a field.
- **Validity windows are typed in Kathmandu wall-clock**
  (`datetime-local`, fixed UTC+05:45 arithmetic — no tz database,
  impossible dates refused rather than rolled) and sent as ISO
  instants; list rendering shows Kathmandu time. Targets are a
  one-kind picker (all / products walked from the management list /
  category tree with depth); switching kind clears the other kind's
  ids, and targets no longer listed (deleted product, deactivated
  category) stay visible and removable instead of being silently
  dropped on save. Usage limits are explicit: empty = unlimited,
  new offers start at 1 per customer (the API default, shown rather
  than implied).
- **Settlements render the server's figures as sent** (gross,
  commission, refunds, adjustment, net — signed decimal strings,
  BigInt paisa for the reconcile cross-check line only, never a
  recomputed total). The store's commission rate is shown read-only
  with the set-by-platform explanation. `reference` is the payment
  reference an admin recorded for the store to reconcile against;
  there is no `account_ref`/bank field on the wire to mask. Detail
  rows show order number, delivered time, gross/commission/net and
  the released-for-re-settlement badge on failed batches.
- **Sales report**: Kathmandu-day range with 7/30/90-day presets,
  client validation mirroring the endpoint (inverted/over-366-day
  refused with the reason before any request), server totals
  authoritative, daily table newest-first (CSV keeps the server's
  oldest-first order), top products with quantities. The CSV is
  generated client-side from the already-fetched report (roadmap
  exit note: exports beyond CSV of reports are out of scope; no new
  endpoint). Headers are fixed English column names matching the
  API fields — a data file, not UI copy.
- i18n: `console.offers.*`, `console.settlements.*` and
  `console.sales.*` en+ne; Nepali machine-written and unreviewed,
  as before. Orange is accent-700 text for the discount figure
  (offers/prices, its reserved use); status is never colour alone.

### 5.2 Verification (exact counts)

- Admin unit tests: **117 passed** (9 files; 24 new in
  `store-money.test.ts` — permission mirror, signed paisa,
  Kathmandu conversion incl. impossible-date refusal, offer
  validation per discount type/free-delivery cap/code/window/usage
  limits/targets incl. Devanagari digits and refuse-not-round,
  create/update bodies incl. no `fundedBy`, material-edit detection,
  window state, settlement reconciliation + item net sum, sales
  range/presets/CSV exact output, money i18n coverage en+ne).
  Nav tests already pinned staff money-nav absence and URL-forcing
  refusal for `settlements`/`sales` (T9.01) and still pass.
- Repo-wide `pnpm lint` (6/6; admin hardcoded-string gate ok, 47
  tsx files) and `pnpm typecheck` (6/6) green. Shared rebuilt;
  `pnpm shared:check-i18n` green (90 error codes, en+ne). Admin
  build green: `/offers` 197 kB, `/settlements` +
  `/settlements/[settlementId]` 191 kB, `/sales` 191 kB first load;
  console restarted on the new build, all four routes 200, unknown
  section still 404. Prettier clean on changed files.
- Live API smoke (scripted HTTP with the console `Origin` header,
  exact calls the UI makes, **69 passed, 0 failed**): owner OTP →
  register → create store (commission rate 10.00 copied) →
  `create-admin` CLI admin → enrollment-required login → TOTP
  enroll → approve → open → tier → product/variant/restock → staff
  - manager provisioned, reset-password first logins → invalid
    offers refused with field errors (150% 422, free-delivery cap
    422, ends≤starts 422) → owner creates offer **pending** →
    duplicate code 409 `COUPON_CODE_TAKEN` → pending-filter
    management list shows it, public list hides it → **staff reads
    offers, create/edit/deactivate all 403** → manager creates offer
    → admin rejects → owner sees `rejected` (asserted: no reason
    field on the wire) → edit resubmits to pending → admin approves →
    public list shows it → material edit re-pends → re-approve →
    deactivate (approval untouched) → reactivate without re-approval
    → product-targeted offer → customer COD order 2 kg (250.00) →
    staff accept/preparing/weigh/ready → rider KYC/online/claim/
    pickup/code/delivered → **sales today exact: revenue 200.00,
    delivered 1, placed 1, daily row + top product (200.00,
    2.000 kg)** → manager sales 200, staff sales endpoint 200
    (stricter-UI gap, above), inverted range 422 → owner settlements
    empty, **staff list 403** → admin candidates (gross 200.00) →
    admin creates settlement (gross 200.00, commission 20.00, net
    180.00) → owner pending list + detail (one item, exact net,
    period) → manager detail 200, **staff detail 403** → admin
    processes paid with reference → owner paid list shows it.
    Earlier smoke attempts hit a bad phone prefix and then the
    per-IP OTP daily cap (30/day, exhausted by the day's T9.03–T9.05
    smokes); the dev API was restarted with the cap raised in its
    dev-only `/tmp/api.env` (`OTP_DAILY_CAP_PER_IP=200`) and the
    recorded run is the clean one. Smoke fixtures remain in the dev
    DB, as before.
- Not verified: real-browser interaction (no browser here) — form
  behaviour, target picker, CSV download and the staff forbidden
  panel rendering are covered by the pure-logic/nav tests plus the
  HTTP smoke of the exact endpoints; a human pass over `/offers`,
  `/settlements` and `/sales` (including as staff, typing the URLs)
  is still worth doing.

---

## 6. T9.06 — Staff management UI

Staff list/create/role/remove plus first-login guidance, on the
T3.03 provisioning API as it stands (ADR 0015). No API change, no new
dependencies. Pure logic lives in `apps/admin/src/lib/staff.ts`
(permission predicates, draft validation mirroring
`CreateStoreStaffBodySchema`, conflict→field-error mapping,
managers-first sorting/counts, status tones, new-vs-reused guidance);
the screen is `components/staff.tsx` and route `/staff` replaces its
T9.01 placeholder. First-login guidance also lands where staff
actually arrive: a hint on the login page and a getting-started card
(order-queue link) on the store-staff dashboard.

### 6.1 Decisions where the roadmap was silent

- **There is no temporary password to show once.** ADR 0015/T3.03
  provision a passwordless `store_staff` account; first login is the
  `reset_password` SMS-code flow shipped in T9.01 (staff set their own
  password — the owner never sees or chooses it, and the smoke proves
  password login is 401 before that reset). So the "show-once
  credentials" surface is instead a post-create guidance panel: what
  to tell the person, the four steps with their exact number, and a
  copy-steps affordance (the copied text contains no secret). The
  panel differs by `userCreated`: a new account gets the first-login
  steps; a reused account (same person, another store or re-added) is
  told to sign in with the password it already has. The steps also
  sit permanently at the foot of the staff screen for owners/managers
  re-explaining them later.
- **Role mirror is per endpoint, checked against the controller +
  service**: list is owner/manager (plain staff 403 in the service);
  create/re-role/remove are owner-only, so a manager sees the list
  read-only with a notice and no controls; the platform admin is not
  in the guard's role list at all (403), so `/staff` is a store
  section and an admin typing it gets the forbidden panel, not a
  platform variant. Plain staff keep the T9.01 nav absence +
  forbidden panel. Another owner gets the ownership 404.
- **"Pending first login" cannot be shown, so it is not faked.**
  `userStatus` is the account status and a freshly provisioned
  account is already `active` before its password exists; the wire
  has no has-password/last-login field. The list therefore badges the
  honest account status (active/pending verification/suspended/
  deleted) and `userCreated` on the create response is the only
  new-vs-reused signal. Gap for a later API task if owners need a
  "hasn't signed in yet" marker: expose e.g. `passwordSet` on
  `StoreStaffResponse`. First-login landing guidance is likewise not
  detectable, so the dashboard getting-started card shows for every
  `store_staff` session with a selected store rather than only the
  first.
- **Removal is membership-only, and the confirm says so**: access to
  this store ends immediately (the removed session's next queue call
  is refused), while the account, password, past work and other
  stores' memberships survive, and re-adding the same number reuses
  the account (`userCreated: false`, no new password). Role flips
  confirm with the standing gained/lost spelled out (manager: offers
  editing, settlements, sales, staff list; never staff writes). The
  owner is never a staff row, so there is no self/owner removal case
  in the UI; the API answers 404 for the owner's id (smoke-proved).
  Confirms are inline `alertdialog` regions (initial focus on
  Cancel, Esc cancels), following the offers-deactivate shape.
- **Conflicts land on the phone field**: `STORE_STAFF_EXISTS`,
  `ROLE_MISMATCH` (number belongs to a customer/rider/owner account —
  the message says to use a different number) and
  `ACCOUNT_STATUS_CONFLICT` (inactive staff account) map to field
  errors with the banner as backstop; a phone already on the visible
  list is refused client-side with the same wording. Client
  validation mirrors the schema exactly (name trimmed 1–255, Nepali
  mobile in any accepted spelling incl. Devanagari digits, role
  manager/staff) and the create body sends only
  `fullName`/`phone`/`role` — no password, no email (the API accepts
  neither). The list shows the full E.164 number because the API
  deliberately shows it to the owner/manager who provisioned them;
  nothing beyond API fields is rendered or logged.
- i18n: `console.staff.*` plus `console.auth.firstTimeStaff` and
  `console.dashboard.staffStart*` en+ne; Nepali machine-written and
  unreviewed, as before. Status is never colour alone; orange is not
  used on this screen (no offers/prices).

### 6.2 Verification (exact counts)

- Admin unit tests: **136 passed** (10 files; 19 new in
  `staff.test.ts` — permission mirror incl. admin exclusion, draft
  validation incl. Devanagari digits/255 cap/already-on-list in any
  spelling, create body exact keys, conflict + validation-field
  mapping, managers-first sort/counts, status tones, guidance
  selection, staff i18n coverage en+ne). Nav tests already pinned
  staff-section absence/forbidden for plain staff (T9.01) and still
  pass.
- Repo-wide `pnpm lint` (6/6; admin hardcoded-string gate ok, 49 tsx
  files) and `pnpm typecheck` (6/6) green. Shared rebuilt;
  `pnpm shared:check-i18n` green (90 error codes, en+ne). Admin
  build green: `/staff` 192 kB first load; console restarted on the
  new build, `/staff`/`/login`/`/dashboard` 200, unknown section
  still 404, and the login SSR carries the first-time-staff hint.
  Prettier clean on changed files.
- Live API smoke (scripted HTTP with the console `Origin` header,
  exact calls the UI makes, **66 passed, 0 failed**): owner OTP →
  register → create store → `create-admin` CLI admin →
  enrollment-required login → TOTP enroll → approve → open → tier →
  product/variant/restock → staff list empty → owner creates plain
  staff (**201, `userCreated: true`, account `active`, E.164, no
  password field**) → duplicate phone 409 `STORE_STAFF_EXISTS` →
  owner-phone 409 `ROLE_MISMATCH` → invalid phone/blank name/bad role
  422 → owner creates manager → list shows both → **staff password
  login before reset 401 (no temp password)** → staff + manager
  first logins (`reset_password` code → set password → login,
  `myRole` staff/manager) → plain staff list/create/re-role/remove
  all **403**, settlements 403 → manager list 200 read-only,
  create/re-role/remove **403** → admin list **403** → customer COD
  order → **created staff queue lists it, accept → preparing
  (acceptance)** → owner promotes staff→manager → staff list +
  settlements now 200 → demote manager→staff → list 403 again →
  same-role PATCH no-op 200 → remove/re-role the owner 404, owner
  still owner → other owner list/create 404 → remove member 204 →
  list drops them, their session has no stores and queue access is
  refused, account+password still log in → re-add same phone
  `userCreated: false`, staff again with no new password → same
  account added to a second store `userCreated: false`. Earlier
  attempts hit the global 120/min IP limit and the 20/15-min
  console-login IP limit from back-to-back reruns (plus one bad
  phone prefix); the dev API was restarted with the same
  `/tmp/api.env` (raised OTP cap preserved) and the recorded run is
  the clean one. Smoke fixtures remain in the dev DB, as before.
- Not verified: real-browser interaction (no browser here) — form
  behaviour, copy-to-clipboard, confirm focus/Esc and the
  staff/manager/admin forbidden-or-read-only renderings are covered
  by the pure-logic/nav tests plus the HTTP smoke of the exact
  endpoints; a human pass over `/staff` (as owner, manager and plain
  staff typing the URL) is still worth doing. The
  `ACCOUNT_STATUS_CONFLICT` field mapping is unit-tested only — the
  smoke did not suspend a staff account to trigger it live.

---

## 7. T9.07 — Admin operations UI

Dashboard queue cards, store approval, offer approval, rider KYC
review with signed-URL document viewer, user management, refunds
processing, rider payouts + COD remittance, settlements creation,
on the Phase 3–7 admin APIs as they stand. No API change, no new
dependencies. Pure logic lives in `apps/admin/src/lib/admin-ops.ts`
(queue mapping/ages, decision validation mirroring the API
schemas, money/commission inputs, lifecycle action tables, KYC
blockers, user-action predicates, settlement period/selection
arithmetic); screens are `components/admin-*.tsx` with a shared
admin gate + decision confirm (`admin-shared.tsx`). Routes
`/queues`, `/stores`, `/kyc`, `/users`, `/refunds`, `/payouts`
replace their T9.01 placeholders; `/offers` and `/settlements`
render the platform variants for admins (the T9.05 store variants
are untouched); the admin dashboard carries the queue cards.

### 7.1 Decisions where the roadmap was silent

- **Every destructive action confirms with its audit consequence.**
  One `DecisionConfirm` (the T9.06 alertdialog pattern: initial
  focus on Cancel, Esc cancels) carries consequence copy, the
  audit-log note, and the reason/reference fields exactly as the
  API schema requires them: reason required for store
  suspend/close, KYC reject, user suspend/reactivate, anonymise,
  refund fail, payout reject, settlement fail, return reject;
  optional for approvals; reference required for COD remittance,
  optional for payout/settlement processing; no body for refund
  processing. Client validation mirrors the schemas (trim,
  500/100 caps, money/commission regexes, Devanagari digits
  folded, refuse-not-round); server refusals render inside the
  panel, which stays open.
- **Queue cards cover all ten queues; seven have worklists.**
  Stores/offers/KYC/refunds/returns/payouts/settlements link to
  their worklists with counts, oldest-wait ages, the refunds
  > 48h stale subset and the stale-ready threshold. Failed
  > deliveries (confirm per store), stale-ready orders (manual
  > assign rescue) and support issues (audit drill-down, T9.08)
  > have no console worklist in the API, so their cards explain the
  > rescue path instead of linking to a placeholder — recorded gap,
  > not faked. The returns worklist lives on `/queues`: the global
  > admin list (T7.04) with approve/reject through the store return
  > routes' admin override (T5.06), the one decision surface.
- **Store rejection is closing a pending store** — there is no
  reject endpoint; the button says "Reject application" and the
  confirm explains the owner sees a closed store and must ask
  support for the reason (the T9.02 gap stands). Approve covers
  reinstate/reopen with their own labels/copy. Commission is
  editable in any status, future settlements only.
- **KYC documents are fetched on demand and never persisted.**
  The detail read mints signed URLs (≤5 min); the screen shows
  expiry, opens documents in a new tab (`noopener noreferrer`),
  offers a refresh for expired links, and stores/logs nothing.
  Identity numbers render masked as sent. Approval blockers
  (missing/rejected required documents, expired licence) are
  surfaced before the server has to refuse; the server still
  judges. Per-rider commission + bonus editing rides the detail.
- **Payout account references stay masked — no reveal exists.**
  Phase6-notes §8.3 left an audited reveal as the owed decision;
  the API still returns only `accountRefMasked` for every role,
  so there is nothing to reveal from the console. The screen
  displays the mask and tells the admin to pay from the reference
  operations already holds, then record the payment reference.
  Building the reveal endpoint is a future API task if operations
  need it; the ciphertext makes it possible without a schema
  change. Likewise **no admin rider-balance read exists**, so COD
  outstanding cannot be shown on the remittance form; the form
  says to confirm it with the rider, partial remittances are
  allowed, and over-remittance is refused server-side
  (`COD_REMITTANCE_EXCEEDS_OUTSTANDING`, smoke-proved).
- **Anonymisation is the strongest confirm**: type the account
  name exactly + required reason, with irreversibility, the
  scrub scope, retained anonymised ledgers, re-registration
  possibility and all-at-once blocker reporting spelled out.
  Self/other-admin targets get no actions (the API 403s both),
  with the explanation shown. Search mirrors the API (≥3 chars,
  phone suffix ≥4 digits, answers masked).
- **Settlements creation previews, the database decides.** Store
  - Kathmandu period picker (default last 30 days), candidates
    walked whole (bounded), tick up to 200, exact BigInt-paisa
    preview sums of the server's per-order figures, pending-refund
    warning, optional refund-deduction override and signed
    adjustment (magnitude/net rules pre-validated), client-minted
    idempotency key per creation. Overlap is judged server-side
    and the 409 `SETTLEMENT_CONFLICT` surfaces as sent
    (smoke-proved). Failing a batch releases its orders back to
    candidates (smoke-proved).
- **Refunds**: pending queue oldest-first with age + >48h stale
  badge, amount/method/destination/customer as sent, process
  with the provider-accepted-still-pending outcome named in the
  saved note, fail with the customer-visible reason required.
- i18n: `console.admin.*` (common/validation/queues/stores/
  offers/kyc/users/refunds/payouts/settlements) plus
  `console.roles.customer/rider` and the dashboard admin help,
  en+ne; Nepali machine-written and unreviewed, as before.
  Orange appears only on the offer discount figure and warning
  badges; status is never colour alone.

### 7.2 Verification (exact counts)

- Admin unit tests: **168 passed** (11 files; 32 new in
  `admin-ops.test.ts` — admin predicate, queue mapping/hrefs/
  stale+threshold carriage/worklist total/ages, reason/reference
  validation, money/commission/bonus inputs incl. Devanagari
  digits, store/KYC/document/return action tables, KYC blockers
  - signed-URL expiry, user search/protection/type-to-confirm,
    refund/payout/settlement decidability + stale rule, settlement
    period/default/selection totals/create validation, admin i18n
    coverage en+ne).
- Repo-wide `pnpm lint` (6/6; admin hardcoded-string gate ok, 64
  tsx files) and `pnpm typecheck` (6/6) green. Shared rebuilt;
  `pnpm shared:check-i18n` green (90 error codes, en+ne). Admin
  build green: `/queues` 211 kB, `/stores` 211 kB, `/kyc` 212 kB,
  `/users` 211 kB, `/refunds` 210 kB, `/payouts` 211 kB,
  `/offers` 218 kB, `/settlements` 214 kB, `/dashboard` 212 kB
  first load; console restarted on the new build, all nine routes
  200, unknown section still 404. Prettier clean on changed
  files.
- Live API smoke (scripted HTTP with the console `Origin` header,
  exact calls the UI makes, **97 passed, 0 failed**): CLI admin →
  enrollment-required login → TOTP enroll → queues baseline
  (stores 9, offers 6, riderKyc 0, refunds 3, returns 2,
  riderPayouts 0, settlements 1, failedDeliveries 0,
  staleReadyOrders 3, supportIssues 0 — earlier smokes' fixtures)
  → owner + pending store (stores queue baseline+1) → commission
  12.50 → approve → open/tier/product/restock → second store
  close-without-reason 422 → reject application → reopen →
  suspend → reinstate → staff provisioned → **staff 403 on all
  nine admin worklist endpoints, owner 403 on queues** → two
  pending offers → admin queue (oldest) → approve one, reject
  one → rider onboard + documents → KYC queue masked identity →
  detail signed URLs + expiry present (values never printed) →
  document approve → rider commission/bonus → KYC approve →
  second rider reject-without-reason 422 → reject with reason →
  customer + two delivered COD orders (250.00 each) →
  over-remittance 422 → COD remittance 500.00 recorded → payout
  request (masked `****5678`) → queue/detail (2 earnings) →
  process paid 100.00 with reference → return claim → admin
  returns queue → admin approve via store-route override → walk
  → refund queued → refund queue/detail → process → second claim
  admin-rejected → third claim → refund fail without reason 422
  → fail with reason → candidates (gross 400.00, commission
  50.00 at 12.5%) → settlement create (200.00/25.00) → queue/
  detail → process paid → second batch → **overlap 409
  `SETTLEMENT_CONFLICT`** → fail batch → order back in
  candidates → re-create → process paid → user search by phone
  suffix (masked) → detail (wallet 0.00, no credential fields) →
  suspend without reason 422 → suspend → reactivate →
  anonymise-with-wallet-balance 409
  `ACCOUNT_ANONYMISATION_BLOCKED` → anonymise fresh account →
  absent from search → **all seven worklist queues drained back
  to baseline exactly**. Two earlier attempts hit the global
  120/min IP limit and a smoke-side wrong method on the
  user-status route (PATCH; the typed client was already right);
  the recorded run is the clean one. Smoke fixtures remain in
  the dev DB, as before.
- Not verified: real-browser interaction (no browser here) —
  signed-URL document rendering in a tab, confirm focus/Esc,
  type-to-confirm and form behaviour are covered by the
  pure-logic tests plus the HTTP smoke of the exact endpoints; a
  human pass over the admin screens (including opening a KYC
  document and typing an admin URL as staff) is still worth
  doing. Provider-destination refund processing (still-pending
  outcome) is copy-covered only; the smoke drove wallet
  refunds. Failed-delivery/stale-ready/support queues remain
  count-only until their worklists exist.

---

## 8. T9.08 — Admin platform UI

Category tree editor, banners, typed platform settings, audit-log
browser and the overview/riders/payments reports, on the Phase 3/5/7
admin APIs as they stand. No API change, no new dependencies. Pure
logic lives in `apps/admin/src/lib/platform.ts` (category tree/cycle/
depth rules, banner link/window validation, the settings registry,
audit filter building + payload redaction rendering, report ranges
and CSVs); screens are `components/admin-categories.tsx`,
`admin-banners.tsx`, `admin-settings.tsx`, `admin-audit.tsx`,
`admin-reports.tsx` with a shared image-upload field
(`admin-platform-shared.tsx`). Routes `/categories`, `/banners`,
`/settings`, `/audit`, `/reports` replace their T9.01 placeholders;
all five are admin-only in the nav registry, answer the forbidden
panel to store roles typed by URL, and every endpoint re-checks
server-side (smoke-proved 403s).

### 8.1 Decisions where the roadmap was silent

- **Settings forms are generated from a mirrored registry, not raw
  JSON and not the API description.** `GET /admin/settings` returns
  key/value/default/description/updatedAt/updatedBy but no type
  metadata, so the control type and bounds live in a typed registry
  in `lib/platform.ts` mirroring `admin-settings.rules.ts` (the
  11-key catalog, in order) and the per-key Zod bounds
  (`admin-settings.schema.ts`): boolean switches for
  `cod_enabled`/`maintenance_mode`; percent inputs for the two
  default commissions (0–100, ≤2 decimals, refuse-not-round) and
  weight tolerance (0–50; the API sets no precision cap and the
  weighing consumer judges milli-percent, so the form allows 3
  decimals and refuses a fourth it would round); bounded integers
  (accept timeout 5–1440, dispatch radius 100–50000, stale-ready
  alert 5–240); a Nepali-mobile phone input for `support_phone`
  (normalised to E.164, empty clears); an en/ne select for
  `default_language`; and an Android+iOS dotted-triple pair for
  `min_app_version`, saved together. Devanagari digits fold in every
  numeric input. Unit tests pin the registry's key order/coverage:
  a key the API returns that the registry does not know renders
  read-only with an explanation (never an unsafe editor, never a
  crash), and a registry key the API stops returning simply does
  not render. Settings group by domain (availability, money
  defaults, operations, apps/support); each save patches exactly
  one key so the confirm and the audit row cover exactly what
  changed; current value, seeded default and last-changed time
  render beside each control. The dangerous availability toggles
  (maintenance, COD) confirm through `DecisionConfirm` with the
  consequence spelled out; other settings save directly.
- **Categories: the flat list is walked whole and rendered as the
  tree.** The admin list is keyset-paged flat (inactive included);
  the screen walks it (bounded) and builds the three-level tree,
  siblings in the API's order. The parent picker only offers
  cycle/depth-safe parents (self/descendant and subtree-height
  judged client-side exactly as the API judges them; the API
  re-judges and its 422s are smoke-proved). Slug is optional on
  create (derived, suffixed when taken) and editable on edit;
  sort order is a bounded integer (blank appends on create);
  the image rides the `category_image` grant → PUT → confirm flow
  and attaches by `fileKey`, removable to `null`. Deactivate is
  the DELETE with a confirm naming the subtree consequence;
  reactivate is the PATCH back — children keep their own flags, so
  the subtree restores exactly (smoke-proved against the public
  tree). "Add subcategory" hides at level 3.
- **Banners: image by upload id, link pair judged as a pair.**
  The `banner_image` upload attaches by `imageUploadId` (the API's
  shape; categories attach by `fileKey`), replaceable but never
  clearable. Link types are the API's six; `category` links pick
  from the admin category list, other entity links take the target
  UUID, `url` is https-only with the API's exact rule mirrored
  client-side, and the pair always travels together on PATCH so a
  half-pair 422 cannot be constructed. Window bounds are Kathmandu
  `datetime-local` values, either open-ended; state
  (live/scheduled/expired/inactive) is the server's derived value,
  badged with its label, never colour alone. The list filters by
  state and link type and pages by cursor. Deactivate/activate and
  delete both confirm; delete's copy names the permanence and the
  audit record.
- **Audit browser: closed vocabularies, inclusive days, redacted
  detail.** Action/entity-type selects offer exactly the API's
  allowlists (catalog + DB-trigger spellings, mirrored in
  `lib/platform.ts` and pinned by tests); entity/actor ids are
  UUID-validated client-side; the UI's inclusive Kathmandu days
  become the API's half-open instants (`to` = midnight after the
  last day). Rows page by cursor, newest first, and expand to
  before/after key/value lines rendered as the API redacts them —
  plus a console-side second net that withholds secret-shaped keys
  if one ever crosses (the server's key families, mirrored and
  unit-tested). The actor renders as name/role/masked phone, or
  "System"; there is no write path. The support-issues queue card
  (T9.07) now has its drill-down: filter `action=order.report_issue`.
- **Reports: one range, three tabs, server totals, client CSV.**
  The T9.05 sales pattern: Kathmandu-day range with last-7/30/90
  presets, 366-day cap validated client-side, money rendered from
  the server's decimal strings and never recomputed. Overview
  labels the placed vs delivered cohorts (the two delivered counts
  can differ, and the copy says why); riders and payments label
  their current values (COD outstanding, pending refunds, wallet
  liability, reconciliation findings) as current beside the range,
  with truncated lists saying so. Each tab downloads a client CSV
  of the already-fetched rows (roadmap exit note; no export
  endpoint). Reconciliation findings render in full — mismatched
  orders/wallets and stale refunds — report-only, as the API
  intends.
- i18n: `console.platform.*` (common/categories/banners/settings/
  audit/reports, including per-setting label+help for all 11 keys)
  in en+ne; Nepali machine-written and unreviewed, as before.
  Order/payment/refund status and role labels reuse the existing
  console dictionaries rather than duplicating them.

### 8.2 Gaps recorded, not faked

- **No settings type metadata on the wire.** The registry mirror is
  the workaround; publishing control metadata from the API catalog
  would let the console drop the mirror, at the cost of an API
  change this task did not need. The drift behaviour is deliberate:
  unknown key → read-only panel, missing key → absent.
- **Banner entity links have no pickers except category.** Product/
  store/offer targets are UUID inputs (existence is judged
  server-side, 422 `link_target_not_found`); building three more
  search pickers was not justified for a marketing link field.
  Category got a picker because the list is already whole.
- **Reports have no export endpoint** (client CSV only) and the
  riders/payments finding lists stay capped at the API's 100 with
  the true count shown.

### 8.3 Verification (exact counts)

- Admin unit tests: **193 passed** (12 files; 25 new in
  `platform.test.ts` — tree build/depth/orphans, cycle+depth parent
  rules and picker options, category draft validation incl.
  Devanagari sort digits and create/update body shaping, banner
  https-URL rule, link-pair/window/sort validation, Kathmandu
  window instants, link-pair-together updates, settings registry
  key order/coverage drift, per-key parse bounds incl.
  refuse-extra-decimals, phone normalisation, version pairs,
  audit vocabularies/filter validation/half-open day queries,
  secret-key withholding, report range/preset rules and CSV
  totals, platform i18n coverage en+ne).
- Repo-wide `pnpm lint` (6/6; admin hardcoded-string gate ok, 75
  tsx files) and `pnpm typecheck` (6/6) green. Shared rebuilt;
  `pnpm shared:check-i18n` green (90 error codes, en+ne). Admin
  build green: `/categories` 227 kB, `/reports` 227 kB,
  `/settings` 226 kB first load (banners/audit in the same band);
  console restarted on the new build, all five routes 200, unknown
  section still 404. Prettier clean on changed files.
- Live API smoke (scripted HTTP with the console `Origin` header,
  exact calls the UI makes, **86 passed, 0 failed**): CLI admin →
  enrollment-required login → TOTP enroll → owner/store approve/
  open/tier/product/variant/restock → staff + customer fixtures →
  category image grant/PUT/confirm → root/child/grandchild create
  (slug derived, image attached) → **level-4 create 422, cycle
  reparent 422, taken slug 409 `SLUG_TAKEN`** → edit name/sort →
  parent filter → public tree nested → deactivate hides subtree
  publicly → reactivate restores it → banner image grant/PUT/
  confirm → live banner (category link) on the public carousel →
  **http link 422** → scheduled https banner → state filters →
  title edit → deactivate drops it from the carousel → reactivate
  → delete scheduled banner → 404 → settings read (**11 keys,
  catalog order**) → safe key change/verify/restore →
  **radius 99, commission 12.555 and unknown key all 422** →
  support phone set → public config publishes it → restored →
  **maintenance on → `GET /app/config` `maintenance: true` →
  customer order placement 503 `MAINTENANCE_MODE` → admin settings
  read still 200 → toggle off in `finally` → config restored →
  order placement 201 (total 250.00)** → audit
  `action=settings.update` finds the toggles with `support_phone`
  masked (full number absent) → entityType+actorId filters →
  Kathmandu-day range finds the category creates → unknown action
  422 → cursor pages disjoint → no unredacted secret-shaped keys →
  overview today (status/role cohorts sum exactly to totals) →
  riders today (summary + capped rows) → payments today (**net =
  collected − refunds exact to the paisa**, findings sum exact) →
  inverted and over-long ranges 422 → **staff 403 on all seven
  platform reads plus category create and settings PATCH, owner
  403 on settings** → cleanup deactivates the smoke banner and
  category tree, final config maintenance off. One earlier attempt
  died on a smoke-script bug before the maintenance section (state
  verified safe, config untouched); its leftover live banner and
  category tree were deactivated afterwards. Smoke fixtures remain
  in the dev DB, as before; maintenance and the support phone were
  restored exactly.
- Not verified: real-browser interaction (no browser here) —
  switch/confirm focus, file picker, tab keyboard behaviour and
  form rendering are covered by the pure-logic tests plus the HTTP
  smoke of the exact endpoints; a human pass over the five screens
  (including toggling maintenance and watching the web store, and
  typing an admin URL as staff) is still worth doing.

---

## 9. T9.09 — Console quality

Component/logic tests for queue/weighing/money forms, empty/error/
loading states everywhere, session-expiry handling (refresh once,
then login). No API change, no new dependencies. The audit found the
sections were closer than feared — most already had loading + empty

- an error banner — but the shapes had drifted and three failure
  classes were genuinely broken (below).

### 9.1 Decisions where the roadmap was silent

- **No component-test infrastructure exists and none was added.**
  `apps/admin` has vitest only — no testing-library, no jsdom — and
  the no-new-deps rule stands, so "component tests" landed as
  extracted pure logic + tests, the pattern every Phase 9 task used:
  queue focus/title/terminal rules out of order-detail/pending-orders
  (`nextUnweighedItemId`, `pendingDocumentTitle`,
  `isTerminalOrderStatus`), the settlement final-net preview out of
  the create form (`settlementCreatePreview`), and boundary tests
  where coverage was thin (weighing milli-boundary, offer
  code/title/target/usage limits, sales 366/367-day and leap-day
  ranges). If a DOM test stack is ever approved, queue/weighing/money
  forms are the first candidates; until then this gap is recorded,
  not papered over.
- **Session expiry is a fetch-wrapper concern, not per-section.**
  Only bootstrap and the pre-expiry timer rotated the session; a
  mid-session 401 (throttled timer, slept laptop, revoked family)
  surfaced as a raw banner on whichever section polled first and
  every later poll kept failing. Now the typed client's fetch seam
  is wrapped (`lib/session-expiry.ts`): a 401 — or a 403
  `CSRF_INVALID`, the same expiry from the CSRF cookie's side — on a
  signed-in request triggers **one shared refresh attempt**
  (concurrent 401s await the same promise; the single-use refresh
  token is presented once) and **one replay** with the fresh CSRF
  header. Replay is safe because both refusals come from guards
  that run before any handler. Upload-grant PUTs (direct fetch,
  file bytes) go through the same wrapper.
- **Only a definitively refused refresh logs out.** Outcomes are
  classified: `refreshed` (replay), `expired` (401 from rotation/
  profile → latch, one logout, shell guard redirects to
  `/login?next=<path+query>&expired=1`, login explains the bounce
  and returns the user to the exact screen), `unavailable`
  (network/5xx/429 → session kept, original 401 becomes the
  section's retryable error state, timer retries), and
  `not-authenticated` (bootstrap/login own their 401s). Auth
  endpoints (login, TOTP step, register, OTP, password reset,
  refresh, logout) never trigger a refresh — their 401 means bad
  credentials and refreshing would loop or mask it. `GET /me` is
  excluded as the session layer's own probe (refreshing from inside
  the refresh attempt would await itself); `PATCH /me` stays
  eligible. A replay that still 401s ends the session. Sign-in /
  successful bootstrap / explicit logout reset the coordinator, and
  an attempt orphaned by a reset cannot expire the new session.
  Pending-order polling stops on logout/expiry (it keys off the
  authenticated status, badge and title clear).
- **One shared state shape** (`components/states.tsx`):
  `LoadingState` (`role="status"`), `EmptyState`, and `ErrorState`
  — kind-specific bilingual title + localised API message + what to
  do next + support reference + retry button exactly when retrying
  can plausibly succeed. `renderApiError` now classifies
  401/403/404/409/422/429/5xx/network/unknown (`ApiErrorKind`,
  status first, code fallback, `Retry-After` carried for the 429
  hint); retry is offered for network/server/rate-limited/unknown
  only. Action/form errors keep the compact `ErrorBanner`.
- **Audit fixes beyond the shared shape.** Load errors in every
  section now retry (previously only catalog/inventory/store-settings
  could); seven sections showed "Loading…" forever beside their
  error (orders, order detail, returns, offers, settlements list,
  catalog variants, inventory batches) — fixed; detail-open failures
  in admin KYC/payouts/users/settlements were **invisible** (the
  error rendered only inside an already-open detail, so the button
  appeared dead) — now an error panel with retry under the item;
  returns detail gained loading + error states; offers/staff split
  load vs action errors; inventory near-expiry/history load-more
  errors no longer hide the loaded list; sales daily table gained
  an empty state. Silent degradations that mislead are now spoken:
  `GET /stores/mine` failure shows a shell retry banner instead of
  "No store yet", dashboard hours failure says the closed reason
  may be incomplete, offer target-picker failure says so instead of
  implying no products. Deliberate degradations with a visible
  fallback stay (banner category picker → UUID input, payout/
  settlement store pickers → empty select beside a working queue).
- **Error boundaries + branded 404.** `(console)/error.tsx` renders
  inside the shell (nav/session survive a section crash), root
  `error.tsx` covers auth pages, `global-error.tsx` replaces a
  crashed root layout with both languages rendered directly (no
  providers exist there), and `not-found.tsx` exists at both levels
  so unknown sections keep the shell. Raw error text never renders;
  Next's opaque digest is the support reference.
- **Settlement preview now shows the final net.** The create form
  previewed net-after-refunds but the refund override/adjustment
  changed the payable amount invisibly, and an override driving the
  net negative was only refused by the server. The preview is exact
  BigInt paisa (`storeNet − deduction + adjustment`, the API's
  formula), shown `aria-live` in the summary and used in the confirm
  copy; validation pre-judges both refund paths.
- **A11y sweep (cheap fixes only).** `Field` wires hint/error to its
  control (`aria-describedby` + `aria-invalid`) for every form at
  once; both `alertdialog` confirms return focus to their opener on
  close (`useDialogFocus`); error/loading states carry
  `role="alert"`/`role="status"`. Checkbox/radio inputs are
  label-wrapped already; no icon-only buttons lacked labels.
- **Bundle note.** First load crept over the ~230 kB watch line:
  `/offers` and `/banners` 232 kB, `/categories` and `/reports`
  231 kB, `/settings` 230 kB (was 227 kB at T9.08). The growth is
  the shared bilingual dictionary plus the state/boundary
  components in every route; splitting dictionaries per locale is
  the real fix and belongs to Phase 11 hardening, recorded here so
  the exit smoke does not rediscover it.

### 9.2 Gaps recorded, not faked

- **No DOM component tests** (above): rendering, focus order and
  dialog behaviour are covered by extracted-logic tests + HTTP
  smoke only, as in every Phase 9 task.
- **Notifications and profile remain placeholder sections** (nav
  registry + forbidden/placeholder panels, no screens) — unchanged
  by this task; they are the §11 shared inventory's remaining debt
  for the exit review to judge.
- **Filter changes keep the stale list** on several admin sections
  (banners/audit-style screens) instead of a loading state; the
  data is labelled by the active filter only after reload. Not a
  white screen, but a loading affordance there is future polish.

### 9.3 Verification (exact counts)

- Admin unit tests: **225 passed** (14 files; 193 → 225, +32:
  session-expiry 18 — coordinator sharing/latch/transient/reset,
  excluded endpoints, fetch-wrapper refresh/replay/CSRF-403,
  typed-client integration incl. concurrent sharing; errors 7 —
  kind classification, retryability, HTML-500 never renders raw,
  bilingual kind copy; orders +4 — badge title, terminal statuses,
  weighing focus wrap, milli-boundary; auth +1 — expiry return
  path; store-money +1 — offer/sales boundaries; admin-ops +1 —
  settlement preview + override net-negative). No test weakened,
  skipped or deleted; one settlement fixture updated for the new
  draft shape with identical arithmetic.
- Repo `pnpm lint` (6/6; admin hardcoded-string gate ok, 82 tsx
  files) and `pnpm typecheck` (6/6) green. Shared rebuilt;
  `pnpm shared:check-i18n` green (90 error codes, en+ne); shared
  tests **87 passed**. Admin build green (sizes above); console
  restarted on the new build and left running, API restarted after
  the stopped-API check and healthy.
- HTTP smoke (scripted, exact counts): console routes
  `/dashboard /orders /offers /settlements /login` **200**,
  `/nope` and `/totally-unknown` **404 with branded panel text**
  (title + dashboard/login links in SSR markup); garbage session
  cookie → API `GET /me` **401 `UNAUTHORIZED`**, refresh **401
  `REFRESH_INVALID`**, console page still **200** shell; unknown
  API route **404 `NOT_FOUND`** envelope (its `params.detail` is
  never rendered — the funnel interpolates only dictionary
  placeholders); **API stopped** → console `/dashboard /orders
/offers /login` all **200** with shell markup (no white screen;
  the client then renders the network error state), API restarted
  with the same env and health ok. Mid-session refresh/replay
  itself is verified by the coordinator/wrapper/client unit tests
  above — there is no browser here to drive a real expired cookie
  through the UI.
- Not verified: real-browser interaction (no browser in this
  environment) — the expired-session bounce, retry buttons, focus
  return and boundary panels are covered by logic tests + SSR/HTTP
  smoke; a human pass (let a session expire on `/orders?tab=returns`,
  stop the API mid-work, crash a section) is the exit-smoke item.

---

## 10. Phase exit verification

Roadmap exit (ROADMAP §11): _owner + staff + admin each complete their
seeded day-in-life without API tools._ Verified at `580c51d`
(T9.01–T9.09) on 2026-12-14, browser-less: the accepted proxy is
scripted HTTP with the console `Origin` header making the exact calls
the UI makes (cookie jar + CSRF header, computed TOTP), against the
running API (:4000) on the seeded dev DB, with the production console
build serving on :3001 (every console route 200, unknown section 404).
No real browser is available in this environment, so interaction
itself is not proven here — §10.3 is that checklist. No commit/push in
this task; this section and a README status correction are the only
file changes, left uncommitted for the coordinator.

### 10.1 Day-in-life smoke (one continuous seeded scenario, 61/61)

One clean run, **61 passed, 0 failed**, fresh phones, sessions reused
per actor. The customer/rider legs exist only to seed and deliver the
order the store works. Money assertions are exact to the paisa.

- **Owner morning**: OTP → console register (session cookies) → `/me`
  `store_owner` → create store (201 `pending`, commission 10.00%
  copied from the platform default).
- **Admin morning**: CLI-created admin (`create-admin`) → login
  answers `mfaEnrollmentRequired` with no session cookie → TOTP
  enroll start/confirm → session + 10 recovery codes → `/me` `admin`
  → dashboard queues (10 queues; baseline stores 10, offers 6,
  riderKyc 0, refunds 3, returns 2, riderPayouts 0, settlements 1,
  failedDeliveries 0, staleReadyOrders 3, supportIssues 0 — earlier
  smokes' fixtures) → pending store in the approval queue → approve.
- **Owner setup**: open store → opening hours saved (all week,
  `configured: true`) → delivery tier Rs 50 / 5 km → product + kg
  variant Rs 100 → restock 50 kg → create staff (201,
  `userCreated: true`, passwordless) → create offer (10% code,
  min order Rs 500) → `pending`.
- **Admin clears the offer queue**: offer present in the pending
  approval queue → approve → `approved`.
- **Staff first login**: password login before reset 401 (no
  temporary password exists) → `reset_password` SMS code → set
  password → login → store picker shows the store with
  `myRole: staff`. Forbidden surfaces all **403**: settlements list
  (money), staff list, admin queues, admin settings, offer create
  with a valid body (authorization, not validation, refuses).
- **Customer leg**: OTP signup → address → COD order 2 kg placed,
  total **250.00** (200.00 + 50.00 delivery), delivery code in the
  placement body only.
- **Staff queue**: pending queue lists the order → detail exposes no
  delivery code → accept → preparing → weigh **2.100 kg** (the COD
  5% tolerance ceiling) → total follows to **260.00** exactly →
  `ready_for_pickup`.
- **Rider leg**: OTP signup → onboard (KYC pending) → both documents
  uploaded/attached → **admin approves KYC** (second queue item
  cleared) → online → claim → picked up → delivery-code verify →
  delivered, COD `paid`. Customer detail: `delivered`, subtotal
  210.00 + fee 50.00 = total **260.00**, `paid`.
- **Owner money**: sales today exact — revenue **210.00**, delivered
  1, placed 1, top product 210.00 / 2.100 kg; settlements initially
  empty.
- **Admin money + platform reads**: settlement candidate gross
  **210.00**, net = gross − commission exact → create settlement
  (gross 210.00, commission 21.00 at 10.00%, net **189.00**, 1
  order) → process paid with reference → owner paid list shows the
  exact net + reference, staff detail still 403. Overview report
  cohorts sum to `totalOrders`; payments report net = collected +
  top-ups − refunds exact; settings read returns the 11 allowlisted
  keys. Final queues: stores 9 (baseline snapshot included the
  seeded pending store, since approved), offers/KYC/settlements back
  at baseline exactly — every seeded queue item was cleared by the
  admin leg.
- Two earlier attempts failed on smoke-script bugs only (response
  shapes: `stores/mine` is a bare array, settings nest under
  `settings`, delivered/customer detail field names; an empty-body
  offer create 422s on validation before authorization) — fixed in
  the script, no product change, recorded run is the clean one.
  Residue: the smoke owners/admins/stores/orders remain in the dev
  DB as fixtures until `db:verify` (§10.2) rebuilt it from seed, so
  none of it survives.

### 10.2 Full gates (exact)

- Root lint + typecheck **forced uncached** (turbo `--force`, 11
  tasks): green, incl. admin hardcoded-string gate (82 tsx files)
  and web gate (73 tsx files). Root `format:check`: green.
- Admin tests: **14 files, 225 passed**. Web tests (regression):
  **22 files, 247 passed**. Shared: **8 files, 87 passed**;
  `shared:check-i18n` ok (90 error codes, en+ne).
- API unit (`vitest run src`): **160 files, 1794 passed, 19 skipped**
  (1813 total).
- API e2e **serial** (the config's `fileParallelism: false`, the
  authoritative gate) on a **fresh** `etarkari_test` (dropped +
  recreated, schema only): **65 files, 1588 passed**.
- `db:verify`: green — 20 migrations, seed, **370 SQL checks across
  19 suites**, hardening 49, concurrency 13. It rebuilds the dev DB
  from scratch (documented behaviour): the day-in-life evidence above
  is from the pre-verify seeded DB, and the dev DB left behind is a
  fresh seed. API and console stayed healthy across the rebuild.
- Builds: `pnpm build` (turbo, 5/5 tasks) green — shared, api,
  admin, web, mobile. Admin first load 210–232 kB (`/offers` and
  `/banners` 232 kB, `/categories`/`/reports` 231 kB, `/settings`/
  `/audit` 230 kB — the §9.1 bundle watch line stands). Web not
  started for this pass; build only.
- OpenAPI: **176 paths / 227 operations**, unchanged from the Phase 8
  exit — Phase 9 added no API surface, as every task recorded.
  `openapi:check` and shared `check:api-types` both up to date.
- No product bug found; no code changed, no test weakened.

### 10.3 Acceptance verdict and what HTTP cannot prove

Against the roadmap exit criterion: **met, as far as browser-less
verification can go** — the same standing as the Phase 8 exit
(phase8-notes §9.3). Each of the three audiences completed its
seeded day through the exact endpoints its screens call, with the
role boundaries (staff money/staff/admin 403s, admin MFA gate,
passwordless staff first login) and money exactness asserted, and
the full gate suite is green at the counts above. The §11 page
inventory is delivered except the two shared placeholders below.

Not proven here, still owed before sign-off — the accumulated
real-browser human checklist from §1–§9:

- Auth: login/register/enroll forms, QR scan with a real
  authenticator, recovery-code save gate, wrong-role explanation.
- Store setup: `/new-store` geolocation + file picker, logo/banner
  upload preview, hours/tiers/zones editors, closed-reason banners.
- Catalog/inventory: image picker, low-stock/near-expiry highlighting
  as rendered, movement/batch forms.
- Orders: queue sound (hear the beep), nav badge + `(n)` title,
  keyboard-only weighing (Enter advances focus), returns review.
- Money: offer form + target picker, settlement/sales rendering,
  CSV download, staff typing `/settlements` and `/sales` URLs
  (forbidden panel, not content).
- Staff: copy-steps clipboard, confirm focus/Esc, manager read-only
  and plain-staff forbidden renderings.
- Admin operations: KYC document opening in a tab (signed URL),
  type-to-confirm anonymisation, destructive-action confirms.
- Admin platform: maintenance toggle watched from the web store,
  settings switches, report tabs, audit drill-down.
- Quality: let a session expire on `/orders?tab=returns` (refresh
  once, then login with return path), stop the API mid-work (error
  states, no white screen), crash a section (boundary panel), retry
  buttons, focus return from dialogs.

### 10.4 Remaining gaps and Phase 10 handoff

Carried forward, recorded rather than faked:

- **Notifications and profile/security are still placeholder
  sections** (§9.2) — the §11 shared inventory's remaining debt:
  nav entries and placeholder panels exist, no inbox/profile
  screens. Password _change_ and TOTP management for signed-in users
  wait with them. Judge at Phase 11 hardening or pull forward if
  operations need them sooner.
- **Nepali copy is machine-written and unreviewed** across the whole
  console (and web), as recorded every task — native-speaker review
  is T11.08.
- **Bundle sizes**: admin first load up to 232 kB; splitting the
  shared bilingual dictionary per locale is the real fix, Phase 11
  hardening (§9.1).
- **No DOM component tests** (no testing-library/jsdom, no-new-deps
  rule): rendering/focus/dialog behaviour rests on extracted-logic
  tests + HTTP smoke (§9.1).
- **API-shape gaps the console works around** (each recorded in its
  task): no store suspend/reject reason or offer rejection reason on
  the wire (audit log only); no platform-default commission or
  weight-tolerance published to store clients (UI pre-validates
  against the seeded values, server still judges); no
  has-password/last-login marker for staff; no admin rider-balance
  read and no payout account-ref reveal (mask only); failed-delivery
  / stale-ready / support queues are count-only cards until their
  worklists exist; store queue/detail carry no ETag yet (ADR 0022
  extension); return evidence photos are count-only for the store.
- Phase 10 (mobile customer + rider) starts from a complete
  backend + web + console: the seeded COD lifecycle it must walk on
  a real Android device in Nepali already runs end-to-end here
  (customer OTP → COD → staff queue → rider claim/code/delivered),
  and admin KYC approval in the console is the unlock for the rider
  online toggle (T10.06). The dev API's raised OTP cap lives only in
  its `/tmp/api.env`; fresh phones per smoke remain the rule.
