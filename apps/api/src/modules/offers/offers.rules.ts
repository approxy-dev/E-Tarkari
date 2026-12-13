import type { ValidationFieldError } from '@etarkari/shared/constants';
import type {
  ApprovalStatus,
  DiscountType,
  OfferFunder,
  OfferTarget as AppliesTo,
} from '@etarkari/shared/enums';
import { moneyToPaisa } from '../products/variant-rules.js';

/**
 * Offer write rules (T4.06), as pure functions over the merged
 * state — the variant-rules pattern, so a PATCH touching one field
 * cannot strand the row incoherent and create/PATCH answer the
 * same field errors.
 *
 * What the database already proves stays a backstop, mirrored
 * here for field-level answers: `chk_offer_value` (percentage in
 * (0, 100], fixed above 0, free-delivery exactly 0),
 * `chk_offer_dates`, `chk_offer_scope`, `uq_offer_code` (global,
 * case-insensitive — the service pre-checks, the index decides
 * races). What the schema is silent on is decided here
 * (phase4-notes §6):
 *
 *   - **Free delivery refuses a cap.** The DB only justifies a
 *     delivery discount equal to the whole fee, so
 *     `max_discount_amount` cannot partially apply (T4.05 §5.2);
 *     accepting and ignoring it would promise a cap that never
 *     binds.
 *   - **Targets are one kind.** `applies_to` is one enum and the
 *     discount service judges one kind; a mixed product+category
 *     list is refused rather than half-honoured.
 *   - **Per-user limit may not exceed the total**, and the total
 *     may not drop below `used_count`: both are states that can
 *     only be data-entry errors (the emergency stop is
 *     deactivation, not a limit below usage).
 *   - **A material edit re-pends a store offer.** The
 *     `guard_offer_creator` trigger forces `pending` only on
 *     INSERT and does not even fire on value/title/target edits
 *     (its UPDATE column list is scope/store/creator/approval/
 *     approver), so without this rule an owner could get a 10%
 *     offer approved and edit it to 90%. Anything except an
 *     `isActive`-only toggle — and except a no-op — returns an
 *     approved offer to `pending` and resubmits a `rejected`
 *     one. Deactivating must not re-pend: reactivating would
 *     then need a fresh approval for a state the admin already
 *     approved.
 */

export interface OfferTargetRef {
  type: 'product' | 'category';
  id: string;
}

/** The merged offer state the rules judge. Decimals are wire strings. */
export interface OfferRuleState {
  code: string | null;
  titleEn: string;
  titleNe: string;
  descriptionEn: string | null;
  descriptionNe: string | null;
  discountType: DiscountType;
  discountValue: string;
  maxDiscountAmount: string | null;
  minOrderAmount: string;
  startsAt: Date;
  endsAt: Date;
  usageLimitTotal: number | null;
  usageLimitPerUser: number | null;
  firstOrderOnly: boolean;
  isActive: boolean;
  fundedBy: OfferFunder;
  targets: OfferTargetRef[];
}

/** Normalizes a presented code for storage/lookup: trimmed, upper-cased. */
export function normalizeOfferCode(code: string): string {
  return code.trim().toUpperCase();
}

/** The `applies_to` a target list means; mixed kinds are the caller's error to refuse. */
export function appliesToFor(targets: readonly OfferTargetRef[]): AppliesTo {
  if (targets.length === 0) return 'all_products';
  return targets[0]?.type === 'product' ? 'products' : 'categories';
}

/**
 * Every field error in the merged state, in a fixed order. An
 * empty list is a writable offer. `usedCount` is the row's
 * current count (0 on create).
 */
export function validateOfferState(
  state: OfferRuleState,
  scope: 'store' | 'platform',
  usedCount: number,
): ValidationFieldError[] {
  const errors: ValidationFieldError[] = [];
  const value = moneyToPaisa(state.discountValue);

  if (state.discountType === 'percentage') {
    if (value <= 0n) errors.push({ field: 'discountValue', rule: 'percentage_must_be_above_zero' });
    if (value > 10000n) errors.push({ field: 'discountValue', rule: 'percentage_above_100' });
  } else if (state.discountType === 'fixed_amount') {
    if (value <= 0n) errors.push({ field: 'discountValue', rule: 'fixed_must_be_above_zero' });
  } else {
    if (value !== 0n) {
      errors.push({ field: 'discountValue', rule: 'free_delivery_value_must_be_zero' });
    }
    if (state.maxDiscountAmount !== null) {
      errors.push({ field: 'maxDiscountAmount', rule: 'free_delivery_cap_not_allowed' });
    }
  }
  if (state.maxDiscountAmount !== null && moneyToPaisa(state.maxDiscountAmount) <= 0n) {
    errors.push({ field: 'maxDiscountAmount', rule: 'must_be_above_zero' });
  }
  if (state.endsAt.getTime() <= state.startsAt.getTime()) {
    errors.push({ field: 'endsAt', rule: 'ends_must_be_after_starts' });
  }
  if (
    state.usageLimitTotal !== null &&
    state.usageLimitPerUser !== null &&
    state.usageLimitPerUser > state.usageLimitTotal
  ) {
    errors.push({ field: 'usageLimitPerUser', rule: 'per_user_exceeds_total' });
  }
  if (state.usageLimitTotal !== null && state.usageLimitTotal < usedCount) {
    errors.push({ field: 'usageLimitTotal', rule: 'total_below_used_count' });
  }
  if (scope === 'store' && state.fundedBy !== 'store') {
    errors.push({ field: 'fundedBy', rule: 'store_offer_must_be_store_funded' });
  }

  const kinds = new Set(state.targets.map((target) => target.type));
  if (kinds.size > 1) errors.push({ field: 'targets', rule: 'targets_mixed_types' });
  const seen = new Set<string>();
  for (const target of state.targets) {
    const key = `${target.type}:${target.id}`;
    if (seen.has(key)) {
      errors.push({ field: 'targets', rule: 'duplicate_target' });
      break;
    }
    seen.add(key);
  }
  return errors;
}

