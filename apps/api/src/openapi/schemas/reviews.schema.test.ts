import { describe, expect, it } from 'vitest';
import {
  CreateReviewBodySchema,
  PublicReviewSchema,
  ReviewListQuerySchema,
  ReviewSchema,
} from './reviews.schema.js';

/**
 * Review wire shapes (T5.08): integer star bounds, the comment
 * cap, decimal-string aggregates, and the masked public item
 * carrying no identifier beyond the review's own id.
 */

const ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

describe('CreateReviewBodySchema', () => {
  it('accepts store-only and full reviews', () => {
    expect(CreateReviewBodySchema.parse({ storeRating: 5 })).toEqual({ storeRating: 5 });
    expect(
      CreateReviewBodySchema.parse({ storeRating: 4, riderRating: null, comment: ' fresh ' }),
    ).toEqual({ storeRating: 4, riderRating: null, comment: 'fresh' });
  });

  it('refuses missing/out-of-bounds/fractional ratings and unknown keys', () => {
    expect(() => CreateReviewBodySchema.parse({})).toThrow();
    expect(() => CreateReviewBodySchema.parse({ storeRating: 0 })).toThrow();
    expect(() => CreateReviewBodySchema.parse({ storeRating: 6 })).toThrow();
    expect(() => CreateReviewBodySchema.parse({ storeRating: 4.5 })).toThrow();
    expect(() => CreateReviewBodySchema.parse({ storeRating: '5' })).toThrow();
    expect(() => CreateReviewBodySchema.parse({ storeRating: 5, riderRating: 0 })).toThrow();
    expect(() => CreateReviewBodySchema.parse({ storeRating: 5, edit: true })).toThrow();
  });

  it('caps the comment at 1000 characters', () => {
    expect(
      CreateReviewBodySchema.parse({ storeRating: 5, comment: 'x'.repeat(1000) }).comment,
    ).toHaveLength(1000);
    expect(() =>
      CreateReviewBodySchema.parse({ storeRating: 5, comment: 'x'.repeat(1001) }),
    ).toThrow();
  });
});

describe('ReviewListQuerySchema', () => {
  it('accepts cursor/limit and refuses unknown keys', () => {
    expect(ReviewListQuerySchema.parse({})).toEqual({});
    expect(ReviewListQuerySchema.parse({ limit: '5' })).toEqual({ limit: 5 });
    expect(() => ReviewListQuerySchema.parse({ sort: 'oldest' })).toThrow();
  });
});

describe('review response shapes', () => {
  it('renders aggregates as decimal strings', () => {
    const review = ReviewSchema.parse({
      id: ID,
      orderId: ID,
      orderNumber: '100123',
      storeId: ID,
      storeNameEn: 'Fresh Pasal',
      storeNameNe: 'ताजा पसल',
      storeRating: 5,
      riderRating: 4,
      comment: null,
      storeRatingAvg: '4.50',
      storeRatingCount: 2,
      riderRatingAvg: '4.00',
      riderRatingCount: 1,
      createdAt: '2026-12-14T03:04:05.123Z',
    });
    expect(review.storeRatingAvg).toBe('4.50');
    expect(() => ReviewSchema.parse({ ...review, storeRatingAvg: 4.5 })).toThrow();
  });

  it('public item is masked and identifier-free', () => {
    const item = PublicReviewSchema.parse({
      id: ID,
      storeRating: 5,
      comment: 'fresh',
      customerDisplayName: 'Asha S.',
      createdAt: '2026-12-14T03:04:05.123Z',
    });
    expect(Object.keys(item).sort()).toEqual([
      'comment',
      'createdAt',
      'customerDisplayName',
      'id',
      'storeRating',
    ]);
  });
});
