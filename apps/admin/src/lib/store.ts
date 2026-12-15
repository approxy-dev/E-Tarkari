import type { ApiSchema } from '@etarkari/shared/api-types';
import { NEPAL_BOUNDS } from '@etarkari/shared/constants';
import { toAsciiDigits } from '@etarkari/shared/i18n';
import { normalizePhoneInput, type ConsoleRole } from './auth';
import type { StoreMembershipRole } from './nav';

/**
 * Store onboarding + settings logic (T9.02): the pure half of the
 * create form, profile editor, hours/tiers/zones editors and the
 * open/close state, kept out of the components so validation mirrors
 * the API rules (T3.03 lifecycle, T3.04 config, T3.10 approval) and is
 * unit-tested without a DOM.
 *
 * Decisions recorded in phase9-notes §2, in short:
 *   - no map library (no new deps): the pin is city presets + manual
 *     coordinates + browser geolocation, validated against Nepal
 *     bounds exactly like the API;
 *   - zones are a coordinate-list polygon editor (one `lat, lng` per
 *     line) because the API shape is a GeoJSON polygon, not radius
 *     zones; the ring is closed client-side and self-intersection is
 *     checked before submit (the DB checks it too);
 *   - delivery tiers are distance tiers in the API (`upToDistanceM` +
 *     `fee`); the min-subtotal / free-above knobs are store fields and
 *     live in the profile/delivery section as decimal strings.
 */

export type Store = ApiSchema<'StoreResponse'>;
export type CreateStoreBody = ApiSchema<'CreateStoreBody'>;
export type UpdateStoreBody = ApiSchema<'UpdateStoreBody'>;
export type StoreHours = ApiSchema<'StoreHoursResponse'>;
export type DeliveryTier = ApiSchema<'DeliveryTierResponse'>;
export type DeliveryZone = ApiSchema<'DeliveryZoneResponse'>;
export type UploadGrant = ApiSchema<'CreateUploadResponse'>;

// ---- permissions (mirror the API; hiding is UX, the API re-checks) ----

/** Only a `store_owner` account may register a store (T3.03). */
export function canCreateStore(role: ConsoleRole): boolean {
  return role === 'store_owner';
}

/** Profile PATCH is owner-only; manager/staff are read-only (T3.03). */
export function canEditProfile(membership: StoreMembershipRole | null): boolean {
  return membership === 'owner';
}

/** Hours/tiers/zones writes are owner/manager; plain staff read (T3.04). */
export function canEditConfig(membership: StoreMembershipRole | null): boolean {
  return membership === 'owner' || membership === 'manager';
}

/** Open/close is any staff of the store (T3.03). */
export function canToggleOpen(membership: StoreMembershipRole | null): boolean {
  return membership === 'owner' || membership === 'manager' || membership === 'staff';
}

// ---- slug -----------------------------------------------------------------

const RESERVED_SLUGS = new Set([
  'mine',
  'admin',
  'api',
  'new',
  'create',
  'edit',
  'settings',
  'staff',
  'open',
  'close',
  'login',
  'register',
  'support',
  'help',
  'etarkari',
]);

/**
 * The slug the API will derive from `nameEn` when none is supplied —
 * a faithful copy of `slugifyStoreName` (apps/api stores/slug.ts) so
 * the preview is the real value, including the `store` fallback for a
 * name with no ASCII letters and the reserved-word suffix. A taken
 * derived slug gets a numeric suffix server-side; the preview cannot
 * know that, and the hint copy says so.
 */
export function slugPreview(nameEn: string): string {
  const folded = nameEn
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const truncated = folded.length > 80 ? folded.slice(0, 80).replace(/-+$/, '') : folded;
  if (truncated.length < 3) return 'store';
  if (RESERVED_SLUGS.has(truncated)) return `${truncated}-store`;
  return truncated;
}

/** Explicit slug validity, mirroring `slugSchema` + the reserved list. */
export function isValidSlug(slug: string): boolean {
  return (
    slug.length >= 3 &&
    slug.length <= 80 &&
    /^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) &&
    !RESERVED_SLUGS.has(slug)
  );
}

