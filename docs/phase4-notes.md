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
