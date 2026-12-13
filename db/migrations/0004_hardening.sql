-- =====================================================================
-- 0004 — Hardening carry-overs (T3.01, roadmap gaps G1 + G2).
--
--   * revoke_recovery_codes(): the SECURITY DEFINER escape hatch 0003
--     deliberately left for later, so TOTP rotation can kill the previous
--     enrollment's recovery codes instead of accumulating them
--     (phase2-notes §18.5 / §25.6.4).
--   * Function EXECUTE lockdown: PostgreSQL grants EXECUTE to PUBLIC by
--     default, so every function 0001 created — including the partition
--     DDL helpers and the order/payment recompute helpers — was callable
--     by app_backend (and any other role). After this migration the only
--     functions app_backend may call directly are the §4.1 API set plus
--     the two recovery-code functions; everything else is owner-only.
--
-- Forward-only. Do NOT add BEGIN;/COMMIT; — scripts/db.mjs applies each
-- file with `psql -1 -f`, which already wraps it in a transaction.
-- =====================================================================

-- 1) Revoke a user's unused recovery codes (G1) ------------------------------
--
-- Deletes only UNUSED codes and returns how many were removed. Used rows
-- stay: they are already unspendable (consume_recovery_code only flips
-- used_at from NULL), and keeping them preserves the evidence that a code
-- was spent, which the auth.recovery_code_used audit row points at. There
-- is no audit trigger on user_recovery_codes (0003: it would copy code
-- hashes into audit_logs), so deleting unused rows copies nothing anywhere.
--
-- SECURITY DEFINER because app_backend has no DELETE on the table (0003).
-- search_path is pinned so the function cannot be hijacked by a shadowing
-- object, matching consume_recovery_code().
--
-- Actor guard: when the transaction declares an actor (app.user_id, set by
-- DbService.withTx on every API write), it must be the user whose codes are
-- being revoked. This turns "the API passed the wrong user id" from a
-- silent cross-account revocation into a loud failure. It is NOT a defence
-- against SQL injection — an attacker with raw SQL as app_backend could
-- set_config app.user_id to the victim first; that is the same trust
-- boundary consume_recovery_code() already sits on. An empty/unset actor
-- is allowed so the owner role (ops, SQL tests, migrations) can revoke
-- without impersonating the user.
CREATE FUNCTION revoke_recovery_codes(p_user_id UUID)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor TEXT := current_setting('app.user_id', true);
  v_count INT;
BEGIN
  IF v_actor IS NOT NULL AND v_actor <> '' AND v_actor <> p_user_id::text THEN
    RAISE EXCEPTION 'recovery codes can only be revoked for the acting user'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  DELETE FROM user_recovery_codes
   WHERE user_id = p_user_id
     AND used_at IS NULL;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

-- 2) Trigger-internal helpers must survive the EXECUTE lockdown -------------
--
-- recalc_order_subtotals() and recompute_payment_status() are called from
-- trigger functions (items_sync_*, payments_sync_status), and a function
-- call checks EXECUTE for the *calling* role. Revoking EXECUTE from
-- app_backend while those trigger functions run as the invoker would break
-- every order-item and payment write the API makes. Making the four
-- calling trigger functions SECURITY DEFINER (pinned search_path, like the
-- five 0001 already has) means the helper call is checked as the owner,
-- who keeps EXECUTE implicitly. The helpers themselves stay invoker-rights
-- and owner-only: direct calls from app_backend are refused below, the
-- trigger path is unaffected.
ALTER FUNCTION items_sync_ins()      SECURITY DEFINER SET search_path = public, pg_temp;
ALTER FUNCTION items_sync_upd()      SECURITY DEFINER SET search_path = public, pg_temp;
ALTER FUNCTION items_sync_del()      SECURITY DEFINER SET search_path = public, pg_temp;
ALTER FUNCTION payments_sync_status() SECURITY DEFINER SET search_path = public, pg_temp;

