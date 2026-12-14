import {
  judgeFix,
  type CurrentPositionOutcome,
  type LocationPermissionStatus,
  type LocationProvider,
} from './location';

/**
 * The real GPS provider, over `expo-location` (T10.03).
 *
 * The package is NOT installed yet and cannot be added in this
 * environment (pnpm install EPERM; exact version and config in
 * docs/phase10-notes.md §3). Like the push provider (T10.02), the
 * module is loaded with a guarded `require` inside try/catch: Metro
 * treats a require in a try block as an optional dependency and
 * bundles a throwing stub when the package is absent, so the bundle
 * works today and the same code path activates unchanged the day
 * the package lands. Until then every call reports `unavailable`
 * and no coordinates are ever invented — the manual pin flow is
 * primary.
 *
 * The module surface is declared locally ({@link
 * LocationModuleLike}) rather than imported, so typecheck does not
 * depend on the missing package; when it lands, these shapes are
 * the subset of its real API this file uses.
 */

export interface LocationPermissionsLike {
  status: 'granted' | 'denied' | 'undetermined';
  canAskAgain: boolean;
}

export interface LocationObjectLike {
  coords: { latitude: number; longitude: number; accuracy: number | null };
}

export interface LocationModuleLike {
  getForegroundPermissionsAsync(): Promise<LocationPermissionsLike>;
  requestForegroundPermissionsAsync(): Promise<LocationPermissionsLike>;
  hasServicesEnabledAsync(): Promise<boolean>;
  getCurrentPositionAsync(options: { accuracy: number }): Promise<LocationObjectLike>;
  /** `Accuracy.Balanced` — city-block precision is plenty for delivery. */
  Accuracy?: { Balanced: number };
}

declare const require: (id: string) => unknown;

/**
 * Loads `expo-location` when present, null when the package is
 * absent (today) or its shape is not what this provider uses.
 */
export function loadExpoLocationModule(): LocationModuleLike | null {
  try {
    // Optional dependency by design — see the file header. A static
    // import would break the bundle until the package is installed.
    const loaded = require('expo-location') as Partial<LocationModuleLike> | null;
    if (
      loaded === null ||
      typeof loaded.getForegroundPermissionsAsync !== 'function' ||
      typeof loaded.requestForegroundPermissionsAsync !== 'function' ||
      typeof loaded.getCurrentPositionAsync !== 'function'
    ) {
      return null;
    }
    return loaded as LocationModuleLike;
  } catch {
    return null;
  }
}

/** One fix may take this long before the manual fallback is offered. */
export const LOCATION_TIMEOUT_MS = 10_000;

export interface ExpoLocationProviderDeps {
  /** Null when the package is not installed. */
  location: LocationModuleLike | null;
  /** Fix timeout; injectable for tests. */
  timeoutMs?: number;
}

export class ExpoLocationProvider implements LocationProvider {
  constructor(private readonly deps: ExpoLocationProviderDeps) {}

  async permissionStatus(): Promise<LocationPermissionStatus> {
    if (this.deps.location === null) return 'unavailable';
    try {
      const permissions = await this.deps.location.getForegroundPermissionsAsync();
      return permissions.status;
    } catch {
      return 'unavailable';
    }
  }

  async requestPermission(): Promise<LocationPermissionStatus> {
    if (this.deps.location === null) return 'unavailable';
    try {
      const permissions = await this.deps.location.requestForegroundPermissionsAsync();
      return permissions.status;
    } catch {
      return 'unavailable';
    }
  }

  async currentPosition(): Promise<CurrentPositionOutcome> {
    const { location } = this.deps;
    if (location === null) return { kind: 'unavailable', reason: 'module-missing' };
    try {
      if (typeof location.hasServicesEnabledAsync === 'function') {
        const enabled = await location.hasServicesEnabledAsync();
        if (!enabled) return { kind: 'unavailable', reason: 'services-off' };
      }
      const status = await this.permissionStatus();
      if (status === 'denied') return { kind: 'permission-denied' };
      if (status !== 'granted') {
        // Undetermined here means the caller skipped the ask; asking
        // is the picker's explicit tap, never a side effect of a read.
        return { kind: 'permission-denied' };
      }
      const fix = await this.withTimeout(
        location.getCurrentPositionAsync({ accuracy: location.Accuracy?.Balanced ?? 3 }),
      );
      if (fix === 'timeout') return { kind: 'timeout' };
      return judgeFix(fix.coords.latitude, fix.coords.longitude);
    } catch {
      return { kind: 'unavailable', reason: 'provider-error' };
    }
  }

  /** Races the fix against the timeout; a rejection still propagates. */
  private withTimeout(
    promise: Promise<LocationObjectLike>,
  ): Promise<LocationObjectLike | 'timeout'> {
    const timeoutMs = this.deps.timeoutMs ?? LOCATION_TIMEOUT_MS;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => resolve('timeout'), timeoutMs);
      promise.then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        (error: unknown) => {
          clearTimeout(timer);
          reject(error instanceof Error ? error : new Error('location fix failed'));
        },
      );
    });
  }
}
