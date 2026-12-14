import { describe, expect, it, vi } from 'vitest';
import type { AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError } from '../../common/errors/app-error.js';
import { decodeCursor } from '../../common/pagination/pagination.js';
import type { DbService, TxClient } from '../../db/db.service.js';
import type {
  PublicReviewRow,
  ReviewableOrderRow,
  ReviewRow,
  ReviewsRepository,
} from './reviews.repository.js';
import { ReviewsService } from './reviews.service.js';

/**
 * Review decisions against fakes (T5.08): lock-then-judge ordering,
 * the delivered/existing/rider refusals with their codes, the
 * ownership 404, the audit row without comment text, and the
 * public mask. The e2e suite proves the same against real
 * PostgreSQL (aggregates included); this file proves the service
 * asks in the right order.
 */

const CUSTOMER: AuthenticatedUser = {
  id: '11111111-1111-4111-8111-111111111111',
  role: 'customer',
  sessionId: 'family-1',
};
const RIDER: AuthenticatedUser = { ...CUSTOMER, role: 'rider' };
const ORDER_ID = '22222222-2222-4222-8222-222222222222';
const STORE_ID = '33333333-3333-4333-8333-333333333333';
const RIDER_ID = '44444444-4444-4444-8444-444444444444';
const REVIEW_ID = '55555555-5555-4555-8555-555555555555';

function orderRow(overrides: Partial<ReviewableOrderRow> = {}): ReviewableOrderRow {
  return {
    id: ORDER_ID,
    order_number: '100123',
    store_id: STORE_ID,
    rider_id: RIDER_ID,
    status: 'delivered',
    has_review: false,
    ...overrides,
  };
}

function reviewRow(overrides: Partial<ReviewRow> = {}): ReviewRow {
  return {
    id: REVIEW_ID,
    order_id: ORDER_ID,
    order_number: '100123',
    store_id: STORE_ID,
    store_name_en: 'Fresh Pasal',
    store_name_ne: 'ताजा पसल',
    store_rating: 5,
    rider_rating: 4,
    comment: 'fresh',
    store_rating_avg: '4.50',
    store_rating_count: 2,
    rider_rating_avg: '4.00',
    rider_rating_count: 1,
    created_at: new Date('2026-12-14T03:04:05.123Z'),
    created_at_cursor: '2026-12-14T03:04:05.123456Z',
    ...overrides,
  };
}

function publicRow(overrides: Partial<PublicReviewRow> = {}): PublicReviewRow {
  return {
    id: REVIEW_ID,
    store_rating: 5,
    comment: 'fresh',
    customer_full_name: 'Asha Sharma',
    customer_deleted: false,
    created_at: new Date('2026-12-14T03:04:05.123Z'),
    created_at_cursor: '2026-12-14T03:04:05.123456Z',
    ...overrides,
  };
}

interface Fakes {
  service: ReviewsService;
  order: string[];
  insertReview: ReturnType<typeof vi.fn>;
  auditRecord: ReturnType<typeof vi.fn>;
}

function build(
  options: {
    locked?: boolean;
    order?: ReviewableOrderRow | null;
    mine?: ReviewRow[];
    publicStore?: boolean;
    publicRows?: PublicReviewRow[];
  } = {},
): Fakes {
  const order: string[] = [];
  const stubClient = { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as TxClient;
  const db = {
    withTx: async <T>(_actor: string | null, fn: (client: TxClient) => Promise<T>): Promise<T> =>
      fn(stubClient),
  } as unknown as DbService;
  const insertReview = vi.fn(async () => {
    order.push('insert');
    return REVIEW_ID;
  });
  const repo = {
    lockCustomer: async () => {
      order.push('lockCustomer');
      return options.locked ?? true;
    },
    lockOrderForCustomer: async () => {
      order.push('lockOrder');
      return options.order === undefined ? orderRow() : options.order;
    },
    insertReview,
    findReview: async () => reviewRow(),
    listMine: async () => options.mine ?? [],
    isPublicStore: async () => options.publicStore ?? true,
    listPublic: async () => options.publicRows ?? [],
  } as unknown as ReviewsRepository;
  const auditRecord = vi.fn(async () => {
    order.push('audit');
    return true;
  });
  const audit = { record: auditRecord } as unknown as AuditService;
  return { service: new ReviewsService(db, repo, audit), order, insertReview, auditRecord };
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return (error as AppError).code;
  }
  throw new Error('expected a refusal');
}

