import type { ApiSchema } from '@etarkari/shared/api-types';
import { toAsciiDigits } from '@etarkari/shared/i18n';
import type { ConsoleRole } from './auth';
import {
  addDays,
  isCalendarDay,
  kathmanduDay,
  moneyStringToPaisa,
  paisaToMoneyString,
  rangeDayCount,
  sumMoney,
} from './store-money';

/**
 * Platform-admin operations logic (T9.07): the pure half of the admin
 * dashboard queues, store approval, offer approval, rider KYC review,
 * user management, refunds, rider payouts + COD remittance and
 * settlement creation/processing, kept out of the components so the
 * rules mirror the API (T3.10 stores, T4.06 offers, T6.02 KYC,
 * T7.01 users, T5.05 refunds, T6.08 payouts, T6.09 settlements,
 * T7.04 queues) and are unit-tested without a DOM.
 *
 * Role mirror: every endpoint here is admin-only server-side, so the
 * console gate is simply "is admin"; store roles get the forbidden
 * panel and no nav (the T9.01 registry). Hiding is UX — the API
 * re-checks and answers 403.
 *
 * Money is decimal strings end to end; sums/comparisons scale to
 * BigInt paisa (store-money helpers), never a float. Server totals
 * are authoritative — client sums only preview a selection.
 *
 * Privacy shape, as the API sends it: identity numbers and payout
 * account references arrive masked (`****1234`) for admins too, and
 * there is no reveal endpoint (phase6-notes §8.3 — the owed audited
 * reveal was never built), so the UI displays the mask and says so.
 * KYC signed URLs are minted per detail read, expire within five
 * minutes, and are never stored or logged by the console.
 */

export type AdminQueues = ApiSchema<'AdminQueuesResponse'>;
export type AdminStore = ApiSchema<'AdminStoreResponse'>;
export type AdminRider = ApiSchema<'AdminRiderSummary'>;
export type AdminRiderDetail = ApiSchema<'AdminRiderDetail'>;
export type AdminRiderDocument = ApiSchema<'AdminRiderDocument'>;
export type AdminUserSummary = ApiSchema<'AdminUserSummary'>;
export type AdminUserDetail = ApiSchema<'AdminUserDetail'>;
export type AdminRefund = ApiSchema<'AdminRefund'>;
export type RiderPayout = ApiSchema<'RiderPayout'>;
export type RiderPayoutDetail = ApiSchema<'RiderPayoutDetail'>;
export type SettlementCandidate = ApiSchema<'SettlementCandidate'>;
export type SettlementCandidatesSummary = ApiSchema<'SettlementCandidatesSummary'>;
export type ReturnSummary = ApiSchema<'ReturnSummary'>;

export type StoreStatus = AdminStore['status'];
export type KycStatus = AdminRider['kycStatus'];
export type DocType = AdminRiderDocument['docType'];
export type DocStatus = AdminRiderDocument['status'];
export type UserRole = AdminUserSummary['role'];
export type UserStatus = AdminUserSummary['status'];
export type RefundStatus = AdminRefund['status'];
export type PayoutStatus = RiderPayout['status'];
export type PayoutMethod = NonNullable<RiderPayout['method']>;

export const STORE_STATUSES: readonly StoreStatus[] = [
  'pending',
  'approved',
  'suspended',
  'closed',
];
export const KYC_STATUSES: readonly KycStatus[] = ['pending', 'approved', 'rejected', 'expired'];
export const DOC_TYPES: readonly DocType[] = [
  'nid_front',
  'nid_back',
  'license',
  'vehicle_registration',
  'selfie',
];
export const USER_ROLES: readonly UserRole[] = [
  'admin',
  'store_owner',
  'store_staff',
  'customer',
  'rider',
];
export const USER_STATUSES: readonly UserStatus[] = ['pending_verification', 'active', 'suspended'];
export const REFUND_STATUSES: readonly RefundStatus[] = ['pending', 'processed', 'failed'];
export const PAYOUT_STATUSES: readonly PayoutStatus[] = [
  'requested',
  'processing',
  'paid',
  'rejected',
  'cancelled',
];

/** Every admin-operations endpoint is admin-only; store roles 403. */
export function isPlatformAdmin(role: ConsoleRole | string | null | undefined): boolean {
  return role === 'admin';
}

