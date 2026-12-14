# Phase 5 notes — payments, wallet, refunds, returns, reviews

Recorded task by task as Phase 5 lands, in the style of
[`phase4-notes.md`](./phase4-notes.md): decisions where the roadmap was
silent, traps found by checking the running system, and exact
verification counts. Spec: [`ROADMAP.md`](./ROADMAP.md) §7.

Date: 2026-12-14
Branch: `main`
Base commit: `56fafd7` (Phase 4 exit)

---

## 1. T5.01 — Payments/wallet migration + error mapping (G7)

Migration `0008_payments_wallet.sql` — the roadmap calls it `0006`,
but numbering shifted when `0006`/`0007` landed for the inventory
threshold (T3.08) and order accept timeout (T4.10); T5.08's rating
migration likewise becomes `0009` or later, not the roadmap's `0008`.
No routes. Two new error codes (en+ne — 68 codes):
`PAYMENT_STATUS_CONFLICT` and `REFUND_STATUS_CONFLICT` (409, the
store/offer status-conflict pattern). `PAYMENT_AMOUNT_MISMATCH` and
`INSUFFICIENT_WALLET_BALANCE` already existed (the latter landed in
T4.05), so this task only maps their prose. OpenAPI regenerated for
the code list only (85 paths, no new operations); shared gained the
`PAYMENT_PURPOSES` enum mirror (`DB_ENUM_VALUES` 28 → 29).

### 1.1 Top-up linkage: purpose + payer, exactly one order linkage

`payments` gains `purpose payment_purpose ('order'|'wallet_topup')`
(default `'order'`), `user_id` (the payer, `NOT NULL` after backfill
from `orders.customer_id`), and `idempotency_key VARCHAR(100)`;
`order_id` becomes nullable. The linkage CHECK is exactly one shape:
`order` ⇒ `order_id` present, `wallet_topup` ⇒ `order_id` absent —
the top-up's linkage is `user_id` plus the wallet credit's new
`wallet_transactions.payment_id` FK. `user_id` is present for both
purposes rather than only top-ups: it is the idempotency scope
(§1.2), it names whose wallet a top-up credits without a join, and
the guard enforces it equals the order's customer for order payments
(filling it when a legacy insert omits it, so the COD delivery
trigger and pre-0008 callers keep working unchanged; placement's
wallet insert now writes it explicitly). Existing wallet payment
rows are plain order payments and needed no conversion beyond the
payer backfill.

Top-ups are provider-funded by CHECK (`method IN ('esewa','khalti')`
— topping up by wallet or COD is not recordable), `provider` must
equal the method when present, and a `provider_txn_id` without a
provider is refused because it would slip past the existing
`uq_payment_provider_txn` (0001; NULLs are distinct) — that unique
already existed, so duplicate webhooks were already deduped and this
only closes the NULL-provider hole. `collected_by_rider` is
COD-order-only by CHECK.

A `wallet_transactions.payment_id` means exactly one thing: this
credit is the top-up funded by that payment. The guard requires
reason `topup`, no `order_id`, a **paid** `wallet_topup` payment of
the same user, and amount equal to the payment amount (credit only
on a verified callback — T5.04 marks paid first, then credits, one
transaction); a partial unique index allows one credit per payment,
so a replayed webhook hits the unique, not the balance. Unlinked
ledger rows (manual top-up, `order_payment`, `refund`,
`store_credit`) are unchanged — a manual/admin top-up still has no
payment row, deliberately.

### 1.2 Idempotency: unique per payer

`uq_payment_idempotency (user_id, idempotency_key) WHERE key IS NOT
NULL` — scoped to the payer across purposes, like `uq_order_idem`:
replaying a key for a different order or a top-up is a conflict, not
a second payment, while another payer's identical key is unrelated
and keyless payments never collide. The index name contains
`idempotency` so the mapper answers `IDEMPOTENCY_CONFLICT` with no
new row; T5.02/T5.04 inherit replay-returns-the-same-payment by
looking the key up under the payer before insert. Blank keys are a
CHECK refusal.

### 1.3 Transition guards, and how the refund sync is told apart

Payments are born `pending` (initiation) or `paid` (wallet
placement, COD at delivery, a verified callback with no initiation
row); `pending → paid/failed` stamps/refuses `paid_at` coherently.
`paid → partially_refunded` and `paid/partially_refunded → refunded`
are allowed **only when the processed refunds linked to that payment
sum to that status** — that totals check is the distinction: the
refund sync runs after the refund row is processed in the same
transaction and satisfies it by construction, while a direct
`UPDATE payments SET status='refunded'` with no processed refunds
behind it cannot. Identity/money fields (`purpose`, `order_id`,
`user_id`, `method`, `amount`, `idempotency_key`) are immutable and
provider fields freeze once the payment leaves `pending`, so the
amount a refund cap was judged against cannot be rewritten either.

Refunds are born `pending` (a directly-inserted `processed` refund
would credit the wallet without queueing — the one `sql_tests_v5`
insert that did this now queues then processes) and
`pending → processed/failed` is terminal with every field frozen.
That plus `refund_effects` firing only on the transition into
`processed` (already true in 0001) makes the G7 double-credit —
`processed → failed → processed` — impossible at the first step;
no `refund_id` column was added to the ledger because the single
legal transition into `processed` is already the guarantee.
`guard_refund_amount` keeps its name, its order-level cap and its
exact prose; it additionally validates a supplied `payment_id`
(order-purpose, this order, paid/partially_refunded) and fills a
missing one with the earliest paid payment with enough unrefunded
room (the weight-adjustment insert never set it). There is
deliberately **no per-payment amount cap**: the cancellation trigger
links the whole paid-minus-refunded total to the earliest payment,
which may be smaller than the refund when an order was paid in
parts — the order-level cap bounds the money and the sync saturates
the linked payment at `refunded`.

`payments_sync_status()` (triggers unchanged, `SECURITY DEFINER` +
pinned `search_path` restated so the replace cannot drop 0004's
definer) now also moves the linked payment to
`partially_refunded`/`refunded` by the processed total when a refund
processes, and skips the order recompute for top-up payments (no
order). Before this, nothing ever set a payment's own refunded
status — only `orders.payment_status` moved. Backfill: existing
refunds got a `payment_id` where a single paid payment covers them,
`paid_at` was made coherent, and payments with processed refunds
were flipped to the status those refunds justify (on the dev
database that truthfully marked one COD and one eSewa payment
`partially_refunded`). New guard functions are revoked from PUBLIC
and `app_backend` per the 0004 pattern; trigger firing does not
consult EXECUTE.

### 1.4 Error mapping

