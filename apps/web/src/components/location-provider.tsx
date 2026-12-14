'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  LOCATION_STORAGE_KEY,
  parseSavedLocation,
  readSavedLocation,
  writeSavedLocation,
  type SavedLocation,
} from '../lib/location';

/**
 * Location state (T8.01): the chosen pin + label, persisted to
 * `localStorage`, shared via context. Manual state only — the geolocation
 * prompt and map picker are T8.03, which writes through `setLocation`.
 *
 * Hydration: the server cannot read `localStorage`, so the first client
 * render matches SSR (`location: null`, `hydrated: false`) and the stored
 * pin loads in an effect. The header indicator reserves its space either
 * way, so there is no layout shift when the label appears. `storage`
 * events keep other tabs in sync.
 */
export interface LocationContextValue {
  location: SavedLocation | null;
  /** False until the stored pin has been read on the client. */
  hydrated: boolean;
  setLocation: (location: SavedLocation | null) => void;
  clearLocation: () => void;
}

const LocationContext = createContext<LocationContextValue | null>(null);

export function LocationProvider({ children }: { children: ReactNode }) {
  const [location, setLocationState] = useState<SavedLocation | null>(null);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setLocationState(readSavedLocation(window.localStorage));
    setHydrated(true);
    const onStorage = (event: StorageEvent) => {
      if (event.key === LOCATION_STORAGE_KEY) {
        setLocationState(parseSavedLocation(event.newValue));
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const setLocation = useCallback((next: SavedLocation | null) => {
    setLocationState(next);
    writeSavedLocation(window.localStorage, next);
  }, []);

  const clearLocation = useCallback(() => setLocation(null), [setLocation]);

  const value = useMemo<LocationContextValue>(
    () => ({ location, hydrated, setLocation, clearLocation }),
    [location, hydrated, setLocation, clearLocation],
  );
  return <LocationContext.Provider value={value}>{children}</LocationContext.Provider>;
}

export function useLocation(): LocationContextValue {
  const value = useContext(LocationContext);
  if (value === null) {
    throw new Error('useLocation must be used inside <LocationProvider>');
  }
  return value;
}
