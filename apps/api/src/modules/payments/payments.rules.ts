/**
 * Pure payment-initiation decisions (T5.02): which order states may
 * be paid, and why not when they may not. The service supplies the
 * locked order row and the already-paid sum; this file judges.
 * Recorded in `docs/phase5-notes.md` §2.
 */

/** A method initiation can be asked for — the full enum, `cod` included so it can be refused with guidance. */
export type InitiationMethod = 'cod' | 'esewa' | 'khalti' | 'wallet';

/** The provider methods: initiation goes through the provider port (disabled without credentials). */
export function isOnlineMethod(method: InitiationMethod): method is 'esewa' | 'khalti' {
  return method === 'esewa' || method === 'khalti';
}

/**
 * The order statuses that may still be paid: every non-terminal
 * one. A COD customer may switch to wallet/online at any point
 * before delivery — at the doorstep instead of cash included — and
 * the amount is the current total, so a weighed total is charged
 * as weighed. `delivered` is terminal for initiation: a delivered
 * COD order is already `paid` by the DB (cash at the door), and a
 * delivered order still owing money is a collections problem, not
 * a checkout. `cancelled`/`rejected` owe nothing.
 */
export const PAYABLE_ORDER_STATUSES = [
  'pending',
  'accepted',
  'preparing',
  'ready_for_pickup',
  'rider_assigned',
  'picked_up',
] as const;

/** Why an initiation is refused, carried in the `ORDER_NOT_PAYABLE` params as `reason`. */
export type NotPayableReason =
  | 'cod_needs_no_initiation'
  | 'order_terminal'
  | 'already_paid'
  | 'already_refunded'
  | 'nothing_to_pay'
  | 'partially_paid';

/** The locked facts the judgement needs. Money in paisa, never floats. */
export interface PayableOrderFacts {
  status: string;
  paymentStatus: string;
  totalPaisa: bigint;
  /** Sum of `paid`/`partially_refunded` payments already against the order. */
  paidPaisa: bigint;
}

/**
 * The refusal reason for initiating `method` against this order,
 * or null when it may proceed. Order matters only for which
 * guidance the client gets:
 *
 *   1. `cod` first — cash needs no initiation whatever the order's
 *      state, and the guidance ("pay at the door, or choose
 *      wallet/online") is the useful answer.
 *   2. Terminal order — cancelled/rejected owe nothing, delivered
 *      is settled or a collections case.
 *   3. `payment_status` must be `pending`/`failed` (the roadmap's
 *      rule): `paid` is done, a refunded state means money already
 *      flowed and came back.
 *   4. A zero total has nothing to charge (`payments.amount > 0`
 *      would refuse the row anyway).
 *   5. Money already paid against a still-`pending` order (the
 *      total rose after payment, or a partial capture) is refused
 *      rather than charged the full total again — split/top-up
 *      payments are out of scope, and double-charging is the one
 *      outcome initiation must never produce.
 */
export function notPayableReason(
  order: PayableOrderFacts,
  method: InitiationMethod,
): NotPayableReason | null {
  if (method === 'cod') return 'cod_needs_no_initiation';
  if (!(PAYABLE_ORDER_STATUSES as readonly string[]).includes(order.status)) {
    return 'order_terminal';
  }
  if (order.paymentStatus === 'paid') return 'already_paid';
  if (order.paymentStatus !== 'pending' && order.paymentStatus !== 'failed') {
    return 'already_refunded';
  }
  if (order.totalPaisa <= 0n) return 'nothing_to_pay';
  if (order.paidPaisa > 0n) return 'partially_paid';
  return null;
}
