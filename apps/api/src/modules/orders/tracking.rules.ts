/**
 * Customer live-tracking policy (T6.07), recorded in
 * `docs/phase6-notes.md` §7.
 *
 * The read is a privacy boundary first and a map second. The
 * rider's identity and live pin exist on the wire only while the
 * order is `rider_assigned` or `picked_up` — the window in which
 * the customer has a delivery actually moving toward them.
 * Before assignment there is no rider to name (offers are not an
 * assignment); after delivery or cancellation the rider's
 * whereabouts are theirs again, so the card and the pin both
 * leave the shape rather than freezing at the doorstep. What the
 * card carries inside the window is the minimum a customer needs
 * to recognise the person arriving: first name, vehicle type and
 * rating. Never the phone (the customer has the delivery code
 * and the store's number; a rider's personal number outlives the
 * order in a call log), never the full name, and never the
 * vehicle plate — a plate is a persistent identifier that lets
 * one order's customer recognise and follow the same rider on
 * other days, while first name + vehicle type + the live pin
 * already identify who is at the gate. The home pin and address
 * are not selected at all.
 *
 * The ETA is a range, never a point: the inputs (straight-line
 * distance, an average prep time, an assumed speed) cannot
 * honestly support minute precision, so the answer is bucketed
 * to five minutes and widened on the top side. It is `null`
 * when no honest estimate exists — a terminal order, a rider leg
 * whose pin is missing or stale, a scheduled order still hours
 * away — rather than a number the client would render as a
 * promise.
 */

/**
 * The statuses in which the rider card and live pin may appear.
 * Everything else — `pending`, `accepted`, `preparing`,
 * `ready_for_pickup`, `delivered`, `cancelled`, `rejected` —
 * answers `rider: null`. The repository gates the columns on the
 * same pair in SQL, so the pin does not leave the database layer
 * outside the window even if this service is misused.
 */
export const RIDER_VISIBLE_STATUSES = ['rider_assigned', 'picked_up'] as const;

export function isRiderVisibleStatus(status: string): boolean {
  return (RIDER_VISIBLE_STATUSES as readonly string[]).includes(status);
}

/**
 * The rider's first name: the first whitespace-separated token of
 * `users.full_name`, the same rule the rider's view of the
 * customer uses (T6.06 `customerFirstName`). The full name is
 * read only to derive this and is never returned or logged.
 */
export function riderFirstName(fullName: string): string {
  return fullName.trim().split(/\s+/)[0] ?? '';
}

/**
 * How old a pin may be before it is flagged stale. A busy rider's
 * client pings every few seconds (the bucket admits 120/min,
 * T6.03); three minutes is a dozen missed pings — a dead phone,
 * a tunnel, a killed app — not jitter. The last known pin still
 * renders with `stale: true` so the customer sees where the
 * rider was last seen, but the ETA stops trusting it (§7): an
 * estimate from a three-minute-old pin is a guess wearing a
 * number. A pin with no timestamp is stale by definition — its
 * freshness is unknowable.
 */
export const LOCATION_STALE_AFTER_SECONDS = 180;

export function isLocationStale(locationUpdatedAtMs: number | null, nowMs: number): boolean {
  if (locationUpdatedAtMs === null) return true;
  return nowMs - locationUpdatedAtMs > LOCATION_STALE_AFTER_SECONDS * 1000;
}

/**
 * Assumed road speed by vehicle, km/h. Urban Nepal speeds with
 * stops, not open-road figures; the distance they divide is
 * straight-line (`ST_Distance` on geography) scaled by
 * `ROAD_FACTOR`, because roads are not crows. Before a rider is
 * assigned the vehicle is unknown and the default is the fleet's
 * middle. These are policy constants, not settings: they shape
 * an estimate the client renders as a range, and a settings key
 * nobody tunes would only pretend otherwise.
 */
export const ASSUMED_SPEED_KMH: Readonly<Record<string, number>> = {
  bicycle: 12,
  electric_bike: 18,
  scooter: 22,
  motorcycle: 25,
};
export const DEFAULT_SPEED_KMH = 20;

/** Straight-line to road distance, the usual urban circuity. */
export const ROAD_FACTOR = 1.3;

/**
 * Minutes the estimate allows for finding a rider once the order
 * is `ready_for_pickup` and nobody has accepted yet. Dispatch
 * offers live 30 seconds (T6.04) and re-offer on expiry, so a
 * ready order in a served area is normally claimed inside a few
 * rounds; ten minutes is the honest allowance, and without it
 * the ETA would drop to pure travel time the moment packing
 * finished — the estimate improving precisely when the wait
 * becomes least predictable.
 */
export const DISPATCH_WAIT_MINUTES = 10;

/** Handover at the store counter once the rider arrives. */
export const PICKUP_BUFFER_MINUTES = 3;

/**
 * The estimate's ceiling. A scheduled order further out than
 * this answers `eta: null` (the `scheduledFor` stamp is the
 * information), and no range renders beyond it: a four-hour
 * "estimate" is a schedule, not an ETA.
 */
export const ETA_MAX_MINUTES = 240;

