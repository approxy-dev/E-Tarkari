import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  DecryptionError,
  aesGcmDecrypt,
  aesGcmEncrypt,
  createEncryptionKey,
  encryptionVersionOf,
  type EncryptionKey,
} from './aes-gcm.js';

/**
 * The properties that matter for stored secrets:
 *
 *   - a value written is read back unchanged;
 *   - a modified value does not decrypt to *something*, it fails;
 *   - every write differs, even for identical plaintext, so equal secrets are
 *     not visible from the ciphertext;
 *   - a value written for one purpose cannot be read as another;
 *   - a value written under an old key still decrypts after a rotation.
 */

/** Deterministic keys so a failure is reproducible; not secrets. */
const KEY_V1 = createEncryptionKey(1, Buffer.alloc(32, 0x11));
const KEY_V2 = createEncryptionKey(2, Buffer.alloc(32, 0x22));

/** A keyring lookup over the given keys. */
function keyring(...keys: EncryptionKey[]) {
  const byVersion = new Map(keys.map((key) => [key.version, key]));
  return (version: number) => byVersion.get(version);
}

describe('createEncryptionKey', () => {
  it('accepts a 32-byte key and versions 1–255', () => {
    expect(createEncryptionKey(1, Buffer.alloc(32)).version).toBe(1);
    expect(createEncryptionKey(255, Buffer.alloc(32)).version).toBe(255);
  });

  it('rejects a version outside one byte', () => {
    // The version is stored in a single byte; a value that does not fit would
    // silently truncate and decrypt with the wrong key later.
    expect(() => createEncryptionKey(0, Buffer.alloc(32))).toThrow(RangeError);
    expect(() => createEncryptionKey(256, Buffer.alloc(32))).toThrow(RangeError);
    expect(() => createEncryptionKey(1.5, Buffer.alloc(32))).toThrow(RangeError);
  });

  it('rejects a key that is not 32 bytes', () => {
    // AES-256 needs exactly 32; 16 would be AES-128 under the same call name.
    expect(() => createEncryptionKey(1, Buffer.alloc(16))).toThrow(RangeError);
    expect(() => createEncryptionKey(1, Buffer.alloc(31))).toThrow(RangeError);
    expect(() => createEncryptionKey(1, Buffer.alloc(33))).toThrow(RangeError);
  });

  it('copies the key, so a reused buffer cannot change it later', () => {
    const source = Buffer.alloc(32, 1);
    const key = createEncryptionKey(1, source);
    source.fill(2);
    expect(key.key.every((byte) => byte === 1)).toBe(true);
  });
});