// ---- dashboard queues (T7.04) ---------------------------------------------------

export type QueueKey = keyof AdminQueues['queues'];

/**
 * Card order: the T9.07 worklists first (the order an admin works a
 * morning), then the rescue/intake counts that have no console
 * worklist yet (failed deliveries confirm per store, stale-ready
 * rescue is manual assign, support drill-down is the T9.08 audit
 * browser) — those cards explain themselves instead of linking to a
 * placeholder.
 */
export const QUEUE_KEYS: readonly QueueKey[] = [
  'stores',
  'offers',
  'riderKyc',
  'refunds',
  'returns',
  'riderPayouts',
  'settlements',
  'failedDeliveries',
  'staleReadyOrders',
  'supportIssues',
];

/** Worklist route per queue, or null when the console has none yet. */
export const QUEUE_HREFS: Record<QueueKey, string | null> = {
  stores: '/stores',
  offers: '/offers',
  riderKyc: '/kyc',
  refunds: '/refunds',
  returns: '/queues',
  riderPayouts: '/payouts',
  settlements: '/settlements',
  failedDeliveries: null,
  staleReadyOrders: null,
  supportIssues: null,
};

export interface QueueCard {
  key: QueueKey;
  count: number;
  oldestAt: string | null;
  href: string | null;
  /** Refunds only: pending >48h, the breached-expectation subset. */
  staleCount: number | null;
  /** Stale-ready only: the threshold in force for the snapshot. */
  thresholdMinutes: number | null;
}

export function queueCards(snapshot: AdminQueues): QueueCard[] {
  return QUEUE_KEYS.map((key) => {
    const queue = snapshot.queues[key];
    return {
      key,
      count: queue.count,
      oldestAt: queue.oldestAt,
      href: QUEUE_HREFS[key],
      staleCount: key === 'refunds' ? snapshot.queues.refunds.staleCount : null,
      thresholdMinutes:
        key === 'staleReadyOrders' ? snapshot.queues.staleReadyOrders.thresholdMinutes : null,
    };
  });
}

/** Total items waiting across the seven console worklists. */
export function worklistTotal(snapshot: AdminQueues): number {
  return QUEUE_KEYS.filter((key) => QUEUE_HREFS[key] !== null).reduce(
    (total, key) => total + snapshot.queues[key].count,
    0,
  );
}

export type QueueAge =
  | { unit: 'minutes'; value: number }
  | { unit: 'hours'; value: number }
  | { unit: 'days'; value: number };

/** Whole-unit age of the oldest item at the snapshot instant. */
export function queueAge(generatedAt: string, oldestAt: string | null): QueueAge | null {
  if (oldestAt === null) return null;
  const ms = new Date(generatedAt).getTime() - new Date(oldestAt).getTime();
  if (!Number.isFinite(ms) || ms < 0) return { unit: 'minutes', value: 0 };
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return { unit: 'minutes', value: minutes };
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return { unit: 'hours', value: hours };
  return { unit: 'days', value: Math.floor(hours / 24) };
}

// ---- decision reasons (mirror the API schemas exactly) --------------------------

/** `adminReasonSchema`: trimmed, 1–500 when present. */
export const MAX_REASON_LENGTH = 500;
/** Payment/receipt references: trimmed, 1–100 when present/required. */
export const MAX_REFERENCE_LENGTH = 100;

export type ReasonError = 'reasonRequired' | 'reasonTooLong';

/**
 * Required reasons (store suspend/close, KYC reject, user
 * suspend/reactivate, anonymise, refund fail, payout reject,
 * settlement fail, return reject) must be non-blank; optional ones
 * (approvals) may be empty but never over-long. The API trims, so a
 * whitespace-only required reason is a refusal there and here.
 */
export function validateReason(reason: string, required: boolean): ReasonError | null {
  const trimmed = reason.trim();
  if (trimmed === '') return required ? 'reasonRequired' : null;
  if (trimmed.length > MAX_REASON_LENGTH) return 'reasonTooLong';
  return null;
}

/** Body fragment for an optional reason: omitted when blank, never `""`. */
export function optionalReasonBody(reason: string): { reason?: string } {
  const trimmed = reason.trim();
  return trimmed === '' ? {} : { reason: trimmed };
}

