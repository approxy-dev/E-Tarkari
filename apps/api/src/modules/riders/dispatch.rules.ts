/**
 * Dispatch policy (T6.04), recorded in `docs/phase6-notes.md` §4.
 *
 * The database owns the atomic work — `guard_rider_assignment`
 * judges every insert/transition and `apply_assignment_accept`
 * assigns the order, busies the rider and cancels the other open
 * offers — so what lives here is only the policy the schema
 * cannot know: how long an offer lives, how many riders hold one
 * at once, how far the net is cast, and when the net stops.
 */

/** One offer's lifetime. The schema default is also 30 s; the API writes it explicitly. */
export const OFFER_TTL_SECONDS = 30;

/**
 * Open offers per order at once, nearest first. Five balances
 * acceptance odds against five riders racing to one store for
 * every ready order; a reject or an expiry tops the round back
 * up to five from the next-nearest riders.
 */
export const MAX_OPEN_OFFERS_PER_ORDER = 5;

/**
 * Total offers one order may ever make through push dispatch
 * (three full rounds). Past it the order is not re-offered:
 * every rider in radius has said no or let it lapse, and more
 * rounds would only re-ask riders already excluded. The order
 * stays `ready_for_pickup` for the admin manual assign and the
 * T6.10 stale-ready alert (and the T6.05 pull listing).
 */
export const MAX_TOTAL_OFFERS_PER_ORDER = 15;

/**
 * A candidate's last ping must be this fresh. The same bound
 * going online demands (`ONLINE_LOCATION_MAX_AGE_MINUTES`,
 * T6.03): dispatch ranks by `current_location`, and a pin older
 * than five minutes ranks a rider who may no longer be there.
 * T6.10 forces a rider offline after ten silent minutes; this
 * bound simply stops offering work in between.
 */
export const DISPATCH_LOCATION_MAX_AGE_MINUTES = 5;

/** The rider's open-offer list is capped; offers live 30 s, so 50 is already a flood. */
export const MAX_OPEN_OFFERS_LISTED = 50;

/**
 * The pull listing (T6.05) is capped the same way, nearest
 * first, with no cursor: a geo list re-ranks on every ping and
 * every claim, so a keyset cursor over distance would page
 * through a set that no longer exists. Fifty ready orders
 * inside one rider's radius is already more choice than a
 * rider can judge; claiming one re-lists the rest.
 */
export const MAX_AVAILABLE_ORDERS_LISTED = 50;

/** `dispatch_radius_m` fallback, matching the 0012 seed and `available_orders_for_rider`. */
export const DISPATCH_RADIUS_DEFAULT_M = 5000;
export const DISPATCH_RADIUS_MIN_M = 100;
export const DISPATCH_RADIUS_MAX_M = 50_000;

/**
 * The `dispatch_radius_m` setting, judged on every dispatch
 * (the order-expiry timeout pattern, T4.10): an integer number
 * of metres inside the bounds, or the seeded default. A
 * malformed console write — a string, a float, zero, a
 * district-wide radius — must not offer work to nobody or to
 * everybody; it falls back instead of failing the dispatch.
 */
export function parseDispatchRadiusM(value: unknown): number {
  const numeric =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : Number.NaN;
  if (
    !Number.isInteger(numeric) ||
    numeric < DISPATCH_RADIUS_MIN_M ||
    numeric > DISPATCH_RADIUS_MAX_M
  ) {
    return DISPATCH_RADIUS_DEFAULT_M;
  }
  return numeric;
}

/**
 * How many fresh offers a (re-)dispatch may make: top the open
 * round back up to {@link MAX_OPEN_OFFERS_PER_ORDER}, never past
 * {@link MAX_TOTAL_OFFERS_PER_ORDER} offers in the order's life.
 * Zero means the round is full or the order is spent.
 */
export function offersToMake(openOffers: number, totalOffers: number): number {
  return Math.max(
    0,
    Math.min(MAX_OPEN_OFFERS_PER_ORDER - openOffers, MAX_TOTAL_OFFERS_PER_ORDER - totalOffers),
  );
}