export function travelMinutes(distanceM: number, vehicleType: string | null): number {
  const speedKmh =
    vehicleType === null
      ? DEFAULT_SPEED_KMH
      : (ASSUMED_SPEED_KMH[vehicleType] ?? DEFAULT_SPEED_KMH);
  return ((distanceM * ROAD_FACTOR) / 1000 / speedKmh) * 60;
}

/**
 * Prep still to come, from the store's `avg_prep_minutes`. Before
 * `preparing` the full average stands — the bench has not
 * started, and pretending acceptance is instant would shave the
 * estimate. During `preparing` the elapsed bench time comes
 * off, floored at a quarter of the average (at most five
 * minutes): an order still packing past its average is, by
 * construction, slower than average, so the conditional
 * remainder is never the seconds the subtraction leaves. A
 * missing preparing stamp (history is trigger-written, so this
 * is belt-and-braces) keeps the full average rather than zero.
 */
export function remainingPrepMinutes(input: {
  status: string;
  avgPrepMinutes: number;
  preparingSinceMs: number | null;
  nowMs: number;
}): number {
  if (input.status !== 'preparing') return input.avgPrepMinutes;
  if (input.preparingSinceMs === null) return input.avgPrepMinutes;
  const elapsedMinutes = Math.max(0, (input.nowMs - input.preparingSinceMs) / 60_000);
  const floor = Math.min(5, Math.max(1, input.avgPrepMinutes / 4));
  return Math.min(input.avgPrepMinutes, Math.max(floor, input.avgPrepMinutes - elapsedMinutes));
}

export interface EtaInput {
  status: string;
  avgPrepMinutes: number;
  /** When `preparing` began (history stamp), for the prep remainder. */
  preparingSinceMs: number | null;
  scheduledForMs: number | null;
  /** Straight-line store → delivery pin, metres. Always known. */
  storeToCustomerM: number;
  /** Straight-line rider pin → store; null outside the window / no pin. */
  riderToStoreM: number | null;
  /** Straight-line rider pin → delivery pin; null likewise. */
  riderToCustomerM: number | null;
  vehicleType: string | null;
  /**
   * Whether the rider pin is missing or stale. A rider leg with
   * no trustworthy pin is not estimable: `null`, not a fallback
   * to store-to-door travel that would ignore where the rider
   * actually is.
   */
  riderPinUnusable: boolean;
  nowMs: number;
}

export interface EtaRange {
  minMinutes: number;
  maxMinutes: number;
}

/**
 * The ETA range, by status:
 *
 *   - `pending` / `accepted`: full average prep + store→door.
 *   - `preparing`: remaining prep + store→door.
 *   - `ready_for_pickup`: dispatch wait + store→door.
 *   - `rider_assigned`: rider→store + pickup buffer + store→door,
 *     at the rider's vehicle speed. Prep is done — assignment
 *     only happens from ready (T6.04) — so no prep term.
 *   - `picked_up`: rider→door.
 *   - terminal (`delivered` / `cancelled` / `rejected`): null.
 *
 * A future `scheduledFor` on a pre-assignment order stretches
 * the estimate to the scheduled time — delivery is wanted then,
 * not as soon as physics allows — unless it is beyond
 * `ETA_MAX_MINUTES`, where the answer is null. Once a rider is
 * moving the schedule no longer binds; the pin does.
 *
 * The point estimate becomes a range by flooring the bottom to
 * five minutes and widening the top (`× 1.25 + 5`, ceiled to
 * five): the uncertainty is one-sided in practice — traffic and
 * packing overrun, they rarely underrun — and five-minute
 * buckets keep the polling representation (and its ETag, ADR
 * 0022) stable between real changes.
 */
export function estimateEta(input: EtaInput): EtaRange | null {
  let estimate: number;
  switch (input.status) {
    case 'pending':
    case 'accepted':
    case 'preparing':
      estimate =
        remainingPrepMinutes(input) + travelMinutes(input.storeToCustomerM, input.vehicleType);
      break;
    case 'ready_for_pickup':
      estimate = DISPATCH_WAIT_MINUTES + travelMinutes(input.storeToCustomerM, input.vehicleType);
      break;
    case 'rider_assigned': {
      if (input.riderPinUnusable || input.riderToStoreM === null) return null;
      estimate =
        travelMinutes(input.riderToStoreM, input.vehicleType) +
        PICKUP_BUFFER_MINUTES +
        travelMinutes(input.storeToCustomerM, input.vehicleType);
      break;
    }
    case 'picked_up': {
      if (input.riderPinUnusable || input.riderToCustomerM === null) return null;
      estimate = travelMinutes(input.riderToCustomerM, input.vehicleType);
      break;
    }
    default:
      return null;
  }

  if (!isRiderVisibleStatus(input.status) && input.scheduledForMs !== null) {
    const untilScheduled = (input.scheduledForMs - input.nowMs) / 60_000;
    if (untilScheduled > ETA_MAX_MINUTES) return null;
    if (untilScheduled > estimate) estimate = untilScheduled;
  }

  const minMinutes = Math.min(ETA_MAX_MINUTES - 5, Math.floor(estimate / 5) * 5);
  const maxMinutes = Math.min(ETA_MAX_MINUTES, Math.ceil((estimate * 1.25 + 5) / 5) * 5);
  return { minMinutes, maxMinutes: Math.max(maxMinutes, minMinutes + 5) };
}
