import { describe, expect, it } from 'vitest';
import {
  LOCATION_STORAGE_KEY,
  parseSavedLocation,
  readSavedLocation,
  writeSavedLocation,
  type LocationStorage,
} from './location';

// Dhangadhi-ish pin, inside Nepal bounds.
const PIN = { lat: 28.7, lng: 80.59, label: 'Dhangadhi' };

function memoryStorage(): LocationStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
}

describe('parseSavedLocation', () => {
  it('round-trips a valid pin (with optional addressId)', () => {
    expect(parseSavedLocation(JSON.stringify(PIN))).toEqual(PIN);
    expect(parseSavedLocation(JSON.stringify({ ...PIN, addressId: 'addr-1' }))).toEqual({
      ...PIN,
      addressId: 'addr-1',
    });
  });

  it('rejects absent, malformed and out-of-Nepal values', () => {
    expect(parseSavedLocation(null)).toBeNull();
    expect(parseSavedLocation('not json')).toBeNull();
    expect(parseSavedLocation(JSON.stringify({ lat: 0, lng: 0, label: 'Null Island' }))).toBeNull();
    expect(parseSavedLocation(JSON.stringify({ ...PIN, label: '  ' }))).toBeNull();
    expect(parseSavedLocation(JSON.stringify({ lat: '28.7', lng: 80.59, label: 'x' }))).toBeNull();
  });
});

describe('read/writeSavedLocation', () => {
  it('persists under the versioned key and clears', () => {
    const storage = memoryStorage();
    writeSavedLocation(storage, PIN);
    expect(storage.map.has(LOCATION_STORAGE_KEY)).toBe(true);
    expect(readSavedLocation(storage)).toEqual(PIN);
    writeSavedLocation(storage, null);
    expect(readSavedLocation(storage)).toBeNull();
  });

  it('never persists an invalid pin', () => {
    const storage = memoryStorage();
    writeSavedLocation(storage, { lat: 0, lng: 0, label: 'Nowhere' });
    expect(readSavedLocation(storage)).toBeNull();
  });

  it('storage failures degrade to no-location, not a crash', () => {
    const broken: LocationStorage = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    };
    expect(readSavedLocation(broken)).toBeNull();
    expect(() => writeSavedLocation(broken, PIN)).not.toThrow();
  });
});
