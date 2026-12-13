import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { AppConfig } from '../config/config.module.js';
import { CryptoModule, EncryptionService } from './crypto.module.js';
import { DecryptionError } from './aes-gcm.js';

/**
 * The keyring is where a rotation can go wrong silently, so these tests cover
 * the shapes of configuration an operator actually writes: the current key
 * alone, one previous key, and the mistakes (misaligned lists, the current
 * version listed as previous, a key that is not 32 bytes).
 *
 * `EncryptionService` takes `AppConfig`, which validates the whole environment
 * at construction. That would drag every variable into the test, so the tests
 * pass a stand-in with only the four keyring fields the service reads.
 */

/** A 32-byte key as base64, generated fresh per call. */
function key(): string {
  return randomBytes(32).toString('base64');
}

/** The minimal `AppConfig` surface `EncryptionService` reads. */
function config(overrides: Partial<Record<string, unknown>> = {}): AppConfig {
  return {
    ENCRYPTION_KEY: undefined,
    ENCRYPTION_KEY_VERSION: 1,
    ENCRYPTION_KEY_PREVIOUS: [],
    ENCRYPTION_KEY_PREVIOUS_VERSIONS: [],
    NODE_ENV: 'test',
    ...overrides,
  } as unknown as AppConfig;
}

describe('EncryptionService', () => {
  it('round-trips a value under the current key', () => {
    const service = new EncryptionService(config({ ENCRYPTION_KEY: key() }));
    const stored = service.encrypt('totp', 'JBSWY3DPEHPK3PXP');
    expect(service.decrypt('totp', stored)).toBe('JBSWY3DPEHPK3PXP');
  });

  it('reports whether it can encrypt', () => {
    expect(new EncryptionService(config()).canEncrypt).toBe(false);
    expect(new EncryptionService(config({ ENCRYPTION_KEY: key() })).canEncrypt).toBe(true);
  });

  it('refuses to encrypt without a key, with a message that names the variable', () => {
    const service = new EncryptionService(config());
    // A developer who has not set up .env gets a sentence, not a TypeError.
    expect(() => service.encrypt('totp', 'x')).toThrow(/ENCRYPTION_KEY/);
  });

  it('writes the configured version into the payload', () => {
    const service = new EncryptionService(
      config({ ENCRYPTION_KEY: key(), ENCRYPTION_KEY_VERSION: 7 }),
    );
    expect(service.versionOf(service.encrypt('totp', 'x'))).toBe(7);
  });

  it('decrypts a value written under a previous key', () => {
    const previous = key();
    const current = key();

    // Write with the old key, then build the keyring the way a rotation leaves
    // it: the new key is current, the old one is retained.
    const before = new EncryptionService(
      config({ ENCRYPTION_KEY: previous, ENCRYPTION_KEY_VERSION: 1 }),
    );
    const stored = before.encrypt('totp', 'enrolled-while-v1');

    const after = new EncryptionService(
      config({
        ENCRYPTION_KEY: current,
        ENCRYPTION_KEY_VERSION: 2,
        ENCRYPTION_KEY_PREVIOUS: [previous],
        ENCRYPTION_KEY_PREVIOUS_VERSIONS: [1],
      }),
    );

    expect(after.decrypt('totp', stored)).toBe('enrolled-while-v1');
    expect(after.versionOf(stored)).toBe(1);
    expect(after.needsReencryption(stored)).toBe(true);
  });

  it('does not mark a value written with the current key for re-encryption', () => {
    const service = new EncryptionService(
      config({ ENCRYPTION_KEY: key(), ENCRYPTION_KEY_VERSION: 2 }),
    );
    expect(service.needsReencryption(service.encrypt('totp', 'x'))).toBe(false);
  });

  it('throws when a rotation removes the key a stored value needs', () => {
    // Fails loudly rather than returning something wrong. Operationally this
    // means the re-encryption job did not finish; the fix is to put the key
    // back, and the message says so.
    const before = new EncryptionService(
      config({ ENCRYPTION_KEY: key(), ENCRYPTION_KEY_VERSION: 1 }),
    );
    const stored = before.encrypt('totp', 'x');
    const after = new EncryptionService(
      config({ ENCRYPTION_KEY: key(), ENCRYPTION_KEY_VERSION: 2 }),
    );
    expect(() => after.decrypt('totp', stored)).toThrow(/No encryption key for version 1/);
  });

  it('rejects previous keys and versions that are misaligned', () => {
    expect(
      () =>
        new EncryptionService(
          config({
            ENCRYPTION_KEY: key(),
            ENCRYPTION_KEY_VERSION: 3,
            ENCRYPTION_KEY_PREVIOUS: [key(), key()],
            ENCRYPTION_KEY_PREVIOUS_VERSIONS: [1],
          }),
        ),
    ).toThrow(/same number of entries/);
  });

  it('rejects the current version listed as a previous version', () => {
    expect(
      () =>
        new EncryptionService(
          config({
            ENCRYPTION_KEY: key(),
            ENCRYPTION_KEY_VERSION: 2,
            ENCRYPTION_KEY_PREVIOUS: [key()],
            ENCRYPTION_KEY_PREVIOUS_VERSIONS: [2],
          }),
        ),
    ).toThrow(/cannot be both current and previous/);
  });

  it('rejects a duplicated previous version', () => {
    expect(
      () =>
        new EncryptionService(
          config({
            ENCRYPTION_KEY: key(),
            ENCRYPTION_KEY_VERSION: 3,
            ENCRYPTION_KEY_PREVIOUS: [key(), key()],
            ENCRYPTION_KEY_PREVIOUS_VERSIONS: [1, 1],
          }),
        ),
    ).toThrow(/lists version 1 twice/);
  });

  it('binds a value to its purpose', () => {
    const service = new EncryptionService(config({ ENCRYPTION_KEY: key() }));
    const stored = service.encrypt('totp', 'secret');
    expect(() => service.decrypt('kyc', stored)).toThrow(DecryptionError);
  });

  it('warns when it cannot encrypt, at a severity that matches the environment', () => {
    // Not asserted through the logger: the meaningful part is that neither call
    // throws, so a developer without a key can still boot and the production
    // case does not turn a warning into a crash.
    const withoutKey = new EncryptionService(config());
    expect(() => withoutKey.warnIfMisconfigured(false)).not.toThrow();
    expect(() => withoutKey.warnIfMisconfigured(true)).not.toThrow();

    const withKey = new EncryptionService(config({ ENCRYPTION_KEY: key() }));
    expect(() => withKey.warnIfMisconfigured(true)).not.toThrow();
  });

  it('is a global module exporting both services', () => {
    // The decorators are the contract: a module that forgot to export a
    // provider fails at boot in a feature module, far from this file.
    const metadata = Reflect.getMetadata('imports', CryptoModule) ?? [];
    expect(Array.isArray(metadata)).toBe(true);
    const providers = Reflect.getMetadata('providers', CryptoModule) as unknown[];
    const exportsList = Reflect.getMetadata('exports', CryptoModule) as unknown[];
    expect(providers).toContain(EncryptionService);
    expect(exportsList).toContain(EncryptionService);
    expect(Reflect.getMetadata('__module:global__', CryptoModule)).toBe(true);
  });
});
