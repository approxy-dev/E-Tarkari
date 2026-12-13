import { Errors } from '../errors/app-error.js';

/**
 * Keyset (cursor) pagination — the list convention for the whole API
 * (roadmap §3 rule 14, established in T3.04).
 *
 * ## The convention every future list follows
 *
 *   - Query: `?cursor=<opaque>&limit=<n>`. `limit` defaults to 20 and is
 *     *clamped* to 1–100 (a client asking for 1000 gets 100, not a 422;
 *     a non-integer limit is still a validation error at the schema).
 *   - Response: `{ items, nextCursor }`, where `nextCursor` is `null`
 *     exactly when the walk is finished. There is no `total` and no page
 *     number: counting an append-heavy table per request is the cost
 *     keyset pagination exists to avoid, and offset pages skip/duplicate
 *     rows when inserts land mid-walk.
 *   - Ordering is fixed per endpoint and always ends in a unique
 *     tiebreaker (the primary key), e.g. `ORDER BY created_at, id` or
 *     `ORDER BY up_to_distance_m, id`. Sort options, where an endpoint
 *     offers them, are allowlisted enums mapped to constant SQL
 *     fragments (roadmap §3 rule 2) — never caller-supplied identifiers.
 *   - The repository fetches `limit + 1` rows; the extra row's existence
 *     is the "there is a next page" signal, and the cursor is minted
 *     from the last row *returned*, never from the extra row.
 *   - The SQL predicate is a row comparison against the cursor key:
 *     `WHERE (created_at, id) > ($cursorAt, $cursorId)`. The sort key
 *     must round-trip exactly — a `timestamptz` cursor carries
 *     microsecond precision (format it in SQL), because a JavaScript
 *     `Date` truncates to milliseconds and rows sharing a millisecond
 *     would be skipped or repeated.
 *
 * ## The cursor is opaque, versioned, and not a credential
 *
 * A cursor is base64url(JSON) carrying `{ v: 1, ...sortKey }`. It is
 * opaque by contract — clients store and return it, never parse or
 * construct it — but it is not signed: it encodes a position in a list
 * the caller is already authorized to read, and every list query still
 * scopes to the caller's ownership, so a forged cursor can only move
 * the caller within their own list. The `v` field lets the payload
 * shape change later without old cursors decoding into nonsense; an
 * undecodable, wrong-version or wrong-shaped cursor is a 422
 * (`cursor_invalid`), never a silent restart from page one.
 */

export const DEFAULT_PAGE_LIMIT = 20;
export const MAX_PAGE_LIMIT = 100;

/** Clamps a requested limit into 1–100; absent means the default. */
export function clampLimit(limit: number | undefined): number {
  if (limit === undefined) return DEFAULT_PAGE_LIMIT;
  return Math.min(MAX_PAGE_LIMIT, Math.max(1, Math.trunc(limit)));
}

/** Sort-key values a cursor may carry. Numbers must be finite. */
export type CursorValue = string | number;
export type CursorPayload = Readonly<Record<string, CursorValue>>;

/** The declared shape of one endpoint's cursor: field name → value kind. */
export type CursorShape = Readonly<Record<string, 'string' | 'number'>>;

const CURSOR_VERSION = 1;
/** A cursor is a sort key, not a document; anything longer is not ours. */
const MAX_CURSOR_LENGTH = 512;

/** Encodes a sort key as an opaque cursor. */
export function encodeCursor(payload: CursorPayload): string {
  return Buffer.from(JSON.stringify({ v: CURSOR_VERSION, ...payload }), 'utf8').toString(
    'base64url',
  );
}

/**
 * Decodes and shape-checks a cursor for one endpoint.
 *
 * The shape check is exact: every declared field present with the right
 * kind, no extra fields, version current. Anything else — garbage
 * base64, JSON of the wrong shape, a cursor minted by another endpoint
 * whose key differs — is the same 422, so the response never teaches a
 * caller how to forge a better one.
 */
export function decodeCursor<T extends CursorPayload>(raw: string, shape: CursorShape): T {
  const invalid = (): never => {
    throw Errors.validation([{ field: 'cursor', rule: 'cursor_invalid' }]);
  };

  if (raw.length === 0 || raw.length > MAX_CURSOR_LENGTH || !/^[A-Za-z0-9_-]+$/.test(raw)) {
    invalid();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
  } catch {
    invalid();
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) invalid();
  const record = parsed as Record<string, unknown>;
  if (record.v !== CURSOR_VERSION) invalid();

  const fields = Object.keys(shape);
  if (Object.keys(record).length !== fields.length + 1) invalid();
  for (const field of fields) {
    const value = record[field];
    if (shape[field] === 'string') {
      if (typeof value !== 'string' || value.length === 0) invalid();
    } else if (typeof value !== 'number' || !Number.isFinite(value)) {
      invalid();
    }
  }
  const payload: Record<string, CursorValue> = {};
  for (const field of fields) payload[field] = record[field] as CursorValue;
  return payload as T;
}

/** One page of a keyset list, as every list endpoint returns it. */
export interface CursorPage<T> {
  items: T[];
  nextCursor: string | null;
}

/**
 * Turns `limit + 1` fetched rows into a page: the first `limit` rows are
 * the items, the extra row (when present) proves a next page exists and
 * the cursor is minted from the last returned row via `cursorOf`.
 */
export function cursorPage<Row, Item>(
  rows: readonly Row[],
  limit: number,
  toItem: (row: Row) => Item,
  cursorOf: (row: Row) => CursorPayload,
): CursorPage<Item> {
  const pageRows = rows.slice(0, limit);
  const last = pageRows[pageRows.length - 1];
  return {
    items: pageRows.map(toItem),
    nextCursor: rows.length > limit && last !== undefined ? encodeCursor(cursorOf(last)) : null,
  };
}
