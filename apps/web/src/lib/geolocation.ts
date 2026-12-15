import { isInsideNepal } from '@etarkari/shared/constants';
import { toAsciiDigits } from '@etarkari/shared/i18n';
import type { SavedLocation } from './location';

/**
 * Getting a pin (T8.03): browser geolocation on explicit request, popular
 * area presets, and manual coordinate entry — in that order of effort,
 * and never as a gate. Browsing works with no pin at all (the API's
 * rating ordering); a pin only adds fees, distances and serviceability.
 *
 * The browser is never prompted on page load: `requestCurrentPosition`
 * runs from the "Use my location" button, so the permission dialog is
 * always the answer to a tap the visitor just made. Every failure mode —
 * denied, unavailable, timeout, unsupported, a fix outside Nepal — is a
 * value the picker renders with the manual fallback beside it, not an
 * exception and not a dead end.
 */

/** Structural seam over `navigator.geolocation` so tests need no DOM. */
export interface GeolocationLike {
  getCurrentPosition(
    success: (position: { coords: { latitude: number; longitude: number } }) => void,
    error: (error: { code: number }) => void,
    options?: { timeout?: number; maximumAge?: number },
  ): void;
}

export type GeolocationResult =
  | { ok: true; lat: number; lng: number }
  | { ok: false; reason: 'denied' | 'unavailable' | 'timeout' | 'unsupported' | 'outsideNepal' };

export const GEOLOCATION_TIMEOUT_MS = 10_000;

/**
 * One position fix, judged: coordinates are validated against Nepal
 * bounds before they can become a pin (a visitor abroad, or a spoofed
 * fix, gets the manual fallback with an explanation instead of a pin
 * the API would 422 on every discovery call).
 */
export function requestCurrentPosition(
  geolocation: GeolocationLike | null | undefined,
): Promise<GeolocationResult> {
  if (!geolocation) return Promise.resolve({ ok: false, reason: 'unsupported' });
  return new Promise((resolve) => {
    geolocation.getCurrentPosition(
      (position) => {
        const { latitude: lat, longitude: lng } = position.coords;
        resolve(
          Number.isFinite(lat) && Number.isFinite(lng) && isInsideNepal(lat, lng)
            ? { ok: true, lat, lng }
            : { ok: false, reason: 'outsideNepal' },
        );
      },
      (error) => {
        // GeolocationPositionError codes: 1 denied, 2 unavailable, 3 timeout.
        resolve({
          ok: false,
          reason: error.code === 1 ? 'denied' : error.code === 3 ? 'timeout' : 'unavailable',
        });
      },
      { timeout: GEOLOCATION_TIMEOUT_MS, maximumAge: 60_000 },
    );
  });
}

/**
 * Popular-area presets: one tap instead of coordinates, for the common
 * "permission denied / desktop without GPS" case. The Kathmandu pilot
 * areas (Thamel/Baneshwor/Koteshwor/Balaju/Kalanki, where the seeded
 * stores sit) come first, then Kathmandu centre. Pokhara is not a
 * pilot area and must not appear under the Kathmandu valley list.
 * Labels are dictionary keys (`web.location.areas.*`);
 * the stored pin label is the name in the locale active when tapped.
 */
export const AREA_PRESETS = [
  { key: 'thamel', lat: 27.7154, lng: 85.3123 },
  { key: 'baneshwor', lat: 27.693, lng: 85.335 },
  { key: 'koteshwor', lat: 27.678, lng: 85.349 },
  { key: 'balaju', lat: 27.735, lng: 85.3 },
  { key: 'kalanki', lat: 27.693, lng: 85.281 },
  { key: 'kathmandu', lat: 27.7172, lng: 85.324 },
] as const;

export type AreaPresetKey = (typeof AREA_PRESETS)[number]['key'];

/**
 * Manual coordinate entry: Devanagari digits accepted (the Nepali UI
 * shows them), bounds are the API's Nepal box. Returns the pin or
 * `null` for anything unusable — the picker shows one message naming
 * the valid ranges rather than per-field rules for two numbers.
 */
export function parseManualPin(
  latitudeRaw: string,
  longitudeRaw: string,
  label: string,
): SavedLocation | null {
  const parse = (raw: string): number => {
    const cleaned = toAsciiDigits(raw).trim();
    return cleaned === '' ? Number.NaN : Number(cleaned);
  };
  const lat = parse(latitudeRaw);
  const lng = parse(longitudeRaw);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !isInsideNepal(lat, lng)) return null;
  return { lat, lng, label: label.trim() };
}
