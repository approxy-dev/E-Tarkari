# Phase 4 notes — discovery, cart, checkout, orders, offers

Recorded task by task as Phase 4 lands, in the style of
[`phase3-notes.md`](./phase3-notes.md): decisions where the roadmap was
silent, traps found by checking the running system, and exact verification
counts. Spec: [`ROADMAP.md`](./ROADMAP.md) §6.

Date: 2026-12-14
Branch: `main`
Base commit: `86627c5` (Phase 3 exit)

---

## 1. T4.01 — Store discovery

`src/modules/stores/store-discovery.{controller,service,repository,rules}.ts`,
two public operations, no migration: `stores.location`/`rating_*`/
`max_delivery_distance_m`, `delivery_quote()`, `store_is_open_now()`,
`idx_stores_location` and the T3.04 quote verdict already carry the
rules. OpenAPI regenerated (61 paths, 93 operations) with the shared
client; the role-matrix public allowlist gained exactly the two new
operations. No new error codes.

### 1.1 The slug route falls through to the console

`GET /stores/:slug` has the same shape as the console's
`GET /stores/:id` (T3.03) and shadows the literal `GET /stores/mine`.
Express matches in registration order, so `StoreDiscoveryController`
is registered **first** in `StoresModule` (the order is load-bearing
and commented as such) and the slug handler calls `next()` for the
segments the console owns: a UUID (`:id`) and `mine`
(`isConsoleStoreSegment` in the rules). Reserved slugs (T3.03)
already guarantee no store can claim `mine`; other reserved words
(`admin`, `settings`, …) have no literal GET route, so they are slug
lookups and answer 404. A future literal `GET /stores/<word>` route
must add its word to the fallthrough set. A store whose slug
literally is a UUID would be unreachable by slug — accepted and
documented rather than clever.

Two consequences of `@Next()`, both verified against the running
framework before committing to the design: the handler is in
manual-response mode (a returned value is never sent — the request
hangs), so the slug branch writes the response itself; and a
`@Header('Cache-Control', …)` decorator would stamp the fallthrough
console responses too, so the public cache header is set by hand on
the slug success path only. E2E proves no `public` cache header
rides `/stores/mine` or `/stores/:id`, and that both keep their
audiences (401 anonymous, 403 customer, 200 owner). The per-IP
rate-limit guard runs before the handler, so fallthrough console
reads also spend the public bucket — at 120/min per IP that is the
global bound anyway.

There is no optional-auth widening (contrast the T3.06 shelf): a
pending store is absent/404 for everyone on discovery, its owner
included — the console routes are the owner's view — and a response
that never varies by caller is briefly cacheable
(`public, max-age=30, stale-while-revalidate=60`; `openNow` and fees
are live facts, so seconds, not the category tree's minute).

### 1.2 The discovery window, and why the prefilter is a subquery

The radius is per-store (`max_delivery_distance_m`); there is no
platform setting. A store is listed for a point when the distance is
within the greater of its own radius and a 10 km floor
(`DISCOVERY_FLOOR_M`). The floor is what makes `out_of_range` a list
verdict rather than an absence: a shopper 6 km from a 5 km-radius
store sees the store and why it cannot deliver; beyond the window
the store is simply not nearby. The roadmap's acceptance
("`out_of_range` beyond `max_delivery_distance_m`") is read inside
that window.

The list is one statement: `ST_DWithin` prefilter, then
`CROSS JOIN LATERAL delivery_quote()` + `store_is_open_now()` per
surviving store — no N+1. The prefilter radius is a scalar subquery
(the greatest radius any approved store declares, floored at
10 km), because a per-store radius cannot use the GiST index:
`ST_DWithin(location, point, max_delivery_distance_m)` plans as a
seq scan, while a scalar radius expands to the indexable
`location && _st_expand(point, radius)` — both verified with
`EXPLAIN` against `idx_stores_location`. The exact window is then a
filter on the quote's own distance, so the prefilter can only
over-include. One store declaring a 100 km radius widens the
prefilter for everyone; the window filter still decides, and the
quote is computed for prefilter survivors only.

Ordering with a point: bucket, then rounded distance, then id —
serviceable-and-open, then serviceable-but-closed, then
unserviceable. A closed store that prices the point outranks an
open store that cannot deliver to it ("opens at 7, fee Rs 30" is
actionable). The verdict wording is the T3.04 quote's, shared
through `discoveryVerdict`: `serviceable` means priced **and**
open, config reasons (`out_of_range`/`no_fee_tier`) win over
`store_closed`, `feeSource` distinguishes zone from tier, and a
closed-but-priced store still carries its fee.

### 1.3 Point-less listing, filters, cursors

Without a point every approved store is listed by `rating_avg`
desc, `rating_count` desc (the tiebreak, not a Bayesian prior —
ranking policy can revisit), name, id. Quote fields are null:
`serviceable: null` means not evaluated, which is not the same
answer as evaluated-and-refused. `minOrderAmount` is the exception
in both modes — priced, it is the quote's minimum for the point (a
zone may raise it); otherwise the store's base minimum, which is
true either way and is what a card shows. `latitude`/`longitude`
are a pair (422 `coordinates_pair` for one alone), Nepal-bounded
like every pin.

