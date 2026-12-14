import { describe, expect, it } from 'vitest';
import {
  InMemoryTokenStore,
  SecureStoreTokenStore,
  createTokenStore,
  type SecureStoreModuleLike,
  type StoredSession,
} from './token-store';

/**
 * T11.01: the secure-store backing behind the T10.01 TokenStore
 * interface, tested against a fake module — no device in this
 * environment, and the native module must never be required here.
 */

const session: StoredSession = {
  accessToken: 'access',
  refreshToken: 'refresh',
  accessExpiresAt: 123,
  user: {
    id: 'u1',
    fullName: 'Test',
    phone: '+977********678',
    role: 'customer',
    preferredLanguage: 'ne',
    status: 'active',
  },
};

function fakeSecureStore(available = true): SecureStoreModuleLike & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    isAvailableAsync: () => Promise.resolve(available),
    getItemAsync: (key) => Promise.resolve(map.get(key) ?? null),
    setItemAsync: (key, value) => {
      map.set(key, value);
      return Promise.resolve();
    },
    deleteItemAsync: (key) => {
      map.delete(key);
      return Promise.resolve();
    },
  };
}

describe('SecureStoreTokenStore', () => {
  it('round-trips through the secure module and clears', async () => {
    const fake = fakeSecureStore();
    const store = new SecureStoreTokenStore(fake);
    await expect(store.load()).resolves.toBeNull();
    await store.save(session);
    expect(fake.map.size).toBe(1);
    await expect(store.load()).resolves.toEqual(session);
    await store.clear();
    expect(fake.map.size).toBe(0);
    await expect(store.load()).resolves.toBeNull();
  });

  it('treats a corrupt stored value as no session and clears it', async () => {
    const fake = fakeSecureStore();
    fake.map.set('etarkari.session.v1', '{"accessToken":42}');
    const store = new SecureStoreTokenStore(fake);
    await expect(store.load()).resolves.toBeNull();
    expect(fake.map.size).toBe(0);
  });

  it('falls back to process memory when secure store is unavailable', async () => {
    const fake = fakeSecureStore(false);
    const store = new SecureStoreTokenStore(fake);
    await store.save(session);
    // Nothing was written to the (unavailable) secure module, and
    // nothing plaintext stands in for it: memory only.
    expect(fake.map.size).toBe(0);
    await expect(store.load()).resolves.toEqual(session);
    await store.clear();
    await expect(store.load()).resolves.toBeNull();
  });
});

describe('createTokenStore', () => {
  it('uses secure store when the module is present, memory when not', () => {
    expect(createTokenStore(fakeSecureStore())).toBeInstanceOf(SecureStoreTokenStore);
    expect(createTokenStore(null)).toBeInstanceOf(InMemoryTokenStore);
  });
});