export type ReferenceError = 'referenceRequired' | 'referenceTooLong';

/** COD remittance reference is required; process references optional. */
export function validateReference(reference: string, required: boolean): ReferenceError | null {
  const trimmed = reference.trim();
  if (trimmed === '') return required ? 'referenceRequired' : null;
  if (trimmed.length > MAX_REFERENCE_LENGTH) return 'referenceTooLong';
  return null;
}

export function optionalReferenceBody(reference: string): { reference?: string } {
  const trimmed = reference.trim();
  return trimmed === '' ? {} : { reference: trimmed };
}

// ---- money / percent inputs (mirror the API regexes) ----------------------------

const UNSIGNED_MONEY = /^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/;
const SIGNED_MONEY = /^-?(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/;

/**
 * Normalises typed money (Devanagari digits folded, trimmed) to the
 * canonical two-decimal string, or null when the API's money regex
 * would refuse it. Three decimals are refused, never rounded.
 */
export function normalizeAdminMoneyInput(raw: string, signed = false): string | null {
  const value = toAsciiDigits(raw).trim();
  if (!(signed ? SIGNED_MONEY : UNSIGNED_MONEY).test(value)) return null;
  return paisaToMoneyString(moneyStringToPaisa(value));
}

export type MoneyInputError = 'moneyInvalid' | 'moneyNotPositive';

/** COD remittance amount: money shape and strictly greater than zero. */
export function validatePositiveMoney(raw: string): MoneyInputError | null {
  const normalized = normalizeAdminMoneyInput(raw);
  if (normalized === null) return 'moneyInvalid';
  return moneyStringToPaisa(normalized) > 0n ? null : 'moneyNotPositive';
}

/** Store/rider commission: decimal string 0–100, ≤2 decimals (`commissionSchema`). */
export function normalizeCommissionInput(raw: string): string | null {
  const value = toAsciiDigits(raw).trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(value)) return null;
  const paisa = moneyStringToPaisa(value);
  if (paisa < 0n || paisa > 10000n) return null;
  return paisaToMoneyString(paisa);
}

/** Rider per-delivery bonus: decimal string 0–10000. */
export function normalizeBonusInput(raw: string): string | null {
  const normalized = normalizeAdminMoneyInput(raw);
  if (normalized === null) return null;
  return moneyStringToPaisa(normalized) <= 1_000_000n ? normalized : null;
}

// ---- stores (T3.10) ---------------------------------------------------------------

export type StoreAction = 'approve' | 'suspend' | 'close';

/**
 * Lifecycle actions the API accepts per status: approve covers
 * pending (approve), suspended (reinstate) and closed (reopen);
 * suspend is approved-only; close is pending (the rejected
 * application — there is no separate reject endpoint), approved or
 * suspended. Closing an already-closed store and approving an
 * approved one are 409s, so they are not offered.
 */
export function storeActions(status: StoreStatus): StoreAction[] {
  switch (status) {
    case 'pending':
      return ['approve', 'close'];
    case 'approved':
      return ['suspend', 'close'];
    case 'suspended':
      return ['approve', 'close'];
    case 'closed':
      return ['approve'];
  }
}

/** Suspend/close reasons are required; approve's is optional. */
export function storeActionReasonRequired(action: StoreAction): boolean {
  return action !== 'approve';
}

// ---- offers (T4.06) ---------------------------------------------------------------

/** Approve/reject are offered only while pending (decided = 409). */
export function offerDecidable(approval: 'pending' | 'approved' | 'rejected'): boolean {
  return approval === 'pending';
}

// ---- rider KYC (T6.02) --------------------------------------------------------------

export type KycAction = 'approve' | 'reject';

/**
 * Approve from pending/rejected/expired; reject from
 * pending/approved (revocation)/expired. The already-in-state
 * decision is a 409 and is not offered.
 */
export function kycActions(status: KycStatus): KycAction[] {
  switch (status) {
    case 'pending':
      return ['approve', 'reject'];
    case 'approved':
      return ['reject'];
    case 'rejected':
      return ['approve'];
    case 'expired':
      return ['approve', 'reject'];
  }
}

