import { describe, expect, it } from 'vitest';
import { isDbUnavailableError, mapDbError } from './db-error-mapper.js';

describe('mapDbError', () => {
  it('reads the exception prefix raised by DB functions', () => {
    expect(
      mapDbError({ code: 'P0001', message: 'OUT_OF_STOCK: variant 42 has 0 available' }).code,
    ).toBe('OUT_OF_STOCK');

    expect(mapDbError({ code: 'P0001', message: 'STORE_CLOSED: outside opening hours' }).code).toBe(
      'STORE_CLOSED',
    );

    expect(mapDbError({ code: 'P0001', message: 'MIN_ORDER: minimum is Rs 200' }).code).toBe(
      'MIN_ORDER_NOT_MET',
    );

    expect(mapDbError({ code: 'P0001', message: 'COUPON_LIMIT_REACHED: 1 of 1 used' }).code).toBe(
      'COUPON_LIMIT_REACHED',
    );
  });

  it('is not fooled by longer prefixes', () => {
    expect(mapDbError({ code: 'P0001', message: 'COUPON_EXPIRED: ended 2 days ago' }).code).toBe(
      'COUPON_EXPIRED',
    );
    expect(mapDbError({ code: 'P0001', message: 'COUPON_INVALID: not found' }).code).toBe(
      'COUPON_INVALID',
    );
  });

  it('maps constraint violations', () => {
    expect(mapDbError({ code: '23505', constraint: 'users_phone_live_key' }).code).toBe(
      'PHONE_TAKEN',
    );
    expect(mapDbError({ code: '23505', constraint: 'users_email_live_key' }).code).toBe(
      'EMAIL_TAKEN',
    );
  });

  // Exact prose from the 0001 triggers (G3): one test per message, using the
  // string the trigger actually raises, not an invented CODE: prefix.
  it('maps store trigger prose to store codes', () => {
    // orders_derive_total: RAISE EXCEPTION 'store is closed right now'
    expect(mapDbError({ code: 'P0001', message: 'store is closed right now' }).code).toBe(
      'STORE_CLOSED',
    );
    // orders_derive_total: RAISE EXCEPTION 'store is not available'
    expect(mapDbError({ code: 'P0001', message: 'store is not available' }).code).toBe(
      'STORE_NOT_APPROVED',
    );
  });

  it('maps role-reference trigger prose to ROLE_MISMATCH', () => {
    // assert_user_role: '%.% must reference a % user'
    expect(
      mapDbError({
        code: 'P0001',
        message: 'stores.owner_id must reference a store_owner user',
      }).code,
    ).toBe('ROLE_MISMATCH');
    expect(
      mapDbError({
        code: 'P0001',
        message: 'store_staff.user_id must reference a store_staff user',
      }).code,
    ).toBe('ROLE_MISMATCH');
  });

  it('maps slug unique violations to SLUG_TAKEN', () => {
    expect(mapDbError({ code: '23505', constraint: 'uq_stores_slug' }).code).toBe('SLUG_TAKEN');
    expect(mapDbError({ code: '23505', constraint: 'categories_slug_key' }).code).toBe(
      'SLUG_TAKEN',
    );
    // Constraint field lost, name still in the message.
    expect(
      mapDbError({
        code: '23505',
        message: 'duplicate key value violates unique constraint "uq_stores_slug"',
      }).code,
    ).toBe('SLUG_TAKEN');
  });

  it('maps the open-only-when-approved check to STORE_NOT_APPROVED (T3.03)', () => {
    expect(
      mapDbError({ code: '23514', constraint: 'chk_store_open_only_when_approved' }).code,
    ).toBe('STORE_NOT_APPROVED');
    // Constraint field lost, name still in the check-violation message.
    expect(
      mapDbError({
        code: '23514',
        message:
          'new row for relation "stores" violates check constraint ' +
          '"chk_store_open_only_when_approved"',
      }).code,
    ).toBe('STORE_NOT_APPROVED');
  });

  it('maps the staff unique to STORE_STAFF_EXISTS (T3.03)', () => {
    expect(mapDbError({ code: '23505', constraint: 'store_staff_store_id_user_id_key' }).code).toBe(
      'STORE_STAFF_EXISTS',
    );
  });

  it('maps product/variant name and SKU uniques to their 409 codes', () => {
    // T3.06: duplicate product name in one store is the roadmap's 409.
    // T3.07: variant name/SKU inside one product get the same treatment.
    expect(mapDbError({ code: '23505', constraint: 'uq_product_name_per_store' }).code).toBe(
      'PRODUCT_NAME_TAKEN',
    );
    expect(
      mapDbError({ code: '23505', constraint: 'product_variants_product_id_name_en_key' }).code,
    ).toBe('VARIANT_NAME_TAKEN');
    expect(
      mapDbError({ code: '23505', constraint: 'product_variants_product_id_sku_key' }).code,
    ).toBe('VARIANT_SKU_TAKEN');
  });

  it('maps variant CHECK backstops to VALIDATION_ERROR (T3.07)', () => {
    // Live constraint names from 0001 (verified against the catalog).
    // The service answers field errors first; a racing write that trips
    // the CHECK must still be 422, never 500.
    for (const constraint of [
      'chk_mrp',
      'chk_max_qty',
      'chk_whole_only',
      'product_variants_base_qty_check',
      'product_variants_price_check',
      'product_variants_min_order_qty_check',
      'product_variants_qty_step_check',
      'product_variants_weight_grams_check',
    ]) {
      expect(mapDbError({ code: '23514', constraint }).code, constraint).toBe('VALIDATION_ERROR');
    }
  });

  it('maps cart backstops to VALIDATION_ERROR (T4.04)', () => {
    // guard_item_store prose and the two cart uniques: the service
    // answers first under the user lock; a racing writer outside it
    // must still be 422, never 500.
    expect(
      mapDbError({
        code: 'P0001',
        message: 'variant 66666666-6666-4666-8666-666666666666 belongs to a different store',
      }).code,
    ).toBe('VALIDATION_ERROR');
    for (const constraint of ['uq_active_cart', 'cart_items_cart_id_variant_id_key']) {
      expect(mapDbError({ code: '23505', constraint }).code, constraint).toBe('VALIDATION_ERROR');
    }
  });

  it('maps banner CHECK backstops to VALIDATION_ERROR (T7.03)', () => {
    // Live constraint names from 0001: the named window CHECK and
    // the unnamed link_type column CHECK. The service judges the
    // merged window/link pair first; a racing edit lands here and
    // must answer the same 422, never a 500.
    for (const constraint of ['chk_banner_dates', 'banners_link_type_check']) {
      expect(mapDbError({ code: '23514', constraint }).code, constraint).toBe('VALIDATION_ERROR');
    }
    expect(
      mapDbError({
        code: '23514',
        constraint: 'chk_banner_dates',
        message: 'new row for relation "banners" violates check constraint "chk_banner_dates"',
      }).code,
    ).toBe('VALIDATION_ERROR');
  });

  it('maps store-config constraint backstops to VALIDATION_ERROR (T3.04)', () => {
    // Live constraint names from 0001 (verified against the catalog).
    for (const constraint of [
      'delivery_fee_tiers_store_id_up_to_distance_m_key',
      'store_hours_store_id_day_of_week_open_time_key',
      'store_hours_check',
      'store_hours_day_of_week_check',
      'delivery_fee_tiers_fee_check',
      'delivery_fee_tiers_up_to_distance_m_check',
      'delivery_zones_fee_check',
      'delivery_zones_min_order_amount_check',
    ]) {
      expect(mapDbError({ code: '23505', constraint }).code, constraint).toBe('VALIDATION_ERROR');
    }
  });

  it('maps inventory balance CHECKs to OUT_OF_STOCK, sign CHECKs to validation (T3.08)', () => {
    // A movement driving on-hand below zero, and one driving it
    // below the reserved quantity, are both OUT_OF_STOCK — the
    // second constraint's name does not contain "inventory", which
    // is exactly how it would have become a 422 before T3.08.
    for (const constraint of ['inventory_quantity_on_hand_check', 'chk_reserved_le_onhand']) {
      expect(mapDbError({ code: '23514', constraint }).code, constraint).toBe('OUT_OF_STOCK');
    }
    // The ledger's own sign/zero CHECKs are validation backstops,
    // matched before the generic inventory row above them.
    for (const constraint of ['chk_movement_sign', 'inventory_movements_qty_change_check']) {
      expect(mapDbError({ code: '23514', constraint }).code, constraint).toBe('VALIDATION_ERROR');
    }
    // set_low_stock_threshold (0006) actor refusal.
    expect(
      mapDbError({
        code: '42501',
        message: "FORBIDDEN: acting user may not configure this store's inventory",
      }).code,
    ).toBe('FORBIDDEN');
  });

  // Placement prose (T4.05, G3): one test per exact string the
  // 0001 triggers raise, so a quote/placement race answers the
  // same code the API pre-check would have, never a 500.
  it('maps placement trigger prose to placement codes', () => {
    const cases: Array<[string, string]> = [
      // reserve_item_stock
      ['insufficient stock for Tomato (available 1.500, needed 2.000)', 'OUT_OF_STOCK'],
      // enforce_order_transition + item lock + freeze
      ['Invalid order transition: delivered -> cancelled', 'INVALID_ORDER_STATE'],
      ['order items are locked once the order is ready_for_pickup', 'INVALID_ORDER_STATE'],
      ['delivered orders are financially frozen', 'INVALID_ORDER_STATE'],
      ['online payment is not confirmed yet', 'ORDER_NOT_PAYABLE'],
      // T6.06 renamed the answer: unverified is its own code,
      // distinct from a wrong code (DELIVERY_CODE_INVALID).
      ['handover code has not been verified', 'DELIVERY_CODE_NOT_VERIFIED'],
      [
        'confirm/weigh every item (quantity_fulfilled) before marking the order ready',
        'ORDER_ITEMS_UNWEIGHED',
      ],
      // fill_order_item weighing tolerance (T4.09)
      ['packed quantity 2.200 exceeds ordered 2.000 (tolerance 5 %)', 'WEIGHT_TOLERANCE_EXCEEDED'],
      ['packed quantity 2.001 exceeds ordered 2.000 (tolerance 0 %)', 'WEIGHT_TOLERANCE_EXCEEDED'],
      // guard_offer_redemption
      ['offer 99999999-9999-4999-8999-999999999999 is not redeemable', 'COUPON_INVALID'],
      [
        'offer 99999999-9999-4999-8999-999999999999 has reached its usage limit',
        'COUPON_LIMIT_REACHED',
      ],
      [
        'offer 99999999-9999-4999-8999-999999999999 already used the maximum times by this customer',
        'COUPON_LIMIT_REACHED',
      ],
      [
        'offer 99999999-9999-4999-8999-999999999999 is for first orders only',
        'COUPON_FIRST_ORDER_ONLY',
      ],
      // orders_validate_money offer backstops
      ['offer belongs to another store', 'COUPON_INVALID'],
      ['order below the offer minimum (500.00)', 'COUPON_MIN_ORDER_NOT_MET'],
      ['discount 60.00 exceeds what the offer allows (50.00)', 'COUPON_INVALID'],
      ['delivery discount is not justified', 'COUPON_INVALID'],
      // apply_wallet_txn
      [
        'wallet balance cannot go negative (user 11111111-1111-4111-8111-111111111111)',
        'INSUFFICIENT_WALLET_BALANCE',
      ],
      // fill_order_item: the variant quantity rules. 'minimum
      // order for %' is QTY_MIN_INVALID, not the store minimum.
      ['minimum order for Tomato is 0.500 kg', 'QTY_MIN_INVALID'],
      ['maximum order for Tomato is 5.000 kg', 'QTY_MAX_INVALID'],
      ['quantity of Tomato must be a multiple of 0.250', 'QTY_STEP_INVALID'],
      ['Tomato is not available', 'ITEM_UNAVAILABLE'],
      ['variant 66666666-6666-4666-8666-666666666666 not found', 'NOT_FOUND'],
      // orders_derive_total gates
      ['customer account is not active', 'ACCOUNT_UNAVAILABLE'],
      ['scheduled_for must be in the future', 'VALIDATION_ERROR'],
      ['delivery not available (out_of_range)', 'OUT_OF_RANGE'],
      ['delivery not available (no_fee_tier)', 'DELIVERY_UNAVAILABLE'],
      ['delivery not available (store_not_found)', 'STORE_NOT_APPROVED'],
      // orders_validate_money store minimum + money invariants
      ['order 22222222-2222-4222-8222-222222222222: minimum order is 200.00', 'MIN_ORDER_NOT_MET'],
      ['order 22222222-2222-4222-8222-222222222222 has no items', 'VALIDATION_ERROR'],
      ['order 22222222-2222-4222-8222-222222222222: discount exceeds subtotal', 'VALIDATION_ERROR'],
      [
        'order 22222222-2222-4222-8222-222222222222: delivery discount exceeds fee',
        'VALIDATION_ERROR',
      ],
      ['order 22222222-2222-4222-8222-222222222222: negative total', 'VALIDATION_ERROR'],
      ['discount without an offer', 'VALIDATION_ERROR'],
      ['discount must match a redeemed offer', 'VALIDATION_ERROR'],
    ];
    for (const [message, code] of cases) {
      expect(mapDbError({ code: 'P0001', message }).code, message).toBe(code);
    }
    // The wallet balance CHECK is the prose's backstop.
    expect(mapDbError({ code: '23514', constraint: 'wallets_balance_check' }).code).toBe(
      'INSUFFICIENT_WALLET_BALANCE',
    );
  });

  it('maps offer CRUD backstops (T4.06)', () => {
    // The global code unique is its own 409, ahead of the generic
    // offer row; the offer CHECKs are validation.
    expect(mapDbError({ code: '23505', constraint: 'uq_offer_code' }).code).toBe(
      'COUPON_CODE_TAKEN',
    );
    for (const constraint of [
      'chk_offer_value',
      'chk_offer_dates',
      'chk_offer_scope',
      'chk_one_target',
      'uq_offer_target_prod',
    ]) {
      expect(mapDbError({ code: '23514', constraint }).code, constraint).toBe('VALIDATION_ERROR');
    }
    // guard_offer_creator / guard_offer_target prose, verbatim.
    const prose: Array<[string, string]> = [
      ['platform offers can only be created by an admin', 'FORBIDDEN'],
      ['store offers can only be created by the store owner or an admin', 'FORBIDDEN'],
      ['only an admin can approve offers', 'FORBIDDEN'],
      ['approving an offer requires approved_by (admin)', 'FORBIDDEN'],
      ['a store offer can only target its own products', 'VALIDATION_ERROR'],
    ];
    for (const [message, code] of prose) {
      expect(mapDbError({ code: 'P0001', message }).code, message).toBe(code);
    }
  });

  it('maps payments/wallet/refund prose (T5.01)', () => {
    // guard_refund_amount cap prose (0001, kept in 0008) and the
    // top-up credit amount check are amount mismatches.
    const prose: Array<[string, string]> = [
      ['refunds (231.00) would exceed the amount paid (230.00)', 'PAYMENT_AMOUNT_MISMATCH'],
      [
        'wallet top-up credit (150.00) does not match payment amount (200.00)',
        'PAYMENT_AMOUNT_MISMATCH',
      ],
      ['wallet transaction does not match a paid wallet top-up payment', 'VALIDATION_ERROR'],
      // guard_payment_transition (0008).
      ['Invalid payment transition: paid -> refunded', 'PAYMENT_STATUS_CONFLICT'],
      [
        'Invalid payment transition: new -> refunded (payments start pending or paid)',
        'PAYMENT_STATUS_CONFLICT',
      ],
      ['payment identity and amount fields are immutable', 'PAYMENT_STATUS_CONFLICT'],
      ['payment is paid and its provider fields are frozen', 'PAYMENT_STATUS_CONFLICT'],
      ['pending payment cannot have paid_at', 'PAYMENT_STATUS_CONFLICT'],
      ['failed payment cannot have paid_at', 'PAYMENT_STATUS_CONFLICT'],
      // guard_refund_amount transitions (0008).
      [
        'Invalid refund transition: processed -> failed (refunds are terminal)',
        'REFUND_STATUS_CONFLICT',
      ],
      [
        'Invalid refund transition: new -> processed (refunds start pending)',
        'REFUND_STATUS_CONFLICT',
      ],
      ['refund identity and amount fields are immutable', 'REFUND_STATUS_CONFLICT'],
      ['pending refund cannot have processed_at', 'REFUND_STATUS_CONFLICT'],
      // Linkage coherence.
      ['payment user does not match the order customer', 'VALIDATION_ERROR'],
      ['wallet top-up payment requires a user', 'VALIDATION_ERROR'],
      ['refund payment does not match a paid payment for this order', 'VALIDATION_ERROR'],
      // The wallet-negative prose stays INSUFFICIENT_WALLET_BALANCE
      // (landed T4.05; T5.01 reuses it).
      [
        'wallet balance cannot go negative (user 11111111-1111-4111-8111-111111111111)',
        'INSUFFICIENT_WALLET_BALANCE',
      ],
    ];
    for (const [message, code] of prose) {
      expect(mapDbError({ code: 'P0001', message }).code, message).toBe(code);
    }
    // Replay uniques are idempotency conflicts; payment CHECKs are
    // validation backstops.
    for (const constraint of [
      'uq_payment_idempotency',
      'uq_wallet_txn_payment',
      'uq_payment_provider_txn',
    ]) {
      expect(mapDbError({ code: '23505', constraint }).code, constraint).toBe(
        'IDEMPOTENCY_CONFLICT',
      );
    }
    for (const constraint of [
      'chk_payment_linkage',
      'chk_payment_topup_method',
      'chk_payment_provider',
      'chk_payment_provider_txn',
      'chk_payment_collected_by',
      'chk_payment_idempotency_key',
    ]) {
      expect(mapDbError({ code: '23514', constraint }).code, constraint).toBe('VALIDATION_ERROR');
    }
  });

  it('maps return-claim and replacement prose (T5.06)', () => {
    // guard_return_item (0001) sentences, verbatim — one test per
    // message, all the one RETURN_NOT_ELIGIBLE the service answers
    // with params first.
    const prose: Array<[string, string]> = [
      ['item does not belong to this order', 'RETURN_NOT_ELIGIBLE'],
      ['only delivered orders can be claimed', 'RETURN_NOT_ELIGIBLE'],
      ['claim window closed for item Tomato', 'RETURN_NOT_ELIGIBLE'],
      ['item Tomato is not eligible for return or refund', 'RETURN_NOT_ELIGIBLE'],
      ['claimed quantity exceeds purchased quantity for Tomato', 'RETURN_NOT_ELIGIBLE'],
      // Replacement orders (0010).
      [
        'replacement order does not match an approved return for this order',
        'RETURN_STATUS_CONFLICT',
      ],
      ['replacement order must total zero', 'VALIDATION_ERROR'],
    ];
    for (const [message, code] of prose) {
      expect(mapDbError({ code: 'P0001', message }).code, message).toBe(code);
    }
  });

  it('maps review prose and constraints (T5.08)', () => {
    // guard_review (0001) sentences, verbatim, plus the 0011
    // rating-guard refusal.
    const prose: Array<[string, string]> = [
      ['only delivered orders can be reviewed', 'INVALID_ORDER_STATE'],
      ['order had no rider to rate', 'VALIDATION_ERROR'],
      ["review must be written by the order's customer", 'NOT_FOUND'],
      ['store rating is maintained by reviews', 'VALIDATION_ERROR'],
      ['rider rating is maintained by reviews', 'VALIDATION_ERROR'],
    ];
    for (const [message, code] of prose) {
      expect(mapDbError({ code: 'P0001', message }).code, message).toBe(code);
    }
    expect(mapDbError({ code: '23505', constraint: 'reviews_order_id_key' }).code).toBe(
      'REVIEW_ALREADY_EXISTS',
    );
    expect(mapDbError({ code: '23514', constraint: 'reviews_store_rating_check' }).code).toBe(
      'VALIDATION_ERROR',
    );
  });

  it('maps rider KYC prose and onboarding constraints (T6.01)', () => {
    // enforce_order_transition / guard_rider_assignment (0001)
    // sentences, verbatim — one test per message.
    const prose: Array<[string, string]> = [
      ['rider is not KYC-approved', 'KYC_REQUIRED'],
      ['rider is not available (must be KYC-approved and online)', 'KYC_REQUIRED'],
      // assert_user_role on riders.user_id (the onboarding backstop
      // behind the rider-role guard).
      ['riders.user_id must reference a rider user', 'ROLE_MISMATCH'],
    ];
    for (const [message, code] of prose) {
      expect(mapDbError({ code: 'P0001', message }).code, message).toBe(code);
    }
    const constraints: Array<[string, string, string]> = [
      ['23505', 'riders_citizenship_no_hash_key', 'CITIZENSHIP_TAKEN'],
      ['23505', 'riders_license_no_hash_key', 'DRIVING_LICENSE_TAKEN'],
      ['23505', 'riders_vehicle_number_key', 'VEHICLE_NUMBER_TAKEN'],
      ['23505', 'riders_user_id_key', 'RIDER_ALREADY_ONBOARDED'],
      ['23514', 'chk_online_requires_kyc', 'KYC_REQUIRED'],
      ['23514', 'chk_online_has_location', 'LOCATION_REQUIRED'],
      ['23514', 'riders_rider_commission_rate_check', 'VALIDATION_ERROR'],
      ['23505', 'rider_documents_rider_id_doc_type_key', 'VALIDATION_ERROR'],
    ];
    for (const [sqlstate, constraint, code] of constraints) {
      expect(mapDbError({ code: sqlstate, constraint }).code, constraint).toBe(code);
    }
  });

  it('maps dispatch guard prose and uniques (T6.04)', () => {
    // guard_rider_assignment / apply_assignment_accept (0001)
    // sentences, verbatim — one test per message. Every flavour
    // of "this offer cannot be taken" is the one 409, including
    // the accept race loser's 'no longer available'.
    const prose: Array<[string, string]> = [
      [
        'order 11111111-1111-4111-8111-111111111111 is not waiting for a rider',
        'ASSIGNMENT_NOT_AVAILABLE',
      ],
      [
        'order 11111111-1111-4111-8111-111111111111 is no longer available',
        'ASSIGNMENT_NOT_AVAILABLE',
      ],
      ['the offer has expired', 'ASSIGNMENT_NOT_AVAILABLE'],
      ['assignment is already rejected', 'ASSIGNMENT_NOT_AVAILABLE'],
      ['assignment is already expired', 'ASSIGNMENT_NOT_AVAILABLE'],
      ['assignment is already cancelled', 'ASSIGNMENT_NOT_AVAILABLE'],
      ['an accepted assignment can only be cancelled', 'ASSIGNMENT_NOT_AVAILABLE'],
    ];
    for (const [message, code] of prose) {
      expect(mapDbError({ code: 'P0001', message }).code, message).toBe(code);
    }
    // The partial uniques are the other race backstop; the
    // open-offer one must not fall into the generic offer row.
    for (const constraint of ['uq_one_accepted_rider', 'uq_one_open_offer']) {
      expect(mapDbError({ code: '23505', constraint }).code, constraint).toBe(
        'ASSIGNMENT_NOT_AVAILABLE',
      );
    }
  });

  it('maps delivery-execution CHECKs (T6.06)', () => {
    // The order CHECKs behind the transitions are state
    // conflicts; the 0013 CHECKs are validation backstops.
    for (const constraint of ['chk_rider_present', 'chk_delivered_stamp', 'chk_reason_present']) {
      expect(mapDbError({ code: '23514', constraint }).code, constraint).toBe(
        'INVALID_ORDER_STATE',
      );
    }
    for (const constraint of [
      'chk_assignment_cancel_reason',
      'chk_delivery_failure_report',
      'chk_delivery_code_attempts',
    ]) {
      expect(mapDbError({ code: '23514', constraint }).code, constraint).toBe('VALIDATION_ERROR');
    }
  });

  it('maps rider-money guard prose and constraints (T6.08)', () => {
    // guard_rider_payout / create_rider_payout (0001, remittance
    // bound 0014) sentences, verbatim — one test per message.
    const prose: Array<[string, string]> = [
      [
        'payout 90.00 exceeds the available balance -60.00 (earnings minus COD cash held minus open payouts)',
        'PAYOUT_EXCEEDS_BALANCE',
      ],
      ['nothing to pay out', 'PAYOUT_EXCEEDS_BALANCE'],
      [
        'cod remittance 200.00 exceeds the COD cash outstanding 150.00',
        'COD_REMITTANCE_EXCEEDS_OUTSTANDING',
      ],
      ['payout is already paid', 'PAYOUT_STATUS_CONFLICT'],
      ['payout is already rejected', 'PAYOUT_STATUS_CONFLICT'],
      [
        'payout 90.00 does not match the earnings linked to it (45.00); use create_rider_payout()',
        'PAYOUT_STATUS_CONFLICT',
      ],
      ['payout amount cannot be zero', 'VALIDATION_ERROR'],
      ['paid rider earnings are immutable', 'PAYOUT_STATUS_CONFLICT'],
    ];
    for (const [message, code] of prose) {
      expect(mapDbError({ code: 'P0001', message }).code, message).toBe(code);
    }
    const constraints: Array<[string, string, string]> = [
      ['23514', 'chk_rider_payout_method', 'VALIDATION_ERROR'],
      ['23514', 'chk_rider_payout_idempotency_key', 'VALIDATION_ERROR'],
      ['23505', 'uq_rider_payout_idempotency', 'IDEMPOTENCY_CONFLICT'],
    ];
    for (const [sqlstate, constraint, code] of constraints) {
      expect(mapDbError({ code: sqlstate, constraint }).code, constraint).toBe(code);
    }
  });

  it('maps store-settlement guard prose and constraints (T6.09)', () => {
    // fill_store_payout_item / guard_store_payout_item_delete
    // (0001) and the 0015 item guard / derive-net sentences,
    // verbatim — one test per message.
    const prose: Array<[string, string]> = [
      ['only delivered orders can be settled', 'VALIDATION_ERROR'],
      ['order belongs to another store', 'VALIDATION_ERROR'],
      ['payout is locked (status paid)', 'SETTLEMENT_STATUS_CONFLICT'],
      ['payout is locked (status failed)', 'SETTLEMENT_STATUS_CONFLICT'],
      ['paid store payouts are immutable', 'SETTLEMENT_STATUS_CONFLICT'],
      ['failed store payouts are immutable', 'SETTLEMENT_STATUS_CONFLICT'],
      ['invalid store payout transition: failed -> paid', 'SETTLEMENT_STATUS_CONFLICT'],
      ['invalid store payout transition: processing -> pending', 'SETTLEMENT_STATUS_CONFLICT'],
      ['store payout item amounts are immutable', 'SETTLEMENT_STATUS_CONFLICT'],
      [
        'store payout items can only be released from a failed payout',
        'SETTLEMENT_STATUS_CONFLICT',
      ],
    ];
    for (const [message, code] of prose) {
      expect(mapDbError({ code: 'P0001', message }).code, message).toBe(code);
    }
    const constraints: Array<[string, string, string]> = [
      ['23505', 'uq_store_payout_item_order_active', 'SETTLEMENT_CONFLICT'],
      ['23514', 'chk_store_payout_idempotency_key', 'VALIDATION_ERROR'],
      ['23514', 'chk_payout_net', 'VALIDATION_ERROR'],
      ['23514', 'chk_payout_period', 'VALIDATION_ERROR'],
      ['23514', 'chk_item_net', 'VALIDATION_ERROR'],
      ['23505', 'uq_store_payout_idempotency', 'IDEMPOTENCY_CONFLICT'],
    ];
    for (const [sqlstate, constraint, code] of constraints) {
      expect(mapDbError({ code: sqlstate, constraint }).code, constraint).toBe(code);
    }
  });

  it('marks serialization and deadlock as retryable', () => {
    expect(mapDbError({ code: '40001', message: 'could not serialize access' }).retryable).toBe(
      true,
    );
    expect(mapDbError({ code: '40P01', message: 'deadlock detected' }).retryable).toBe(true);
  });

  it('never leaks unknown errors as-is', () => {
    const mapped = mapDbError({ code: 'XX000', message: 'relation does not exist' });
    expect(mapped.code).toBe('INTERNAL_ERROR');
    expect(mapped.detail).toContain('relation does not exist');
  });
});

describe('database unavailable (fix 6)', () => {
  it('maps connection failures to retryable SERVICE_UNAVAILABLE, not 500', () => {
    for (const error of [
      { code: 'ECONNREFUSED', message: 'connect ECONNREFUSED 127.0.0.1:5432' },
      { code: 'ECONNRESET', message: 'read ECONNRESET' },
      { code: '57P03', message: 'the database system is starting up' },
      { code: '08006', message: 'connection failure' },
      { code: '53300', message: 'too many connections' },
      { message: 'Connection terminated unexpectedly' },
      { message: 'timeout expired' },
    ]) {
      expect(isDbUnavailableError(error), JSON.stringify(error)).toBe(true);
      const mapped = mapDbError(error);
      expect(mapped.code).toBe('SERVICE_UNAVAILABLE');
      expect(mapped.retryable).toBe(true);
    }
  });

  it('does not misclassify ordinary query errors', () => {
    expect(isDbUnavailableError({ code: '23505', message: 'duplicate key' })).toBe(false);
    expect(isDbUnavailableError(new Error('boom'))).toBe(false);
    expect(isDbUnavailableError(null)).toBe(false);
  });
});
