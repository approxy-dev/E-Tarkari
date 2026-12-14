import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import { z } from '../registry.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  CreateReviewBodySchema,
  MyReviewsResponseSchema,
  ReviewListQuerySchema,
  ReviewSchema,
  StoreReviewsResponseSchema,
} from '../schemas/reviews.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the review operations (T5.08): the customer's create
 * and list, and the public store list. The `x-roles` values
 * duplicate the controllers' `@Roles`/`@Public`; `compareRoutes`
 * checks the two agree at boot, and the role matrix allowlists
 * the one public operation explicitly.
 */

function errorResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: ErrorEnvelopeSchema } },
  };
}

function ok(description: string, schema: z.ZodType) {
  return { description, content: { 'application/json': { schema } } };
}

const orderIdParam = z.object({
  id: z.string().uuid().openapi({ description: 'The delivered order id.' }),
});
const storeIdParam = z.object({
  id: z.string().uuid().openapi({ description: 'The store id.' }),
});

export function registerReviewsPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'post',
    path: servedPath('me', 'orders/{id}/review'),
    operationId: 'createReview',
    summary: 'Review a delivered order',
    description:
      'Customer only, own delivered order only, once: `storeRating` ' +
      '(integer 1–5) is required, `riderRating` and `comment` ' +
      '(at most 1000 characters, shown publicly) are optional. The ' +
      'answer carries the store and rider rating aggregates as ' +
      'maintained after this review — averages are decimal strings ' +
      '(`"4.50"`), as on discovery. There is no edit or delete: a ' +
      'second review is 409 `REVIEW_ALREADY_EXISTS`. An undelivered ' +
      'order is 409 `INVALID_ORDER_STATE` naming its status. ' +
      'Cookie-authenticated callers must send the CSRF header.',
    tags: ['reviews'],
    'x-roles': ['customer'],
    security: [{ bearerAuth: [] }],
    request: {
      params: orderIdParam,
      body: { content: { 'application/json': { schema: CreateReviewBodySchema } } },
    },
    responses: {
      201: ok('The review, with the maintained rating aggregates.', ReviewSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: errorResponse(
        '`NOT_FOUND`: no such order for this customer (another ' +
          'customer’s order is the same answer).',
      ),
      409: errorResponse(
        '`INVALID_ORDER_STATE`: the order is not delivered (params ' +
          'carry `status`), or `REVIEW_ALREADY_EXISTS`: this order ' +
          'already carries its one review. Nothing changed.',
      ),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('me', 'reviews'),
    operationId: 'listMyReviews',
    summary: 'List my reviews (newest first)',
    description:
      'Customer only. Keyset pages newest first, each row with the ' +
      'store’s and rider’s current maintained aggregates.',
    tags: ['reviews'],
    'x-roles': ['customer'],
    security: [{ bearerAuth: [] }],
    request: { query: ReviewListQuerySchema },
    responses: {
      200: ok('One page of reviews, newest first.', MyReviewsResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('stores', '{id}/reviews'),
    operationId: 'listStoreReviews',
    summary: 'List a store’s public reviews (newest first)',
    description:
      'Public. Approved, live stores only; pending, suspended, ' +
      'closed, deleted and missing stores answer the same 404, ' +
      'with no management widening for the owner. Reviewers are ' +
      'masked to first name plus last initial — no customer id, ' +
      'order reference or rider rating crosses. Keyset pagination; ' +
      'briefly cacheable (`Cache-Control: public, max-age=30`).',
    tags: ['reviews'],
    'x-roles': ['public'],
    request: { params: storeIdParam, query: ReviewListQuerySchema },
    responses: {
      200: ok('One page of public reviews, newest first.', StoreReviewsResponseSchema),
      404: errorResponse(
        '`NOT_FOUND`: no public store with that id (pending, ' +
          'suspended, closed and deleted stores included).',
      ),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
