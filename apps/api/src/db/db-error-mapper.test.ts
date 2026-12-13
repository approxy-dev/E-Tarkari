import { describe, expect, it } from 'vitest';
import { mapDbError } from './db-error-mapper.js';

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
