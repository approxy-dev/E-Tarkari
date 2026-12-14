import { Injectable } from '@nestjs/common';
// Value imports: injected classes, decorator metadata (ADR 0002).
import { AUDIT_ACTIONS, AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError, Errors } from '../../common/errors/app-error.js';
import { clampLimit, cursorPage, type CursorPage } from '../../common/pagination/pagination.js';
import { DbService } from '../../db/db.service.js';
import type {
  CreateReviewBody,
  PublicReview,
  Review,
  ReviewListQuery,
} from '../../openapi/schemas/reviews.schema.js';
import { ReviewsRepository, type PublicReviewRow, type ReviewRow } from './reviews.repository.js';
import {
  decodeReviewsCursor,
  isUuidShape,
  maskCustomerName,
  normalizeComment,
} from './reviews.rules.js';

/**
 * Reviews (T5.08), recorded in `docs/phase5-notes.md` §8.
 *
 * The customer reviews a delivered order once; the 0011 trigger
 * maintains the store's and rider's public rating aggregates from
 * the reviews table, so this service never writes a rating column
 * and never recomputes an average — it inserts the minimal row in
 * one `withTx` transaction and reads the maintained result back.
 *
 * Decisions where the roadmap was silent:
 *
 *   1. **Judged here with params, guarded again in the DB.**
 *      Undelivered is 409 `INVALID_ORDER_STATE` naming the status,
 *      a second review 409 `REVIEW_ALREADY_EXISTS`, a rider rating
 *      with no rider a 422 field error (unreachable for delivered
 *      orders — `chk_rider_present` — but judged, not assumed);
 *      `guard_review` prose and the order unique map to the same
 *      codes as race backstops. Another customer's order, a
 *      missing id and a malformed id are the one 404.
 *   2. **The store list is public**, like discovery and the
 *      catalog: approved, live stores only, everything else the
 *      same 404, briefly cacheable, reviewer masked to first name
 *      + last initial. No optional-auth widening — an owner
 *      previewing a pending store's reviews gets the public 404.
 *   3. **No edit, delete or moderation.** The roadmap lists none
 *      and the table has no status/updated_at to carry them; a
 *      second POST is the 409 above, not an update. The trigger
 *      still maintains aggregates across owner-role edits/deletes
 *      so a future moderation task inherits correct numbers.
 *   4. **Audited** (`review.create`) although the roadmap said
 *      not required: the write moves public aggregates and the
 *      stores/riders DB audit triggers do not fire on rating
 *      columns, so this row is the actor record. Ratings and ids
 *      only, never the comment text.
 */

@Injectable()
export class ReviewsService {
  constructor(
    private readonly db: DbService,
    private readonly repo: ReviewsRepository,
    private readonly audit: AuditService,
  ) {}

  /**
   * `POST /me/orders/:id/review`: the caller's one review of a
   * delivered order (201), aggregates as maintained after it.
   */
  async create(
    caller: AuthenticatedUser,
    orderId: string,
    body: CreateReviewBody,
    context: { ip?: string | null } = {},
  ): Promise<Review> {
    this.requireCustomer(caller);
    if (!isUuidShape(orderId)) throw Errors.notFound('order');
    const comment = normalizeComment(body.comment);
    const riderRating = body.riderRating ?? null;
    const row = await this.db.withTx(
      caller.id,
      async (client) => {
        if (!(await this.repo.lockCustomer(client, caller.id))) throw Errors.unauthorized();
        const order = await this.repo.lockOrderForCustomer(client, orderId, caller.id);
        if (order === null) throw Errors.notFound('order');
        if (order.status !== 'delivered') {
          throw new AppError('INVALID_ORDER_STATE', {
            status: order.status,
            reason: 'order_not_delivered',
          });
        }
        if (order.has_review) throw new AppError('REVIEW_ALREADY_EXISTS');
        if (riderRating !== null && order.rider_id === null) {
          throw Errors.validation([{ field: 'riderRating', rule: 'order_had_no_rider' }]);
        }
        const reviewId = await this.repo.insertReview(client, {
          orderId,
          customerId: caller.id,
          storeRating: body.storeRating,
          riderRating,
          comment,
        });
        const detail = await this.repo.findReview(client, reviewId);
        if (detail === null) throw Errors.notFound('review');
        await this.audit.record(client, {
          actorUserId: caller.id,
          action: AUDIT_ACTIONS.reviewCreate,
          entityType: 'review',
          entityId: reviewId,
          data: {
            orderId,
            orderNumber: order.order_number,
            storeId: order.store_id,
            riderId: order.rider_id,
            storeRating: body.storeRating,
            riderRating,
            hasComment: comment !== null,
          },
          ip: context.ip ?? null,
        });
        return detail;
      },
      { retries: 2 },
    );
    return this.toReview(row);
  }

  /** `GET /me/reviews`: the caller's reviews, newest first. */
  async listMine(caller: AuthenticatedUser, query: ReviewListQuery): Promise<CursorPage<Review>> {
    this.requireCustomer(caller);
    const cursor = query.cursor === undefined ? null : decodeReviewsCursor(query.cursor);
    const limit = clampLimit(query.limit);
    const rows = await this.repo.listMine(caller.id, { cursor, fetchLimit: limit + 1 });
    return cursorPage(
      rows,
      limit,
      (row) => this.toReview(row),
      (row) => ({ t: row.created_at_cursor, id: row.id }),
    );
  }

  /**
   * `GET /stores/:id/reviews`: a public store's reviews, newest
   * first, reviewer masked. Non-public stores are the discovery
   * 404, malformed ids included.
   */
  async listPublic(storeId: string, query: ReviewListQuery): Promise<CursorPage<PublicReview>> {
    if (!isUuidShape(storeId)) throw Errors.notFound('store');
    const cursor = query.cursor === undefined ? null : decodeReviewsCursor(query.cursor);
    const limit = clampLimit(query.limit);
    if (!(await this.repo.isPublicStore(storeId))) throw Errors.notFound('store');
    const rows = await this.repo.listPublic(storeId, { cursor, fetchLimit: limit + 1 });
    return cursorPage(
      rows,
      limit,
      (row) => this.toPublicReview(row),
      (row) => ({ t: row.created_at_cursor, id: row.id }),
    );
  }

  private requireCustomer(caller: AuthenticatedUser): void {
    if (caller.role !== 'customer') throw Errors.forbidden();
  }

  /** Row to wire shape, field by field — never a spread of the row. */
  private toReview(row: ReviewRow): Review {
    return {
      id: row.id,
      orderId: row.order_id,
      orderNumber: row.order_number,
      storeId: row.store_id,
      storeNameEn: row.store_name_en,
      storeNameNe: row.store_name_ne,
      storeRating: row.store_rating,
      riderRating: row.rider_rating,
      comment: row.comment,
      storeRatingAvg: row.store_rating_avg,
      storeRatingCount: row.store_rating_count,
      riderRatingAvg: row.rider_rating_avg,
      riderRatingCount: row.rider_rating_count,
      createdAt: row.created_at.toISOString(),
    };
  }

  private toPublicReview(row: PublicReviewRow): PublicReview {
    return {
      id: row.id,
      storeRating: row.store_rating,
      comment: row.comment,
      customerDisplayName: maskCustomerName(row.customer_full_name, row.customer_deleted),
      createdAt: row.created_at.toISOString(),
    };
  }
}
