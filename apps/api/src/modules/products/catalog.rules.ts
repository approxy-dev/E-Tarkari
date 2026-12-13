import { Errors } from '../../common/errors/app-error.js';
import { decodeCursor, type CursorPayload } from '../../common/pagination/pagination.js';

/**
 * Pure decisions for catalog discovery + search (T4.02): the trigram
 * threshold and the two cursor shapes. SQL lives in the repository,
 * HTTP in the controller; what is here is what a unit test can pin
 * without a database.
 */

/**
 * The relevance floor: a product matches a `query` when the best
 * `word_similarity(query, field)` over `name_en` / `name_ne` /
 * `search_keywords` reaches this, **or** the query is a substring of
 * any of them (`ILIKE`, wildcards escaped). The score that orders
 * results is that same best word similarity, so an exact keyword hit
 * (1.0) outranks a prefix (0.8) outranks a typo.
 *
 * Tuned against the demo seed's eight products (phase4-notes §2):
 *
 *   - the three scripts all score 1.0 on the tomato — `tomato` and
 *     `golbheda` are whole words of its keywords, `गोलभेडा` is its
 *     whole Nepali name — and nothing else reaches the floor
 *     (`tomato` vs potato is 0.286, just under);
 *   - one-edit typos stay in: `tomto` 0.50, `golbeda` 0.545,
 *     `cucmber` 0.545, `onoin` 0.333 — the last is what pins the
 *     floor at 0.3 rather than higher;
 *   - the cost is a little noise at the tail, ranked below every
 *     real hit: `kakro` also surfaces cauliflower (`kauli`, 0.333)
 *     and `गोलभे` spinach (0.333). Recall with honest ranking beats
 *     a stricter floor that drops `onoin` to nothing;
 *   - substring matching covers what trigrams cannot: queries under
 *     three characters and mid-word fragments (`alu` inside
 *     `palungo` matches, scored 0.25 and ranked last, behind the
 *     potato's exact keyword hit).
 *
 * `word_similarity`, not `similarity`: the keywords field is a bag
 * of aliases (`golbheda tamatar tomato`), and whole-string
 * similarity dilutes an exact alias to 0.409 — below the typo
 * scores it must outrank. Word similarity scores the best-matching
 * extent, which is the alias itself.
 */
export const SEARCH_SIMILARITY_THRESHOLD = 0.3;

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether a path segment can be an id at all; anything else is the same 404 as missing. */
export function isUuidShape(segment: string): boolean {
  return UUID_SHAPE.test(segment);
}

// ---- cursors ------------------------------------------------------------------
//
// One endpoint, two orderings, two cursor shapes — the T4.01
// convention. The shape check is exact (pagination.ts), so a
// relevance cursor replayed shelf-ordered (or the reverse) is a 422,
// never a silent restart. The relevance key carries the *rounded*
// score string the SQL sorts by, so the cursor round-trips the exact
// value the ordering used; both keys then fall through shelf order
// (`sort_order`, `name_en`, `id`) as the tiebreak.

/** Shelf ordering key: (sortOrder, nameEn, id). */
export interface ShelfCursor {
  o: number;
  n: string;
  id: string;
}

/** Relevance ordering key: (score desc, sortOrder, nameEn, id). */
export interface SearchCursor {
  r: string;
  o: number;
  n: string;
  id: string;
}

function cursorInvalid(): never {
  throw Errors.validation([{ field: 'cursor', rule: 'cursor_invalid' }]);
}

export function decodeShelfCursor(raw: string): ShelfCursor {
  const cursor = decodeCursor<ShelfCursor & CursorPayload>(raw, {
    o: 'number',
    n: 'string',
    id: 'string',
  });
  if (!Number.isInteger(cursor.o) || cursor.o < 0 || !UUID_SHAPE.test(cursor.id)) {
    cursorInvalid();
  }
  return cursor;
}

/** Scores are `round(word_similarity, 6)` rendered as text: `0`–`1`, at most 6dp. */
const SCORE_SHAPE = /^(0(\.\d{1,6})?|1(\.0{1,6})?)$/;

export function decodeSearchCursor(raw: string): SearchCursor {
  const cursor = decodeCursor<SearchCursor & CursorPayload>(raw, {
    r: 'string',
    o: 'number',
    n: 'string',
    id: 'string',
  });
  if (
    !SCORE_SHAPE.test(cursor.r) ||
    !Number.isInteger(cursor.o) ||
    cursor.o < 0 ||
    !UUID_SHAPE.test(cursor.id)
  ) {
    cursorInvalid();
  }
  return cursor;
}
