/**
 * Pure decisions for admin user management (T7.01): how a phone
 * is masked on the wire, what a search query means, and which
 * open-work/money facts block anonymisation.
 *
 * Kept free of SQL and Nest so the policy is unit-testable
 * without a database — the repository supplies counts, this
 * file judges them (the admin-riders.rules pattern).
 */

/**
 * Masks a phone for the admin wire: country code kept, last
 * four digits kept, everything between starred
 * (`+977******4567`). Four digits is the support compromise —
 * enough for a caller to confirm "the number ending 4567",
 * and exactly the minimum phone-suffix search accepts, so the
 * masked form and the search key agree. The log mask
 * (`common/logging/mask.ts`, last three) is a different surface
 * with a different retention story and stays separate.
 *
 * Unrecognised shapes are dropped to `***` + last four rather
 * than echoed: a masking helper that returns its input on an
 * unexpected shape leaks exactly what it protects.
 */
export function maskPhoneLast4(value: string | null | undefined): string {
  if (!value) return '[no-phone]';
  const digits = value.replace(/[^0-9]/g, '');
  if (digits.length < 4) return '[redacted]';
  const last4 = digits.slice(-4);
  if (digits.startsWith('977') && digits.length === 13) {
    return `+977******${last4}`;
  }
  return `***${last4}`;
}

/** What one `?query=` value means, decided once for service + SQL. */
export type AdminUserSearch =
  | { kind: 'phoneSuffix'; digits: string }
  | { kind: 'text'; pattern: string }
  | { kind: 'tooShortPhoneSuffix' };

/**
 * Minimum digits for a phone-suffix search. Below four, a suffix
 * matches a meaningful slice of every account (and the masked
 * display only ever shows four), so the search would be an
 * enumeration oracle with no support use.
 */
export const MIN_PHONE_SUFFIX_DIGITS = 4;

/**
 * Classifies a search query:
 *
 *   - digits only (one optional leading `+`, spaces and dashes
 *     ignored — how people read a number aloud) → phone-suffix
 *     match against the stored number's digits. Four digits is
 *     the floor; a shorter digit string is refused rather than
 *     silently reinterpreted as a name search nobody meant.
 *   - anything else → case-insensitive substring of name/email,
 *     with LIKE wildcards escaped so `%` in a query is a literal
 *     percent, not a match-everything.
 *
 * The schema already enforces 3–100 trimmed characters; this
 * decides the phone/text split the schema cannot express.
 */
export function classifyAdminUserSearch(query: string): AdminUserSearch {
  const compact = query.replace(/[\s-]/g, '');
  if (/^\+?[0-9]+$/.test(compact)) {
    const digits = compact.replace(/^\+/, '');
    if (digits.length < MIN_PHONE_SUFFIX_DIGITS) return { kind: 'tooShortPhoneSuffix' };
    return { kind: 'phoneSuffix', digits };
  }
  const escaped = query.replace(/[\\%_]/g, (ch) => `\\${ch}`);
  return { kind: 'text', pattern: `%${escaped}%` };
}

/**
 * Every fact that can block admin anonymisation (ADR 0023), in
 * the order the refusal lists them: work first, then money owed
 * to the person, then money the person owes / claims in flight.
 * The names are wire-stable — they travel in
 * `params.blockers` — so renaming one is a breaking change.
 */
export const ANONYMISATION_BLOCKERS = [
  'open_customer_orders',
  'open_store_orders',
  'active_delivery',
  'reserved_package',
  'rider_online',
  'unpaid_earnings',
  'open_payout',
  'cod_outstanding',
  'unsettled_settlement',
  'wallet_balance',
  'pending_refund',
  'open_return',
  'pending_payment',
] as const;
export type AnonymisationBlocker = (typeof ANONYMISATION_BLOCKERS)[number];

/** The counts/amounts the repository gathers for one account. */
export interface AnonymisationFacts {
  openCustomerOrders: number;
  openStoreOrders: number;
  activeDeliveries: number;
  /** Live (unexpired) package reservations held by the rider. */
  reservedPackages: number;
  /**
   * The rider is `online` or `busy` — working, or available for
   * work. A working rider cannot be deleted (admin-mediated or
   * otherwise); the reversible tool is suspend, which forces the
   * rider offline. Offline (or no rider profile) never blocks.
   */
  riderOnline: boolean;
  /** Rider earnings still `pending`/`approved` (not yet paid out). */
  unpaidEarnings: number;
  /** Rider payouts `requested`/`processing`. */
  openPayouts: number;
  /** COD cash the rider still holds, decimal string; "0.00" when none. */
  codOutstanding: string;
  /**
   * Store settlements `pending`/`processing` plus delivered
   * orders not yet in a live settlement batch.
   */
  unsettledSettlements: number;
  /** Wallet balance, decimal string; "0.00" when no wallet. */
  walletBalance: string;
  pendingRefunds: number;
  openReturns: number;
  pendingPayments: number;
}

/** True when a decimal string from NUMERIC is not zero. */
function nonZeroAmount(value: string): boolean {
  return Number(value) !== 0;
}

/**
 * Judges the facts into the blocker list. Every blocker is
 * reported at once — an admin clearing them one refusal at a
 * time would take a round trip per blocker to learn what one answer
 * can say. Counts decide, not amounts, wherever a row's mere
 * existence is an open judgement (an unpaid earning of 0.00 is
 * still an earning nobody has settled).
 */
export function judgeAnonymisationBlockers(facts: AnonymisationFacts): AnonymisationBlocker[] {
  const present: Record<AnonymisationBlocker, boolean> = {
    open_customer_orders: facts.openCustomerOrders > 0,
    open_store_orders: facts.openStoreOrders > 0,
    active_delivery: facts.activeDeliveries > 0,
    reserved_package: facts.reservedPackages > 0,
    rider_online: facts.riderOnline,
    unpaid_earnings: facts.unpaidEarnings > 0,
    open_payout: facts.openPayouts > 0,
    cod_outstanding: nonZeroAmount(facts.codOutstanding),
    unsettled_settlement: facts.unsettledSettlements > 0,
    wallet_balance: nonZeroAmount(facts.walletBalance),
    pending_refund: facts.pendingRefunds > 0,
    open_return: facts.openReturns > 0,
    pending_payment: facts.pendingPayments > 0,
  };
  return ANONYMISATION_BLOCKERS.filter((blocker) => present[blocker]);
}

/**
 * The blockers that stop even STAGE 1 of rider deletion
 * (temporary delete / approving a deletion request): the rider
 * is working. Remaining COD, unpaid earnings and an open payout
 * deliberately do NOT block temporary delete — they block only
 * permanent delete, from the Temporary Deleted section.
 */
export const WORKING_BLOCKERS = [
  'active_delivery',
  'reserved_package',
  'rider_online',
] as const satisfies readonly AnonymisationBlocker[];

/** Judges only the working blockers, for temporary delete. */
export function judgeWorkingBlockers(facts: AnonymisationFacts): AnonymisationBlocker[] {
  return judgeAnonymisationBlockers(facts).filter((blocker) =>
    (WORKING_BLOCKERS as readonly string[]).includes(blocker),
  );
}
