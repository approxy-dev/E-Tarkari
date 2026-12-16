import type { ApiSchema } from '@etarkari/shared/api-types';
import { moneyToPaisa } from './discovery';

/**
 * Redesign Phase E pure logic for E-Rider: KYC registration steps,
 * available-package sorting/reservation countdown, earning
 * breakdown and the COD ledger view. Kept out of components so
 * every money/state rule is unit-testable; figures shown are
 * always the server's.
 */

export type RiderRegistration = ApiSchema<'RiderRegistration'>;
export type AvailablePackage = ApiSchema<'AvailablePackage'>;
export type AvailablePackages = ApiSchema<'AvailablePackages'>;
export type CodLedger = ApiSchema<'CodLedger'>;
export type EarningBreakdown = ApiSchema<'EarningBreakdown'>;

/** Consent text version recorded with the registration draft. */
export const RIDER_CONSENT_VERSION = 'rider-kyc-consent-v1';

export type RegistrationStep = 1 | 2 | 3;

export interface RegistrationForm {
  fullName: string;
  addressText: string;
  latitude: string;
  longitude: string;
  citizenshipNumber: string;
  licenseNumber: string;
  licenseExpiry: string;
  vehicleType: 'bicycle' | 'motorcycle' | 'scooter' | 'electric_bike';
  vehicleNumber: string;
  consent: boolean;
}

export function emptyRegistrationForm(): RegistrationForm {
  return {
    fullName: '',
    addressText: '',
    latitude: '',
    longitude: '',
    citizenshipNumber: '',
    licenseNumber: '',
    licenseExpiry: '',
    vehicleType: 'motorcycle',
    vehicleNumber: '',
    consent: false,
  };
}

/** Hydrates the form from a saved draft (identity numbers stay masked/blank-to-keep). */
export function registrationFormFromDraft(
  draft: RiderRegistration | null,
  fallbackName: string,
): RegistrationForm {
  const base = emptyRegistrationForm();
  if (draft === null) return { ...base, fullName: fallbackName };
  return {
    ...base,
    fullName: draft.fullName ?? fallbackName,
    addressText: draft.addressText ?? '',
    latitude: draft.latitude === null ? '' : String(draft.latitude),
    longitude: draft.longitude === null ? '' : String(draft.longitude),
    licenseExpiry: draft.licenseExpiry ?? '',
    vehicleType: draft.vehicleType ?? 'motorcycle',
    vehicleNumber: draft.vehicleNumber ?? '',
    consent: draft.consentAt !== null,
  };
}

/** Which step to resume on: the draft's saved step, clamped to 1–3. */
export function resumeStep(draft: RiderRegistration | null): RegistrationStep {
  if (draft === null) return 1;
  if (draft.currentStep >= 3) return 3;
  if (draft.currentStep === 2) return 2;
  return 1;
}

export type RegistrationField =
  | 'fullName'
  | 'addressText'
  | 'pin'
  | 'citizenshipNumber'
  | 'licenseNumber'
  | 'licenseExpiry'
  | 'vehicleNumber'
  | 'consent';

/**
 * Step completeness for the Continue button. Identity numbers are
 * required on first entry; when the draft already holds a masked
 * number, blank means keep (the server judges the real value).
 */
export function registrationStepProblems(
  form: RegistrationForm,
  step: RegistrationStep,
  draft: RiderRegistration | null,
): RegistrationField[] {
  const problems: RegistrationField[] = [];
  if (step === 1) {
    if (form.fullName.trim().length < 2) problems.push('fullName');
    if (form.addressText.trim() === '') problems.push('addressText');
    const lat = Number(form.latitude);
    const lng = Number(form.longitude);
    if (
      form.latitude.trim() === '' ||
      form.longitude.trim() === '' ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < 26.3 ||
      lat > 30.5 ||
      lng < 80 ||
      lng > 88.3
    ) {
      problems.push('pin');
    }
  }
  if (step === 2) {
    if (form.citizenshipNumber.trim() === '' && (draft?.citizenshipNumberMasked ?? null) === null) {
      problems.push('citizenshipNumber');
    }
    if (form.licenseNumber.trim() === '' && (draft?.licenseNumberMasked ?? null) === null) {
      problems.push('licenseNumber');
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.licenseExpiry.trim())) {
      problems.push('licenseExpiry');
    }
    if (form.vehicleNumber.trim().length < 2) problems.push('vehicleNumber');
  }
  if (step === 3 && !form.consent) problems.push('consent');
  return problems;
}

/** Draft-save body: only filled fields travel; blank identity = keep. */
export function registrationDraftBody(
  form: RegistrationForm,
  step: RegistrationStep,
): ApiSchema<'SaveRegistrationDraftBody'> {
  const body: ApiSchema<'SaveRegistrationDraftBody'> = { currentStep: step };
  if (form.fullName.trim() !== '') body.fullName = form.fullName.trim();
  if (form.addressText.trim() !== '') body.addressText = form.addressText.trim();
  const lat = Number(form.latitude);
  const lng = Number(form.longitude);
  if (form.latitude.trim() !== '' && Number.isFinite(lat)) body.latitude = lat;
  if (form.longitude.trim() !== '' && Number.isFinite(lng)) body.longitude = lng;
  if (form.citizenshipNumber.trim() !== '') {
    body.citizenshipNumber = form.citizenshipNumber.trim();
  }
  if (form.licenseNumber.trim() !== '') body.licenseNumber = form.licenseNumber.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(form.licenseExpiry.trim())) {
    body.licenseExpiry = form.licenseExpiry.trim();
  }
  body.vehicleType = form.vehicleType;
  if (form.vehicleNumber.trim() !== '') body.vehicleNumber = form.vehicleNumber.trim();
  if (form.consent) body.consentVersion = RIDER_CONSENT_VERSION;
  return body;
}

