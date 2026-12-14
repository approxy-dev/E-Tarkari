import type { ApiSchema } from '@etarkari/shared/api-types';
import {
  ORDER_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  PRODUCT_UNITS,
  RESOLUTION_TYPES,
  RETURN_REASONS,
  RETURN_STATUSES,
  type OrderStatus,
  type PaymentMethod,
  type PaymentStatus,
  type ProductUnit,
  type ResolutionType,
  type ReturnReason,
  type ReturnStatus,
} from '@etarkari/shared/enums';
import type { StoreMembershipRole } from './nav';
import { normalizeQuantityInput, quantityToMilli } from './catalog';

/**
 * Order operations + returns review logic (T9.04): the pure half of the
 * live queue, the order detail/weighing bench and the returns queue,
 * kept out of the components so it is unit-tested without a DOM.
 *
 * Decisions recorded in phase9-notes §4, in short:
 *   - the API (T4.09) is the authority: accept/reject are pending-only,
 *     preparing is accepted-only, ready is preparing-only and every line
 *     must be weighed first; there is no store cancel after acceptance
 *     (reject-with-reason is the store's exit, then the customer's
 *     cancel or a support path);
 *   - any store member operates (accept/preparing/weigh/ready, return
 *     schedule-pickup/receive); reject and return approve/reject/complete
 *     are owner/manager decisions — plain staff get 403, mirrored here;
 *   - weighing tolerance: COD allows the `weight_tolerance_pct` platform
 *     setting (seeded 5%), prepaid allows no excess. The setting is not
 *     published to store clients, so the UI pre-validates against the
 *     seeded 5% as a hint and the server's refusal stays authoritative;
 *   - quantities are decimal strings compared in BigInt milli-units,
 *     exactly like the API's `exceedsWeighingTolerance`, never floats;
 *   - the order-item snapshot carries no variant `baseQty`, so the
 *     base-unit equivalent shown beside the sold unit is the exact unit
 *     conversion (kg↔g, dozen↔piece, litre→ml), not stock arithmetic.
 */

export type StoreOrderSummary = ApiSchema<'StoreOrderSummary'>;
export type StoreOrderDetail = ApiSchema<'StoreOrderDetail'>;
export type OrderDetailItem = ApiSchema<'OrderDetailItem'>;
export type ReturnSummary = ApiSchema<'ReturnSummary'>;
export type ReturnDetail = ApiSchema<'ReturnDetail'>;

export {
  ORDER_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  PRODUCT_UNITS,
  RESOLUTION_TYPES,
  RETURN_REASONS,
  RETURN_STATUSES,
};
export type {
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  ProductUnit,
  ResolutionType,
  ReturnReason,
  ReturnStatus,
};

// ---- permissions (mirror the API; hiding is UX, the API re-checks) ----

/** Any member of the store works the packing bench (T4.09). */
export function canOperateOrders(membership: StoreMembershipRole | null): boolean {
  return membership === 'owner' || membership === 'manager' || membership === 'staff';
}

/** Rejecting an order / deciding a return is owner/manager (T4.09/T5.06). */
export function canDecideOrders(membership: StoreMembershipRole | null): boolean {
  return membership === 'owner' || membership === 'manager';
}

// ---- queue grouping -----------------------------------------------------

export const QUEUE_GROUPS = [
  'pending',
  'accepted',
  'preparing',
  'ready_for_pickup',
  'rider_assigned',
  'picked_up',
  'delivered',
  'cancelled',
  'rejected',
] as const satisfies readonly OrderStatus[];

/** Statuses still needing store/rider attention (poll + badge scope). */
export const ACTIVE_ORDER_STATUSES: readonly OrderStatus[] = [
  'pending',
  'accepted',
  'preparing',
  'ready_for_pickup',
  'rider_assigned',
  'picked_up',
];

export interface QueueGroup {
  status: OrderStatus;
  orders: StoreOrderSummary[];
}

