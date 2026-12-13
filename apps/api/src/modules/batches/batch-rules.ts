import { DEFAULT_TIMEZONE, type ValidationFieldError } from '@etarkari/shared/constants';
import type { BatchStatus } from '@etarkari/shared/enums';
import { quantityToMilli } from '../products/variant-rules.js';

/**
 * Stock-batch rules (T3.09), as pure functions.
 *
 * A batch is receiving/expiry **visibility** for one product: how much
 * arrived, how much is believed left, what it cost per `baseUnit`,
 * when it was harvested and when it expires, and from whom. It is
 * deliberately **not** coupled to `inventory` in the pilot (gap G8):
 * creating, editing or expiring a batch never moves
 * `quantity_on_hand`, and sales never decrement `remaining_qty`
 * (order sale movements carry no `batch_id`). The console records a
 * restock movement for stock and a batch for expiry; the two are
 * reconciled by hand, with spoilage movements for write-offs. True
 * FEFO allocation is post-pilot (roadmap §13), so nothing here may
 * pretend the batch ledger is the stock ledger.
 *
 * Quantities are decimal strings in the product's `baseUnit`,
 * `NUMERIC(12,3)` (the inventory width — reuse
 * `STOCK_QUANTITY_STRING`); `costPrice` is a money string,
 * `NUMERIC(12,2)` per base unit (reuse `MONEY_STRING`). Comparisons
 * scale to `BigInt` milli-units; no float decides anything.
 *
 * Dates are calendar dates (`YYYY-MM-DD`), judged against the
 * Kathmandu day: a batch expiring "today" is sellable through today
 * and only becomes expired tomorrow — the expiry job flips
 * `expiry_date < today (Asia/Kathmandu)`, and the same boundary
 * decides the create/patch rule below.
 *
 * The semantic rules, checked on the **merged** state so a PATCH
 * touching one field cannot strand the row incoherent (the
 * variant-rules pattern). Each mirrors a DB CHECK where one exists —
 * the CHECK stays the race backstop, mapped to 422 — and extends it
 * where the schema is silent:
 *
 *   - `quantity > 0` (`stock_batches.quantity` CHECK) and
 *     `0 <= remainingQty <= quantity` (`chk_remaining_le_quantity`).
 *   - `expiryDate >= harvestDate` when both present
 *     (`chk_batch_dates`).
 *   - An `available` batch may not already be past expiry: creating
 *     (or patching into) that state is refused, because the batch
 *     would sit sellable-but-expired until the next daily job run.
 *     Recording an already-expired delivery is still possible —
 *     create it with `status: 'expired'` (or `discarded` via PATCH
 *     after), so the state on the row is the truth.
 *   - `available` requires `remainingQty > 0` and `depleted`
 *     requires `remainingQty = 0`: the status and the believed
 *     remainder must agree, or FEFO-style lists would offer an empty
 *     batch / hide a non-empty one. `expired`/`discarded` keep
 *     whatever remainder was left — that number is the waste record,
 *     it is not zeroed.
 *
 * Status transitions (`batch_status` is
 * `available|depleted|expired|discarded` — there is no `sold_out`;
 * selling through a batch is `depleted`):
 *
 *   - `available` → `depleted` | `expired` | `discarded`
 *   - `depleted` → `available` (correction; merged rules then demand
 *     a positive remainder) | `discarded`
 *   - `expired` → `available` (correction; merged rules then demand
 *     a non-past expiry) | `discarded`
 *   - `discarded` → terminal. No outgoing transition and no field
 *     edits: the row is the disposal record. DELETE is the discard
 *     verb (the table has no `deleted_at` and `order_items.batch_id`
 *     references it), idempotent like variant deactivation.
 *
 * Same-status PATCH is not a transition — it is a field edit, judged
 * by the merged rules alone (except on `discarded`, above).
 */

/** A calendar date on the wire: `YYYY-MM-DD`, nothing else. */
export const DATE_STRING = /^\d{4}-\d{2}-\d{2}$/;

/** Whether `value` is a real calendar date (`2026-02-30` is not). */
export function isCalendarDate(value: string): boolean {
  if (!DATE_STRING.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number) as [number, number, number];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

/**
 * The calendar date `now` falls on in Kathmandu, as `YYYY-MM-DD`.
 * Nepal is UTC+05:45, so the UTC date lags the local date for the
 * first 5¾ hours of every local day — exactly when the morning
 * delivery is being recorded. `en-CA` formats as `YYYY-MM-DD`, which
 * compares correctly as a string (the sms-budget pattern).
 */
export function kathmanduDate(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: DEFAULT_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** `date` plus `days` calendar days, both `YYYY-MM-DD`. Pure UTC math — no timezone to drift. */
export function addDays(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  return shifted.toISOString().slice(0, 10);
}

/** Legal status moves. Same-status is a field edit, not a move, and is handled separately. */
const TRANSITIONS: Record<BatchStatus, ReadonlySet<BatchStatus>> = {
  available: new Set(['depleted', 'expired', 'discarded']),
  depleted: new Set(['available', 'discarded']),
  expired: new Set(['available', 'discarded']),
  discarded: new Set(),
};

/** Whether `from → to` is a legal move (same-status counts as legal: it is an edit). */
export function isLegalTransition(from: BatchStatus, to: BatchStatus): boolean {
  return from === to || TRANSITIONS[from].has(to);
}

/** The merged batch state the rules judge. Decimals and dates are wire strings. */
export interface BatchRuleState {
  quantity: string;
  remainingQty: string;
  status: BatchStatus;
  harvestDate: string | null;
  expiryDate: string | null;
}

/**
 * Every rule the merged state breaks, as `{ field, rule }` pairs.
 * `today` is the Kathmandu calendar date the expiry boundary is
 * judged against. Empty means the batch may be written.
 */
export function batchRuleViolations(state: BatchRuleState, today: string): ValidationFieldError[] {
  const errors: ValidationFieldError[] = [];
  const quantity = quantityToMilli(state.quantity);
  const remaining = quantityToMilli(state.remainingQty);

  if (quantity <= 0n) errors.push({ field: 'quantity', rule: 'must_be_positive' });
  if (remaining > quantity) {
    errors.push({ field: 'remainingQty', rule: 'remaining_exceeds_quantity' });
  }
  if (
    state.harvestDate !== null &&
    state.expiryDate !== null &&
    state.expiryDate < state.harvestDate
  ) {
    errors.push({ field: 'expiryDate', rule: 'expiry_before_harvest' });
  }
  if (state.status === 'available') {
    if (remaining === 0n) {
      errors.push({ field: 'remainingQty', rule: 'remaining_must_be_positive_when_available' });
    }
    if (state.expiryDate !== null && state.expiryDate < today) {
      errors.push({ field: 'expiryDate', rule: 'expiry_in_past' });
    }
  }
  if (state.status === 'depleted' && remaining !== 0n) {
    errors.push({ field: 'remainingQty', rule: 'remaining_must_be_zero_when_depleted' });
  }
  return errors;
}
