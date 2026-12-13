# ADR 0012: TOTP on `node:crypto`, not `otplib`

- **Date:** 2026-12-14
- **Status:** Accepted
- **Spec decision:** D8, with a recorded divergence: the spec named
  `otplib`; the implementation is ~120 lines of pure functions on
  `node:crypto`. Secret storage follows ADR 0006.

## Context

Admins must enroll a second factor before any session is issued. TOTP is
RFC 6238 with interoperable parameters — HMAC-SHA1 (the `otpauth://`
standard authenticator apps implement; not a weakness to "upgrade" past
them), 30-second step, six digits, 160-bit secret, ±1 step acceptance
window. The algorithm is small, fully specified, and has published test
vectors. The security-critical parts around it — encrypted storage, replay
protection, recovery codes — are ours either way.

## Decision

**Implement TOTP directly on `node:crypto`; add no dependency.**

- `src/auth/totp.ts` is pure functions: secret generation, base32
  encode/decode, `otpauth://` URI, code generation/verification over a step
  window. `totp.test.ts` asserts the RFC 6238 Appendix B vectors, window
  edges and base32 round-trips — the proof burden is met where it belongs.
- The secret is stored AES-256-GCM-encrypted (base32 plaintext, AAD purpose
  `user_mfa.secret_enc`, ADR 0006) and returned exactly once, at enrollment
  start. Enrollment start upserts the pending secret, so there is never a
  window with two valid secrets.
- Replay protection is a guarded update
  (`UPDATE … WHERE last_used_step < $step`), so two concurrent submissions
  of the same code resolve to one success in the database. The confirming
  code's step becomes `last_used_step`, so it cannot be replayed as the
  first login code.
- Recovery codes are 16 characters from an unambiguous alphabet (~79 bits),
  shown once, stored as `HMAC(HMAC_KEY, "recovery|{userId}|{normalized}")`,
  consumed through the database function that is the only writer allowed to
  mark one used.

## Consequences

- No dependency whose API changes across majors sits in the login path; the
  code to audit is in this repo and covered by the RFC vectors.
- Known limitation, from the schema: `app_backend` cannot update/delete
  `user_recovery_codes`, so recovery codes from a previous enrollment cannot
  be invalidated by the application and remain usable until spent — rotating
  TOTP accumulates valid recovery codes. Fixing it needs a migration (e.g. a
  `SECURITY DEFINER` revoke function), not a wider grant.
- If WebAuthn/passkeys arrive, they are a new factor beside this one, not a
  replacement of the TOTP code path.

## Alternatives rejected

- **`otplib` (the spec's D8):** rejected in implementation. It would own the
  easy 120 lines and none of the hard parts (storage, replay, recovery),
  while adding a dependency to the most sensitive login path.
- **SMS as the admin second factor:** rejected. SIM-swap and delivery
  dependence; the SMS vendor is not even chosen yet, and admin MFA must not
  wait on it.
