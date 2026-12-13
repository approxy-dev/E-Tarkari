# ADR 0009: Structured logging with pino, redaction by construction

- **Date:** 2026-12-14
- **Status:** Accepted
- **Spec decision:** D3

## Context

Auth traffic means logs sit next to passwords, OTP codes, tokens, cookies
and phone numbers. The Phase 2 definition of done requires no secrets and no
unmasked phone numbers in logs, proven by test. Free-text logging makes that
a matter of every call site remembering; structured logging with a redaction
list makes it a property of the pipeline.

## Decision

**`nestjs-pino` / pino, JSON lines, request id on every line, redaction
configured centrally** (`common/logging/logger.config.ts`).

- Every request gets a request id (middleware), echoed in the error envelope
  and attached to its log lines, so a client-visible failure can be found in
  the logs without asking the user for anything sensitive.
- Redaction paths cover authorization/cookie headers, password/OTP/token
  body fields, push tokens and their nested spellings, censored as
  `[redacted]`. The path list is exported so the redaction test exercises
  exactly the runtime configuration, with sentinel values.
- Phone numbers are masked before logging (`mask.ts`); the auth response
  uses the same stricter mask. Identifiers that must be correlated (login
  rate-limit keys) are hashed, not logged raw.
- Audit events are a separate, database-backed trail with a typed action
  catalog; logs are operational, the audit table is the record. Neither
  contains secrets.

## Consequences

- Adding a new secret-bearing field means adding its redaction paths and a
  sentinel to the logger test in the same change; review should ask.
- Pino's redaction has no deep wildcard, so paths are enumerated — verbose,
  but explicit about what is protected.
- Log volume/format is machine-first; local development uses `pino-pretty`
  where wanted, production ships JSON.

## Alternatives rejected

- **Nest's built-in logger:** rejected. Unstructured text, no redaction
  mechanism, no request-scoped context without building one anyway.
- **Winston:** rejected. Capable, but pino is faster, the Nest integration is
  maintained, and nothing here needs Winston's transport ecosystem yet.
