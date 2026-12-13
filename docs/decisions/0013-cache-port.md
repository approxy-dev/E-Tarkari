# ADR 0013: Cache and rate limiting behind a `CacheStore` port

- **Date:** 2026-12-14
- **Status:** Accepted
- **Spec decision:** D9

## Context

Rate limits, OTP cooldowns/caps, the SMS budget counter and token deny-lists
all need shared, expiring key-value state. Production is multi-instance and
needs Redis; development and tests must run without it (on the owner's
machine Redis lives in WSL2 and is not always reachable). Writing feature
code against Redis directly would make the app un-runnable and untestable
exactly where it is developed, and writing it against an in-process map
would silently break every limit the day a second instance starts.

## Decision

**A `CacheStore` port with two adapters, selected by whether `REDIS_URL` is
set.**

- `MemoryCacheStore` (development, tests) and `RedisCacheStore` (ioredis,
  keys namespaced by `REDIS_KEY_PREFIX`) implement the same interface:
  get/set-with-TTL, atomic increment-with-window for limiters, delete.
  Feature code injects the `CACHE_STORE` token and cannot tell which it has.
- Key conventions are shared by both adapters and every key has a TTL:
  `otp:cd:…`, `otp:ip:…`, `login:ip:…`, `login:id:{sha256(identifier)}`,
  `mfa:{userId}`, `sms:budget:{date}`, `deny:user:{id}`, `deny:sid:{family}`,
  route/global limiter keys (kept in separate scopes so they cannot share a
  counter).
- The same contract suite runs against both adapters. When Redis is
  unreachable the Redis half skips visibly (19 tests at Phase 2 exit); it
  never silently passes.
- **Production refuses to boot without `REDIS_URL`** (env schema), because a
  per-process memory store makes rate limits and deny-lists per-instance
  fiction. Staging may run single-instance without it.
- Cache failures fail open with an error log on the deny-list path, bounded
  by the access-token lifetime; counters that must not reset on restart
  (per-phone OTP cap) have a database backstop.

## Consequences

- The app is fully runnable and testable with no Redis, and byte-identical
  in behaviour with it — at the cost of the port being only as expressive as
  both adapters allow (no Redis-only data structures in feature code).
- The Redis adapter is contract-tested but, at Phase 2 exit, has not been
  verified against a live Redis in this environment; CI or the first staging
  deploy must run the contract suite with `REDIS_URL` set.
- BullMQ job scheduling rides the same presence signal (ADR 0019).

## Alternatives rejected

- **Redis required everywhere:** rejected. It blocks development and tests on
  infrastructure the team does not reliably have yet, for no behavioural
  gain in a single process.
- **In-process state only, Redis "later":** rejected. Every limit and
  deny-list would need rework at exactly the moment multi-instance
  deployment arrives, and the failure mode before that is silent.
- **`@nestjs/throttler`:** rejected. Its storage and keying do not cover
  service-level limits keyed on normalized identifiers or verified users,
  which are most of the auth policy.