/** Per-document review decisions (`expired` is a job's, not an admin's). */
export function documentReviewActions(status: DocStatus): Array<'approved' | 'rejected'> {
  if (status === 'approved') return ['rejected'];
  if (status === 'rejected') return ['approved'];
  return ['approved', 'rejected'];
}

/**
 * Why approval would be refused right now, from the summary fields:
 * required documents missing, or a required document rejected. The
 * licence-expiry leg is not derivable client-side beyond the date
 * itself, so it is checked against the Kathmandu day. The server
 * still judges (`KYC_DOCUMENTS_INCOMPLETE`); this only warns early.
 */
/** Display mask for phone numbers: country code + last 4 only,
 * matching the API's masked fields (fix 4). */
export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length <= 4) return '****';
  const cc = phone.startsWith('+') ? `+${digits.slice(0, digits.length - 10)}` : '';
  return `${cc}******${digits.slice(-4)}`;
}

export function kycApprovalBlockers(
  rider: Pick<AdminRider, 'missingRequiredDocuments' | 'licenseExpiry'>,
  documents: readonly AdminRiderDocument[] | null,
  today: string = kathmanduDay(new Date()),
): string[] {
  const blockers: string[] = [...rider.missingRequiredDocuments];
  if (documents !== null) {
    for (const doc of documents) {
      if (
        (doc.docType === 'nid_front' || doc.docType === 'license') &&
        doc.status === 'rejected' &&
        !blockers.includes(doc.docType)
      ) {
        blockers.push(doc.docType);
      }
    }
  }
  if (rider.licenseExpiry < today) blockers.push('license_expired');
  return blockers;
}

/** A signed URL is usable only before its expiry instant. */
export function signedUrlUsable(
  doc: Pick<AdminRiderDocument, 'signedUrl' | 'signedUrlExpiresAt'>,
  now: Date = new Date(),
): boolean {
  if (doc.signedUrl === null) return false;
  if (doc.signedUrlExpiresAt === null) return true;
  return new Date(doc.signedUrlExpiresAt).getTime() > now.getTime();
}

// ---- users (T7.01) ------------------------------------------------------------------

/**
 * Search query mirror: optional, trimmed ≥3; a digits-only query
 * needs ≥4 digits (phone suffix), anything else is a name/email
 * substring. Empty means no search.
 */
export function validateUserSearch(raw: string): 'searchTooShort' | 'searchPhoneTooShort' | null {
  const query = toAsciiDigits(raw).trim();
  if (query === '') return null;
  if (query.length < 3) return 'searchTooShort';
  const digitsOnly = /^\+?[\d\s-]+$/.test(query);
  if (digitsOnly && query.replace(/\D/g, '').length < 4) return 'searchPhoneTooShort';
  return null;
}

export interface UserActionState {
  /** Suspend (active/pending) or reactivate (suspended); null = none. */
  statusAction: 'suspend' | 'reactivate' | null;
  canAnonymise: boolean;
  /** Why nothing is offered: self or another admin (API 403s both). */
  protectedAccount: boolean;
}

/**
 * Status/anonymise mirror: self and other-admin targets are refused
 * by the API, so no action is offered for them; everyone else can
 * be suspended/reactivated and anonymised (blockers are judged
 * server-side and reported all at once).
 */
export function userActions(
  target: Pick<AdminUserSummary, 'id' | 'role' | 'status'>,
  selfId: string | null,
): UserActionState {
  const protectedAccount = target.role === 'admin' || (selfId !== null && target.id === selfId);
  if (protectedAccount) {
    return { statusAction: null, canAnonymise: false, protectedAccount: true };
  }
  return {
    statusAction: target.status === 'suspended' ? 'reactivate' : 'suspend',
    canAnonymise: true,
    protectedAccount: false,
  };
}

/**
 * Type-to-confirm for anonymisation: the admin types the account's
 * full name exactly (trimmed, case-sensitive — a deliberate act,
 * not a fuzzy match).
 */
export function anonymiseConfirmMatches(typed: string, fullName: string): boolean {
  return typed.trim() !== '' && typed.trim() === fullName.trim();
}

// ---- refunds (T5.05) ------------------------------------------------------------------