// ---- available packages ------------------------------------------------------

export type PackageSort = 'nearest' | 'earning';

export function sortPackages(
  packages: readonly AvailablePackage[],
  sort: PackageSort,
): AvailablePackage[] {
  const copy = [...packages];
  if (sort === 'nearest') {
    return copy.sort((a, b) => a.distanceToStoreM - b.distanceToStoreM);
  }
  const earning = (pkg: AvailablePackage) => moneyToPaisa(pkg.earning.totalAmount) ?? 0n;
  return copy.sort((a, b) => (earning(a) > earning(b) ? -1 : earning(a) < earning(b) ? 1 : 0));
}

/** Reservation countdown `MM:SS`, or null once expired/invalid. */
export function reservationCountdown(expiresAt: string, nowMs: number): string | null {
  const end = Date.parse(expiresAt);
  if (Number.isNaN(end) || end <= nowMs) return null;
  const totalSeconds = Math.floor((end - nowMs) / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/** Packages minus ones just confirm-taken locally (stale-card guard). */
export function withoutTakenPackages(
  packages: readonly AvailablePackage[],
  takenIds: ReadonlySet<string>,
): AvailablePackage[] {
  return packages.filter((pkg) => !takenIds.has(pkg.orderId));
}

/** Packages with just-released reservations cleared locally. */
export function withReleasedReservations(
  packages: readonly AvailablePackage[],
  releasedIds: ReadonlySet<string>,
): AvailablePackage[] {
  return packages.map((pkg) =>
    releasedIds.has(pkg.orderId) && pkg.reservation !== null ? { ...pkg, reservation: null } : pkg,
  );
}

/** True when the rider may reserve another package (cap from the API). */
export function canReserveMore(activePackages: number, maxActivePackages: number): boolean {
  return activePackages < maxActivePackages;
}

// ---- COD ledger ----------------------------------------------------------------

export interface CodView {
  held: string;
  pendingDeposit: string;
  collected: string;
  deposited: string;
  overdue: boolean;
  /** Deposit deadline label hour, e.g. 21 → "9 PM" via the caller. */
  deadlineHour: number;
  capAmount: string;
  /** 0–100 of the cash cap currently held. */
  capPercent: number;
  /** Depositable now: held minus pending deposits, never negative. */
  depositable: string;
}

export function codView(ledger: CodLedger): CodView {
  const held = moneyToPaisa(ledger.codHeld) ?? 0n;
  const pending = moneyToPaisa(ledger.codPendingDeposit) ?? 0n;
  const cap = moneyToPaisa(ledger.capAmount) ?? 0n;
  const depositablePaisa = held > pending ? held - pending : 0n;
  return {
    held: ledger.codHeld,
    pendingDeposit: ledger.codPendingDeposit,
    collected: ledger.codCollected,
    deposited: ledger.codDeposited,
    overdue: ledger.overdue,
    deadlineHour: ledger.depositDeadlineHour,
    capAmount: ledger.capAmount,
    capPercent: cap > 0n ? Math.min(100, Number((held * 100n) / cap)) : 0,
    depositable: `${(depositablePaisa / 100n).toString()}.${(depositablePaisa % 100n)
      .toString()
      .padStart(2, '0')}`,
  };
}

/** Judges a deposit amount against the depositable cash. */
export function judgeDepositAmount(raw: string, depositable: string): string | null {
  const paisa = moneyToPaisa(raw.trim().replace(/,/g, ''));
  const max = moneyToPaisa(depositable);
  if (paisa === null || max === null || paisa <= 0n || paisa > max) return null;
  return `${(paisa / 100n).toString()}.${(paisa % 100n).toString().padStart(2, '0')}`;
}

/** 21 → "9 PM", 12 → "12 PM", 0 → "12 AM" (deadline label). */
export function deadlineLabel(hour: number): string {
  const normalized = ((hour % 24) + 24) % 24;
  if (normalized === 0) return '12 AM';
  if (normalized === 12) return '12 PM';
  return normalized < 12 ? `${normalized} AM` : `${normalized - 12} PM`;
}

// ---- earnings --------------------------------------------------------------------

/** Sum of earning totals for a Kathmandu day string (YYYY-MM-DD). */
export function earningsTotalForDay(
  earnings: readonly { createdAt: string; totalAmount: string }[],
  day: string,
): string {
  let total = 0n;
  for (const earning of earnings) {
    // Kathmandu is UTC+5:45; shift then take the date part.
    const at = Date.parse(earning.createdAt);
    if (Number.isNaN(at)) continue;
    const shifted = new Date(at + (5 * 60 + 45) * 60_000).toISOString().slice(0, 10);
    if (shifted === day) total += moneyToPaisa(earning.totalAmount) ?? 0n;
  }
  return `${(total / 100n).toString()}.${(total % 100n).toString().padStart(2, '0')}`;
}

/** Last-7-days earning totals (oldest first) for the weekly bars. */
export function weeklyEarnings(
  earnings: readonly { createdAt: string; totalAmount: string }[],
  today: string,
): Array<{ day: string; total: string }> {
  const days: Array<{ day: string; total: string }> = [];
  const base = Date.parse(`${today}T00:00:00Z`);
  for (let offset = 6; offset >= 0; offset -= 1) {
    const day = new Date(base - offset * 86_400_000).toISOString().slice(0, 10);
    days.push({ day, total: earningsTotalForDay(earnings, day) });
  }
  return days;
}
