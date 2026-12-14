import type { ApiSchema } from '@etarkari/shared/api-types';
import { DISCOUNT_TYPES, type DiscountType } from '@etarkari/shared/enums';
import { toAsciiDigits } from '@etarkari/shared/i18n';
import type { StoreMembershipRole } from './nav';
import { normalizeMoneyInput } from './store';

/**
 * Store money logic (T9.05): the pure half of the offers editor, the
 * settlements list/detail and the sales report, kept out of the
 * components so validation mirrors the API rules (T4.06 offers,
 * T6.09 settlements, store sales report) and is unit-tested without
 * a DOM.
 *
 * Role mirror (checked against the API operation descriptions, which
 * are the x-roles contract):
 *   - offers: management reads answer any store member (plain staff
 *     included); create/update/deactivate are owner/manager, plain
 *     staff 403 — so staff see the list read-only, like catalog;
 *   - settlements: owner/manager only, plain staff 403 (financial
 *     visibility) — the nav hides the section and the URL answers
 *     the forbidden panel;
 *   - sales report: the endpoint itself answers plain staff too (it
 *     carries no commission/net figures), but the T9.01 nav decision
 *     treats it as a money page and hides it from staff — stricter
 *     UI, deliberate, recorded in phase9-notes §1/§5.
 *
 * Money is decimal strings end to end, compared/summed by scaling
 * to BigInt paisa (signed — adjustments and nets can be negative),
 * never through a float. Server totals are authoritative; the sums
 * here only cross-check display rows and build the CSV.
 */

export type Offer = ApiSchema<'OfferResponse'>;
export type CreateOfferBody = ApiSchema<'CreateOfferBody'>;
export type UpdateOfferBody = ApiSchema<'UpdateOfferBody'>;
export type Settlement = ApiSchema<'Settlement'>;
export type SettlementDetail = ApiSchema<'SettlementDetail'>;
export type SettlementItem = ApiSchema<'SettlementItem'>;
export type SalesReport = ApiSchema<'StoreSalesReport'>;
export type SalesDay = ApiSchema<'StoreSalesDay'>;
export type TopProduct = ApiSchema<'StoreTopProduct'>;

export { DISCOUNT_TYPES };
export type { DiscountType };

export type OfferApproval = Offer['approval'];
export type SettlementStatus = Settlement['status'];

export const OFFER_APPROVALS: readonly OfferApproval[] = ['pending', 'approved', 'rejected'];
export const SETTLEMENT_STATUSES: readonly SettlementStatus[] = [
  'pending',
  'processing',
  'paid',
  'failed',
];

/** API cap on offer targets (`MAX_OFFER_TARGETS`, offers.schema). */
export const MAX_OFFER_TARGETS = 100;

// ---- permissions (mirror the API; hiding is UX, the API re-checks) ----

/** Offer writes are owner/manager; plain staff read the management list. */
export function canWriteOffers(membership: StoreMembershipRole | null): boolean {
  return membership === 'owner' || membership === 'manager';
}

/** Settlements are owner/manager money; plain staff answer 403. */
export function canReadSettlements(membership: StoreMembershipRole | null): boolean {
  return membership === 'owner' || membership === 'manager';
}

/**
 * Sales page standing: owner/manager in the console even though the
 * endpoint would answer plain staff (T9.01 decision, stricter UI).
 */
export function canReadSales(membership: StoreMembershipRole | null): boolean {
  return membership === 'owner' || membership === 'manager';
}

// ---- signed money (BigInt paisa, never a float) -------------------------------

/**
 * Scales a canonical money string to signed BigInt paisa.
 * `"55.10"` → `5510n`, `"-5.50"` → `-550n`. Input is an API decimal
 * string (already canonical), not user typing.
 */
export function moneyStringToPaisa(value: string): bigint {
  const negative = value.startsWith('-');
  const [intPart = '0', fracPart = ''] = (negative ? value.slice(1) : value).split('.');
  const paisa = BigInt(intPart || '0') * 100n + BigInt(fracPart.padEnd(2, '0') || '0');
  return negative ? -paisa : paisa;
}

