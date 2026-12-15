import { Platform } from 'react-native';
import {
  CART_QUEUE_STORAGE_KEY,
  CHECKOUT_DRAFT_STORAGE_KEY,
  READ_CACHE_STORAGE_KEY,
  readCache,
} from './offline';

/**
 * Key-value persistence seam for offline state (T10.09): the read
 * cache snapshot, the cart-mutation queue and the checkout draft.
 * None of it is secret (no tokens, no delivery code, no KYC
 * material — offline.ts refuses those payloads), so plain
 * key-value storage is the right home, unlike the token store.
 *
 * Backed by `@react-native-async-storage/async-storage` (installed),
 * loaded behind a guarded require so a runtime without the native
 * module (Expo Go, a web build without it) degrades honestly
 * instead of crashing at import: web localStorage next, then a
 * process-lifetime memory store — never faked persistence.
 */
export interface KeyValueStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

interface AsyncStorageModuleLike {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

declare const require: (id: string) => unknown;

/** Loads AsyncStorage, or null when this runtime lacks the native module. */
export function loadAsyncStorageModule(): AsyncStorageModuleLike | null {
  try {
    const loaded = require('@react-native-async-storage/async-storage') as
      ({ default?: Partial<AsyncStorageModuleLike> } & Partial<AsyncStorageModuleLike>) | null;
    const candidate: Partial<AsyncStorageModuleLike> | null | undefined = loaded?.default ?? loaded;
    if (
      candidate === null ||
      candidate === undefined ||
      typeof candidate.getItem !== 'function' ||
      typeof candidate.setItem !== 'function' ||
      typeof candidate.removeItem !== 'function'
    ) {
      return null;
    }
    return candidate as AsyncStorageModuleLike;
  } catch {
    return null;
  }
}

interface WebStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function webLocalStorage(): WebStorageLike | null {
  if (Platform.OS !== 'web') return null;
  try {
    return (globalThis as { localStorage?: WebStorageLike }).localStorage ?? null;
  } catch {
    return null;
  }
}

class MemoryStore implements KeyValueStore {
  private values = new Map<string, string>();
  async getItem(key: string): Promise<string | null> {
    return this.values.get(key) ?? null;
  }
  async setItem(key: string, value: string): Promise<void> {
    this.values.set(key, value);
  }
  async removeItem(key: string): Promise<void> {
    this.values.delete(key);
  }
}

let sharedStore: KeyValueStore | null = null;

/** The app-wide offline store (lazy singleton). */
export function getPersistentStore(): KeyValueStore {
  if (sharedStore !== null) return sharedStore;
  const asyncStorage = loadAsyncStorageModule();
  if (asyncStorage !== null) {
    sharedStore = asyncStorage;
    return sharedStore;
  }
  const web = webLocalStorage();
  if (web !== null) {
    sharedStore = {
      getItem: async (key) => {
        try {
          return web.getItem(key);
        } catch {
          return null;
        }
      },
      setItem: async (key, value) => {
        try {
          web.setItem(key, value);
        } catch {
          // Quota/private mode: offline state stays in memory.
        }
      },
      removeItem: async (key) => {
        try {
          web.removeItem(key);
        } catch {
          // As above.
        }
      },
    };
    return sharedStore;
  }
  sharedStore = new MemoryStore();
  return sharedStore;
}

/**
 * Wipes every offline artefact: read cache, cart queue, checkout
 * draft. Called on sign-out and session end so a shared phone
 * never shows the previous customer's saved catalog/cart intent
 * to the next sign-in.
 */
export async function clearOfflineData(): Promise<void> {
  readCache.clear();
  const store = getPersistentStore();
  await Promise.allSettled([
    store.removeItem(READ_CACHE_STORAGE_KEY),
    store.removeItem(CART_QUEUE_STORAGE_KEY),
    store.removeItem(CHECKOUT_DRAFT_STORAGE_KEY),
  ]);
}