/** Groups a queue page by status in bench order, preserving API order. */
export function groupQueue(orders: readonly StoreOrderSummary[]): QueueGroup[] {
  return QUEUE_GROUPS.map((status) => ({
    status,
    orders: orders.filter((order) => order.status === status),
  })).filter((group) => group.orders.length > 0);
}

export function pendingOrders(orders: readonly StoreOrderSummary[]): StoreOrderSummary[] {
  return orders.filter((order) => order.status === 'pending');
}

/**
 * New-pending detection for the sound/badge/announcement: ids present
 * now that were absent at the previous poll. A null previous set is
 * the first load (or a store switch) — existing pending orders are
 * the baseline, never announced as new.
 */
export function newPendingIds(
  previous: ReadonlySet<string> | null,
  orders: readonly StoreOrderSummary[],
): string[] {
  if (previous === null) return [];
  return pendingOrders(orders)
    .map((order) => order.id)
    .filter((id) => !previous.has(id));
}

export function pendingIdSet(orders: readonly StoreOrderSummary[]): Set<string> {
  return new Set(pendingOrders(orders).map((order) => order.id));
}

/**
 * Document title with the pending badge (T9.09 extraction): `(3)
 * E-Tarkari Console` while orders wait, the bare title otherwise.
 * The count is text, never colour alone, and a stale `(n)` prefix
 * from a previous title is stripped before re-prefixing.
 */
export function pendingDocumentTitle(baseTitle: string, pendingCount: number): string {
  const base = baseTitle.replace(/^\(\d+\)\s*/, '');
  return pendingCount > 0 ? `(${pendingCount}) ${base}` : base;
}

/** Terminal statuses: detail polling stops, no store action remains. */
export function isTerminalOrderStatus(status: OrderStatus): boolean {
  return status === 'delivered' || status === 'cancelled' || status === 'rejected';
}

// ---- polling ------------------------------------------------------------

/** Queue/detail poll cadence (ADR 0022 suggests 10–15 s; store queue has no ETag yet). */
export const ORDER_POLL_INTERVAL_MS = 12_000;
/** Nav badge poll cadence — slower, it runs on every console page. */
export const PENDING_BADGE_POLL_INTERVAL_MS = 20_000;

export function shouldPoll(visibilityState: string): boolean {
  return visibilityState !== 'hidden';
}

/** localStorage key for the new-order sound preference (real Next app). */
export const ORDER_SOUND_STORAGE_KEY = 'et-console-order-sound';
export const ORDER_SOUND_EVENT = 'et-console-order-sound-change';

/** Sound defaults on; only an explicit stored 'off' mutes it. */
export function soundEnabledFromStored(raw: string | null): boolean {
  return raw !== 'off';
}

// ---- order actions --------------------------------------------------------

export type StoreOrderAction = 'accept' | 'reject' | 'preparing' | 'ready';

const ACTION_FROM: Record<StoreOrderAction, OrderStatus> = {
  accept: 'pending',
  reject: 'pending',
  preparing: 'accepted',
  ready: 'preparing',
};

/** Actions the API would accept from this status (before permission). */
export function actionsForStatus(status: OrderStatus): StoreOrderAction[] {
  return (Object.keys(ACTION_FROM) as StoreOrderAction[]).filter(
    (action) => ACTION_FROM[action] === status,
  );
}

export function canPerformAction(
  action: StoreOrderAction,
  status: OrderStatus,
  membership: StoreMembershipRole | null,
): boolean {
  if (ACTION_FROM[action] !== status) return false;
  return action === 'reject' ? canDecideOrders(membership) : canOperateOrders(membership);
}

/** Every line weighed (quantityFulfilled set, "0" counts) before ready. */
export function allItemsWeighed(items: readonly OrderDetailItem[]): boolean {
  return items.every((item) => item.quantityFulfilled !== null);
}

export function unweighedCount(items: readonly OrderDetailItem[]): number {
  return items.filter((item) => item.quantityFulfilled === null).length;
}