`query` is an escaped `ILIKE` substring over `name_en`, `name_ne`
and `slug` (`%`/`_` literal). There is no trigram index on store
names — 0001 put them on products — so the approved set is the
scan; a migration can add the index when the store count earns it
without changing semantics. (The parameter is `query`, per the
roadmap; the product shelf's `q` predates it.) `categoryId` keeps
stores with at least one **active** product in the category
**subtree** (active descendants only, cycle-guarded): products are
filed in leaf categories, so an exact match on a parent would
return nothing where shoppers expect the rollup. An unknown or
inactive category matches no stores, not a 404.

One endpoint, two orderings, two cursor shapes — geo
`{b, d, id}` (bucket, rounded distance, id) and rating
`{r, c, n, id}` — so a cursor replayed across orderings is a 422
by exact shape check, and out-of-range sort keys in a forged cursor
are refused in the rules. Sort keys are the displayed values
(rounded distance, rating string) so the cursor round-trips what
the client saw. A walk is a position in one ordering: clients
restart when the point or filters change, and a store opening
mid-walk can move between buckets — inherent to keyset over a
volatile sort, same as rating changes point-less.

### 1.4 The slug profile

Approved only; pending/suspended/closed/deleted/missing are one
404, and a segment that cannot be a minted slug never reaches the
database. One statement: the store, `store_is_open_now()`, and
hours/tiers/active-zones as ordered JSON aggregates. Hours render
as the seven-day grid plus `configured` (the T3.04 shape — no rows
means open-when-switched-on, said out loud). Tiers are the full fee
table (small by the T3.04 cap); zones are summary-only
(id/name/fee/minimum, cheapest first) — the polygon is store
config, and the quote is the verdict for a point. Contact
(phone/email), pin, rating, prep minutes and delivery radius are
in; `commissionRate`, `ownerId` and `registrationNumber` are not —
the repository does not even select them, so a mapping mistake
cannot leak what was never read.

Rate limit: `publicStores` 120/min per IP shared by list and
detail (the `publicProducts` bound — shopfront main traffic, not
the quote's tighter 60), declared in `rate-limit.rules.ts`.

### 1.5 Tests and verification

New: `store-discovery.rules.test.ts` (buckets, verdict precedence,
fallthrough set, slug shape, both cursor shapes incl. cross-replay
and forged keys), `store-discovery.service.test.ts` (quote/null
mapping, zone fee source + raised minimum, base-minimum rule,
cursor minted from the last returned row, slug 404s, no
commission/owner keys), role-matrix allowlist entries, shared
dispatch count 91 → 93, and `test/store-discovery.e2e.test.ts`
(8 tests: bucket ordering with zone-priced ~1 km serviceable,
nearer closed-but-serviceable after open, `no_fee_tier`,
`out_of_range` inside the window, beyond-window/suspended/pending
absent, point-less rating order with null quote fields, literal
wildcards, category subtree + active-only, exact-once keyset walk
with cross-ordering/garbage cursor 422s, point-pair/bounds/strict
422s, slug detail grid/tiers/zones, pending/suspended/missing 404,
mine/`:id` fallthrough audiences with no public cache header).

Verification, exact results: lint 6/6 packages, typecheck 6/6,
`format:check` clean, API tests 1782 passed / 19 skipped (120
files; the Redis contract), API e2e 600 passed (22 files), shared
85 passed, `shared:check-i18n` 53 codes en+ne, `openapi:check`
and `check:api-types` clean (61 paths, 93 operations). No
migration, so no `db:verify` in this task. The test database could
not be refreshed (`db:test-create` needs the superuser password,
which is empty in `.env`); suites ran against the existing
`etarkari_test` with token-isolated fixtures, as they are designed
to.

---

## 2. T4.02 — Catalog discovery + search

`src/modules/products/catalog.{controller,service,repository,rules}.ts`,
two public operations, no migration: `v_variant_stock`, the
`pg_trgm` indexes, `offers`/`offer_targets` and `store_is_open_now()`
already carry the rules. OpenAPI regenerated (63 paths, 95
operations) with the shared client; the role-matrix public
allowlist gained exactly the two new operations. No new error
codes.

### 2.1 Not the shelf under another name

`GET /stores/:id/products` (T3.06) remains the management-shaped
shelf: every product field, `includeInactive` widening for store
access, exact-category filter, substring `q`, shelf order only, no
variants embedded, `inStock` an inventory flag and never a
quantity. `GET /stores/:id/catalog` is the shopper's read of the
same rows: approved store only with **no widening for anyone**
(the owner gets the same 404 on their suspended store's catalog —
the shelf is their view, and a caller-invariant response is
briefly cacheable: `public, max-age=30, stale-while-revalidate=60`,
the T4.01 bound, since `availableUnits`/`openNow`/the offers
window are live facts). Active products embed their active
variants with `availableUnits` from `v_variant_stock`
(`trim_scale` decimal string, `"10.25"` / `"0"`), `minVariantPrice`,
and the applicable offers summary. `searchKeywords`, image storage
keys and timestamps are not selected/shown. `GET /products/:id` is
the same item plus freshness/return policy, attributes and a store
summary (slug, names, `openNow`, rating, minimums — never
commission/owner); inactive, deleted and unapproved-store
products are the same 404 as missing.

`availableUnits` deliberately breaks §6.2's "flag, never a
quantity": it is the roadmap's T4.02 contract, and choosing
between a 500 g pack and per-kg needs the pack's zero, not
"something is in stock". Out-of-stock variants are shown with
`"0"`, never hidden. Catalog `inStock` therefore means "some
active variant can still be ordered" (`available_units > 0` for
some variant), which can differ from the shelf's inventory flag
when stock remains but no active variant can be filled from it
(and a product with no variants is `inStock: false`,
`minVariantPrice: null`, said plainly). The list statement pages
products first (keyset, `limit + 1`), then aggregates
variants/offers as JSON for the page only.

### 2.2 Search: word similarity, threshold 0.3, substring as the net

Score is the best `word_similarity(query, field)` over `name_en`,
`name_ne`, `search_keywords`; a product matches when the score
reaches **0.3** or the query is a substring of any field (escaped
`ILIKE`). `word_similarity`, not `similarity`: keywords are an
alias bag (`golbheda tamatar tomato`) and whole-string similarity
dilutes the exact alias `golbheda` to 0.409 — below typo scores it
must outrank — while word similarity scores the alias itself 1.0.

Tuned on the demo seed's eight products, measured live: the three
scripts all score 1.0 on the tomato (`tomato`/`golbheda` whole
keyword words, `गोलभेडा` the whole Nepali name) and nothing else
reaches the floor (`tomato` vs potato 0.286, just under — that
gap is what the floor sits in); one-edit typos stay in (`tomto`
0.50, `golbeda` 0.545, `cucmber` 0.545, `onoin` 0.333 — the last
pins the floor at 0.3 rather than higher); the cost is tail noise
ranked below every real hit (`kakro` also surfaces cauliflower
via `kauli` 0.333). Substring matching covers what trigrams
cannot — sub-three-character and mid-word queries (`alu` inside
`palungo` matches at score 0.25, ranked behind the potato's exact
keyword hit; out-of-stock still ranks). Wildcards are literal.

The function form cannot use the `gin_trgm_ops` indexes the way
the `<%>` operator can (the operator's GUC threshold defaults to
0.6, which would drop the typos), so scoring scans the one
store's active products, bounded by `idx_products_store_cat`; the
substring branch is what the trigram indexes serve. If a store
catalog ever outgrows that, `SET LOCAL
pg_trgm.word_similarity_threshold` plus `<%>` is the
migration-free upgrade and the semantics are already
operator-shaped.

Ordering: relevance (score desc, then shelf order) with a query,
shelf order without — two cursor shapes again (`{r,o,n,id}` vs
`{o,n,id}`), cross-replay a 422. The relevance key carries the
rounded score string (`round(…, 6)`) the SQL sorts by, so the
cursor round-trips the exact ordering value. Category filtering
rolls up the active subtree (the T4.01 shape; an inactive or
unknown root matches nothing), unlike the shelf's exact category.
One trap found by running it: the shelf-order cursor predicate
must still reference the `$6` score parameter (always null there)
or PostgreSQL cannot infer its type and the no-query catalog is a
500 — commented at the predicate.

### 2.3 Offers summary: applicability, not arithmetic

Each product carries the approved, active, in-window,
not-total-exhausted offers applicable to it — store scope must be
this store, platform scope runs everywhere, `products` targets
match the product, `categories` targets match the product's
category **or any ancestor** (a category offer covers its
subtree, the same rollup the filter uses; T4.06's
eligible-subtotal must agree with what is advertised here) —
soonest-ending first. Fields: id, scope, code (`null` =
auto-applied), bilingual title, discount type/value,
`maxDiscountAmount`, `minOrderAmount`, `appliesTo`,
`firstOrderOnly`, `endsAt`. No discount is computed (T4.06's
shared service, via quote/placement), and `fundedBy`/`usedCount`
stay internal. Applicability is store/product/time/total-usage
only: minimum-order, first-order and per-user eligibility are
quote-time verdicts, so a listed offer is not a promise it
applies to a given cart. Rate limit: `publicCatalog` 120/min per
IP shared by catalog and product detail — a separate bucket from
the shelf's `publicProducts` so search-as-you-type cannot spend
the console list's budget.

### 2.4 Tests and verification

New: `catalog.rules.test.ts` (threshold pinned between the
measured `onoin`/`tomato`-vs-potato scores, both cursor shapes
incl. cross-replay and forged keys), `catalog.service.test.ts`
(approved-store gate, cursor minting per ordering, image URLs
without storage keys, detail store summary, malformed ids never
reach the database), role-matrix allowlist entries, shared
dispatch count 93 → 95, and `test/catalog.e2e.test.ts` (8 tests:
shelf order with embedded variants — 10.3 kg tomato reads
`10.25` per-kg / `20` packs, out-of-stock potato shown `"0"` with
`inStock: false`, inactive variant hidden and not the minimum;
offers matrix — product/category-ancestor/store/platform
applicable in ends order, pending/rejected/expired/future/
exhausted/inactive/other-store absent, no computed discount
fields; three-script search plus typo, substring ranking and
literal wildcards; category subtree + inactive root + composed
search; exact-once keyset walks in both orderings with
cross-ordering/garbage/strict 422s and limit clamping;
suspended/pending/missing/malformed store 404s, owner included;
product detail with store summary; inactive/deleted/
unapproved-store product 404s). Offer fixtures are inserted
directly — owner-created store offers start `pending` by trigger
and are approved by an admin update, the state T4.06 will
produce; platform offers from earlier runs legitimately remain
applicable, so assertions filter to the run's token codes.

Verification, exact results: lint 6/6 packages, typecheck 6/6,
`format:check` clean, API tests 1802 passed / 19 skipped (123
files; the Redis contract), API e2e 608 passed (23 files), shared
85 passed, `shared:check-i18n` 53 codes en+ne, `openapi:check`
and `check:api-types` clean (63 paths, 95 operations). No
migration, so no `db:verify` in this task. `etarkari_test` was
refreshed first (`db:test-create`, 6 migrations, superuser
password now set in `.env`).

---

## 3. T4.03 — Favorites

`src/modules/favorites/favorites.{controller,service,repository,rules}.ts`,
three customer-only operations, no migration: the `favorites` primary
key `(customer_id, product_id)` plus `created_at` already carry the
rules, and price/stock join live exactly as the catalog reads them
(§2). OpenAPI regenerated (65 paths, 98 operations) with the shared
client; the role matrix gained the three operations' allowed-empty-
body answers (list 200, PUT dummy 404, DELETE dummy 204). One new
error code, `FAVORITE_LIMIT_REACHED` (409, en+ne — 54 codes).

### 3.1 The item: catalog lite, plus the best variant

One shape serves the list and the `PUT` answer: `productId`,
`storeId`, `storeSlug`, `storeNameEn/Ne`, `nameEn/Ne`, `imageUrl`,
`minVariantPrice`, `inStock`, `bestVariant`, `favoritedAt`. It is
the catalog item reduced to what a card renders — no variant list,
no offers summary (a favorites page spans stores; embedding every
variant of every saved product would make it the heaviest read in
the shop for data the card does not show, and the product page is
one tap away). `minVariantPrice` and `inStock` keep the catalog's
meanings verbatim (cheapest active variant; some active variant
orderable), so a client renders both surfaces with one rule.

There is no product-level `availableUnits`: variants sell in
different units (per-kg beside 500 g packs), so a summed quantity
would be a number in no unit. Instead `bestVariant` is the cheapest
active variant — the one `minVariantPrice` comes from, ties by
creation order, the catalog's variant order — with its own live
`availableUnits` (and `mrp` for strikethrough). `inStock: true`
beside a best variant at `"0"` therefore means the cheapest pack is
gone but another variant is orderable; the card renders from
`inStock`. No active variant is `bestVariant: null`,
`minVariantPrice: null`, `inStock: false`, said plainly. Nothing is
snapshotted at save time — the table has no snapshot columns — so a
price edit or stock drain after saving is simply what the next list
shows, best variant recomputed.

Ordering is newest saved first, `(created_at, product_id)` desc,
keyset with the timestamp formatted in SQL at microsecond precision
(the batches shape): two saves in the same millisecond — a bulk
import, a fast double-tap — must not skip or repeat, and a
JavaScript `Date` cursor would do both. A repeat `PUT` does not
touch `created_at`, so re-saving never moves an item to the top;
the list is "when I saved it", not "when I last tapped".

### 3.2 Live means live; hidden rows are kept, not cleaned

"Live" is the catalog's definition, stated once in the repository
and shared by the list filter and the `PUT` admission check: product
active and not deleted, store approved and not deleted. `PUT` of
anything else — inactive, deleted, unapproved-store, missing,
malformed — is the one 404 and saves nothing; a customer cannot
save what shoppers cannot see. Liveness is checked at admission and
again on every read, with no product-row lock: a product deactivated
in the instant after the check leaves a row that does not render
until restored, the same state as deactivating it a second after a
successful save.

The list filters rather than cleans up. A favorite whose product or
store stops being live keeps its row and drops out of the list (and
out of page slots — the cursor walks only rendered rows); restore
brings it back in its original position with its original
`favoritedAt`, and a repeat `PUT` after the restore is the same
idempotent success. Deleting rows on read would let a store's
temporary suspension permanently erase its customers' saved lists —
exactly when they would want them back. `DELETE` removes hidden
rows too, so a customer can always free the slot. The one cost is
that hidden rows count toward the cap (§3.3): they are saved state
that returns on restore, and exempting them would let the cap be
outrun by favoriting a store about to be suspended.

`PUT` answers 200 for a first save and a repeat alike, with the
favorite as the list renders it (the devices rule, phase2-notes
§21 — the answer never distinguishes them, and a retry is safe).
`DELETE` answers 204 whether or not a row went — another
customer's favorite, a never-saved product and a malformed id are
indistinguishable, so the endpoint cannot probe anyone's list.
Mutations carry `CsrfGuard` for cookie callers and serialise on the
caller's user row (the address book's lock), so the cap is decided
against a stable set and a save cannot race account deletion; a
dead account is 401, a non-customer the guard's 403 before the
service. No audit rows: saving a favorite is not consequential (the
cart's roadmap line makes the same call) and no trigger watches the
table. Rate limits: `favoriteReads` 120/min per user,
`favoriteMutations` 120/15 min per user shared by PUT+DELETE
(heart-toggling through a catalog is dozens of calls in a sitting).

### 3.3 The cap refuses; it does not prune

At most 500 favorite rows per customer. Beyond that, saving a
**new** product is 409 `FAVORITE_LIMIT_REACHED` (`params.max`),
while a repeat save at the cap still succeeds — it adds no row, and
the existence check runs before the count for exactly that reason.
Refusing rather than pruning the oldest (contrast device tokens,
where the device in hand must win) because a favorite is a
deliberate save: silently dropping the oldest would lose data the
customer chose to keep, while a refusal lets the client ask them to
remove one. Five hundred is far beyond a grocery list anyone
curates; the bound exists so one account cannot accumulate
unbounded rows that every list read joins against.

### 3.4 Tests and verification

New: `favorites.rules.test.ts` (id shape, microsecond cursor
round-trip, millisecond/foreign/garbage cursors 422),
`favorites.service.test.ts` (lock→liveness→exists→count→insert
ordering, repeat-at-cap succeeds, new-at-cap 409, non-live/malformed
404 before the database, silent malformed delete, dead-account 401,
rider 403, cursor minted from the last returned row), role-matrix
entries, shared dispatch count 95 → 98, and
`test/favorites.e2e.test.ts` (10 tests: idempotent PUT with rendered
shape and newest-first cross-store list, repeat save unmoved;
current price/stock after a price edit flips the best variant and a
spoilage drain empties it; out-of-stock and variant-less rendering;
inactive/deleted/suspended-store/missing/malformed PUT 404s saving
nothing; deactivate and store-suspend drop the item while the row
remains, restore returns it with the original `favoritedAt`, repeat
PUT after restore idempotent, DELETE of a hidden row; other-customer
isolation incl. their DELETE removing nothing; anonymous 401 and
rider/owner 403 on every verb; cookie CSRF on PUT/DELETE; exact-once
keyset walk with two saves pinned to the same microsecond, limit
clamping, garbage/strict 422s; the 500 cap refusing a new save,
admitting a repeat, and freeing on delete — cap rows bulk-inserted
and cascaded away with their fixture products).

Verification, exact results: lint 6/6 packages, typecheck 6/6,
`format:check` clean, API tests 1846 passed / 19 skipped (126
files; the Redis contract), API e2e 636 passed (24 files), shared
85 passed, `shared:check-i18n` 54 codes en+ne, `openapi:check`
and `check:api-types` clean (65 paths, 98 operations). No
migration, so no `db:verify` in this task. Suites ran against the
existing `etarkari_test` (Postgres 16 + PostGIS on 127.0.0.1:5433)
with token-isolated fixtures, as they are designed to.

---

## 4. T4.04 — Cart

`src/modules/cart/cart.{controller,service,repository,rules}.ts`,
five customer-only operations, no migration: `carts`/`cart_items`
already carry the shape — one active cart per (customer, store)
(`uq_active_cart`, partial on `status = 'active'`), one line per
variant (`UNIQUE (cart_id, variant_id)`), the `unit_price_at_add`
snapshot, `guard_item_store`, and **no totals columns**, so totals
are recomputed from current prices on every read and can never go
stale in storage. OpenAPI regenerated (68 paths, 103 operations)
with the shared client; the role matrix gained the five operations'
allowed-empty-body answers (read/clear/add/patch 422 without
`storeId`/body, dummy item DELETE 404). One new error code,
`CART_LIMIT_REACHED` (409, en+ne — 55 codes); `QTY_MIN_INVALID` /
`QTY_MAX_INVALID` / `QTY_STEP_INVALID` / `OUT_OF_STOCK` already
existed with strings. The stale-cart job joined the maintenance
registry (`cart-cleanup`, daily, `docs/ops-jobs.md` updated).

### 4.1 The envelope, and no row until the first add

Every operation answers one envelope — `{ cart, storeId, items,
subtotal, itemCount }` — with 200, POST and the DELETEs included:
whether the POST created the cart, created the line or only
incremented it is not distinguished, and a client always syncs
lines and totals from the response. `GET /me/cart?storeId` with no
active cart at an approved store answers `{ cart: null, items: [],
subtotal: "0.00", itemCount: 0 }` and writes nothing; the cart row
is created by the first add. A missing/unapproved store with no
cart is the catalog 404, so the endpoint probes nothing discovery
does not show — but a cart that already exists at a since-suspended
store stays readable and clearable (its lines render at zero
availability, §4.3). `DELETE /me/cart?storeId` (the `storeId` is
required: carts are per store) **abandons** rather than deletes —
lines stay as history, `uq_active_cart` frees, the next add mints a
fresh cart — the same transition the cleanup job performs, and
idempotent when no cart exists. Deleting the last line keeps the
now-empty active cart. `itemCount` counts distinct lines;
quantities are not summed across units (the favorites reasoning,
§3.1). Lines render in first-added order; increments do not move
them.

### 4.2 Increment, snapshot, and quantity judgement

POST **increments** an existing line; the **merged** quantity is
what the variant's rules judge (an increment below `minOrderQty` is
fine when the line already satisfies it; POST `"0"` is
`QTY_MIN_INVALID` naming the minimum). PATCH sets the quantity, and
PATCH `"0"` removes the line — a stepper decrementing to zero.
Validation order is fixed: minimum, maximum, step/whole, then
stock, each its own code with the bound in `params`
(`minOrderQty`/`maxOrderQty`/`qtyStep`/`availableUnits`), computed
in BigInt milli-units. Stock is **validated, not reserved**: a
merged/set quantity above `v_variant_stock.available_units` is 409
`OUT_OF_STOCK`; stock draining afterwards renders
`stockSufficient: false` (beside catalog-meaning `inStock` =
some available) and placement re-validates. A failed add rolls
back whole, including a just-created cart — no empty carts from
refused adds.