describe('aesGcmEncrypt / aesGcmDecrypt', () => {
  it('round-trips a plaintext', () => {
    const payload = aesGcmEncrypt(KEY_V1, 'totp', 'JBSWY3DPEHPK3PXP');
    expect(aesGcmDecrypt(keyring(KEY_V1), 'totp', payload)).toBe('JBSWY3DPEHPK3PXP');
  });

  it('round-trips an empty string and a multi-byte string', () => {
    // Empty is a legitimate value for a cleared field; Devanagari proves the
    // UTF-8 boundary is handled and the byte count is not assumed.
    for (const plaintext of ['', 'काठमाडौं 🥕', 'a'.repeat(10_000)]) {
      const payload = aesGcmEncrypt(KEY_V1, 'kyc', plaintext);
      expect(aesGcmDecrypt(keyring(KEY_V1), 'kyc', payload)).toBe(plaintext);
    }
  });

  it('lays the payload out as version, nonce, tag, ciphertext', () => {
    const payload = aesGcmEncrypt(KEY_V1, 'totp', 'secret');
    // 1 + 12 + 16 + 6 = 35: the format is fixed, so a truncated or padded value
    // is detectable by length alone before any crypto runs.
    expect(payload).toHaveLength(1 + 12 + 16 + 'secret'.length);
    expect(payload[0]).toBe(1);
  });

  it('writes the key version into the first byte', () => {
    expect(aesGcmEncrypt(KEY_V2, 'totp', 'x')[0]).toBe(2);
    expect(encryptionVersionOf(aesGcmEncrypt(KEY_V2, 'totp', 'x'))).toBe(2);
  });

  it('uses a fresh nonce per call, so equal plaintexts differ', () => {
    // A reused (key, nonce) pair in GCM exposes the XOR of the plaintexts. Two
    // TOTP secrets that happened to be equal must not be visibly equal.
    const a = aesGcmEncrypt(KEY_V1, 'totp', 'same-secret');
    const b = aesGcmEncrypt(KEY_V1, 'totp', 'same-secret');
    expect(a.equals(b)).toBe(false);
    // The ciphertext bodies differ too, not just the nonce.
    expect(a.subarray(29).equals(b.subarray(29))).toBe(false);
    expect(aesGcmDecrypt(keyring(KEY_V1), 'totp', a)).toBe('same-secret');
    expect(aesGcmDecrypt(keyring(KEY_V1), 'totp', b)).toBe('same-secret');
  });

  it('produces a different nonce on every call across many calls', () => {
    const nonces = new Set(
      Array.from({ length: 500 }, () =>
        aesGcmEncrypt(KEY_V1, 'x', 'y').subarray(1, 13).toString('hex'),
      ),
    );
    expect(nonces.size).toBe(500);
  });

  it('throws when the ciphertext is tampered with', () => {
    const payload = aesGcmEncrypt(KEY_V1, 'totp', 'secret-value');
    payload[payload.length - 1] ^= 0x01;
    // GCM authenticates: this must fail rather than return a plausible wrong
    // string.
    expect(() => aesGcmDecrypt(keyring(KEY_V1), 'totp', payload)).toThrow(DecryptionError);
  });

  it('throws when the tag is tampered with', () => {
    const payload = aesGcmEncrypt(KEY_V1, 'totp', 'secret-value');
    payload[20] ^= 0x01;
    expect(() => aesGcmDecrypt(keyring(KEY_V1), 'totp', payload)).toThrow(DecryptionError);
  });

  it('throws when the nonce is tampered with', () => {
    const payload = aesGcmEncrypt(KEY_V1, 'totp', 'secret-value');
    payload[5] ^= 0x01;
    expect(() => aesGcmDecrypt(keyring(KEY_V1), 'totp', payload)).toThrow(DecryptionError);
  });

  it('throws with the wrong key', () => {
    const payload = aesGcmEncrypt(KEY_V1, 'totp', 'secret-value');
    // Same version, different key bytes: a mismatched key is a failed
    // authentication, not garbage output.
    const wrong = createEncryptionKey(1, Buffer.alloc(32, 0x33));
    expect(() => aesGcmDecrypt(keyring(wrong), 'totp', payload)).toThrow(DecryptionError);
  });

  it('throws when the purpose differs from the one it was encrypted with', () => {
    // A TOTP secret replayed into a KYC column would decrypt correctly without
    // this binding, and the API would then treat one as the other.
    const payload = aesGcmEncrypt(KEY_V1, 'totp', 'secret-value');
    expect(() => aesGcmDecrypt(keyring(KEY_V1), 'kyc', payload)).toThrow(DecryptionError);
  });

  it('throws when the version byte names a key that is gone', () => {
    const payload = aesGcmEncrypt(KEY_V1, 'totp', 'secret-value');
    expect(() => aesGcmDecrypt(keyring(KEY_V2), 'totp', payload)).toThrow(
      /No encryption key for version 1/,
    );
  });

  it('throws on a payload shorter than the header', () => {
    // 29 bytes is the minimum: version, nonce and tag with no body. Anything
    // less cannot be a value this module produced.
    for (const length of [0, 1, 12, 28]) {
      expect(() => aesGcmDecrypt(keyring(KEY_V1), 'x', Buffer.alloc(length))).toThrow(
        DecryptionError,
      );
    }
    // Exactly the header is a legitimate empty plaintext, and must not be
    // rejected for its length.
    const empty = aesGcmEncrypt(KEY_V1, 'x', '');
    expect(empty).toHaveLength(29);
    expect(aesGcmDecrypt(keyring(KEY_V1), 'x', empty)).toBe('');
  });

  it('throws on random bytes rather than returning garbage', () => {
    // Fuzz: any 40-byte buffer claims version 0x?? and must either fail the key
    // lookup or the tag check. Neither may return a string.
    for (let i = 0; i < 200; i += 1) {
      const payload = randomBytes(40);
      expect(() => aesGcmDecrypt(keyring(KEY_V1), 'totp', payload)).toThrow(DecryptionError);
    }
  });

  it('refuses an empty purpose on both sides', () => {
    // A purpose is not optional: an empty one silently disables the column
    // binding and looks like it works.
    expect(() => aesGcmEncrypt(KEY_V1, '', 'x')).toThrow(/purpose/);
    const payload = aesGcmEncrypt(KEY_V1, 'totp', 'x');
    expect(() => aesGcmDecrypt(keyring(KEY_V1), '', payload)).toThrow(/purpose/);
  });

  it('does not name the failure in one message per cause', () => {
    // The error must not say whether the key was wrong, the tag failed or the
    // purpose differed — that distinction is an oracle. All three carry the
    // same explanation.
    const good = aesGcmEncrypt(KEY_V1, 'totp', 'x');
    const tampered = Buffer.from(good);
    tampered[tampered.length - 1] ^= 0xff;

    const otherKey = createEncryptionKey(1, Buffer.alloc(32, 9));
    const messages = [
      capture(() => aesGcmDecrypt(keyring(KEY_V1), 'kyc', good)),
      capture(() => aesGcmDecrypt(keyring(otherKey), 'totp', good)),
      capture(() => aesGcmDecrypt(keyring(KEY_V1), 'totp', tampered)),
    ];
    for (const message of messages) {
      expect(message).toContain('purpose');
      expect(message).not.toContain('tag');
      expect(message).not.toContain('wrong key');
    }
  });
});

