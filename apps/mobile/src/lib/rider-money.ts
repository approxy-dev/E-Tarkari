import { ApiClientError, type ApiSchema } from '@etarkari/shared/api-types';
import { toAsciiDigits } from '@etarkari/shared/i18n';
import { formatMoney } from '@etarkari/shared/money';
import { kathmanduDate } from './rider';
import {
  paisaToMoneyString,
  signedMoneyToPaisa,
  type RiderBalance,
  type RiderEarning,
} from './rider-ops';
import type { Locale } from './i18n';

/**
 * Rider money logic (T10.08): the pure decisions behind the
 * earnings tab — balance display, payout eligibility and form
 * validation, refusal mapping, earnings grouping and payout
 * status rendering — mirroring the API rules (phase6-notes §8)
 * so the app judges and explains exactly what the API would.
 *
 * Ground truth this module encodes (checked against the typed
 * client and `money.rules.ts`, not assumed):
 *   - Figures come from `GET /me/rider/balance`
 *     (`v_rider_balance`): unpaid earnings (including any already
 *     bundled into an open payout), open payout total, COD
 *     collected/remitted/outstanding, net payable (unpaid minus
 *     COD held — negative while cash held exceeds earnings),
 *     available balance (net minus open payouts) and paid-out
 *     total. All decimal strings; the server is authoritative
 *     and this module never recomputes a balance to act on —
 *     arithmetic here is display cross-checks and the payout
 *     pre-flight explanation only, in BigInt paisa.
 *   - A payout request bundles **every** unpaid, unbundled
 *     earning; the amount is never the client's and there is no
 *     minimum. It is refused 422 `PAYOUT_EXCEEDS_BALANCE` with a
 *     `reason` param: `nothing_to_pay_out`, `cod_cash_held`
 *     (remit first — any COD still held makes the bundle exceed
 *     the available balance), `open_payout_exists` (everything
 *     unpaid is already bundled) or
 *     `exceeds_available_balance` (the API names an empty bundle
 *     `nothing_to_pay_out` even when an open payout holds the
 *     earnings; the pre-flight below distinguishes that case for
 *     a clearer explanation, and the refusal mapping renders the
 *     server's reason either way). There is no one-pending rule:
 *     new earnings beside an open payout can be requested when
 *     no COD is held.
 *   - `method` is `bank|esewa|khalti|cash`; `accountRef` is
 *     required for the three rails (6–100 chars, account shape)
 *     and refused for cash. It is stored encrypted and only ever
 *     returned masked (`****1234`) — the app shows it masked at
 *     confirm time and never persists or logs the full value.
 *   - The body `idempotencyKey` replays: same key + same
 *     method/account answers the original payout (200), same key
 *     + different payload is 409 `IDEMPOTENCY_CONFLICT`. The
 *     attempt lifecycle below mirrors checkout's (T10.04): one
 *     key per exact payload fingerprint, reused across retries,
 *     rotated on conflict, cleared on success.
 *   - Payout statuses are `requested|processing|paid|rejected|
 *     cancelled`; COD remittances ride the same list as negative
 *     `cod_remittance` rows, born `paid`, recorded by an admin —
 *     the rider has no remit endpoint and no remit location is
 *     named anywhere in the API, so the UI invents none.
 *   - Earnings are one row per delivered order with the
 *     baseFee/distanceBonus/tip/adjustment breakdown; status
 *     `pending|approved|paid|voided`, `payoutId` set while
 *     bundled. Dates render on the Kathmandu calendar.
 */

export type RiderPayout = ApiSchema<'RiderPayout'>;
export type RiderPayoutDetail = ApiSchema<'RiderPayoutDetail'>;
export type RiderPayoutMethod = NonNullable<RiderPayout['method']>;
export type RiderPayoutStatus = RiderPayout['status'];
export type RiderEarningStatus = RiderEarning['status'];

