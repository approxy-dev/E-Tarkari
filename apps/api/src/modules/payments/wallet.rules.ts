import { moneyToPaisa } from '../products/variant-rules.js';

/**
 * Wallet top-up bounds (T5.04), decided where the roadmap was
 * silent and recorded in `docs/phase5-notes.md` §4: NPR 10
 * minimum (below that a provider fee and a ledger row cost more
 * than the credit is worth, and dust top-ups are a probing
 * shape), NPR 100,000 maximum per initiation (a sane single-
 * transaction ceiling for a grocery wallet; a customer who
 * wants more tops up again, each attempt separately audited
 * and separately verified by its callback). The bounds are
 * policy, not schema: the wire shape accepts any money string
 * and the service refuses outside the bounds with a field rule
 * naming which bound, so the client can render the limit
 * instead of a generic shape error.
 */

export const TOPUP_MIN_PAISA = 1_000n; // NPR 10.00
export const TOPUP_MAX_PAISA = 10_000_000n; // NPR 100,000.00

export const TOPUP_MIN_AMOUNT = '10.00';
export const TOPUP_MAX_AMOUNT = '100000.00';

/** Which bound a top-up amount breaks, or null when it is inside both. */
export function topupAmountVerdict(
  amount: string,
): 'topup_amount_below_min' | 'topup_amount_above_max' | null {
  const paisa = moneyToPaisa(amount);
  if (paisa < TOPUP_MIN_PAISA) return 'topup_amount_below_min';
  if (paisa > TOPUP_MAX_PAISA) return 'topup_amount_above_max';
  return null;
}
