import type { ApiSchema } from '@etarkari/shared/api-types';
import { toAsciiDigits } from '@etarkari/shared/i18n';
import { isUsablePin } from './location';
import { kathmanduDate, type RiderStatus } from './rider';

/**
 * Rider operations logic (T10.07): the pure decisions behind the
 * offer countdown, the location streamer, the assignment state
 * machine the screens render, delivery-code entry and the
 * claim/offer conflict mapping — mirroring the API rules
 * (phase6-notes §3–§6) so the app paces and refuses exactly what
 * the API would, in the rider's language.
 *
 * Ground truth this module encodes (checked against the typed
 * client, not assumed):
 *   - Offers live 30 s from the DB clock (`expiresAt`); the list
 *     carries open, unexpired offers only, soonest first, with no
 *     customer name/phone/address/drop pin before acceptance.
 *     There is no server-time field in the payload, so the
 *     countdown is judged against the HTTP `Date` header offset
 *     captured with the list read — a skewed phone clock cannot
 *     stretch or shrink an offer.
 *   - Pings: `POST /me/rider/location`, approved KYC, any
 *     availability; every ping moves the current pin, retained
 *     history appends at most once per 30 s in the DB, the bucket
 *     allows 120/min and the designed client cadence is 5–15 s
 *     while online/busy (T6.03). Dispatch only considers pins at
 *     most 5 minutes old, so a silent streamer quietly stops
 *     being offered work — the heartbeat below exists for that.
 *   - The pull list excludes orders already offered to the caller
 *     and orders the caller dropped; claiming is create+accept in
 *     one transaction and every conflict answers the one code
 *     `ASSIGNMENT_NOT_AVAILABLE` with a `reason` param
 *     (`previously_dropped`, `out_of_range`, `expired`, …).
 *   - Current delivery privacy is the API's shape verbatim: first
 *     name only, phone masked until pickup, no code anywhere.
 *     Verify is after pickup only; ten wrong codes lock the order
 *     (`DELIVERY_CODE_LOCKED`), wrong answers carry
 *     `attemptsRemaining`, and the per-order bucket can answer
 *     `RATE_LIMITED` first. Drop is before pickup only; failed
 *     delivery is report + store/admin confirm, so a reported
 *     order stays `picked_up` with the report attached.
 *   - Money stays decimal strings; today's summary sums earnings
 *     in integer paisa, never floats.
 *
 * Nothing here logs or persists coordinates, codes or PII; the
 * delivery code is judged and handed to the caller, never stored.
 */

export type RiderAssignment = ApiSchema<'RiderAssignment'>;
export type RiderAssignmentOffer = ApiSchema<'RiderAssignmentOffer'>;
export type RiderAvailableOrder = ApiSchema<'RiderAvailableOrder'>;
export type RiderCurrentOrder = ApiSchema<'RiderCurrentOrder'>;
export type RiderDeliveryCompletion = ApiSchema<'RiderDeliveryCompletion'>;
export type RiderOrderDropResult = ApiSchema<'RiderOrderDropResult'>;
export type RiderBalance = ApiSchema<'RiderBalance'>;
export type RiderEarning = ApiSchema<'RiderEarning'>;
export type RiderLocationResponse = ApiSchema<'RiderLocationResponse'>;

export interface Pin {
  latitude: number;
  longitude: number;
}

// ---- offer countdown (server-clock judged) -----------------------------------

/**
 * Offset between the server clock and this device, from the HTTP
 * `Date` header of the offers read. Null header / unparseable →
 * 0 (trust the device). The header has one-second resolution and
 * the read itself took some of that second, so the offset is
 * approximate by under a second — still far tighter than an
 * arbitrary phone-clock skew against a 30-second offer.
 */
export function serverOffsetMs(dateHeader: string | null, clientNowMs: number): number {
  if (dateHeader === null) return 0;
  const serverMs = Date.parse(dateHeader);
  if (!Number.isFinite(serverMs)) return 0;
  return serverMs - clientNowMs;
}

/** Milliseconds until the offer lapses, judged on the server clock. */
export function offerRemainingMs(
  offer: Pick<RiderAssignmentOffer, 'expiresAt'>,
  clientNowMs: number,
  offsetMs: number,
): number {
  const expiresMs = Date.parse(offer.expiresAt);
  if (!Number.isFinite(expiresMs)) return 0;
  return expiresMs - (clientNowMs + offsetMs);
}

