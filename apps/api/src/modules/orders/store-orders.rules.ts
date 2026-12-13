import { Errors } from '../../common/errors/app-error.js';
import { decodeCursor, type CursorPayload } from '../../common/pagination/pagination.js';

/**
 * Pure store-order decisions (T4.09), recorded in
 * `docs/phase4-notes.md` §9: which transition each operation is,
 * who may perform it, the weighing-tolerance arithmetic, and the
 * queue cursor. The DB state machine (`enforce_order_transition`)
 * remains the authority — this table is the API's narrower,
 * param-carrying judgement in front of it, exactly as
 * `CUSTOMER_CANCELLABLE_STATUSES` is for cancel.
 */

/** The four status operations the store drives. */
export const STORE_ORDER_ACTIONS = ['accept', 'reject', 'preparing', 'ready'] as const;
export type StoreOrderAction = (typeof STORE_ORDER_ACTIONS)[number];

/**
 * Each operation is exactly one transition from exactly one
 * status — there is no skip and no repeat. A repeat (double-tap
 * accept, ready twice) is 409 `INVALID_ORDER_STATE` naming the
 * current status, the cancel pattern: the second call is not a
 * replayed 200, because a client unsure whether its call landed
 * reads the detail. `reject` is `pending`-only even though the
 * DB would also allow cancelling later states: once accepted,
 * the store's exit is the customer's cancel or a support path,
 * not a silent un-accept — the customer was told the order is
 * coming.
 */
export const STORE_ORDER_TRANSITIONS: Readonly<
  Record<StoreOrderAction, { from: string; to: string }>
> = {
  accept: { from: 'pending', to: 'accepted' },
  reject: { from: 'pending', to: 'rejected' },
  preparing: { from: 'accepted', to: 'preparing' },
  ready: { from: 'preparing', to: 'ready_for_pickup' },
};

export function canStoreTransition(action: StoreOrderAction, status: string): boolean {
  return STORE_ORDER_TRANSITIONS[action].from === status;
}

/**
 * Who may do what (phase4-notes §9.1). Orders are operations, not
 * configuration: the T3 pattern (plain staff read-only) governs
 * fees, hours, catalog and stock, where a wrong write reprices
 * the store. Accepting, preparing, weighing and marking ready
 * are the packing bench's work — the person holding the tomatoes
 * is plain staff, and gating them behind a manager would stall
 * every order on one account. So any staff of the store may
 * operate; **reject is the exception** — refusing revenue and
 * queueing a refund is a manager/owner/admin decision, like the
 * config writes. Admin and the owner may do everything.
 */
export type StoreOrderAccess = 'read' | 'operate' | 'reject';

export interface StoreOrderActor {
  isAdmin: boolean;
  isOwner: boolean;
  staffRole: 'manager' | 'staff' | null;
}

/** `allow`, the plain-staff 403, or the cross-store 404. */
export function storeOrderAccessDecision(
  actor: StoreOrderActor,
  access: StoreOrderAccess,
): 'allow' | 'forbidden' | 'not_found' {
  if (actor.isAdmin || actor.isOwner || actor.staffRole === 'manager') return 'allow';
  if (actor.staffRole === 'staff') return access === 'reject' ? 'forbidden' : 'allow';
  return 'not_found';
}

/**
 * The weighing tolerance, in exact integer arithmetic.
 * `fill_order_item` allows `quantity_fulfilled` up to
 * `quantity * (1 + tol/100)` where `tol` is the
 * `weight_tolerance_pct` platform setting (seeded 5) for COD and
 * **0 for prepaid** — a prepaid customer already paid for the
 * ordered quantity, so packing more would charge them for goods
 * they did not buy; a COD customer pays the adjusted total at
 * the door, so a slightly heavy bag is honest. Under-weighing
 * has no floor beyond zero: the total drops, and at `ready` the
 * DB queues the prepaid difference as a refund.
 *
 * Quantities arrive in milli-units, the tolerance in
 * milli-percent (`5` → `5000`), so the comparison
 * `fulfilled > ordered * (1 + tol/100)` is
 * `fulfilled * 100_000 > ordered * (100_000 + tolMilli)` with
 * no float anywhere near money.
 */
export function exceedsWeighingTolerance(
  fulfilledMilli: bigint,
  orderedMilli: bigint,
  tolerancePctMilli: bigint,
): boolean {
  return fulfilledMilli * 100_000n > orderedMilli * (100_000n + tolerancePctMilli);
}

/**
 * A platform-setting percent (`weight_tolerance_pct`) as
 * milli-percent. The setting is JSON the DB reads with
 * `setting_num(..., 5)`; the API mirrors that default and
 * refuses nonsense the same way COD's switch fails closed: a
 * malformed or negative value is the seeded 5, never a wider
 * tolerance invented by a typo. (If the row is edited
 * mid-transaction the DB trigger still decides; its prose maps
 * to the same code.)
 */
export function tolerancePctToMilli(value: unknown): bigint {
  const numeric =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : Number.NaN;
  if (!Number.isFinite(numeric) || numeric < 0) return 5_000n;
  return BigInt(Math.round(numeric * 1000));
}

/**
 * The queue cursor: (`pending` priority, `placedAt` asc, `id`
 * asc). Pending orders sort first because they await a decision
 * against the accept timeout (T4.10) while accepted/preparing
 * orders are already promised; within each band, oldest first —
 * the queue is worked front to back. The priority band rides
 * the cursor so a page boundary inside the pending band does
 * not restart into it. Microsecond timestamp, the favorites
 * pattern.
 */
export interface StoreOrdersCursor {
  /** 0 for the pending band, 1 for everything else. */
  p: number;
  /** `orders.placed_at`, microseconds, UTC — as the repository formats it. */
  t: string;
  id: string;
}

const CURSOR_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function decodeStoreOrdersCursor(raw: string): StoreOrdersCursor {
  const cursor = decodeCursor<StoreOrdersCursor & CursorPayload>(raw, {
    p: 'number',
    t: 'string',
    id: 'string',
  });
  if (
    (cursor.p !== 0 && cursor.p !== 1) ||
    !CURSOR_TIMESTAMP.test(cursor.t) ||
    !UUID_SHAPE.test(cursor.id)
  ) {
    throw Errors.validation([{ field: 'cursor', rule: 'cursor_invalid' }]);
  }
  return cursor;
}
