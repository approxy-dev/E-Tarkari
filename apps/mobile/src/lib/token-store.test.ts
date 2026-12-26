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

describe('saved session across app close/reopen (no remember-me choice)', () => {
  // A force-close/relaunch is a brand-new store instance (fresh
  // process memory) over the same keychain/keystore backing: only
  // what was written to secure storage can come back.
  const relaunch = (fake: ReturnType<typeof fakeSecureStore>) => new SecureStoreTokenStore(fake);

  it('login session is restored automatically after force-close/relaunch', async () => {
    const fake = fakeSecureStore();
    await relaunch(fake).save(session); // sign-in
    // App closed and reopened: no OTP, the saved session loads.
    await expect(relaunch(fake).load()).resolves.toEqual(session);
    await expect(relaunch(fake).load()).resolves.toEqual(session);
  });

  it('a rotated refresh pair replaces the saved session across relaunch', async () => {
    const fake = fakeSecureStore();
    await relaunch(fake).save(session);
    const rotated = { ...session, accessToken: 'access-2', refreshToken: 'refresh-2' };
    await relaunch(fake).save(rotated); // refresh rotation on reopen
    await expect(relaunch(fake).load()).resolves.toEqual(rotated);
  });

  it('an expired access token still restores (refresh on first 401, not a logout)', async () => {
    const fake = fakeSecureStore();
    const stale = { ...session, accessExpiresAt: Date.now() - 60_000 };
    await relaunch(fake).save(stale);
    await expect(relaunch(fake).load()).resolves.toEqual(stale);
  });

  it('manual logout clears the saved session; relaunch stays signed out', async () => {
    const fake = fakeSecureStore();
    await relaunch(fake).save(session);
    await relaunch(fake).clear(); // logout / refused refresh
    expect(fake.map.size).toBe(0);
    await expect(relaunch(fake).load()).resolves.toBeNull();
  });

  it('one transient keystore failure does not lose or resurrect the session', async () => {
    const fake = fakeSecureStore();
    const failOnce = { get: 1, set: 1, del: 1 };
    const flaky: SecureStoreModuleLike = {
      isAvailableAsync: () => Promise.resolve(true),
      getItemAsync: (key) =>
        failOnce.get-- > 0 ? Promise.reject(new Error('keystore busy')) : fake.getItemAsync(key),
      setItemAsync: (key, value) =>
        failOnce.set-- > 0
          ? Promise.reject(new Error('keystore busy'))
          : fake.setItemAsync(key, value),
      deleteItemAsync: (key) =>
        failOnce.del-- > 0 ? Promise.reject(new Error('keystore busy')) : fake.deleteItemAsync(key),
    };
    await new SecureStoreTokenStore(flaky).save(session);
    expect(fake.map.size).toBe(1); // persisted, not demoted to memory
    await expect(new SecureStoreTokenStore(flaky).load()).resolves.toEqual(session);
    await new SecureStoreTokenStore(flaky).clear();
    expect(fake.map.size).toBe(0); // deleted, cannot resurrect
    await expect(relaunch(fake).load()).resolves.toBeNull();
  });
});
