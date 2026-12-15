import type { ApiSchema } from '@etarkari/shared/api-types';
import { DEFAULT_TIMEZONE } from '@etarkari/shared/constants';
import {
  RIDER_DOC_TYPES,
  VEHICLE_TYPES,
  type RiderDocType,
  type VehicleType,
} from '@etarkari/shared/enums';
import { localizeDigits, toAsciiDigits } from '@etarkari/shared/i18n';
import type { Locale } from './i18n';
import { isUsablePin, parseManualPin } from './location';

/**
 * Rider onboarding/KYC logic (T10.06): the pure decisions behind
 * the rider gate, the onboarding/edit form, the document
 * checklist and the online toggle — mirroring the API rules
 * (phase6-notes §1–§3) so the app refuses exactly what the API
 * would refuse, in the rider's language, before a byte moves.
 *
 * Ground truth this module encodes (checked against the typed
 * client and the API schemas, not assumed):
 *   - There is no "submit for review" endpoint. `POST /me/rider`
 *     creates the profile already `pending`; documents attach
 *     afterwards, one per docType, and attaching/replacing a
 *     document (or editing identity/vehicle/licence fields) on a
 *     non-pending profile returns KYC to `pending` and forces
 *     the rider offline. The "submit" the rider sees is therefore
 *     create/patch + attach the required documents; approval is
 *     the admin's act, and it never puts the rider online.
 *   - Required documents for approval are `nid_front` + `license`
 *     present and not rejected (admin-riders.rules.ts, T6.02).
 *     `nid_back`, `vehicle_registration` and `selfie` are
 *     optional. A required document still `pending` does not
 *     block approval — the profile decision is the review.
 *   - Payout method/account is NOT part of onboarding: there is
 *     no such field on CreateRiderBody/UpdateRiderBody. The
 *     account reference is collected per payout request
 *     (T6.08, mobile T10.08), stored encrypted and answered only
 *     masked. Nothing here invents an onboarding payout field.
 *   - Identity numbers cross once, inbound only. Responses carry
 *     `****1234` masked forms; the edit form starts those fields
 *     blank (blank = keep), and a submitted value is never shown
 *     back, persisted or logged.
 *   - Going online needs approved KYC plus a fresh pin: the
 *     online body may carry the pin, otherwise a ping within
 *     five minutes must exist (T6.03). Location streaming is
 *     T10.07; the toggle here takes one fix (GPS seam) or an
 *     explicitly chosen manual pin and makes the real call.
 */

export type RiderProfile = ApiSchema<'RiderProfile'>;
export type RiderDocument = ApiSchema<'RiderDocument'>;
export type CreateRiderBody = ApiSchema<'CreateRiderBody'>;
export type UpdateRiderBody = ApiSchema<'UpdateRiderBody'>;
export type RiderAvailability = ApiSchema<'RiderAvailability'>;
export type KycStatus = RiderProfile['kycStatus'];
export type RiderStatus = RiderProfile['status'];
export type { RiderDocType, VehicleType };

export const RIDER_VEHICLE_TYPES: readonly VehicleType[] = VEHICLE_TYPES;
export const RIDER_DOCUMENT_TYPES: readonly RiderDocType[] = RIDER_DOC_TYPES;

/** The documents approval requires (T6.02 decision, mirrored). */
export const REQUIRED_RIDER_DOC_TYPES: readonly RiderDocType[] = ['nid_front', 'license'];

// ---- status gate ----------------------------------------------------------------

/**
 * Which rider home the profile state earns. `null` profile is the
 * API's 404 before onboarding. Pending splits on the checklist:
 * documents incomplete is still the rider's move, complete is
 * the reviewer's.
 */
export type RiderGate =
  'onboarding' | 'pending-documents' | 'pending-review' | 'rejected' | 'expired' | 'approved';

export function riderGate(profile: RiderProfile | null): RiderGate {
  if (profile === null) return 'onboarding';
  switch (profile.kycStatus) {
    case 'pending':
      return documentChecklist(profile.documents).completeForApproval
        ? 'pending-review'
        : 'pending-documents';
    case 'rejected':
      return 'rejected';
    case 'expired':
      return 'expired';
    case 'approved':
      return 'approved';
  }
}

/** Whether the status screen should keep polling for a decision. */
export function shouldPollRiderStatus(gate: RiderGate): boolean {
  return gate === 'pending-review' || gate === 'pending-documents';
}

