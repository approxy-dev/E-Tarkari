# ADR 0022: Order status by polling with ETag, not SSE/WebSocket

- **Date:** 2026-12-14
- **Status:** Accepted
- **Task:** T4.10 (order expiry + realtime decision), roadmap §6 —
  the roadmap's default was "polling with `ETag`/version from
  `updated_at`; record ADR". This ADR accepts polling, with one
  correction to the validator (below).

## Context

Customers watch an order move `pending → accepted → preparing →
ready_for_pickup → …`; stores watch the pending queue against the
accept timeout. The options:

1. **Polling** the existing detail/queue reads, with a validator
   so an unchanged poll costs no body.
2. **SSE** (`text/event-stream`) per order or per store queue.
3. **WebSocket** (socket.io or raw `ws`) with rooms per order.

Constraints that decide it today: the API is a single NestJS
process family behind cookie/bearer auth with per-user rate
limits already sized for polling (`orderReads` 120/min,
`storeOrderReads` 120/min); there is no push infrastructure yet
(device tokens exist from T2.16, but no notification sender —
Phase 6/7 work); order status changes are minute-scale events
(accept, weigh, ready), not sub-second streams; and the clients
(web/mobile) are not built yet, so no client is stranded by the
choice. SSE/WebSocket would each need auth-on-connect, heartbeat,
reconnect-with-backoff, a fan-out story across instances (Redis
pub/sub), and proxy buffering care — a subsystem, bought to save
a few seconds of latency on events a human generates.

## Decision

**Polling, with a weak `ETag` on `GET /me/orders/:id`.**

- The detail response carries `ETag: W/"<hash>"` and
  `Cache-Control: private, no-cache` (store locally, revalidate
  every poll; no shared cache keeps an authenticated order).
  A poll with a matching `If-None-Match` answers **304**, no
  body. Ownership is judged before the tag: another customer's
  order with a guessed tag is the same 404 as a missing one.
- **The validator is a hash of the rendered representation, not
  `updated_at`.** The roadmap sketched `updated_at`, but the
  detail is more than the orders row: weighing a line to exactly
  its ordered quantity changes `quantityFulfilled` without
  touching the orders row (subtotal recalc no-ops,
  `total_adjusted_at` stamps only when the total moves), refund
  status lives on `refunds`, and the store summary is live
  storefront values. An `updated_at` tag would 304 over all
  three, and its millisecond rendering can collide across fast
  transitions. Hashing what the client would receive makes the
  tag change exactly when the body would. `updatedAt` stays in
  the body as the human-readable version.
- Suggested client cadence: poll the detail every 10–15 s while
  the order is live (well inside the 120/min budget), backing
  off when the app backgrounds; the store queue likewise. A 304
  is the steady state, so the cost is one small request.
- The store queue/detail do not carry ETags yet: the queue is a
  paged list whose membership changes under the poller, and the
  customer detail is the surface the roadmap named. The same
  hash-of-representation pattern extends to the store detail
  when a client needs it, without a new decision.

## Consequences

- No new infrastructure, no connection state, works through any
  proxy, and every poll is an ordinary authenticated, rate-limited,
  auditable request. The server still reads the order to judge a
  poll (ownership first); what is saved is the body on the wire
  and the client's re-render — the expensive half on a phone.
- Status latency is the poll interval (≤15 s at the suggested
  cadence). Acceptable for human-paced transitions; the accept
  timeout itself is enforced by the order-expiry job, not by the
  client noticing.
- Revisit when push notifications land (device tokens + sender):
  push becomes the wake-up, polling-with-ETag remains the
  reconciliation read, and SSE is still not needed. Revisit
  sooner only if a surface needs sub-second updates (rider live
  location is the known candidate, Phase 6 — that is a different
  stream with different economics).