/** Process/fail are pending-only; decided refunds are terminal. */
export function refundDecidable(status: RefundStatus): boolean {
  return status === 'pending';
}

/** Pending refunds queued over 48h breach the processing expectation. */
export function refundStale(refund: Pick<AdminRefund, 'status' | 'ageSeconds'>): boolean {
  return refund.status === 'pending' && refund.ageSeconds > 48 * 3600;
}

// ---- rider payouts + COD (T6.08) -------------------------------------------------------

/** Process/reject from requested/processing; decided is 409. */
export function payoutDecidable(status: PayoutStatus): boolean {
  return status === 'requested' || status === 'processing';
}

/** A remittance row is negative and born paid — never decidable. */
export function isRemittance(payout: Pick<RiderPayout, 'type'>): boolean {
  return payout.type === 'cod_remittance';
}

// ---- settlements (T6.09) -----------------------------------------------------------------

/** API caps: 1–200 orders per batch, period ≤366 days, end not future. */
export const MAX_SETTLEMENT_ORDERS = 200;
export const MAX_SETTLEMENT_PERIOD_DAYS = 366;

export type SettlementPeriodError =
  'periodInvalid' | 'periodInverted' | 'periodTooLong' | 'periodInFuture';

export function validateSettlementPeriod(
  periodStart: string,
  periodEnd: string,
  today: string = kathmanduDay(new Date()),
): SettlementPeriodError | null {
  if (!isCalendarDay(periodStart) || !isCalendarDay(periodEnd)) return 'periodInvalid';
  const days = rangeDayCount(periodStart, periodEnd);
  if (days === null || days < 1) return 'periodInverted';
  if (days > MAX_SETTLEMENT_PERIOD_DAYS) return 'periodTooLong';
  if (periodEnd > today) return 'periodInFuture';
  return null;
}

/** Default creation period: the last 30 Kathmandu days ending today. */
export function defaultSettlementPeriod(today: string = kathmanduDay(new Date())): {
  periodStart: string;
  periodEnd: string;
} {
  return { periodStart: addDays(today, -29), periodEnd: today };
}

export interface CandidateSelectionTotals {
  orderCount: number;
  grossAmount: string;
  commissionAmount: string;
  storeNetAmount: string;
  refundedAmount: string;
  pendingRefundAmount: string;
  netAfterRefundsAmount: string;
}

/**
 * Preview totals for the ticked candidates, exact BigInt-paisa sums
 * of the server's per-order figures. The created settlement's
 * header is DB-derived and authoritative; this only previews.
 */
export function candidateSelectionTotals(
  candidates: readonly SettlementCandidate[],
  selectedIds: ReadonlySet<string>,
): CandidateSelectionTotals {
  const selected = candidates.filter((candidate) => selectedIds.has(candidate.orderId));
  const sum = (pick: (candidate: SettlementCandidate) => string) => sumMoney(selected.map(pick));
  return {
    orderCount: selected.length,
    grossAmount: sum((c) => c.grossAmount),
    commissionAmount: sum((c) => c.commissionAmount),
    storeNetAmount: sum((c) => c.storeNetAmount),
    refundedAmount: sum((c) => c.refundedAmount),
    pendingRefundAmount: sum((c) => c.pendingRefundAmount),
    netAfterRefundsAmount: sum((c) => c.netAfterRefundsAmount),
  };
}

export type SettlementCreateError =
  | SettlementPeriodError
  | 'noOrdersSelected'
  | 'tooManyOrders'
  | 'refundOverrideInvalid'
  | 'adjustmentInvalid'
  | 'adjustmentExceedsGross'
  | 'netNegative'
  | 'noteTooLong';

export interface SettlementCreateDraft {
  periodStart: string;
  periodEnd: string;
  selectedCount: number;
  /** Selected gross, for the adjustment-magnitude rule. */
  grossAmount: string;
  /** Selected store net (gross − commission), the preview base. */
  storeNetAmount: string;
  /** Selected processed refunds, the default refund deduction. */
  refundedAmount: string;
  /** Blank = deduct processed refunds (server default). */
  refundOverride: string;
  /** Blank = no adjustment. Signed. */
  adjustment: string;
  note: string;
}

