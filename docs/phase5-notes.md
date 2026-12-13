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