describe('ReviewsService.create', () => {
  it('locks customer then order, inserts, audits without comment text', async () => {
    const { service, order, insertReview, auditRecord } = build();
    const review = await service.create(CUSTOMER, ORDER_ID, {
      storeRating: 5,
      riderRating: 4,
      comment: '  fresh  ',
    });
    expect(order).toEqual(['lockCustomer', 'lockOrder', 'insert', 'audit']);
    expect(insertReview).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ storeRating: 5, riderRating: 4, comment: 'fresh' }),
    );
    expect(review).toMatchObject({ id: REVIEW_ID, storeRatingAvg: '4.50', storeRatingCount: 2 });
    const event = auditRecord.mock.calls[0][1] as { action: string; data: object };
    expect(event.action).toBe('review.create');
    expect(event.data).toMatchObject({ storeRating: 5, riderRating: 4, hasComment: true });
    expect(JSON.stringify(event.data)).not.toContain('fresh');
  });

  it('blank comment and omitted rider rating store as nulls', async () => {
    const { service, insertReview } = build();
    await service.create(CUSTOMER, ORDER_ID, { storeRating: 3, comment: '   ' });
    expect(insertReview).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ riderRating: null, comment: null }),
    );
  });

  it('foreign/missing/malformed order is the one 404; wrong role 403', async () => {
    const { service } = build({ order: null });
    expect(await codeOf(service.create(CUSTOMER, ORDER_ID, { storeRating: 5 }))).toBe('NOT_FOUND');
    expect(await codeOf(service.create(CUSTOMER, 'nope', { storeRating: 5 }))).toBe('NOT_FOUND');
    expect(await codeOf(service.create(RIDER, ORDER_ID, { storeRating: 5 }))).toBe('FORBIDDEN');
  });

  it('undelivered is INVALID_ORDER_STATE naming the status, before existing check', async () => {
    const { service, insertReview } = build({
      order: orderRow({ status: 'picked_up', has_review: true }),
    });
    const error = await service
      .create(CUSTOMER, ORDER_ID, { storeRating: 5 })
      .catch((e: AppError) => e);
    expect(error.code).toBe('INVALID_ORDER_STATE');
    expect(error.params).toMatchObject({ status: 'picked_up' });
    expect(insertReview).not.toHaveBeenCalled();
  });

  it('second review is REVIEW_ALREADY_EXISTS', async () => {
    const { service } = build({ order: orderRow({ has_review: true }) });
    expect(await codeOf(service.create(CUSTOMER, ORDER_ID, { storeRating: 5 }))).toBe(
      'REVIEW_ALREADY_EXISTS',
    );
  });

  it('rider rating with no rider is a field error', async () => {
    const { service } = build({ order: orderRow({ rider_id: null }) });
    expect(
      await codeOf(service.create(CUSTOMER, ORDER_ID, { storeRating: 5, riderRating: 4 })),
    ).toBe('VALIDATION_ERROR');
  });

  it('deleted customer account is 401', async () => {
    const { service } = build({ locked: false });
    expect(await codeOf(service.create(CUSTOMER, ORDER_ID, { storeRating: 5 }))).toBe(
      'UNAUTHORIZED',
    );
  });
});

describe('ReviewsService lists', () => {
  it('mine paginates with a microsecond cursor', async () => {
    const rows = [
      reviewRow(),
      reviewRow({ id: '66666666-6666-4666-8666-666666666666' }),
      reviewRow({ id: '77777777-7777-4777-8777-777777777777' }),
    ];
    const { service } = build({ mine: rows });
    const page = await service.listMine(CUSTOMER, { limit: 2 });
    expect(page.items).toHaveLength(2);
    expect(page.nextCursor).not.toBeNull();
    expect(decodeCursor(page.nextCursor as string, { t: 'string', id: 'string' })).toEqual({
      t: '2026-12-14T03:04:05.123456Z',
      id: '66666666-6666-4666-8666-666666666666',
    });
  });

  it('public list masks the reviewer and hides deleted names', async () => {
    const { service } = build({
      publicRows: [publicRow(), publicRow({ customer_deleted: true })],
    });
    const page = await service.listPublic(STORE_ID, {});
    expect(page.items.map((item) => item.customerDisplayName)).toEqual(['Asha S.', 'Customer']);
    expect(Object.keys(page.items[0]).sort()).toEqual([
      'comment',
      'createdAt',
      'customerDisplayName',
      'id',
      'storeRating',
    ]);
  });

  it('non-public or malformed store is 404', async () => {
    const { service } = build({ publicStore: false });
    expect(await codeOf(service.listPublic(STORE_ID, {}))).toBe('NOT_FOUND');
    expect(await codeOf(service.listPublic('nope', {}))).toBe('NOT_FOUND');
  });
});