describe('key rotation', () => {
  it('decrypts a value written under the previous key', () => {
    // The whole point of the version byte: a row written before a rotation is
    // still readable after it.
    const stored = aesGcmEncrypt(KEY_V1, 'totp', 'enrolled-while-v1');
    const keys = keyring(KEY_V1, KEY_V2);
    expect(aesGcmDecrypt(keys, 'totp', stored)).toBe('enrolled-while-v1');
  });

  it('writes new values under the current key after a rotation', () => {
    const stored = aesGcmEncrypt(KEY_V2, 'totp', 'new');
    expect(encryptionVersionOf(stored)).toBe(2);
    expect(aesGcmDecrypt(keyring(KEY_V1, KEY_V2), 'totp', stored)).toBe('new');
  });

  it('keeps ciphertexts from the two keys distinct', () => {
    const v1 = aesGcmEncrypt(KEY_V1, 'totp', 'same');
    const v2 = aesGcmEncrypt(KEY_V2, 'totp', 'same');
    // If a v2 payload decrypted under v1, the version byte would be decorative.
    expect(() => aesGcmDecrypt(keyring(KEY_V1), 'totp', v2)).toThrow(DecryptionError);
    expect(v1[0]).not.toBe(v2[0]);
  });
});

describe('encryptionVersionOf', () => {
  it('reads the version of a real payload', () => {
    expect(encryptionVersionOf(aesGcmEncrypt(KEY_V1, 'x', 'y'))).toBe(1);
  });

  it('throws on an empty buffer', () => {
    expect(() => encryptionVersionOf(Buffer.alloc(0))).toThrow(DecryptionError);
  });
});

/** Runs `fn` and returns the message of whatever it threw. */
function capture(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('expected the function to throw');
}
