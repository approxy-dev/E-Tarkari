/**
 * Delivery execution policy (T6.06), recorded in
 * `docs/phase6-notes.md` §6.
 *
 * The database owns the walk and its effects —
 * `enforce_order_transition` judges rider_assigned -> picked_up
 * -> delivered, the drop back to ready_for_pickup and the
 * failed-delivery cancel from picked_up, refuses delivery
 * before `delivery_verified_at`, and `order_status_effects`
 * writes the earning, the paid COD payment, the prepaid refund
 * and the rider-free flip. What lives here is only the policy
 * the schema cannot know: when the customer phone unmasks, how
 * many wrong codes lock verification, and which states each
 * rider verb may act from.
 */

/**
 * Wrong delivery codes that lock verification for an order's
 * life (the counter is `orders.delivery_code_attempts`, 0013).
 *
 * The code is 4 digits — 10,000 values (phase4-notes §7.2) —
 * and the rider at the door is the one guessing surface: the
 * order must be theirs and picked up before a code is judged
 * at all. Ten wrong tries is generous for a customer reading
 * four digits aloud (a typo, a transposition, a re-read) and
 * bounds a guessing rider to a 0.1% success chance per order,
 * on top of the per-order rate bucket that slows the tries
 * (5 per 15 minutes) and the audit row each failure leaves.
 * Past the bound even the correct code is refused
 * (`DELIVERY_CODE_LOCKED`): the exit is the failed-delivery
 * report + admin/store confirm, where a human decides — there
 * is deliberately no unlock verb a guessed session could call.
 */
export const MAX_DELIVERY_CODE_ATTEMPTS = 10;

/** Whether verification is locked: the attempt bound is spent. */
export function isDeliveryCodeLocked(attempts: number): boolean {
  return attempts >= MAX_DELIVERY_CODE_ATTEMPTS;
}

/**
 * The customer phone unmasks at pickup, not at assignment
 * (roadmap policy): before pickup the rider needs the store,
 * and a masked number (`+977********678`) is enough to confirm
 * they hold the right order; the full number is for the
 * doorstep call once the goods are in hand. `picked_up` is the
 * only active state past that line — delivered/cancelled
 * orders leave the current-order read entirely.
 */
export function isCustomerPhoneMasked(orderStatus: string): boolean {
  return orderStatus !== 'picked_up';
}

/**
 * The recipient's first name: the first whitespace-separated
 * token of the delivery snapshot's recipient name. The rider
 * greets a person, not a full legal name; the rest stays
 * private. A blank snapshot (should not exist — the column is
 * NOT NULL and placement validates) answers empty rather than
 * inventing a name.
 */
export function customerFirstName(recipientName: string): string {
  return recipientName.trim().split(/\s+/)[0] ?? '';
}

/**
 * Cash to collect at the door, as a decimal string: the order
 * total for COD (the DB records exactly that as the paid COD
 * payment at delivery), `"0.00"` for prepaid — the client
 * renders this field, never derives it from the method.
 */
export function codAmountToCollect(paymentMethod: string, orderTotal: string): string {
  return paymentMethod === 'cod' ? orderTotal : '0.00';
}
