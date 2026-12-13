# Phase 3 notes — stores, catalog, inventory

Recorded task by task as Phase 3 lands, in the style of
[`phase2-notes.md`](./phase2-notes.md): decisions where the roadmap was
silent, traps found by checking the running system, and exact verification
counts. Spec: [`ROADMAP.md`](./ROADMAP.md) §5.

Date: 2026-12-14
Branch: `main`
Base commit: `65e7c89` (roadmap for phases 3–11)

---

## 1. T3.01 — Hardening carry-overs (G1, G2, catalog/store slice of G3)

Migration `0004_hardening.sql`, `revoke_recovery_codes()` wired into TOTP
enrollment confirm, function `EXECUTE` lockdown, and the store/catalog
prose slice of the `db-error-mapper` extension. No routes, so the role
matrix is untouched; `SLUG_TAKEN` joins `ERROR_CODES`, which does reach
the OpenAPI error-envelope description, so `openapi.json` and the shared
generated types were regenerated in this task (roadmap §3 rule 5).

### 1.1 Recovery codes die at confirm, not at enroll start

`enrollConfirm` now runs, in its existing single `withTx` transaction:
guarded confirm update → `revoke_recovery_codes(user)` → insert the ten
new code hashes → audit (`auth.mfa_enrolled`, now carrying
`revokedRecoveryCodes: <count>`, no secret material). Either the whole
rotation lands or none of it does; a confirm that loses the race throws
before revoking anything, and the transaction would roll back regardless.

Revoking at enroll **start** was rejected: start already replaces the
secret and clears `enabled_at`, so an abandoned rotation leaves the
account needing re-enrollment at next login. Killing the old recovery
codes at that point too would strand a user who abandons (or is
interrupted) with neither a working authenticator entry nor recovery
codes. At confirm, the old codes die at the exact moment their
replacements are minted — there is no window with two live sets and no
window with zero. The residual: between start and confirm the old codes
still exist but cannot be spent, because `loginTotp` requires
`enabled_at IS NOT NULL`; they become spendable again only if a confirm
completes, which revokes them first.

`revoke_recovery_codes(p_user_id)` **deletes unused codes only** and
returns the count. Spent rows (`used_at` set) are kept: they are already
unspendable (`consume_recovery_code` only flips `used_at` from NULL) and
they are the evidence the `auth.recovery_code_used` audit row refers to.
There is no audit trigger on `user_recovery_codes` (0003: it would copy
code hashes into `audit_logs`), so the delete copies nothing anywhere.

Actor guard: when the transaction declares an actor (`app.user_id`, set
by `DbService.withTx`), it must equal `p_user_id` or the function raises
`insufficient_privilege`. `enrollConfirm` transacts as the enrolling
user, so the guard is live on the only API path. An empty/unset actor is
allowed for the owner role (ops, SQL tests). Honest limit: this catches
an API bug passing the wrong user id; it is not a defence against SQL
injection, since raw SQL as `app_backend` could `set_config` the actor
first — the same trust boundary `consume_recovery_code()` already sits
on.

### 1.2 Function EXECUTE audit: three buckets, one trap

Checked against the live database, not the migration text: 51
schema-owned functions in `public`, 50 of them with the default
`EXECUTE`-for-`PUBLIC` ACL (only `consume_recovery_code` was locked
down). After 0004 (52 functions with the new one):

| Bucket                | Functions                                                                                                                                                   | `app_backend` |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| API set (§4.1 + auth) | `store_is_open_now`, `delivery_quote`, `available_orders_for_rider`, `create_rider_payout`, `setting_num`, `consume_recovery_code`, `revoke_recovery_codes` | `EXECUTE`     |
| Owner-only callable   | `ensure_rlh_partition`, `drop_old_rlh_partitions` (ops cron, `docs/ops-jobs.md`), `recalc_order_subtotals`, `recompute_payment_status` (trigger-internal)   | none          |
| Trigger functions     | the other 41 (`set_updated_at`, `assert_user_role`, `enforce_order_transition`, `audit_row_change`, …)                                                      | none          |

