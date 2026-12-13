import { describe, expect, it } from 'vitest';
import {
  appliesToFor,
  canDecide,
  changedOfferFields,
  normalizeOfferCode,
  triggerAuditsUpdate,
  validateOfferState,
  type OfferRuleState,
} from './offers.rules.js';

/**
 * Offer write rules (T4.06): the merged-state validation create
 * and PATCH share, material-change detection for re-pending, the
 * approval state machine, and which updates the DB audit trigger
 * already captures.
 */

const PRODUCT = '55555555-5555-4555-8555-555555555555';
const CATEGORY = '66666666-6666-4666-8666-666666666666';

function state(overrides: Partial<OfferRuleState> = {}): OfferRuleState {
  return {
    code: 'FEST50',
    titleEn: 'Festival sale',
    titleNe: 'चाडपर्व छुट',
    descriptionEn: null,
    descriptionNe: null,
    discountType: 'percentage',
    discountValue: '10.00',
    maxDiscountAmount: '200.00',
    minOrderAmount: '500.00',
    startsAt: new Date('2026-12-20T00:00:00.000Z'),
    endsAt: new Date('2026-12-27T00:00:00.000Z'),
    usageLimitTotal: 100,
    usageLimitPerUser: 1,
    firstOrderOnly: false,
    isActive: true,
    fundedBy: 'store',
    targets: [],
    ...overrides,
  };
}

function rulesOf(errors: { rule: string }[]): string[] {
  return errors.map((error) => error.rule);
}

describe('validateOfferState', () => {
  it('accepts the canonical percentage offer', () => {
    expect(validateOfferState(state(), 'store', 0)).toEqual([]);
  });

  it('percentage must be in (0, 100]', () => {
    expect(rulesOf(validateOfferState(state({ discountValue: '0.00' }), 'store', 0))).toContain(
      'percentage_must_be_above_zero',
    );
    expect(rulesOf(validateOfferState(state({ discountValue: '100.01' }), 'store', 0))).toContain(
      'percentage_above_100',
    );
    expect(validateOfferState(state({ discountValue: '100.00' }), 'store', 0)).toEqual([]);
  });

  it('fixed must be above zero; a cap must be above zero', () => {
    expect(
      rulesOf(
        validateOfferState(
          state({ discountType: 'fixed_amount', discountValue: '0.00' }),
          'store',
          0,
        ),
      ),
    ).toContain('fixed_must_be_above_zero');
    expect(rulesOf(validateOfferState(state({ maxDiscountAmount: '0.00' }), 'store', 0))).toContain(
      'must_be_above_zero',
    );
  });

  it('free delivery refuses a value and a cap (phase4-notes §5)', () => {
    const free = state({
      discountType: 'free_delivery',
      discountValue: '0.00',
      maxDiscountAmount: null,
    });
    expect(validateOfferState(free, 'store', 0)).toEqual([]);
    expect(rulesOf(validateOfferState({ ...free, discountValue: '50.00' }, 'store', 0))).toContain(
      'free_delivery_value_must_be_zero',
    );
    expect(
      rulesOf(validateOfferState({ ...free, maxDiscountAmount: '50.00' }, 'store', 0)),
    ).toContain('free_delivery_cap_not_allowed');
  });

  it('window, limits and funding coherence', () => {
    expect(rulesOf(validateOfferState(state({ endsAt: state().startsAt }), 'store', 0))).toContain(
      'ends_must_be_after_starts',
    );
    expect(rulesOf(validateOfferState(state({ usageLimitPerUser: 101 }), 'store', 0))).toContain(
      'per_user_exceeds_total',
    );
    expect(rulesOf(validateOfferState(state({ usageLimitTotal: 5 }), 'store', 6))).toContain(
      'total_below_used_count',
    );
    expect(validateOfferState(state({ usageLimitTotal: 6 }), 'store', 6)).toEqual([]);
    expect(rulesOf(validateOfferState(state({ fundedBy: 'platform' }), 'store', 0))).toContain(
      'store_offer_must_be_store_funded',
    );
    expect(validateOfferState(state({ fundedBy: 'platform' }), 'platform', 0)).toEqual([]);
    expect(validateOfferState(state({ fundedBy: 'store' }), 'platform', 0)).toEqual([]);
  });

  it('targets are one kind, without duplicates', () => {
    expect(
      rulesOf(
        validateOfferState(
          state({
            targets: [
              { type: 'product', id: PRODUCT },
              { type: 'category', id: CATEGORY },
            ],
          }),
          'store',
          0,
        ),
      ),
    ).toContain('targets_mixed_types');
    expect(
      rulesOf(
        validateOfferState(
          state({
            targets: [
              { type: 'product', id: PRODUCT },
              { type: 'product', id: PRODUCT },
            ],
          }),
          'store',
          0,
        ),
      ),
    ).toContain('duplicate_target');
  });
});