`unitPriceAtAdd` is the **first-add** price and is never refreshed
by an increment or a PATCH: refreshing it would erase the
`priceChanged` flag for units added before the move. Remove +
re-add takes a fresh snapshot. `priceChanged` is a per-line flag,
never an error; `lineTotal`/`subtotal` use current prices, rounded
half-up per line in BigInt paisa — the `order_items.line_total`
arithmetic — and the subtotal sums the rounded lines, so displayed
lines add up to the displayed subtotal and a cart subtotal is what
placement will derive at the same prices.

Cross-store is **422**, non-live is **404**: a live variant of
another store named against this store is a mismatched pair the
client can fix (`variant_store_mismatch` field error on
`variantId`); an inactive variant/product, a deleted product or an
unapproved store is the catalog's indistinguishable 404.
`guard_item_store` prose and the two cart uniques joined
`db-error-mapper` as 422 backstops. At most **100 distinct lines**
per cart: a new line beyond that is 409 `CART_LIMIT_REACHED`
(`params.max`), an increment at the cap still succeeds — refusing
rather than pruning, as with favorites (§3.3).

### 4.3 Non-live lines stay visible; locks; the cleanup job

Admission requires liveness; rendering does not. A line whose
variant/product was deactivated or whose store was suspended stays
in the cart with `availableUnits: "0"`, `inStock: false` — a cart
is pending money, not a saved list, and silently dropping lines
would lose the customer's intent (contrast favorites, §3.2). The
mask is explicit in the view query: `v_variant_stock` filters only
variant/product activity, so without it a suspended store's line
would advertise stock nobody can order (found by e2e). PATCH of a
non-live line skips only the stock check — the customer must still
manage their own cart, and checkout is where the line is refused;
min/max/step still judge. The cart view is one statement (cart row

- lines as a JSON aggregate), so a read is a single snapshot.

Mutations serialise on the caller's user row (the favorites lock),
then the cart row: parallel adds of one variant merge exactly
(e2e-proven), the cap is decided against a stable set, and a
mutation cannot write into a cart the cleanup job is abandoning.
Every mutation touches the cart row so `updated_at` is last
activity (`cart_items` has no trigger into `carts`). No audit
rows — the roadmap's call. Rate limits: `cartReads` 120/min per
user, `cartMutations` 300/15 min per user shared by all four
mutations (stepper tapping is the shopfront's busiest legitimate
pattern). CSRF guard on every mutation.

`cart-cleanup` runs daily (first run ~9 min after boot, staggered
after batch-expiry): `active` carts with `updated_at` older than
7 days flip to `abandoned`, idempotently, logging `abandoned=<n>`
in the finish line and at `warn` when non-zero. Backdating a live
cart to test it is impossible through the app role — the
`set_updated_at` trigger rewrites `updated_at` on any UPDATE — so
e2e inserts stale/fresh/converted carts directly and runs
`MaintenanceJobs.abandonStaleCarts` manually, twice.

### 4.4 Tests and verification

New: `cart.rules.test.ts` (min/max/step/whole/stock codes and
params in the fixed order, half-up line rounding incl. the
16.665 → 16.67 case, subtotal-of-rounded-lines),
`cart.service.test.ts` (empty envelope without a write, lazy
create + snapshot, increment without snapshot refresh, merged
judgement, cross-store 422 vs non-live 404, cap refusing new /
admitting increment, PATCH-zero removal, non-live PATCH skipping
stock, clear-as-abandon, rider 403, dead-account 401),
`cart.schema.test.ts` (decimal strings only, strict shapes),
mapper backstop cases, job definition/cutoff cases, role-matrix
entries, shared dispatch count 98 → 103, and
`test/cart.e2e.test.ts` (13 tests: empty GET writing no row with
missing/suspended-store 404s; add/increment/patch/zero-remove/
delete/clear-abandon/re-add walk with exact totals; every quantity
code with params and no cart left by failures; cross-store 422 and
the 404 matrix; price edit flagging the line with the snapshot
surviving an increment; non-live line visible/resizable and
suspended-store cart readable/clearable; the 100-line cap;
five parallel adds merging to one line; isolation; anonymous 401
and rider/owner 403 on every verb; cookie CSRF; the cleanup job
abandoning only the stale active cart, twice-run safe).

