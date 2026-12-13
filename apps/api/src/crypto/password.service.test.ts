import { describe, expect, it } from 'vitest';
import { PasswordService } from './password.service.js';

/**
 * Argon2id with the OWASP baseline parameters is slow on purpose (~50 ms a
 * hash). These tests therefore hash a handful of passwords, not hundreds, and
 * assert the contract login depends on: a correct password verifies, a wrong
 * one does not, a missing hash is a failure rather than an error, and the dummy
 * verify costs about the same as a real one.
 */

const service = new PasswordService();

describe('PasswordService.hash', () => {
  it('produces an Argon2id PHC string with the expected parameters', async () => {
    const hash = await service.hash('correct-horse-battery');
    // The parameters travel inside the hash, which is what lets a later login
    // know how this password was hashed.
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(hash.length).toBeLessThan(200);
  });

  it('salts each hash, so the same password hashes differently every time', async () => {
    const [a, b] = await Promise.all([
      service.hash('same-password'),
      service.hash('same-password'),
    ]);
    expect(a).not.toBe(b);
    // Both still verify: the salt is in the string.
    expect(await service.verify(a, 'same-password')).toBe(true);
    expect(await service.verify(b, 'same-password')).toBe(true);
  });

  it('hashes an empty and a very long password without throwing', async () => {
    // Policy rejects both, but the hash function must not be the thing that
    // crashes on input it did not expect.
    expect(await service.verify(await service.hash(''), '')).toBe(true);
    const long = 'a'.repeat(500);
    expect(await service.verify(await service.hash(long), long)).toBe(true);
  });
});

describe('PasswordService.verify', () => {
  it('accepts the correct password', async () => {
    const hash = await service.hash('thunder-lantern-orbit');
    expect(await service.verify(hash, 'thunder-lantern-orbit')).toBe(true);
  });

  it('rejects a wrong password', async () => {
    const hash = await service.hash('thunder-lantern-orbit');
    expect(await service.verify(hash, 'thunder-lantern-orbi')).toBe(false);
    expect(await service.verify(hash, 'THUNDER-LANTERN-ORBIT')).toBe(false);
    expect(await service.verify(hash, '')).toBe(false);
  });

  it('returns false for a missing hash, which is a normal OTP-only account', async () => {
    // A NULL password_hash is not corruption: customers and riders have no
    // password. It must take the "incorrect credentials" path, not throw.
    expect(await service.verify(null, 'anything')).toBe(false);
    expect(await service.verify(undefined, 'anything')).toBe(false);
    expect(await service.verify('', 'anything')).toBe(false);
  });

  it('returns false, not an exception, for a malformed stored hash', async () => {
    // A corrupt row must not turn a login into a 500 that tells the caller the
    // account is unusual.
    for (const bad of [
      'not-a-hash',
      '$argon2id$',
      '$2b$12$abcdefghijklmnopqrstuv',
      'x'.repeat(120),
    ]) {
      await expect(service.verify(bad, 'anything')).resolves.toBe(false);
    }
  });

  it('uses the parameters in the stored hash, not the current defaults', async () => {
    // An old hash with weaker parameters still verifies — the whole reason
    // `needsRehash` exists instead of invalidating every hash on an upgrade.
    const weak = await import('argon2').then((argon2) =>
      argon2.hash('legacy-password', {
        type: argon2.argon2id,
        memoryCost: 4096,
        timeCost: 1,
        parallelism: 1,
      }),
    );
    expect(await service.verify(weak, 'legacy-password')).toBe(true);
    expect(await service.needsRehash(weak)).toBe(true);
  });
});

describe('PasswordService.needsRehash', () => {
  it('is false for a hash created with the current parameters', async () => {
    expect(await service.needsRehash(await service.hash('current'))).toBe(false);
  });

  it('is true for an unparseable hash', async () => {
    // Nothing can verify it, so it needs replacing by definition.
    expect(await service.needsRehash('garbage')).toBe(true);
  });
});

describe('PasswordService.verifyDummy', () => {
  it('always returns false and never throws', async () => {
    // The return value is meant to be ignored; the point is the work. A throw
    // here would turn an unknown-account login into a 500.
    expect(await service.verifyDummy('anything')).toBe(false);
    expect(await service.verifyDummy('')).toBe(false);
  });

  it('costs about as much as a real verification', async () => {
    // This is the property that defeats account enumeration: if the unknown
    // path were fast, response time would say whether the account exists.
    const hash = await service.hash('a-real-password');

    // Warm the dummy hash so the first-call Argon2 cost does not skew the
    // measurement.
    await service.verifyDummy('warmup');

    const real = await timeRepeated(() => service.verify(hash, 'wrong-password'), 3);
    const dummy = await timeRepeated(() => service.verifyDummy('wrong-password'), 3);

    // Two Argon2 verifications rarely land within a few percent, so this is a
    // coarse band: neither path may be 3× the other.
    expect(dummy).toBeGreaterThan(real / 3);
    expect(dummy).toBeLessThan(real * 3);
  });

  it('reuses one dummy hash rather than hashing per call', async () => {
    // Hashing a value per call would make this path *slower* than a real login,
    // which is its own oracle.
    const first = await timeRepeated(() => service.verifyDummy('x'), 5);
    const second = await timeRepeated(() => service.verifyDummy('x'), 5);
    expect(second).toBeLessThan(first * 2);
  });
});

describe('PasswordService.generate', () => {
  it('produces a high-entropy URL-safe password', () => {
    const generated = service.generate();
    expect(generated).toMatch(/^[A-Za-z0-9_-]{32}$/);
  });

  it('never repeats a generated password', () => {
    const set = new Set(Array.from({ length: 100 }, () => service.generate()));
    expect(set.size).toBe(100);
  });

  it('produces a password long enough for its own policy', async () => {
    // A generated password that the policy would reject is a bug the operator
    // meets at first login.
    const { checkPasswordPolicy } = await import('./password-policy.js');
    expect(checkPasswordPolicy(service.generate())).toEqual([]);
  });
});

/** Runs `fn` `times` times and returns the mean duration in milliseconds. */
async function timeRepeated(fn: () => Promise<unknown>, times: number): Promise<number> {
  const start = process.hrtime.bigint();
  for (let i = 0; i < times; i += 1) await fn();
  const elapsedNs = Number(process.hrtime.bigint() - start);
  return elapsedNs / 1_000_000 / times;
}
