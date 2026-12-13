import { Injectable, Logger } from '@nestjs/common';
import argon2, { argon2id, hash as argonHash, verify as argonVerify } from 'argon2';
import { randomToken } from './random.js';

/**
 * Password hashing, and the timing behaviour that makes login safe.
 *
 * ## Argon2id, and the parameters
 *
 * Argon2id is the current OWASP recommendation: it is memory-hard, so a GPU or
 * an ASIC gains far less than against a hash that is only CPU-hard, and the
 * hybrid variant resists both side-channel and time-memory-tradeoff attacks.
 *
 * 19 MiB × t=2 × p=1 is the OWASP baseline and the floor here. The memory cost
 * is the parameter that matters and the one that must not be lowered to make a
 * test fast: at 19 MiB a single hash takes ~50 ms, which is unnoticeable on
 * login and means an attacker with a stolen hash needs 19 MiB of RAM per
 * parallel guess. Lowering it for tests would mean the tests exercise
 * parameters production never uses.
 *
 * The parameters are written into the hash string itself
 * (`$argon2id$v=19$m=19456,t=2,p=1$...`), so raising them later does not
 * invalidate existing hashes — an old hash verifies under the parameters it was
 * created with. `needsRehash` is how a login upgrades one in place.
 *
 * ## The dummy verify
 *
 * If a login for an unknown account returned immediately and a login for a
 * known account spent 50 ms hashing, the response time would say whether the
 * account exists — an enumeration oracle that no amount of identical response
 * bodies can hide. `verifyDummy()` performs a real verification against a
 * throwaway hash so both paths cost the same. See
 * `login.service` (T2.11) for where it is called.
 */

/** OWASP baseline for Argon2id: 19 MiB, 2 iterations, 1 lane. */
const ARGON2_OPTIONS = {
  type: argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

/**
 * Length of the password that `verifyDummy` hashes.
 *
 * Any length works; a fixed one keeps the work constant regardless of what the
 * caller submitted.
 */
const DUMMY_PASSWORD = 'etarkari-dummy-password-for-timing-equalization';

@Injectable()
export class PasswordService {
  private readonly logger = new Logger('Password');

  /**
   * A hash of a value nobody knows, computed once.
   *
   * Computed lazily rather than as a module-level constant because a top-level
   * `await` in an ESM module makes every import of it asynchronous, which
   * spreads through the DI graph. The first call pays for it; later calls reuse
   * it, and `verifyDummy` awaits the same promise so concurrent first requests
   * do not each hash.
   */
  private dummyHash?: Promise<string>;

  /**
   * Hashes a password for storage.
   *
   * Returns the PHC string Argon2 produces. It contains the parameters and the
   * salt, which is intended: the salt must travel with the hash, and the
   * parameters let a later login know how this password was hashed.
   */
  async hash(password: string): Promise<string> {
    return argonHash(password, ARGON2_OPTIONS);
  }

  /**
   * Checks a password against a stored hash.
   *
   * Returns `false` — never throws — for a missing, malformed or truncated
   * hash. A NULL `password_hash` is a normal state (an OTP-only account), and a
   * corrupt one must reach the same "incorrect credentials" path as a wrong
   * password rather than a 500 that tells the caller the account is unusual.
   */
  async verify(hash: string | null | undefined, password: string): Promise<boolean> {
    if (!hash) return false;
    try {
      return await argonVerify(hash, password);
    } catch (error) {
      // Only a malformed stored hash reaches here; `argon2` returns false for a
      // plain mismatch. Logged without the hash: a truncated PHC string is
      // still most of a password hash.
      this.logger.warn(
        `Password hash is not a valid Argon2 string: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return false;
    }
  }

  /**
   * Spends the same work as a real verification, for a login against an
   * account that does not exist.
   *
   * Call this instead of returning early when the phone number is unknown, so
   * the response takes as long as a failed login for a real account. The return
   * value is always false and is meant to be ignored; the point is the work.
   */
  async verifyDummy(password: string): Promise<false> {
    this.dummyHash ??= argonHash(DUMMY_PASSWORD, ARGON2_OPTIONS);
    try {
      await argonVerify(await this.dummyHash, password);
    } catch {
      // Unreachable: the stored value is one this service produced. Swallowed
      // so that an unexpected failure here cannot turn a login into a 500 —
      // the caller is not using the result anyway.
    }
    return false;
  }

  /**
   * True when a stored hash used weaker parameters than the current settings.
   *
   * A login that verifies against an old hash should re-hash with the current
   * parameters and store the new value. Without this, raising the cost never
   * reaches accounts that already exist — the ones an attacker would have.
   */
  async needsRehash(hash: string): Promise<boolean> {
    try {
      return argon2.needsRehash(hash, ARGON2_OPTIONS);
    } catch {
      // An unparseable hash needs replacing by definition.
      return true;
    }
  }

  /**
   * A generated password for an account created by an operator.
   *
   * 24 bytes of base64url is ~32 characters — long, high-entropy, and typable.
   * Returned once and never logged; the operator is expected to hand it to the
   * account holder who changes it on first login.
   */
  generate(): string {
    return randomToken(24);
  }
}
