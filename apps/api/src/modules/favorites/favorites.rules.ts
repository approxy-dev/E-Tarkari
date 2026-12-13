import { Errors } from '../../common/errors/app-error.js';
import { decodeCursor, type CursorPayload } from '../../common/pagination/pagination.js';

/**
 * Pure decisions for favorites (T4.03): the id shape and the list
 * cursor. SQL lives in the repository, HTTP in the controller; what
 * is here is what a unit test can pin without a database.
 */

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Whether a path segment can be a product id at all. On `PUT` anything
 * else is the same 404 as a missing product; on `DELETE` it is the
 * same silent 204 as everything else (see the controller).
 */
export function isUuidShape(segment: string): boolean {
  return UUID_SHAPE.test(segment);
}

// ---- cursor -------------------------------------------------------------------
//
// Newest saved first: (`favoritedAt` desc, `productId` desc). The
// timestamp is the row's `created_at` formatted in SQL with
// microsecond precision, because a JavaScript `Date` truncates to
// milliseconds and two favorites saved in the same millisecond — a
// bulk import, a fast double-tap on two products — would be skipped
// or repeated by a millisecond cursor (pagination.ts). `productId`
// is the unique tiebreaker: `(customer_id, product_id)` is the
// primary key, so within one customer's list the pair is exact.

/** List ordering key: (favoritedAt desc, productId desc). */
export interface FavoritesCursor {
  /** `favorites.created_at`, microseconds, UTC — as the repository formats it. */
  t: string;
  id: string;
}

const CURSOR_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

export function decodeFavoritesCursor(raw: string): FavoritesCursor {
  const cursor = decodeCursor<FavoritesCursor & CursorPayload>(raw, {
    t: 'string',
    id: 'string',
  });
  if (!CURSOR_TIMESTAMP.test(cursor.t) || !UUID_SHAPE.test(cursor.id)) {
    throw Errors.validation([{ field: 'cursor', rule: 'cursor_invalid' }]);
  }
  return cursor;
}
