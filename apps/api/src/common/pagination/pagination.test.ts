import { describe, expect, it } from 'vitest';
import { AppError } from '../errors/app-error.js';
import {
  clampLimit,
  cursorPage,
  decodeCursor,
  encodeCursor,
  DEFAULT_PAGE_LIMIT,
  MAX_PAGE_LIMIT,
} from './pagination.js';

const SHAPE = { createdAt: 'string', id: 'string' } as const;
const ID = '00000000-0000-4000-8000-000000000001';

function expectCursorInvalid(raw: string, shape: typeof SHAPE | { k: 'number'; id: 'string' }) {
  try {
    decodeCursor(raw, shape);
    expect.unreachable('decodeCursor should have thrown');
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    const appError = error as AppError;
    expect(appError.code).toBe('VALIDATION_ERROR');
    expect(appError.statusCode).toBe(422);
    expect(appError.params).toEqual({ fields: [{ field: 'cursor', rule: 'cursor_invalid' }] });
  }
}

describe('clampLimit', () => {
  it('defaults when absent and clamps into 1–100', () => {
    expect(clampLimit(undefined)).toBe(DEFAULT_PAGE_LIMIT);
    expect(clampLimit(1)).toBe(1);
    expect(clampLimit(50)).toBe(50);
    expect(clampLimit(100)).toBe(MAX_PAGE_LIMIT);
    expect(clampLimit(101)).toBe(MAX_PAGE_LIMIT);
    expect(clampLimit(100_000)).toBe(MAX_PAGE_LIMIT);
    expect(clampLimit(0)).toBe(1);
    expect(clampLimit(-5)).toBe(1);
  });
});

describe('cursor encode/decode', () => {
  it('round-trips string and number sort keys', () => {
    const cursor = encodeCursor({ createdAt: '2026-12-14T01:02:03.123456Z', id: ID });
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/); // base64url, URL-safe, no padding
    expect(decodeCursor(cursor, SHAPE)).toEqual({
      createdAt: '2026-12-14T01:02:03.123456Z',
      id: ID,
    });

    const numeric = encodeCursor({ k: 5000, id: ID });
    expect(decodeCursor(numeric, { k: 'number', id: 'string' })).toEqual({ k: 5000, id: ID });
  });

  it('rejects garbage, wrong shapes, wrong versions and other endpoints’ cursors', () => {
    expectCursorInvalid('', SHAPE);
    expectCursorInvalid('not a cursor!', SHAPE);
    expectCursorInvalid(Buffer.from('hello').toString('base64url'), SHAPE);
    expectCursorInvalid(Buffer.from('[1,2]').toString('base64url'), SHAPE);
    expectCursorInvalid(
      Buffer.from('{"v":2,"createdAt":"x","id":"y"}').toString('base64url'),
      SHAPE,
    );
    expectCursorInvalid(Buffer.from('{"createdAt":"x","id":"y"}').toString('base64url'), SHAPE);
    // Missing field, extra field, wrong kind, empty string.
    expectCursorInvalid(encodeCursor({ createdAt: 'x' }), SHAPE);
    expectCursorInvalid(encodeCursor({ createdAt: 'x', id: ID, extra: 1 }), SHAPE);
    expectCursorInvalid(encodeCursor({ createdAt: 42, id: ID }), SHAPE);
    expectCursorInvalid(encodeCursor({ createdAt: '', id: ID }), SHAPE);
    // A tier cursor (numeric key) presented to a created-at list.
    expectCursorInvalid(encodeCursor({ k: 5000, id: ID }), SHAPE);
    expectCursorInvalid('a'.repeat(513), SHAPE);
  });
});

describe('cursorPage', () => {
  const rows = [1, 2, 3, 4, 5].map((n) => ({ n, id: `id-${n}` }));
  const toItem = (row: { n: number }) => row.n;
  const cursorOf = (row: { n: number; id: string }) => ({ k: row.n, id: row.id });

  it('mints nextCursor from the last returned row when an extra row exists', () => {
    const page = cursorPage(rows.slice(0, 3), 2, toItem, cursorOf);
    expect(page.items).toEqual([1, 2]);
    expect(page.nextCursor).not.toBeNull();
    expect(decodeCursor(page.nextCursor as string, { k: 'number', id: 'string' })).toEqual({
      k: 2,
      id: 'id-2',
    });
  });

  it('answers nextCursor null on the last page, including an exact-fit page', () => {
    expect(cursorPage(rows.slice(0, 2), 2, toItem, cursorOf).nextCursor).toBeNull();
    expect(cursorPage([], 20, toItem, cursorOf)).toEqual({ items: [], nextCursor: null });
  });

  it('walks a list exactly once with no skips or duplicates', () => {
    const seen: number[] = [];
    let cursor: string | null = null;
    for (let guard = 0; guard < 10; guard++) {
      const after =
        cursor === null
          ? 0
          : (decodeCursor<{ k: number; id: string }>(cursor, { k: 'number', id: 'string' }).k ?? 0);
      const fetched = rows.filter((row) => row.n > after).slice(0, 3); // limit 2 + 1
      const page = cursorPage(fetched, 2, toItem, cursorOf);
      seen.push(...page.items);
      cursor = page.nextCursor;
      if (cursor === null) break;
    }
    expect(seen).toEqual([1, 2, 3, 4, 5]);
  });
});
