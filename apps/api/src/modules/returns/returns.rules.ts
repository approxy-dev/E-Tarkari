import type { ResolutionType, ReturnStatus } from '@etarkari/shared/enums';
import { Errors } from '../../common/errors/app-error.js';
import { decodeCursor, type CursorPayload } from '../../common/pagination/pagination.js';
import { formatPaisa } from '../cart/cart.rules.js';
import { moneyToPaisa, quantityToMilli } from '../products/variant-rules.js';

/**
 * Pure return decisions (T5.06), recorded in
 * `docs/phase5-notes.md` §6: the claimed-amount arithmetic, the
 * status walk, who may decide, and the list cursor. The DB guard
 * (`guard_return_item`) remains the authority on window/quantity/
 * eligibility — this module is the API's param-carrying judgement
 * in front of it, exactly as the store-order rules front the order
 * state machine.
 */

/**
 * The claimed share of one line, in paisa.
 *
 * `line_total` is already net of the line-level sale discount, so
 * the only allocation left is the order-level coupon
 * (`discount_total`): it is spread across lines pro-rata by
 * `line_total`, i.e. a line's effective value is
 * `line_total × (subtotal − discount_total) / subtotal`, and the
 * claim takes `claimed / fulfilled` of that. Delivery fee,
 * delivery discount, tax and packaging are not refunded — the
 * delivery happened; this settles goods. (A replacement claim
 * reports the same figure as the value replaced, but settles in
 * goods, not money.)
 *
 * One rational, floored once at the end, in BigInt paisa/milli —
 * no float near money. Flooring (never half-up) is deliberate:
 * cumulative partial claims against one line can then never sum
 * past the line's effective value, so the refund cap
 * (`guard_refund_amount`) is not tripped by a rounding paisa at
 * completion time. The customer loses at most one paisa per
 * claim, never gains one the cap would refuse.
 *
 * Zero when the line or subtotal is zero (a free line claims
 * nothing) or nothing was fulfilled.
 */
export function claimedSharePaisa(input: {
  lineTotal: string;
  subtotal: string;
  discountTotal: string;
  claimedQuantity: string;
  fulfilledQuantity: string;
}): bigint {
  const line = moneyToPaisa(input.lineTotal);
  const subtotal = moneyToPaisa(input.subtotal);
  const discount = moneyToPaisa(input.discountTotal);
  const claimed = quantityToMilli(input.claimedQuantity);
  const fulfilled = quantityToMilli(input.fulfilledQuantity);
  if (line <= 0n || subtotal <= 0n || claimed <= 0n || fulfilled <= 0n) return 0n;
  const goodsPaid = subtotal > discount ? subtotal - discount : 0n;
  return (line * goodsPaid * claimed) / (subtotal * fulfilled);
}

/** One line's claimed share as the wire money string. */
export function claimedShareAmount(input: Parameters<typeof claimedSharePaisa>[0]): string {
  return formatPaisa(claimedSharePaisa(input));
}

/** The store/admin operations on a return, one transition each. */
export const RETURN_ACTIONS = [
  'approve',
  'reject',
  'schedule-pickup',
  'receive',
  'complete',
] as const;
export type ReturnAction = (typeof RETURN_ACTIONS)[number];

/**
 * The status walk (phase5-notes §6):
 *
 *   requested ──approve──▶ approved ──schedule-pickup──▶ pickup_scheduled
 *       │                     │                              │
 *       └──reject──▶ rejected ├──receive──▶ received ◀──receive┘
 *                             │                │
 *                             └──complete──────┴──▶ completed
 *   reject also from approved/pickup_scheduled (revoking an
 *   approval before goods are in hand); never from received —
 *   goods in hand must settle — and never from a terminal state.
 *
 * Pickup/receive are optional tracking steps: spoiled produce is
 * often verified by photo and never physically returned, so
 * `complete` settles from any approved state. Completion is the
 * money/goods decision; there is no repeat and no replay — a
 * second complete conflicts, because the refund row or
 * replacement order it wrote is the answer a retry must read.
 */
export const RETURN_TRANSITIONS: Readonly<
  Record<ReturnAction, { from: readonly ReturnStatus[]; to: ReturnStatus }>
> = {
  approve: { from: ['requested'], to: 'approved' },
  reject: { from: ['requested', 'approved', 'pickup_scheduled'], to: 'rejected' },
  'schedule-pickup': { from: ['approved'], to: 'pickup_scheduled' },
  receive: { from: ['approved', 'pickup_scheduled'], to: 'received' },
  complete: { from: ['approved', 'pickup_scheduled', 'received'], to: 'completed' },
};

export function canReturnTransition(action: ReturnAction, status: string): boolean {
  return (RETURN_TRANSITIONS[action].from as readonly string[]).includes(status);
}

/**
 * Who may do what at the store (the T4.09 split): admin, owner
 * and manager decide everything; plain staff read the queue and
 * work the physical walk (schedule-pickup, receive) but get 403
 * on approve/reject/complete — refusing or settling a claim is a
 * money decision, like rejecting an order. Anyone else — and a
 * missing/deleted store, admin included — is the ownership 404.
 */
export type ReturnAccess = 'read' | 'operate' | 'decide';

export interface ReturnActor {
  isAdmin: boolean;
  isOwner: boolean;
  staffRole: 'manager' | 'staff' | null;
}

/** `allow`, the plain-staff 403, or the cross-store 404. */
export function returnAccessDecision(
  actor: ReturnActor,
  access: ReturnAccess,
): 'allow' | 'forbidden' | 'not_found' {
  if (actor.isAdmin || actor.isOwner || actor.staffRole === 'manager') return 'allow';
  if (actor.staffRole === 'staff') return access === 'decide' ? 'forbidden' : 'allow';
  return 'not_found';
}

/** The access an action needs: the physical walk is staff work, the rest decides money. */
export function returnActionAccess(action: ReturnAction): ReturnAccess {
  return action === 'schedule-pickup' || action === 'receive' ? 'operate' : 'decide';
}

/**
 * Whether the item's frozen policy admits the resolution: money
 * back (`refund`/`store_credit`) needs `is_refundable`, goods
 * back (`replacement`) needs `is_returnable`. The DB guard only
 * refuses an item that is neither; the API is stricter because
 * the two flags are different promises the store made at sale
 * time, and honouring the wrong one either refunds a
 * return-only item or ships a replacement for a refund-only one.
 */
export function resolutionAdmitted(
  resolution: ResolutionType,
  item: { is_returnable: boolean; is_refundable: boolean },
): boolean {
  return resolution === 'replacement' ? item.is_returnable : item.is_refundable;
}

/**
 * The list cursor: (`createdAt`, `id`), microsecond timestamp —
 * the refunds pattern. The customer list walks it newest-first,
 * the store queue oldest-first; the payload shape is the same.
 */
export interface ReturnsCursor {
  /** `return_requests.created_at`, microseconds, UTC — as the repository formats it. */
  c: string;
  id: string;
}

const CURSOR_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function decodeReturnsCursor(raw: string): ReturnsCursor {
  const cursor = decodeCursor<ReturnsCursor & CursorPayload>(raw, { c: 'string', id: 'string' });
  if (!CURSOR_TIMESTAMP.test(cursor.c) || !UUID_SHAPE.test(cursor.id)) {
    throw Errors.validation([{ field: 'cursor', rule: 'cursor_invalid' }]);
  }
  return cursor;
}

/** Whether a path segment can be a return/order/store id at all; anything else is the 404. */
export function isReturnIdShape(segment: string): boolean {
  return UUID_SHAPE.test(segment);
}
