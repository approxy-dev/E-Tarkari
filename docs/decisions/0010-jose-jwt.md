# ADR 0010: JWTs with `jose`, not `@nestjs/jwt`

- **Date:** 2026-12-14
- **Status:** Accepted
- **Spec decision:** D4, with a recorded divergence: the spec named
  `@nestjs/jwt`; the implementation uses `jose`.

## Context

Access tokens are HS256 JWTs, 15 minutes, claims
`sub, role, sid, jti, iss, aud, iat, exp`. The same signing machinery also
mints short-lived purpose tokens (`mfa`, `mfa_enroll`) that must never be
usable as access tokens, and verification must refuse algorithm confusion
(`alg: none`, RS256-verified-with-HMAC-secret) outright. The spec draft said
`jose`; the reconciled spec switched to `@nestjs/jwt` on ecosystem grounds.
During T2.11 the implementation went back to `jose`.

## Decision

**`jose` (`SignJWT` / `jwtVerify`) in one `TokenService`; no Nest JWT
module.**

- Verification pins `algorithms: ['HS256']`, issuer and audience, and
  `requiredClaims: ['sub', 'role', 'sid', 'jti', 'exp', 'iat']`.
- Purpose tokens carry `sub` + `purpose` only. Access verification refuses
  any token carrying a `purpose` claim explicitly — not merely via the
  missing `role`/`sid` — and purpose verification refuses any token whose
  purpose is not exactly the expected one. Tests forge both directions,
  including a correctly signed token carrying every access claim plus a
  purpose.
- `jose` is ESM-native, which fits the API's module system (ADR 0002)
  without adapter shims, and its error taxonomy lets every verification
  failure collapse to the same `UNAUTHORIZED`/`MFA_INVALID` answer.
- Secrets are symmetric and rotated by deploy (`JWT_ACCESS_SECRET`,
  distinct from every other secret, enforced at boot). There is no JWKS
  endpoint because there is no second verifier.

## Consequences

- One small, audited dependency does signing and verification; there is no
  Nest module configuration to keep in step with the claims policy.
- If a second service ever needs to verify tokens, symmetric secrets stop
  being sufficient and this ADR must be revisited for asymmetric keys/JWKS.
- Claim policy lives in `TokenService` and its tests, which is where a
  reviewer should look — not in module registration options.

## Alternatives rejected

- **`@nestjs/jwt` (the spec's D4):** rejected in implementation. It wraps
  `jsonwebtoken` (CommonJS-first) behind a Nest module whose configuration
  would duplicate the claims policy `TokenService` must enforce anyway,
  including the purpose-token separation it knows nothing about.
- **Opaque access tokens with a database lookup per request:** rejected.
  The deny-list already gives immediate revocation for ended sessions;
  a lookup on every request buys little and couples read traffic to the DB.