`db-error-mapper` gained the Phase 5 prose, one unit test per string:
refund-cap `refunds (%) would exceed the amount paid (%)` →
`PAYMENT_AMOUNT_MISMATCH` (the roadmap's ask), top-up credit amount
mismatch → same, illegal payment/refund walks and frozen/immutable
fields → the new status-conflict codes, linkage incoherence →
`VALIDATION_ERROR`, and the replay uniques
(`uq_payment_idempotency`, `uq_wallet_txn_payment`,
`uq_payment_provider_txn`) → `IDEMPOTENCY_CONFLICT`. One ordering
trap, caught by the new test: `chk_payment_idempotency_key` contains
`idempotency` but is a blank-key validation failure, so the
`chk_payment_*` row sits **ahead** of the idempotency row. The
wallet-negative prose was already mapped (T4.05) and is re-asserted
here.

### 1.5 Tests and verification

New: `db/tests/0008_payments_wallet.test.sql` (42 assertions:
top-up/order linkage shapes, provider coherence, legacy payer fill,
idempotency scope/replay/keyless, born-refunded and forged-refunded
refusals, immutable/frozen fields, failed terminal, born-processed
refund refusal, cap prose, payment_id fill, partial → full refund
sync of payment + order, wallet credited exactly once across
double-process attempts, failed-refund terminality, cross-order
refund linkage refusal, pending-top-up credit refusal, linked
credit + double-credit unique + amount/user mismatch, nullability,
EXECUTE lockdown, definer preservation), hardening H33–H40 (as
`app_backend`: forged refunded payment, born-processed refund,
amount rewrite and direct guard call refused; top-up initiation
works, its key replay refused; processed refund cannot walk to
failed and syncs the payment once), mapper prose/constraint cases,
shared enum mirror. Applied to dev (`db:migrate`, then rebuilt by
`db:verify`) and test (`db:test-create`, 8 migrations).

Verification, exact results: lint 6/6 packages, typecheck 6/6,
`format:check` clean, API tests 2279 passed / 19 skipped (149
files; the Redis contract), API e2e 874 passed (32 files), shared
85 passed, `shared:check-i18n` 68 codes en+ne, `openapi:check` and
`check:api-types` clean (85 paths), `db:verify` green — SQL 260
passed across 7 suites (0008: 42, `sql_tests_v5`: 135), hardening
40 checks, concurrency 11 checks.

T5.02–T5.05 inherit: initiation inserts `pending` with the payer's
idempotency key and reads the replay back by `(user_id, key)`;
webhooks walk `pending → paid` filling provider fields in the same
update and dedupe on `uq_payment_provider_txn`; top-up credit is
mark-paid-then-linked-credit in one transaction; refund processing
is a `pending`-predicated update to `processed`/`failed` and the DB
syncs payment, order and wallet from there.

---

## 2. T5.02 — Payment initiation

`src/modules/payments/` (controller, service, repository, rules,
provider port), two customer operations:
`POST /me/orders/:id/payments` `{method}` + required
`Idempotency-Key`, and `GET /me/orders/:id/payments` (every
attempt, oldest first). No migration, no new error codes.
OpenAPI regenerated (86 paths, 129 operations) with the shared
client; role matrix gained the two allowed-role answers (empty
body 422, dummy order 404). Audit `payment.initiate` (entity
`payment` joined `AuditEntityType`). Rate limits
`paymentInitiation` 30/15 min and `paymentReads` 120/min, per
user. CSRF on the write, as everywhere.

### 2.1 Amount, method switch, and what "payable" means

The amount is the order's current `orders.total`, read under the
customer-then-order row locks inside the initiating transaction
— the body is `{method}` only, and a client `amount` is a
strictness 422, so amount mismatch is impossible by construction
(the roadmap's acceptance). A weighed total is charged as
weighed, proven e2e: under-weigh, ready, initiate — the payment
amount is the adjusted total.

**Initiating switches `orders.payment_method` to the initiated
method.** This is the load-bearing decision: paying a COD order
by wallet/online while leaving `payment_method = 'cod'` would
double-collect, because the delivery trigger records a paid COD
payment for any `cod` order with no paid COD row, the
weight-adjustment refund queues only for non-COD, and
`refund_effects` routes wallet credit by the order's method. The
switch makes all three correct (e2e: wallet-pay a COD order,
under-weigh, ready — the refund queues). For online initiation
it also arms the accept guard, so the store cannot accept the
unpaid order (e2e-proven). There is deliberately **no switch
back to COD** here: `cod` is in the request enum precisely so it
can be refused 409 `ORDER_NOT_PAYABLE` with
`reason: cod_needs_no_initiation` guidance (cash needs no
initiation; the DB writes the row at delivery) rather than a
shape 422. A customer who initiated online can still switch to
wallet or the other provider, or cancel while cancellable.

Payable = order status non-terminal (`pending`…`picked_up` — a
COD customer may pay online at the doorstep instead of cash),
`payment_status` `pending`/`failed` (the roadmap's rule), total

> 0, and nothing captured yet. `delivered` refuses
> (`order_terminal`): delivered COD is already `paid` by the DB,
> and delivered-and-owing is collections, not checkout. Money
> already captured against a still-`pending` order (total rose
> after payment) refuses `partially_paid` rather than charging the
> full total again — split/top-up payments are out of scope and
> double-charging is the one outcome initiation must never
> produce. Every refusal is `ORDER_NOT_PAYABLE` with `reason`,
> `paymentMethod`, `orderStatus`, `paymentStatus` params. Foreign,
> missing and malformed order ids are the one ownership 404; a
> suspended/deleted payer is the placement answer
> (`ACCOUNT_UNAVAILABLE`/401), judged before replay.

### 2.2 Wallet pays now; providers pend behind a port

`wallet` pays a pending order immediately — the placement debit
reused: balance pre-check for the param-carrying
`INSUFFICIENT_WALLET_BALANCE` (402, total and balance), ledger
debit (`order_payment`) beside a `paid` payment row carrying the
idempotency key, one transaction. Insufficient balance rolls
back whole, including any supersede (e2e: a live pending eSewa
attempt and the `esewa` method survive a refused wallet switch
untouched). This is the COD-switch path: order placed COD,
`payment_status` pending, pay by wallet any time before
delivery. T5.04 inherits the debit; its scope is the wallet
read/top-up surface.

`esewa`/`khalti` write the `pending` payment (`purpose: order`,
`user_id` the payer, `provider` = method, amount = locked
total) and ask the **provider port**
(`payment-provider.port.ts`: `PAYMENT_PROVIDER` token,
`initiate({paymentId, orderId, method, amount}) →
{redirect}`). T5.02 binds `LocalPaymentProvider`, which returns
`redirect: null` — no provider traffic exists, nothing pretends
the customer paid, and the response's `redirect` field is the
placeholder T5.03's adapters fill (`{url, fields}`: signed-form
POST or plain redirect). The port is called inside the
transaction after the insert, so a throwing adapter — T5.03's
fail-loud stub — rolls initiation back whole: no orphan pending
row, no method switch, order unpaid, which is T5.03's acceptance
shape. An adapter doing real provider HTTP must revisit that
placement (a network call under the order lock); the rollback
semantics are the safer default to inherit. The response is
`{id, orderId, purpose, method, status, amount, provider,
redirect, createdAt, paidAt}` — no provider payload, no
`expiresAt` (no expiry column exists; a pending attempt is
superseded by the next initiation and the order-expiry job
bounds unpaid pending orders).

### 2.3 Replay, reuse, supersede

201 when this request created the payment, 200 for replay/reuse
(the placement pattern). The key (required, 8–100 chars, the
placement shape) is payer-scoped by `uq_payment_idempotency`:
same key + same order + same method replays the same payment
whatever state it has since reached — judged before every state
check, so a retry after payment/cancellation still answers it —
while the same key for a different order, method or purpose
(a top-up key, T5.04) is 409 `IDEMPOTENCY_CONFLICT`. Parallel
double-submit with one key is one payment (customer-row lock,
e2e-proven).

Without a key match, a live `pending` attempt for the same
method at the current total is **reused** (200, no new row, no
audit, its key not rewritten — the row is immutable): reopening
checkout must not mint a second attempt or fail the provider
page the customer may already have open. Any other pending
attempt is **superseded** to `failed` by the new initiation
(different method, or the total moved under it), so two provider
pages can never both capture; the superseded ids ride the audit
row. A failed attempt leaves `payment_status` `failed` via
`recompute_payment_status`, and a fresh initiation succeeds —
the retry path needs no special case.

### 2.4 Tests and verification

New: `payments.rules.test.ts` (6: payable matrix, cod guidance,
terminal/paid/refunded/zero/partial refusals),
`payments.schema.test.ts` (3: method-only body, client amount
refused, response carries no provider payload),
`payments.service.test.ts` (12: pending creation + switch +
audit without the key, replay-before-state, conflict matrix,
reuse, supersede on method/total change, cod guidance,
paid/terminal/foreign, wallet debit, insufficient-before-any
write, throwing port propagates, key/role/shape, list 404),
audit catalog entry, role-matrix entries, shared dispatch count
127 → 129, and `test/payment-initiation.e2e.test.ts` (9: eSewa
pending at total + switch + accept refused + audit + replay/
conflict/reuse/supersede/list; parallel double-submit one
payment; cod 409 guidance + missing key/client amount 422;
wallet pays COD exactly + replay no double-debit + paid
refuses; insufficient rollback preserving pending attempt and
method; amount equals weigh-adjusted total; wallet-paid
under-weigh queues refund; failed retry + cancelled refuses;
foreign 404 ×2, anonymous 401, rider 403, cookie CSRF).

Verification, exact results: lint 6/6 packages, typecheck 6/6,
`format:check` clean, API tests 2321 passed / 19 skipped (153
files; the Redis contract), API e2e 895 passed (33 files),
shared 85 passed, `shared:check-i18n` 68 codes en+ne,
`openapi:check` and `check:api-types` clean (86 paths, 129
operations). No migration, so no `db:verify` in this task.
Shared was built before `openapi:export` (the T4.04 trap).

T5.03 inherits: replace `LocalPaymentProvider` with the
eSewa/Khalti adapters behind the same port (stubs throw
`NOT_IMPLEMENTED`, initiation surfaces 501 and rolls back),
fill `redirect`, and walk the pending row `pending → paid`
filling `provider_txn_id`/`provider_payload` in the same update
from the webhook, deduped on `uq_payment_provider_txn`. A
webhook for a superseded (`failed`) attempt must not resurrect
it — the transition guard already refuses that walk.

---

## 3. T5.03 — Provider adapters + webhook

The port grew to the roadmap's three operations —
`initiate` / `verifyCallback` / `refund` — dispatched by provider
name through a registry (`PaymentProviders`) to eSewa/Khalti stub
adapters, replacing T5.02's `LocalPaymentProvider`. No migration,
no new error codes (`PAYMENT_AMOUNT_MISMATCH` and
`PAYMENT_STATUS_CONFLICT` already existed). OpenAPI regenerated
(87 paths, 130 operations) with the shared client; the role
matrix's public allowlist gained the webhook. Audit
`payment.webhook` (null actor) joined the catalog. Rate limit
`paymentWebhooks` 120/min per IP.

### 3.1 The stubs, and config that refuses half a provider

Every adapter operation throws `NOT_IMPLEMENTED` (501) with a
requirements list — merchant id, secret, endpoint/base URL,
initiation and callback contracts, signature scheme, callback
URLs to register, status-check and refund contracts, error
codes, sandbox credentials — the SMS/S3 pattern, including a
test that no URL is invented anywhere in the refusal. There is
no `PAYMENT_PROVIDER_MODE`: each provider enables separately
(`ESEWA_ENABLED` / `KHALTI_ENABLED`, default `false`), because
the two accounts will not arrive together and a global mode
cannot express one live, one stub. Enabling either requires its
full set (`*_MERCHANT_ID`, `*_SECRET_KEY`, `*_BASE_URL`,
`*_CALLBACK_URL`) or boot refuses naming each missing variable,
in every environment; provider URLs must be https when enabled
(loopback excepted for a sandbox harness). Credentials set while
disabled are allowed (pre-provisioning); enabled-with-credentials
still throws 501 — the message says which state it is in —
because the implementation is T11.05's, and a boot warning names
both providers' states so nobody learns it at checkout.
`.env.example` and the README table carry all ten variables.

Default-disabled consequence, e2e-proven: `esewa`/`khalti`
initiation answers 501 and rolls back whole — no payment row, no
supersede, no method switch, no audit row, order unpaid. The
roadmap's "store cannot accept" needs the honest reading: with
nothing switched, a COD order is still a COD order and the store
may accept it as cash; the accept guard arms when a real adapter
switches the method (proven with the simulated adapter, §3.3).
Refusing accept for an order whose online initiation never
happened would strand COD orders behind a provider that does
not exist yet. Reuse of a live pending attempt now re-asks the
provider for the redirect (it is not stored), so a legacy
pending row meets the same 501 instead of bypassing the stub,
and its rollback leaves the attempt untouched. Replay still
answers the payment the key created, redirect null.

### 3.2 Where `initiate` sits, and the two-phase shape for T11.05

The call stays inside the initiating transaction for the stub
(no I/O, rollback is the acceptance shape). A real adapter's
provider HTTP must not hold the customer+order locks, so the
port records the two-phase replacement: transaction A validates,
supersedes, writes `pending`, switches the method and commits
(accept guard armed); the provider call runs outside any
transaction; transaction B attaches the redirect predicated on
still-`pending`, or marks the attempt `failed` on provider
failure so `payment_status` recomputes and a fresh initiation is
the retry. Amount-from-locked-total, supersede-before-capture
and no-resurrecting-failed-attempts are the invariants that must
survive the move.

### 3.3 The webhook: signature first, then judgement

`POST /webhooks/payments/:provider` is public — the provider has
no session — with the adapter's `verifyCallback` as the
authentication, run before any state is read. It receives the
**raw request bytes**: Nest's supported mechanism is
`rawBody: true` at app creation (its parser options reserve the
`verify` hook for exactly this), and `http/body-parsers.ts` now
owns the parsers for main and the e2e harness alike, dropping
`req.rawBody` immediately after parsing on every path except the
webhook so credential-bearing bodies do not keep a second copy
alive. The stub rejects 501, not 401: no signature was checked,
and claiming one failed would send an operator chasing a forgery
that never happened. A real adapter's bad signature is its
documented 401, an unparseable callback 422, an unknown provider
name the plain 404. No CSRF guard — there is no cookie to forge.

A verified callback is judged in one transaction under the
payment row lock, so duplicate deliveries serialise and the
second acks `duplicate` (200) as a no-op — dedupe by decided
state, with `uq_payment_provider_txn` behind it. Decisions:
amount mismatch is 409 `PAYMENT_AMOUNT_MISMATCH`, the payment
stays `pending`, and the redacted payload + transaction id are
stored on it as dispute evidence, so a corrected callback with
the same transaction id can still pay; unknown payment is 404,
never an ack, so the provider keeps retrying/alerting instead
of burying captured money; a paid callback for a
failed/superseded attempt, a second transaction against a paid
payment, and a transaction id replayed against a different
payment are all 409 `PAYMENT_STATUS_CONFLICT` (money captured
against a dead attempt is an operations case, not an ack),
while a failed callback for an already-failed attempt is the
duplicate ack. `paid`/`failed` walks fill
`provider_txn_id`/`provider_payload` in the same update (the
T5.01 freeze rule) and the trigger recomputes the order.
Payloads are stored with secret-shaped keys (`signature`,
`secret`, `token`, `password`, `authorization`, api/private key)
redacted recursively. Every verified outcome audits
`payment.webhook` — refusals included, thrown only after the
audit transaction commits; unverified input audits nothing, so
anyone cannot fill the log. The ack is
`{received, outcome: paid|failed|duplicate, paymentId}` at 200;
a provider-specific ack format is on the adapters' requirements
lists. A `wallet_topup` payment marks paid like an order
payment; crediting the wallet in this transaction is T5.04's
half of this handler, and no real top-up can exist before then.

### 3.4 Tests and verification

New: `payment-provider.adapters.test.ts` (both stubs × three
operations refuse with the full requirements and no invented
URL, enabled-state wording, registry dispatch, payload
redaction), config cases (defaults disabled, enabling without
credentials names each missing variable without echoing values,
https rule with loopback exception, pre-provisioning allowed),
a reuse-throws service case, audit catalog entry, role-matrix
public allowlist entry, shared dispatch count 129 → 130.
`payment-initiation.e2e` now proves the stub shape (501 rollback
for both providers, webhook stub 501, unknown provider 404;
pending attempts seeded directly where wallet rollback needs
one) and `payment-webhook.e2e` injects a simulated adapter at
the port for the live shape: initiation pending + redirect +
switch + accept blocked + audit, replay/conflict/reuse/
supersede, verified paid marking with redacted payload and
order recompute, duplicate no-op, mismatch refusal + corrected
callback, unknown-payment 404 with audit, bad-signature 401
with no state read, failed walk + no resurrection + wallet
retry, transaction replay across payments.

Verification, exact results: lint 6/6 packages, typecheck 6/6,
`format:check` clean, API tests 2340 passed / 19 skipped (155
files; the Redis contract), API e2e 901 passed (34 files),
shared 85 passed, `shared:check-i18n` 68 codes en+ne,
`openapi:check` and `check:api-types` clean (87 paths, 130
operations). No migration, so no `db:verify` in this task.

T5.04 inherits: top-up initiation through the same port
(`purpose: wallet_topup`, `orderId: null` already in the input
shape — the stub refuses it 501 until T11.05), and the webhook
handler as the place mark-paid-then-linked-credit lands in one
transaction. T5.05 inherits `refund` on the port, stub-refusing
so a provider refund stays `pending` and fails loud.

---

## 4. T5.04 — Wallet

`src/modules/payments/wallet.*` (controller, service,
repository, rules) inside the payments module, two customer
operations: `GET /me/wallet` and `POST /me/wallet/topup`
(`{amount, method}` + required `Idempotency-Key`). No
migration, no new error codes. OpenAPI regenerated (89 paths,
132 operations) with the shared client; role matrix gained the
two allowed-role answers (wallet read 200, empty top-up body
422). Audit `wallet.topup_initiate` / `wallet.credit` (entity
`payment`) joined the catalog. Rate limits `walletReads`
120/min and `walletTopup` 30/15 min, per user, separate from
the order-payment buckets. CSRF on the write, as everywhere.
Pay-by-wallet was already complete (placement T4.07,
initiation T5.02) and is not duplicated; this task verified
it end to end against a top-up-funded balance (below).

### 4.1 The read: balance + ledger, one snapshot, nothing created

`GET /me/wallet?cursor&limit` answers `{balance, currency:
'NPR', ledger: {items, nextCursor}}`. The balance is
`wallets.balance` — only the `apply_wallet_txn` trigger moves
it, one ledger row at a time — and the ledger page rides the
same statement, so balance and history are one snapshot even
if a credit lands mid-read. Entries are newest first,
keyset-paginated by ledger id (`BIGSERIAL`, monotonic with
insertion; ids ride as strings so they never round-trip
through a JSON number): `{id, reason, amount (signed),
balanceAfter, orderId, paymentId, createdAt}`.
`balanceAfter` is the ledger sum up to that entry, computed
in SQL, so every page is self-checking and the newest
entry's `balanceAfter` is the ledger total the trigger keeps
equal to the balance (e2e-asserted both on the wire and in
the DB). Limit defaults to 20, clamped 1–100; a forged cursor
is the usual 422 `cursor_invalid`.

**A first read creates nothing.** Wallet rows are
auto-created by the ledger trigger on the first entry
(verified in the schema: `apply_wallet_txn` inserts with
`ON CONFLICT DO NOTHING`; there is no user-creation trigger),
and `wallets` INSERT is revoked from the app role (0002), so
the API could not create the row on read even if it wanted
to — and a GET must not mint state anyway. No row reads as
balance `0.00` with an empty ledger, e2e-proven to leave no
row behind. (One trap found by that test: `COALESCE(balance,
0)::text` renders `0`, not `0.00`; the fallback is
`0::numeric(12,2)`.)

### 4.2 Top-up initiation: bounded, pending, stub-refused

The amount is the client's — unlike an order payment there
is no server-side total — bounded **NPR 10 to NPR 100,000
per initiation** (`wallet.rules.ts`): below 10 a provider
fee and a ledger row cost more than the credit is worth,
and 100,000 is a sane single-transaction ceiling for a
grocery wallet (more means another separately-audited,
separately-verified top-up). Bounds are policy, not shape:
the schema accepts any money string and the service refuses
outside with `VALIDATION_ERROR` field rules
`topup_amount_below_min` / `topup_amount_above_max` naming
the bound, judged in paisa before any state is read. Method
is `esewa`/`khalti` only, by schema and by the T5.01 DB
CHECK alike; `wallet`/`cod` are shape 422s.

Initiation writes the `pending` `wallet_topup` payment
(`order_id` null, provider = method, payer + idempotency
key) and asks the provider port inside the same transaction
(the T5.02/T5.03 shape), so the stub adapters answer 501
`NOT_IMPLEMENTED` and roll back whole — e2e-proven for both
providers: no payment row, no audit row, balance untouched,
and the same key retried meets the same stub rather than a
phantom replay. A suspended/deleted payer is judged before
replay (`ACCOUNT_UNAVAILABLE`/401, the initiation rule); the
read has no such gate — a suspended customer may still see
their balance.

**No reuse, no supersede.** An order payment has one
obligation and one live attempt; top-ups are independent —
several may pend at once, each credits if its callback
verifies, and superseding one could strand money already
captured against it. The `Idempotency-Key` (payer-scoped,
shared with order payments) is the only dedupe: same key +
same amount (compared in paisa, so `500` replays `500.00`) +
same method answers the same top-up, 200 — redirect re-asked
while still `pending` because it is never stored (the
order-payment reuse shape), as-is once decided; same key for
a different amount, method or purpose is 409
`IDEMPOTENCY_CONFLICT`; the same key under another payer is
their own top-up. Creation audits `wallet.topup_initiate`
(method, amount, status — never the key); replay audits
nothing.

### 4.3 The credit: mark paid, then linked ledger row, exactly once

The webhook handler gained its T5.04 half: a verified `paid`
callback for a `wallet_topup` payment marks it paid first
(the T5.01 guard requires a paid top-up payment), then
inserts the linked credit (reason `topup`, `payment_id`
set, `created_by` null — the actor is the provider callback
and the payment link is the provenance) in the same
transaction, so captured money and wallet credit can never
split. Exactly once is the DB's: `uq_wallet_txn_payment`
allows one credit per payment and the insert is
`ON CONFLICT DO NOTHING`, returning the ledger id only when
this call wrote it — `wallet.credit` (null actor; user id,
amount, provider, provider transaction id, wallet
transaction id) audits only the actual write, beside the
`payment.webhook` judgement row. Duplicate delivery acks
`duplicate` and re-attempts the credit as a no-op, which
also self-heals a top-up somehow marked paid without its
credit instead of acking past missing money (restricted to
status exactly `paid`). Failed callbacks and amount
mismatches credit nothing; a corrected callback then
credits (all e2e-proven with the simulated adapter).

Pay-by-wallet acceptance, verified rather than rebuilt: a
top-up-funded balance pays a COD order through T5.02
initiation, debiting exactly the total (`order_payment`
beside the paid `wallet` payment, one transaction), the
ledger rendering `topup +1000.00` then
`order_payment -<total>` with running balances, summing to
the remaining balance. Insufficient-balance rollback was
already proven at T4.07/T5.02 and stands.

### 4.4 Tests and verification

New: `wallet.rules.test.ts` (3: bounds inclusive in paisa),
`wallet.schema.test.ts` (5: provider-only methods, money
shape, bounds left to the service, wire shapes),
`wallet.service.test.ts` (9: empty read, paging + cursor,
forged cursor/role, pending creation + audit without the
key, bound refusals before any write, pending/decided
replay, conflict matrix, throwing port propagates with no
audit, role/key/account judging), audit catalog entries,
role-matrix entries, shared dispatch count 130 → 132,
`test/wallet.e2e.test.ts` (5, real stubs: first read creates
no row, ledger newest-first + cursor walk + sums to balance,
stub 501 rollback ×2 providers + key retry, bounds/shape/key
422s with the bounds themselves reaching the stub,
isolation + 401/403/CSRF) and `test/wallet-topup.e2e.test.ts`
(4, simulated adapter: pending + redirect + audit + no
credit at initiation, replay/conflict/per-payer key scope,
paid callback credits exactly once across duplicate
delivery, failed/mismatch credit nothing then corrected
credits, top-up-funded wallet order debiting exactly the
total).

Verification, exact results: lint 6/6 packages, typecheck
6/6, `format:check` clean, API tests 2378 passed / 19
skipped (160 files; the Redis contract), API e2e 922 passed
(36 files), shared 85 passed, `shared:check-i18n` 68 codes
en+ne, `openapi:check` and `check:api-types` clean (89
paths, 132 operations). No migration, so no `db:verify` in
this task. Shared was built before `openapi:export` (the
T4.04 trap).

T5.05 inherits: a top-up payment is `paid` with its credit
linked by `payment_id`, so a provider refund of a top-up
would route through the adapter like any provider payment;
wallet/store-credit refunds credit through `refund_effects`
and appear in this ledger as `refund`/`store_credit` rows
with no code change here.

---

## 5. T5.05 — Refund processing

`src/modules/payments/refunds.*` (controller, service,
repository, rules) inside the payments module — processing
drives the provider port, so it lives with the port rather
than in the admin module — four admin operations:
`GET /admin/refunds?status=` (keyset queue, oldest first),
`GET /admin/refunds/:id`, `POST /admin/refunds/:id/process`,
`POST /admin/refunds/:id/fail` `{reason}`. No new error codes
(`REFUND_STATUS_CONFLICT` landed in T5.01; the cap prose
`guard_refund_amount` raises was already mapped to
`PAYMENT_AMOUNT_MISMATCH` there). OpenAPI regenerated (93
paths, 136 operations) with the shared client; role matrix
gained the four allowed-role answers (queue 200, dummy
detail/process 404, empty fail body 422). Audit
`refund.process` / `refund.fail` (entity `refund` joined
`AuditEntityType`). Rate limits `adminRefundReads` 120/min
and `adminRefundMutations` 60/15 min, per user. CSRF on the
writes, as everywhere. There is no create: weight-adjustment
and cancellation refunds the DB queued appear automatically,
and the customer already sees their refunds on the order
detail (T4.08).

### 5.1 Verifying `refund_effects` found the COD gap: migration 0009

The roadmap's routing — wallet/store-credit credited by the
DB, COD becomes wallet credit, provider through the adapter
— was checked against the 0001 `refund_effects` trigger
before building on it, and it did not hold: the trigger
credited only a store-credit resolution or an order whose
`payment_method` is `wallet`. A processed COD refund would
have synced payment and order to refunded and moved no money
at all, and routing read the order's _current_ method
(initiation switches it, T5.02) rather than the linked
payment the money came from. Migration
`0009_refund_effects.sql` (the rating migration becomes 0010
or later) replaces the function: store-credit resolution
credits as `store_credit`; otherwise the linked payment's
method routes — `wallet` and `cod` credit as `refund` (COD
with note "COD refund issued as wallet credit": cash already
collected, never cash back through a rider), eSewa/Khalti
credit nothing because the adapter returned that money and
crediting too would pay twice. An unlinked refund (no single
paid payment covers it, payment_id null per T5.01) falls
back to the order method. The credit still fires only on
the transition into `processed`, which the T5.01 guard makes
terminal, so exactly-once is unchanged. EXECUTE lockdown
restated per the 0004 pattern. `refunds.rules.ts` is the same
table in TypeScript; the SQL suite pins the DB half and the
rules test pins the TS half so the two cannot drift silently.

### 5.2 The queue row: derived method/destination, age

`refunds` has no method or destination column, so both are
derived at read time exactly as processing routes them:
`method` is the linked payment's method, falling back to the
order's; `destination` is `wallet` / `store_credit` /
`provider`. The row carries order id/number, store, customer
(name, phone), payment/return ids, amount, status, reason,
`providerRef`, `processedBy`/`processedAt`, and `ageSeconds`
— seconds since queued, frozen at `processedAt` once
decided, so the pending queue's age is the wait and a decided
row's age stops growing. Oldest first by `(created_at, id)`
keyset with microsecond cursor, the admin-stores pattern:
the refund waiting longest is worked first.

### 5.3 Process: adapter before transition, under the row lock

Processing locks the refund row, refuses a decided refund
409 `REFUND_STATUS_CONFLICT` (`fromStatus`/`toStatus` params)
before anything else, then routes. Wallet/store-credit/COD
transition `pending → processed` stamping
`processed_by`/`processed_at`; `refund_effects` credits and
the sync moves payment and order in the same transaction —
the API never writes the ledger itself.

Provider refunds ask the adapter **before** the transition,
inside the transaction, under the row lock: the stub throws
`NOT_IMPLEMENTED`, the transaction rolls back whole, and the
refund stays `pending` with nothing stamped and no audit
row (e2e-proven) — the T5.03 initiation shape. The lock
means a second admin waits, then reads the decided status
and conflicts, so the adapter is asked once per decision
(simulated-adapter e2e: repeat process 409, call count
unchanged). The port's refund input gained `refundId` as
the adapter's idempotency key: a crash after the provider
moved money but before commit re-asks on retry, and the
adapter must answer the original outcome, never refund
twice. A real adapter's HTTP must not hold the row lock;
the port records the two-phase replacement preserving
ask-before-transition and the dedupe.

An adapter answering `pending` (accepted, not settled)
records its `providerRef` and leaves the refund `pending` —
`processed_by`/`processed_at` stay null, nothing credits,
the answer is the still-pending refund, and the audit row
carries `outcome: provider_pending`. Marking it processed
would claim money moved that has not; failing it would free
the cap for a second refund of the same money. The retry
re-asks with the same refund id and completes it
(e2e-proven). A provider refund whose payment has no
`provider_txn_id` (legacy/hand-seeded paid row the webhook
never stamped) cannot be asked and refuses 409
`REFUND_STATUS_CONFLICT` with `reason:
provider_txn_missing`, still pending — failing it would
silently write off money the customer is owed.

### 5.4 Fail: terminal, reason on the row

Fail requires a reason (422 without), transitions
`pending → failed` stamping `processed_by`/`processed_at`,
and stores the failure reason on the refund — the customer
sees why on the order detail; the queued reason it replaced
is preserved in the audit row's old data. Failed is terminal
(process and re-fail both 409, e2e-proven), credits nothing,
and frees its amount under the cap (`guard_refund_amount`
sums non-failed), so a corrected refund can be queued after
it. Both decisions audit in the deciding transaction:
order/customer/payment ids, method, destination, amount,
outcome/provider refund id or failure reason — never a
secret.

### 5.5 Tests and verification

New: `refunds.rules.test.ts` (4: wallet/COD credit, provider
route, store-credit beats every method, refund/replacement
does not reroute), `refunds.schema.test.ts` (4: status slice,
unknown status/key refused, fail reason required/trimmed,
derived row shape), `refunds.service.test.ts` (12: queue
paging/cursor, forged cursor/non-admin/malformed id,
wallet/COD/store-credit never ask the provider, provider
asked before transition with reference stored, stub refusal
propagates with no transition/audit, provider-pending
records reference and stays pending, missing provider txn
refused, repeat/fail-after-process conflict params, fail
stores reason + audits queued reason + terminal, missing
404), audit catalog entries, role-matrix entries, shared
dispatch count 132 → 136, `db/tests/0009_refund_effects.test.sql`
(10 assertions: COD credit + payment sync, terminal
no-double-credit, linked wallet payment on a COD order
credits, linked eSewa payment on a wallet order credits
nothing, store-credit beats provider, unlinked COD fallback,
failed credits nothing, EXECUTE lockdown),
`test/refunds.e2e.test.ts` (6, real stubs: weight refund
queues, processes to the exact wallet balance with ledger +
audit + processed_by, repeat 409 no double credit; COD
refund wallet credit with note and payment sync; provider
stub 501 still pending unstamped unaudited; fail terminal
with reason, 422 without; queue oldest-first/status/cursor/
age; customer/rider/owner 403, anonymous 401, cookie CSRF)
and `test/refunds-provider.e2e.test.ts` (2, simulated
adapter: provider-confirmed processes with reference, no
wallet credit, repeat never re-asks; provider-pending stays
pending then retry with the same refund id completes).
Migration applied to dev (`db:migrate`, then rebuilt by
`db:verify`) and test (`db:test-create`, 9 migrations).

Verification, exact results: lint 6/6 packages, typecheck
6/6, `format:check` clean, API tests 2430 passed / 19
skipped (165 files; the Redis contract), API e2e 954 passed
(38 files), shared 85 passed, `shared:check-i18n` 68 codes
en+ne, `openapi:check` and `check:api-types` clean (93
paths, 136 operations), `db:verify` green — SQL 270 passed
across 8 suites (0009: 10), hardening 40 checks, concurrency
11 checks. Shared was built before `openapi:export` (the
T4.04 trap).

T5.06 inherits: a completed return writes its `refunds` row
(store-credit resolution routes to wallet credit here with
no code change; a refund resolution routes by the original
payment), and the queue/detail already render the return
linkage. T11.05 inherits the adapter contract: dedupe on
`refundId`, answer `pending` only when accepted without
settling, and move the HTTP out of the transaction per the
port's two-phase shape.

---

## 6. T5.06 — Returns

`src/modules/returns/` (customer controller, store controller,
service, repository, rules) — ten operations: `POST
/me/orders/:id/returns`, `GET /me/returns` + detail, `GET
/stores/:id/returns` queue + detail, and `POST
/stores/:id/returns/:returnId/approve|reject|schedule-pickup|
receive|complete`, admin override on the same store routes. Two
new error codes (en+ne — 70 codes): `RETURN_NOT_ELIGIBLE` (422,
the roadmap's) and `RETURN_STATUS_CONFLICT` (409, the
store/offer/payment/refund status-conflict pattern, for a walk
the current status forbids). OpenAPI regenerated (103 paths,
146 operations) with the shared client; role matrix gained the
ten allowed-role answers. Audit `return.request` / `approve` /
`reject` / `pickup_schedule` / `receive` / `complete` (entity
`return` joined `AuditEntityType`; the walk actions audit
because there is no return status-history table). Rate limits
`returnReads` 120/min, `returnClaims` 30/15 min,
`storeReturnMutations` 60/15 min, per user. CSRF on the writes,
as everywhere.

### 6.1 Eligibility: judged with params, guarded in the DB

A claim is judged in the claim transaction under the order row
lock: own order (else the ownership 404), delivered, each line
inside its frozen window (`delivered_at + return_window_hours`),
the frozen policy admitting the resolution, and cumulative
claims (live statuses only — rejected/cancelled free their
quantities) never past the fulfilled quantity. Every refusal is
422 `RETURN_NOT_ELIGIBLE` with a `reason` param
(`order_not_delivered`, `claim_window_closed`,
`item_not_eligible`, `item_not_in_order`,
`quantity_exceeds_purchased`). The order lock is load-bearing:
`guard_return_item` sums prior claims without locking, so two
concurrent claims could both pass the cumulative cap without
it. The guard remains the race backstop; its five prose
sentences map to the same code in `db-error-mapper.ts` (one unit
test per message).

Money resolutions (`refund`/`store_credit`) require
`is_refundable`; `replacement` requires `is_returnable`. That
is stricter than the guard (which refuses only an item that is
neither): the two flags are different promises frozen at sale
time, and honouring the wrong one either refunds a return-only
item or ships goods for a refund-only one. Partial quantities
are first-class: any positive 3dp quantity up to the cumulative
cap, no variant min/step judgement — a claim is not a sale.

### 6.2 The claimed amount: coupon allocated, floored

`amount` derives from the frozen snapshot, never a stored
column: per line, `line_total` (already net of the line sale
discount) less its pro-rata share of the order coupon
(`line_total × (subtotal − discount_total) / subtotal`), times
claimed/fulfilled quantity — one BigInt rational, floored once
to the paisa (`returns.rules.ts`, unit-pinned). Flooring is
deliberate: cumulative partial claims can then never sum past
the line's effective value, so completion does not trip the
refund cap on a rounding paisa. Delivery fee, delivery
discount, tax and packaging are not refunded — the delivery
happened; this settles goods. A zero amount (free line, coupon
covering the subtotal) completes without a refund row
(`refunds.amount > 0`); the claim still settles and the detail
says `refundId: null`.

### 6.3 The walk and who decides

`requested → approved → (pickup_scheduled → received) →
completed`, plus `rejected`. Pickup/receive are optional
tracking steps — spoiled produce verified by photo need not
travel — so completion settles from any approved state. Reject
is allowed from `requested`/`approved`/`pickup_scheduled`
(revoking an approval before goods are in hand), never from
`received` (goods in hand must settle) and never from a
terminal state; the required reason is the `review_note` the
customer sees. There is no customer cancel and no replay:
repeats conflict 409, because the refund row or replacement
order completion wrote is what a retry must read. The T4.09
split governs the store side: plain staff read the queue and
work schedule-pickup/receive, owner/manager/admin approve,
reject and complete (plain staff 403, cross-store 404).

### 6.4 Completion: refund row, or replacement order (0010)

Refund/store-credit completion inserts the `refunds` row
(`return_request_id` set, `payment_id` left for
`guard_refund_amount` to link and cap) and nothing else: money
moves when an admin processes it (§5 routing — store-credit
and wallet/COD credit the wallet, provider refunds go through
the adapter). A refund beyond the paid cap refuses completion
whole with 409 `PAYMENT_AMOUNT_MISMATCH` and the return stays
uncompleted (e2e-proven, then completed after the blocking
refund was failed).

Replacement completion creates a zero-total order for the
claimed quantities — and verifying the roadmap's "linked by
note, no schema link" against the 0001 triggers found the
order could not be inserted at all: `orders_validate_money`
refuses a subtotal under the store minimum and a delivery
discount nothing justifies, `orders_derive_total` refuses a
closed store and prices the fee, `fill_order_item` refuses a
partial quantity under the variant min/step and a since-
deactivated variant. Migration `0010_replacement_orders.sql`
(the rating trigger becomes 0011 or later) therefore adds the
link the roadmap lacked — `orders.replacement_return_id`,
unique per claim, immutable — and keys the relaxations on it:
the claim must be an approved replacement for the same
store/customer, the fee is quoted (rider pay is on the gross
fee) and waived in full, every line discounts to zero
(including after weighing, where the discount follows
`quantity_fulfilled`), the deferred money check refuses a
replacement that does not total zero, and replacement lines
snapshot `is_returnable`/`is_refundable` false so free goods
cannot be claimed again into a refund or another replacement.
The delivery-instructions note still names the return and
original order for humans; the FK is what the detail reads
(`replacementOrderId`/`replacementOrderNumber`) and what stops
a second replacement. Stock reserves exactly like a normal
order — completing a replacement the store cannot stock fails
`OUT_OF_STOCK` whole and the return stays uncompleted, rather
than promising goods that do not exist. The replacement is
COD at zero (delivered stamps `payment_status` paid, writes no
COD payment row), carries no delivery code (the customer did
not place it and never sees a code; the delivered transition
allows a null hash), and queues as `pending` for the store to
work — the accept-timeout job applies to it like any order,
which Phase 6 dispatch should keep in mind.

### 6.5 Photos: private evidence by upload id

The wire carries `photoUploadIds` (max 5), never file keys:
each id must name the caller's own confirmed `return_photo`
upload, judged in the claim transaction through the new
`UploadsService.assertOwnedConfirmedUploadById` — another
user's id, an unconfirmed grant and a wrong purpose are one
422, never an oracle (e2e-proven with a foreign photo). The
photo table stores the file key; the detail answers upload ids
only, and the bytes download through `/me/uploads/:id/download`
for the owner or an admin (audited) — the public route 404s
and a store reviewer cannot download, per the task's
owner/admin rule. That last point is a real limitation: the
store judges the claim from the description and amount unless
an admin relays the photo. Widening download to the reviewing
store is a deliberate follow-up decision, not a silent default.

### 6.6 Tests and verification

New: `returns.rules.test.ts` (13: amount share with coupon
allocation/floor/fulfilled denominator/zero cases, walk,
access split, resolution admission, cursor),
`returns.schema.test.ts` (5), `returns.service.test.ts` (11:
eligibility params, foreign photo, staff split, conflicts,
completion settlement incl. zero-amount and replacement note),
mapper prose (1 test, 7 messages), audit catalog entries, role
matrix entries, shared dispatch count 136 → 146,
`db/tests/0010_replacement_orders.test.sql` (9 assertions:
zero total under minimum/fee/min-step, weighed line stays
zero, one-per-claim unique, requested/refund/wrong-customer
refusals, link immutability, normal minimum intact, EXECUTE
lockdown) and `test/returns.e2e.test.ts` (5: photo claim walks
to completed and credits the wallet exactly via refund
processing with audit sequence and repeat-complete conflict;
undelivered/out-of-window/cumulative over-quantity 422s with
rejection freeing quantity and ownership 404s; paid-cap
completion refusal then success; replacement zero-total order
with reservation, note, customer read and repeat conflict;
role/CSRF/cross-store answers). Migration applied to dev
(`db:migrate`) and test (`db:test-create`, 10 migrations).

Verification, exact results: lint 6/6 packages, typecheck
6/6, `format:check` clean, API tests 2525 passed / 19
skipped (169 files; the Redis contract), API e2e 1019 passed
(39 files), shared 85 passed, `shared:check-i18n` 70 codes
en+ne, `openapi:check` and `check:api-types` clean (103
paths, 146 operations), `db:verify` green — SQL 279 passed
across 9 suites (0010: 9), hardening 40 checks, concurrency
11 checks. Shared was built before `openapi:export` (the
T4.04 trap).

T5.07 inherits nothing from returns. Phase 6 inherits: the
replacement order is a normal pending COD order at zero (no
delivery code, rider fee on the gross waived fee), and
pickup_scheduled is a status with no rider assignment behind
it — dispatch may wire return pickup into assignments or leave
it store-arranged. T7.04's queue counts gain `returns
requested` from `GET /stores/:id/returns?status=requested`.

---

## 7. T5.07 — Reorder + order payment summary polish

One new operation, `POST /me/orders/:id/reorder` (customer only,
CSRF, rate limit `orderReorder` 30/15 min per user), and an
additive `paymentSummary` on both order detail reads. No
migration, no new error codes (70 codes stand — a skip is a
reported outcome, not an error). OpenAPI regenerated (104 paths,
147 operations) with the shared client; role matrix gained the
one allowed-role answer (dummy order 404). Audit `order.reorder`
(entity `order`) when a cart is actually built (§7.1).

### 7.1 Reorder: a fresh cart, replaced only on success

The roadmap's "builds a fresh cart" is taken literally. An
existing active cart at the source store is **abandoned** (the
T4.04 clear transition, lines kept as history) and a new cart
minted holding only the reorder lines — never merged, because
merging silently doubles quantities the customer was already
building, and never refused, because a customer tapping reorder
has already decided. The one exception: when **no** line can be
added, nothing is written and the existing cart answers
untouched (`addedItemCount: 0`, `replacedExistingCart: false`),
so reordering a dead order cannot destroy a cart in progress.
The answer is the cart envelope flattened beside
`sourceOrderId`, `replacedExistingCart`, `addedItemCount` and
`skippedItems`, at 200 like every cart mutation. Lines insert
with `added_at` staggered by source-line index (one transaction
shares `now()`), so the view renders source order, not uuid
order. Duplicate snapshot variants — impossible through
placement, which admits each variant once — merge defensively
into one summed line, as the cart unique demands.

Any source status reorders: reorder reads snapshots and writes
a cart, never the source order, so cancelled/rejected (the
prime case) and the zero-total replacement behave like a
delivered order. A replacement's claimed quantities become a
**normally-priced** cart — free goods do not reorder free — and
its detail summary reads total/paid/due all `0.00` before
delivery. The quantity is the **ordered** quantity, not
`quantity_fulfilled` (what the bench packed, possibly zero).
Each line's `unit_price_at_add` is the source snapshot unit
price, deliberately repurposing the snapshot: the existing
`priceChanged` flag then means "moved since that order", while
line totals and the subtotal price at current prices (the
cart-schema description says so). A later increment keeps that
baseline, exactly as a first-add snapshot is kept.

Skips are judged per line by `reorderSkipReason` (cart rules):
a line lands only when a plain cart add of the ordered quantity
would be admitted today. Reasons, in fixed judgement order:
`store_unavailable` (store no longer approved/deleted),
`variant_unavailable` (variant/product inactive or deleted, or
no longer sold by this store), `quantity_not_orderable` (the
ordered quantity breaks today's min/max/step), `out_of_stock`,
`insufficient_stock` (some stock, less than ordered), and
`cart_limit_reached` (the 100-line cap, judged last among
addable lines). Nothing is clamped to available stock —
clamping silently changes how much food and money the customer
asked for and can land under the minimum or off-step — and no
uncheckoutable line is added to block checkout later; the skip
report carries snapshot names, ordered quantity, original and
current price and orderable `availableUnits` (masked to `0`
for a non-live line, the cart view's rule), so a client may
offer the smaller quantity as its own explicit add.

Ownership is the usual 404 (foreign, missing and malformed ids
indistinguishable; the source read is scoped by `customer_id`
in one statement). The customer row locks first — the shared
serialisation point, so parallel reorders/adds cannot
interleave a cart replacement — then the cart row inside
`CartService.replaceWithReorderLines`, which owns the cart
mechanics while the orders service owns the source judgement,
the transaction and the audit row. A suspended customer may
reorder, as they may build a cart and cancel; placement is
where suspension bites. Plain cart mutations write no audit
row (T4.04), but reorder discards the customer's existing
lines wholesale, so `order.reorder` records store, source
number/status, replacement flag, new/replaced cart ids,
added/skipped counts and subtotal — the "my cart disappeared"
record. The all-skipped no-write answer audits nothing.

### 7.2 Payment summary: what was missing, what filled it

Audit of the existing reads: list cards and both details
carried `paymentMethod`, `paymentStatus` and `total`; details
also carried refund rows (id, amount, status, reason, dates).
Missing was everything a client needs to say where the money
stands without summing rows it does not have (payments were a
separate endpoint): how much was actually captured, how much
came back, how much is queued to come back, what is still
owed, and whether captured money sits in the wallet, in cash,
or with a provider. The refund rows also lacked the linkage
and destination the admin shape has carried since T5.05.

Both details (customer and store, so every transition/cancel
answer inherits it) now carry `paymentSummary` additively —
top-level fields unchanged: `method`, `status`, `total`,
`paidAmount` (gross captured: `paid`/`partially_refunded`/
`refunded` payments, the `recompute_payment_status` set, summed
in SQL), `refundedAmount` (processed only),
`pendingRefundAmount`, `netPaidAmount`
(`paidAmount - refundedAmount`), `amountDue`, and
`paidByMethod {cod, wallet, esewa, khalti}` (all four always
present, summing to `paidAmount` — the wallet/provider split).
`amountDue` is `total - paidAmount` floored at zero: a refund
never re-opens a debt (a return refund after delivery and a
weight-adjustment refund both leave due at zero, the refund
rows carrying that story), and cancelled/rejected orders owe
`0.00` even unpaid, since no delivery happened. The two
presentation figures are derived in pure rules (BigInt paisa,
unit-pinned); every summed amount is SQL's. Each refund row
gained `paymentId`, `returnRequestId`, `method` (linked
payment's, else the order's — the T5.05 derivation) and
`destination`, derived by the same `refundRoute` processing
uses, so a detail can never promise a destination processing
would not send to.

Deliberately unchanged: the list cards stay lean (method,
status, total — the summary is detail money, and aggregating
payments/refunds per card is cost without a card-sized use),
the placement response (method/status/total at birth, when a
summary could only restate them), and
`GET /me/orders/:id/payments`, which remains the attempt-level
history the summary aggregates.

### 7.3 Tests and verification

New: cart-rules reorder judgement (3: admission incl.
stock-exactly-covering, fixed reason order, out vs
insufficient), orders-rules payment summary (5: unpaid COD and
zero-total due, wallet partial refund net/due with the
pending-refund floor, cancelled/rejected owe nothing, return
refund does not
re-open a debt, part-paid remainder), orders-service reorder +
summary (6: summary/destination rendering, snapshot-baseline
fresh cart with replacement audit, skips with reasons landing
the rest, all-skipped no-write, replacement quantities priced,
ownership 404s), cart-service reorder mechanics (2: abandon +
staggered snapshot inserts, no-cart/current-envelope),
orders-schema shapes (2), audit catalog entry, role-matrix
entry, shared dispatch count 146 → 147, and
`test/reorder.e2e.test.ts` (5: fresh cart at current prices
with the moved-price flag, replaced cart abandoned, audit row;
inactive + insufficient-stock skips reported, then all-skipped
leaving the built cart untouched; foreign/missing/malformed
404, anonymous 401, rider 403, cookie CSRF; cancelled reorder
and replacement-through-returns reorder into a priced cart;
wallet payment + queued then processed partial refund with the
summary exact at each step on customer and store details).
No migration, so no `db:verify` in this task; the test
database was refreshed first (`db:test-create`, 10 migrations)
after the shared `/tmp` filled during the first full run.

Verification, exact results: lint 6/6 packages, typecheck
6/6, `format:check` clean, API tests 2554 passed / 19
skipped (170 files; the Redis contract), API e2e 1030 passed
(40 files), shared 85 passed, `shared:check-i18n` 70 codes
en+ne, `openapi:check` and `check:api-types` clean (104
paths, 147 operations). Shared was built before
`openapi:export` (the T4.04 trap).

T5.08 inherits nothing from reorder. Phase 8 inherits: reorder
is a cart-replacing action — a client should confirm before
discarding a non-empty cart it can see, or render
`replacedExistingCart`/`skippedItems` after the fact; the API
deliberately does not refuse.

---

## 8. T5.08 — Reviews

Migration `0011_review_ratings.sql` (the roadmap's `0008`;
numbering shifted again, see §1), `src/modules/reviews/`
(customer + public store controllers, service, repository,
rules), three operations: `POST /me/orders/:id/review` (201),
`GET /me/reviews`, `GET /stores/:id/reviews` (public). One new
error code (71 codes): `REVIEW_ALREADY_EXISTS` (409). OpenAPI
regenerated (107 paths, 150 operations) with the shared client;
role matrix gained the public allowlist entry and the two
allowed-role answers (empty body 422, list 200). Audit
`review.create` (entity `review`) — §8.3. Rate limits
`reviewCreate` 30/15 min and `reviewReads` 120/min per user,
`publicReviews` 120/min per IP. CSRF on the write.

Schema ground truth first: `reviews` has no `store_id`/`rider_id`
(the order carries both), no status and no `updated_at`;
`store_rating`/`rider_rating` are nullable SMALLINT 1–5;
`guard_review` (0001) already enforces the order's customer,
delivered-only, rider-rating-only-with-a-rider, and
`UNIQUE(order_id)` one review per order. Delivered orders always
carry a rider (`chk_rider_present`), so the rider-rating guard is
a backstop, not a reachable branch. Nothing needed inventing.

### 8.1 The trigger: recompute, lock-first, guards

`maintain_review_ratings()` is an AFTER trigger on insert,
rating/order update and delete that **recomputes** the affected
store's and rider's `rating_avg`/`rating_count` from the reviews
table (`round(avg, 2)` over non-null ratings, non-null count,
zero reviews = `0.00`/0) — never an increment, so an edit or
delete by any writer lands on the same truth an insert does, and
a store-only review dilutes neither rider number. It locks the
affected store rows, then rider rows, in id order **before**
aggregating: without that, two concurrent reviews of one store
each aggregate over a snapshot missing the other's uncommitted
row and the last writer wins with a count of one (concurrency
C8 proves both land). Store-before-rider in id order is the one
lock order review writes take.

`app_backend` holds table-level UPDATE on `stores`/`riders` (it
runs both consoles) and a column REVOKE cannot subtract from a
table grant, so `guard_store_rating()`/`guard_rider_rating()`
(BEFORE UPDATE OF the rating columns) refuse any value the
reviews do not justify — the 0008 transition-guard pattern, not
a GUC flag app code could set. The trigger's own writes pass by
construction. Insert-time values are unguarded (fixtures seed a
plausible rating on a new store); the migration backfill
recomputes every store/rider from existing reviews, so a seeded
or hand-set rating with no reviews behind it resets to
`0.00`/0 rather than surviving as fact, and the first real
review replaces a fixture rating the same way. All three
functions are `SECURITY DEFINER` with pinned `search_path`,
EXECUTE revoked from PUBLIC and `app_backend` (0004 pattern).
`guard_review` was widened from INSERT to
INSERT/UPDATE OF order/customer/rider-rating, so an owner-role
correction re-clears the 0001 rules instead of only inserts
being judged. Two list indexes (`customer_id, created_at DESC,
id DESC` and the global newest-first walk); the store scope
rides `idx_orders_store_status` + the `order_id` unique.

### 8.2 The write: judged here, guarded there

Creation locks the customer row, then the order row scoped by
`customer_id` (the returns/payment order), and judges with
params: another customer's/missing/malformed order is the one
404; undelivered is 409 `INVALID_ORDER_STATE` with `status`
(checked before the existing-review check, so the answer names
the first thing wrong); a second review is 409
`REVIEW_ALREADY_EXISTS` — its own code, not a status conflict,
so a client can show the existing review; a rider rating with
no rider is a 422 field error. `guard_review` prose and
`reviews_order_id_key` map to the same codes in
`db-error-mapper` as race backstops (foreign customer maps to
`NOT_FOUND`, so the backstop is not an oracle the pre-check
refused to be); the rating-guard prose maps to
`VALIDATION_ERROR`. `storeRating` is required (integer 1–5),
`riderRating` optional/nullable, `comment` optional, trimmed,
blank stored as null, capped at 1000 characters at the schema
(the returns-description precedent; no DB CHECK, so no legacy
row can fail a future migration). Individual ratings cross as
JSON integers; aggregates as decimal strings (`"4.50"`), exactly
as discovery/catalog already render `rating_avg` — one wire
format per fact. The 201 answer and `/me/reviews` rows carry
both aggregates as maintained after the review, read back in
the write transaction; the service never writes a rating column
and never recomputes an average. No review window: a delivered
order is reviewable whenever (returns have windows because
goods perish; reputation does not), a suspended customer may
review (the favorites/reorder rule — placement is where
suspension bites), and a store suspended or deleted after
delivery still takes the review (the order was delivered; its
public list 404s while it is not public). A delivered
replacement order reviews like any delivered order.

### 8.3 Public list, masking, and what was deferred

`GET /stores/:id/reviews` is public like discovery and the
catalog: approved, live stores only, pending/suspended/closed/
deleted/missing/malformed the one 404, **no management widening**
(an owner previewing a pending store gets the public 404),
briefly cacheable (`public, max-age=30,
stale-while-revalidate=60`, the discovery window), keyset
newest-first with microsecond cursors. Only reviews that rated
the store render (a rider-only legacy row is not a store
review). The item is the smallest card shape — id, stars,
comment, masked name, date: `customerDisplayName` is first name
plus last initial ("Asha S."), a single-token name whole, and
"Customer" for a missing/blank/deleted account. The repository
does not even select phone/email for this list, and no customer
id, order reference or rider rating crosses (asserted on the
whole payload in e2e, not just the keys). The store predicate
is repeated in the list statement, so a store suspended between
the existence check and the read answers an empty page, never
its reviews. The aggregate summary is deliberately not repeated
on the list envelope — it lives on the store profile, and
`{items, nextCursor}` stays the one list shape.

Deferred, documented rather than invented: **edit/delete own
review and admin moderation** — the roadmap lists none and the
table has no status/`updated_at` to carry them, so a second
POST is the 409, not an update. The trigger already maintains
aggregates across owner-role edits/deletes, so a future
moderation task (which would add the status column in its own
migration) inherits correct numbers. Audit was roadmap-"not
required" but §3 rule 8 wins for a write that moves public
aggregates while the stores/riders DB audit triggers do not
fire on rating columns: `review.create` records order, store,
rider, both ratings and `hasComment` — never the comment text.

### 8.4 Tests and verification

New: `db/tests/0011_review_ratings.test.sql` (16 assertions:
first/second averaging exactly, null ratings counting for
neither side, update/delete recompute, rounding to 3.67, fake
store/rider rating writes refused, true-value write passes,
one-per-order, undelivered, foreign customer, repoint refused
with aggregates unmoved, EXECUTE lockdown, indexes), hardening
H41–H44 (as `app_backend`: review insert maintains the store
rating, direct store/rider rating writes and direct trigger
calls refused), concurrency C8 (two simultaneous reviews both
land in count and average), reviews rules (7: mask incl.
deleted/single-token, comment normalisation, id shape, cursor),
reviews schema (6: bounds, cap, decimal-string aggregates,
masked identifier-free item), reviews service (10:
lock-then-judge order, audit without comment text, refusals
with codes, pagination cursor, public mask/404), mapper prose/
constraint cases, audit catalog entry, role-matrix entries,
shared dispatch count 147 → 150, and `test/reviews.e2e.test.ts`
(3: delivered reviews maintain both aggregates exactly across
two customers with the audit row and second-review 409, public
list anonymous/masked/paginated exact-once with no PII in the
payload; undelivered 409 with status, foreign/missing/malformed
404, validation 422s, anon 401, rider 403, cookie CSRF;
non-public store 404s and bad cursor 422). Applied to dev
(`db:migrate`) and test (`db:test-create`, 11 migrations).

Verification, exact results: lint 6/6 packages, typecheck 6/6,
`format:check` clean, API tests 2593 passed / 19 skipped (174
files; the Redis contract), API e2e 1045 passed (41 files),
shared 85 passed, `shared:check-i18n` 71 codes en+ne,
`openapi:check` and `check:api-types` clean (107 paths, 150
operations), `db:verify` green — SQL 295 passed across 10
suites (0011: 16, `sql_tests_v5`: 135), hardening 44 checks,
concurrency 13 checks. Shared was built before `openapi:export`
(the T4.04 trap).

T5.09 inherits nothing from reviews. Phase 6 inherits: rider
aggregates are already maintained and guarded, so the rider
profile/queue reads can surface `ratingAvg`/`ratingCount` as
decimal string + int without new write paths; Phase 8 inherits
the public list and mask as the store page's review card, and
the 409-not-edit rule for the review form.

---

## 9. T5.09 — Money reconciliation job + payments report

The last Phase 5 task. No migration, no new error code, no
audit action: the checks are reads over rows that already
exist, `app_backend` already selects orders/payments/refunds/
wallets/wallet_transactions (0002 revokes writes, not reads —
verified with `has_table_privilege`), and a bad date range is
shape, answered by the existing 422 `VALIDATION_ERROR` with
field rules. One route (`GET /admin/reports/payments`, 108
paths / 151 operations), one job (`money-reconciliation`,
daily, first run staggered ~10 min after boot), shared
dispatch count 150 → 151. T7.08 owns the overview/sales/rider
reports; this is the payments-specific one, and its route does
not move when those land.

### 9.1 Report-only: the job never moves money

The nightly job runs three checks (`payments/reconciliation.ts`,
shared verbatim with the report endpoint so alert and report
cannot disagree): per-order payments/refunds vs
`orders.payment_status`, wallet ledger sums vs balances, and
refunds pending strictly over 48 hours. The expected status
mirrors `recompute_payment_status()` (0001) branch for branch
— paid = payments in `paid`/`partially_refunded`/`refunded`,
refunded = `processed` refunds, same ladder — so a finding
means the trigger chain was bypassed (manual edit, a bug),
not that the check invented its own arithmetic. The wallet
check full-joins ledger and wallets, so ledger rows with no
wallet row (impossible through `apply_wallet_txn`, which
creates it lazily) are findings too, with `balance: null`.

**Nothing auto-fixes.** The job does not call
`recompute_payment_status` to heal a status, never touches a
balance, never processes a stale refund, and writes no audit
row — there is no consequential write to audit, and a nightly
audit row repeating standing findings would bury the trail. A
discrepancy means some other path is broken; silently
rewriting the cached value would destroy the evidence and
could paper over money that really is missing. A human
investigates, fixes the cause, then corrects the rows. The
transaction is opened `READ ONLY` (see §9.3), so PostgreSQL
enforces the promise. Idempotence is trivial: a second run
writes nothing and reports the same findings — and the alert
repeats nightly while a finding stands, by design. Clean data
is silent: no hook call, `findings=0` in the finish log.

Findings are **computed live, never persisted**. They are a
pure function of existing rows; a findings table would be a
second copy to keep honest, with its own least-privilege and
retention questions, for state the report can derive in the
same snapshot. Alerting is the drift pattern: a
`MoneyReconciliationAlertHook` seam whose default logs at
`error` with counts plus offending ids/amounts (never names,
phones or provider payloads; lists capped at 100 per check,
counts true). No external alerting credentials exist, so the
error log plus the report are the alert; Sentry/metrics
implement the hook when they land. `docs/ops-jobs.md` carries
the operator view.

### 9.2 The report: Kathmandu days, one basis per section

`GET /admin/reports/payments?from&to`, admin-only
(`@Roles('admin')` → `x-roles` → role matrix; wrong role 403,
anonymous 401), GET so no CSRF guard, own `adminReportReads`
bucket (30/min per user — the most expensive read an admin
session can fire). The range is whole **Asia/Kathmandu
calendar days**, inclusive both ends — the boundary T7.08
will share, adopted now rather than inventing a UTC one a
phase earlier. Both bounds optional (`to` = today in
Kathmandu, `from` = 30 days ending at `to`; a lone bound
resolves against the other), span capped at 366 days.
Malformed/unreal dates, inverted ranges (including a lone
future `from`, judged after defaulting), over-long ranges and
unknown keys are all 422.

Sections, each with one stated timestamp basis: payments
created in range by method/purpose/current status (a payment
initiated in range and paid after it still appears, as paid —
the alternative moves rows between periods as status changes
and no two reports agree); refunds queued in range by status;
wallet ledger movements in range by reason with
credits/debits split, so top-ups, refund credits and store
credit are visible without netting. Only combinations that
occur are returned — a missing row is zero, and forty
mostly-impossible rows would bury the ones that moved.
Summary: collected split order vs wallet top-up (created in
range, money actually taken), refunds processed in range (by
`processed_at` — the cash view beside the queue view), net
(may be negative when a refund settles in range for a payment
created before it). Beside the range, labelled current
values: pending-refund queue count/amount, total wallet
liability, and the live reconciliation findings (§9.1) — an
admin who saw the nightly alert opens this and sees exactly
what disagrees. Money is decimal strings throughout; counts
are ints; aggregate rows sort alphabetically by enum text,
not enum declaration order.

### 9.3 One snapshot, enforced read-only

Aggregates and findings run in one transaction so a payment
landing mid-report cannot make sections disagree. That needed
`DbService.withTx` to grow allowlisted `isolation`/`readOnly`
options applied in the `BEGIN` itself: `SET TRANSACTION
ISOLATION LEVEL` after any query is refused by PostgreSQL,
and `withTx`'s own `set_config('app.user_id', …)` is a query
(found by the e2e answering 500, verified against the test
database before fixing). The report passes the admin as actor
(a null actor is reserved for genuinely actor-less work; the
job passes null), both pass
`{ isolation: 'repeatable read', readOnly: true }`.

### 9.4 Tests and verification

New: reconciliation mapping/truncation/bound-params (2),
report-range rules (5: Kathmandu defaults across the UTC lag,
leap-year cap, inverted/lone-future refusals), report schema
(4), maintenance-jobs definitions eight + money-reconciliation
clean-silent/alerting-twice-identical (2), role-matrix entry,
and `test/payments-report.e2e.test.ts` (4). The e2e seeds an
isolated random historical Kathmandu day (the shared test DB
holds other suites' rows) — esewa order paid + processed
refund, esewa top-up credited + wallet order paid, khalti
pending, a COD pending the day before proving exclusion — and
asserts exact rows/totals (collected 300 + 500, processed 60,
net 740); a 49 h pending refund flagged stale, 47 h not;
clean rows absent from findings; then owner-role corruption
(app role cannot write `wallets`) of one `payment_status` and
one balance (+7.77) flagged exactly by report and by the job
twice, corrupted values still in place afterwards, restored
in `finally`/`afterAll`; anon 401, customer/rider 403, five
invalid ranges 422. No DB change, so no `db:verify` this task
(nothing to verify that T5.08 did not).

Verification, exact results: lint 6/6 packages, typecheck
6/6, `format:check` clean, API tests 2616 passed / 19 skipped
(178 files; the Redis contract), API e2e 1055 passed (42
files), shared 85 passed, `shared:check-i18n` 71 codes en+ne,
`openapi:check` and `check:api-types` clean (108 paths, 151
operations). Shared was built before `openapi:export` (the
T4.04 trap).

Phase 5 exit smoke is the coordinator's, per task split.
Phase 6 inherits: reconciliation findings as the money-health
signal rider payouts/settlement (T6.08/T6.09) should stay
clean under — a payout bug that unbalances a wallet or an
order status surfaces here nightly without new wiring.
Phase 7 inherits: `/admin/reports` as the home for T7.08's
reports, the Kathmandu-day range rules to reuse, and the
alert-hook seam for notification delivery failures if wanted.

---

## 10. Phase 5 exit

The exit smoke is permanent: `test/phase5-smoke.e2e.test.ts`
(1 test) — the roadmap §7 journey end to end through the
public API, with exact money at every step. One customer, one
seeded-like store (owner-seeded fixture, the phase 4 pattern),
one order carrying the whole story:

- **Wallet-funded order.** A 1000.00 eSewa top-up initiates
  `pending` and credits nothing; the verified webhook callback
  marks it paid and credits the wallet to exactly 1000.00. The
  order (2 kg tomato at 100, 1 kg potato at 40, 50 fee = 290.00)
  places by wallet and debits at placement — balance 710.00,
  `paymentSummary` paid 290.00 all by wallet, due 0.00.
- **Weight-adjustment refund to wallet.** The store weighs the
  tomato under (1.5 of 2 kg); the total falls to 240.00 and, as
  built in T5.05, the 50.00 refund **queues `pending`** at
  ready — the summary shows `pendingRefundAmount` 50.00 and
  the balance has not moved. An admin processing it credits
  the wallet to 760.00; the summary settles to refunded 50.00,
  net paid 240.00.
- **Return with photo, approved and refunded.** After delivery
  the customer claims 1 kg of the 1.5 kg fulfilled tomato with
  a private `return_photo` upload (grant → PUT → confirm,
  `publicUrl` null): amount exactly 100.00, the claimed share
  of the weighed line. The owner approves and completes;
  completion queues the refund and moves no money until an
  admin processes it — balance 860.00, summary refunded
  150.00 across both refunds, net paid 140.00, due still 0.00
  (a refund never re-opens a debt, §7.2). The ledger reads
  `topup +1000.00`, `order_payment -290.00`, `refund +50.00`,
  `refund +100.00`, summing to the balance.
- **Review updates store rating.** A 5-star store / 4-star
  rider review answers maintained aggregates 5.00/1 and
  4.00/1, and the public store list carries the review.
- **eSewa initiation fails loud.** Initiating eSewa on a fresh
  250.00 COD order answers 501 `NOT_IMPLEMENTED` and rolls
  back whole: the payments list is empty, no payment row
  exists in the DB, and the order is unchanged
  (`pending`/`cod`/`pending`, total 250.00).

Two app instances share one database, because the journey
needs both provider shapes honestly: the simulated adapter
(the T5.04 test double) for the top-up initiation and signed
webhook — no real adapter exists until T11.05, and the
roadmap's "seeded top-up via test credit" is superseded by
the real initiation-plus-callback path T5.04 built — and the
real stub adapters for the eSewa step, which a simulated
adapter would fake. Delivery is walked through the state
machine by owner SQL (`rider_assigned → picked_up →`
verified `→ delivered`) because the rider flow is Phase 6,
the returns/reviews pattern; every money step before and
after it is HTTP. No product bug surfaced; nothing outside
the smoke and this section changed.

Verification, exact results (the phase 3/4 exit gate set; no
`build`, as neither prior exit ran it): lint 6/6 packages,
typecheck 6/6, `format:check` clean, API tests 2617 passed /
19 skipped (179 files; the Redis contract), API e2e 1056
passed (43 files, smoke included), shared 85 passed,
`shared:check-i18n` 71 codes en+ne, `openapi:check` and
`check:api-types` clean (108 paths, 151 operations),
`db:verify` green — 11 migrations, SQL 295 passed across 10
suites, hardening 44 checks, concurrency 13 checks.

**Phase 5 is complete**: T5.01–T5.09 landed, 108 paths / 151
operations, 71 error codes, 11 migrations. Out of scope as
the roadmap fixed: real provider traffic (T11.05),
partial/split payments, gift cards, loyalty. Phase 6 (rider,
delivery, payouts, settlement) is next; it inherits the
delivered-order state walk this smoke had to do by SQL, the
replacement order queued as a normal pending COD order at
zero (§6.4), rider rating aggregates already maintained
(§8.4), and reconciliation findings as the money-health
signal payouts must stay clean under (§9.4).
