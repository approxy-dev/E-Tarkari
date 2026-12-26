import { ApiClientError } from '@etarkari/shared/api-types';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AppState } from 'react-native';
import { getApiClient } from './api';
import { readCache } from './offline';
import { ExpoLocationProvider, loadExpoLocationModule } from './expo-location-provider';
import { ExpoPhotoPicker, loadExpoImagePickerModule } from './expo-photo-picker';
import type { LocationProvider } from './location';
import type { PhotoPicker } from './photo-picker';
import {
  applyAvailability,
  riderGate,
  shouldPollRiderStatus,
  RIDER_STATUS_POLL_MS,
  type RiderAvailability,
  type RiderProfile,
} from './rider';

/**
 * Rider-group state (T10.06): the KYC profile every rider screen
 * gates on, plus the photo-picker and location seams onboarding
 * and the online toggle use. Mounted by the (rider) layout so
 * customer/auth never pay for it.
 *
 * - Profile: `GET /me/rider`; the API's 404 before onboarding is
 *   the `not-onboarded` state, not an error. Loading / error+retry
 *   are classified like the rest of the app; a failed refresh
 *   keeps the profile already on screen.
 * - Polling: while KYC is pending the profile re-reads every
 *   20 s foregrounded (and on return to foreground), so an admin
 *   decision lands without a manual refresh; the status screen
 *   also offers pull/button refresh. Approved/rejected/expired
 *   never poll. Reads allow 120/min per user (T6.01).
 * - Mutations answer the whole profile (create/patch/attach), so
 *   `applyProfile` is the single merge point and a KYC reset is
 *   visible in the same response that caused it. Availability
 *   answers merge status/kycStatus only.
 * - Photo picker / GPS: the guarded-require seams (T10.04/T10.03);
 *   both packages are absent in this build, so document capture
 *   and GPS report unavailable honestly and the manual paths
 *   (status explanation, manual pin) carry the flow. No photo or
 *   coordinate is ever invented. Identity numbers, document URLs
 *   and precise coordinates are never logged or persisted here.
 */

export type RiderProfileState =
  | { status: 'loading' }
  | { status: 'ready'; profile: RiderProfile | null; fromCache?: boolean; savedAtMs?: number }
  | { status: 'error'; error: unknown };

interface RiderState {
  profileState: RiderProfileState;
  /** The profile when loaded; null before onboarding or while loading/error. */
  profile: RiderProfile | null;
  refreshing: boolean;
  reload: () => void;
  refresh: () => Promise<void>;
  applyProfile: (profile: RiderProfile) => void;
  applyAvailabilityResult: (availability: RiderAvailability) => void;
  photoPicker: PhotoPicker;
  locationProvider: LocationProvider;
}

const RiderContext = createContext<RiderState | null>(null);

export function useRider(): RiderState {
  const state = useContext(RiderContext);
  if (state === null) throw new Error('useRider outside RiderProvider');
  return state;
}

/** The API's not-onboarded answer: 404 NOT_FOUND on the profile read. */
export function isNotOnboardedError(error: unknown): boolean {
  return error instanceof ApiClientError && error.status === 404 && error.code === 'NOT_FOUND';
}

