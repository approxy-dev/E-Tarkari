import { DEFAULT_TIMEZONE } from '@etarkari/shared/constants';
import type { KycStatus } from '@etarkari/shared/enums';
import { AppError } from '../../common/errors/app-error.js';

/**
 * Rider onboarding rules (T6.01), as pure functions. Recorded in
 * `docs/phase6-notes.md` §1.
 *
 * ## Identity numbers are secrets with a canonical form
 *
 * A citizenship or license number is written many ways on paper
 * (`27-01-72-01234`, `27 01 72 01234`, `27017201234`). Duplicate
 * detection is an HMAC over the value, so the value must be
 * canonical before it is hashed or the same person onboards twice
 * by respelling their own number. {@link normalizeIdentityNumber}
 * uppercases and strips the separators people actually type
 * (spaces, hyphens, slashes, dots); what remains must be 5–30
 * ASCII letters/digits. The canonical form is what gets encrypted
 * — a KYC reviewer (T6.02) reads the digits, not the punctuation
 * the rider happened to type — and what the masked last-4 is taken
 * from. No stricter national format is enforced: citizenship and
 * license formats vary by district and era, and inventing one
 * would refuse real riders to catch typos the document review
 * catches anyway.
 *
 * The vehicle number is the one identity-adjacent value stored in
 * plaintext (the schema's `VARCHAR(30) UNIQUE`, shown to customers
 * at tracking time, T6.07), so it gets the same canonicalisation
 * for the same reason: uppercase, separators stripped, Unicode
 * letters/digits kept (plates are also written in Devanagari).
 * The stored/displayed form is the canonical compact form.
 *
 * ## Masking
 *
 * Responses carry `****1234` — the last four of the canonical
 * number, nothing else. The full number is never returned, logged
 * or audited (the logger redacts the body fields; the audit
 * payload names fields, never values, not even masked).
 */

/** Separators people type inside identity/vehicle numbers. */
const SEPARATORS = /[\s\-/.]/g;

/** Canonical citizenship/license number, or null when it cannot be one. */
export function normalizeIdentityNumber(input: string): string | null {
  const canonical = input.trim().toUpperCase().replace(SEPARATORS, '');
  if (!/^[A-Z0-9]{5,30}$/.test(canonical)) return null;
  return canonical;
}

/** Canonical vehicle number, or null. Unicode letters: Devanagari plates exist. */
export function normalizeVehicleNumber(input: string): string | null {
  const canonical = input.trim().toUpperCase().replace(SEPARATORS, '');
  // \p{M} for Devanagari vowel signs (बा = letter + mark).
  if (!/^[\p{L}\p{M}\p{N}]{2,30}$/u.test(canonical)) return null;
  return canonical;
}

/** `****1234`: the only form of an identity number that crosses the wire. */
export function maskIdentityNumber(canonical: string): string {
  return `****${canonical.slice(-4)}`;
}

/**
 * The calendar date `now` falls on in Kathmandu, as `YYYY-MM-DD`
 * (the batch-rules pattern; Nepal is UTC+05:45, so the UTC date
 * lags for the first 5¾ hours of every local day).
 */
export function kathmanduDate(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: DEFAULT_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Whether `YYYY-MM-DD` is a real calendar date (2028-02-31 is not). */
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

/**
 * Whether a license expiry (`YYYY-MM-DD`) is acceptable at
 * onboarding/patch: strictly after today (Kathmandu) — a license
 * expiring today is already unusable for review — and at most
 * twenty years out, a sanity bound against a mistyped century.
 * String comparison is exact for ISO dates.
 */
export function isAcceptableLicenseExpiry(expiry: string, today: string): boolean {
  if (expiry <= today) return false;
  const maxYear = Number(today.slice(0, 4)) + 20;
  return expiry <= `${maxYear}${today.slice(4)}`;
}

/**
 * The KYC gate T6.02/T6.03 build on: only an `approved` rider may
 * go online or be offered work. Everything else — `pending`,
 * `rejected`, `expired`, and no profile at all (`null`) — is the
 * one 403 `KYC_REQUIRED`, with the status in params so the client
 * can say which state to show (`not_onboarded` when there is no
 * profile to be pending). The DB backstops are
 * `chk_online_requires_kyc` and the assignment/order trigger prose,
 * both mapped to the same code in `db-error-mapper.ts`.
 */
export function assertKycApproved(kycStatus: KycStatus | null | undefined): void {
  if (kycStatus !== 'approved') {
    throw new AppError('KYC_REQUIRED', { kycStatus: kycStatus ?? 'not_onboarded' });
  }
}

/** Whether this KYC status may go online / take work. The boolean form of the gate. */
export function isKycApproved(kycStatus: KycStatus | null | undefined): boolean {
  return kycStatus === 'approved';
}

/**
 * Availability + location (T6.03), recorded in
 * `docs/phase6-notes.md` §3.
 *
 * Going online needs a *current* location, not merely a stored
 * one: dispatch (T6.04) ranks by `current_location`, and a pin
 * from yesterday would offer work to a rider who is nowhere near
 * it. Five minutes is the bound — long enough that a rider who
 * pinged, pocketed the phone and tapped "online" is not refused,
 * short enough that the pin still means "here". The online body
 * may carry a fresh pin instead (the mobile flow: one tap, one
 * GPS fix, one call), which is recorded exactly like a location
 * ping before the status flips.
 */
export const ONLINE_LOCATION_MAX_AGE_MINUTES = 5;

/**
 * `rider_location_history` appends at most one row per rider per
 * 30 seconds (roadmap T6.03). The throttle is judged in the
 * database against the last history row, under the rider row
 * lock — never trusted to the client — while `current_location`
 * still updates on every ping, so tracking stays live and only
 * the retained trail is sampled.
 */
export const LOCATION_HISTORY_THROTTLE_SECONDS = 30;

/** Whether a stored location is fresh enough to go online on. */
export function isLocationFresh(
  locationUpdatedAt: Date | null,
  now: Date,
  maxAgeMinutes: number = ONLINE_LOCATION_MAX_AGE_MINUTES,
): boolean {
  if (locationUpdatedAt === null) return false;
  const ageMs = now.getTime() - locationUpdatedAt.getTime();
  // A small future skew (clock drift between app and DB) is fresh,
  // not stale; the bound only refuses age.
  return ageMs <= maxAgeMinutes * 60 * 1000;
}

/**
 * Whether the licence is already unusable on `today` (Kathmandu):
 * the onboarding/approval boundary — expiry on or before today
 * refuses (`isAcceptableLicenseExpiry` requires strictly after
 * today) — so the expiry job and the online gate use the same
 * line the rest of the rider module already drew.
 */
export function isLicenseExpiredOn(licenseExpiry: string, today: string): boolean {
  return licenseExpiry <= today;
}
