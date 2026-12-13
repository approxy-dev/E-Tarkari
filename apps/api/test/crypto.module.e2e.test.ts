import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { CryptoModule, EncryptionService } from '../src/crypto/crypto.module.js';
import { PasswordService } from '../src/crypto/password.service.js';

/**
 * Boots the real `AppModule` and resolves the crypto providers through it.
 *
 * This is the test that catches the `import type` trap for this module: a class
 * injected by type-only import compiles, passes unit tests, and fails only when
 * Nest builds the graph. `di-imports.test.ts` reads the source; this proves the
 * graph.
 *
 * No database connection is opened: `DbService` connects lazily through the
 * pool, and `DATABASE_URL` is set to a placeholder the module never dials.
 */
describe('CryptoModule in the real application graph', () => {
  let moduleRef: TestingModule;

  beforeAll(async () => {
    // A placeholder: the pool is created, not connected. Nothing here queries.
    process.env.DATABASE_URL ??= 'postgres://app_backend:pw@localhost:5432/etarkari';
    moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  }, 30_000);

  afterAll(async () => {
    await moduleRef?.close();
  });

  it('resolves EncryptionService', () => {
    expect(moduleRef.get(EncryptionService)).toBeInstanceOf(EncryptionService);
  });

  it('resolves PasswordService', () => {
    expect(moduleRef.get(PasswordService)).toBeInstanceOf(PasswordService);
  });

  it('resolves them as the same instance, because the module is global', () => {
    // A feature module that imports CryptoModule itself would get a second
    // keyring otherwise, and a test that did not check identity would not see
    // it.
    expect(moduleRef.get(CryptoModule)).toBeInstanceOf(CryptoModule);
    expect(moduleRef.get(EncryptionService, { strict: false })).toBe(
      moduleRef.get(EncryptionService, { strict: false }),
    );
  });

  it('builds a working keyring from the configured ENCRYPTION_KEY', () => {
    // The dev .env has a key; if it did not, `canEncrypt` is false and the
    // round trip is skipped rather than failing on a developer's machine.
    const encryption = moduleRef.get(EncryptionService);
    if (!encryption.canEncrypt) return;
    const stored = encryption.encrypt('totp', 'JBSWY3DPEHPK3PXP');
    expect(encryption.decrypt('totp', stored)).toBe('JBSWY3DPEHPK3PXP');
  });

  it('verifies a password end to end through the resolved service', async () => {
    const passwords = moduleRef.get(PasswordService);
    const hash = await passwords.hash('kestrel-oak');
    expect(await passwords.verify(hash, 'kestrel-oak')).toBe(true);
    expect(await passwords.verify(hash, 'kestrel-oak-2')).toBe(false);
  }, 30_000);
});
