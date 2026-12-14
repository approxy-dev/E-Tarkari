import { isInsideNepal } from '@etarkari/shared/constants';
import { toAsciiDigits } from '@etarkari/shared/i18n';

/**
 * Customer location (T10.03): the chosen pin that drives nearby-store
 * ranking, fees and serviceability — the mobile half of the web
 * store's T8.03 location, with the same rules:
 *
 *   - browsing never requires a pin (no pin = the API's rating order);
 *   - a pin is only ever a real GPS fix, a city preset the customer
 *     tapped, or coordinates they typed — never invented;
 *   - every pin is validated against the API's Nepal box before it
 *     can be sent, so discovery calls never 422 on our own pin;
 *   - precise coordinates are never logged.
 *
 * GPS itself sits behind {@link LocationProvider} because
 * `expo-location` is not installed yet (installs are impossible in
 * this environment; exact package/config in docs/phase10-notes.md
 * §3). The guarded-require implementation in
 * `expo-location-provider.ts` activates unchanged when the package
 * lands; until then it reports `unavailable` and the manual pin flow
 * (presets + typed coordinates) is the primary path.
 *
 * Persistence: the pin is not a secret, so plain storage is fine —
 * but AsyncStorage is not installed either. On web it persists in
 * localStorage; on native it is process-lifetime until the storage
 * package lands (same interim as the language preference, §1.1).
 */

export type LocationSource = 'gps' | 'preset' | 'manual';

export interface ChosenLocation {
  latitude: number;
  longitude: number;
  /** Display label: city name, the customer's own label, or '' for GPS. */
  label: string;
  source: LocationSource;
}

export interface CityPreset {
  /** Dictionary suffix: `console.store.cities.<id>` (shared with admin). */
  id: string;
  latitude: number;
  longitude: number;
}

/**
 * The admin console's twelve city presets (T9.02), reused verbatim so
 * both apps pin the same city centres. Dhangadhi first: it is the
 * pilot area (the seeded stores sit there), as on web.
 */
export const CITY_PRESETS: readonly CityPreset[] = [
  { id: 'dhangadhi', latitude: 28.6833, longitude: 80.6 },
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
] as const;

export function presetLocation(preset: CityPreset, label: string): ChosenLocation {
  return { latitude: preset.latitude, longitude: preset.longitude, label, source: 'preset' };
}

/** A coordinate pair is usable exactly when the API would accept it. */
export function isUsablePin(latitude: number, longitude: number): boolean {
  return (
    Number.isFinite(latitude) && Number.isFinite(longitude) && isInsideNepal(latitude, longitude)
  );
}

/**
 * Manual coordinate entry: Devanagari digits accepted (the Nepali UI
 * shows them), bounds are the API's Nepal box. Returns the pin or
 * null for anything unusable — the picker shows one message naming
 * the valid ranges rather than per-field rules for two numbers
 * (same contract as web's `parseManualPin`).
 */
export function parseManualPin(
  latitudeRaw: string,
  longitudeRaw: string,
  label: string,
): ChosenLocation | null {
  const parse = (raw: string): number => {
    const cleaned = toAsciiDigits(raw).trim();
    // Strict decimal shape: Number() would also accept '0x1c', '1e2'
    // and '' — none of those is a coordinate a customer typed.
    if (!/^-?\d+(?:\.\d+)?$/.test(cleaned)) return Number.NaN;
    return Number(cleaned);
  };
  const latitude = parse(latitudeRaw);
  const longitude = parse(longitudeRaw);
  if (!isUsablePin(latitude, longitude)) return null;
  return { latitude, longitude, label: label.trim().slice(0, 60), source: 'manual' };
}

// ---- GPS provider seam -------------------------------------------------------

export type LocationPermissionStatus = 'granted' | 'denied' | 'undetermined' | 'unavailable';

export type CurrentPositionOutcome =
  | { kind: 'available'; latitude: number; longitude: number }
  | { kind: 'permission-denied' }
  | { kind: 'unavailable'; reason: 'module-missing' | 'services-off' | 'provider-error' }
  | { kind: 'timeout' }
  | { kind: 'outside-nepal' };

/**
 * The GPS seam. Implementations must never fabricate coordinates:
 * every failure is a value the picker renders with the manual
 * fallback beside it, not an exception and not a dead end.
 */
export interface LocationProvider {
  permissionStatus(): Promise<LocationPermissionStatus>;
  /** Asks the OS (only ever from an explicit customer tap). */
  requestPermission(): Promise<LocationPermissionStatus>;
  /** One fix, judged against Nepal bounds before it can become a pin. */
  currentPosition(): Promise<CurrentPositionOutcome>;
}

/** Judges a raw fix: outside Nepal is a value, not a pin. */
export function judgeFix(latitude: number, longitude: number): CurrentPositionOutcome {
  return isUsablePin(latitude, longitude)
    ? { kind: 'available', latitude, longitude }
    : { kind: 'outside-nepal' };
}

export function gpsLocation(latitude: number, longitude: number): ChosenLocation {
  return { latitude, longitude, label: '', source: 'gps' };
}

// ---- persistence (web localStorage; native process-lifetime) -----------------

export const LOCATION_STORAGE_KEY = 'etarkari.location';

export function serializeLocation(location: ChosenLocation): string {
  return JSON.stringify(location);
}

/** Parses a stored pin, re-validating bounds — storage is not trusted. */
export function parseStoredLocation(raw: string | null): ChosenLocation | null {
  if (raw === null || raw === '') return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ChosenLocation>;
    if (
      typeof parsed.latitude !== 'number' ||
      typeof parsed.longitude !== 'number' ||
      !isUsablePin(parsed.latitude, parsed.longitude)
    ) {
      return null;
    }
    const source: LocationSource =
      parsed.source === 'gps' || parsed.source === 'preset' || parsed.source === 'manual'
        ? parsed.source
        : 'manual';
    return {
      latitude: parsed.latitude,
      longitude: parsed.longitude,
      label: typeof parsed.label === 'string' ? parsed.label.slice(0, 60) : '',
      source,
    };
  } catch {
    return null;
  }
}