export function RiderProvider({ children }: { children: ReactNode }) {
  const [profileState, setProfileState] = useState<RiderProfileState>(() => {
    const hit = readCache.get<RiderProfile>('rider-profile');
    return hit === null
      ? { status: 'loading' }
      : { status: 'ready', profile: hit.data, fromCache: true, savedAtMs: hit.storedAtMs };
  });
  const [refreshing, setRefreshing] = useState(false);
  const sequence = useRef(0);

  const photoPickerRef = useRef<PhotoPicker | null>(null);
  photoPickerRef.current ??= new ExpoPhotoPicker({
    imagePicker: loadExpoImagePickerModule(),
  });
  const photoPicker = photoPickerRef.current;

  const locationProviderRef = useRef<LocationProvider | null>(null);
  locationProviderRef.current ??= new ExpoLocationProvider({
    location: loadExpoLocationModule(),
  });
  const locationProvider = locationProviderRef.current;

  const load = useCallback(async (mode: 'load' | 'refresh'): Promise<void> => {
    const ticket = ++sequence.current;
    if (mode === 'load') {
      // Saved profile first (offline surfing); revalidate under it.
      const hit = readCache.get<RiderProfile>('rider-profile');
      setProfileState(
        hit === null
          ? { status: 'loading' }
          : { status: 'ready', profile: hit.data, fromCache: true, savedAtMs: hit.storedAtMs },
      );
    } else setRefreshing(true);
    try {
      const profile = await getApiClient().operations.getMyRiderProfile();
      if (sequence.current !== ticket) return;
      // Documents/identity fields are stripped by the cache
      // sanitizer; the saved copy is dashboard basics only.
      readCache.set('rider-profile', profile);
      setProfileState({ status: 'ready', profile });
    } catch (error) {
      if (sequence.current !== ticket) return;
      if (isNotOnboardedError(error)) {
        readCache.invalidate('rider-profile');
        setProfileState({ status: 'ready', profile: null });
        return;
      }
      // A failed refresh keeps the profile already on screen; the
      // classified error only replaces an empty screen.
      setProfileState((previous) => {
        if (previous.status === 'ready') return previous;
        const hit = readCache.get<RiderProfile>('rider-profile');
        return hit === null
          ? { status: 'error', error }
          : { status: 'ready', profile: hit.data, fromCache: true, savedAtMs: hit.storedAtMs };
      });
      if (mode === 'refresh') throw error;
    } finally {
      if (sequence.current === ticket) setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load('load');
  }, [load]);

  // Adopt the saved profile if cache hydration lands after mount.
  useEffect(
    () =>
      readCache.subscribe(() => {
        setProfileState((previous) => {
          if (previous.status === 'ready' && !previous.fromCache) return previous;
          const hit = readCache.get<RiderProfile>('rider-profile');
          if (hit === null) return previous;
          if (previous.status === 'ready' && previous.savedAtMs === hit.storedAtMs) {
            return previous;
          }
          return { status: 'ready', profile: hit.data, fromCache: true, savedAtMs: hit.storedAtMs };
        });
      }),
    [],
  );

  const profile = profileState.status === 'ready' ? profileState.profile : null;
  const gate = profileState.status === 'ready' ? riderGate(profile) : null;

  // Pending-KYC polling: decision lands without manual refresh.
  useEffect(() => {
    if (gate === null || !shouldPollRiderStatus(gate)) return;
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void load('refresh').catch(() => undefined);
    }, RIDER_STATUS_POLL_MS);
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') void load('refresh').catch(() => undefined);
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [gate, load]);

  const reload = useCallback(() => void load('load'), [load]);
  const refresh = useCallback(() => load('refresh'), [load]);

  const applyProfile = useCallback((next: RiderProfile) => {
    sequence.current += 1;
    readCache.set('rider-profile', next);
    setProfileState({ status: 'ready', profile: next });
  }, []);

  const applyAvailabilityResult = useCallback((availability: RiderAvailability) => {
    setProfileState((previous) =>
      previous.status === 'ready' && previous.profile !== null
        ? { status: 'ready', profile: applyAvailability(previous.profile, availability) }
        : previous,
    );
  }, []);

  const value = useMemo<RiderState>(
    () => ({
      profileState,
      profile,
      refreshing,
      reload,
      refresh,
      applyProfile,
      applyAvailabilityResult,
      photoPicker,
      locationProvider,
    }),
    [
      profileState,
      profile,
      refreshing,
      reload,
      refresh,
      applyProfile,
      applyAvailabilityResult,
      photoPicker,
      locationProvider,
    ],
  );

  return <RiderContext.Provider value={value}>{children}</RiderContext.Provider>;
}
