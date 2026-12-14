import { Injectable } from '@nestjs/common';
import { DbService, type Row, type TxClient } from '../../db/db.service.js';
import type { ReviewsCursor } from './reviews.rules.js';

/**
 * The `reviews` statements T5.08 needs.
 *
 * `reviews` carries no store/rider columns: every read joins
 * `orders` for the store, rider and order number, and the
 * aggregates come from the maintained `stores`/`riders` columns
 * (0011 trigger) — never recomputed in TypeScript. The public
 * list selects the reviewer's name and deleted flag only, so the
 * mask in the service is the second line of defence, not the
 * first: phone and email are not in the row to leak.
 *
 * Creation serialises on the customer row, then the order row
 * (the returns/payment lock order), so the delivered/existing
 * judgement and the insert are one atomic decision; the
 * UNIQUE(order_id) and `guard_review` remain the backstops for
 * writers outside that lock.
 */

/** One review as its author reads it, aggregates current. */
export interface ReviewRow extends Row {
  id: string;
  order_id: string;
  order_number: string;
  store_id: string;
  store_name_en: string;
  store_name_ne: string;
  store_rating: number | null;
  rider_rating: number | null;
  comment: string | null;
  store_rating_avg: string;
  store_rating_count: number;
  rider_rating_avg: string | null;
  rider_rating_count: number | null;
  created_at: Date;
  /** `created_at` with microseconds, for the keyset cursor. */
  created_at_cursor: string;
}

/** One public store-review row, before the name mask. */
export interface PublicReviewRow extends Row {
  id: string;
  store_rating: number;
  comment: string | null;
  customer_full_name: string;
  customer_deleted: boolean;
  created_at: Date;
  created_at_cursor: string;
}

/** The order as creation judges it, under its row lock. */
export interface ReviewableOrderRow extends Row {
  id: string;
  order_number: string;
  store_id: string;
  rider_id: string | null;
  status: string;
  has_review: boolean;
}

const REVIEW_SELECT = `
  SELECT r.id, r.order_id, o.order_number::text AS order_number,
         o.store_id, s.name_en AS store_name_en, s.name_ne AS store_name_ne,
         r.store_rating, r.rider_rating, r.comment,
         s.rating_avg::text AS store_rating_avg, s.rating_count AS store_rating_count,
         rd.rating_avg::text AS rider_rating_avg, rd.rating_count AS rider_rating_count,
         r.created_at,
         to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
           AS created_at_cursor
    FROM reviews r
    JOIN orders o ON o.id = r.order_id
    JOIN stores s ON s.id = o.store_id
    LEFT JOIN riders rd ON rd.id = o.rider_id`;

@Injectable()
export class ReviewsRepository {
  constructor(private readonly db: DbService) {}

  /**
   * Locks the caller's user row for the transaction, if it is
   * still a live customer. False when the account was deleted
   * after the token was issued — the caller answers 401.
   */
  async lockCustomer(client: TxClient, userId: string): Promise<boolean> {
    const { rows } = await client.query<{ id: string }>(
      `SELECT id FROM users
        WHERE id = $1 AND deleted_at IS NULL AND role = 'customer'
        FOR UPDATE`,
      [userId],
    );
    return rows.length === 1;
  }

  /**
   * The caller's order, locked, with whether it already carries
   * its review. Scoped by `customer_id` in the statement, so
   * another customer's order is the same null as a missing one.
   */
  async lockOrderForCustomer(
    client: TxClient,
    orderId: string,
    customerId: string,
  ): Promise<ReviewableOrderRow | null> {
    const { rows } = await client.query<ReviewableOrderRow>(
      `SELECT o.id, o.order_number::text AS order_number, o.store_id,
              o.rider_id, o.status,
              EXISTS (SELECT 1 FROM reviews r WHERE r.order_id = o.id) AS has_review
         FROM orders o
        WHERE o.id = $1 AND o.customer_id = $2
        FOR UPDATE OF o`,
      [orderId, customerId],
    );
    return rows[0] ?? null;
  }

  /**
   * Inserts the review; the 0011 trigger maintains both rating
   * aggregates in this transaction. A racing writer outside the
   * order lock lands on UNIQUE(order_id), which the error mapper
   * answers as the same 409 the service pre-checks.
   */
  async insertReview(
    client: TxClient,
    input: {
      orderId: string;
      customerId: string;
      storeRating: number;
      riderRating: number | null;
      comment: string | null;
    },
  ): Promise<string> {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO reviews (order_id, customer_id, store_rating, rider_rating, comment)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [input.orderId, input.customerId, input.storeRating, input.riderRating, input.comment],
    );
    return rows[0]!.id;
  }

  /** The review as its author reads it, inside the write transaction. */
  async findReview(client: TxClient, reviewId: string): Promise<ReviewRow | null> {
    const { rows } = await client.query<ReviewRow>(`${REVIEW_SELECT} WHERE r.id = $1`, [reviewId]);
    return rows[0] ?? null;
  }

  /** One keyset page of the caller's reviews, newest first. */
  async listMine(
    customerId: string,
    options: { cursor: ReviewsCursor | null; fetchLimit: number },
  ): Promise<ReviewRow[]> {
    return this.db.query<ReviewRow>(
      `${REVIEW_SELECT}
        WHERE r.customer_id = $1
          AND ($2::timestamptz IS NULL
               OR (r.created_at, r.id) < ($2::timestamptz, $3::uuid))
        ORDER BY r.created_at DESC, r.id DESC
        LIMIT $4`,
      [customerId, options.cursor?.t ?? null, options.cursor?.id ?? null, options.fetchLimit],
    );
  }

  /**
   * Whether the store is public — approved and not deleted, the
   * discovery definition. Pending/suspended/closed/deleted and
   * missing stores are the one 404 on the public list.
   */
  async isPublicStore(storeId: string): Promise<boolean> {
    const rows = await this.db.query<{ found: number }>(
      `SELECT 1 AS found FROM stores
        WHERE id = $1 AND status = 'approved' AND deleted_at IS NULL`,
      [storeId],
    );
    return rows.length === 1;
  }

  /**
   * One keyset page of a public store's reviews, newest first.
   * Only reviews that rated the store render (a rider-only legacy
   * row is not a store review); the store predicate is repeated
   * in the statement, so a store suspended between the existence
   * check and this read answers an empty page, never its reviews.
   */
  async listPublic(
    storeId: string,
    options: { cursor: ReviewsCursor | null; fetchLimit: number },
  ): Promise<PublicReviewRow[]> {
    return this.db.query<PublicReviewRow>(
      `SELECT r.id, r.store_rating, r.comment,
              u.full_name AS customer_full_name,
              (u.deleted_at IS NOT NULL) AS customer_deleted,
              r.created_at,
              to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
                AS created_at_cursor
         FROM reviews r
         JOIN orders o ON o.id = r.order_id
         JOIN stores s ON s.id = o.store_id
         JOIN users u ON u.id = r.customer_id
        WHERE o.store_id = $1
          AND r.store_rating IS NOT NULL
          AND s.status = 'approved' AND s.deleted_at IS NULL
          AND ($2::timestamptz IS NULL
               OR (r.created_at, r.id) < ($2::timestamptz, $3::uuid))
        ORDER BY r.created_at DESC, r.id DESC
        LIMIT $4`,
      [storeId, options.cursor?.t ?? null, options.cursor?.id ?? null, options.fetchLimit],
    );
  }
}