/**
 * Keyboard weighing flow (T9.09 extraction): after saving a line,
 * focus advances to the next unweighed line, wrapping to the top;
 * when every line is weighed it returns to the first line so Enter
 * can re-check, and an unknown starting id scans from the top.
 */
export function nextUnweighedItemId(
  items: readonly OrderDetailItem[],
  afterItemId: string,
): string | null {
  if (items.length === 0) return null;
  const start = items.findIndex((item) => item.id === afterItemId);
  const ordered = [...items.slice(start + 1), ...items.slice(0, start + 1)];
  const next = ordered.find((item) => item.quantityFulfilled === null) ?? ordered[0];
  return next?.id ?? null;
}

// ---- weighing -------------------------------------------------------------

/**
 * Assumed COD tolerance for the client-side hint: the seeded
 * `weight_tolerance_pct` (5). Not published to store clients, so this
 * only pre-validates; a server refusal is shown verbatim (localised).
 */
export const ASSUMED_COD_TOLERANCE_PCT = 5;

/** Prepaid allows no excess at all; COD allows the tolerance (T4.09). */
export function tolerancePctFor(paymentMethod: PaymentMethod): number {
  return paymentMethod === 'cod' ? ASSUMED_COD_TOLERANCE_PCT : 0;
}

/** Mirror of the API's exact BigInt comparison (store-orders.rules). */
export function exceedsWeighingTolerance(
  fulfilledMilli: bigint,
  orderedMilli: bigint,
  tolerancePct: number,
): boolean {
  const toleranceMilli = BigInt(Math.round(tolerancePct * 1000));
  return fulfilledMilli * 100_000n > orderedMilli * (100_000n + toleranceMilli);
}

/** Largest fulfilled milli-quantity inside tolerance (floor). */
export function maxFulfilledMilli(orderedMilli: bigint, tolerancePct: number): bigint {
  const toleranceMilli = BigInt(Math.round(tolerancePct * 1000));
  return (orderedMilli * (100_000n + toleranceMilli)) / 100_000n;
}

/** Milli-units → canonical 3dp decimal string. */
export function milliToQuantity(milli: bigint): string {
  const negative = milli < 0n;
  const abs = negative ? -milli : milli;
  const whole = abs / 1000n;
  const fraction = (abs % 1000n).toString().padStart(3, '0');
  return `${negative ? '-' : ''}${whole.toString()}.${fraction}`;
}

/** Largest packable quantity as a canonical string, for tolerance hints. */
export function maxFulfilledQuantity(
  orderedQuantity: string,
  paymentMethod: PaymentMethod,
): string {
  return milliToQuantity(
    maxFulfilledMilli(quantityToMilli(orderedQuantity), tolerancePctFor(paymentMethod)),
  );
}

export type WeighValidation =
  | { ok: true; quantityFulfilled: string }
  | { ok: false; error: 'required' | 'invalid' | 'overTolerance'; maxQuantity: string };

/**
 * Validates one weighing input against the ordered quantity and the
 * payment method's tolerance. Under-weighing (including "0" for a line
 * that could not be packed) is always allowed; over-tolerance is
 * blocked here with the maximum, and again by the server.
 */
export function validateWeighInput(
  raw: string,
  orderedQuantity: string,
  paymentMethod: PaymentMethod,
): WeighValidation {
  const orderedMilli = quantityToMilli(orderedQuantity);
  const tolerancePct = tolerancePctFor(paymentMethod);
  const maxQuantity = milliToQuantity(maxFulfilledMilli(orderedMilli, tolerancePct));
  if (raw.trim() === '') return { ok: false, error: 'required', maxQuantity };
  // Order quantities are NUMERIC(10,3) in sold units.
  const normalized = normalizeQuantityInput(raw, 7);
  if (normalized === null) return { ok: false, error: 'invalid', maxQuantity };
  if (exceedsWeighingTolerance(quantityToMilli(normalized), orderedMilli, tolerancePct)) {
    return { ok: false, error: 'overTolerance', maxQuantity };
  }
  return { ok: true, quantityFulfilled: normalized };
}