/** Inverse of {@link moneyStringToPaisa}: `-550n` → `"-5.50"`. */
export function paisaToMoneyString(paisa: bigint): string {
  const negative = paisa < 0n;
  const absolute = negative ? -paisa : paisa;
  const whole = absolute / 100n;
  const fraction = (absolute % 100n).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${whole.toString()}.${fraction}`;
}

/** Exact sum of API money strings, as a canonical money string. */
export function sumMoney(values: readonly string[]): string {
  return paisaToMoneyString(values.reduce((total, value) => total + moneyStringToPaisa(value), 0n));
}

// ---- Kathmandu wall-clock dates ------------------------------------------------

/**
 * Asia/Kathmandu is UTC+05:45 year-round (no DST), so wall-clock
 * conversion is fixed-offset arithmetic — no tz database needed and
 * no float. Offer windows are typed as Kathmandu local time (the
 * store's day), sent as ISO instants, and read back the same way.
 */
export const KATHMANDU_OFFSET_MINUTES = 5 * 60 + 45;

function pad2(value: number): string {
  return value.toString().padStart(2, '0');
}

/** `datetime-local` value (`YYYY-MM-DDTHH:mm`) for an ISO instant, Kathmandu time. */
export function instantToKathmanduInput(iso: string): string {
  const shifted = new Date(new Date(iso).getTime() + KATHMANDU_OFFSET_MINUTES * 60_000);
  return (
    `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}` +
    `T${pad2(shifted.getUTCHours())}:${pad2(shifted.getUTCMinutes())}`
  );
}

/**
 * ISO instant for a Kathmandu `datetime-local` value, or null when
 * the value is not a real calendar date/time. Seconds are `:00` —
 * the form's precision is minutes, and the API judges instants.
 */
export function kathmanduInputToInstant(value: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(toAsciiDigits(value).trim());
  if (match === null) return null;
  const [, year, month, day, hour, minute] = match.map(Number) as unknown as [
    string,
    number,
    number,
    number,
    number,
    number,
  ];
  const utcMs = Date.UTC(year, month - 1, day, hour, minute);
  const check = new Date(utcMs);
  // Reject overflowed components (2026-02-31, 24:00) instead of rolling.
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day ||
    check.getUTCHours() !== hour ||
    check.getUTCMinutes() !== minute
  ) {
    return null;
  }
  return new Date(utcMs - KATHMANDU_OFFSET_MINUTES * 60_000).toISOString();
}

/** Kathmandu calendar day (`YYYY-MM-DD`) containing an instant. */
export function kathmanduDay(instant: Date): string {
  const shifted = new Date(instant.getTime() + KATHMANDU_OFFSET_MINUTES * 60_000);
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`;
}

