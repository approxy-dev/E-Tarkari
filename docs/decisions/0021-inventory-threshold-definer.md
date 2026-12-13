# ADR 0021: Low-stock threshold via a membership-checking SECURITY DEFINER function

- **Date:** 2026-12-14
- **Status:** Accepted
- **Task:** T3.08 (inventory), roadmap §5 — the roadmap left this
  decision to the task: "threshold update needs a narrow SECURITY
  DEFINER function in 0004-style migration or owner-only path; decide
  in-task and record ADR".

## Context

`inventory` is written only by the `apply_inventory_movement`
trigger; migration 0002 revokes `INSERT`/`UPDATE`/`DELETE` on it
from `app_backend` so a bug in application code cannot rewrite
stock. That lockdown also blocks `low_stock_threshold`, the one
inventory column that is configuration rather than stock — there is
no ledger row a threshold change could ride on, and no other table
holds it.

The alternatives were:

1. **Grant `UPDATE (low_stock_threshold)` on `inventory` to
   `app_backend`** (the 0005 column-privilege pattern). Simple, but
   the grant is table-wide: any code path — or any future SQL bug —
   could set any product's threshold, with the API's ownership check
   as the only guard. The column is not money, but the pattern
   breaks the rule that stock-adjacent writes are checked in the
   database, not only in TypeScript (roadmap §3 rules 1 and 3).
2. **Move the threshold to `products`** (a column the API may
   update). Splits one product's stock position across two tables,
   invalidates the `idx_inventory_low_stock` partial index, and
   edits the meaning of a 0001 table for one field.
3. **A narrow SECURITY DEFINER function** that updates exactly that
   column of exactly one product, verifying the actor inside the
   database (the 0004 `revoke_recovery_codes` pattern, tightened).

## Decision

**Option 3: `set_low_stock_threshold(store_id, product_id,
threshold)` in migration 0006.**

- `SECURITY DEFINER`, `search_path` pinned to `public, pg_temp`,
  `EXECUTE` revoked from `PUBLIC` and granted only to
  `app_backend` (the 0004 function rule; the 0004 F5 allowlist and
  hardening H19 name it).
- The actor is `app.user_id`, set transaction-locally by
  `DbService.withTx` on every API write. Unlike
  `revoke_recovery_codes`, an absent or malformed actor is
  **refused**: there the argument names the very user whose codes
  die, here the arguments name a store the caller may have no
  relation to, so skipping `set_config` must not become a bypass.
  Owner-role maintenance must declare an authorized actor exactly
  as the API does.
- Membership is read from the live tables, never asserted by the
  caller: the actor must be an active, non-deleted user who is an
  admin, the store's owner (`store_owner`), or a `manager` in
  `store_staff` (`store_staff`). Plain staff may read inventory
  but not configure it — the same write audience the API enforces,
  checked again where a direct call as `app_backend` cannot skip
  it. The product must be a live product of that store and the
  store live; every refusal is the same `FORBIDDEN:`-prefixed
  `insufficient_privilege`, so the function is not an existence
  oracle.
- Only `low_stock_threshold` is written. `quantity_on_hand` and
  `reserved_qty` remain ledger-only and unreachable through the
  function. It returns the previous and new threshold so the API
  writes its audit row (`inventory.threshold_update`) in the same
  transaction without a racy pre-read, and locks the inventory row
  `FOR UPDATE` so concurrent threshold writes serialize on the same
  row the movement trigger locks.

As with 0004, the actor guard is not a defence against SQL
injection: raw SQL as `app_backend` could `set_config` a victim's
id first. The boundary is that application code paths which never
set an actor, or set the wrong one, fail loudly instead of silently
crossing stores.

## Consequences

- Direct `inventory` writes stay revoked; hardening H27 proves the
  threshold column specifically, H28–H32 prove the function works
  for the acting owner/manager and refuses another store, no actor,
  and plain staff. SQL suite `0006_inventory_threshold` covers the
  full actor matrix.
- Any future inventory configuration column joins this function (or
  a sibling with the same guard), not a column grant.
- The API still checks ownership first (404-by-default); the
  function is the backstop, and its `FORBIDDEN:` prefix maps to 403
  in `db-error-mapper` for the access-revoked-mid-transaction race.