Verification, exact results: lint 6/6 packages, typecheck 6/6,
`format:check` clean, API tests 1921 passed / 19 skipped (130
files; the Redis contract), API e2e 679 passed (25 files), shared
85 passed, `shared:check-i18n` 55 codes en+ne, `openapi:check`
and `check:api-types` clean (68 paths, 103 operations). No
migration, so no `db:verify` in this task. Suites ran against the
existing `etarkari_test` (Postgres 16 + PostGIS on 127.0.0.1:5433)
with token-isolated fixtures, as they are designed to. One trap
for the next task: the OpenAPI export reads `ERROR_CODES` from the
**built** shared package, so a new error code needs
`pnpm --filter @etarkari/shared build` before `openapi:export`, or
the document's code list lags and `openapi:check` fails after the
next build — exactly how it was caught here.

---

## 5. T4.05 — Checkout quote + placement error-prose mapping

`POST /me/checkout/quote` in `src/modules/checkout/`, discount
computation in `src/modules/offers/` (`offer-discount.rules.ts`
pure, `OfferDiscountService` + `OffersRepository` reading, shared
with placement in T4.07), no migration. OpenAPI regenerated (69
paths, 104 operations) with the shared client; the role matrix
gained the operation's allowed-empty-body answer (422). Six new
error codes (en+ne — 61 codes): `COUPON_NOT_APPLICABLE`,
`COUPON_FIRST_ORDER_ONLY`, `COUPON_MIN_ORDER_NOT_MET`,
`ITEM_UNAVAILABLE`, `DELIVERY_UNAVAILABLE`, and
`INSUFFICIENT_WALLET_BALANCE` (the roadmap's T5.01 name, landed
early because G3's wallet prose is mapped here).

### 5.1 Advisory verdicts; hard errors only for incoherence

The quote answers 200 with itemised totals and `verdicts` naming
every reason placement would refuse, in a fixed order:
`STORE_CLOSED`, `OUT_OF_RANGE` / `DELIVERY_UNAVAILABLE` (no fee
tier), `MIN_ORDER_NOT_MET`, line `ITEM_UNAVAILABLE` /
`OUT_OF_STOCK` / `QTY_MIN|MAX|STEP_INVALID`, then the coupon
rejection. `placeable` is `verdicts` empty. Hard errors are only
what cannot be priced coherently: shape (422 — exactly one of
`cartId`/`items`, exactly one of `addressId`/coordinates,
duplicate variants, past `scheduledFor`), missing/unapproved
store, another customer's cart/address, non-active cart, missing
variant (404), a variant or cart of another store (422
`variant_store_mismatch` / `cart_store_mismatch`), an empty cart
(422 `cart_empty`). This deliberately differs from cart add
(T4.04 §4.2): there a bad quantity refuses the write; here every
broken line rule is named at once (a quantity above max and
off-step carries both) because the checkout screen needs totals
and guidance from one answer. A non-live variant of _this_ store
is a priced line with `ITEM_UNAVAILABLE` (the cart view's
visible-line rule); a non-live variant of _another_ store is
still the 422 mismatch — pricing it here would be incoherent.

An unpriced point (out of range / no fee tier) answers
`deliveryFee: null`, `minOrderAmount: null`, `total: null` and
no minimum verdict (a zone could raise the minimum; the
geography verdict already refuses). A closed-but-priced store
keeps its fee and total (the T3.04 rule), `reason` keeps the
geography-over-closed precedence, and `serviceable` means priced
and open. `scheduledFor` is accepted now, aligned with T4.07's
input: store-open is judged at that instant (approved, switched
on, inside that day's hours in the store timezone — stricter
than the placement trigger, which checks only approval for
scheduled orders, G17; T4.07 must reuse this rule), while prices,
stock and offers are judged now, as placement will judge them.
Nothing is written, reserved or consumed; `carts.offer_id` is not
consulted — the request is the authority. CSRF guard on the POST
(the uniform unsafe-method rule), rate limit `checkoutQuote`
120/min per user (the cart-read bound; it also bounds coupon-code
probing).

### 5.2 The discount computation, and where the DB disagrees

One service for quote and placement, arithmetic mirrored from
`orders_validate_money` / `recalc_order_subtotals` /
`guard_offer_redemption` so a verdict-free quote totals exactly
what placement derives:

- **Eligible subtotal** (G9): rounded line totals of targeted
  lines only — product target, or category target matching the
  product's category or any ancestor, the catalog summary's walk
  (T4.02, no active check on ancestors) so advertised is what
  discounts. Percentage is `round(eligible × value/100, 2)`
  half-up in BigInt paisa, then `max_discount_amount`; fixed is
  clamped to eligible, then the cap. The DB caps against the
  whole subtotal; eligible is the API's tighter rule.
- **Minimums compare the whole subtotal** — both the store/zone
  minimum and the offer's `min_order_amount` — because that is
  what the DB compares (`orders.subtotal`, pre-discount). A
  targeted offer whose eligible part is below its minimum still
  applies when the basket clears it.
- **Free delivery** waives the whole fee or is
  `COUPON_NOT_APPLICABLE`: the DB only justifies a delivery
  discount equal to the fee, so `max_discount_amount` cannot
  partially apply (ignored for this type; T4.06's CRUD should
  refuse the combination) and a code with no fee left to waive —
  unpriced, zero fee, or `free_delivery_above` already covering
  (G10 stacking: threshold + coupon still combine) — is not
  applied for zero benefit, which would burn a usage. Targeted
  free delivery still needs an eligible line. A goods discount
  rounding to zero is likewise not applicable.
- **Window is the guard's**: redeemable `starts_at` through
  `ends_at` inclusive, even though the catalog summary stops
  advertising at `ends_at`. Limits read the guard's counts:
  total from `used_count`, per-user from unreleased redemptions.
  First-order is any prior order not cancelled/rejected.
- **Rejection precedence** is fixed: generic `COUPON_INVALID`
  (unknown, another store's, inactive, unapproved, not yet
  started — one answer, no identity leaked, so quoting is not a
  code oracle), then `COUPON_EXPIRED`, `COUPON_LIMIT_REACHED`,
  `COUPON_FIRST_ORDER_ONLY`, `COUPON_MIN_ORDER_NOT_MET`,
  `COUPON_NOT_APPLICABLE`. Named rejections carry the offer's
  identity and eligible subtotal so the client can explain them.
- **A supplied code is the offer** — it applies or is rejected,
  never silently replaced by a better auto offer (placement with
  the same code must reach the same answer). **No code
  auto-applies the best eligible sale** (`code IS NULL`): greatest
  benefit (goods + delivery discount), soonest ending on a tie,
  then id. One offer per order (G10) stands.

Tax and packaging are `"0.00"` in the response (G12), so the
breakdown the client renders is the placement breakdown.

### 5.3 Quote == placed, proven before placement exists

The property e2e quotes, then places by direct insert in one
transaction exactly as T4.07 will — order row carrying the
quote's `discount_total`/`delivery_discount` and `offer_id`,
multi-row `order_items` (DB fills snapshots, reserves), an
`offer_redemptions` row when an offer applied — and compares
every money field after COMMIT (the deferred validator runs).
Seven scenarios: plain zone-priced, percentage capped, targeted
category, fixed clamped to eligible, free-delivery offer,
threshold-plus-coupon, fractional rounding (2.5 × 99.99 =
249.98; 12.5% = 31.25). Two facts T4.07 inherits: the redemption
`discount_amount` is the offer's total benefit (goods discount,
or the fee for free delivery — `discount_total` stays 0 there,
and the deferred validator only cross-checks the redemption
when `discount_total > 0`); and the discount service takes the
placement transaction client, so evaluation reads its own writes
while `guard_offer_redemption`'s row lock remains the usage
authority — but evaluate before inserting the order row, or the
first-order check counts the order being placed (the guard
excludes it by id; the quote read cannot).

### 5.4 Error-prose mapping (G3, placement half)

`db-error-mapper` gained the exact 0001 sentences, one unit test
per string: `insufficient stock for …` → `OUT_OF_STOCK`,
`Invalid order transition: …` / items-locked / financially
frozen → `INVALID_ORDER_STATE`, unpaid-online →
`ORDER_NOT_PAYABLE`, handover → `DELIVERY_CODE_INVALID`, the
four `guard_offer_redemption` sentences (`is not redeemable` →
generic `COUPON_INVALID`, since the DB conflates
window/inactive/unapproved and the API distinguishes expired
before insert; usage-limit and per-user → `COUPON_LIMIT_REACHED`;
first-orders → `COUPON_FIRST_ORDER_ONLY`), offer-minimum →
`COUPON_MIN_ORDER_NOT_MET`, discount-exceeds-offer /
delivery-discount-unjustified / other-store offer →
`COUPON_INVALID`, `wallet balance cannot go negative` (and the
`wallets_balance_check` backstop) → `INSUFFICIENT_WALLET_BALANCE`,
`minimum/maximum order for % is …` → `QTY_MIN|MAX_INVALID` (the
variant quantity, not the store minimum — contrast
`order %: minimum order is %` → `MIN_ORDER_NOT_MET`),
`quantity of % must be a multiple of %` → `QTY_STEP_INVALID`,
`% is not available` → `ITEM_UNAVAILABLE` (store/rider sentences
excluded by order and lookahead), `delivery not available
(out_of_range|no_fee_tier|store_not_found)` →
`OUT_OF_RANGE` / `DELIVERY_UNAVAILABLE` / `STORE_NOT_APPROVED`,
inactive customer → `ACCOUNT_UNAVAILABLE`, and the money
invariants (`has no items`, discount/delivery-discount exceeds,
negative total, discount without/mismatched redemption) →
`VALIDATION_ERROR` rather than 500. Left unmapped on purpose:
`new orders must start as pending` and its kin are app bugs and
stay `INTERNAL_ERROR`; rider/payout/refund prose belongs to
T5.01/T6.01.

### 5.5 Tests and verification