`PUBLIC` holds `EXECUTE` on none of them. Extension functions (PostGIS,
citext, pg_trgm) are deliberately untouched: they belong to the
extension owner and the API legitimately calls `ST_*` helpers, so the
migration lists our functions explicitly instead of revoking everything
in `public`.

**The trap:** `recalc_order_subtotals` and `recompute_payment_status`
are called from trigger functions (`items_sync_ins/upd/del`,
`payments_sync_status`), and a function call checks `EXECUTE` for the
_calling_ role. Revoking `EXECUTE` from `app_backend` while those
triggers run as the invoker would break every order-item and payment
write. 0004 therefore makes those four trigger functions
`SECURITY DEFINER` with pinned `search_path` (joining the five 0001
already had), so the helper call is checked as the owner. The helpers
stay invoker-rights and owner-only; hardening H1 (full order flow as
`app_backend`, including the COD payment that fires
`payments_sync_status`) proves the trigger path, H15–H18 prove direct
calls are refused. `store_is_open_now`/`delivery_quote`/`setting_num`
are also called from invoker-rights triggers
(`orders_derive_total`, `orders_validate_money`, `fill_order_item`),
which is why they must stay in the API set rather than going owner-only.

### 1.3 Error-prose mapping (G3, store/catalog slice)

`db-error-mapper.ts` gained the exact strings the 0001 triggers raise —
one unit test per message, using the verbatim prose:

- `store is closed right now` → `STORE_CLOSED` (existed as a code; only
  the anchored `^STORE_CLOSED` prefix was mapped before)
- `store is not available` → `STORE_NOT_APPROVED`
- `stores.owner_id must reference a store_owner user` (and the
  `store_staff` variant) → `ROLE_MISMATCH` (pattern already existed;
  now pinned by exact-string tests)
- slug uniques → new `SLUG_TAKEN` (409): `uq_stores_slug`,
  `categories_slug_key` (names verified against the live catalog)
- name uniques → `VALIDATION_ERROR`: `uq_product_name_per_store`,
  `product_variants_product_id_name_en_key`

The mapper also recovers the constraint name from the
`duplicate key value violates unique constraint "…"` message when the
`constraint` field is missing, so a wrapped error does not degrade a
known 409 to the SQLSTATE fallback. Remaining G3 prose (stock, order
transition, offer, wallet, minimum-order) is still scheduled with its
own phases (T4.05, T5.01, T6.01) per the roadmap.

`SLUG_TAKEN` ships with en/ne strings (`shared:check-i18n`: 47 codes).
The Nepali (`यो स्लग पहिले नै प्रयोगमा छ।`) is **unreviewed by a human
speaker**, like all existing `errors.*` Nepali — flagged for the T11.08
review pass, not silently presented as reviewed.

### 1.4 Tests and verification

New: `db/tests/0004_hardening.test.sql` (V1–V10 revocation semantics
including actor mismatch, F1–F6 privilege facts via
`has_function_privilege`, auto-discovered by `db:test`'s `*.test.sql`
glob); hardening H15–H22 (direct calls refused, API set intact, own-code
revocation works, another user's refused — 22 checks total); console-auth
e2e rotation test (old code refused at login, new code works, exactly
ten live codes); mapper unit tests per message; service unit test pins
revoke-before-insert ordering inside confirm.

Verification, exact results: lint 6/6 packages, typecheck 6/6,
`format:check` clean, API tests 1110 passed / 19 skipped (85 files),
API e2e 197 passed (11 files), shared 85 passed, `shared:check-i18n`
47 codes en+ne, and `pnpm db:verify` green from a full rebuild —
migrations 0001–0004 applied, SQL suites 173 passed / 0 failed across
3 files (135 baseline + 22 from 0003 + 16 from 0004), hardening
22/22, concurrency 9/9.
Migration 0004 was applied to the dev database with `pnpm db:migrate`
and to a fresh `etarkari_test` with `pnpm db:test-create` before the e2e
run. Note: `pnpm hardening` against a dev database whose seed state had
been mutated by earlier SQL suites reported "0 checks passed" with exit
0 — the script's PASS/FAIL counting does not fail on an aborted run.
`db:verify` reseeds and is the trustworthy gate; hardening the counter
itself is left for a later task rather than smuggled into this one.
