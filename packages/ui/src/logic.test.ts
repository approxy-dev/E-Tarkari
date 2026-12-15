import { describe, expect, it } from 'vitest';
import { discountPercent, progressFraction, ratingStars, timelineStates } from './logic';

describe('discountPercent', () => {
  it('computes whole-percent deals', () => {
    expect(discountPercent(85, 110)).toBe(23);
    expect(discountPercent(40, 55)).toBe(27);
  });
  it('returns null when there is no deal', () => {
    expect(discountPercent(85, 85)).toBeNull();
    expect(discountPercent(90, 85)).toBeNull();
    expect(discountPercent(85, null)).toBeNull();
    expect(discountPercent(85, undefined)).toBeNull();
    expect(discountPercent(Number.NaN, 110)).toBeNull();
  });
});

describe('ratingStars', () => {
  it('fills full, half and empty stars', () => {
    expect(ratingStars(4.8)).toEqual([1, 1, 1, 1, 1]);
    expect(ratingStars(4.5)).toEqual([1, 1, 1, 1, 0.5]);
    expect(ratingStars(3.2)).toEqual([1, 1, 1, 0, 0]);
    expect(ratingStars(0)).toEqual([0, 0, 0, 0, 0]);
  });
  it('clamps out-of-range ratings', () => {
    expect(ratingStars(9)).toEqual([1, 1, 1, 1, 1]);
    expect(ratingStars(-2)).toEqual([0, 0, 0, 0, 0]);
    expect(ratingStars(Number.NaN)).toEqual([0, 0, 0, 0, 0]);
  });
});

describe('timelineStates', () => {
  it('marks done / now / todo around the current step', () => {
    expect(timelineStates(5, 3)).toEqual(['done', 'done', 'done', 'now', 'todo']);
    expect(timelineStates(5, 0)).toEqual(['now', 'todo', 'todo', 'todo', 'todo']);
  });
  it('past-the-end means delivered (all done)', () => {
    expect(timelineStates(3, 3)).toEqual(['done', 'done', 'done']);
    expect(timelineStates(0, 0)).toEqual([]);
  });
});

describe('progressFraction', () => {
  it('clamps to 0..1', () => {
    expect(progressFraction(0.89)).toBe(0.89);
    expect(progressFraction(2)).toBe(1);
    expect(progressFraction(-1)).toBe(0);
    expect(progressFraction(Number.NaN)).toBe(0);
  });
});