/**
 * Whole seconds to show on the countdown: ceil, so "1" means some
 * part of the last second remains and the card never shows 0
 * while the offer is still acceptable. Expired → 0.
 */
export function offerSecondsRemaining(
  offer: Pick<RiderAssignmentOffer, 'expiresAt'>,
  clientNowMs: number,
  offsetMs: number,
): number {
  const remaining = offerRemainingMs(offer, clientNowMs, offsetMs);
  return remaining <= 0 ? 0 : Math.ceil(remaining / 1000);
}

export function offerExpired(
  offer: Pick<RiderAssignmentOffer, 'expiresAt'>,
  clientNowMs: number,
  offsetMs: number,
): boolean {
  return offerRemainingMs(offer, clientNowMs, offsetMs) <= 0;
}

/**
 * The offers the screen may act on right now: still `offered`,
 * not lapsed on the server clock, soonest to expire first (the
 * API's order, re-judged locally between polls).
 */
export function liveOffers(
  offers: readonly RiderAssignmentOffer[],
  clientNowMs: number,
  offsetMs: number,
): RiderAssignmentOffer[] {
  return offers
    .filter((offer) => offer.status === 'offered' && !offerExpired(offer, clientNowMs, offsetMs))
    .sort((a, b) => a.expiresAt.localeCompare(b.expiresAt));
}

/**
 * When the next locally-known offer lapses (client-clock ms), so
 * the screen can recover to the available list the moment it
 * expires instead of waiting for the next poll. Null when no
 * live offer is known.
 */
export function nextOfferExpiryClientMs(
  offers: readonly RiderAssignmentOffer[],
  clientNowMs: number,
  offsetMs: number,
): number | null {
  const live = liveOffers(offers, clientNowMs, offsetMs);
  const first = live[0];
  if (first === undefined) return null;
  return Date.parse(first.expiresAt) - offsetMs;
}

// ---- polling cadence ----------------------------------------------------------

/**
 * Poll cadences sized to the API buckets (phase6-notes §4–§6):
 * offers every 5 s while online (the 120/min bucket is sized for
 * exactly this), the pull list every 15 s, the current delivery
 * every 15 s (a store confirm or admin action lands without a
 * tap). Failures double the delay to a 60 s cap; a server
 * Retry-After is a floor, never shortened.
 */
export type OpsPollKind = 'offers' | 'available' | 'current';

export const OPS_POLL_BASE_MS: Record<OpsPollKind, number> = {
  offers: 5_000,
  available: 15_000,
  current: 15_000,
};

export function opsPollDelayMs(input: {
  kind: OpsPollKind;
  consecutiveFailures: number;
  retryAfterSeconds?: number | null;
}): number {
  const base = OPS_POLL_BASE_MS[input.kind];
  const backoff = Math.min(base * 2 ** Math.max(0, input.consecutiveFailures), 60_000);
  const retryAfter = (input.retryAfterSeconds ?? 0) * 1000;
  return Math.max(backoff, retryAfter);
}

/**
 * Which surfaces poll from this availability. Offers and the pull
 * list exist only while `online` (the endpoints refuse busy/
 * offline riders distinctly — polling them would manufacture
 * errors); the current delivery polls while online/busy, and
 * also while offline when one is already in hand (a rider forced
 * offline mid-delivery still finishes it, T6.06).
 */
export function opsPollingFor(
  status: RiderStatus,
  hasCurrentOrder: boolean,
): Record<OpsPollKind, boolean> {
  return {
    offers: status === 'online',
    available: status === 'online',
    current: status !== 'offline' || hasCurrentOrder,
  };
}

// ---- location streamer ----------------------------------------------------------

