/**
 * Token storage (T10.01 interface, T11.01 backing).
 *
 * HARD RULE (ROADMAP §12): bearer/refresh tokens never sit in
 * AsyncStorage or any other plaintext store. The backing is
 * `expo-secure-store` (iOS Keychain / Android Keystore), added to
 * apps/mobile/package.json in T11.01 at the SDK-bundled version
 * (docs/phase10-notes.md §1.1/§10.2). A cold start now restores the
 * session through the `load()` call app-provider already made.
 *
 * The module is loaded through the same guarded `require` seam as
 * push/location/photo: where secure store is unavailable (web, or a
 * build without the native module) the factory falls back to memory
 * — tokens live for the process lifetime and nothing secret is
 * written to a plaintext store as a substitute. Nothing else in the
 * app touches storage for tokens.
 */

export interface StoredSession {
  accessToken: string;
  refreshToken: string;
  /** Epoch ms when the access token expires (from `expiresIn`). */
  accessExpiresAt: number;
  user: {
    id: string;
    fullName: string;
    phone: string;
    role: string;
    preferredLanguage: 'en' | 'ne';
    status: string;
  };
}

export interface TokenStore {
  load(): Promise<StoredSession | null>;
  save(session: StoredSession): Promise<void>;
  clear(): Promise<void>;
}

/** Process-lifetime store; the fallback where secure store is unavailable. */
export class InMemoryTokenStore implements TokenStore {
  private session: StoredSession | null = null;

  load(): Promise<StoredSession | null> {
    return Promise.resolve(this.session);
  }

  save(session: StoredSession): Promise<void> {
    this.session = session;
    return Promise.resolve();
  }

  clear(): Promise<void> {
    this.session = null;
    return Promise.resolve();
  }
}

/** The slice of `expo-secure-store` this file uses; injected in tests. */
export interface SecureStoreModuleLike {
  isAvailableAsync(): Promise<boolean>;
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

const SESSION_KEY = 'etarkari.session.v1';

declare const require: (id: string) => unknown;

function loadSecureStoreModule(): SecureStoreModuleLike | null {
  try {
    // Guarded optional require, same pattern as expo-push-provider:
    // Metro bundles a throwing stub when the native module is absent.
    const loaded = require('expo-secure-store') as Partial<SecureStoreModuleLike> | null;
    if (
      loaded &&
      typeof loaded.isAvailableAsync === 'function' &&
      typeof loaded.getItemAsync === 'function' &&
      typeof loaded.setItemAsync === 'function' &&
      typeof loaded.deleteItemAsync === 'function'
    ) {
      return loaded as SecureStoreModuleLike;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Keychain/Keystore-backed store. Every operation re-checks
 * availability and degrades to the in-memory fallback rather than
 * throwing into the auth flow: a device whose keystore is broken
 * gets a process-lifetime session, not a crash or a plaintext copy.
 * A stored value that no longer parses (shape changed across app
 * versions) is treated as no session and cleared.
 *
 * Persistence is the default and only mode (no remember-me choice):
 * a saved session must survive the app being closed and reopened,
 * ending only on manual logout or a definitively refused refresh.
 * A single transient keystore failure must not silently demote the
 * session to process memory (lost on close) or leave a deleted
 * session behind to resurrect after logout, so each secure-store
 * operation is retried once before degrading.
 */
export class SecureStoreTokenStore implements TokenStore {
  private readonly fallback = new InMemoryTokenStore();

  constructor(private readonly secureStore: SecureStoreModuleLike) {}

  private async available(): Promise<boolean> {
    try {
      return await this.secureStore.isAvailableAsync();
    } catch {
      return false;
    }
  }

  /** Runs a secure-store operation, retrying one transient failure. */
  private async withRetry<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch {
      return operation();
    }
  }

  async load(): Promise<StoredSession | null> {
    if (!(await this.available())) return this.fallback.load();
    let raw: string | null;
    try {
      raw = await this.withRetry(() => this.secureStore.getItemAsync(SESSION_KEY));
    } catch {
      return this.fallback.load();
    }
    if (raw === null) return null;
    try {
      const parsed = JSON.parse(raw) as StoredSession;
      if (
        typeof parsed.accessToken !== 'string' ||
        typeof parsed.refreshToken !== 'string' ||
        typeof parsed.accessExpiresAt !== 'number' ||
        typeof parsed.user?.id !== 'string'
      ) {
        throw new Error('stored session has an unexpected shape');
      }
      return parsed;
    } catch {
      await this.clear();
      return null;
    }
  }

  async save(session: StoredSession): Promise<void> {
    if (!(await this.available())) return this.fallback.save(session);
    try {
      await this.withRetry(() =>
        this.secureStore.setItemAsync(SESSION_KEY, JSON.stringify(session)),
      );
    } catch {
      await this.fallback.save(session);
    }
  }

  async clear(): Promise<void> {
    await this.fallback.clear();
    if (!(await this.available())) return;
    try {
      await this.withRetry(() => this.secureStore.deleteItemAsync(SESSION_KEY));
    } catch {
      // Already gone or keystore unreachable: the in-memory copy is
      // cleared either way, and logout must not fail on storage.
    }
  }
}

/**
 * The app-wide store: secure store where the native module exists,
 * memory where it does not (web). No caller changes either way.
 */
export function createTokenStore(
  secureStore: SecureStoreModuleLike | null = loadSecureStoreModule(),
): TokenStore {
  return secureStore ? new SecureStoreTokenStore(secureStore) : new InMemoryTokenStore();
}

/** Shared instance so every module sees the same session. */
export const tokenStore: TokenStore = createTokenStore();
