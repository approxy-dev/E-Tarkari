import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Authenticated encryption for values the API must be able to read back.
 *
 * Two kinds of data are stored this way: TOTP secrets (which must be read to
 * check a code) and KYC identity numbers (which must be read by a reviewer).
 * Passwords are not — they are hashed, one-way, by `PasswordService`.
 *
 * **AES-256-GCM, not CBC.** GCM authenticates as well as encrypts, so a
 * modified ciphertext fails to decrypt instead of producing plausible garbage.
 * With CBC, flipping a bit in the ciphertext flips a bit in the plaintext and
 * there is no way to tell a real TOTP secret from a corrupted one.
 *
 * ## Wire format
 *
 * ```
 * [ version: 1 ][ nonce: 12 ][ tag: 16 ][ ciphertext: n ]
 * ```
 *
 * - **Version** is the *key* version, not a format version. It is how key
 *   rotation works: new writes use the current version, and a read looks up the
 *   key with the stored version, so rotating `ENCRYPTION_KEY` does not orphan a
 *   single existing row. Without it, rotation means re-encrypting every secret
 *   in one transaction and a bug there loses them.
 * - **Nonce** is 12 bytes, generated fresh per call. A reused (key, nonce) pair
 *   in GCM is a total break: it exposes the XOR of the two plaintexts and the
 *   authentication key. Generating it per call is the only safe source.
 * - **Tag** is the 16-byte authentication tag, kept outside the ciphertext so
 *   the layout is fixed and a truncated value is detectable by length alone.
 *
 * The version byte is *outside* the authenticated data. Moving it changes which
 * key is used, so an attacker who flips it causes a decryption failure with the
 * wrong key rather than a silent substitution — which is the same outcome as
 * tampering with the ciphertext.
 */

/** Bytes of a 256-bit AES key. */
const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

/** Length of the fixed prefix: version + nonce + tag. */
const HEADER_BYTES = 1 + NONCE_BYTES + TAG_BYTES;

/** One key, identified by the version byte stored alongside the ciphertext. */
export interface EncryptionKey {
  /** 1–255. Written into the first byte of every ciphertext it produces. */
  version: number;
  /** 32 raw bytes. */
  key: Buffer;
}

/**
 * Validates a key and normalises it.
 *
 * The version must fit in one byte because that is how much space it gets, and
 * the key must be exactly 32 bytes because AES-256 takes exactly that. Both are
 * checked here rather than trusted from config so that a test, a script or a
 * future key source cannot produce ciphertext nothing can decrypt.
 */
export function createEncryptionKey(version: number, key: Buffer): EncryptionKey {
  if (!Number.isInteger(version) || version < 1 || version > 255) {
    throw new RangeError('Encryption key version must be an integer between 1 and 255.');
  }
  if (key.length !== KEY_BYTES) {
    throw new RangeError(`Encryption key must be ${KEY_BYTES} bytes, got ${key.length}.`);
  }
  // Copy, so a caller reusing its buffer cannot change a key that is already
  // encrypting.
  return { version, key: Buffer.from(key) };
}

/**
 * Raised when a ciphertext cannot be decrypted.
 *
 * Deliberately one error with no detail: the caller distinguishes "wrong key",
 * "tampered", "truncated" only for logs, and every one of them means the same
 * thing operationally — this value is unreadable and must be re-enrolled. A
 * message that said which check failed would be an oracle for an attacker
 * probing the format.
 */
export class DecryptionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DecryptionError';
  }
}

/**
 * Encrypts `plaintext` under the given key.
 *
 * `plaintext` is a string and is encrypted as UTF-8. The `purpose` argument is
 * bound in as additional authenticated data: it is not stored, but decryption
 * must supply the same string. That is what stops a ciphertext written for one
 * column being replayed into another — swapping a TOTP secret for a KYC number
 * would decrypt correctly without it, and the API would then treat one as the
 * other.
 */
export function aesGcmEncrypt(
  encryptionKey: EncryptionKey,
  purpose: string,
  plaintext: string,
): Buffer {
  if (purpose === '') {
    throw new Error('aesGcmEncrypt needs a purpose: it is the context the ciphertext is bound to.');
  }

  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey.key, nonce, {
    authTagLength: TAG_BYTES,
  });
  cipher.setAAD(Buffer.from(purpose, 'utf8'));

  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return Buffer.concat([Buffer.from([encryptionKey.version]), nonce, tag, ciphertext]);
}

/**
 * Decrypts a value produced by {@link aesGcmEncrypt}.
 *
 * The key is chosen by the version byte, so the caller passes a lookup rather
 * than a key: a row written before a rotation still decrypts with the old key.
 * Returns the UTF-8 plaintext, or throws `DecryptionError`.
 */
export function aesGcmDecrypt(
  findKey: (version: number) => EncryptionKey | undefined,
  purpose: string,
  payload: Buffer,
): string {
  if (purpose === '') {
    throw new Error('aesGcmDecrypt needs the purpose the value was encrypted with.');
  }
  if (payload.length < HEADER_BYTES) {
    // The header is 29 bytes; a zero-length ciphertext body is valid, because
    // an empty string encrypts to a header and nothing else. So the guard is
    // `<`. The message names the actual length: a truncated row is a data
    // problem, and a legible length beats an authentication failure later.
    throw new DecryptionError(
      `Ciphertext is ${payload.length} bytes; at least ${HEADER_BYTES} are needed.`,
    );
  }

  const version = payload[0];
  if (version === undefined) {
    // Unreachable after the length check above; stated so the index access is
    // not assumed non-undefined.
    throw new DecryptionError('Ciphertext is empty.');
  }
  const encryptionKey = findKey(version);
  if (!encryptionKey) {
    throw new DecryptionError(
      `No encryption key for version ${version}. The key was removed from the keyring ` +
        'before every value written with it was re-encrypted.',
    );
  }

  const nonce = payload.subarray(1, 1 + NONCE_BYTES);
  const tag = payload.subarray(1 + NONCE_BYTES, HEADER_BYTES);
  const ciphertext = payload.subarray(HEADER_BYTES);

  const decipher = createDecipheriv('aes-256-gcm', encryptionKey.key, nonce, {
    authTagLength: TAG_BYTES,
  });
  decipher.setAAD(Buffer.from(purpose, 'utf8'));
  decipher.setAuthTag(tag);

  try {
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch (error) {
    // `final()` throws "Unsupported state or unable to authenticate data" for
    // every failure: a wrong key, a modified byte, a swapped purpose. One
    // message, no detail — see `DecryptionError`.
    throw new DecryptionError(
      `Decryption failed for purpose "${purpose}": the value is corrupt, was written with ` +
        `a different purpose, or was modified. (${
          error instanceof Error ? error.message : String(error)
        })`,
    );
  }
}

/** The version byte of an existing ciphertext, for a re-encryption job. */
export function encryptionVersionOf(payload: Buffer): number {
  const version = payload[0];
  if (version === undefined) throw new DecryptionError('Ciphertext is empty.');
  return version;
}
