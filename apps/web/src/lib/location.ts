import { isInsideNepal } from '@etarkari/shared/constants';

/**
 * Chosen delivery location (T8.01): manual state only.
 *
 * The pin + label persist in `localStorage` so discovery (T8.03) can ask
 * "stores near here" before login and across visits. There is deliberately
 * **no geolocation prompt** in the foundation — T8.03 owns that UX (prompt
 * with manual-pin fallback, never blocking browsing); this module is the
 * state it will write into. A saved-address reference (`addressId`) can ride
 * along once T8.07's address book exists, so "deliver to Home" and a raw map
 * pin share one shape.
 *
 * Storage is versioned (`…v1`) and parsed defensively: anything malformed,
 * out of Nepal bounds, or from a future shape reads as "no location" rather
 * than crashing the header on every page.
 */
export const LOCATION_STORAGE_KEY = 'etarkari.location.v1';

export interface SavedLocation {
  lat: number;
  lng: number;
  /** Human label shown in the header, e.g. a place or address name. */
  label: string;
  /** Set when the pin came from a saved address (T8.07). */
  addressId?: string;
}

export function isValidLocation(value: unknown): value is SavedLocation {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.lat === 'number' &&
    Number.isFinite(candidate.lat) &&
    typeof candidate.lng === 'number' &&
    Number.isFinite(candidate.lng) &&
    isInsideNepal(candidate.lat, candidate.lng) &&
    typeof candidate.label === 'string' &&
    candidate.label.trim() !== '' &&
    (candidate.addressId === undefined || typeof candidate.addressId === 'string')
  );
}

/** Parses the stored JSON; `null` for absent/malformed/invalid values. */
export function parseSavedLocation(raw: string | null | undefined): SavedLocation | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isValidLocation(parsed)) return null;
    return {
      lat: parsed.lat,
      lng: parsed.lng,
      label: parsed.label.trim(),
      ...(parsed.addressId === undefined ? {} : { addressId: parsed.addressId }),
    };
  } catch {
    return null;
  }
}

export function serializeSavedLocation(location: SavedLocation): string {
  return JSON.stringify(location);
}

/** Minimal storage seam so tests (and SSR) need no DOM. */
export interface LocationStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function readSavedLocation(storage: LocationStorage): SavedLocation | null {
  try {
    return parseSavedLocation(storage.getItem(LOCATION_STORAGE_KEY));
  } catch {
    // Privacy mode / disabled storage: browsing without a pin still works.
    return null;
  }
}

export function writeSavedLocation(storage: LocationStorage, location: SavedLocation | null): void {
  try {
    if (location === null) {
      storage.removeItem(LOCATION_STORAGE_KEY);
    } else if (isValidLocation(location)) {
      storage.setItem(LOCATION_STORAGE_KEY, serializeSavedLocation(location));
    }
  } catch {
    // Best-effort persistence; in-memory state remains authoritative.
  }
}