/**
 * Streamer pacing (T6.03 rules, battery-conscious):
 *   - movement pings at most every 10 s (busy) / 15 s (online)
 *     and only after moving 25 m / 50 m — inside the designed
 *     5–15 s client cadence, far under the 120/min bucket;
 *   - a heartbeat re-ping at least every 30 s (busy, so customer
 *     tracking stays fresh) / 60 s (online, so the pin never
 *     crosses the 5-minute dispatch freshness bound);
 *   - only the latest fix is ever queued: a burst of GPS fixes
 *     or a backoff window collapses to one ping with the newest
 *     pin, never a replay of stale points;
 *   - failures back off 5 s → 60 s, Retry-After as a floor.
 * Streaming runs only while online/busy and foregrounded;
 * background location needs the expo-location task API, which is
 * not installed (phase10-notes §7) — pausing is honest, faking
 * a background trail would not be.
 */
export type StreamMode = 'online' | 'busy';

export const STREAM_RULES: Record<
  StreamMode,
  { minIntervalMs: number; minDistanceM: number; heartbeatMs: number }
> = {
  online: { minIntervalMs: 15_000, minDistanceM: 50, heartbeatMs: 60_000 },
  busy: { minIntervalMs: 10_000, minDistanceM: 25, heartbeatMs: 30_000 },
};

/** How often the provider wakes to take a fix / judge the queue. */
export const STREAM_TICK_MS = 5_000;

export interface StreamerState {
  lastSentPin: Pin | null;
  lastSentAtMs: number | null;
  /** Latest unsent fix; older queued fixes are discarded. */
  pending: { pin: Pin; atMs: number } | null;
  consecutiveFailures: number;
  /** No ping before this instant (backoff / Retry-After). */
  nextAttemptAtMs: number;
}

export function createStreamerState(): StreamerState {
  return {
    lastSentPin: null,
    lastSentAtMs: null,
    pending: null,
    consecutiveFailures: 0,
    nextAttemptAtMs: 0,
  };
}

