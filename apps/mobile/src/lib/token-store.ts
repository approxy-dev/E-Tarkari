/**
 * Token storage (T10.01) — behind an interface, because the package
 * that must back it is not installed yet.
 *
 * HARD RULE (ROADMAP §12): bearer/refresh tokens never sit in
 * AsyncStorage or any other plaintext store. The correct backing is
 * `expo-secure-store` (iOS Keychain / Android Keystore), which is
 * NOT in apps/mobile/package.json and cannot be added in this
 * environment (pnpm install fails on this filesystem; see
 * docs/phase10-notes.md §1 for the exact package/version CI/T11.01
 * must add).
 *
 * Until then the only honest option with installed dependencies is
 * memory: tokens live for the process lifetime, a cold start lands
 * on login, and nothing secret is written to disk. Swapping in
 * secure store is a one-file change: implement {@link TokenStore}
 * over `expo-secure-store` and change {@link createTokenStore}.
 * Nothing else in the app touches storage for tokens.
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

/** Process-lifetime store; see the file header for why this is interim. */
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

/**
 * The app-wide store. When `expo-secure-store` lands, this factory
 * returns the secure implementation and no caller changes.
 */
export function createTokenStore(): TokenStore {
  return new InMemoryTokenStore();
}

/** Shared instance so every module sees the same session. */
export const tokenStore: TokenStore = createTokenStore();
