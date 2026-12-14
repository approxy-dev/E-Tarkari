import { Errors } from '../../common/errors/app-error.js';
import { decodeCursor, type CursorPayload } from '../../common/pagination/pagination.js';
import type { StoreDiscoveryReason } from '../../openapi/schemas/store-discovery.schema.js';

/**
 * Pure decisions for public store discovery (T4.01): the discovery
 * window, the sort buckets, the verdict wording and the two cursor
 * shapes. SQL lives in the repository, HTTP in the controller; what
 * is here is what a unit test can pin without a database.
 */

/**
 * The discovery window's floor, in metres. A store is listed for a
 * point when the point is within the greater of the store's own
 * delivery radius (`max_delivery_distance_m`, per-store — there is
 * no platform setting) and this floor. The floor is what makes
 * `out_of_range` a list verdict rather than an absence: a shopper
 * 6 km from a 5 km-radius store sees the store and why it cannot
 * deliver, instead of wondering whether it exists. Beyond the
 * window the store is simply not nearby and does not appear.
 */
export const DISCOVERY_FLOOR_M = 10_000;

/**
 * Sort buckets for the point ordering, best first. A closed store
 * that prices the point outranks an open store that cannot deliver
 * to it: "opens at 7, fee Rs 30" is actionable, "never delivers
 * here" is not. Within a bucket, distance then id.
 */
export const DiscoveryBucket = {
  serviceableOpen: 0,
  serviceableClosed: 1,
  unserviceable: 2,
} as const;

/** The bucket a quoted row sorts into. `priced` is `delivery_quote`'s verdict. */
export function discoveryBucket(priced: boolean, openNow: boolean): number {
  if (!priced) return DiscoveryBucket.unserviceable;
  return openNow ? DiscoveryBucket.serviceableOpen : DiscoveryBucket.serviceableClosed;
}

/**
 * The list verdict, worded exactly as the T3.04 delivery quote words
 * it: geography/config reasons win over `store_closed`, and
 * `serviceable` means priced *and* open right now.
 */
export function discoveryVerdict(
  priced: boolean,
  quoteReason: string | null,
  openNow: boolean,
): { serviceable: boolean; reason: StoreDiscoveryReason | null } {
  const reason: StoreDiscoveryReason | null =
    quoteReason === 'out_of_range' || quoteReason === 'no_fee_tier'
      ? quoteReason
      : openNow
        ? null
        : 'store_closed';
  return { serviceable: priced && openNow, reason };
}

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Whether a `GET /stores/:slug` segment belongs to an older route
 * and the discovery handler must fall through to it: a UUID is the
 * console read (`GET /stores/:id`), and `mine` is the console list.
 * Reserved slugs (T3.03) already guarantee no store can claim
 * `mine`; every other segment is a slug lookup, answered 404 when
 * no approved store holds it. A future literal `GET /stores/<word>`
 * route must add its word here — the fallthrough set is the route
 * table's shadow, and it is deliberately explicit.
 */
export function isConsoleStoreSegment(segment: string): boolean {
  return segment === 'mine' || UUID_SHAPE.test(segment);
}

/** Whether a segment is a store id (UUID) rather than a slug (T8.04 by-id read). */
export function isStoreIdShape(segment: string): boolean {
  return UUID_SHAPE.test(segment);
}

/** Slug shape the API mints (T3.03); anything else is a 404, not a lookup. */
const SLUG_SHAPE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function isStoreSlugShape(segment: string): boolean {
  return segment.length >= 3 && segment.length <= 80 && SLUG_SHAPE.test(segment);
}

// ---- cursors ------------------------------------------------------------------
//
// One endpoint, two orderings, two cursor shapes. The shape check is
// exact (pagination.ts), so a point-walk cursor replayed point-less
// (or the reverse) is a 422, never a silent restart. Sort keys are
// the *displayed* values — rounded distance, rating string — so the
// cursor round-trips exactly what the client saw.

/** Point ordering key: (bucket, rounded distanceM, id). */
export interface GeoCursor {
  b: number;
  d: number;
  id: string;
}

/** Point-less ordering key: (ratingAvg desc, ratingCount desc, nameEn, id). */
export interface RatingCursor {
  r: string;
  c: number;
  n: string;
  id: string;
}

function cursorInvalid(): never {
  throw Errors.validation([{ field: 'cursor', rule: 'cursor_invalid' }]);
}

export function decodeGeoCursor(raw: string): GeoCursor {
  const cursor = decodeCursor<GeoCursor & CursorPayload>(raw, {
    b: 'number',
    d: 'number',
    id: 'string',
  });
  if (
    !Number.isInteger(cursor.b) ||
    cursor.b < DiscoveryBucket.serviceableOpen ||
    cursor.b > DiscoveryBucket.unserviceable ||
    !Number.isInteger(cursor.d) ||
    cursor.d < 0 ||
    !UUID_SHAPE.test(cursor.id)
  ) {
    cursorInvalid();
  }
  return cursor;
}

const RATING_SHAPE = /^\d{1,3}(\.\d{1,2})?$/;

export function decodeRatingCursor(raw: string): RatingCursor {
  const cursor = decodeCursor<RatingCursor & CursorPayload>(raw, {
    r: 'string',
    c: 'number',
    n: 'string',
    id: 'string',
  });
  if (
    !RATING_SHAPE.test(cursor.r) ||
    Number(cursor.r) > 5 ||
    !Number.isInteger(cursor.c) ||
    cursor.c < 0 ||
    !UUID_SHAPE.test(cursor.id)
  ) {
    cursorInvalid();
  }
  return cursor;
}