New: `offer-discount.rules.test.ts` (24: eligible matrix,
half-up/cap/clamp arithmetic, window inclusivity, both limits,
first-order, whole-subtotal minimum, not-applicable cases,
precedence, auto best/tie-break), `checkout.service.test.ts`
(15: totals, stacking, every verdict family, generic vs named
coupon rejection, hard-error matrix, line issues/verdict order),
`checkout.schema.test.ts` (5: XORs, duplicates, bounds,
strictness), mapper placement-prose cases (31 exact strings +
the wallet CHECK), role-matrix entry, shared dispatch count
103 → 104, and `test/checkout-quote.e2e.test.ts` (13: itemised
happy path writing nothing, cart/address ownership, hard
errors/audience/CSRF, geography/minimum/closed/zone verdicts,
scheduled hours, line issues, capped percentage with usage
unconsumed, targeted eligible-only, the coupon rejection matrix,
first-order/per-user against placed orders, free delivery +
threshold stacking, auto-apply best vs code override vs platform
sale, and the quote==placed property). Platform auto offers the
suite creates are deactivated in-test and in `afterAll` — a live
platform sale would discount every later suite's no-code quote.

Verification, exact results: lint 6/6 packages, typecheck 6/6,
`format:check` clean, API tests 1985 passed / 19 skipped (134
files; the Redis contract), API e2e 698 passed (26 files),
shared 85 passed, `shared:check-i18n` 61 codes en+ne,
`openapi:check` and `check:api-types` clean (69 paths, 104
operations). No migration, so no `db:verify` in this task.
Suites ran against the existing `etarkari_test` (Postgres 16 +
PostGIS on 127.0.0.1:5433) with token-isolated fixtures, as they
are designed to. Shared was built before `openapi:export` (the
T4.04 trap: the export reads `ERROR_CODES` from the built
package).

---

## 6. T4.06 — Offers CRUD + approval

`src/modules/offers/offers.{controller,service,rules}.ts` +
`offers-crud.repository.ts` (discount reads stay in
`offers.repository.ts`), twelve operations, no migration:
owner/manager CRUD `/stores/:id/offers`, admin platform CRUD
`/admin/offers`, `POST /admin/offers/:id/approve|reject`, and the
public `GET /stores/:id/offers`. OpenAPI regenerated (75 paths,
116 operations) with the shared client; the role-matrix public
allowlist gained the public list and the allowed-empty-body table
the other eleven. Two new error codes (en+ne — 63 codes):
`COUPON_CODE_TAKEN` (409) and `OFFER_STATUS_CONFLICT` (409).

### 6.1 One GET, two audiences; who may write

