import type { ErrorCode } from '@etarkari/shared/constants';

/**
 * Maps PostgreSQL errors to stable error codes.
 *
 * Three mechanisms, checked in this order because a message prefix is the most
 * specific signal and a bare SQLSTATE is the least:
 *
 *   1. A message prefix. Our own functions `RAISE EXCEPTION 'CODE: ...'`, and
 *      the schema's triggers raise prose such as `user role cannot be changed`.
 *   2. A named constraint. A unique violation on `uq_users_phone` means the
 *      phone is taken; the same SQLSTATE elsewhere means something else.
 *   3. A SQLSTATE fallback for everything that carries no better signal.
 *
 * Anything unrecognised becomes INTERNAL_ERROR, is logged in full by the
 * exception filter and is never described to the client (Playbook 2.2 #5).
 *
 * The tables below are data on purpose: Phases 3-5 add order, coupon and
 * inventory codes by appending a row, not by editing the matching logic.
 */

/**
 * Message prefixes raised by our SQL, checked first.
 *
 * Order matters. `COUPON_EXPIRED` must precede `COUPON`, and
 * `COUPON_LIMIT_REACHED` must precede both, or every coupon failure would be
 * reported as the generic `COUPON_INVALID`.
 */
const MESSAGE_PREFIX_TO_CODE: ReadonlyArray<readonly [RegExp, ErrorCode]> = [
  // ---- Phase 2: identity --------------------------------------------------
  [/user role cannot be changed/i, 'ROLE_IMMUTABLE'],
  [/must reference a/i, 'ROLE_MISMATCH'],
  [/role mismatch|wrong role/i, 'ROLE_MISMATCH'],
  [/^ROLE_IMMUTABLE/i, 'ROLE_IMMUTABLE'],
  [/^ROLE_MISMATCH/i, 'ROLE_MISMATCH'],
  [/^ADDRESS_LIMIT/i, 'ADDRESS_LIMIT_REACHED'],
  [/^ADDRESS_DEFAULT/i, 'ADDRESS_DEFAULT_CONFLICT'],
  [/^ACCOUNT_UNAVAILABLE|account is (?:deleted|suspended)/i, 'ACCOUNT_UNAVAILABLE'],
  [/^REFRESH_REUSED|refresh token (?:was )?reused/i, 'REFRESH_REUSED'],

  // ---- Phase 3-5: orders, stock, coupons ---------------------------------
  // Trigger prose, verbatim from 0001 (orders_derive_total): the anchored
  // CODE: prefixes below are for functions that raise them, but the schema's
  // triggers raise sentences, and an unmapped sentence is a 500 (G3).
  [/store is closed right now/i, 'STORE_CLOSED'],
  [/store is not available/i, 'STORE_NOT_APPROVED'],
  [/^OUT_OF_STOCK/i, 'OUT_OF_STOCK'],
  // set_low_stock_threshold (0006) refuses a missing/foreign actor
  // with this prefix; the API pre-checks membership, so reaching it
  // means access was revoked mid-transaction — a 403, not a 500.
  [/^FORBIDDEN/i, 'FORBIDDEN'],
  [/^STORE_CLOSED/i, 'STORE_CLOSED'],
  [/^STORE_NOT_APPROVED/i, 'STORE_NOT_APPROVED'],
  [/^OUT_OF_RANGE/i, 'OUT_OF_RANGE'],
  [/^MIN_ORDER/i, 'MIN_ORDER_NOT_MET'],
  [/^QTY_STEP/i, 'QTY_STEP_INVALID'],
  [/^QTY_MIN/i, 'QTY_MIN_INVALID'],
  [/^QTY_MAX/i, 'QTY_MAX_INVALID'],
  [/^COUPON_EXPIRED/i, 'COUPON_EXPIRED'],
  [/^COUPON_LIMIT/i, 'COUPON_LIMIT_REACHED'],
  [/^COUPON/i, 'COUPON_INVALID'],
  [/^WEIGHT_TOLERANCE/i, 'WEIGHT_TOLERANCE_EXCEEDED'],
  [/^DELIVERY_CODE/i, 'DELIVERY_CODE_INVALID'],
  [/^INVALID_ORDER_STATE|illegal order transition/i, 'INVALID_ORDER_STATE'],
  [/^PAYMENT_AMOUNT/i, 'PAYMENT_AMOUNT_MISMATCH'],
  [/^ORDER_NOT_PAYABLE/i, 'ORDER_NOT_PAYABLE'],
  [/^ACCOUNT_SUSPENDED/i, 'ACCOUNT_SUSPENDED'],
  [/^PAYMENT_FAILED/i, 'PAYMENT_FAILED'],
  // guard_item_store (0001) prose, verbatim: a cart/order line whose
  // variant belongs to another store. The cart service answers the
  // 422 field error first (T4.04); this is the race backstop and
  // must not be a 500.
  [/belongs to a different store/i, 'VALIDATION_ERROR'],

  // ---- Phase 4: placement prose (T4.05, G3) -------------------------------
  // The order/offer/wallet triggers raise sentences, not CODE:
  // prefixes. Quote and placement pre-check every one of these and
  // answer the same code first; these rows are the race backstops
  // (stock draining, an offer expiring or being edited, a store
  // closing between the check and the insert) and must never be a
  // 500. One unit test per exact string in db-error-mapper.test.ts.
  // reserve_item_stock: 'insufficient stock for % (available %, needed %)'
  [/insufficient stock for/i, 'OUT_OF_STOCK'],
  // enforce_order_transition: 'Invalid order transition: % -> %'
  [/invalid order transition/i, 'INVALID_ORDER_STATE'],
  // guard_order_items / freeze_delivered_order.
  [/order items are locked once the order is/i, 'INVALID_ORDER_STATE'],
  [/delivered orders are financially frozen/i, 'INVALID_ORDER_STATE'],
  // enforce_order_transition guards.
  [/online payment is not confirmed yet/i, 'ORDER_NOT_PAYABLE'],
  // Delivering before verification (T6.06): the service
  // pre-checks and answers DELIVERY_CODE_NOT_VERIFIED; this
  // trigger sentence is the backstop and answers the same code
  // (a wrong code is DELIVERY_CODE_INVALID, the service's own).
  [/handover code has not been verified/i, 'DELIVERY_CODE_NOT_VERIFIED'],
  // Ready with an unweighed line (T4.09): the service pre-checks and
  // answers ORDER_ITEMS_UNWEIGHED with the count; this is the race
  // backstop and must answer the same code, not a generic 422.
  [/confirm\/weigh every item/i, 'ORDER_ITEMS_UNWEIGHED'],
  // fill_order_item weighing tolerance (T4.09): 'packed quantity %
  // exceeds ordered % (tolerance % %%)' — COD allows the
  // `weight_tolerance_pct` setting (seeded 5), prepaid allows 0.
  // The service pre-checks with params; this row is the backstop
  // behind a setting flipped mid-transaction.
  [/packed quantity .* exceeds ordered/i, 'WEIGHT_TOLERANCE_EXCEEDED'],
  // guard_offer_redemption: window/inactive/unapproved are one
  // sentence in the DB; the API distinguishes COUPON_EXPIRED
  // before insert, so the backstop is the generic code.
  [/is not redeemable/i, 'COUPON_INVALID'],
  [/has reached its usage limit/i, 'COUPON_LIMIT_REACHED'],
  [/already used the maximum times by this customer/i, 'COUPON_LIMIT_REACHED'],
  [/is for first orders only/i, 'COUPON_FIRST_ORDER_ONLY'],
  // orders_validate_money offer backstops (an offer edited between
  // evaluation and the deferred COMMIT check lands here).
  [/offer belongs to another store/i, 'COUPON_INVALID'],
  [/order below the offer minimum/i, 'COUPON_MIN_ORDER_NOT_MET'],
  [/discount .* exceeds what the offer allows/i, 'COUPON_INVALID'],
  [/delivery discount is not justified/i, 'COUPON_INVALID'],
  // apply_wallet_txn: 'wallet balance cannot go negative (user %)'
  [/wallet balance cannot go negative/i, 'INSUFFICIENT_WALLET_BALANCE'],
  // fill_order_item quantity prose. 'minimum order for % is % %'
  // is the variant's quantity minimum, not the store minimum.
  [/minimum order for .* is/i, 'QTY_MIN_INVALID'],
  [/maximum order for .* is/i, 'QTY_MAX_INVALID'],
  [/quantity of .* must be a multiple of/i, 'QTY_STEP_INVALID'],
  // fill_order_item liveness: '% is not available' (the product
  // name). 'store is not available' matched above, earlier;
  // 'rider is not available …' is Phase 6's (mapped to
  // KYC_REQUIRED in the T6.01 block below) and excluded here.
  [/^(?!rider\b).* is not available$/i, 'ITEM_UNAVAILABLE'],
  [/variant .* not found/i, 'NOT_FOUND'],
  // orders_derive_total placement gates.
  [/customer account is not active/i, 'ACCOUNT_UNAVAILABLE'],
  [/scheduled_for must be in the future/i, 'VALIDATION_ERROR'],
  // delivery_quote reasons, wrapped by orders_derive_total as
  // 'delivery not available (%)'. Specific reasons first.
  [/delivery not available \(out_of_range\)/i, 'OUT_OF_RANGE'],
  [/delivery not available \(store_not_found\)/i, 'STORE_NOT_APPROVED'],
  [/delivery not available/i, 'DELIVERY_UNAVAILABLE'],
  // orders_validate_money: 'order %: minimum order is %' is the
  // store/zone minimum (contrast the variant minimum above).
  [/: minimum order is/i, 'MIN_ORDER_NOT_MET'],
  // Money invariants only an app bug or a racing edit reaches;
  // a 422 the client can retry beats a 500, and the log keeps the
  // original sentence either way.
  [/has no items/i, 'VALIDATION_ERROR'],
  [/discount exceeds subtotal/i, 'VALIDATION_ERROR'],
  [/delivery discount exceeds fee/i, 'VALIDATION_ERROR'],
  [/negative total/i, 'VALIDATION_ERROR'],
  [/discount without an offer/i, 'VALIDATION_ERROR'],
  [/discount must match a redeemed offer/i, 'VALIDATION_ERROR'],
  // guard_offer_creator / guard_offer_target (T4.06): the service
  // pre-checks creator, approver and target ownership and answers
  // first; these are the race backstops and must not be 500s. A
  // creator/approver refusal is a 403 (the actor may not), a
  // cross-store target is the 422 field error's backstop.
  [/platform offers can only be created by an admin/i, 'FORBIDDEN'],
  [/store offers can only be created by the store owner or an admin/i, 'FORBIDDEN'],
  [/only an admin can approve offers/i, 'FORBIDDEN'],
  [/approving an offer requires approved_by/i, 'FORBIDDEN'],
  [/a store offer can only target its own products/i, 'VALIDATION_ERROR'],

  // ---- Phase 5: payments / wallet / refunds prose (T5.01, G7) ----------
  // guard_refund_amount (0001, kept verbatim in 0008): refunds beyond
  // what was paid are an amount mismatch, not a 500. The roadmap's
  // PAYMENT_AMOUNT_MISMATCH already existed with en/ne strings.
  [/refunds \(.*\) would exceed the amount paid/i, 'PAYMENT_AMOUNT_MISMATCH'],
  // guard_wallet_txn_payment (0008): a top-up credit for the wrong
  // amount is the same mismatch; a credit that does not match a paid
  // top-up payment at all (pending, another user's, wrong reason) is
  // a validation refusal.
  [/wallet top-up credit \(.*\) does not match payment amount/i, 'PAYMENT_AMOUNT_MISMATCH'],
  [/wallet transaction does not match a paid wallet top-up payment/i, 'VALIDATION_ERROR'],
  // guard_payment_transition / guard_refund_amount (0008): illegal
  // status walks — including a forged refunded payment and a refund
  // processed twice — are status conflicts, like the store/offer ones.
  [/invalid payment transition/i, 'PAYMENT_STATUS_CONFLICT'],
  [/payment identity and amount fields are immutable/i, 'PAYMENT_STATUS_CONFLICT'],
  [/payment is .* and its provider fields are frozen/i, 'PAYMENT_STATUS_CONFLICT'],
  [/pending payment cannot have paid_at/i, 'PAYMENT_STATUS_CONFLICT'],
  [/failed payment cannot have paid_at/i, 'PAYMENT_STATUS_CONFLICT'],
  [/invalid refund transition/i, 'REFUND_STATUS_CONFLICT'],
  [/refund identity and amount fields are immutable/i, 'REFUND_STATUS_CONFLICT'],
  [/pending refund cannot have processed_at/i, 'REFUND_STATUS_CONFLICT'],
  // Linkage coherence (0008 guards): the payer/link named does not
  // belong to the order/payment it was attached to.
  [/payment user does not match the order customer/i, 'VALIDATION_ERROR'],
  [/wallet top-up payment requires a user/i, 'VALIDATION_ERROR'],
  [/refund payment does not match a paid payment for this order/i, 'VALIDATION_ERROR'],

  // ---- Phase 5: returns prose (T5.06) -----------------------------------
  // guard_return_item (0001) sentences, verbatim: the service
  // pre-checks window/eligibility/cumulative quantity with params
  // and answers RETURN_NOT_ELIGIBLE first; these rows are the race
  // backstops (a claim landing between the check and the insert)
  // and must answer the same code, not a 500. 'item does not belong
  // to this order' must precede the generic different-store row
  // above only in spirit — the patterns do not overlap.
  [/item does not belong to this order/i, 'RETURN_NOT_ELIGIBLE'],
  [/only delivered orders can be claimed/i, 'RETURN_NOT_ELIGIBLE'],
  [/claim window closed for item/i, 'RETURN_NOT_ELIGIBLE'],
  [/is not eligible for return or refund/i, 'RETURN_NOT_ELIGIBLE'],
  [/claimed quantity exceeds purchased quantity/i, 'RETURN_NOT_ELIGIBLE'],
  // Replacement orders (0010): the trigger refuses a replacement
  // whose return is not an approved replacement claim for this
  // order/customer/store, and a replacement that would not total
  // zero. The service judges both first (status conflict / by
  // construction); these are backstops, never 500s.
  [/replacement order does not match an approved return/i, 'RETURN_STATUS_CONFLICT'],
  [/replacement order must total zero/i, 'VALIDATION_ERROR'],

  // ---- Phase 5: review prose (T5.08) ------------------------------------
  // guard_review (0001) sentences, verbatim: the service pre-checks
  // ownership (404), delivered state and rider presence and answers
  // first; these rows are the race backstops. A foreign customer is
  // the same NOT_FOUND the service answers, so the backstop cannot
  // become an existence oracle the pre-check refused to be. The
  // 0011 rating guards refuse a direct rating write the reviews do
  // not justify — a validation refusal, never a 500.
  [/only delivered orders can be reviewed/i, 'INVALID_ORDER_STATE'],
  [/order had no rider to rate/i, 'VALIDATION_ERROR'],
  [/review must be written by the order's customer/i, 'NOT_FOUND'],
  [/(?:store|rider) rating is maintained by reviews/i, 'VALIDATION_ERROR'],

  // ---- Phase 6: rider prose (T6.01, G3) ---------------------------------
  // enforce_order_transition's rider gate and guard_rider_assignment
  // (0001), verbatim. The KYC helper pre-checks and answers
  // KYC_REQUIRED first (T6.02/T6.03); these rows are the backstops
  // behind a KYC status flipped mid-transaction, and must answer the
  // same code, not a 500. 'rider is not available …' must precede
  // the ITEM_UNAVAILABLE row above in spirit — that row already
  // excludes a leading 'rider', so the patterns cannot overlap.
  [/rider is not KYC-approved/i, 'KYC_REQUIRED'],
  [/rider is not available \(must be KYC-approved and online\)/i, 'KYC_REQUIRED'],
  // Dispatch prose (T6.04, G3): guard_rider_assignment and
  // apply_assignment_accept (0001), verbatim. The dispatch
  // service pre-checks every one of these under row locks and
  // answers ASSIGNMENT_NOT_AVAILABLE with status params first;
  // these rows are the race backstops — above all the accept
  // race's loser, whose UPDATE blocks on the winner's order row
  // and then raises 'order % is no longer available' from the
  // accept trigger (or trips uq_one_accepted_rider below). One
  // code for every flavour: the offer cannot be taken, drop the
  // card. 'order % is not waiting for a rider' is the insert
  // guard (dispatch/admin-assign against a decided order).
  [/order .* is not waiting for a rider/i, 'ASSIGNMENT_NOT_AVAILABLE'],
  [/order .* is no longer available/i, 'ASSIGNMENT_NOT_AVAILABLE'],
  [/the offer has expired/i, 'ASSIGNMENT_NOT_AVAILABLE'],
  [/assignment is already/i, 'ASSIGNMENT_NOT_AVAILABLE'],
  [/an accepted assignment can only be cancelled/i, 'ASSIGNMENT_NOT_AVAILABLE'],
  // Rider money prose (T6.08, G3): guard_rider_payout and
  // create_rider_payout (0001, remittance bound 0014), verbatim.
  // The services pre-check every one under the rider row lock and
  // answer the same codes with amounts in params first; these
  // rows are the backstops behind a writer outside that lock and
  // must never be a 500. Order matters: the remittance sentence
  // contains 'exceeds' like the payout one, so each pattern names
  // its subject.
  [/cod remittance .* exceeds the COD cash outstanding/i, 'COD_REMITTANCE_EXCEEDS_OUTSTANDING'],
  [/payout .* exceeds the available balance/i, 'PAYOUT_EXCEEDS_BALANCE'],
  [/nothing to pay out/i, 'PAYOUT_EXCEEDS_BALANCE'],
  [/payout is already/i, 'PAYOUT_STATUS_CONFLICT'],
  [/does not match the earnings linked to it/i, 'PAYOUT_STATUS_CONFLICT'],
  [/payout amount cannot be zero/i, 'VALIDATION_ERROR'],
  [/paid rider earnings are immutable/i, 'PAYOUT_STATUS_CONFLICT'],
  // Store settlement prose (T6.09, G3): fill_store_payout_item,
  // guard_store_payout_item_delete (0001) and the 0015 item-update
  // guard / derive-net state machine, verbatim. The service
  // pre-checks every one under the store row lock and answers the
  // same codes with order ids in params first; these rows are the
  // backstops behind a writer outside that lock. 'order belongs
  // to another store' must not be swallowed by the offer row
  // above ('offer belongs to another store' — distinct subject).
  [/only delivered orders can be settled/i, 'VALIDATION_ERROR'],
  [/order belongs to another store/i, 'VALIDATION_ERROR'],
  [/payout is locked \(status/i, 'SETTLEMENT_STATUS_CONFLICT'],
  [/(?:paid|failed) store payouts are immutable/i, 'SETTLEMENT_STATUS_CONFLICT'],
  [/invalid store payout transition/i, 'SETTLEMENT_STATUS_CONFLICT'],
  [/store payout item amounts are immutable/i, 'SETTLEMENT_STATUS_CONFLICT'],
  [/can only be released from a failed payout/i, 'SETTLEMENT_STATUS_CONFLICT'],
];

/**
 * Constraint names, matched as substrings of `error.constraint`.
 *
 * A unique violation is only a meaningful 409 when we know which index it was.
 * `uq_users_phone` is partial (live rows only), so a soft-deleted account may
 * still hold a phone; the constraint name is the only way to tell that apart
 * from an unrelated unique violation.
 */
const CONSTRAINT_TO_CODE: ReadonlyArray<readonly [RegExp, ErrorCode]> = [
  [/uq_users_phone|users_phone/i, 'PHONE_TAKEN'],
  [/uq_users_email|users_email/i, 'EMAIL_TAKEN'],
  // Should be impossible through the API: the partial unique index and the
  // "set the others false" update run in one transaction. Surfacing it as a
  // retryable conflict is better than a 500, and the log still flags the bug.
  [/uq_default_address|default_address/i, 'ADDRESS_DEFAULT_CONFLICT'],
  // Phase 3 catalog/store uniques. Slug collisions get their own code so a
  // client can point at the slug field. A duplicate product name inside one
  // store is likewise a conflict with existing state (409 PRODUCT_NAME_TAKEN,
  // T3.06 — the roadmap acceptance), and T3.07 decided the same for variant
  // name/SKU inside one product (409 VARIANT_NAME_TAKEN/VARIANT_SKU_TAKEN).
  // Constraint names are the live ones from 0001: uq_stores_slug (partial
  // index), categories_slug_key (column UNIQUE), uq_product_name_per_store
  // (partial on deleted_at IS NULL, so a soft-deleted product frees its
  // name), product_variants_product_id_name_en_key / _sku_key (per product,
  // no partial clause — an inactive variant keeps its name and SKU).
  [/uq_stores_slug|categories_slug_key/i, 'SLUG_TAKEN'],
  // Opening a non-approved store trips this CHECK (T3.03): the service
  // checks status first, this is the backstop behind a racing suspend.
  [/chk_store_open_only_when_approved/i, 'STORE_NOT_APPROVED'],
  // Banner window/link-type CHECKs (T7.03): the schema and service
  // judge the merged window and link pair first and answer the
  // field error; these are the race backstops behind a concurrent
  // edit and must answer the same 422, not a 500.
  [/chk_banner_dates|banners_link_type_check/i, 'VALIDATION_ERROR'],
  // Adding a staff member twice races to this unique (T3.03).
  [/store_staff_store_id_user_id_key/i, 'STORE_STAFF_EXISTS'],
  [/uq_product_name_per_store/i, 'PRODUCT_NAME_TAKEN'],
  [/product_variants_product_id_name_en_key/i, 'VARIANT_NAME_TAKEN'],
  [/product_variants_product_id_sku_key/i, 'VARIANT_SKU_TAKEN'],
  // Variant CHECKs (T3.07): the service validates the merged state and
  // answers field errors first; these are the race backstops and must
  // answer the same 422, not a 500 (chk_mrp, chk_max_qty, chk_whole_only
  // plus the unnamed column CHECKs).
  [/chk_mrp|chk_max_qty|chk_whole_only|product_variants_.*_check/i, 'VALIDATION_ERROR'],
  // Store config (T3.04): the service checks tier-threshold overlap and
  // hours overlap first; these uniques/CHECKs are the race backstops and
  // must answer the same 422, not a 500. Constraint names are the live
  // 0001 ones (column/table uniques and unnamed CHECKs).
  [/delivery_fee_tiers_store_id_up_to_distance_m_key/i, 'VALIDATION_ERROR'],
  [/store_hours_store_id_day_of_week_open_time_key/i, 'VALIDATION_ERROR'],
  [/store_hours_.*_check|delivery_fee_tiers_.*_check|delivery_zones_.*_check/i, 'VALIDATION_ERROR'],
  [/chk_phone_format|phone_format/i, 'VALIDATION_ERROR'],
  // The customer-row lock serialises one customer's placements, so
  // reaching the idempotency unique means a writer outside that
  // lock (T4.07); it answers the same conflict a payload-mismatched
  // replay does, never a 500.
  // uq_payment_idempotency (0008) is named to land here too; a second
  // wallet credit for one top-up payment (uq_wallet_txn_payment) and
  // a duplicate provider webhook txn (uq_payment_provider_txn, 0001)
  // are the same replay-conflict shape.
  // Payment linkage/provider CHECKs (0008): the service validates the
  // shape first; these are the backstops and must not be 500s. Ahead
  // of the idempotency row: chk_payment_idempotency_key contains
  // 'idempotency' but is a blank-key validation failure, not a replay.
  [/chk_payment_|payments_.*_check/i, 'VALIDATION_ERROR'],
  // Rider money CHECKs (T6.08): the method allowlist and
  // non-blank-key CHECKs (0014) are validation backstops behind
  // the schema. Ahead of the idempotency row below:
  // chk_rider_payout_idempotency_key contains 'idempotency' but
  // is a blank-key validation failure, not a replay (the
  // chk_payment_ precedent). The idempotency unique itself
  // (uq_rider_payout_idempotency) lands on that row — the rider
  // lock serialises the API's writers, so reaching it is a
  // replay conflict, exactly like payments.
  [/chk_rider_payout_|rider_payouts_.*_check|rider_earnings_.*_check/i, 'VALIDATION_ERROR'],
  // Store settlement (T6.09): the active-item partial unique is
  // the settle-exactly-once rule — its violation is the 409 the
  // service answers first under the store lock (the concurrent
  // create's loser reaches it only through a writer outside that
  // lock). The CHECKs (net/period/item-net, the 0015 non-blank
  // key) are validation backstops, ahead of the idempotency row:
  // chk_store_payout_idempotency_key contains 'idempotency' but
  // is a blank-key failure, not a replay. The idempotency unique
  // itself (uq_store_payout_idempotency) lands on that row.
  [/uq_store_payout_item_order_active/i, 'SETTLEMENT_CONFLICT'],
  [
    /chk_store_payout_|chk_payout_net|chk_payout_period|chk_item_net|store_payouts_.*_check|store_payout_items_.*_check/i,
    'VALIDATION_ERROR',
  ],
  [
    /uq_order_idem|idempotency|uq_wallet_txn_payment|uq_payment_provider_txn/i,
    'IDEMPOTENCY_CONFLICT',
  ],
  // Inventory (T3.08). A store movement's sign/zero CHECKs are
  // validation (the service answers field errors first; these are
  // the backstop) and must be matched before the balance CHECKs
  // below, whose names also contain "inventory". A movement that
  // drives on-hand below zero (inventory_quantity_on_hand_check) or
  // below the reserved quantity (chk_reserved_le_onhand — stock
  // already promised to orders) is OUT_OF_STOCK, decided by the
  // trigger under the inventory row lock.
  [/chk_movement_sign|inventory_movements_.*_check/i, 'VALIDATION_ERROR'],
  [/chk_reserved_le_onhand|inventory_.*_check/i, 'OUT_OF_STOCK'],
  [/inventory/i, 'OUT_OF_STOCK'],
  // Cart uniques (T4.04): one active cart per (customer, store) and
  // one line per variant. The user-row lock serialises a customer's
  // writers, so reaching these means a writer outside that lock;
  // a 422 the client can retry beats a 500.
  [/uq_active_cart|cart_items_cart_id_variant_id_key/i, 'VALIDATION_ERROR'],
  // Dispatch uniques (T6.04): a second accepted assignment for
  // one order (the accept race's other backstop) and a duplicate
  // open offer to the same rider. Both are the lost-race 409.
  // Ahead of the offers block below: 'uq_one_open_offer' contains
  // 'offer' and would otherwise answer COUPON_INVALID.
  [/uq_one_accepted_rider|uq_one_open_offer/i, 'ASSIGNMENT_NOT_AVAILABLE'],
  // Offers CRUD (T4.06): the global code unique is its own 409;
  // the offer CHECKs are validation backstops. Both must precede
  // the generic offer row below, which is the redemption guard's.
  [/uq_offer_code/i, 'COUPON_CODE_TAKEN'],
  [/chk_offer_|offers_.*_check|uq_offer_target|chk_one_target/i, 'VALIDATION_ERROR'],
  [/offer|redemption|coupon/i, 'COUPON_INVALID'],
  // wallets.balance CHECK (balance >= 0): the ledger trigger's
  // prose above normally fires first; this is its backstop and
  // answers the same code (T4.05).
  [/wallets_.*_check/i, 'INSUFFICIENT_WALLET_BALANCE'],
  [/wallet/i, 'VALIDATION_ERROR'],
  // Reviews (T5.08): one review per order is the column unique
  // (reviews_order_id_key) and answers its own 409; the rating
  // bound CHECKs are validation backstops behind the schema.
  [/reviews_order_id_key/i, 'REVIEW_ALREADY_EXISTS'],
  [/reviews_.*_check/i, 'VALIDATION_ERROR'],
  // Rider onboarding (T6.01): the service pre-checks every collision
  // and answers the field's own 409 first (never naming the holder);
  // these uniques are the race backstops and must answer the same
  // codes. Constraint names are the live 0001 column uniques.
  // chk_online_requires_kyc is the DB form of the KYC gate
  // (T6.02/T6.03 pre-check with the helper) and
  // chk_online_has_location the DB form of the fresh-pin gate
  // (T6.03 pre-checks and answers LOCATION_REQUIRED first; the
  // backstop answers the same code, not a generic 422). The
  // commission/bonus/rating CHECKs are validation backstops.
  // The document unique is upserted over, so reaching it is a writer
  // outside the attach transaction — a retryable 422, not a 500.
  [/riders_citizenship_no_hash_key/i, 'CITIZENSHIP_TAKEN'],
  [/riders_license_no_hash_key/i, 'DRIVING_LICENSE_TAKEN'],
  [/riders_vehicle_number_key/i, 'VEHICLE_NUMBER_TAKEN'],
  [/riders_user_id_key/i, 'RIDER_ALREADY_ONBOARDED'],
  [/chk_online_requires_kyc/i, 'KYC_REQUIRED'],
  [/chk_online_has_location/i, 'LOCATION_REQUIRED'],
  [/riders_.*_check/i, 'VALIDATION_ERROR'],
  [/rider_documents_rider_id_doc_type_key/i, 'VALIDATION_ERROR'],
  // Delivery execution (T6.06): the order CHECKs behind the
  // transitions the service pre-checks — rider present once
  // assigned, delivered stamped, cancellation reason present —
  // are state conflicts, not 500s. The 0013 CHECKs (cancel
  // reason only on a cancelled assignment, the failure-report
  // triple moving together, a sane attempt count) are
  // validation backstops behind the service's own writes.
  [/chk_rider_present|chk_delivered_stamp|chk_reason_present/i, 'INVALID_ORDER_STATE'],
  [
    /chk_assignment_cancel_reason|chk_delivery_failure_report|chk_delivery_code_attempts/i,
    'VALIDATION_ERROR',
  ],
];

/**
 * SQLSTATE fallback for errors that carry no usable constraint or message.
 *
 * 40001 and 40P01 are retryable rather than user errors: `withTx` retries them
 * when the caller declared the work idempotent, and this entry is what a caller
 * sees when it did not.
 */
const SQLSTATE_TO_CODE: Readonly<Record<string, ErrorCode>> = {
  '57014': 'DB_TIMEOUT', // query_canceled (statement_timeout)
  // Connection-class failures: the database is down/unreachable,
  // not the request wrong — retryable 503 SERVICE_UNAVAILABLE.
  '08000': 'SERVICE_UNAVAILABLE', // connection_exception
  '08001': 'SERVICE_UNAVAILABLE', // sqlclient_unable_to_establish_sqlconnection
  '08003': 'SERVICE_UNAVAILABLE', // connection_does_not_exist
  '08004': 'SERVICE_UNAVAILABLE', // sqlserver_rejected_establishment_of_sqlconnection
  '08006': 'SERVICE_UNAVAILABLE', // connection_failure
  '08007': 'SERVICE_UNAVAILABLE', // transaction_resolution_unknown
  '57P01': 'SERVICE_UNAVAILABLE', // admin_shutdown
  '57P02': 'SERVICE_UNAVAILABLE', // crash_shutdown
  '57P03': 'SERVICE_UNAVAILABLE', // cannot_connect_now
  '53300': 'SERVICE_UNAVAILABLE', // too_many_connections
  '23505': 'VALIDATION_ERROR', // unique_violation with an unmapped index
  '23503': 'RELATED_RECORD_NOT_FOUND', // foreign_key_violation
  '23514': 'VALIDATION_ERROR', // check_violation
  '22P02': 'VALIDATION_ERROR', // invalid_text_representation
  '22003': 'VALIDATION_ERROR', // numeric_value_out_of_range
  '40001': 'INTERNAL_ERROR', // serialization_failure -> retried by withTx
  '40P01': 'INTERNAL_ERROR', // deadlock_detected -> retried by withTx
};

/** SQLSTATEs worth retrying. Only these, and only when the caller opted in. */
const RETRYABLE_SQLSTATE = new Set(['40001', '40P01']);

export interface MappedDbError {
  code: ErrorCode;
  /** True when the caller may safely retry (serialization failure, deadlock). */
  retryable: boolean;
  /** Original detail for logs. Never sent to the client. */
  detail: string;
}

interface PgLikeError {
  code?: unknown;
  constraint?: unknown;
  message?: unknown;
  detail?: unknown;
}

/** Returns a string field from an unknown error without throwing. */
function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** Node/pg socket error codes for an unreachable database. */
const DB_CONNECTION_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ECONNABORTED',
  'ETIMEDOUT',
  'EPIPE',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
]);

