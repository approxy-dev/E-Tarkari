import type { PayoutStatus, RiderPayoutMethod } from '@etarkari/shared/enums';
import { formatPaisa } from '../cart/cart.rules.js';

/**
 * Pure rider-money decisions (T6.08), recorded in
 * `docs/phase6-notes.md` §8.
 *
 * The DB owns the atomic work — `create_rider_payout` bundles,
 * `guard_rider_payout` caps a payout at net payable minus open
 * payouts and a remittance at the COD cash held, paid only when
 * the linked earnings match, reject releases the earnings. These
 * rules are the API's judgement in front of it, so the rider gets
 * `PAYOUT_EXCEEDS_BALANCE` with the amounts that decided it
 * instead of trigger prose (the mapper rows are the backstop).
 *
 * Money arithmetic is BigInt paisa throughout: `moneyToPaisa`
 * (variant-rules) is unsigned-only — a negative net payable fed
 * through it would mis-scale — so the signed parser lives here
 * beside the verdicts that need it. Rendering reuses the cart's
 * signed `formatPaisa`.
 */

/** A signed NUMERIC(12,2) string (`'-105.50'`) to paisa. Input is DB- or schema-shaped. */
export function signedMoneyToPaisa(value: string): bigint {
  const negative = value.startsWith('-');
  const [intPart = '0', fracPart = ''] = (negative ? value.slice(1) : value).split('.');
  const paisa = BigInt(intPart) * 100n + BigInt(fracPart.padEnd(2, '0') || '0');
  return negative ? -paisa : paisa;
}

/** Paisa back to the signed two-decimal wire string. */
export function paisaToMoney(paisa: bigint): string {
  return formatPaisa(paisa);
}

/**
 * The account reference as anyone may see it: `****1234`. The
 * schema requires at least six characters, so the last four are
 * never the whole reference; shorter legacy values mask fully.
 */
export function maskAccountRef(accountRef: string): string {
  if (accountRef.length <= 4) return '****';
  return `****${accountRef.slice(-4)}`;
}

/** Whether a method needs an account reference (everything but cash in hand). */
export function methodNeedsAccountRef(method: RiderPayoutMethod): boolean {
  return method !== 'cash';
}

/** The balance facts a payout request is judged against, in paisa. */
export interface PayoutJudgement {
  /** Sum of unpaid earnings not yet bundled into any payout — the bundle. */
  bundlePaisa: bigint;
  /** `v_rider_balance.net_payable`: unpaid earnings minus COD cash held. */
  netPayablePaisa: bigint;
  /** Positive payouts still `requested`/`processing`. */
  openPayoutPaisa: bigint;
  /** COD cash the rider still holds. */
  codOutstandingPaisa: bigint;
}

export type PayoutRefusalReason =
  'nothing_to_pay_out' | 'cod_cash_held' | 'open_payout_exists' | 'exceeds_available_balance';

/**
 * Whether a payout request may proceed, and why not. The bundle
 * is every unbundled unpaid earning (`create_rider_payout`'s own
 * definition); the guard caps it at net payable minus open
 * payouts, so a rider holding COD cash must remit before the
 * bundle fits — the refusal names which fact blocks it so the
 * client can say "hand in your cash" instead of a bare error.
 * There is deliberately no minimum payout: the earnings are the
 * rider's money, and inventing a threshold traps small balances
 * behind a rule no setting names.
 */
export function judgePayoutRequest(
  judgement: PayoutJudgement,
): { ok: true } | { ok: false; reason: PayoutRefusalReason; availablePaisa: bigint } {
  const availablePaisa = judgement.netPayablePaisa - judgement.openPayoutPaisa;
  if (judgement.bundlePaisa <= 0n) {
    return { ok: false, reason: 'nothing_to_pay_out', availablePaisa };
  }
  if (judgement.bundlePaisa <= availablePaisa) return { ok: true };
  if (judgement.codOutstandingPaisa > 0n) {
    return { ok: false, reason: 'cod_cash_held', availablePaisa };
  }
  if (judgement.openPayoutPaisa > 0n) {
    return { ok: false, reason: 'open_payout_exists', availablePaisa };
  }
  return { ok: false, reason: 'exceeds_available_balance', availablePaisa };
}

/**
 * Whether a COD remittance may be recorded: positive, and at
 * most the cash still held (the 0014 guard's bound, judged here
 * first so the admin gets the outstanding amount in params).
 * Partial remittances are ordinary — cash is handed in as it
 * accumulates, not only when it zeroes.
 */
export function judgeCodRemittance(
  amountPaisa: bigint,
  codOutstandingPaisa: bigint,
): { ok: true } | { ok: false; reason: 'amount_not_positive' | 'exceeds_outstanding' } {
  if (amountPaisa <= 0n) return { ok: false, reason: 'amount_not_positive' };
  if (amountPaisa > codOutstandingPaisa) return { ok: false, reason: 'exceeds_outstanding' };
  return { ok: true };
}

/**
 * The admin payout state machine: only an open payout
 * (`requested`/`processing`) can be processed or rejected, and
 * only a positive row is a payout at all — a remittance is born
 * `paid` and is never decided. Same-state repeats are conflicts,
 * not idempotent re-stamps (the KYC-decision precedent): the
 * original processor/reference/reason are facts to keep, and a
 * double-process must never read as a second payment.
 */
export function judgePayoutDecision(
  status: PayoutStatus,
  amountPaisa: bigint,
): { ok: true } | { ok: false; reason: 'already_decided' | 'not_a_payout' } {
  if (amountPaisa <= 0n) return { ok: false, reason: 'not_a_payout' };
  if (status !== 'requested' && status !== 'processing') {
    return { ok: false, reason: 'already_decided' };
  }
  return { ok: true };
}
