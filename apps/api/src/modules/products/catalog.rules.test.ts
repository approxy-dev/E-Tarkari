import { describe, expect, it } from 'vitest';
import { encodeCursor } from '../../common/pagination/pagination.js';
import {
  SEARCH_SIMILARITY_THRESHOLD,
  decodeSearchCursor,
  decodeShelfCursor,
  isUuidShape,
} from './catalog.rules.js';

/**
 * Catalog rules (T4.02): the tuned threshold and the two cursor
 * shapes. The similarity scores themselves are PostgreSQL's; the
 * seed evidence for the floor is recorded in the rules and proven
 * end-to-end in `test/catalog.e2e.test.ts`.
 */

const PRODUCT_ID = '44444444-4444-4444-8444-444444444444';

describe('search threshold', () => {
  it('is the seed-tuned floor: typo recall without tomato/potato bleed', () => {
    // `onoin` scores 0.333 against onion and must stay in; `tomato`
    // scores 0.286 against potato and must stay out. 0.3 is the
    // floor between them (phase4-notes §2).
    expect(SEARCH_SIMILARITY_THRESHOLD).toBe(0.3);
    expect(SEARCH_SIMILARITY_THRESHOLD).toBeLessThan(0.333);
    expect(SEARCH_SIMILARITY_THRESHOLD).toBeGreaterThan(0.286);
  });
});

describe('isUuidShape', () => {
  it('accepts minted ids and refuses everything else', () => {
    expect(isUuidShape(PRODUCT_ID)).toBe(true);
    expect(isUuidShape('not-an-id')).toBe(false);
    expect(isUuidShape('fresh-tarkari')).toBe(false);
    expect(isUuidShape('')).toBe(false);
  });
});

describe('catalog cursors', () => {
  it('round-trips the shelf key', () => {
    const raw = encodeCursor({ o: 3, n: 'Tomato', id: PRODUCT_ID });
    expect(decodeShelfCursor(raw)).toEqual({ o: 3, n: 'Tomato', id: PRODUCT_ID });
  });

  it('round-trips the relevance key with its rounded score string', () => {
    const raw = encodeCursor({ r: '0.545455', o: 0, n: 'Tomato', id: PRODUCT_ID });
    expect(decodeSearchCursor(raw)).toEqual({
      r: '0.545455',
      o: 0,
      n: 'Tomato',
      id: PRODUCT_ID,
    });
    const exact = encodeCursor({ r: '1', o: 0, n: 'Tomato', id: PRODUCT_ID });
    expect(decodeSearchCursor(exact).r).toBe('1');
    const substringOnly = encodeCursor({ r: '0.25', o: 2, n: 'Spinach', id: PRODUCT_ID });
    expect(decodeSearchCursor(substringOnly).r).toBe('0.25');
  });

  it('a cursor replayed across orderings is a validation error', () => {
    const shelf = encodeCursor({ o: 3, n: 'Tomato', id: PRODUCT_ID });
    const search = encodeCursor({ r: '1', o: 3, n: 'Tomato', id: PRODUCT_ID });
    expect(() => decodeSearchCursor(shelf)).toThrowError(
      expect.objectContaining({ code: 'VALIDATION_ERROR' }),
    );
    expect(() => decodeShelfCursor(search)).toThrowError(
      expect.objectContaining({ code: 'VALIDATION_ERROR' }),
    );
  });

  it('forged sort keys are refused', () => {
    const forged: Array<() => unknown> = [
      () => decodeShelfCursor(encodeCursor({ o: -1, n: 'Tomato', id: PRODUCT_ID })),
      () => decodeShelfCursor(encodeCursor({ o: 1.5, n: 'Tomato', id: PRODUCT_ID })),
      () => decodeShelfCursor(encodeCursor({ o: 0, n: 'Tomato', id: 'not-a-uuid' })),
      () => decodeSearchCursor(encodeCursor({ r: '1.5', o: 0, n: 'Tomato', id: PRODUCT_ID })),
      () => decodeSearchCursor(encodeCursor({ r: '-0.5', o: 0, n: 'Tomato', id: PRODUCT_ID })),
      () => decodeSearchCursor(encodeCursor({ r: '0.1234567', o: 0, n: 'Tomato', id: PRODUCT_ID })),
      () => decodeSearchCursor(encodeCursor({ r: 'high', o: 0, n: 'Tomato', id: PRODUCT_ID })),
      () => decodeShelfCursor('not-a-cursor!!'),
    ];
    for (const attempt of forged) {
      expect(attempt).toThrowError(expect.objectContaining({ code: 'VALIDATION_ERROR' }));
    }
  });
});
