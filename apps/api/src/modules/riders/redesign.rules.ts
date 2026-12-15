import type { RiderDocType, VehicleType } from '@etarkari/shared/enums';

/**
 * Redesign Phase F pure rules: registration completeness, earning
 * breakdown arithmetic, reservation expiry, Rider Admin masking,
 * map deep-links and flash-deal discount. Money arithmetic is
 * BigInt paisa; the database remains the authority for amounts it
 * snapshots (0028), these rules render the same arithmetic for
 * estimates so the package card and the statement agree.
 */

/** Documents a submitted registration must carry (0025). */
export function requiredRegistrationDocuments(
  vehicleType: VehicleType | null,
): RiderDocType[] {
  const docs: RiderDocType[] = ['nid_front', 'nid_back', 'license', 'selfie'];
  // A bicycle has no registration plate to photograph; every
  // motorised vehicle must show the vehicle itself.
  if (vehicleType !== null && vehicleType !== 'bicycle') docs.push('vehicle_photo');
  return docs;
}

export interface RegistrationFacts {
  fullName: string | null;
  addressText: string | null;
  hasHomeLocation: boolean;
  hasCitizenship: boolean;
  hasLicense: boolean;
  licenseExpiry: string | null;
  vehicleType: VehicleType | null;
  vehicleNumber: string | null;
  consentVersion: string | null;
  documentTypes: readonly RiderDocType[];
}

/** Field names still missing before submit; empty means submittable. */
export function missingRegistrationFields(facts: RegistrationFacts): string[] {
  const missing: string[] = [];
  if (!facts.fullName) missing.push('fullName');
  if (!facts.addressText) missing.push('addressText');
  if (!facts.hasHomeLocation) missing.push('homeLocation');
  if (!facts.hasCitizenship) missing.push('citizenshipNumber');
  if (!facts.hasLicense) missing.push('licenseNumber');
  if (!facts.licenseExpiry) missing.push('licenseExpiry');
  if (!facts.vehicleType) missing.push('vehicleType');
  if (!facts.vehicleNumber) missing.push('vehicleNumber');
  if (!facts.consentVersion) missing.push('consent');
  const present = new Set(facts.documentTypes);
  for (const docType of requiredRegistrationDocuments(facts.vehicleType)) {
    if (!present.has(docType)) missing.push(`documents.${docType}`);
  }
  return missing;
}

/** Decimal string NPR to paisa (unsigned inputs only). */
export function moneyToPaisa(value: string): bigint {
  const [intPart = '0', fracPart = ''] = value.split('.');
  return BigInt(intPart || '0') * 100n + BigInt(fracPart.padEnd(2, '0').slice(0, 2) || '0');
}

export function paisaToMoney(paisa: bigint): string {
  const sign = paisa < 0n ? '-' : '';
  const abs = paisa < 0n ? -paisa : paisa;
  return `${sign}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

export interface Breakdown {
  deliveryFee: string;
  commissionPct: string;
  commissionAmount: string;
  bonusAmount: string;
  totalAmount: string;
}

/**
 * fee x pct/100 rounded half-up to paisa + bonus — the same
 * rounding PostgreSQL `round(numeric, 2)` applies in 0028.
 */
export function earningBreakdown(
  deliveryFee: string,
  commissionPct: string,
  bonus: string,
): Breakdown {
  const feePaisa = moneyToPaisa(deliveryFee);
  // pct with up to 2 decimals -> basis points of a percent.
  const pctBasis = moneyToPaisa(commissionPct); // 85.00 -> 8500
  const commissionPaisa = (feePaisa * pctBasis + 5000n) / 10000n;
  const bonusPaisa = moneyToPaisa(bonus);
  return {
    deliveryFee: paisaToMoney(feePaisa),
    commissionPct: paisaToMoney(pctBasis),
    commissionAmount: paisaToMoney(commissionPaisa),
    bonusAmount: paisaToMoney(bonusPaisa),
    totalAmount: paisaToMoney(commissionPaisa + bonusPaisa),
  };
}

/** Seconds left on a hold; negative once lapsed. */
export function reservationSecondsRemaining(expiresAt: Date, now: Date): number {
  return Math.floor((expiresAt.getTime() - now.getTime()) / 1000);
}

export function isReservationLive(
  status: string,
  expiresAt: Date,
  now: Date,
): boolean {
  return status === 'reserved' && expiresAt.getTime() > now.getTime();
}

/**
 * Rider Admin list masking: last 3 digits only (`***123`). The
 * rider's own profile keeps the last-4 mask; lists that show many
 * riders at once reveal less.
 */
export function maskIdentityNumberLast3(canonical: string): string {
  return `***${canonical.slice(-3)}`;
}

/**
 * Free maps deep-link (Boss decision: no embedded SDK/key for the
 * pilot). `geo:` opens the platform maps app on Android; the https
 * form is the universal fallback the clients choose between.
 */
export function mapDeepLink(latitude: number, longitude: number, label: string): string {
  const query = encodeURIComponent(label);
  return `https://www.google.com/maps/search/?api=1&query=${latitude},${longitude}&query_place_id=${query}`;
}

export function flashDiscountPct(originalPrice: string, dealPrice: string): number {
  const original = moneyToPaisa(originalPrice);
  if (original <= 0n) return 0;
  const deal = moneyToPaisa(dealPrice);
  return Number(((original - deal) * 100n) / original);
}

/** Whether a COD deposit amount may be submitted against cash held. */
export function judgeCodDeposit(
  amount: string,
  codHeld: string,
  pendingDeposit: string,
): { ok: true } | { ok: false; reason: 'not_positive' | 'exceeds_held' } {
  const amountPaisa = moneyToPaisa(amount);
  if (amountPaisa <= 0n) return { ok: false, reason: 'not_positive' };
  // Pending deposits already claim part of the held cash; counting
  // them stops two pending deposits double-spending one handful.
  if (amountPaisa + moneyToPaisa(pendingDeposit) > moneyToPaisa(codHeld)) {
    return { ok: false, reason: 'exceeds_held' };
  }
  return { ok: true };
}