/**
 * Exact base-unit equivalent of a sold-unit quantity, or null when the
 * unit has no smaller/larger base (bunch, pack). String/BigInt
 * arithmetic only; the result is trimmed for display by the caller.
 * `unit` is an i18n suffix under `console.orders.units` (`ml` included).
 */
export function baseUnitEquivalent(
  quantity: string,
  unit: ProductUnit,
): { quantity: string; unit: ProductUnit | 'ml' } | null {
  const milli = quantityToMilli(quantity);
  switch (unit) {
    case 'kg':
      return { quantity: milliToQuantity(milli * 1000n), unit: 'g' };
    case 'g':
      // milli-g → kg at 6dp would exceed the 3dp shape; render via scaling.
      return { quantity: scaledDecimal(milli, 1_000_000n), unit: 'kg' };
    case 'dozen':
      return { quantity: milliToQuantity(milli * 12n), unit: 'piece' };
    case 'piece':
      return { quantity: scaledDecimal(milli, 12_000n), unit: 'dozen' };
    case 'litre':
      return { quantity: milliToQuantity(milli * 1000n), unit: 'ml' };
    case 'bunch':
    case 'pack':
      return null;
  }
}

/** milli / divisor as a trimmed decimal string (exact when it terminates ≤6dp). */
function scaledDecimal(milli: bigint, divisor: bigint): string {
  const scaled = (milli * 1_000_000n) / divisor; // micro-units, floored
  const whole = scaled / 1_000_000n;
  const fraction = (scaled % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  return fraction === '' ? whole.toString() : `${whole.toString()}.${fraction}`;
}

// ---- reasons / notes -------------------------------------------------------

export const MAX_REASON_LENGTH = 500;

export type ReasonValidation =
  { ok: true; reason: string } | { ok: false; error: 'required' | 'tooLong' };

/** Reject/cancel reason: required, trimmed, ≤500 (API schema mirror). */
export function validateReason(raw: string): ReasonValidation {
  const reason = raw.trim();
  if (reason === '') return { ok: false, error: 'required' };
  if (reason.length > MAX_REASON_LENGTH) return { ok: false, error: 'tooLong' };
  return { ok: true, reason };
}

/** Optional approval note: blank means omit; ≤500 when present. */
export function validateOptionalNote(
  raw: string,
): { ok: true; note: string | undefined } | { ok: false; error: 'tooLong' } {
  const note = raw.trim();
  if (note.length > MAX_REASON_LENGTH) return { ok: false, error: 'tooLong' };
  return { ok: true, note: note === '' ? undefined : note };
}

// ---- returns ---------------------------------------------------------------

export type StoreReturnAction = 'approve' | 'reject' | 'schedule-pickup' | 'receive' | 'complete';

const RETURN_ACTION_FROM: Record<StoreReturnAction, readonly ReturnStatus[]> = {
  approve: ['requested'],
  reject: ['requested', 'approved', 'pickup_scheduled'],
  'schedule-pickup': ['approved'],
  receive: ['approved', 'pickup_scheduled'],
  complete: ['approved', 'pickup_scheduled', 'received'],
};

export function returnActionsForStatus(status: ReturnStatus): StoreReturnAction[] {
  return (Object.keys(RETURN_ACTION_FROM) as StoreReturnAction[]).filter((action) =>
    RETURN_ACTION_FROM[action].includes(status),
  );
}

/** Schedule-pickup/receive are bench work; approve/reject/complete decide money. */
export function canPerformReturnAction(
  action: StoreReturnAction,
  status: ReturnStatus,
  membership: StoreMembershipRole | null,
): boolean {
  if (!RETURN_ACTION_FROM[action].includes(status)) return false;
  return action === 'schedule-pickup' || action === 'receive'
    ? canOperateOrders(membership)
    : canDecideOrders(membership);
}
