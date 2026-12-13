# ADR 0020: OTP codes stored as purpose-bound HMACs

- **Date:** 2026-12-14
- **Status:** Accepted
- **Spec decision:** D7. Primitive selection (Argon2id passwords,
  AES-256-GCM reversible secrets, keyed hashing for comparable codes) is
  ADR 0006; this record covers the OTP construction itself.

## Context

An OTP is six digits: a million possibilities, enumerable in seconds against
any fast unkeyed hash if the table leaks. Codes also have purposes —
`signup`, `login`, `reset_password`, `change_phone` — and a code issued for
one purpose must never verify for another, or a password-reset credential
becomes a login credential. The raw code must exist only in the SMS and the
user's hand.

## Decision

**Store `HMAC-SHA256(HMAC_KEY, phone|purpose|code)` hex; never the code.**

- Codes are generated with `crypto.randomInt` (rejection-sampled digits via
  the crypto module, ADR 0006), 6 digits, `OTP_TTL_SECONDS` (300) lifetime.
  `DEV_FIXED_OTP` pins the code in development/test only and is refused at
  boot in staging/production.
- The HMAC input binds phone and purpose to the code, so a row copied to
  another phone or purpose does not verify, and verification recomputes the
  HMAC for the claimed phone/purpose and compares in constant time.
- One active code per phone+purpose: requesting a new code replaces the old
  row. A resend inside the cooldown sends nothing and invalidates nothing,
  so double-tapping cannot kill the code already in the user's hand.
- Verify attempts are counted in the database with an atomic increment
  (`OTP_MAX_VERIFY_ATTEMPTS`, default 5, schema-capped at 10), committed
  independently of the request transaction so a refused attempt still spends
  its budget. Exhaustion answers `OTP_LOCKED`.
- Request responses are byte-identical whether the phone is known, unknown,
  suspended, on cooldown or suppressed; only the log knows which. Per-phone
  and per-IP daily caps plus the global SMS budget bound issuance, with the
  per-phone cap backed by a database count so a cache reset cannot reopen
  it.

## Consequences

- A leaked `otp_codes` table yields HMACs keyed by a secret that is not in
  the database; enumerating a million codes still needs `HMAC_KEY`.
- Rotating `HMAC_KEY` invalidates outstanding codes and recovery-code hashes
  (ADR 0012); codes live five minutes, so rotation is a deploy-time event
  with a short, visible tail — recovery codes are the long-lived casualty
  and must be considered before rotating.
- Support cannot read a user their code back. That is the design; the remedy
  is a resend after cooldown.

## Alternatives rejected

- **Plain SHA-256 of the code:** rejected. Six digits is a second of
  enumeration per row.
- **Argon2/bcrypt per code:** rejected. Slow hashing defends low-entropy
  secrets against offline guessing, but the keyed HMAC already makes
  offline guessing impossible without the key, without paying ~50 ms and a
  lockout-DoS surface on every verify.
- **Storing the code encrypted:** rejected. Nothing needs to read it back;
  reversible storage only adds a decryption path to protect.