// ---- money (decimal strings end to end; never a float) --------------------

/**
 * Normalises a typed money amount to the API's decimal-string shape
 * (`"500.00"`), or null when it is not one. String arithmetic only:
 * Devanagari digits are folded, a single decimal point with at most
 * two places is padded, and anything else (signs, commas, 3+ places,
 * more than ten integer digits — the NUMERIC(12,2) cap) is refused
 * rather than rounded, so the owner sees the mistake.
 */
export function normalizeMoneyInput(raw: string): string | null {
  const value = toAsciiDigits(raw).trim();
  const match = /^(\d{1,10})(?:\.(\d{1,2}))?$/.exec(value);
  if (match === null) return null;
  const whole = (match[1] as string).replace(/^0+(?=\d)/, '');
  const fraction = (match[2] ?? '').padEnd(2, '0');
  return `${whole}.${fraction}`;
}

// ---- map pin ---------------------------------------------------------------

export interface CityPreset {
  /** Dictionary suffix: `console.store.cities.<id>`. */
  id: string;
  latitude: number;
  longitude: number;
}

/**
 * Starting pins for the cities a first store is likely in. These are
 * city centres, not the shop: the hint tells the owner to adjust the
 * coordinates (or use geolocation at the shop) before submitting.
 */
export const CITY_PRESETS: readonly CityPreset[] = [
  { id: 'kathmandu', latitude: 27.7172, longitude: 85.324 },
  { id: 'lalitpur', latitude: 27.6644, longitude: 85.3188 },
  { id: 'bhaktapur', latitude: 27.671, longitude: 85.4298 },
  { id: 'pokhara', latitude: 28.2096, longitude: 83.9856 },
  { id: 'bharatpur', latitude: 27.6833, longitude: 84.4333 },
  { id: 'biratnagar', latitude: 26.4525, longitude: 87.2718 },
  { id: 'birgunj', latitude: 27.0104, longitude: 84.8774 },
  { id: 'butwal', latitude: 27.7, longitude: 83.4667 },
  { id: 'dharan', latitude: 26.8124, longitude: 87.2834 },
  { id: 'hetauda', latitude: 27.4284, longitude: 85.0322 },
  { id: 'nepalgunj', latitude: 28.05, longitude: 81.6167 },
  { id: 'janakpur', latitude: 26.7288, longitude: 85.9264 },
] as const;

