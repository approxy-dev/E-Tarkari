import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import { z } from '../registry.js';
import { AuditListQuerySchema, AuditListResponseSchema } from '../schemas/audit.schema.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the audit-browsing operations (T7.05). The
 * `x-roles` values duplicate the controllers' declarations;
 * `compareRoutes` checks the two agree. Both reads are
 * read-only: no operation creates, updates or deletes an
 * audit row.
 */

const storeIdParam = z.object({
  id: z.string().uuid().openapi({ description: 'The store id.' }),
});

const NOT_FOUND_RESPONSE = {
  description:
    '`NOT_FOUND`: no such store, or the caller has no relationship ' +
    'to it (existence is not confirmed).',
  content: { 'application/json': { schema: ErrorEnvelopeSchema } },
};

export function registerAuditPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: servedPath('admin/audit', ''),
    operationId: 'listAdminAudit',
    summary: 'Browse the audit trail (admin)',
    description:
      'Admin only. Keyset pages over `audit_logs`, newest first, ' +
      'filterable by `entityType`/`entityId`, `actorId`, `action` and ' +
      'a half-open `from`/`to` instant window. `action` and ' +
      '`entityType` are closed allowlists spanning the API catalog ' +
      '(`store.approve`, entity `store`) and the DB-trigger snapshots ' +
      '(`stores.update`, entity `stores`); an unknown value is a 422, ' +
      'never an empty page. Payloads cross as stored with known ' +
      'secret/PII keys redacted on read; the actor is a summary with ' +
      'the phone masked last-4, null for system rows.',
    tags: ['admin'],
    'x-roles': ['admin'],
    security: [{ bearerAuth: [] }],
    request: { query: AuditListQuerySchema },
    responses: {
      200: {
        description: 'One keyset page of audit rows, newest first.',
        content: { 'application/json': { schema: AuditListResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('stores', '{id}/audit'),
    operationId: 'listStoreAudit',
    summary: 'Browse a store’s audit trail',
    description:
      'The store’s owner and managers (and admins); plain staff ' +
      'answer 403, a caller with no relationship to the store ' +
      'answers 404. Only rows about the store’s own entities: the ' +
      'store itself (staff events included), its products, ' +
      'variants, inventory thresholds, stock batches, offers, ' +
      'orders and their payments, refunds, returns, reviews and ' +
      'assignments, and its settlements — judged by the entity ' +
      'row’s current ownership. Same filters, page shape and ' +
      'read-side redaction as the admin trail; filtering by a ' +
      'platform entity type (e.g. `settings`) answers an empty page.',
    tags: ['stores'],
    'x-roles': ['admin', 'store_owner', 'store_staff'],
    security: [{ bearerAuth: [] }],
    request: { params: storeIdParam, query: AuditListQuerySchema },
    responses: {
      200: {
        description: 'One keyset page of the store’s audit rows, newest first.',
        content: { 'application/json': { schema: AuditListResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