/** Adds whole days to a `YYYY-MM-DD` day (pure calendar arithmetic). */
export function addDays(day: string, days: number): string {
  const [year = 1970, month = 1, date = 1] = day.split('-').map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, date + days));
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`;
}

/** True for a real `YYYY-MM-DD` calendar day. */
export function isCalendarDay(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (match === null) return false;
  const [, year, month, day] = match.map(Number) as unknown as [string, number, number, number];
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

/** Inclusive day count of a range, or null when either day is invalid. */
export function rangeDayCount(from: string, to: string): number | null {
  if (!isCalendarDay(from) || !isCalendarDay(to)) return null;
  const start = Date.parse(`${from}T00:00:00.000Z`);
  const end = Date.parse(`${to}T00:00:00.000Z`);
  return Math.round((end - start) / 86_400_000) + 1;
}

// ---- offers ---------------------------------------------------------------------

export type OfferTargetKind = 'all' | 'products' | 'categories';

export interface OfferDraft {
  /** Empty string = auto-applied sale (no code). Stored upper-cased. */
  code: string;
  titleEn: string;
  titleNe: string;
  descriptionEn: string;
  descriptionNe: string;
  discountType: DiscountType;
  /** Percent or NPR decimal string as typed; ignored for free delivery. */
  discountValue: string;
  /** Empty string = no cap. Refused with free delivery (API rule). */
  maxDiscountAmount: string;
  /** Empty string = no minimum (`"0.00"`). */
  minOrderAmount: string;
  /** Kathmandu `datetime-local` values. */
  startsAt: string;
  endsAt: string;
  /** Empty string = unlimited total. */
  usageLimitTotal: string;
  /** Empty string = unlimited per customer; new offers start at `1`. */
  usageLimitPerUser: string;
  firstOrderOnly: boolean;
  isActive: boolean;
  targetKind: OfferTargetKind;
  targetIds: string[];
}

/** New-offer draft: starts now (Kathmandu), ends a week later. */
export function emptyOfferDraft(now: Date = new Date()): OfferDraft {
  const startIso = now.toISOString();
  const endIso = new Date(now.getTime() + 7 * 86_400_000).toISOString();
  return {
    code: '',
    titleEn: '',
    titleNe: '',
    descriptionEn: '',
    descriptionNe: '',
    discountType: 'percentage',
    discountValue: '',
    maxDiscountAmount: '',
    minOrderAmount: '',
    startsAt: instantToKathmanduInput(startIso),
    endsAt: instantToKathmanduInput(endIso),
    usageLimitTotal: '',
    usageLimitPerUser: '1',
    firstOrderOnly: false,
    isActive: true,
    targetKind: 'all',
    targetIds: [],
  };
}

export function offerDraftFrom(offer: Offer): OfferDraft {
  return {
    code: offer.code ?? '',
    titleEn: offer.titleEn,
    titleNe: offer.titleNe,
    descriptionEn: offer.descriptionEn ?? '',
    descriptionNe: offer.descriptionNe ?? '',
    discountType: offer.discountType,
    discountValue: offer.discountType === 'free_delivery' ? '' : trimDecimal(offer.discountValue),
    maxDiscountAmount: offer.maxDiscountAmount === null ? '' : trimDecimal(offer.maxDiscountAmount),
    minOrderAmount:
      moneyStringToPaisa(offer.minOrderAmount) === 0n ? '' : trimDecimal(offer.minOrderAmount),
    startsAt: instantToKathmanduInput(offer.startsAt),
    endsAt: instantToKathmanduInput(offer.endsAt),
    usageLimitTotal: offer.usageLimitTotal === null ? '' : String(offer.usageLimitTotal),
    usageLimitPerUser: offer.usageLimitPerUser === null ? '' : String(offer.usageLimitPerUser),
    firstOrderOnly: offer.firstOrderOnly,
    isActive: offer.isActive,
    targetKind:
      offer.appliesTo === 'products'
        ? 'products'
        : offer.appliesTo === 'categories'
          ? 'categories'
          : 'all',
    targetIds: offer.targets.map((target) => target.id),
  };
}

/** `"10.00"` → `"10"`, `"10.50"` → `"10.5"` for form display (value unchanged). */
export function trimDecimal(value: string): string {
  if (!value.includes('.')) return value;
  return value.replace(/\.?0+$/, '');
}

/** Field → dictionary suffix under `console.offers.validation.*`. */
export type OfferFieldErrors = Partial<Record<keyof OfferDraft, string>>;

const OFFER_CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

function usageLimit(raw: string): number | null | undefined {
  const value = toAsciiDigits(raw).trim();
  if (value === '') return null;
  if (!/^\d{1,7}$/.test(value)) return undefined;
  const parsed = Number(value);
  return parsed >= 1 && parsed <= 1_000_000 ? parsed : undefined;
}

/**
 * Mirrors the T4.06 merged-state rules (offers.rules + schema):
 * titles 1–150, descriptions ≤2000, code 3–40 of the allowed
 * alphabet, percentage in (0, 100], fixed above 0, free delivery
 * with no value and no cap, cap above 0, ends after starts, usage
 * limits 1–1,000,000 with per-user ≤ total and total not below the
 * already-used count, one target kind, ≤100 targets, no duplicates.
 * `usedCount` is the existing offer's count (0 on create).
 */
export function validateOfferDraft(draft: OfferDraft, usedCount = 0): OfferFieldErrors {
  const errors: OfferFieldErrors = {};

  const code = draft.code.trim();
  if (code !== '') {
    if (code.length < 3 || code.length > 40) errors.code = 'codeLength';
    else if (!OFFER_CODE_PATTERN.test(code)) errors.code = 'codeFormat';
  }
  for (const field of ['titleEn', 'titleNe'] as const) {
    if (draft[field].trim() === '') errors[field] = 'required';
    else if (draft[field].trim().length > 150) errors[field] = 'tooLong';
  }
  for (const field of ['descriptionEn', 'descriptionNe'] as const) {
    if (draft[field].trim().length > 2000) errors[field] = 'tooLong';
  }

  if (draft.discountType === 'free_delivery') {
    if (draft.maxDiscountAmount.trim() !== '') errors.maxDiscountAmount = 'freeDeliveryCap';
  } else {
    const value = normalizeMoneyInput(draft.discountValue);
    if (draft.discountValue.trim() === '') errors.discountValue = 'required';
    else if (value === null) errors.discountValue = 'moneyInvalid';
    else if (moneyStringToPaisa(value) <= 0n) {
      errors.discountValue =
        draft.discountType === 'percentage' ? 'percentageAboveZero' : 'fixedAboveZero';
    } else if (draft.discountType === 'percentage' && moneyStringToPaisa(value) > 10_000n) {
      errors.discountValue = 'percentageAbove100';
    }
    if (draft.maxDiscountAmount.trim() !== '') {
      const cap = normalizeMoneyInput(draft.maxDiscountAmount);
      if (cap === null) errors.maxDiscountAmount = 'moneyInvalid';
      else if (moneyStringToPaisa(cap) <= 0n) errors.maxDiscountAmount = 'capAboveZero';
    }
  }
  if (draft.minOrderAmount.trim() !== '' && normalizeMoneyInput(draft.minOrderAmount) === null) {
    errors.minOrderAmount = 'moneyInvalid';
  }

  const startsAt = kathmanduInputToInstant(draft.startsAt);
  const endsAt = kathmanduInputToInstant(draft.endsAt);
  if (startsAt === null) errors.startsAt = 'dateInvalid';
  if (endsAt === null) errors.endsAt = 'dateInvalid';
  else if (startsAt !== null && endsAt <= startsAt) errors.endsAt = 'endsAfterStarts';

  const total = usageLimit(draft.usageLimitTotal);
  const perUser = usageLimit(draft.usageLimitPerUser);
  if (total === undefined) errors.usageLimitTotal = 'usageInvalid';
  else if (total !== null && total < usedCount) errors.usageLimitTotal = 'totalBelowUsed';
  if (perUser === undefined) errors.usageLimitPerUser = 'usageInvalid';
  else if (total !== undefined && total !== null && perUser !== null && perUser > total) {
    errors.usageLimitPerUser = 'perUserExceedsTotal';
  }

  if (draft.targetKind !== 'all') {
    if (draft.targetIds.length === 0) errors.targetIds = 'targetsRequired';
    else if (draft.targetIds.length > MAX_OFFER_TARGETS) errors.targetIds = 'targetsTooMany';
    else if (new Set(draft.targetIds).size !== draft.targetIds.length) {
      errors.targetIds = 'targetsDuplicate';
    }
  }

  return errors;
}

function offerBodyFields(draft: OfferDraft) {
  const freeDelivery = draft.discountType === 'free_delivery';
  return {
    code: draft.code.trim() === '' ? null : draft.code.trim().toUpperCase(),
    titleEn: draft.titleEn.trim(),
    titleNe: draft.titleNe.trim(),
    descriptionEn: draft.descriptionEn.trim() === '' ? null : draft.descriptionEn.trim(),
    descriptionNe: draft.descriptionNe.trim() === '' ? null : draft.descriptionNe.trim(),
    discountType: draft.discountType,
    discountValue: freeDelivery ? '0.00' : (normalizeMoneyInput(draft.discountValue) as string),
    maxDiscountAmount:
      freeDelivery || draft.maxDiscountAmount.trim() === ''
        ? null
        : normalizeMoneyInput(draft.maxDiscountAmount),
    minOrderAmount:
      draft.minOrderAmount.trim() === ''
        ? '0.00'
        : (normalizeMoneyInput(draft.minOrderAmount) as string),
    startsAt: kathmanduInputToInstant(draft.startsAt) as string,
    endsAt: kathmanduInputToInstant(draft.endsAt) as string,
    usageLimitTotal: usageLimit(draft.usageLimitTotal) as number | null,
    usageLimitPerUser: usageLimit(draft.usageLimitPerUser) as number | null,
    firstOrderOnly: draft.firstOrderOnly,
    isActive: draft.isActive,
    targets:
      draft.targetKind === 'all'
        ? []
        : draft.targetIds.map((id) => ({
            type: draft.targetKind === 'products' ? ('product' as const) : ('category' as const),
            id,
          })),
  };
}

/**
 * Create body. `fundedBy` is never sent — store offers are always
 * store-funded and the API refuses `platform` from a store. Call
 * only with a draft {@link validateOfferDraft} accepted.
 */
export function buildCreateOfferBody(draft: OfferDraft): CreateOfferBody {
  return offerBodyFields(draft);
}

/**
 * Update body: the full merged state. The API compares values, so
 * restating unchanged fields is a no-op (no re-approval); a real
 * material change re-pends a store offer server-side, which the UI
 * warns about before saving an approved/rejected offer.
 */
export function buildUpdateOfferBody(draft: OfferDraft): UpdateOfferBody {
  return offerBodyFields(draft);
}

/**
 * Whether saving this draft over `offer` would be a material edit
 * (anything but an `isActive`-only toggle, and not a no-op) — the
 * mirror of `changedOfferFields`, so the form can warn that the
 * offer returns to pending approval. Compares canonical values.
 */
export function isMaterialOfferEdit(offer: Offer, draft: OfferDraft): boolean {
  const before = offerDraftFrom(offer);
  const moneyField = (a: string, b: string, emptyMeans: string): boolean => {
    const left = a.trim() === '' ? emptyMeans : normalizeMoneyInput(a);
    const right = b.trim() === '' ? emptyMeans : normalizeMoneyInput(b);
    return left !== right;
  };
  if (before.code.toUpperCase() !== draft.code.trim().toUpperCase()) return true;
  if (before.titleEn !== draft.titleEn.trim() || before.titleNe !== draft.titleNe.trim()) {
    return true;
  }
  if (
    before.descriptionEn !== draft.descriptionEn.trim() ||
    before.descriptionNe !== draft.descriptionNe.trim()
  ) {
    return true;
  }
  if (before.discountType !== draft.discountType) return true;
  if (
    draft.discountType !== 'free_delivery' &&
    moneyField(before.discountValue, draft.discountValue, '')
  ) {
    return true;
  }
  if (moneyField(before.maxDiscountAmount, draft.maxDiscountAmount, '')) return true;
  if (moneyField(before.minOrderAmount, draft.minOrderAmount, '0.00')) return true;
  if (before.startsAt !== draft.startsAt || before.endsAt !== draft.endsAt) return true;
  if (usageLimit(before.usageLimitTotal) !== usageLimit(draft.usageLimitTotal)) return true;
  if (usageLimit(before.usageLimitPerUser) !== usageLimit(draft.usageLimitPerUser)) return true;
  if (before.firstOrderOnly !== draft.firstOrderOnly) return true;
  if (before.targetKind !== draft.targetKind) return true;
  const beforeTargets = [...before.targetIds].sort().join(',');
  const draftTargets = [...draft.targetIds].sort().join(',');
  return beforeTargets !== draftTargets;
}

export type OfferWindowState = 'upcoming' | 'live' | 'expired';

/** Where an offer sits in its validity window at `now`. */
export function offerWindowState(offer: Offer, now: Date = new Date()): OfferWindowState {
  const at = now.getTime();
  if (at < new Date(offer.startsAt).getTime()) return 'upcoming';
  if (at > new Date(offer.endsAt).getTime()) return 'expired';
  return 'live';
}

/**
 * One-line discount descriptor for list rendering; the component
 * turns it into localised text. `value` is the canonical decimal
 * string (percent or NPR), trimmed for display.
 */
export function offerDiscountDescriptor(offer: Offer): {
  type: DiscountType;
  value: string;
  cap: string | null;
} {
  return {
    type: offer.discountType,
    value: trimDecimal(offer.discountValue),
    cap: offer.maxDiscountAmount === null ? null : trimDecimal(offer.maxDiscountAmount),
  };
}

/** Server validation rule → `console.offers.validation.*` suffix. */
export const OFFER_SERVER_RULE_KEYS: Record<string, string> = {
  required: 'required',
  too_big: 'tooLong',
  too_small: 'codeLength',
  invalid_format: 'codeFormat',
  percentage_must_be_above_zero: 'percentageAboveZero',
  percentage_above_100: 'percentageAbove100',
  fixed_must_be_above_zero: 'fixedAboveZero',
  free_delivery_value_must_be_zero: 'moneyInvalid',
  free_delivery_cap_not_allowed: 'freeDeliveryCap',
  must_be_above_zero: 'capAboveZero',
  ends_must_be_after_starts: 'endsAfterStarts',
  per_user_exceeds_total: 'perUserExceedsTotal',
  total_below_used_count: 'totalBelowUsed',
  targets_mixed_types: 'targetsRequired',
  duplicate_target: 'targetsDuplicate',
  target_not_found: 'targetsRequired',
  target_not_in_store: 'targetsRequired',
};

// ---- settlements ------------------------------------------------------------------

/**
 * Cross-check of the DB-derived identity
 * `net = gross − commission − refunds + adjustment`, in exact paisa.
 * The server's figures render regardless; this only drives the
 * "figures reconcile" line, never a recomputed total.
 */
export function settlementReconciles(settlement: Settlement): boolean {
  const expected =
    moneyStringToPaisa(settlement.grossAmount) -
    moneyStringToPaisa(settlement.commissionAmount) -
    moneyStringToPaisa(settlement.refundAmount) +
    moneyStringToPaisa(settlement.adjustment);
  return expected === moneyStringToPaisa(settlement.netAmount);
}

/** Sum of the detail rows' net amounts (display cross-check only). */
export function settlementItemsNet(items: readonly SettlementItem[]): string {
  return sumMoney(items.map((item) => item.netAmount));
}

// ---- sales report -------------------------------------------------------------------

/** API range cap: at most 366 Kathmandu days, inclusive. */
export const MAX_SALES_RANGE_DAYS = 366;

export type SalesRangeError = 'dateInvalid' | 'rangeInverted' | 'rangeTooLong';

/** Mirrors the report endpoint's range rules (422 on violation). */
export function validateSalesRange(from: string, to: string): SalesRangeError | null {
  const days = rangeDayCount(from, to);
  if (days === null) return 'dateInvalid';
  if (days < 1) return 'rangeInverted';
  if (days > MAX_SALES_RANGE_DAYS) return 'rangeTooLong';
  return null;
}

/** Default range: the last 30 Kathmandu days ending today (the API default). */
export function defaultSalesRange(now: Date = new Date()): { from: string; to: string } {
  const to = kathmanduDay(now);
  return { from: addDays(to, -29), to };
}

/** Preset ranges ending today (Kathmandu). */
export function salesPresetRange(
  preset: 'last7' | 'last30' | 'last90',
  now: Date = new Date(),
): { from: string; to: string } {
  const to = kathmanduDay(now);
  const span = preset === 'last7' ? 6 : preset === 'last30' ? 29 : 89;
  return { from: addDays(to, -span), to };
}

/**
 * Cross-check: daily revenue rows sum to the server total exactly.
 * Totals render from the server either way (authoritative).
 */
export function salesDailySumsToTotal(report: SalesReport): boolean {
  return sumMoney(report.daily.map((day) => day.revenue)) === trimMoney(report.totals.revenue);
}

function trimMoney(value: string): string {
  return paisaToMoneyString(moneyStringToPaisa(value));
}

function csvCell(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/**
 * Client-side CSV of the already-fetched report (roadmap exit note:
 * exports beyond CSV of reports are out of scope; no new endpoint).
 * Daily rows plus a totals row; money stays the server's decimal
 * strings. Headers are fixed English column names — a data file,
 * not UI copy — matching the API field names.
 */
export function salesReportCsv(report: SalesReport): string {
  const lines = ['date,orders_placed,delivered_orders,revenue_npr'];
  for (const day of report.daily) {
    lines.push(
      [day.date, String(day.ordersPlaced), String(day.deliveredOrders), day.revenue]
        .map(csvCell)
        .join(','),
    );
  }
  lines.push(
    [
      `total_${report.from}_to_${report.to}`,
      String(report.totals.ordersPlaced),
      String(report.totals.deliveredOrders),
      report.totals.revenue,
    ]
      .map(csvCell)
      .join(','),
  );
  return `${lines.join('\n')}\n`;
}

export function salesReportCsvFilename(report: SalesReport): string {
  return `sales-${report.from}-to-${report.to}.csv`;
}