export const RIDER_PAYOUT_METHODS: readonly RiderPayoutMethod[] = [
  'bank',
  'esewa',
  'khalti',
  'cash',
];

/** Exact money for the money tab: paisa always shown, digits localised. */
export function formatExactMoney(amount: string, locale: Locale): string {
  return formatMoney(amount, { devanagariDigits: locale === 'ne', showPaisa: true });
}

/** Absolute value of a signed decimal string, for "hand in X" copy. */
export function absoluteMoney(amount: string): string {
  const paisa = signedMoneyToPaisa(amount);
  if (paisa === null) return amount.replace(/^-/, '');
  return paisaToMoneyString(paisa < 0n ? -paisa : paisa);
}

export type MoneySign = 'positive' | 'zero' | 'negative';

export function moneySign(amount: string): MoneySign {
  const paisa = signedMoneyToPaisa(amount);
  if (paisa === null || paisa === 0n) return 'zero';
  return paisa > 0n ? 'positive' : 'negative';
}

// ---- balance display ----------------------------------------------------------

export interface BalanceView {
  netSign: MoneySign;
  /** COD cash still held, strictly positive. */
  codHeld: boolean;
  /** An open (requested/processing) payout exists. */
  hasOpenPayout: boolean;
  /**
   * Display cross-check only: net == unpaid − COD outstanding and
   * available == net − open payouts, in paisa. The server figures
   * render verbatim either way; a mismatch is a data bug to
   * surface in tests/smoke, never a reason to "fix" the numbers
   * client-side.
   */
  consistent: boolean;
}

export function balanceView(balance: RiderBalance): BalanceView {
  const unpaid = signedMoneyToPaisa(balance.earningsUnpaid);
  const codOutstanding = signedMoneyToPaisa(balance.codOutstanding);
  const net = signedMoneyToPaisa(balance.netPayable);
  const open = signedMoneyToPaisa(balance.openPayoutAmount);
  const available = signedMoneyToPaisa(balance.availableBalance);
  const consistent =
    unpaid !== null &&
    codOutstanding !== null &&
    net !== null &&
    open !== null &&
    available !== null &&
    net === unpaid - codOutstanding &&
    available === net - open;
  return {
    netSign: moneySign(balance.netPayable),
    codHeld: codOutstanding !== null && codOutstanding > 0n,
    hasOpenPayout: open !== null && open > 0n,
    consistent,
  };
}

// ---- payout eligibility (pre-flight mirror of judgePayoutRequest) -------------

export type PayoutBlockReason = 'nothing_to_pay_out' | 'cod_cash_held' | 'open_payout_exists';

export type PayoutEligibility =
  | {
      ok: true;
      /** Every unpaid, unbundled earning — what the request bundles. */
      bundleAmount: string;
    }
  | {
      ok: false;
      reason: PayoutBlockReason;
      /** COD cash to hand in first (`cod_cash_held`), else null. */
      codOutstanding: string | null;
      /** Open payout total (`open_payout_exists`), else null. */
      openPayoutAmount: string | null;
    };

/**
 * Whether a payout request can succeed, judged from the balance
 * read the way `judgePayoutRequest` judges it in the API: the
 * bundle is the unpaid earnings not already bundled into an open
 * payout (`earningsUnpaid` counts bundled earnings until paid,
 * and an open payout's amount is exactly its bundle), and the
 * bundle fits the available balance exactly when no COD cash is
 * held. This is pre-flight explanation only — the request still
 * goes to the server, whose refusal params win if the balance
 * moved since the read.
 */