-- 3) EXECUTE lockdown (G2) ----------------------------------------------------
--
-- Every function this schema owns, in three buckets. Extension functions
-- (PostGIS, citext, pg_trgm) are deliberately NOT listed: they belong to
-- the extension owner, the API legitimately calls ST_* helpers, and a
-- blanket "revoke all in public" would break geography handling.
--
--   API set (grant app_backend): the roadmap §4.1 callable set —
--     store_is_open_now, delivery_quote, available_orders_for_rider,
--     create_rider_payout, setting_num — plus consume_recovery_code (0003)
--     and revoke_recovery_codes (above). store_is_open_now/delivery_quote/
--     setting_num are also called from invoker-rights triggers
--     (orders_derive_total, orders_validate_money, fill_order_item), so
--     app_backend needs EXECUTE on them for order placement to work at all.
--   Owner-only callable: ensure_rlh_partition / drop_old_rlh_partitions
--     (ops cron as the owner role, docs/ops-jobs.md — never the API) and
--     recalc_order_subtotals / recompute_payment_status (trigger-internal,
--     see §2 above).
--   Trigger functions: fired by the trigger machinery, which does not
--     consult EXECUTE; direct calls are meaningless and now refused.
--
-- REVOKE FROM PUBLIC is unconditional (PUBLIC always exists). The
-- app_backend grants/revokes are guarded like 0002/0003 so the migration
-- still applies on a database where the runtime role was never created.
REVOKE ALL ON FUNCTION
  -- API set: PUBLIC loses it, app_backend is granted it back below.
  store_is_open_now(UUID),
  delivery_quote(UUID, GEOGRAPHY),
  available_orders_for_rider(UUID, INT),
  create_rider_payout(UUID, VARCHAR, VARCHAR, UUID),
  setting_num(TEXT, NUMERIC),
  consume_recovery_code(UUID, TEXT),
  revoke_recovery_codes(UUID),
  -- Owner-only callable.
  ensure_rlh_partition(DATE),
  drop_old_rlh_partitions(INT),
  recalc_order_subtotals(UUID[]),
  recompute_payment_status(UUID),
  -- Trigger functions.
  set_updated_at(),
  prevent_modification(),
  prevent_delete(),
  assert_user_role(),
  users_role_immutable(),
  create_inventory_row(),
  apply_inventory_movement(),
  apply_wallet_txn(),
  guard_item_store(),
  enforce_order_transition(),
  guard_earning_immutable(),
  log_order_status(),
  orders_derive_total(),
  orders_validate_money(),
  items_sync_ins(),
  items_sync_upd(),
  items_sync_del(),
  guard_order_items(),
  guard_offer_creator(),
  guard_offer_target(),
  guard_offer_redemption(),
  release_offer_redemption(),
  guard_return_item(),
  guard_refund_amount(),
  guard_review(),
  fill_order_item(),
  reserve_item_stock(),
  sync_redemption_amount(),
  order_status_effects(),
  payments_sync_status(),
  refund_effects(),
  guard_rider_assignment(),
  apply_assignment_accept(),
  guard_rider_payout(),
  sync_payout_earnings(),
  fill_store_payout_item(),
  guard_store_payout_item_delete(),
  sync_store_payout_totals(),
  store_payouts_derive_net(),
  audit_row_change(),
  freeze_delivered_order()
FROM PUBLIC;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_backend') THEN
    RAISE NOTICE 'role app_backend does not exist; skipping function grants';
    RETURN;
  END IF;

  GRANT EXECUTE ON FUNCTION
    store_is_open_now(UUID),
    delivery_quote(UUID, GEOGRAPHY),
    available_orders_for_rider(UUID, INT),
    create_rider_payout(UUID, VARCHAR, VARCHAR, UUID),
    setting_num(TEXT, NUMERIC),
    consume_recovery_code(UUID, TEXT),
    revoke_recovery_codes(UUID)
  TO app_backend;

  -- Belt and braces: PUBLIC was the only grant these ever had, but revoke
  -- any explicit app_backend grant a hand-run hotfix might have added.
  REVOKE ALL ON FUNCTION
    ensure_rlh_partition(DATE),
    drop_old_rlh_partitions(INT),
    recalc_order_subtotals(UUID[]),
    recompute_payment_status(UUID),
    set_updated_at(),
    prevent_modification(),
    prevent_delete(),
    assert_user_role(),
    users_role_immutable(),
    create_inventory_row(),
    apply_inventory_movement(),
    apply_wallet_txn(),
    guard_item_store(),
    enforce_order_transition(),
    guard_earning_immutable(),
    log_order_status(),
    orders_derive_total(),
    orders_validate_money(),
    items_sync_ins(),
    items_sync_upd(),
    items_sync_del(),
    guard_order_items(),
    guard_offer_creator(),
    guard_offer_target(),
    guard_offer_redemption(),
    release_offer_redemption(),
    guard_return_item(),
    guard_refund_amount(),
    guard_review(),
    fill_order_item(),
    reserve_item_stock(),
    sync_redemption_amount(),
    order_status_effects(),
    payments_sync_status(),
    refund_effects(),
    guard_rider_assignment(),
    apply_assignment_accept(),
    guard_rider_payout(),
    sync_payout_earnings(),
    fill_store_payout_item(),
    guard_store_payout_item_delete(),
    sync_store_payout_totals(),
    store_payouts_derive_net(),
    audit_row_change(),
    freeze_delivered_order()
  FROM app_backend;
END $$;