/**
 * True when the error means the database could not be reached at
 * all (socket failure, pool connect timeout, terminated
 * connection) rather than the query being wrong. These map to
 * 503 SERVICE_UNAVAILABLE with a retry hint, never a bare 500.
 */
export function isDbUnavailableError(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const code = (value as PgLikeError).code;
  if (typeof code === 'string') {
    if (DB_CONNECTION_ERROR_CODES.has(code)) return true;
    if (SQLSTATE_TO_CODE[code] === 'SERVICE_UNAVAILABLE') return true;
  }
  const message = str((value as PgLikeError).message);
  return /connection terminated|timeout expired|terminating connection|the database system is (starting up|shutting down|in recovery)/i.test(
    message,
  );
}

/** True when the value is a Postgres error, i.e. carries a 5-character SQLSTATE. */
export function isPgError(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const code = (value as PgLikeError).code;
  return typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code);
}

/** Maps a caught database error. Pure function: safe to unit-test. */
export function mapDbError(error: unknown): MappedDbError {
  const pgError = (typeof error === 'object' && error !== null ? error : {}) as PgLikeError;
  const sqlstate = str(pgError.code);
  const message = str(pgError.message) || (error instanceof Error ? error.message : String(error));
  // `pg` normally fills `constraint`, but not on every path (a wrapped or
  // re-thrown error can lose it while keeping the message). The unique-
  // violation message names the constraint, so recover it from there rather
  // than degrading a known 409 to the SQLSTATE fallback.
  if (isDbUnavailableError(error)) {
    return { code: 'SERVICE_UNAVAILABLE', retryable: true, detail: message };
  }
  const constraint =
    str(pgError.constraint) || /(?:unique|check) constraint "([^"]+)"/.exec(message)?.[1] || '';

  for (const [pattern, code] of MESSAGE_PREFIX_TO_CODE) {
    if (pattern.test(message)) {
      return { code, retryable: false, detail: message };
    }
  }

  if (constraint) {
    for (const [pattern, code] of CONSTRAINT_TO_CODE) {
      if (pattern.test(constraint)) {
        // A unique violation on the default-address index is a lost race, not a
        // permanent refusal, so it is the one constraint hit worth retrying.
        return { code, retryable: code === 'ADDRESS_DEFAULT_CONFLICT', detail: message };
      }
    }
  }

  const retryable = RETRYABLE_SQLSTATE.has(sqlstate);
  return {
    code: SQLSTATE_TO_CODE[sqlstate] ?? 'INTERNAL_ERROR',
    retryable,
    detail: sqlstate ? `${sqlstate}: ${message}` : message,
  };
}
