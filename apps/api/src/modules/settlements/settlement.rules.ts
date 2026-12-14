import type { SettlementStatus } from '@etarkari/shared/enums';

/**
 * Pure store-settlement decisions (T6.09), recorded in
 * `docs/phase6-notes.md` §9.
 *
 * The DB owns the atomic work — `fill_store_payout_item` copies
 * the order snapshot, `sync_store_payout_totals` derives the
 * header, the partial unique settles an order exactly once, the
 * 0015 guards keep paid/failed batches immutable and release a
 * failed batch's items. These rules are the API's judgement in
 * front of it, so the admin gets a code with the amounts that
 * decided it instead of trigger prose (the mapper rows are the
 * backstop). Money arithmetic is BigInt paisa throughout, reusing
 * the T6.08 signed parser/renderer in `riders/money.rules.ts`.
 */

/** Orders per batch: a settlement run, not an unbounded dump. */
export const MAX_SETTLEMENT_ORDERS = 200;

/** Period span cap, the payments-report bound (T5.09). */
export const MAX_SETTLEMENT_PERIOD_DAYS = 366;

/**
 * Inclusive day count of a `YYYY-MM-DD` period, or a non-positive
 * number when inverted. Both inputs are schema-validated calendar
 * dates; UTC arithmetic keeps DST out of a date-only question.
 */
export function settlementPeriodDays(periodStart: string, periodEnd: string): number {
  const start = Date.parse(`${periodStart}T00:00:00.000Z`);
  const end = Date.parse(`${periodEnd}T00:00:00.000Z`);
  return Math.round((end - start) / 86_400_000) + 1;
}

/** The batch facts a create is judged against, in paisa. */
export interface SettlementAmounts {
  /** Sum of the orders' snapshot gross. */
  grossPaisa: bigint;
  /** Sum of the orders' snapshot commission. */
  commissionPaisa: bigint;
  /** The refund deduction (explicit, or derived from processed refunds). */
  refundPaisa: bigint;
  /** The manual adjustment; signed. */
  adjustmentPaisa: bigint;
}

export type SettlementAmountRefusal =
  'refund_negative' | 'adjustment_exceeds_gross' | 'net_negative';

/**
 * Whether a batch's amounts may stand, and the net they make.
 *
 *   - The refund deduction is a deduction: never negative (the
 *     schema shape already refuses a sign; this is the rule
 *     behind the shape).
 *   - The adjustment is bounded by the batch gross in magnitude:
 *     it corrects this batch, it is not a free-form transfer
 *     wearing a settlement's clothes. A larger correction is a
 *     new batch (or several) with its own audit row.
 *   - The net may reach zero (a fully refunded batch is a real
 *     record) but never below it: there is no carry-forward
 *     ledger for a store to owe against, so a negative net would
 *     be money the platform cannot collect through this surface.
 *     The admin lowers the refund/adjustment, or splits the
 *     batch so the deduction lands where the gross covers it.
 */
export function judgeSettlementAmounts(
  amounts: SettlementAmounts,
): { ok: true; netPaisa: bigint } | { ok: false; reason: SettlementAmountRefusal } {
  if (amounts.refundPaisa < 0n) return { ok: false, reason: 'refund_negative' };
  const adjustmentMagnitude =
    amounts.adjustmentPaisa < 0n ? -amounts.adjustmentPaisa : amounts.adjustmentPaisa;
  if (adjustmentMagnitude > amounts.grossPaisa) {
    return { ok: false, reason: 'adjustment_exceeds_gross' };
  }
  const netPaisa =
    amounts.grossPaisa - amounts.commissionPaisa - amounts.refundPaisa + amounts.adjustmentPaisa;
  if (netPaisa < 0n) return { ok: false, reason: 'net_negative' };
  return { ok: true, netPaisa };
}

/**
 * The admin settlement state machine: only an open batch
 * (`pending`/`processing`) can be processed or failed. Paid is
 * immutable and failed is final (its orders were released);
 * same-state repeats are conflicts, not idempotent re-stamps —
 * the original processor/reference/reason are facts to keep, and
 * a double-process must never read as a second payment (the
 * T6.08 payout-decision precedent). There is no start-processing
 * verb: `processing` rows set by ops are decidable, the API
 * never parks a batch there.
 */
export function judgeSettlementDecision(
  status: SettlementStatus,
): { ok: true } | { ok: false; reason: 'already_decided' } {
  if (status !== 'pending' && status !== 'processing') {
    return { ok: false, reason: 'already_decided' };
  }
  return { ok: true };
}

/** The create payload an idempotent replay is compared against. */
export interface SettlementPayloadFacts {
  orderIds: readonly string[];
  periodStart: string | null;
  periodEnd: string | null;
  /** Stored refund deduction, paisa. */
  refundPaisa: bigint;
  /** Requested refund deduction, paisa; null when omitted (derived). */
  requestedRefundPaisa: bigint | null;
  adjustmentPaisa: bigint;
  note: string | null;
}

/**
 * Whether a replayed create is the same operation the key
 * already made. Order ids compare as a set (the batch has no
 * order). An omitted `refundAmount` means "derive it" — the
 * derivation happened at creation, so a replay that also omits
 * it matches whatever was derived then, even if another refund
 * has processed since; an explicit value must equal the stored
 * deduction. Everything else must match exactly.
 */
export function isSameSettlementPayload(
  stored: SettlementPayloadFacts,
  requested: SettlementPayloadFacts,
): boolean {
  if (stored.orderIds.length !== requested.orderIds.length) return false;
  const storedOrders = new Set(stored.orderIds);
  if (!requested.orderIds.every((orderId) => storedOrders.has(orderId))) return false;
  if (stored.periodStart !== requested.periodStart) return false;
  if (stored.periodEnd !== requested.periodEnd) return false;
  if (
    requested.requestedRefundPaisa !== null &&
    requested.requestedRefundPaisa !== stored.refundPaisa
  ) {
    return false;
  }
  if (stored.adjustmentPaisa !== requested.adjustmentPaisa) return false;
  return stored.note === requested.note;
}