describe('code normalization and appliesTo derivation', () => {
  it('upper-cases and trims codes', () => {
    expect(normalizeOfferCode(' fest50 ')).toBe('FEST50');
  });

  it('derives applies_to from the target kind', () => {
    expect(appliesToFor([])).toBe('all_products');
    expect(appliesToFor([{ type: 'product', id: PRODUCT }])).toBe('products');
    expect(appliesToFor([{ type: 'category', id: CATEGORY }])).toBe('categories');
  });
});

describe('changedOfferFields', () => {
  it('a restated state is a no-op, decimal spelling included', () => {
    const { changed, material } = changedOfferFields(
      state(),
      state({ discountValue: '10.0', maxDiscountAmount: '200' }),
    );
    expect(changed).toEqual([]);
    expect(material).toEqual([]);
  });

  it('isActive alone changes but is not material', () => {
    const { changed, material } = changedOfferFields(state(), state({ isActive: false }));
    expect(changed).toEqual(['isActive']);
    expect(material).toEqual([]);
  });

  it('title, value and targets are material; target order is not a change', () => {
    expect(changedOfferFields(state(), state({ titleEn: 'New' })).material).toEqual(['titleEn']);
    expect(changedOfferFields(state(), state({ discountValue: '90.00' })).material).toEqual([
      'discountValue',
    ]);
    const two = [
      { type: 'product' as const, id: PRODUCT },
      { type: 'product' as const, id: CATEGORY },
    ];
    expect(
      changedOfferFields(state({ targets: two }), state({ targets: [...two].reverse() })),
    ).toEqual({ changed: [], material: [] });
    expect(
      changedOfferFields(state(), state({ targets: [{ type: 'product', id: PRODUCT }] })).material,
    ).toEqual(['targets']);
  });
});

describe('approval decisions', () => {
  it('approve from pending/rejected, reject from pending/approved', () => {
    expect(canDecide('approve', 'pending')).toBe(true);
    expect(canDecide('approve', 'rejected')).toBe(true);
    expect(canDecide('approve', 'approved')).toBe(false);
    expect(canDecide('reject', 'pending')).toBe(true);
    expect(canDecide('reject', 'approved')).toBe(true);
    expect(canDecide('reject', 'rejected')).toBe(false);
  });
});

describe('triggerAuditsUpdate', () => {
  const before = { ...state(), approval: 'approved' as const };

  it('watched columns are the trigger’s', () => {
    expect(triggerAuditsUpdate(before, { ...before, approval: 'pending' })).toBe(true);
    expect(triggerAuditsUpdate(before, { ...before, isActive: false })).toBe(true);
    expect(triggerAuditsUpdate(before, { ...before, discountValue: '20.00' })).toBe(true);
    expect(
      triggerAuditsUpdate(before, { ...before, endsAt: new Date('2027-01-01T00:00:00.000Z') }),
    ).toBe(true);
    expect(triggerAuditsUpdate(before, { ...before, usageLimitTotal: 50 })).toBe(true);
  });

  it('title/code/targets/minimum changes are not captured', () => {
    expect(triggerAuditsUpdate(before, { ...before, titleEn: 'New' })).toBe(false);
    expect(triggerAuditsUpdate(before, { ...before, code: 'NEW10' })).toBe(false);
    expect(triggerAuditsUpdate(before, { ...before, minOrderAmount: '100.00' })).toBe(false);
    expect(
      triggerAuditsUpdate(before, { ...before, targets: [{ type: 'product', id: PRODUCT }] }),
    ).toBe(false);
  });
});
