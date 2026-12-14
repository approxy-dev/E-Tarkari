import { Errors } from '../../common/errors/app-error.js';
import { decodeCursor, type CursorPayload } from '../../common/pagination/pagination.js';

/**
 * Pure decisions for reviews (T5.08): the id shape, the list
 * cursor, the public name mask and comment normalisation. SQL
 * lives in the repository, HTTP in the controllers; what is here
 * is what a unit test can pin without a database.
 */

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Whether a path segment can be an order/store id at all. Anything
 * else is the same 404 as a missing (or another customer's) row —
 * never a validation error that teaches which ids are well-formed.
 */
export function isUuidShape(segment: string): boolean {
  return UUID_SHAPE.test(segment);
}

// ---- cursor -------------------------------------------------------------------
//
// Newest first: (`createdAt` desc, `id` desc) for both lists. The
// timestamp is the row's `created_at` formatted in SQL with
// microsecond precision, because a JavaScript `Date` truncates to
// milliseconds and two reviews in the same millisecond would be
// skipped or repeated by a millisecond cursor (pagination.ts).

/** List ordering key: (createdAt desc, id desc). */
export interface ReviewsCursor {
  /** `reviews.created_at`, microseconds, UTC — as the repository formats it. */
  t: string;
  id: string;
}

const CURSOR_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

export function decodeReviewsCursor(raw: string): ReviewsCursor {
  const cursor = decodeCursor<ReviewsCursor & CursorPayload>(raw, {
    t: 'string',
    id: 'string',
  });
  if (!CURSOR_TIMESTAMP.test(cursor.t) || !UUID_SHAPE.test(cursor.id)) {
    throw Errors.validation([{ field: 'cursor', rule: 'cursor_invalid' }]);
  }
  return cursor;
}

// ---- public display name ------------------------------------------------------

/**
 * The reviewer as the public store list may show them: first name
 * plus last initial ("Asha S."). A single-token name shows whole
 * (it is the name they shop under, and initialling it to "A."
 * reads as a bug, not privacy); a missing, blank or deleted
 * account's name is "Customer". The full name, and every other
 * identifier, never crosses — the repository does not even select
 * phone/email for the public list.
 */
export function maskCustomerName(fullName: string | null, deleted: boolean): string {
  if (deleted || fullName === null) return 'Customer';
  const tokens = fullName.trim().split(/\s+/).filter(Boolean);
  const first = tokens[0];
  const last = tokens[tokens.length - 1];
  if (first === undefined || last === undefined) return 'Customer';
  if (tokens.length === 1) return first;
  const lastInitial = [...last][0] ?? '';
  return `${first} ${lastInitial.toUpperCase()}.`;
}

// ---- comment ------------------------------------------------------------------

/**
 * The stored comment: trimmed, blank as null. The schema already
 * trims and caps at 1000; this is the blank-is-absent rule in one
 * place, so `comment: "  "` and no comment are the same review.
 */
export function normalizeComment(comment: string | null | undefined): string | null {
  if (comment === null || comment === undefined) return null;
  const trimmed = comment.trim();
  return trimmed === '' ? null : trimmed;
}