The public list and the management list share
`GET /stores/:id/offers`: anonymous shoppers get approved,
active, in-window, not-total-exhausted offers of an approved
store (platform included, soonest-ending first — the catalog
summary extended with description, `startsAt`, `targets` and an
explicit `autoApplied` beside `code: null`); `management=true`
is the explicit widening (the shelf's `includeInactive` pattern)
to every offer of the store in every approval state, full shape,
newest first, for owner/staff/admin — anonymous 401, anyone else
the ownership 404, and no cache header because the response
varies by flag and caller. `approval` filters the management
view only (422 without the flag). Writes are the products
audience: admin/owner/**manager**, plain staff read the
management view but get 403 on write, cross-store probes the
ownership 404, any store status (only deleted/missing refuses).
Admin PATCH/DELETE is platform-only (a store offer there is
404 — approve/reject is its admin surface) and admin GET/list
span every scope, with `scope`/`approval`/`storeId` filters so
`approval=pending` is the approval queue.

### 6.2 What the guard does, and what the API must add

Verified against the trigger text: `guard_offer_creator` forces
an owner-created store offer to `pending` **on INSERT only**,
refuses non-admin creators/approvers, and its UPDATE column list
(scope/store/creator/approval/approver) does not include title,
value or targets — so a value edit on an approved offer would
not even fire it, and an admin-created store offer would start
approved. The API therefore forces **every** store offer to
`pending` on create, auto-approves platform offers (admin
creator and approver of record, which the guard requires), and
**re-pends on any material edit**: anything except an
`isActive`-only toggle and except a no-op (decimal spelling and
target order included) returns `approved → pending` with the
approver cleared and resubmits `rejected → pending`. Title edits
count as material — the bilingual title is a customer-facing
claim. Deactivating must not re-pend, or reactivating would need
fresh approval for already-approved terms. Decisions:
approve from `pending`/`rejected`, reject from
`pending`/`approved` (rejecting an approved offer is the
takedown the owner cannot undo by reactivating), platform
offers cannot be decided; illegal transitions are 409
`OFFER_STATUS_CONFLICT` with `fromStatus`/`toStatus`. `reason`
is optional on both (the task's `{reason?}`) and audited.

A manager-created store offer records the **store owner** as
`created_by`: the guard admits only the owner or an admin as
creator, so `created_by = manager` would be refused by the DB.
The audit actor (`app.user_id`) is the manager who acted, so the
trail still names them; `createdBy` is the owner of record,
documented on the wire. A migration relaxing the guard to admit
managers was rejected — no planned migration covers offers, and
the API rule is exact without one.

### 6.3 Fields, codes, targets, funding

Wire names follow the columns and the catalog summary
(`fixed_amount`, `discountValue`, `maxDiscountAmount`,
`minOrderAmount`, `usageLimitTotal`/`usageLimitPerUser`) rather
than new synonyms; money/percent are decimal strings, both
titles required. Rules are judged on the merged state
(`offers.rules.ts`, the variant pattern): percentage in
(0, 100], fixed above 0, free-delivery value exactly 0 **and no
cap** (§5: a cap cannot partially waive a fee, so the
combination is refused, not ignored — switching type by PATCH
must also send `discountValue: "0.00"` and
`maxDiscountAmount: null`), `endsAt > startsAt` (a past window
is allowed; it is simply expired), per-user limit at most the
total and the total never below `used_count` (the emergency
stop is deactivation). Defaults: `usageLimitPerUser` 1 (the
column default; explicit `null` is unlimited),
`minOrderAmount` `"0.00"`, `isActive` true.

Codes are optional, trimmed and upper-cased, 3–40
`[A-Za-z0-9_-]`; `code: null` is the auto-applied sale.
Uniqueness is **global** — `uq_offer_code` is on `upper(code)`
with no scope or active clause — so a taken code is 409
`COUPON_CODE_TAKEN` even on another store and even after the
holder is deactivated; the service pre-checks and the index is
the race backstop (mapped, with the offer CHECKs and the
guard prose, in `db-error-mapper`).

`targets[]` is `{type: product|category, id}`, at most 100, one
kind only (mixed is 422: `applies_to` is a single enum and the
discount service judges one kind, so a mixed list could not mean
what it says), no duplicates; `appliesTo` is derived, never
client-set, and PATCH replaces targets wholesale. A store offer
targets only its own store's live products (another store's is
422 `target_product_not_in_store`, missing/deleted
`target_product_not_found`); categories are the global taxonomy
(`target_category_not_found`), subtree semantics at quote time
as advertised in §2.3. Platform offers target any live product
or category. Existing targets are not re-judged on unrelated
edits. `fundedBy`: store offers are always `store`-funded
(sending `platform` is 422 — an owner cannot make the platform
pay); platform offers default to `platform`-funded (the DB
default `store` would silently charge stores for an admin
promotion) and an admin may choose `store`. `banner_url` is not
exposed — no upload purpose or roadmap field asks for it yet.

DELETE deactivates and returns the offer, idempotently; the
row, targets and redemption history stay, approval is
untouched, and PATCH `isActive: true` reactivates.

### 6.4 Audit, reconciled with the trigger

`trg_audit_offers_i` snapshots every INSERT and
`trg_audit_offers_u` fires on approval/is_active/discount_value/
ends_at/usage_limit_total changes, so per roadmap §3 rule 8
there is no API `offer.create` or `offer.deactivate` — create
is `offers.insert`, deactivation the trigger's `offers.update`.
The API writes `offer.update` only for what the trigger cannot
capture (none of the watched columns moved, or the targets
changed — no trigger watches `offer_targets`), and
`offer.approve`/`offer.reject` as the decision record carrying
the reason beside the trigger's snapshot (the `store.approve`
pairing). Entity type `offer` joined `AuditEntityType`; the
catalog test pins the three new actions. Rate limits:
`offerMutations`/`adminOfferMutations` 60/15 min per user,
`offerReads`/`adminOfferReads` 120/min per user, `publicOffers`
120/min per IP; CSRF guard on every unsafe method.

### 6.5 Tests and verification

New: `offers.rules.test.ts` (14: value rules per type,
free-delivery cap refusal, window/limit/funding coherence,
mixed/duplicate targets, material vs toggle vs no-op, decision
machine, trigger-capture matrix), `offers.service.test.ts`
(14: pending-on-create for owner/manager/admin, manager records
owner, staff 403/cross-store 404, platform auto-approve,
decision conflicts + audit, re-pending/resubmission, audit
layering, idempotent deactivate, list audiences),
`offers.schema.test.ts` (8: decimal strings, strictness, code
charset, target cap, timestamps), mapper backstop cases
(`uq_offer_code`, offer CHECKs, guard prose), role-matrix
entries, shared dispatch count 104 → 116, and
`test/offers.e2e.test.ts` (10: pending invisible in public list
and generic at quote until approved, then exact quote totals;
manager/staff/cross-store/customer audiences; the validation
matrix; category-ancestor and product targets discounting only
eligible lines; free-delivery waiver and auto-applied listing;
expired `COUPON_EXPIRED` / exhausted `COUPON_LIMIT_REACHED`
leaving the public list; platform offer everywhere + edit stays
approved + deactivate + code still taken; material-edit
re-pending vs toggle vs resubmission vs decision conflicts;
DELETE idempotence with exact audit action sequence; cookie
CSRF). Offers the suite creates are deactivated in `afterAll`
so no auto sale leaks into later quotes.

Verification, exact results: lint 6/6 packages, typecheck 6/6,
`format:check` clean, API tests 2098 passed / 19 skipped (138
files; the Redis contract), API e2e 774 passed (27 files),
shared 85 passed, `shared:check-i18n` 63 codes en+ne,
`openapi:check` and `check:api-types` clean (75 paths, 116
operations). No migration, so no `db:verify` in this task.
`etarkari_test` was refreshed before the full gates
(`db:test-create`, 6 migrations): the accumulated category
fixtures from repeated runs had outgrown the categories suite's
100-row first page — database pollution, not a regression,
confirmed by the suite passing on the fresh database. Shared
was built before `openapi:export` (the T4.04 trap).

---

## 7. T4.07 — Order placement

`src/modules/orders/orders.{controller,service,repository,rules}.ts`,
one customer operation `POST /me/orders`, no migration: the orders
triggers (derive-total, fill-item, reserve, redemption guard,
deferred money validator, wallet ledger) already carry the rules.
OpenAPI regenerated (76 paths, 117 operations) with the shared
client; the role matrix gained the operation's allowed-empty-body
answer (422). Two new error codes (en+ne — 65 codes):
`PAYMENT_METHOD_UNAVAILABLE` (422) and `IDEMPOTENCY_CONFLICT`
(409). `CheckoutRepository`'s reads gained an optional transaction
client, so placement re-validates the identical rows the quote
judged, inside the placing transaction.

### 7.1 One transaction, customer row locked first

The customer row lock is the serialisation point every customer
mutation shares: it closes the Phase 2 deletion race (placement
cannot slip past a concurrent account deletion — deleted is 401,
non-active `ACCOUNT_UNAVAILABLE`, the DB trigger's own code), it
serialises one customer's placements so a double-submit's second
transaction waits and then replays the first's order, and it makes
the cart/address reads stable (the cart row is additionally
`FOR UPDATE`, so the stale-cart job cannot abandon a cart
mid-placement; conversion asserts exactly one active row).
Cross-customer oversell is decided by `reserve_item_stock`'s
inventory row lock; lines insert in one multi-row statement sorted
by product, so two placements sharing products lock inventory in
the same order instead of deadlocking (deadlock/serialization
retries are on, and safe: the idempotency check inside the
transaction makes a re-run answer the placed order). A refused
placement rolls back whole — no partial order, reservation,
redemption or debit, proven for oversell and insufficient wallet.

Quote verdicts become hard errors with the same codes in the
quote's fixed order (`STORE_CLOSED`, geography, minimum, line
issues), thrown before any write with the offending line's bounds
in `params`; the coupon is evaluated only once the order itself is
placeable (its verdict ranks last) and **before the order insert**
(the §5.3 first-order rule), its rejection thrown with its code.
Hard incoherence is the quote's matrix unchanged (foreign
cart/address 404, cross-store 422, empty cart 422). The address
snapshot falls back to the account's name/phone when the address
carries no recipient (the order columns are NOT NULL, the
address's are not). The response is re-read from the DB rows, so
the totals shown are the totals derived; tax/packaging are 0
(G12).

### 7.2 Idempotency: required key, semantic replay

`Idempotency-Key` is a required header, 8–100 characters of
`[A-Za-z0-9._~-]`, scoped to the customer by
`uq_order_idem (customer_id, idempotency_key)`; missing/malformed
is 422 naming the header — there is no keyless path, because
keyless placement is the double-order the header exists to
prevent. First placement answers **201** with the delivery code;
a replay with the same key and the same order answers **200**
with the original and `deliveryCode: null` (only the HMAC is
stored, so the code cannot be re-derived — it is returned once,
as the roadmap fixes); the same key with a different order is
409 `IDEMPOTENCY_CONFLICT`, and the unique index is mapped to the
same code as the race backstop.

Replay judgement is **semantic, not byte-wise**, derived from the
stored order (no fingerprint column exists): store, address,
payment method, scheduled instant, trimmed instructions, the
applied offer's code upper-cased (null for none/auto — a supplied
code that did not apply never placed an order, because placement
refuses a rejected code), and variant→quantity in milli-units.
The selection may arrive as the cart that placed the order
(converted by then; its lines are the order's) or as the
equivalent `items`. The replay check runs before every state
judgement, so a retry after the store closed, the schedule
passed, COD was switched off or the coupon exhausted still
answers the order it placed; a suspended account is refused
before replay (its sessions are revoked anyway).

The delivery code is 4 digits from the CSPRNG, stored as
`HMAC(HMAC_KEY, "delivery-code|<orderId>|<code>")` hex — the
order id (app-generated so the hash can bind before the insert)
makes the same code hash differently per order. **T6.06's verify
must recompute exactly this.** Handoff for T4.08: its roadmap
line shows the delivery code on order detail "only while
undelivered", but a hash-only code cannot be redisplayed; that
task must either regenerate the code on read (invalidating the
placement response's copy) or drop the display — decided there,
not silently here.

### 7.3 Payment methods: COD and wallet place, eSewa/Khalti 501

`esewa`/`khalti` answer 501 `NOT_IMPLEMENTED` before any state is
read (after replay) — never a fake success, per the phase goal.
COD honours `cod_enabled`, read inside the transaction: a present
row enables COD only when exactly JSON `true` (malformed fails
closed), an absent row is the seeded default; switched off is 422
`PAYMENT_METHOD_UNAVAILABLE` with `paymentMethod` in params,
distinct from 501 because the method exists and another choice
places the same order. No COD payment row is written — the DB
creates the paid COD payment at delivery, when the cash exists.

**Wallet places now**, ahead of T5.04's wallet surface: the
roadmap accepts `cod` and `wallet` until Phase 5, and the ledger
already supports the debit — 0002 revokes writes on `wallets`
itself, but `wallet_transactions` INSERT is the sanctioned path
and `apply_wallet_txn` (SECURITY DEFINER) applies it and refuses
a negative balance, rolling the placement back. Placement
pre-checks the balance for a param-carrying
`INSUFFICIENT_WALLET_BALANCE` (402, total and balance) and the
trigger remains the authority; the debit (`order_payment`,
negative total) and a paid `payments` row land in the placing
transaction, so `payment_status` is `paid` and a later refund
routes back to the wallet by the DB's own effects. A zero-total
wallet order is `paid` by construction with no debit/payment row
(`amount > 0` forbids the row). T5.04 inherits a working debit;
its remaining scope is the wallet read/top-up surface.

### 7.4 Scheduled orders, audit, rate limit

`scheduledFor` must be **30 minutes to 7 days** ahead (422
`scheduled_for_too_soon` / `scheduled_for_too_far`): inside half
an hour the honest answer is an immediate order, and beyond a
week the reservation would freeze speculation. Store-open is
judged at the scheduled instant by the quote's rule (approved,
switched on, inside that day's hours in the store timezone — G17
closed); prices, stock and offers are judged at placement, as the
quote promised. The DB trigger's own past/approval checks remain
the backstop.

Audit `order.place` (entity `order` joined `AuditEntityType`)
inside the placing transaction: store, order number, payment
method, total, line count, offer, schedule — never the delivery
code or the idempotency key; a replay writes no second row. Rate
limit `orderPlacement` 30/15 min per user (retries spend the same
bucket; a flaky network still fits). CSRF guard as everywhere.

### 7.5 Tests and verification

New: `orders.rules.test.ts` (10: key shape, scheduled window
boundaries, semantic fingerprint incl. quantity spelling and
every differing field, hash binding), `orders.schema.test.ts`
(4: XOR, duplicates, address/method required, strictness),
`orders.service.test.ts` (16: snapshot fallback + hashed code +
audit without secrets, cart conversion, replay/conflict,
suspended/deleted, 501/COD-off, scheduled window, verdict order
with bounds, coupon rejection/redemption benefit incl.
free-delivery, wallet debit/insufficient/zero-total, incoherence
matrix), audit catalog entry, role-matrix entry, shared dispatch
count 116 → 117, and `test/order-placement.e2e.test.ts` (12:
happy path reserves/snapshots/code-hash/audit/no COD payment;
quote == placed with cart conversion; replay 200 + conflict 409

- missing/short key 422; parallel double-submit one order;
  oversell no partial; two-customer last-unit race; coupon
  redemption + `used_count` + replay not re-consuming + per-user
  limit; suspended/anonymous/rider/CSRF; scheduled hours +
  window; eSewa/Khalti 501 + COD switch; wallet exact debit +
  insufficient; verdict/incoherence matrix).

Verification, exact results: lint 6/6 packages, typecheck 6/6,
`format:check` clean, API tests 2146 passed / 19 skipped (142
files; the Redis contract), API e2e 792 passed (28 files),
shared 85 passed, `shared:check-i18n` 65 codes en+ne,
`openapi:check` and `check:api-types` clean (76 paths, 117
operations). No migration, so no `db:verify` in this task.
`etarkari_test` was refreshed first (`db:test-create`, 6
migrations). Shared was built before `openapi:export` (the T4.04
trap).

## 8. T4.08 — Customer order reads + cancel

Three operations on the placement controller, no migration, no new
error codes (`INVALID_ORDER_STATE` already existed, 409):
`GET /me/orders`, `GET /me/orders/:id`, `POST /me/orders/:id/cancel`.
OpenAPI regenerated (78 paths, 120 operations) with the shared
client; the role matrix gained the three allowed-role answers
(list 200, dummy detail 404, empty-body cancel 422). Rate limits:
`orderReads` 120/min per user (list + detail; status polling
headroom for T4.10), `orderCancel` 30/15 min per user. CSRF on
cancel, as everywhere.

### 8.1 The delivery code is never redisplayed (roadmap deviation)

The roadmap line shows the delivery code on detail "only while
undelivered", but §7.2 stored only its HMAC, so redisplay is
impossible. The alternative — regenerate the code on read —
invalidates the copy the placement 201 handed the client every
time any session reads the order, and lets a stolen session rotate
the handover secret at will; a customer who screenshotted the
code would find it silently wrong at the door. **Decision: no
read returns the code at all** (the field is absent, not null);
the client stores it from the placement response, exactly as it
already must for an idempotent replay (§7.2). Recorded as a
deliberate deviation, in the schema and path descriptions too,
so no client is built expecting it.

### 8.2 Reads: summary cards, one full snapshot detail

The list is keyset-paged (`placed_at` desc, `id` desc,
microsecond cursor — the favorites pattern), optionally filtered
to one `status`, and renders cards: order number, store summary
(id, slug, bilingual names, logo, phone — live storefront values;
orders snapshot the address and lines, not the store), status,
payment method/status, total, line count, placed/scheduled times.
The detail is the whole record: snapshot lines including
`quantityFulfilled`, line discount and the frozen return policy,
money breakdown with `offerCode`, delivery snapshot (recipient,
text, pin, instructions, DB-measured distance), status history
oldest-first (actor not exposed to the customer; the reason rides
`cancellationReason`), refunds oldest-first, every lifecycle
timestamp and `updatedAt` as a polling version. Another
customer's order, a missing id and a malformed id are the one
ownership 404, on detail and cancel alike; every statement is
scoped by `customer_id`.

### 8.3 Cancel: narrow, reasoned, not idempotent

Allowed from `pending`/`accepted`/`preparing` only — deliberately
narrower than the DB transition table, which also permits
cancelling from `ready_for_pickup`/`rider_assigned`/`picked_up`
(the store's, rider's and failed-delivery paths). Once packed,
the reservation has become a sale of weighed perishables; the
customer's window closes. Anything else, **a repeat cancel
included, is 409 `INVALID_ORDER_STATE`** with `fromStatus`/
`toStatus` params — cancel is not idempotent-200, because the
second call carries a reason that would silently be discarded;
a client unsure whether its cancel landed reads the detail.

`reason` is required free text (trimmed, 1–500, the offer-decision
bound), stored verbatim on `orders.cancellation_reason` with
`cancelled_by` = the customer; the column is `TEXT`, there is no
cancel-reason enum to honour, and a client may send a canned
choice as the string (T4.10's `store_timeout` fits the same
column). `cancelled_at` is the transition trigger's stamp, the
history note stays null (G14). The customer row locks first (the
placement serialisation point), then the order row `FOR UPDATE`,
so a concurrent store transition or double-tap is decided by
whoever locks first and the loser re-reads the decided status;
the UPDATE repeats the status predicate as backstop. A suspended
customer may still cancel — it only releases stock and queues
their money back — while a deleted account is 401, as placement.

Everything consequential is the DB's, verified not
reimplemented: `order_status_effects` releases the stock
reservation and the coupon usage (`used_count` back down,
redemption `released_at` set — the coupon is usable again even
at a per-user limit of 1) and queues a `pending` refund for
prepaid money, linked to the payment; a wallet order's balance is
not re-credited until Phase 5 processes the refund, and
`payment_status` stays `paid` meanwhile. COD queues nothing —
no cash existed. The answer is the detail re-read inside the
cancelling transaction, refund row included, at 200.

Audit `order.cancel` beside the history row, not instead of it:
`log_order_status` already records the transition with the
customer as actor (from `app.user_id`, set by `withTx` — proven
in e2e), so the audit row is the decision record history cannot
carry, the `offer.approve` pairing: from-status, reason, payment
method, total, and the queued refund amount (null when nothing
was prepaid).

### 8.4 Tests and verification

New: rules +3 (cancellable set narrower than the DB table,
microsecond cursor round-trip/foreign shapes, id shape), schema
+2 (list query, cancel reason bounds/strictness), service +6
(list cursor/filter/no-code, detail snapshots/history/refunds,
ownership 404s, preparing cancel + audit with queued refund,
ready/repeat 409s, suspended-may-cancel vs deleted 401), audit
catalog entry, role-matrix entries, shared dispatch count
117 → 120, and `test/order-reads-cancel.e2e.test.ts` (7:
detail snapshot + fulfilled qty + isolation; list order/cursor
walk/filter; cancel restores reserved stock with
reason/by/at, history actor, audit, no COD refund, repeat 409;
coupon release and reuse at per-user limit 1; wallet refund
queued pending for the total, balance untouched; ready 409
untouched; anonymous/rider/CSRF).

Verification, exact results: lint 6/6 packages, typecheck 6/6,
`format:check` clean, API tests 2182 passed / 19 skipped (143
files), API e2e 817 passed (29 files), shared 85 passed,
`shared:check-i18n` 65 codes en+ne, `openapi:check` and
`check:api-types` clean (78 paths, 120 operations). No
migration, so no `db:verify` in this task. Shared was built
before `openapi:export` (the T4.04 trap).

## 9. T4.09 — Store order operations

Seven operations in `src/modules/orders/store-orders.*`
(controller/service/repository/rules beside the customer
module, reusing its item/refund reads), no migration: the
order triggers already carry the rules. OpenAPI regenerated
(85 paths, 127 operations) with the shared client; the role
matrix gained the seven allowed-role answers (queue/detail/
body-less transitions 404 on the dummy store, reject/weigh
422). One new error code (en+ne — 66 codes):
`ORDER_ITEMS_UNWEIGHED` (409). Rate limits: `storeOrderReads`
120/min per user (queue polling), `storeOrderMutations`
300/15 min per user (a 20-line order is 24 calls). CSRF on
every write, as everywhere.

### 9.1 Plain staff operate; reject is a decision

The T3 pattern — plain staff read-only — governs
configuration (fees, hours, catalog, stock), where a wrong
write reprices the store. Orders are operations: the person
holding the tomatoes is plain staff, and gating accept/
preparing/weigh/ready behind a manager would stall every
order on one account. **Decision: any staff of the store may
read and operate; reject is manager/owner/admin only** (plain
staff 403, the store was listed to them), because refusing
revenue and queueing a refund is a decision like the config
writes. Admin and the owner do everything; a cross-store
probe is the ownership 404 on every verb, admin included for
a missing store. This also settles the roadmap's silence on
who weighs: the bench.

### 9.2 Queue, detail, and the customer's phone

The queue is keyset-paged **pending-priority, oldest first**
(`pending` band first — those orders await a decision against
T4.10's accept timeout — then every other status, oldest
placed first inside each band; the band rides the cursor).
`?status=` collapses it to plain oldest-first. Cards carry
the recipient name, status, payment, total and line count —
not the phone. The detail is the customer's snapshot record
plus what the bench needs and the customer detail withholds:
**customer name and phone in full** (the store must be able
to call about a substitution; masking would defeat the
contact the order itself created, and the number is one
deliberate open away from the queue), the delivery snapshot,
history **with actors**, `cancelledBy`, refunds and
`totalAdjustedAt`. The delivery code is absent here too —
only its HMAC is stored and the store has no use for the
handover secret. Every operation answers the detail as
decided, re-read inside the writing transaction.

### 9.3 Transitions: one each, DB-enforced, nothing idempotent

Each operation is exactly one transition from exactly one
status (accept/reject from `pending`, preparing from
`accepted`, ready from `preparing`); anything else — a repeat
included — is 409 `INVALID_ORDER_STATE` with
`fromStatus`/`toStatus`, the cancel pattern. Reject is
`pending`-only even though the DB allows cancelling later
states: once accepted the customer was told the order is
coming, and the store's exit is the customer's cancel or a
support path, not a silent un-accept. The order row locks
first (the serialisation point against a customer cancel or
a second staff member), the UPDATE repeats the status
predicate, and `enforce_order_transition` remains the
authority behind both. Accepting an unpaid online order is
pre-checked to 409 `ORDER_NOT_PAYABLE` with
payment method/status params (the trigger's `online payment
is not confirmed yet` prose maps to the same code as the race
backstop); COD accepts unpaid, wallet accepts paid. Reject
requires the reason (trimmed, 1–500, stored verbatim with
`cancelled_by` = the actor; `cancelled_at` is the trigger's
stamp) and everything consequential is the DB's, verified
not reimplemented: `order_status_effects` releases the stock
reservation and coupon usage (usable again even at a
per-user limit of 1) and queues a pending refund for prepaid
money.

Audit `order.accept/reject/preparing/ready` beside the
history row, not instead of it — history records the
transition and actor (from `app.user_id`, proven in e2e),
the audit row is the decision record carrying store, payment
method, total, the reject reason, and the refund that
transition queued (diffed by id, so reject's prepaid refund
and ready's weight-adjustment refund are named exactly).
This extends the roadmap's `order.accept/reject/ready` with
`preparing`, for the same reason cancel audits beside
history: who started packing, against which total, is what a
later weighing dispute reads.

### 9.4 Weighing: tolerance, totals, and the unweighed refusal

`PATCH …/items/:itemId {quantityFulfilled}` is
**`preparing`-only** (before that nothing is packed; after
`ready` the DB locks the lines) — otherwise 409
`INVALID_ORDER_STATE` with `requiredStatus`. The quantity is
a decimal string, `"0"` allowed (a line that could not be
packed at all), re-weighing to correct a line allowed while
preparing, every weigh audited (`order.weigh` — the only
actor record weighing has — with before/after quantities and
totals).

The DB rule, verified in `fill_order_item`: fulfilled may
exceed ordered by the `weight_tolerance_pct` platform setting
(seeded 5) **for COD only; prepaid tolerance is 0** — a
prepaid customer already paid for the ordered quantity, a
COD customer pays the adjusted total at the door. The
service pre-checks in exact milli-unit arithmetic (the
setting read inside the transaction, malformed values
mirroring the seeded 5 rather than inventing a wider
tolerance) and answers 422 `WEIGHT_TOLERANCE_EXCEEDED` with
ordered/fulfilled/tolerance params; the trigger's
`packed quantity … exceeds ordered …` prose now maps to the
same code (it was unmapped — a 500 waiting for its first
over-weigh). **Under-weighing has no floor beyond zero**:
the generated `line_total` follows the fulfilled quantity,
`recalc_order_subtotals` re-derives subtotal/total with the
coupon discount clamped, and at `ready` the DB queues the
prepaid difference as a `weight adjustment` refund while a
COD total simply drops. When a weigh changes the total the
service stamps `total_adjusted_at` (the column's stated
purpose, which no trigger maintains; latest adjustment
wins, the audit trail keeps every step).

Ready with any line still unweighed is the new 409
**`ORDER_ITEMS_UNWEIGHED`** with `unweighedCount` — distinct
from `INVALID_ORDER_STATE` because the transition is legal
from `preparing` and the packing client should highlight the
unweighed lines, not report a state error. The trigger's
`confirm/weigh every item …` prose was remapped from the
generic `VALIDATION_ERROR` to the same code, so the race
backstop answers identically. At ready, the reservation
converts to a sale at the weighed quantities (proven:
reserved drops by the ordered quantity, on-hand by the
weighed one).

### 9.5 Tests and verification

New: `store-orders.rules.test.ts` (9: transition table,
staff/manager split, tolerance boundary/prepaid/fractional/
setting mirror, queue cursor), `store-orders.service.test.ts`
(13: queue card without phone, detail phone/actors,
cross-store/customer refusals, staff accept + audit, unpaid
online vs paid wallet, wrong-status/repeat, staff-reject 403
vs manager reject with refund audit, ready unweighed count,
foreign 404, COD ceiling weigh + adjustment stamp, tolerance
bounds both methods, under-weigh, weigh outside preparing),
schema +3 (queue query, reject reason, weigh quantity),
db-error-mapper rows (packed-quantity prose, unweighed
remap), audit catalog +5, role-matrix entries, shared
dispatch count 120 → 127, and
`test/store-order-operations.e2e.test.ts` (8: pending→ready
walk by plain staff with COD 5% over-weigh adjusting
290.00 → 300.00, history actors, audit sequence, sale at
weighed quantity; queue priority/filter/cursor; reject
restores stock+coupon with wallet refund queued and staff
403; ready unweighed 409; COD beyond 5% refused and
under-weigh dropping the total; wallet over-weigh refused
and under-weigh queueing the 50.00 weight-adjustment refund;
unpaid eSewa accept `ORDER_NOT_PAYABLE` then paid accepts;
cross-store 404s, anonymous/customer/rider/CSRF).

Verification, exact results: lint 6/6 packages, typecheck
6/6, `format:check` clean, API tests 2257 passed / 19
skipped (146 files), API e2e 867 passed (30 files), shared
85 passed, `shared:check-i18n` 66 codes en+ne,
`openapi:check` and `check:api-types` clean (85 paths, 127
operations). No migration, so no
`db:verify` in this task. Shared was built before
`openapi:export` (the T4.04 trap); `etarkari_test` was
refreshed first (`db:test-create`, 6 migrations).

## 10. T4.10 — Order expiry + realtime decision, and Phase 4 exit

Migration **0007** (the next number after 0006), one new
maintenance job, one header on an existing read, no new
operations and no new error codes: OpenAPI stays 85 paths / 127
operations, regenerated for the `ETag`/`If-None-Match` contract
with the shared client. ADR
[0022](./decisions/0022-order-status-polling.md) records the
realtime decision; `docs/ops-jobs.md` gains the job.

### 10.1 The setting and the deadline

`order_accept_timeout_minutes` is seeded by 0007 at **30** with
`ON CONFLICT (key) DO NOTHING` — re-applying the seed never
resets an admin-tuned value (SQL suite S2 proves the upsert
keeps a tuned 45). The job reads it once per run through
`parseOrderAcceptTimeoutMinutes`
(`jobs/order-expiry.rules.ts`): a JSON number or numeric string
naming an integer in **5..1440** is honoured; anything else —
absent, boolean, fraction, zero, a `3000`-for-`30` typo — falls
back to the seeded 30 rather than clamping, the
weight-tolerance rule: a malformed console write must neither
mass-cancel fresh orders nor silently become a day-long timeout
nobody chose. 0007 also adds the partial index
`idx_orders_pending_placed` so the scan never walks
delivered/cancelled history.

The deadline (`orderAcceptDeadline`, mirrored in the job's SQL
and proven against real rows): an immediate order expires at
`placed_at + timeout`. A **scheduled** order expires at the
later of `placed_at + timeout` and the earlier of
`scheduled_for - timeout` and `placed_at + 24h` — the store
always gets its full timeout from placement (a 30-minute
timeout must not kill an order scheduled 45 minutes out before
anyone could react), ideally decides a timeout before packing
time, and never leaves a week-out order unconfirmed for a
week: a day is the confirmation cap. Expiry is
`now >= deadline`.

### 10.2 The job: every minute, per-order transactions

`order-expiry` runs **every minute**, first run 30 s after boot
(ahead of drift-check, so a restart clears what expired while
the API was down first). Five minutes was considered and
rejected: the timeout is a customer-facing promise tunable down
to 5 minutes, the scan is the partial pending index, and a run
cancels at most **100** orders (oldest deadline first; the
cadence drains any backlog), so the minute cadence is cheap
and the cancellation lands within a minute of the deadline.

Candidates are scanned unlocked, then each order is locked
`FOR UPDATE` in **its own transaction** and re-judged — still
`pending`, deadline still crossed — before an update that
repeats the status predicate: `status = 'cancelled'`,
`cancellation_reason = 'store_timeout'`, `cancelled_by` null.
A store accept, a customer cancel or a second job instance
that locks first wins; the loser sees the decided status and
skips unaudited, which is also the idempotence proof. Per-order
transactions isolate failures: one poisoned order counts as
`failed`, logs at `error` with its id, stays pending and is
retried next minute instead of rolling back the batch and
blocking every later expiry behind it. Everything
consequential is the DB's, verified not reimplemented:
`order_status_effects` releases the stock reservation and the
coupon usage (`used_count` back down, redemption released) and
queues the pending refund for prepaid money. History actor is
null (`withTx(null)`), and each cancellation audits
`order.auto_cancel` (actor null, joined the catalog) inside its
transaction: store, order number, timeout judged against,
placed/scheduled/deadline, payment method, total, and the
refund the trigger queued (diffed by id, the store-reject
pattern; null for COD). A non-zero run logs at `warn`;
`rows=<n>` carries `cancelled/failed/timeoutMinutes` detail.

Trap found by the e2e, not by reading: the locked re-read
bound a parameter its SQL never referenced (the scan's `now`
carried over), so every per-order transaction failed its bind
and the job cancelled nothing while reporting `failed` — the
failure isolation worked exactly as designed and hid the bug
from everything except the acceptance test. Parameter
numbering in the two statements now differs deliberately
(scan `$1..$4`, lock `$1..$3`) and is commented as such by
shape.

### 10.3 Realtime: polling with a representation ETag (ADR 0022)

SSE and WebSocket were rejected for now (ADR 0022): status
changes are human-paced, there is no push sender yet, the rate
limits were already sized for polling, and either streaming
option is a subsystem (auth-on-connect, heartbeat, reconnect,
cross-instance fan-out) bought to save seconds. Push, when it
lands, becomes the wake-up; polling remains reconciliation.

`GET /me/orders/:id` — the customer detail only, the surface
the roadmap named — carries a weak `ETag` and
`Cache-Control: private, no-cache` (plus `Vary:
Authorization, Cookie`); a matching `If-None-Match` answers
**304** with no body. One correction to the roadmap sketch:
the validator is a **hash of the rendered representation, not
`updated_at`**. Weighing a line to exactly its ordered
quantity changes `quantityFulfilled` without touching the
orders row (the subtotal recalc no-ops, `total_adjusted_at`
stamps only when the total moves), refund status lives on
`refunds`, the store summary is live storefront values, and
`updatedAt` renders at millisecond precision — an
`updated_at` tag would 304 over real changes. Hashing what the
client would receive makes the tag change exactly when the
body would; `updatedAt` stays in the body as the readable
version. Ownership is judged before the tag (the service reads
the caller's order or throws), so a foreign order holding the
exact tag is still the one 404, never a 304. The store
queue/detail carry no ETag yet — queue membership changes
under the poller, and the same pattern extends to the store
detail when a client needs it. Suggested cadence 10–15 s
while live, inside `orderReads` 120/min.

### 10.4 Tests and verification

New: `order-expiry.rules.test.ts` (6: setting bounds/fallback
matrix, deadline immediate/scheduled/full-timeout/24h-cap),
maintenance-jobs +4 (seventh registration at 60 s/30 s stagger,
stale cancel shape + audit, malformed-setting fallback,
decided-between-scan-and-lock skip, one failure not stopping
the batch), orders.rules +4 (weak tag stability, change
without `updatedAt` moving, weak-comparison matching,
stale/garbage/missing), audit catalog +1, SQL suite
`0007_order_accept_timeout` (3: seeded bounded number,
re-seed keeps tuned value, partial index), and
`test/order-expiry.e2e.test.ts` (6: stale wallet+coupon order
auto-cancels once — reason/by/at, stock and coupon released,
190.00 refund queued, history + audit actor null, second run
a no-op; fresh untouched; scheduled deadline + 24h cap;
accept race exactly one winner and accepted never expires;
tuned 5 honoured, malformed 0 falls back; ETag 304/empty,
foreign-tag 404, accept changes the tag, settled 304).

Verification, exact results: lint 6/6 packages, typecheck
6/6, `format:check` clean, API tests 2278 passed / 19 skipped
(149 files), API e2e 874 passed (32 files), shared 85 passed,
`shared:check-i18n` 66 codes en+ne, `openapi:check` and
`check:api-types` clean (85 paths, 127 operations),
`db:verify` green (7 migrations; SQL 218 passed / 0 failed
across 6 suites; hardening 32; concurrency 11). Shared was
built before `openapi:export` (the T4.04 trap);
`etarkari_test` was refreshed first (`db:test-create`, 7
migrations).

### 10.5 Phase 4 exit

The exit smoke is permanent: `test/phase4-smoke.e2e.test.ts`
(1 test) — the customer discovers the seeded-like store at
their pin (serviceable, open, tier fee quoted), browses the
catalog (in stock, priced), carts two lines, quotes with no
verdicts at exactly 290.00, places COD from the cart (quote ==
placed, delivery code once, stock reserved), the store
accepts/prepares/weighs (COD 5% over-weigh 290.00 → 300.00)
and readies with the reservation converting to a sale at the
weighed quantity, the customer polls the detail to a 304, and
a second order is cancelled with its reserved stock restored
and no COD refund. The other exit criteria are their own
gates, all green in §10.4: the concurrency suite (11 checks,
inside `db:verify`) and the role matrix (inside the e2e run,
complete at 127 operations). Out of scope as the roadmap
fixed: rider assignment/delivery (Phase 6), online payment
capture (Phase 5), order editing after placement, split
payments, tips.

**Phase 4 is complete**: T4.01–T4.10 landed, 85 paths / 127
operations, 66 error codes, 7 migrations. Phase 5 (payments,
wallet, refunds, returns, reviews) is next; its T5.01
migration takes number 0008 — the roadmap's "migration 0006"
for G7 predates 0006/0007 being spent on the inventory
threshold and this timeout, so the number, not the work,
moves.