/**
 * Creation validation mirroring the API: period rules, 1–200
 * orders, refund override unsigned money, adjustment signed money
 * at most the batch gross in magnitude, final net not negative.
 * Overlap/already-settled is judged server-side (409
 * `SETTLEMENT_CONFLICT` naming the orders) and surfaced as sent.
 */
export function validateSettlementCreate(
  draft: SettlementCreateDraft,
  today: string = kathmanduDay(new Date()),
): SettlementCreateError | null {
  const periodError = validateSettlementPeriod(draft.periodStart, draft.periodEnd, today);
  if (periodError !== null) return periodError;
  if (draft.selectedCount < 1) return 'noOrdersSelected';
  if (draft.selectedCount > MAX_SETTLEMENT_ORDERS) return 'tooManyOrders';

  let refundPaisa: bigint | null = null;
  if (draft.refundOverride.trim() !== '') {
    const normalized = normalizeAdminMoneyInput(draft.refundOverride);
    if (normalized === null) return 'refundOverrideInvalid';
    refundPaisa = moneyStringToPaisa(normalized);
  }
  let adjustmentPaisa = 0n;
  if (draft.adjustment.trim() !== '') {
    const normalized = normalizeAdminMoneyInput(draft.adjustment, true);
    if (normalized === null) return 'adjustmentInvalid';
    adjustmentPaisa = moneyStringToPaisa(normalized);
    const grossPaisa = moneyStringToPaisa(draft.grossAmount);
    if (adjustmentPaisa > grossPaisa || adjustmentPaisa < -grossPaisa) {
      return 'adjustmentExceedsGross';
    }
  }
  // Final-net preview (T9.09): storeNet − refund deduction +
  // adjustment, exactly the API's gross − commission − refund +
  // adjustment. An override replaces the processed-refund deduction,
  // so both paths are pre-judged now — previously an override that
  // drove the net negative was only refused by the server.
  const deductionPaisa = refundPaisa ?? moneyStringToPaisa(draft.refundedAmount);
  const net = moneyStringToPaisa(draft.storeNetAmount) - deductionPaisa + adjustmentPaisa;
  if (net < 0n) return 'netNegative';
  if (validateReason(draft.note, false) !== null) return 'noteTooLong';
  return null;
}

export interface SettlementCreatePreview {
  /** Refund deduction that will apply (override or processed total). */
  refundDeduction: string;
  /** Signed adjustment that will apply ('0.00' when blank). */
  adjustment: string;
  /** storeNet − deduction + adjustment; may be negative pre-validation. */
  finalNet: string;
}

/**
 * Exact final-net preview for the create form (T9.09), or null when
 * the override/adjustment text is not valid money yet (the form
 * shows field validation on submit; the preview simply hides).
 * Server header totals stay authoritative once created.
 */
export function settlementCreatePreview(
  totals: Pick<CandidateSelectionTotals, 'storeNetAmount' | 'refundedAmount'>,
  refundOverride: string,
  adjustment: string,
): SettlementCreatePreview | null {
  let deduction = totals.refundedAmount;
  if (refundOverride.trim() !== '') {
    const normalized = normalizeAdminMoneyInput(refundOverride);
    if (normalized === null) return null;
    deduction = normalized;
  }
  let adjustmentAmount = '0.00';
  if (adjustment.trim() !== '') {
    const normalized = normalizeAdminMoneyInput(adjustment, true);
    if (normalized === null) return null;
    adjustmentAmount = normalized;
  }
  const finalNet =
    moneyStringToPaisa(totals.storeNetAmount) -
    moneyStringToPaisa(deduction) +
    moneyStringToPaisa(adjustmentAmount);
  return {
    refundDeduction: deduction,
    adjustment: adjustmentAmount,
    finalNet: paisaToMoneyString(finalNet),
  };
}

/** Process/fail from pending/processing; paid/failed are final. */
export function settlementDecidable(status: 'pending' | 'processing' | 'paid' | 'failed'): boolean {
  return status === 'pending' || status === 'processing';
}

// ---- returns queue (T7.04 list, T5.06 decisions) ------------------------------------------

/** Admin approve/reject override applies while requested. */
export function returnDecidable(status: ReturnSummary['status']): boolean {
  return status === 'requested';
}
