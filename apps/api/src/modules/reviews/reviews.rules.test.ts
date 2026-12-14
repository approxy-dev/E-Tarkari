import { describe, expect, it } from 'vitest';
import { encodeCursor } from '../../common/pagination/pagination.js';
import {
  decodeReviewsCursor,
  isUuidShape,
  maskCustomerName,
  normalizeComment,
} from './reviews.rules.js';

/**
 * Review pure decisions (T5.08): the public name mask (the PII
 * boundary), blank-comment normalisation, id shape and the
 * microsecond cursor round-trip.
 */

const ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

describe('maskCustomerName', () => {
  it('shows first name plus last initial', () => {
    expect(maskCustomerName('Asha Sharma', false)).toBe('Asha S.');
    expect(maskCustomerName('Ram Bahadur Thapa', false)).toBe('Ram T.');
    expect(maskCustomerName('  asha   sharma  ', false)).toBe('asha S.');
  });

  it('shows a single-token name whole', () => {
    expect(maskCustomerName('Asha', false)).toBe('Asha');
  });

  it('hides missing, blank and deleted names behind Customer', () => {
    expect(maskCustomerName(null, false)).toBe('Customer');
    expect(maskCustomerName('   ', false)).toBe('Customer');
    expect(maskCustomerName('Asha Sharma', true)).toBe('Customer');
  });
});

describe('normalizeComment', () => {
  it('trims, and blank is absent', () => {
    expect(normalizeComment('  fresh tomatoes  ')).toBe('fresh tomatoes');
    expect(normalizeComment('   ')).toBeNull();
    expect(normalizeComment('')).toBeNull();
    expect(normalizeComment(null)).toBeNull();
    expect(normalizeComment(undefined)).toBeNull();
  });
});

describe('isUuidShape', () => {
  it('accepts uuids and refuses everything else', () => {
    expect(isUuidShape(ID)).toBe(true);
    expect(isUuidShape('not-an-id')).toBe(false);
    expect(isUuidShape('')).toBe(false);
  });
});

describe('decodeReviewsCursor', () => {
  it('round-trips the microsecond key', () => {
    const cursor = encodeCursor({ t: '2026-12-14T03:04:05.123456Z', id: ID });
    expect(decodeReviewsCursor(cursor)).toEqual({ t: '2026-12-14T03:04:05.123456Z', id: ID });
  });

  it('refuses a millisecond timestamp and a non-uuid id', () => {
    expect(() =>
      decodeReviewsCursor(encodeCursor({ t: '2026-12-14T03:04:05.123Z', id: ID })),
    ).toThrow();
    expect(() =>
      decodeReviewsCursor(encodeCursor({ t: '2026-12-14T03:04:05.123456Z', id: 'x' })),
    ).toThrow();
  });
});
