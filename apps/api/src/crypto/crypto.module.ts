import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { AppConfig } from '../config/config.module.js';
import {
  DecryptionError,
  aesGcmDecrypt,
  aesGcmEncrypt,
  createEncryptionKey,
  encryptionVersionOf,
  type EncryptionKey,
} from './aes-gcm.js';
import { PasswordService } from './password.service.js';

/**
 * The encryption keyring, built once from validated config.
 *
 * ## Why a lookup rather than a single key
 *
 * A row encrypted with key version 1 must still decrypt after `ENCRYPTION_KEY`
 * is rotated to version 2. The ciphertext carries its version, so the read path
 * needs a way to find the key for *that* version — that is this service.
 * Without it, rotation means re-encrypting every TOTP secret and KYC number in
 * one transaction, and an error there loses the ability to log in with MFA.
 *
 * ## Rotation in practice
 *
 * 1. Add the new key and bump `ENCRYPTION_KEY_VERSION`.
 * 2. Keep the old key in `ENCRYPTION_KEY_PREVIOUS_VERSIONS` and the old value in
 *    `ENCRYPTION_KEY_PREVIOUS` — a rotation is a deploy, and rows written by the
 *    previous version are still out there.
 * 3. A background job re-encrypts rows whose `encryptionVersionOf` is behind.
 * 4. Remove the old key only when no row reports the old version.
 *
 * `warnAboutRetiredKeys` covers step 4 in reverse: a key version that is
 * configured as "previous" but that nothing has needed for a while is a hint
 * that the re-encryption finished.
 */
@Injectable()
export class EncryptionService {
  private readonly logger = new Logger('Encryption');
  private readonly keys = new Map<number, EncryptionKey>();
  private readonly currentVersion: number;

  constructor(config: AppConfig) {
    this.currentVersion = config.ENCRYPTION_KEY_VERSION;

    // The current key is optional in config so a developer can boot before
    // setting up auth; any feature that encrypts requires it.
    const current = config.ENCRYPTION_KEY;
    if (current) {
      this.keys.set(
        this.currentVersion,
        createEncryptionKey(this.currentVersion, Buffer.from(current, 'base64')),
      );
    }

    // Previous keys: parallel arrays on purpose, because a map in an env
    // variable would need its own parser and a second format to get wrong.
    const versions = config.ENCRYPTION_KEY_PREVIOUS_VERSIONS;
    const previous = config.ENCRYPTION_KEY_PREVIOUS;
    if (versions.length !== previous.length) {
      throw new Error(
        'ENCRYPTION_KEY_PREVIOUS and ENCRYPTION_KEY_PREVIOUS_VERSIONS must have the same ' +
          `number of entries (got ${previous.length} and ${versions.length}).`,
      );
    }
    for (let i = 0; i < versions.length; i += 1) {
      const version = versions[i];
      const raw = previous[i];
      if (version === undefined || raw === undefined) {
        // Unreachable: the length check above ran. Stated so the indexed
        // access is not assumed non-undefined.
        throw new Error('Encryption keyring entries are misaligned.');
      }
      if (version === this.currentVersion) {
        throw new Error(
          `ENCRYPTION_KEY_PREVIOUS_VERSIONS contains the current version ${version}; ` +
            'a key cannot be both current and previous.',
        );
      }
      if (this.keys.has(version)) {
        throw new Error(`ENCRYPTION_KEY_PREVIOUS_VERSIONS lists version ${version} twice.`);
      }
      this.keys.set(version, createEncryptionKey(version, Buffer.from(raw, 'base64')));
    }
  }

  /** True when the current key is configured, so this service can encrypt. */
  get canEncrypt(): boolean {
    return this.keys.has(this.currentVersion);
  }

  /**
   * Encrypts a value for storage, under the current key.
   *
   * `purpose` binds the ciphertext to its column: a TOTP secret and a KYC
   * number are both short strings, and without a purpose a value moved from one
   * column to the other would decrypt and be treated as the wrong kind of data.
   */
  encrypt(purpose: string, plaintext: string): Buffer {
    if (!this.canEncrypt) {
      throw new Error('ENCRYPTION_KEY is not set, so nothing can be encrypted. See .env.example.');
    }
    return aesGcmEncrypt(this.requireKey(this.currentVersion), purpose, plaintext);
  }

  /** Decrypts a stored value, using the key its version byte names. */
  decrypt(purpose: string, payload: Buffer): string {
    return aesGcmDecrypt((version) => this.keys.get(version), purpose, payload);
  }

  /** The key version a stored value was written with. */
  versionOf(payload: Buffer): number {
    return encryptionVersionOf(payload);
  }

  /** True when a stored value predates the current key and should be re-encrypted. */
  needsReencryption(payload: Buffer): boolean {
    return this.versionOf(payload) !== this.currentVersion;
  }

  private requireKey(version: number): EncryptionKey {
    const key = this.keys.get(version);
    if (!key) {
      // Unreachable after `canEncrypt`, but stated rather than asserted so a
      // future caller cannot hit an `undefined` key.
      throw new DecryptionError(`No encryption key for version ${version}.`);
    }
    return key;
  }

  /**
   * Warns when a version is configured but the current one is missing from the
   * keyring in a production-like environment.
   *
   * Called from the module's init hook rather than the constructor so the
   * message reaches the logger after it is configured.
   */
  warnIfMisconfigured(isProductionLike: boolean): void {
    if (!this.canEncrypt) {
      if (isProductionLike) {
        // The schema already refuses this in production; reaching here means
        // the value was empty rather than absent, which the schema allows.
        this.logger.error('ENCRYPTION_KEY is not set in a production-like environment.');
      } else {
        this.logger.warn(
          'ENCRYPTION_KEY is not set: features that store secrets (MFA, KYC) are unavailable.',
        );
      }
      return;
    }
    if (this.keys.size > 1) {
      this.logger.log(
        `Encryption keyring holds ${this.keys.size} versions; current is ${this.currentVersion}.`,
      );
    }
  }
}

/**
 * Exposes encryption and password hashing to every module.
 *
 * Global for the same reason `DbModule` is: nearly every feature that stores a
 * secret needs it, and threading an import through a dozen modules would only
 * repeat the same line.
 */
@Global()
@Module({
  providers: [EncryptionService, PasswordService],
  exports: [EncryptionService, PasswordService],
})
export class CryptoModule {}
