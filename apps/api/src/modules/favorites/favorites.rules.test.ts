import { describe, expect, it } from 'vitest';
import { encodeCursor } from '../../common/pagination/pagination.js';
import { AppError } from '../../common/errors/app-error.js';
import { decodeFavoritesCursor, isUuidShape } from './favorites.rules.js';

/**
 * Favorites pure decisions (T4.03): the id shape and the newest-first
 * cursor, whose timestamp must round-trip at microsecond precision —
 * a millisecond cursor would skip or repeat favorites saved in the
 * same millisecond.
 */

const PRODUCT_ID = '55555555-5555-4555-8555-555555555555';

describe('isUuidShape', () => {
  it('accepts a uuid and refuses anything else', () => {
    expect(isUuidShape(PRODUCT_ID)).toBe(true);
    expect(isUuidShape(PRODUCT_ID.toUpperCase())).toBe(true);
    expect(isUuidShape('tomato')).toBe(false);
    expect(isUuidShape('')).toBe(false);
    expect(isUuidShape(`${PRODUCT_ID}x`)).toBe(false);
  });
});

describe('decodeFavoritesCursor', () => {
  it('round-trips a microsecond timestamp and product id', () => {
    const raw = encodeCursor({ t: '2026-12-14T03:04:05.123456Z', id: PRODUCT_ID });
    expect(decodeFavoritesCursor(raw)).toEqual({
      t: '2026-12-14T03:04:05.123456Z',
      id: PRODUCT_ID,
    });
  });

  it('refuses a millisecond timestamp — it cannot position the walk exactly', () => {
    const raw = encodeCursor({ t: '2026-12-14T03:04:05.123Z', id: PRODUCT_ID });
    expect(() => decodeFavoritesCursor(raw)).toThrowError(AppError);
    try {
      decodeFavoritesCursor(raw);
    } catch (error) {
      expect((error as AppError).code).toBe('VALIDATION_ERROR');
      expect((error as AppError).params).toEqual({
        fields: [{ field: 'cursor', rule: 'cursor_invalid' }],
      });
    }
  });

  it('refuses a non-uuid id, a foreign cursor shape and garbage', () => {
    const badId = encodeCursor({ t: '2026-12-14T03:04:05.123456Z', id: 'tomato' });
    expect(() => decodeFavoritesCursor(badId)).toThrowError(AppError);
    // A catalog shelf cursor replayed here is a 422, never a restart.
    const foreign = encodeCursor({ o: 1, n: 'Tomato', id: PRODUCT_ID });
    expect(() => decodeFavoritesCursor(foreign)).toThrowError(AppError);
    expect(() => decodeFavoritesCursor('not-a-cursor!!')).toThrowError(AppError);
  });
});
