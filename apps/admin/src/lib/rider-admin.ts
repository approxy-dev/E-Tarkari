import type { ApiSchema } from '@etarkari/shared/api-types';

/**
 * Rider Admin + flash-deal logic (redesign Phase D, on Phase F API).
 * Pure helpers so location age, SLA, commission-rule and flash-deal
 * validation are unit-tested without a DOM. Identity numbers only
 * ever arrive masked (`***123`); the full value comes solely from
 * the audit-logged reveal endpoint and is never stored here.
 */

export type RiderAdmin360 = ApiSchema<'RiderAdmin360'>;
export type RiderAdminList = ApiSchema<'RiderAdminList'>;
export type CodDeposit = ApiSchema<'CodDepositList'>['items'][number];
export type CommissionRule = ApiSchema<'CommissionRule'>;
export type FlashDeal = ApiSchema<'FlashDeal'>;
export type KycReasonCode = NonNullable<RiderAdmin360['rejectionReasonCode']>;

export const KYC_REASON_CODES: readonly KycReasonCode[] = [
  'document_unreadable',
  'document_mismatch',
  'license_expired',
  'vehicle_mismatch',
  'photo_unclear',
  'duplicate_account',
  'other',
];

/** Initials for the avatar disc (name itself is data, not copy). */
export function riderInitials(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  return parts
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

export type LocationAge =
  | { unit: 'unknown' }
  | { unit: 'now' }
  | { unit: 'minutes' | 'hours' | 'days'; value: number };

/** Bucket a location age for display; stale pins must read as stale. */
export function locationAge(ageSeconds: number | null): LocationAge {
  if (ageSeconds === null || ageSeconds < 0) return { unit: 'unknown' };
  if (ageSeconds < 90) return { unit: 'now' };
  if (ageSeconds < 3600) return { unit: 'minutes', value: Math.round(ageSeconds / 60) };
  if (ageSeconds < 86400) return { unit: 'hours', value: Math.round(ageSeconds / 3600) };
  return { unit: 'days', value: Math.round(ageSeconds / 86400) };
}

/** A pin older than 15 minutes is not "live" — tone it as a warning. */
export function locationIsStale(ageSeconds: number | null): boolean {
  return ageSeconds === null || ageSeconds > 15 * 60;
}

export type RiderTone = 'ok' | 'warn' | 'danger' | 'muted';

/** Status tone: KYC pending/rejected outranks availability. */
export function riderStatusTone(rider: Pick<RiderAdmin360, 'kycStatus' | 'riderStatus'>): RiderTone {
  if (rider.kycStatus === 'pending') return 'warn';
  if (rider.kycStatus === 'rejected' || rider.kycStatus === 'expired') return 'danger';
  if (rider.riderStatus === 'online') return 'ok';
  if (rider.riderStatus === 'busy') return 'warn';
  return 'muted';
}

/** COD held tone: overdue is the harvest-orange alert, zero is quiet. */
export function codTone(codHeld: string, codOverdue: boolean): RiderTone {
  if (codOverdue) return 'warn';
  return Number(codHeld) > 0 ? 'warn' : 'muted';
}

/** Riders currently carrying a package, from the 360 rows. */
export function deliveringCount(riders: readonly RiderAdmin360[]): number {
  return riders.filter((rider) => rider.currentOrderId !== null).length;
}

/** Masked identity check: only `***` + last 3 may render in lists. */
export function isMaskedIdentity(value: string | null): boolean {
  return value === null || /^\*\*\*.{1,3}$/.test(value);
}

export interface CommissionRuleInput {
  nameEn: string;
  nameNe: string;
  commissionPct: string;
  perDeliveryBonus: string;
  priority: string;
  zoneName: string;
  minDistanceM: string;
  maxDistanceM: string;
  peakStartHour: string;
  peakEndHour: string;
}

const DECIMAL = /^\d+(\.\d{1,2})?$/;
const INTEGER = /^\d+$/;

function optionalInt(value: string): number | null | undefined {
  const trimmed = value.trim();
  if (trimmed === '') return null;
  return INTEGER.test(trimmed) ? Number(trimmed) : undefined;
}

/**
 * Validate + shape a commission-rule body. Returns null when invalid
 * (the component shows one check-the-rule message; the API remains
 * the authority). Ranges must be ordered; peak hours are 0–23 and
 * come as a pair.
 */
export function commissionRuleBody(
  input: CommissionRuleInput,
  isActive: boolean,
): ApiSchema<'CommissionRuleBody'> | null {
  const pct = input.commissionPct.trim();
  const bonus = input.perDeliveryBonus.trim();
  if (input.nameEn.trim() === '' || input.nameNe.trim() === '') return null;
  if (!DECIMAL.test(pct) || Number(pct) > 100) return null;
  if (!DECIMAL.test(bonus)) return null;
  const priority = optionalInt(input.priority);
  const minDistanceM = optionalInt(input.minDistanceM);
  const maxDistanceM = optionalInt(input.maxDistanceM);
  const peakStartHour = optionalInt(input.peakStartHour);
  const peakEndHour = optionalInt(input.peakEndHour);
  if (
    priority === undefined ||
    minDistanceM === undefined ||
    maxDistanceM === undefined ||
    peakStartHour === undefined ||
    peakEndHour === undefined
  ) {
    return null;
  }
  if (minDistanceM !== null && maxDistanceM !== null && minDistanceM > maxDistanceM) return null;
  if ((peakStartHour === null) !== (peakEndHour === null)) return null;
  if (peakStartHour !== null && peakEndHour !== null) {
    if (peakStartHour > 23 || peakEndHour > 23 || peakStartHour >= peakEndHour) return null;
  }
  return {
    nameEn: input.nameEn.trim(),
    nameNe: input.nameNe.trim(),
    commissionPct: pct,
    perDeliveryBonus: bonus,
    priority: priority ?? 0,
    zoneName: input.zoneName.trim() === '' ? null : input.zoneName.trim(),
    minDistanceM,
    maxDistanceM,
    peakStartHour,
    peakEndHour,
    isActive,
  };
}

export type FlashDealState = 'live' | 'upcoming' | 'ended' | 'inactive';

/** Deal state from its window; inactive wins over the clock. */
export function flashDealState(
  deal: Pick<FlashDeal, 'isActive' | 'startsAt' | 'endsAt'>,
  now: Date = new Date(),
): FlashDealState {
  if (!deal.isActive) return 'inactive';
  if (now.getTime() < new Date(deal.startsAt).getTime()) return 'upcoming';
  if (now.getTime() >= new Date(deal.endsAt).getTime()) return 'ended';
  return 'live';
}

export interface FlashDealInput {
  storeId: string;
  variantId: string;
  titleEn: string;
  titleNe: string;
  dealPrice: string;
  startsAt: string;
  endsAt: string;
  stockLimit: string;
}

/** Validate + shape a flash-deal body (local datetime → ISO). */
export function flashDealBody(input: FlashDealInput): ApiSchema<'CreateFlashDealBody'> | null {
  const price = input.dealPrice.trim();
  if (
    input.storeId.trim() === '' ||
    input.variantId.trim() === '' ||
    input.titleEn.trim() === '' ||
    input.titleNe.trim() === '' ||
    !DECIMAL.test(price) ||
    Number(price) <= 0
  ) {
    return null;
  }
  const starts = new Date(input.startsAt);
  const ends = new Date(input.endsAt);
  if (Number.isNaN(starts.getTime()) || Number.isNaN(ends.getTime()) || ends <= starts) {
    return null;
  }
  const stock = optionalInt(input.stockLimit);
  if (stock === undefined || stock === 0) return null;
  return {
    storeId: input.storeId.trim(),
    variantId: input.variantId.trim(),
    titleEn: input.titleEn.trim(),
    titleNe: input.titleNe.trim(),
    dealPrice: price,
    startsAt: starts.toISOString(),
    endsAt: ends.toISOString(),
    stockLimit: stock,
  };
}

/**
 * Bar heights (0–100) for the dashboard revenue chart. Money strings
 * are parsed only to scale bars — displayed amounts always come from
 * the API strings via the money formatter, never recomputed.
 */
export function chartBarPercents(amounts: readonly string[]): number[] {
  const values = amounts.map((amount) => Math.max(0, Number(amount) || 0));
  const max = Math.max(...values, 0);
  if (max === 0) return values.map(() => 0);
  return values.map((value) => Math.max(value > 0 ? 4 : 0, Math.round((value / max) * 100)));
}

/** Kathmandu `YYYY-MM-DD` for a date offset from today (report ranges). */
export function kathmanduDayOffset(offsetDays: number, now: Date = new Date()): string {
  const shifted = new Date(now.getTime() + offsetDays * 86400000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kathmandu',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(shifted);
}