/** Status poll cadence while KYC is pending (reads allow 120/min). */
export const RIDER_STATUS_POLL_MS = 20_000;

// ---- document checklist -----------------------------------------------------------

export type DocumentRowState = 'missing' | KycStatus;

export interface DocumentChecklistRow {
  docType: RiderDocType;
  required: boolean;
  /** Attached review status, or 'missing' when nothing is attached. */
  state: DocumentRowState;
  uploadId: string | null;
  createdAt: string | null;
}

export interface DocumentChecklist {
  rows: DocumentChecklistRow[];
  /** Required types with nothing attached (approval would 422). */
  missingRequired: RiderDocType[];
  /** Required types a reviewer rejected (approval would 422). */
  rejectedRequired: RiderDocType[];
  /**
   * The admin approval judgement (T6.02): every required type
   * present and none rejected. Pending/approved/expired required
   * documents do not block — the profile decision is the review,
   * and a lapsed licence date is judged separately there.
   */
  completeForApproval: boolean;
  attachedCount: number;
}

export function documentChecklist(documents: readonly RiderDocument[]): DocumentChecklist {
  const byType = new Map(documents.map((doc) => [doc.docType, doc]));
  const rows = RIDER_DOCUMENT_TYPES.map((docType) => {
    const doc = byType.get(docType);
    return {
      docType,
      required: REQUIRED_RIDER_DOC_TYPES.includes(docType),
      state: doc === undefined ? ('missing' as const) : doc.status,
      uploadId: doc?.uploadId ?? null,
      createdAt: doc?.createdAt ?? null,
    };
  });
  const missingRequired = rows
    .filter((row) => row.required && row.state === 'missing')
    .map((row) => row.docType);
  const rejectedRequired = rows
    .filter((row) => row.required && row.state === 'rejected')
    .map((row) => row.docType);
  return {
    rows,
    missingRequired,
    rejectedRequired,
    completeForApproval: missingRequired.length === 0 && rejectedRequired.length === 0,
    attachedCount: documents.length,
  };
}

// ---- document upload judgement ------------------------------------------------------

/**
 * The `rider_document` upload grant (T3.02): private, 10 MiB,
 * JPEG/PNG/WebP/PDF, magic-byte checked at confirm. The photo
 * picker only ever yields images; PDF is admitted here because
 * the grant allows it, for whenever a document picker exists.
 */
export const RIDER_DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;
export const RIDER_DOCUMENT_TYPES_ACCEPTED = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
] as const;
export type RiderDocumentContentType = (typeof RIDER_DOCUMENT_TYPES_ACCEPTED)[number];

export function judgeRiderDocument(file: {
  type: string | null;
  size: number | null;
}): file is { type: RiderDocumentContentType; size: number } {
  return (
    file.type !== null &&
    (RIDER_DOCUMENT_TYPES_ACCEPTED as readonly string[]).includes(file.type) &&
    file.size !== null &&
    file.size > 0 &&
    file.size <= RIDER_DOCUMENT_MAX_BYTES
  );
}

// ---- identity / vehicle canonicalisation (mirrors rider.rules.ts) -------------------

const SEPARATORS = /[\s\-/.]/g;

/**
 * Canonical citizenship/licence number, or null. Devanagari digits
 * are converted first (the API speaks ASCII; a Nepali keyboard
 * produces ०–९), then the API's rule exactly: uppercase, strip
 * spaces/hyphens/slashes/dots, 5–30 ASCII letters/digits. The
 * schema also bounds the typed value to 5–40 trimmed characters.
 */
export function canonicalIdentityNumber(input: string): string | null {
  const typed = toAsciiDigits(input).trim();
  if (typed.length < 5 || typed.length > 40) return null;
  const canonical = typed.toUpperCase().replace(SEPARATORS, '');
  if (!/^[A-Z0-9]{5,30}$/.test(canonical)) return null;
  return canonical;
}

/**
 * Canonical vehicle number, or null. Devanagari digits convert to
 * ASCII so the same plate typed two ways is one number under the
 * UNIQUE column; Devanagari letters stay (plates are written in
 * them). Typed bound 2–40, canonical 2–30 Unicode
 * letters/marks/numbers — the API's rule. Required for every
 * vehicle type, bicycles included (frame/identifying number);
 * the column is NOT NULL UNIQUE, so a shared placeholder would
 * collide for the second bicycle rider.
 */
