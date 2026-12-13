# ADR 0006: Cryptography is one module, versioned, and never hand-rolled

- **Date:** 2026-12-13
- **Status:** Accepted
- **Informs:** T2.08, and every later task that stores a secret (T2.09 MFA, T2.12 KYC)

## Context

Three different kinds of secret reach the database in phase 2, and each wants a
different primitive:

| Data                      | Needs                       | Wrong answer                                   |
| ------------------------- | --------------------------- | ---------------------------------------------- |
| Passwords                 | one-way, slow to guess      | SHA-256, MD5, base64                           |
| TOTP secrets, KYC numbers | readable back by the server | hashing (then MFA cannot verify)               |
| OTP codes, recovery codes | comparable without storing  | plain hash (6 digits is a second to enumerate) |

The temptation is to solve each at its call site: a `crypto.createHash` in the
login service, an `aes-256-cbc` in the MFA service, a `Math.random()` for a
token. That produces four implementations of one concern, each of which can be
subtly wrong, and no single place to audit.

## Decision

**One `CryptoModule`, global, with fixed primitives.**

1. **No hand-rolled cryptography.** Every algorithm is `node:crypto` or a
   maintained package (`argon2`). Nothing in this repo implements a cipher, a
   KDF or a random source. Reviewers should reject a PR that does.
2. **Passwords: Argon2id** at the OWASP baseline (19 MiB, t=2, p=1). Parameters
   live in the PHC string, so a later increase rehashes on next login rather
   than invalidating every password.
3. **Reversible secrets: AES-256-GCM**, never CBC. The layout is fixed:
   `[version:1][nonce:12][tag:16][ciphertext]`.
4. **The version byte is the key version**, not a format version. It is what
   makes rotation a deploy instead of a migration: new writes use the current
   key, reads look up the key named in the ciphertext, and a background job
   re-encrypts at leisure.
5. **Every ciphertext is bound to a `purpose`** through GCM's additional
   authenticated data. A TOTP secret and a KYC number are both short strings; a
   value moved between columns must fail to decrypt rather than be read as the
   other kind of data.
6. **Comparison of secrets is constant-time** (`timingSafeEqualHex`), and it
   returns `false` for malformed input instead of throwing. This comparison is
   reachable from request data; an exception there is an unhandled error path.
7. **Login spends the same time whether or not the account exists**
   (`verifyDummy`). Identical response bodies do not hide a 50 ms difference.
8. **Random values come from the CSPRNG** and refuse to be short:
   `randomToken` needs ≥16 bytes, `randomDigits` uses rejection sampling.

## Consequences

- A rotation is: add the key, bump `ENCRYPTION_KEY_VERSION`, keep the old key in
  `ENCRYPTION_KEY_PREVIOUS`/`..._VERSIONS`, re-encrypt rows whose version is
  behind, then remove the old key. The schema refuses a misaligned keyring at
  boot, which is the failure that would otherwise strand rows silently.
- Removing a key version before its rows are re-encrypted makes them
  permanently unreadable. For a TOTP secret that means the account cannot
  complete MFA. The decryption error says exactly this.
- `ENCRYPTION_KEY` stays optional in config so the API boots before auth exists;
  any feature that encrypts fails loudly if the key is missing.
- The password policy is deliberately **not** a composition rule. Length, a
  bundled common-password list with its usual mutations, and the account's own
  phone number are checked; "one uppercase, one symbol" is not, because it
  produces `Password1!` and rejects good passphrases.

## Rejected alternatives

- **bcrypt / scrypt.** Argon2id is the current OWASP first choice and is
  memory-hard; bcrypt is CPU-hard only, and its 72-byte input limit truncates
  silently.
- **A single unversioned key.** Rotation then means re-encrypting everything in
  one transaction, and a bug in it loses every MFA enrolment.
- **AES-CBC with an HMAC.** Correct if done right, which is two primitives and
  an ordering rule (encrypt-then-MAC) to get wrong. GCM is one.
- **A common-password API** (haveibeenpwned range, etc.). Account creation would
  depend on a third party and send a password-derived value over the network.
- **Zod `.refine` for the password policy.** One boolean and one message;
  the client needs the individual rule names to render the right sentence.