/** Canonical target list for comparison: sorted `type:id` strings. */
function targetKeys(targets: readonly OfferTargetRef[]): string {
  return targets
    .map((target) => `${target.type}:${target.id}`)
    .sort()
    .join(',');
}

/**
 * Fields whose change is material (re-pending) and, separately,
 * whether anything at all changed. Decimal fields compare by
 * value (`"10.0"` is `"10.00"`), timestamps by instant, targets
 * as a set — a PATCH restating the current state is a no-op and
 * neither re-pends nor audits.
 */
export function changedOfferFields(
  before: OfferRuleState,
  after: OfferRuleState,
): { changed: string[]; material: string[] } {
  const changed: string[] = [];
  const material: string[] = [];
  const check = (field: string, differs: boolean, isMaterial = true): void => {
    if (!differs) return;
    changed.push(field);
    if (isMaterial) material.push(field);
  };
  const moneyDiffers = (a: string | null, b: string | null): boolean =>
    a === null || b === null ? a !== b : moneyToPaisa(a) !== moneyToPaisa(b);

  check('code', before.code !== after.code);
  check('titleEn', before.titleEn !== after.titleEn);
  check('titleNe', before.titleNe !== after.titleNe);
  check('descriptionEn', before.descriptionEn !== after.descriptionEn);
  check('descriptionNe', before.descriptionNe !== after.descriptionNe);
  check('discountType', before.discountType !== after.discountType);
  check('discountValue', moneyDiffers(before.discountValue, after.discountValue));
  check('maxDiscountAmount', moneyDiffers(before.maxDiscountAmount, after.maxDiscountAmount));
  check('minOrderAmount', moneyDiffers(before.minOrderAmount, after.minOrderAmount));
  check('startsAt', before.startsAt.getTime() !== after.startsAt.getTime());
  check('endsAt', before.endsAt.getTime() !== after.endsAt.getTime());
  check('usageLimitTotal', before.usageLimitTotal !== after.usageLimitTotal);
  check('usageLimitPerUser', before.usageLimitPerUser !== after.usageLimitPerUser);
  check('firstOrderOnly', before.firstOrderOnly !== after.firstOrderOnly);
  check('isActive', before.isActive !== after.isActive, false);
  check('fundedBy', before.fundedBy !== after.fundedBy);
  check('targets', targetKeys(before.targets) !== targetKeys(after.targets));
  return { changed, material };
}

/** Admin decision state machine for store offers (T4.06). */
export const OFFER_TRANSITIONS = {
  approve: { from: ['pending', 'rejected'] as readonly ApprovalStatus[], to: 'approved' as const },
  reject: { from: ['pending', 'approved'] as readonly ApprovalStatus[], to: 'rejected' as const },
} as const;

export type OfferDecisionAction = keyof typeof OFFER_TRANSITIONS;

export function canDecide(action: OfferDecisionAction, from: ApprovalStatus): boolean {
  return OFFER_TRANSITIONS[action].from.includes(from);
}

/**
 * Whether the DB audit trigger (`trg_audit_offers_u`) will write
 * an `offers.update` row for this change: it fires when approval,
 * is_active, discount_value, ends_at or usage_limit_total
 * changes. The API writes `offer.update` only for what the
 * trigger cannot capture — a change touching none of those, or
 * a targets change (no trigger watches `offer_targets`) —
 * roadmap §3 rule 8: do not double-write.
 */
export function triggerAuditsUpdate(
  before: OfferRuleState & { approval: ApprovalStatus },
  after: OfferRuleState & { approval: ApprovalStatus },
): boolean {
  return (
    before.approval !== after.approval ||
    before.isActive !== after.isActive ||
    moneyToPaisa(before.discountValue) !== moneyToPaisa(after.discountValue) ||
    before.endsAt.getTime() !== after.endsAt.getTime() ||
    before.usageLimitTotal !== after.usageLimitTotal
  );
}