/** Great-circle distance in metres (haversine, mean earth radius). */
export function distanceM(a: Pin, b: Pin): number {
  const radius = 6_371_000;
  const toRad = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * radius * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface StreamerDecision {
  state: StreamerState;
  /** The pin to ping now, or null to stay silent this tick. */
  send: Pin | null;
}

function pingDue(state: StreamerState, pin: Pin, nowMs: number, mode: StreamMode): boolean {
  if (nowMs < state.nextAttemptAtMs) return false;
  if (state.lastSentAtMs === null || state.lastSentPin === null) return true;
  const rules = STREAM_RULES[mode];
  const sinceLast = nowMs - state.lastSentAtMs;
  if (sinceLast >= rules.heartbeatMs) return true;
  return (
    sinceLast >= rules.minIntervalMs && distanceM(state.lastSentPin, pin) >= rules.minDistanceM
  );
}

/**
 * A fresh fix arrived (GPS tick or a newly chosen manual pin).
 * Sends immediately when the throttle allows; otherwise queues
 * it as the only pending fix, replacing any older one.
 */
export function streamerOfferFix(
  state: StreamerState,
  pin: Pin,
  nowMs: number,
  mode: StreamMode,
): StreamerDecision {
  if (!isUsablePin(pin.latitude, pin.longitude)) return { state, send: null };
  if (pingDue(state, pin, nowMs, mode)) {
    return { state: { ...state, pending: null }, send: pin };
  }
  return { state: { ...state, pending: { pin, atMs: nowMs } }, send: null };
}

/**
 * A tick with no new fix: flush the queued latest fix when it
 * becomes due; for a manual pin (the rider's chosen area, not a
 * GPS trail) re-ping that same pin on the heartbeat so dispatch
 * freshness holds while they wait there. A GPS pin is never
 * re-sent as if fresh — without a new fix the streamer stays
 * silent and the UI says sharing is paused.
 */
export function streamerTick(
  state: StreamerState,
  nowMs: number,
  mode: StreamMode,
  source: 'gps' | 'manual',
): StreamerDecision {
  if (state.pending !== null && pingDue(state, state.pending.pin, nowMs, mode)) {
    return { state: { ...state, pending: null }, send: state.pending.pin };
  }
  if (
    source === 'manual' &&
    state.lastSentPin !== null &&
    state.lastSentAtMs !== null &&
    nowMs >= state.nextAttemptAtMs &&
    nowMs - state.lastSentAtMs >= STREAM_RULES[mode].heartbeatMs
  ) {
    return { state, send: state.lastSentPin };
  }
  return { state, send: null };
}

/** A ping landed: the sent pin becomes the throttle baseline. */
export function streamerSent(state: StreamerState, pin: Pin, nowMs: number): StreamerState {
  return {
    ...state,
    lastSentPin: pin,
    lastSentAtMs: nowMs,
    consecutiveFailures: 0,
    nextAttemptAtMs: 0,
  };
}

/**
 * A ping failed: keep only the latest fix queued (the failed pin
 * if nothing newer arrived) and back off. The pin itself is
 * never logged anywhere in this path.
 */
export function streamerFailed(
  state: StreamerState,
  failedPin: Pin,
  nowMs: number,
  retryAfterSeconds?: number | null,
): StreamerState {
  const failures = state.consecutiveFailures + 1;
  const backoff = Math.min(5_000 * 2 ** (failures - 1), 60_000);
  const retryAfter = (retryAfterSeconds ?? 0) * 1000;
  return {
    ...state,
    pending: state.pending ?? { pin: failedPin, atMs: nowMs },
    consecutiveFailures: failures,
    nextAttemptAtMs: nowMs + Math.max(backoff, retryAfter),
  };
}

/** Streaming runs only while working and foregrounded. */
export function shouldStream(status: RiderStatus, appState: string): boolean {
  return (status === 'online' || status === 'busy') && appState === 'active';
}

// ---- assignment state machine → UI ----------------------------------------------

/**
 * Where the current delivery stands, from the API shape alone:
 *   - `pickup`: assigned, goods still at the store (phone masked);
 *   - `drop`: picked up, code not yet verified;
 *   - `deliver`: code verified, ready to complete;
 *   - `failure-pending`: failed-delivery reported, awaiting the
 *     store/admin confirm (the order stays picked_up meanwhile).
 */
export type DeliveryStage = 'pickup' | 'drop' | 'deliver' | 'failure-pending';

export function deliveryStage(order: RiderCurrentOrder): DeliveryStage {
  if (order.deliveryFailure !== null) return 'failure-pending';
  if (order.status === 'rider_assigned') return 'pickup';
  return order.deliveryVerifiedAt !== null ? 'deliver' : 'drop';
}

/**
 * The one primary surface the home tab leads with. A delivery in
 * hand outranks an offer (they cannot legitimately coexist — the
 * accept trigger cancels other offers — but if server truth ever
 * shows both, finishing the delivery is the safe lead), an offer
 * outranks the pull list, and offline leads with the toggle.
 */
export type RiderOpsSurface = 'offline' | 'online-idle' | 'offer' | 'available' | 'delivery';

export function riderOpsSurface(input: {
  status: RiderStatus;
  hasCurrentOrder: boolean;
  liveOfferCount: number;
  availableCount: number;
}): RiderOpsSurface {
  if (input.hasCurrentOrder) return 'delivery';
  if (input.status === 'offline') return 'offline';
  if (input.liveOfferCount > 0) return 'offer';
  if (input.availableCount > 0) return 'available';
  return 'online-idle';
}

/** COD orders collect cash at the door; prepaid collect nothing. */
export function collectsCash(order: Pick<RiderCurrentOrder, 'paymentMethod'>): boolean {
  return order.paymentMethod === 'cod';
}

// ---- delivery code entry ---------------------------------------------------------

/**
 * Code entry judgement: Devanagari digits convert client-side
 * (the API speaks ASCII), anything else is stripped as typed,
 * and only exactly four digits may be submitted — a malformed
 * code must never spend one of the ten attempts. The code is
 * returned for the single verify call and never persisted.
 */
export function sanitizeDeliveryCode(raw: string): string {
  return toAsciiDigits(raw).replace(/\D/g, '').slice(0, 4);
}

export function judgeDeliveryCode(raw: string): { ok: true; code: string } | { ok: false } {
  const code = sanitizeDeliveryCode(raw);
  return code.length === 4 ? { ok: true, code } : { ok: false };
}

export type CodeErrorKind =
  'wrong-code' | 'locked' | 'rate-limited' | 'not-verified' | 'invalid-state' | 'gone' | 'generic';

export interface CodeErrorMapping {
  kind: CodeErrorKind;
  /** Wrong-code answers carry the DB attempts left, when sent. */
  attemptsRemaining: number | null;
}

/** Verify/deliver error code → the door-side recovery the UI offers. */
export function mapCodeError(
  code: string,
  params?: Record<string, unknown> | null,
): CodeErrorMapping {
  const remaining = typeof params?.attemptsRemaining === 'number' ? params.attemptsRemaining : null;
  switch (code) {
    case 'DELIVERY_CODE_INVALID':
      return { kind: 'wrong-code', attemptsRemaining: remaining };
    case 'DELIVERY_CODE_LOCKED':
      return { kind: 'locked', attemptsRemaining: 0 };
    case 'RATE_LIMITED':
      return { kind: 'rate-limited', attemptsRemaining: remaining };
    case 'DELIVERY_CODE_NOT_VERIFIED':
      return { kind: 'not-verified', attemptsRemaining: remaining };
    case 'INVALID_ORDER_STATE':
      return { kind: 'invalid-state', attemptsRemaining: remaining };
    case 'NOT_FOUND':
      return { kind: 'gone', attemptsRemaining: remaining };
    default:
      return { kind: 'generic', attemptsRemaining: remaining };
  }
}

// ---- claim / offer conflict mapping -------------------------------------------------

export type ClaimErrorKind =
  | 'taken'
  | 'previously-dropped'
  | 'out-of-range'
  | 'busy'
  | 'offline'
  | 'kyc'
  | 'location'
  | 'gone'
  | 'generic';

export interface ClaimErrorMapping {
  kind: ClaimErrorKind;
  /** The list on screen is stale; re-read it before the next tap. */
  refreshList: boolean;
  /** Availability itself changed; re-read the profile. */
  refreshProfile: boolean;
}

/**
 * Claim conflicts: one API code, distinct rider recoveries. A
 * taken order just leaves the list; a dropped order can never be
 * re-claimed by this rider (T6.06 §6.4) and says so; gate errors
 * (busy/offline/KYC/location) mean the profile or pin moved.
 */
export function mapClaimError(
  code: string,
  params?: Record<string, unknown> | null,
): ClaimErrorMapping {
  const reason = typeof params?.reason === 'string' ? params.reason : null;
  switch (code) {
    case 'ASSIGNMENT_NOT_AVAILABLE':
      if (reason === 'previously_dropped') {
        return { kind: 'previously-dropped', refreshList: true, refreshProfile: false };
      }
      if (reason === 'out_of_range') {
        return { kind: 'out-of-range', refreshList: true, refreshProfile: false };
      }
      return { kind: 'taken', refreshList: true, refreshProfile: false };
    case 'RIDER_BUSY':
      return { kind: 'busy', refreshList: true, refreshProfile: true };
    case 'RIDER_OFFLINE':
      return { kind: 'offline', refreshList: true, refreshProfile: true };
    case 'KYC_REQUIRED':
      return { kind: 'kyc', refreshList: false, refreshProfile: true };
    case 'LOCATION_REQUIRED':
      return { kind: 'location', refreshList: false, refreshProfile: false };
    case 'NOT_FOUND':
      return { kind: 'gone', refreshList: true, refreshProfile: false };
    default:
      return { kind: 'generic', refreshList: false, refreshProfile: false };
  }
}

export type OfferErrorKind = 'expired' | 'taken' | 'busy' | 'offline' | 'kyc' | 'gone' | 'generic';

export interface OfferErrorMapping {
  kind: OfferErrorKind;
  refreshList: boolean;
  refreshProfile: boolean;
}

/**
 * Accept/reject conflicts. An expired offer recovers to the
 * available-orders list (the acceptance path): the card leaves,
 * the pull list re-reads, and the rider can still claim the same
 * order there if it is waiting.
 */
export function mapOfferError(
  code: string,
  params?: Record<string, unknown> | null,
): OfferErrorMapping {
  const reason = typeof params?.reason === 'string' ? params.reason : null;
  switch (code) {
    case 'ASSIGNMENT_NOT_AVAILABLE':
      return reason === 'expired'
        ? { kind: 'expired', refreshList: true, refreshProfile: false }
        : { kind: 'taken', refreshList: true, refreshProfile: false };
    case 'RIDER_BUSY':
      return { kind: 'busy', refreshList: true, refreshProfile: true };
    case 'RIDER_OFFLINE':
      return { kind: 'offline', refreshList: true, refreshProfile: true };
    case 'KYC_REQUIRED':
      return { kind: 'kyc', refreshList: false, refreshProfile: true };
    case 'NOT_FOUND':
      return { kind: 'gone', refreshList: true, refreshProfile: false };
    default:
      return { kind: 'generic', refreshList: false, refreshProfile: false };
  }
}

// ---- drop / failed-delivery reasons ---------------------------------------------------

/**
 * The API takes free-text reasons (drop optional, failed-delivery
 * required, both 1–500 chars, stored on the order/audit). The app
 * offers canned choices in the rider's language — the stored
 * text is the label they tapped, exactly like order cancellation
 * (T10.04) — plus free text for `other`.
 */
export const DROP_REASON_KEYS = [
  'vehicleProblem',
  'tooFar',
  'personalEmergency',
  'storeDelay',
  'other',
] as const;
export type DropReasonKey = (typeof DROP_REASON_KEYS)[number];

export const FAILURE_REASON_KEYS = [
  'customerUnreachable',
  'customerRefused',
  'wrongAddress',
  'customerAbsent',
  'other',
] as const;
export type FailureReasonKey = (typeof FAILURE_REASON_KEYS)[number];

/** The reason text to send, or null when nothing usable was given. */
export function judgeReasonText(
  choice: string | null,
  otherText: string,
  labelFor: (key: string) => string,
): string | null {
  if (choice === null) return null;
  const reason = (choice === 'other' ? otherText : labelFor(choice)).trim();
  return reason === '' || reason.length > 500 ? null : reason;
}

// ---- today's summary -------------------------------------------------------------------

/** Signed decimal-string money → integer paisa, or null when malformed. */
export function signedMoneyToPaisa(value: string): bigint | null {
  const trimmed = value.trim();
  const match = /^(-?)(0|[1-9]\d*)(?:\.(\d{1,2}))?$/.exec(trimmed);
  if (match === null) return null;
  const paisa = BigInt(match[2] ?? '0') * 100n + BigInt((match[3] ?? '').padEnd(2, '0') || '0');
  return match[1] === '-' ? -paisa : paisa;
}

export function paisaToMoneyString(paisa: bigint): string {
  const sign = paisa < 0n ? '-' : '';
  const abs = paisa < 0n ? -paisa : paisa;
  return `${sign}${(abs / 100n).toString()}.${(abs % 100n).toString().padStart(2, '0')}`;
}

export interface TodaySummary {
  /** Deliveries completed today (Kathmandu), from the earnings page. */
  deliveries: number;
  /** Sum of today's earning totals, decimal string NPR. */
  earnings: string;
  /** COD cash collected today, from the balance read (server-judged). */
  codCollected: string;
  codOrders: number;
  /**
   * True when the earnings page was full of today's rows and more
   * pages exist — the figures are then a floor, and the UI says
   * so instead of presenting them as exact.
   */
  truncated: boolean;
}

/**
 * Today's figures from what the API actually exposes: the newest
 * earnings page (deliveredAt judged on the Kathmandu calendar)
 * plus the balance read's server-judged `codToday`. The full
 * money surface (history, payouts, remittance) is T10.08; this
 * is the home summary only, and it invents nothing.
 */
export function todaySummary(input: {
  earnings: readonly RiderEarning[];
  earningsHasMore: boolean;
  balance: RiderBalance;
  now: Date;
}): TodaySummary {
  const today = kathmanduDate(input.now);
  let deliveries = 0;
  let paisa = 0n;
  for (const earning of input.earnings) {
    if (earning.deliveredAt === null) continue;
    if (kathmanduDate(new Date(earning.deliveredAt)) !== today) continue;
    const amount = signedMoneyToPaisa(earning.totalAmount);
    if (amount === null) continue;
    deliveries += 1;
    paisa += amount;
  }
  const pageAllToday =
    input.earnings.length > 0 &&
    input.earnings.every(
      (earning) =>
        earning.deliveredAt !== null && kathmanduDate(new Date(earning.deliveredAt)) === today,
    );
  return {
    deliveries,
    earnings: paisaToMoneyString(paisa),
    codCollected: input.balance.codToday.codCollected,
    codOrders: input.balance.codToday.orders,
    truncated: input.earningsHasMore && pageAllToday,
  };
}