export function payoutEligibility(balance: RiderBalance): PayoutEligibility {
  const unpaid = signedMoneyToPaisa(balance.earningsUnpaid) ?? 0n;
  const open = signedMoneyToPaisa(balance.openPayoutAmount) ?? 0n;
  const codOutstanding = signedMoneyToPaisa(balance.codOutstanding) ?? 0n;
  const bundle = unpaid - open;
  if (bundle <= 0n) {
    return open > 0n
      ? {
          ok: false,
          reason: 'open_payout_exists',
          codOutstanding: null,
          openPayoutAmount: balance.openPayoutAmount,
        }
      : { ok: false, reason: 'nothing_to_pay_out', codOutstanding: null, openPayoutAmount: null };
  }
  if (codOutstanding > 0n) {
    return {
      ok: false,
      reason: 'cod_cash_held',
      codOutstanding: balance.codOutstanding,
      openPayoutAmount: null,
    };
  }
  return { ok: true, bundleAmount: paisaToMoneyString(bundle) };
}

// ---- account reference validation (mirrors CreateRiderPayoutBodySchema) -------

export type AccountRefError = 'required' | 'tooShort' | 'tooLong' | 'shape' | 'notAllowedForCash';

export type AccountRefVerdict =
  { ok: true; accountRef: string | null } | { ok: false; error: AccountRefError };

const ACCOUNT_REF_SHAPE = /^[A-Za-z0-9][A-Za-z0-9 .\-/]*$/;

/**
 * Judges the account reference exactly as the API schema does:
 * cash refuses one, the rails require 6–100 chars of account
 * shape after trimming. Devanagari digits convert first (the API
 * speaks ASCII; the rider may type either digit set, as with
 * phone/code entry). The normalised value is what travels; it is
 * never persisted or logged by the caller.
 */
export function judgeAccountRef(method: RiderPayoutMethod, raw: string): AccountRefVerdict {
  const accountRef = toAsciiDigits(raw).trim();
  if (method === 'cash') {
    return accountRef === ''
      ? { ok: true, accountRef: null }
      : { ok: false, error: 'notAllowedForCash' };
  }
  if (accountRef === '') return { ok: false, error: 'required' };
  if (accountRef.length < 6) return { ok: false, error: 'tooShort' };
  if (accountRef.length > 100) return { ok: false, error: 'tooLong' };
  if (!ACCOUNT_REF_SHAPE.test(accountRef)) return { ok: false, error: 'shape' };
  return { ok: true, accountRef };
}

/** The confirm-screen mask, mirroring the API's `****1234`. */
export function maskAccountRef(accountRef: string): string {
  if (accountRef.length <= 4) return '****';
  return `****${accountRef.slice(-4)}`;
}

// ---- idempotency attempt lifecycle (checkout pattern, T10.04) ------------------

export interface PayoutAttempt {
  key: string;
  fingerprint: string;
}

/**
 * The fingerprint binds the key to the exact payload the API
 * replays on: method + account reference. It lives only in
 * component state for the attempt's lifetime — never persisted,
 * never logged (it contains the account reference).
 */
export function payoutFingerprint(method: RiderPayoutMethod, accountRef: string | null): string {
  return JSON.stringify([method, accountRef]);
}

export function payoutAttemptFor(
  current: PayoutAttempt | null,
  fingerprint: string,
  mint: () => string,
): PayoutAttempt {
  if (current !== null && current.fingerprint === fingerprint) return current;
  return { key: mint(), fingerprint };
}

// ---- refusal mapping ------------------------------------------------------------

export type PayoutRefusal =
  | {
      kind: 'exceedsBalance';
      reason: PayoutBlockReason | 'exceeds_available_balance';
      bundleAmount: string | null;
      availableBalance: string | null;
      codOutstanding: string | null;
      openPayoutAmount: string | null;
    }
  | { kind: 'idempotencyConflict' }
  | { kind: 'other' };

function paramString(params: Record<string, unknown> | undefined, name: string): string | null {
  const value = params?.[name];
  return typeof value === 'string' ? value : null;
}

/**
 * Maps a payout-request failure to the rider-facing explanation.
 * `PAYOUT_EXCEEDS_BALANCE` params carry the server's amounts —
 * those render, not the stale balance read. Everything else is
 * `other` and renders through the shared error funnel.
 */
