# ADR 0011: Rotating refresh tokens with family reuse detection

- **Date:** 2026-12-14
- **Status:** Accepted
- **Spec decision:** D5

## Context

Access tokens are short-lived (15 minutes), so sessions live or die by the
refresh token. A long-lived, reusable refresh token is a bearer credential
whose theft is silent and durable. The schema (migration `0003`) gives
refresh tokens a family id, so a chain of rotations can be treated as one
session and killed as one.

## Decision

**Rotate on every use; reuse of a rotated token revokes the whole family.**

- A refresh token is 32 random bytes, base64url. Only its SHA-256 hex is
  stored (`token_hash`) — the token is high-entropy, so a fast hash is the
  right tool and a database leak yields nothing presentable.
- Each use marks the presented token used and inserts its successor in the
  same family, in one transaction, after checking the account is still
  active. The access token's `sid` is the family id.
- Presenting an already-rotated token is treated as theft evidence: the
  entire family is revoked, the family is deny-listed so live access tokens
  die immediately, `auth.refresh_reuse` is audited, and the answer is
  `401 REFRESH_REUSED`. The revocation commits before the error is thrown —
  a reuse response that rolled back would leave the stolen chain alive.
- Logout ends the presented token's family and always the access token's
  family; logout-all ends every family and deny-lists the user. Suspension
  and account deletion revoke all families in the same transaction as the
  status change, then deny-list per family after commit (so a reactivated
  account's fresh login works while pre-suspension tokens stay dead).
- Expired rows are kept 7 days past expiry for reuse forensics, then deleted
  by the `refresh-cleanup` job.

## Consequences

- Clients must store the newest refresh token after every refresh and
  serialise refreshes; two concurrent rotations of one token resolve to one
  success and one reuse revocation. That loss is documented, not hidden —
  it is the price of detecting theft, and well-behaved clients refresh once.
- The deny-list lives in the cache (ADR 0013), so multi-instance production
  requires Redis; it fails open with an error log if the cache is down,
  bounded by the 15-minute access lifetime.
- Session lifetime is `JWT_REFRESH_TTL_DAYS` (30) per family chain link
  issuance, not an absolute cap from first login; revisit if a hard session
  ceiling is ever required.

## Alternatives rejected

- **Non-rotating refresh tokens:** rejected. Theft is undetectable and the
  credential is valid until expiry or explicit logout.
- **Rotation without reuse detection:** rejected. It narrows the window but
  a stolen token still races the legitimate client indefinitely.
- **Storing refresh tokens reversibly / in plaintext:** rejected outright;
  the hash is sufficient for lookup and comparison.