export function canonicalVehicleNumber(input: string): string | null {
  const typed = toAsciiDigits(input).trim();
  if (typed.length < 2 || typed.length > 40) return null;
  const canonical = typed.toUpperCase().replace(SEPARATORS, '');
  if (!/^[\p{L}\p{M}\p{N}]{2,30}$/u.test(canonical)) return null;
  return canonical;
}

/** `****1234` from a canonical number — the only form ever shown. */
export function maskIdentityNumber(canonical: string): string {
  return `****${canonical.slice(-4)}`;
}

/**
 * A masked number as the rider sees it: digits localised, the
 * mask untouched. The input is the API's masked form; this never
 * unmasks anything.
 */
export function maskedDisplay(masked: string | null, locale: Locale): string {
  // Null when stored ciphertext cannot be decrypted (fix 2).
  return masked === null ? '—' : localizeDigits(masked, locale === 'ne');
}

/** Vehicle number display: canonical form, digits localised. */
export function vehicleDisplay(vehicleNumber: string, locale: Locale): string {
  return localizeDigits(vehicleNumber, locale === 'ne');
}

// ---- licence expiry (mirrors rider.rules.ts) ----------------------------------------

/** The Kathmandu calendar date `now` falls on, `YYYY-MM-DD`. */
export function kathmanduDate(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: DEFAULT_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Whether `YYYY-MM-DD` is a real calendar date (2030-02-31 is not). */
export function isCalendarDate(date: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (match === null) return false;
  const [, year, month, day] = match.map(Number) as [number, number, number, number];
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

export type LicenceExpiryVerdict = 'ok' | 'format' | 'not-future' | 'too-far';

/**
 * Licence expiry as typed (Devanagari digits accepted): real
 * `YYYY-MM-DD` date, strictly after today (Kathmandu) — expiring
 * today is already unusable — and at most twenty years out, the
 * API's sanity bound. Returns the normalised date when ok.
 */
export function judgeLicenceExpiry(
  input: string,
  today: string,
): { verdict: LicenceExpiryVerdict; date: string | null } {
  const date = toAsciiDigits(input).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !isCalendarDate(date)) {
    return { verdict: 'format', date: null };
  }
  if (date <= today) return { verdict: 'not-future', date: null };
  const maxYear = Number(today.slice(0, 4)) + 20;
  if (date > `${maxYear}${today.slice(4)}`) return { verdict: 'too-far', date: null };
  return { verdict: 'ok', date };
}

/** Whether an approved rider's licence date has already lapsed. */
export function licenceLapsedOn(licenseExpiry: string, today: string): boolean {
  return licenseExpiry <= today;
}

// ---- onboarding / edit form -----------------------------------------------------------

export interface RiderFormValues {
  addressText: string;
  latitude: string;
  longitude: string;
  /** Blank in edit mode = keep the current (masked) number. */
  citizenshipNumber: string;
  licenseNumber: string;
  licenseExpiry: string;
  vehicleType: VehicleType;
  vehicleNumber: string;
}

export type RiderFormField =
  'addressText' | 'pin' | 'citizenshipNumber' | 'licenseNumber' | 'licenseExpiry' | 'vehicleNumber';

export type RiderFormErrorKey =
  | 'addressRequired'
  | 'addressTooLong'
  | 'pinRequired'
  | 'citizenshipInvalid'
  | 'licenseInvalid'
  | 'licenseExpiryFormat'
  | 'licenseExpiryPast'
  | 'licenseExpiryTooFar'
  | 'vehicleNumberInvalid'
  | 'vehicleNumberBicycleRequired';

export type RiderFormErrors = Partial<Record<RiderFormField, RiderFormErrorKey>>;

export function emptyRiderForm(): RiderFormValues {
  return {
    addressText: '',
    latitude: '',
    longitude: '',
    citizenshipNumber: '',
    licenseNumber: '',
    licenseExpiry: '',
    vehicleType: 'motorcycle',
    vehicleNumber: '',
  };
}

/**
 * Edit prefill: everything the API returns, identity numbers
 * blank — they are never returned, so there is nothing honest to
 * prefill; the masked form is shown as the "current" hint and
 * blank keeps it.
 */
export function riderFormFromProfile(profile: RiderProfile): RiderFormValues {
  return {
    addressText: profile.addressText,
    latitude: String(profile.latitude),
    longitude: String(profile.longitude),
    citizenshipNumber: '',
    licenseNumber: '',
    licenseExpiry: profile.licenseExpiry,
    vehicleType: profile.vehicleType,
    vehicleNumber: profile.vehicleNumber,
  };
}

interface JudgedFields {
  errors: RiderFormErrors;
  addressText: string;
  pin: { latitude: number; longitude: number } | null;
  citizenship: string | null;
  license: string | null;
  licenseExpiry: string | null;
  vehicleNumber: string | null;
}

function judgeFields(
  values: RiderFormValues,
  today: string,
  identityRequired: boolean,
): JudgedFields {
  const errors: RiderFormErrors = {};

  const addressText = values.addressText.trim();
  if (addressText === '') errors.addressText = 'addressRequired';
  else if (addressText.length > 500) errors.addressText = 'addressTooLong';

  const pin = parseManualPin(values.latitude, values.longitude, '');
  if (pin === null) errors.pin = 'pinRequired';

  const judgeIdentity = (
    raw: string,
    field: 'citizenshipNumber' | 'licenseNumber',
    errorKey: RiderFormErrorKey,
  ): string | null => {
    if (raw.trim() === '') {
      if (identityRequired) errors[field] = errorKey;
      return null;
    }
    const canonical = canonicalIdentityNumber(raw);
    if (canonical === null) errors[field] = errorKey;
    return canonical;
  };
  const citizenship = judgeIdentity(
    values.citizenshipNumber,
    'citizenshipNumber',
    'citizenshipInvalid',
  );
  const license = judgeIdentity(values.licenseNumber, 'licenseNumber', 'licenseInvalid');

  const expiry = judgeLicenceExpiry(values.licenseExpiry, today);
  if (expiry.verdict === 'format') errors.licenseExpiry = 'licenseExpiryFormat';
  else if (expiry.verdict === 'not-future') errors.licenseExpiry = 'licenseExpiryPast';
  else if (expiry.verdict === 'too-far') errors.licenseExpiry = 'licenseExpiryTooFar';

  const vehicleNumber = canonicalVehicleNumber(values.vehicleNumber);
  if (vehicleNumber === null) {
    errors.vehicleNumber =
      values.vehicleType === 'bicycle' && values.vehicleNumber.trim() === ''
        ? 'vehicleNumberBicycleRequired'
        : 'vehicleNumberInvalid';
  }

  return {
    errors,
    addressText,
    pin: pin === null ? null : { latitude: pin.latitude, longitude: pin.longitude },
    citizenship,
    license,
    licenseExpiry: expiry.date,
    vehicleNumber,
  };
}

export interface CreateJudgement {
  ok: boolean;
  errors: RiderFormErrors;
  body: CreateRiderBody | null;
}

/** Onboarding submit judgement: the exact CreateRiderBody, or field errors. */
export function judgeCreateRiderForm(values: RiderFormValues, today: string): CreateJudgement {
  const judged = judgeFields(values, today, true);
  if (
    Object.keys(judged.errors).length > 0 ||
    judged.pin === null ||
    judged.citizenship === null ||
    judged.license === null ||
    judged.licenseExpiry === null ||
    judged.vehicleNumber === null
  ) {
    return { ok: false, errors: judged.errors, body: null };
  }
  return {
    ok: true,
    errors: {},
    body: {
      addressText: judged.addressText,
      latitude: judged.pin.latitude,
      longitude: judged.pin.longitude,
      citizenshipNumber: judged.citizenship,
      licenseNumber: judged.license,
      licenseExpiry: judged.licenseExpiry,
      vehicleType: values.vehicleType,
      vehicleNumber: judged.vehicleNumber,
    },
  };
}

export interface EditJudgement {
  ok: boolean;
  errors: RiderFormErrors;
  /** Changed fields only; null when invalid or nothing changed. */
  body: UpdateRiderBody | null;
  /** True when the patch would return KYC to pending (identity/vehicle/licence). */
  resetsKyc: boolean;
}

/**
 * Edit/resubmit judgement: a changed-fields-only PATCH. Identity
 * numbers count as changed whenever re-entered (the full current
 * value is unknowable client-side; the API no-ops a same-value
 * resend). Address/home-pin-only edits never reset KYC; identity,
 * vehicle or licence edits do on a non-pending profile — the
 * form warns from `resetsKyc` before the rider confirms.
 */
export function judgeEditRiderForm(
  values: RiderFormValues,
  profile: RiderProfile,
  today: string,
): EditJudgement {
  const judged = judgeFields(values, today, false);
  if (Object.keys(judged.errors).length > 0 || judged.pin === null) {
    return { ok: false, errors: judged.errors, body: null, resetsKyc: false };
  }
  const body: UpdateRiderBody = {};
  if (judged.addressText !== profile.addressText) body.addressText = judged.addressText;
  if (judged.pin.latitude !== profile.latitude || judged.pin.longitude !== profile.longitude) {
    body.latitude = judged.pin.latitude;
    body.longitude = judged.pin.longitude;
  }
  if (judged.citizenship !== null) body.citizenshipNumber = judged.citizenship;
  if (judged.license !== null) body.licenseNumber = judged.license;
  if (judged.licenseExpiry !== null && judged.licenseExpiry !== profile.licenseExpiry) {
    body.licenseExpiry = judged.licenseExpiry;
  }
  if (values.vehicleType !== profile.vehicleType) body.vehicleType = values.vehicleType;
  if (judged.vehicleNumber !== null && judged.vehicleNumber !== profile.vehicleNumber) {
    body.vehicleNumber = judged.vehicleNumber;
  }
  const resetsKyc =
    body.citizenshipNumber !== undefined ||
    body.licenseNumber !== undefined ||
    body.licenseExpiry !== undefined ||
    body.vehicleType !== undefined ||
    body.vehicleNumber !== undefined;
  const changed = Object.keys(body).length > 0;
  return { ok: changed, errors: {}, body: changed ? body : null, resetsKyc };
}

/**
 * Server conflict codes → the field they belong to, so a taken
 * number lands under its own input (the bicycle frame-number
 * collision included) instead of only in a banner. The banner
 * still renders the dictionary message; it names no holder.
 */
export function conflictFieldForCode(code: string): RiderFormField | null {
  switch (code) {
    case 'CITIZENSHIP_TAKEN':
      return 'citizenshipNumber';
    case 'DRIVING_LICENSE_TAKEN':
      return 'licenseNumber';
    case 'VEHICLE_NUMBER_TAKEN':
      return 'vehicleNumber';
    default:
      return null;
  }
}

/** Server validation field names → form fields (pin is a pair). */
export function formFieldForServerField(field: string): RiderFormField | null {
  switch (field) {
    case 'addressText':
      return 'addressText';
    case 'latitude':
    case 'longitude':
      return 'pin';
    case 'citizenshipNumber':
      return 'citizenshipNumber';
    case 'licenseNumber':
      return 'licenseNumber';
    case 'licenseExpiry':
      return 'licenseExpiry';
    case 'vehicleNumber':
      return 'vehicleNumber';
    default:
      return null;
  }
}

// ---- availability toggle --------------------------------------------------------------

/**
 * What the online switch may do from this profile state. Only an
 * approved rider with an un-lapsed licence may go online (the API
 * answers KYC_REQUIRED otherwise, licence date included); busy
 * refuses both flips; going offline is never KYC-gated.
 */
export type AvailabilityAction =
  | { kind: 'go-online' }
  | { kind: 'go-offline' }
  | { kind: 'blocked'; reason: 'not-approved' | 'licence-lapsed' | 'busy' };

export function availabilityAction(profile: RiderProfile, today: string): AvailabilityAction {
  if (profile.status === 'busy') return { kind: 'blocked', reason: 'busy' };
  if (profile.status === 'online') return { kind: 'go-offline' };
  if (profile.kycStatus !== 'approved') return { kind: 'blocked', reason: 'not-approved' };
  if (licenceLapsedOn(profile.licenseExpiry, today)) {
    return { kind: 'blocked', reason: 'licence-lapsed' };
  }
  return { kind: 'go-online' };
}

/** Merges an availability answer into the profile the screens hold. */
export function applyAvailability(
  profile: RiderProfile,
  availability: RiderAvailability,
): RiderProfile {
  return { ...profile, status: availability.status, kycStatus: availability.kycStatus };
}

/** A pin the online call may carry: inside Nepal, or nothing. */
export function onlineBody(pin: { latitude: number; longitude: number } | null): {
  latitude?: number;
  longitude?: number;
} {
  if (pin === null || !isUsablePin(pin.latitude, pin.longitude)) return {};
  return { latitude: pin.latitude, longitude: pin.longitude };
}