export function payoutRefusal(error: unknown): PayoutRefusal {
  if (!(error instanceof ApiClientError)) return { kind: 'other' };
  if (error.code === 'IDEMPOTENCY_CONFLICT') return { kind: 'idempotencyConflict' };
  if (error.code !== 'PAYOUT_EXCEEDS_BALANCE') return { kind: 'other' };
  const params = error.params as Record<string, unknown> | undefined;
  const reason = paramString(params, 'reason');
  return {
    kind: 'exceedsBalance',
    reason:
      reason === 'nothing_to_pay_out' ||
      reason === 'cod_cash_held' ||
      reason === 'open_payout_exists'
        ? reason
        : 'exceeds_available_balance',
    bundleAmount: paramString(params, 'bundleAmount'),
    availableBalance: paramString(params, 'availableBalance'),
    codOutstanding: paramString(params, 'codOutstanding'),
    openPayoutAmount: paramString(params, 'openPayoutAmount'),
  };
}

// ---- earnings grouping ------------------------------------------------------------

export interface EarningDayGroup {
  /** Kathmandu calendar day, `YYYY-MM-DD`. */
  date: string;
  items: RiderEarning[];
  /** Sum of the shown rows' totals, decimal string NPR. */
  totalAmount: string;
}

/**
 * Groups the loaded earnings by Kathmandu delivery day, newest
 * day first, preserving the API's newest-first order inside each
 * day. The day total sums the rows loaded so far — while more
 * pages exist the oldest shown day may still grow, and the UI
 * says the total covers shown deliveries.
 */
export function groupEarningsByDay(earnings: readonly RiderEarning[]): EarningDayGroup[] {
  const groups: EarningDayGroup[] = [];
  const byDate = new Map<string, { items: RiderEarning[]; paisa: bigint }>();
  for (const earning of earnings) {
    const stamp = earning.deliveredAt ?? earning.createdAt;
    const parsed = new Date(stamp);
    const date = Number.isNaN(parsed.getTime()) ? stamp.slice(0, 10) : kathmanduDate(parsed);
    let group = byDate.get(date);
    if (group === undefined) {
      group = { items: [], paisa: 0n };
      byDate.set(date, group);
      groups.push({ date, items: group.items, totalAmount: '0.00' });
    }
    group.items.push(earning);
    group.paisa += signedMoneyToPaisa(earning.totalAmount) ?? 0n;
  }
  for (const group of groups) {
    const aggregate = byDate.get(group.date);
    if (aggregate !== undefined) group.totalAmount = paisaToMoneyString(aggregate.paisa);
  }
  return groups;
}

/** Appends a keyset page, dropping rows a concurrent insert already surfaced. */
export function mergeMoneyPage<T extends { id: string }>(
  current: readonly T[],
  page: readonly T[],
): T[] {
  const seen = new Set(current.map((row) => row.id));
  return [...current, ...page.filter((row) => !seen.has(row.id))];
}

// ---- status rendering -------------------------------------------------------------

export type StatusTone = 'green' | 'orange' | 'muted';

/**
 * Payout status → badge tone. The label itself reuses the
 * console's `console.admin.payouts.status.*` words (same
 * lifecycle, same words); the rider-facing explanation is
 * `mobile.riderMoneyStatusHint.*`. Colour never carries the
 * meaning alone — label + hint always render.
 */
export function payoutStatusTone(status: RiderPayoutStatus): StatusTone {
  switch (status) {
    case 'paid':
      return 'green';
    case 'requested':
    case 'processing':
      return 'orange';
    case 'rejected':
    case 'cancelled':
      return 'muted';
  }
}

export function earningStatusTone(status: RiderEarningStatus): StatusTone {
  switch (status) {
    case 'paid':
      return 'green';
    case 'pending':
    case 'approved':
      return 'orange';
    case 'voided':
      return 'muted';
  }
}

/** Whether a history row is cash handed in rather than a payout. */
export function isRemittance(payout: RiderPayout): boolean {
  return payout.type === 'cod_remittance';
}