/** Parses a typed coordinate (Devanagari digits accepted), or null. */
export function parseCoordinate(raw: string): number | null {
  const value = toAsciiDigits(raw).trim();
  if (!/^-?\d{1,3}(\.\d{1,7})?$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function isPinInsideNepal(latitude: number, longitude: number): boolean {
  return (
    latitude >= NEPAL_BOUNDS.minLat &&
    latitude <= NEPAL_BOUNDS.maxLat &&
    longitude >= NEPAL_BOUNDS.minLng &&
    longitude <= NEPAL_BOUNDS.maxLng
  );
}

// ---- store form (create + profile share one draft shape) -------------------

export interface StoreDraft {
  nameEn: string;
  nameNe: string;
  /** Empty means "derive from nameEn" on create; the current slug on edit. */
  slug: string;
  descriptionEn: string;
  descriptionNe: string;
  phone: string;
  email: string;
  addressText: string;
  addressTextNe: string;
  district: string;
  municipality: string;
  wardNo: string;
  latitude: string;
  longitude: string;
  registrationNumber: string;
  minOrderAmount: string;
  freeDeliveryAbove: string;
  maxDeliveryDistanceM: string;
  avgPrepMinutes: string;
  logoFileKey: string | null;
  bannerFileKey: string | null;
  logoDefaultImage: string | null;
  bannerDefaultImage: string | null;
}

export function emptyStoreDraft(): StoreDraft {
  const kathmandu = CITY_PRESETS[0] as CityPreset;
  return {
    nameEn: '',
    nameNe: '',
    slug: '',
    descriptionEn: '',
    descriptionNe: '',
    phone: '',
    email: '',
    addressText: '',
    addressTextNe: '',
    district: '',
    municipality: '',
    wardNo: '',
    latitude: String(kathmandu.latitude),
    longitude: String(kathmandu.longitude),
    registrationNumber: '',
    minOrderAmount: '',
    freeDeliveryAbove: '',
    maxDeliveryDistanceM: '5000',
    avgPrepMinutes: '20',
    logoFileKey: null,
    bannerFileKey: null,
    logoDefaultImage: null,
    bannerDefaultImage: null,
  };
}

export function storeDraftFrom(store: Store): StoreDraft {
  return {
    nameEn: store.nameEn,
    nameNe: store.nameNe,
    slug: store.slug,
    descriptionEn: store.descriptionEn ?? '',
    descriptionNe: store.descriptionNe ?? '',
    phone: store.phone,
    email: store.email ?? '',
    addressText: store.addressText,
    addressTextNe: store.addressTextNe ?? '',
    district: store.district ?? '',
    municipality: store.municipality ?? '',
    wardNo: store.wardNo === null ? '' : String(store.wardNo),
    latitude: String(store.latitude),
    longitude: String(store.longitude),
    registrationNumber: store.registrationNumber ?? '',
    minOrderAmount: store.minOrderAmount,
    freeDeliveryAbove: store.freeDeliveryAbove ?? '',
    maxDeliveryDistanceM: String(store.maxDeliveryDistanceM),
    avgPrepMinutes: String(store.avgPrepMinutes),
    logoFileKey: store.logoFileKey,
    bannerFileKey: store.bannerFileKey,
    logoDefaultImage: store.logoDefaultImage,
    bannerDefaultImage: store.bannerDefaultImage,
  };
}

/** Field → dictionary suffix under `console.store.validation.*`. */
export type StoreFieldErrors = Partial<Record<keyof StoreDraft, string>>;

function optionalTextError(value: string, max: number): string | null {
  return value.trim().length > max ? 'tooLong' : null;
}

function integerInRange(raw: string, min: number, max: number): number | null {
  const value = toAsciiDigits(raw).trim();
  if (!/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return parsed >= min && parsed <= max ? parsed : null;
}

/**
 * Client validation mirroring the create/update schemas (field caps
 * from `stores.schema.ts`). The API remains the authority — a 422's
 * per-field rules are mapped back onto the same fields by the form —
 * but the common mistakes never leave the browser.
 */
export function validateStoreDraft(draft: StoreDraft): StoreFieldErrors {
  const errors: StoreFieldErrors = {};
  const required = (field: keyof StoreDraft, max: number) => {
    const value = draft[field];
    if (typeof value !== 'string' || value.trim() === '') errors[field] = 'required';
    else if (value.trim().length > max) errors[field] = 'tooLong';
  };
  required('nameEn', 255);
  required('nameNe', 255);
  required('addressText', 500);

  if (draft.slug.trim() !== '' && !isValidSlug(draft.slug.trim())) errors.slug = 'slugFormat';

  for (const [field, max] of [
    ['descriptionEn', 2000],
    ['descriptionNe', 2000],
    ['addressTextNe', 500],
    ['district', 100],
    ['municipality', 150],
    ['registrationNumber', 50],
  ] as const) {
    const error = optionalTextError(draft[field], max);
    if (error !== null) errors[field] = error;
  }

  if (normalizePhoneInput(draft.phone) === null) errors.phone = 'phoneInvalid';
  const email = draft.email.trim();
  if (email !== '' && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    errors.email = 'emailInvalid';
  }
  if (draft.wardNo.trim() !== '' && integerInRange(draft.wardNo, 1, 35) === null) {
    errors.wardNo = 'wardRange';
  }

  const latitude = parseCoordinate(draft.latitude);
  const longitude = parseCoordinate(draft.longitude);
  if (latitude === null) errors.latitude = 'coordinateInvalid';
  if (longitude === null) errors.longitude = 'coordinateInvalid';
  if (latitude !== null && longitude !== null && !isPinInsideNepal(latitude, longitude)) {
    errors.latitude = 'pinOutsideNepal';
    errors.longitude = 'pinOutsideNepal';
  }

  if (draft.minOrderAmount.trim() !== '' && normalizeMoneyInput(draft.minOrderAmount) === null) {
    errors.minOrderAmount = 'moneyInvalid';
  }
  if (
    draft.freeDeliveryAbove.trim() !== '' &&
    normalizeMoneyInput(draft.freeDeliveryAbove) === null
  ) {
    errors.freeDeliveryAbove = 'moneyInvalid';
  }
  if (integerInRange(draft.maxDeliveryDistanceM, 100, 100_000) === null) {
    errors.maxDeliveryDistanceM = 'distanceRange';
  }
  if (integerInRange(draft.avgPrepMinutes, 1, 480) === null) {
    errors.avgPrepMinutes = 'prepRange';
  }
  return errors;
}

function optionalOrNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/**
 * The shared field set both bodies carry. Assumes
 * {@link validateStoreDraft} passed. Optional text is sent as `null`
 * when cleared (PATCH clears; create stores null) so one shape serves
 * both. Commission is never sent — it is admin-only, shown read-only.
 */
function storeFieldsFromDraft(draft: StoreDraft) {
  return {
    nameEn: draft.nameEn.trim(),
    nameNe: draft.nameNe.trim(),
    descriptionEn: optionalOrNull(draft.descriptionEn),
    descriptionNe: optionalOrNull(draft.descriptionNe),
    phone: normalizePhoneInput(draft.phone) as string,
    email: optionalOrNull(draft.email),
    addressText: draft.addressText.trim(),
    addressTextNe: optionalOrNull(draft.addressTextNe),
    district: optionalOrNull(draft.district),
    municipality: optionalOrNull(draft.municipality),
    wardNo: draft.wardNo.trim() === '' ? null : integerInRange(draft.wardNo, 1, 35),
    latitude: parseCoordinate(draft.latitude) as number,
    longitude: parseCoordinate(draft.longitude) as number,
    logoFileKey: draft.logoFileKey,
    bannerFileKey: draft.bannerFileKey,
    logoDefaultImage: draft.logoDefaultImage,
    bannerDefaultImage: draft.bannerDefaultImage,
    registrationNumber: optionalOrNull(draft.registrationNumber),
    minOrderAmount:
      draft.minOrderAmount.trim() === ''
        ? '0.00'
        : (normalizeMoneyInput(draft.minOrderAmount) as string),
    freeDeliveryAbove:
      draft.freeDeliveryAbove.trim() === '' ? null : normalizeMoneyInput(draft.freeDeliveryAbove),
    maxDeliveryDistanceM: integerInRange(draft.maxDeliveryDistanceM, 100, 100_000) as number,
    avgPrepMinutes: integerInRange(draft.avgPrepMinutes, 1, 480) as number,
  };
}

/** Create body: an empty slug is omitted so the API derives (and suffixes) it. */
export function buildCreateStoreBody(draft: StoreDraft): CreateStoreBody {
  const slug = draft.slug.trim();
  return { ...storeFieldsFromDraft(draft), ...(slug === '' ? {} : { slug }) };
}

/**
 * Profile PATCH body. The slug is sent only while the store is
 * `pending` and actually changed (after approval the API refuses an
 * owner slug change); everything else is sent in full so clearing an
 * optional field is a deliberate `null`, not an omission.
 */
export function buildUpdateStoreBody(draft: StoreDraft, store: Store): UpdateStoreBody {
  const slug = draft.slug.trim();
  return {
    ...storeFieldsFromDraft(draft),
    ...(store.status === 'pending' && slug !== '' && slug !== store.slug ? { slug } : {}),
  };
}

// ---- open/closed state ------------------------------------------------------

/**
 * Why customers can or cannot order right now, in the order the
 * causes win: lifecycle first (pending/rejected/suspended/admin-
 * closed), then the owner's switch, then today's hours. `hours` is
 * the `GET /stores/:id/hours` answer when loaded; without it an
 * approved, switched-on store reports `open` (the hours refinement
 * lands when the fetch does).
 */
export type StoreOpenState =
  'open' | 'pending' | 'rejected' | 'suspended' | 'closedByAdmin' | 'toggleOff' | 'outsideHours';

export function storeOpenState(
  store: Pick<Store, 'status' | 'isOpen' | 'approvedAt'>,
  hours: Pick<StoreHours, 'configured' | 'openNow'> | null,
): StoreOpenState {
  if (store.status === 'pending') return 'pending';
  if (store.status === 'suspended') return 'suspended';
  if (store.status === 'closed') return store.approvedAt === null ? 'rejected' : 'closedByAdmin';
  if (!store.isOpen) return 'toggleOff';
  if (hours !== null && hours.configured && !hours.openNow) return 'outsideHours';
  return 'open';
}

// ---- hours editor -----------------------------------------------------------

export interface HoursIntervalDraft {
  openTime: string;
  closeTime: string;
}

export interface HoursDayDraft {
  /** 0 = Sunday … 6 = Saturday, as the API numbers them. */
  dayOfWeek: number;
  closed: boolean;
  intervals: HoursIntervalDraft[];
}

export const DEFAULT_OPEN_TIME = '06:00';
export const DEFAULT_CLOSE_TIME = '21:00';
export const MAX_INTERVALS_PER_DAY = 8;

/** A fresh week: every day open 06:00–21:00, ready to adjust. */
export function defaultHoursWeek(): HoursDayDraft[] {
  return Array.from({ length: 7 }, (_, dayOfWeek) => ({
    dayOfWeek,
    closed: false,
    intervals: [{ openTime: DEFAULT_OPEN_TIME, closeTime: DEFAULT_CLOSE_TIME }],
  }));
}

/**
 * Editor state from the API grid. An unconfigured store (no rows —
 * open around the clock when switched on) starts from the default
 * week so saving is a deliberate act, never an accidental empty grid.
 */
export function hoursWeekFrom(hours: StoreHours): HoursDayDraft[] {
  if (!hours.configured) return defaultHoursWeek();
  return Array.from({ length: 7 }, (_, dayOfWeek) => {
    const day = hours.days.find((entry) => entry.dayOfWeek === dayOfWeek);
    const intervals = (day?.intervals ?? []).map((interval) => ({ ...interval }));
    return {
      dayOfWeek,
      closed: intervals.length === 0,
      intervals:
        intervals.length === 0
          ? [{ openTime: DEFAULT_OPEN_TIME, closeTime: DEFAULT_CLOSE_TIME }]
          : intervals,
    };
  });
}

const TIME_SHAPE = /^([01]\d|2[0-3]):[0-5]\d$/;

function timeToMinutes(time: string): number {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
}

/** Day index → dictionary suffix under `console.store.validation.*`. */
export type HoursErrors = Partial<Record<number, string>> & { week?: string };

/**
 * Mirrors `validateWeek` (store-config.rules.ts): close after open
 * (no midnight crossing — a night store is two intervals on adjacent
 * days), no overlaps within a day, at most eight intervals, and at
 * least one interval in the week (an all-closed grid would read as
 * "no hours configured" = open 24/7, the opposite of the intent).
 */
export function validateHoursWeek(week: readonly HoursDayDraft[]): HoursErrors {
  const errors: HoursErrors = {};
  let totalIntervals = 0;
  for (const day of week) {
    if (day.closed) continue;
    totalIntervals += day.intervals.length;
    if (day.intervals.length === 0) {
      errors[day.dayOfWeek] = 'hoursDayEmpty';
      continue;
    }
    if (day.intervals.length > MAX_INTERVALS_PER_DAY) {
      errors[day.dayOfWeek] = 'hoursTooManyIntervals';
      continue;
    }
    const sorted = [...day.intervals].sort(
      (a, b) => timeToMinutes(a.openTime) - timeToMinutes(b.openTime),
    );
    for (const interval of day.intervals) {
      if (!TIME_SHAPE.test(interval.openTime) || !TIME_SHAPE.test(interval.closeTime)) {
        errors[day.dayOfWeek] = 'hoursTimeFormat';
      } else if (timeToMinutes(interval.closeTime) <= timeToMinutes(interval.openTime)) {
        errors[day.dayOfWeek] = 'hoursCloseNotAfterOpen';
      }
    }
    if (errors[day.dayOfWeek] === undefined) {
      for (let i = 1; i < sorted.length; i++) {
        const previous = sorted[i - 1] as HoursIntervalDraft;
        const current = sorted[i] as HoursIntervalDraft;
        if (timeToMinutes(current.openTime) < timeToMinutes(previous.closeTime)) {
          errors[day.dayOfWeek] = 'hoursOverlap';
          break;
        }
      }
    }
  }
  if (totalIntervals === 0) errors.week = 'hoursWeekEmpty';
  return errors;
}

/** The replace-the-week body; closed days carry no intervals. */
export function buildReplaceHoursBody(week: readonly HoursDayDraft[]) {
  return {
    days: [...week]
      .sort((a, b) => a.dayOfWeek - b.dayOfWeek)
      .map((day) => ({
        dayOfWeek: day.dayOfWeek,
        intervals: day.closed
          ? []
          : [...day.intervals]
              .sort((a, b) => timeToMinutes(a.openTime) - timeToMinutes(b.openTime))
              .map((interval) => ({ openTime: interval.openTime, closeTime: interval.closeTime })),
      })),
  };
}

// ---- delivery tiers ---------------------------------------------------------

export interface TierDraft {
  /** Existing tier id, or null for a row not yet created. */
  id: string | null;
  upToDistanceM: string;
  fee: string;
}

export function tierDraftsFrom(tiers: readonly DeliveryTier[]): TierDraft[] {
  return [...tiers]
    .sort((a, b) => a.upToDistanceM - b.upToDistanceM)
    .map((tier) => ({ id: tier.id, upToDistanceM: String(tier.upToDistanceM), fee: tier.fee }));
}

/** Row index → dictionary suffix under `console.store.validation.*`. */
export type TierErrors = Partial<Record<number, string>>;

/**
 * Tier rows: distance 100–100,000 m, fee a money string, no two rows
 * sharing a threshold (the API's `tier_overlap`). Gaps are allowed —
 * a distance past every tier quotes no fee — so coverage is the
 * owner's choice, surfaced by the hint copy.
 */
export function validateTierDrafts(drafts: readonly TierDraft[]): TierErrors {
  const errors: TierErrors = {};
  const seenDistances = new Set<number>();
  drafts.forEach((draft, index) => {
    const distance = integerInRange(draft.upToDistanceM, 100, 100_000);
    if (distance === null) {
      errors[index] = 'tierDistanceRange';
    } else if (seenDistances.has(distance)) {
      errors[index] = 'tierDuplicateDistance';
    } else {
      seenDistances.add(distance);
    }
    if (errors[index] === undefined && normalizeMoneyInput(draft.fee) === null) {
      errors[index] = 'moneyInvalid';
    }
  });
  return errors;
}

export interface TierSyncPlan {
  creates: Array<{ upToDistanceM: number; fee: string }>;
  updates: Array<{ id: string; upToDistanceM: number; fee: string }>;
  deletes: string[];
}

/**
 * Diffs the edited rows against the stored tiers so one Save applies
 * creates, updates and deletes. Assumes {@link validateTierDrafts}
 * passed. Order matters when thresholds swap between rows: the
 * component deletes first, then updates, then creates, so a freed
 * threshold never collides mid-sync.
 */
export function planTierSync(
  existing: readonly DeliveryTier[],
  drafts: readonly TierDraft[],
): TierSyncPlan {
  const plan: TierSyncPlan = { creates: [], updates: [], deletes: [] };
  const keptIds = new Set<string>();
  for (const draft of drafts) {
    const upToDistanceM = integerInRange(draft.upToDistanceM, 100, 100_000) as number;
    const fee = normalizeMoneyInput(draft.fee) as string;
    if (draft.id === null) {
      plan.creates.push({ upToDistanceM, fee });
      continue;
    }
    keptIds.add(draft.id);
    const current = existing.find((tier) => tier.id === draft.id);
    if (current !== undefined && (current.upToDistanceM !== upToDistanceM || current.fee !== fee)) {
      plan.updates.push({ id: draft.id, upToDistanceM, fee });
    }
  }
  for (const tier of existing) {
    if (!keptIds.has(tier.id)) plan.deletes.push(tier.id);
  }
  return plan;
}

// ---- delivery zones (coordinate-list polygon editor) ------------------------

export interface ZonePoint {
  latitude: number;
  longitude: number;
}

export type ZoneParseResult =
  | { ok: true; points: ZonePoint[] }
  | {
      ok: false;
      error: 'zoneLineInvalid' | 'zoneTooFewPoints' | 'zoneOutsideNepal' | 'zoneSelfIntersecting';
      line?: number;
    };

function segmentsIntersect(a: ZonePoint, b: ZonePoint, c: ZonePoint, d: ZonePoint): boolean {
  const orient = (p: ZonePoint, q: ZonePoint, r: ZonePoint) =>
    (q.longitude - p.longitude) * (r.latitude - p.latitude) -
    (q.latitude - p.latitude) * (r.longitude - p.longitude);
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  return o1 * o2 < 0 && o3 * o4 < 0;
}

/**
 * Parses the zone textarea: one `latitude, longitude` pair per line
 * (blank lines ignored, Devanagari digits accepted, a repeated first
 * point at the end tolerated). At least three distinct points, all
 * inside Nepal, and the ring must not cross itself — the same rules
 * the API/DB enforce, caught here with a line number where possible.
 */
export function parseZonePoints(text: string): ZoneParseResult {
  const points: ZonePoint[] = [];
  const lines = text.split('\n');
  for (let index = 0; index < lines.length; index++) {
    const line = (lines[index] as string).trim();
    if (line === '') continue;
    const parts = line.split(/[,\s]+/).filter((part) => part !== '');
    if (parts.length !== 2) return { ok: false, error: 'zoneLineInvalid', line: index + 1 };
    const latitude = parseCoordinate(parts[0] as string);
    const longitude = parseCoordinate(parts[1] as string);
    if (latitude === null || longitude === null) {
      return { ok: false, error: 'zoneLineInvalid', line: index + 1 };
    }
    if (!isPinInsideNepal(latitude, longitude)) {
      return { ok: false, error: 'zoneOutsideNepal', line: index + 1 };
    }
    points.push({ latitude, longitude });
  }
  // A closed ring typed in full repeats the first point; drop the repeat.
  if (points.length > 1) {
    const first = points[0] as ZonePoint;
    const last = points[points.length - 1] as ZonePoint;
    if (first.latitude === last.latitude && first.longitude === last.longitude) points.pop();
  }
  const distinct = new Set(points.map((point) => `${point.latitude},${point.longitude}`));
  if (points.length < 3 || distinct.size < 3) return { ok: false, error: 'zoneTooFewPoints' };
  for (let i = 0; i < points.length; i++) {
    const a = points[i] as ZonePoint;
    const b = points[(i + 1) % points.length] as ZonePoint;
    for (let j = i + 1; j < points.length; j++) {
      if (j === i + 1 || (i === 0 && j === points.length - 1)) continue;
      const c = points[j] as ZonePoint;
      const d = points[(j + 1) % points.length] as ZonePoint;
      if (segmentsIntersect(a, b, c, d)) return { ok: false, error: 'zoneSelfIntersecting' };
    }
  }
  return { ok: true, points };
}

/** GeoJSON polygon for the API: `[lng, lat]` positions, ring closed. */
export function zonePolygonFromPoints(points: readonly ZonePoint[]) {
  const ring = points.map((point) => [point.longitude, point.latitude] as [number, number]);
  const first = ring[0] as [number, number];
  ring.push([first[0], first[1]]);
  return { type: 'Polygon' as const, coordinates: [ring] };
}

/** Textarea text for an existing zone (exterior ring, closing point dropped). */
export function zonePointsText(zone: DeliveryZone): string {
  const ring = zone.area.coordinates[0] ?? [];
  const points = ring.slice(0, -1).map(([longitude, latitude]) => `${latitude}, ${longitude}`);
  return points.join('\n');
}

export interface ZoneDraft {
  name: string;
  fee: string;
  minOrderAmount: string;
  isActive: boolean;
  pointsText: string;
  /**
   * Interior rings (holes) of an existing zone, carried through an
   * edit untouched: the coordinate-list editor edits the exterior
   * ring only, and saving must not silently drop holes another
   * client created.
   */
  holes?: Array<Array<[number, number]>>;
}

/** Field → dictionary suffix under `console.store.validation.*`. */
export function validateZoneDraft(draft: ZoneDraft): Partial<Record<keyof ZoneDraft, string>> {
  const errors: Partial<Record<keyof ZoneDraft, string>> = {};
  if (draft.name.trim() === '') errors.name = 'required';
  else if (draft.name.trim().length > 100) errors.name = 'tooLong';
  if (normalizeMoneyInput(draft.fee) === null) errors.fee = 'moneyInvalid';
  if (draft.minOrderAmount.trim() !== '' && normalizeMoneyInput(draft.minOrderAmount) === null) {
    errors.minOrderAmount = 'moneyInvalid';
  }
  const parsed = parseZonePoints(draft.pointsText);
  if (!parsed.ok) errors.pointsText = parsed.error;
  return errors;
}

/** Zone create/update body from a validated draft. */
export function buildZoneBody(draft: ZoneDraft) {
  const parsed = parseZonePoints(draft.pointsText);
  if (!parsed.ok) throw new Error('buildZoneBody requires a validated draft');
  const polygon = zonePolygonFromPoints(parsed.points);
  return {
    name: draft.name.trim(),
    fee: normalizeMoneyInput(draft.fee) as string,
    minOrderAmount:
      draft.minOrderAmount.trim() === ''
        ? '0.00'
        : (normalizeMoneyInput(draft.minOrderAmount) as string),
    isActive: draft.isActive,
    area: { type: polygon.type, coordinates: [...polygon.coordinates, ...(draft.holes ?? [])] },
  };
}

// ---- logo/banner uploads ----------------------------------------------------

export const STORE_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const STORE_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

export function isAcceptableStoreImage(file: { type: string; size: number }): boolean {
  return (
    (STORE_IMAGE_TYPES as readonly string[]).includes(file.type) &&
    file.size > 0 &&
    file.size <= STORE_IMAGE_MAX_BYTES
  );
}

/**
 * Where an upload grant's PUT goes and whether it carries the session
 * (same contract as the web store's return photos, T8.06): the local
 * adapter mints an API-relative URL — resolve against the API origin
 * and send credentials + CSRF; an absolute presigned URL is signed
 * as-is, so neither is sent.
 */
export function uploadPutTarget(
  grant: Pick<UploadGrant, 'uploadUrl'>,
  apiBaseUrl: string,
): { url: string; withSession: boolean } {
  const base = apiBaseUrl.replace(/\/+$/, '');
  if (grant.uploadUrl.startsWith('/')) {
    return { url: `${base}${grant.uploadUrl}`, withSession: true };
  }
  try {
    const target = new URL(grant.uploadUrl);
    const api = new URL(base);
    return { url: grant.uploadUrl, withSession: target.origin === api.origin };
  } catch {
    return { url: grant.uploadUrl, withSession: false };
  }
}
