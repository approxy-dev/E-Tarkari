import { describe, expect, it } from 'vitest';
import { encodeCursor } from '../../common/pagination/pagination.js';
import {
  decodeGeoCursor,
  decodeRatingCursor,
  discoveryBucket,
  discoveryVerdict,
  isConsoleStoreSegment,
  isStoreSlugShape,
} from './store-discovery.rules.js';

/**
 * Discovery's pure decisions (T4.01): sort buckets, verdict wording
 * shared with the quote, the console-segment fallthrough set, and
 * both cursor shapes — including each shape replayed against the
 * other ordering, which must be a 422, not a silent restart.
 */

const ID = '44444444-4444-4444-8444-444444444444';

describe('discoveryBucket', () => {
  it('orders serviceable+open, serviceable+closed, unserviceable', () => {
    expect(discoveryBucket(true, true)).toBe(0);
    expect(discoveryBucket(true, false)).toBe(1);
    expect(discoveryBucket(false, true)).toBe(2);
    expect(discoveryBucket(false, false)).toBe(2);
  });
});

describe('discoveryVerdict', () => {
  it('priced and open is serviceable with no reason', () => {
    expect(discoveryVerdict(true, null, true)).toEqual({ serviceable: true, reason: null });
  });

  it('priced but closed is store_closed, fee still the caller’s to show', () => {
    expect(discoveryVerdict(true, null, false)).toEqual({
      serviceable: false,
      reason: 'store_closed',
    });
  });

  it('config reasons win over closed, as on the quote', () => {
    expect(discoveryVerdict(false, 'out_of_range', false)).toEqual({
      serviceable: false,
      reason: 'out_of_range',
    });
    expect(discoveryVerdict(false, 'no_fee_tier', true)).toEqual({
      serviceable: false,
      reason: 'no_fee_tier',
    });
  });
});

describe('isConsoleStoreSegment', () => {
  it('falls through for mine and UUIDs only', () => {
    expect(isConsoleStoreSegment('mine')).toBe(true);
    expect(isConsoleStoreSegment(ID)).toBe(true);
    expect(isConsoleStoreSegment(ID.toUpperCase())).toBe(true);
    expect(isConsoleStoreSegment('fresh-tarkari-dhangadhi')).toBe(false);
    // Reserved words with no literal GET route are slug lookups (404),
    // not console space.
    expect(isConsoleStoreSegment('admin')).toBe(false);
    expect(isConsoleStoreSegment('settings')).toBe(false);
  });
});

describe('isStoreSlugShape', () => {
  it('accepts minted slugs, refuses everything else', () => {
    expect(isStoreSlugShape('fresh-tarkari-2')).toBe(true);
    expect(isStoreSlugShape('ab')).toBe(false);
    expect(isStoreSlugShape('Fresh_Tarkari')).toBe(false);
    expect(isStoreSlugShape('-fresh')).toBe(false);
    expect(isStoreSlugShape('fresh--tarkari')).toBe(false);
    expect(isStoreSlugShape('a'.repeat(81))).toBe(false);
  });
});

describe('discovery cursors', () => {
  it('round-trips the geo key', () => {
    const raw = encodeCursor({ b: 1, d: 1234, id: ID });
    expect(decodeGeoCursor(raw)).toEqual({ b: 1, d: 1234, id: ID });
  });

  it('round-trips the rating key', () => {
    const raw = encodeCursor({ r: '4.50', c: 12, n: 'Fresh Pasal', id: ID });
    expect(decodeRatingCursor(raw)).toEqual({ r: '4.50', c: 12, n: 'Fresh Pasal', id: ID });
  });

  it('refuses each ordering’s cursor in the other', () => {
    const geo = encodeCursor({ b: 0, d: 10, id: ID });
    const rating = encodeCursor({ r: '4.50', c: 1, n: 'Fresh', id: ID });
    expect(() => decodeRatingCursor(geo)).toThrowError(
      expect.objectContaining({ code: 'VALIDATION_ERROR' }),
    );
    expect(() => decodeGeoCursor(rating)).toThrowError(
      expect.objectContaining({ code: 'VALIDATION_ERROR' }),
    );
  });

  it('refuses out-of-range sort keys a forged cursor could carry', () => {
    for (const payload of [
      { b: 3, d: 10, id: ID },
      { b: -1, d: 10, id: ID },
      { b: 0.5, d: 10, id: ID },
      { b: 0, d: -5, id: ID },
      { b: 0, d: 10, id: 'not-a-uuid' },
    ]) {
      expect(() => decodeGeoCursor(encodeCursor(payload))).toThrowError(
        expect.objectContaining({ code: 'VALIDATION_ERROR' }),
      );
    }
    for (const payload of [
      { r: '5.01', c: 1, n: 'Fresh', id: ID },
      { r: 'high', c: 1, n: 'Fresh', id: ID },
      { r: '4.50', c: -1, n: 'Fresh', id: ID },
      { r: '4.50', c: 1, n: 'Fresh', id: 'not-a-uuid' },
    ]) {
      expect(() => decodeRatingCursor(encodeCursor(payload))).toThrowError(
        expect.objectContaining({ code: 'VALIDATION_ERROR' }),
      );
    }
  });
});
