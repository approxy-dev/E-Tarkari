import { USER_ROLES } from '@etarkari/shared/enums';
import {
  AUDIT_FILTER_ACTIONS,
  AUDIT_FILTER_ENTITY_TYPES,
} from '../../modules/audit/audit-browsing.rules.js';
import { registry, z } from '../registry.js';

/**
 * Audit-browsing schemas (T7.05): `GET /admin/audit` and
 * `GET /stores/:id/audit`, one read-only keyset list shape
 * over `audit_logs`, newest first.
 *
 * Decisions where the roadmap was silent (phase7-notes §5):
 *
 *   - **Filters are closed allowlists.** `action` and
 *     `entityType` are enums of the whole vocabulary — the API
 *     catalog plus the DB-trigger spellings (`stores.update`,
 *     entity `stores`) — so an unknown value is a 422, never
 *     an empty page that reads as "nothing happened".
 *   - **`from`/`to` are instants, half-open**: `from`
 *     inclusive, `to` exclusive, both optional, `from` before
 *     `to` or the pair is a 422. No span cap: the keyset page
 *     bounds the response, and an entity's history legitimately
 *     spans years.
 *   - **Payloads cross as stored, minus secrets.** `oldData` /
 *     `newData` are the stored JSONB (there is no metadata
 *     column) with read-side redaction of known secret/PII
 *     keys as defence in depth over the write-side redaction —
 *     historical pre-0017 trigger rows included. The stored
 *     `ip_address` never crosses.
 *   - **The actor is a summary, not a profile**: id, role,
 *     name, phone masked last-4; null for system rows (jobs,
 *     webhooks) whose actor is genuinely nobody.
 */

const cursorSchema = z
  .string()
  .min(1)
  .max(512)
  .optional()
  .openapi({
    description:
      'Opaque keyset cursor from a previous response’s `nextCursor`. ' +
      'Omit for the first page; never construct one.',
  });

const limitSchema = z.coerce.number().int().optional().openapi({
  description: 'Page size, default 20, clamped to 1–100.',
});

export const AuditListQuerySchema = registry.register(
  'AuditListQuery',
  z
    .object({
      entityType: z
        .enum(AUDIT_FILTER_ENTITY_TYPES)
        .optional()
        .openapi({
          description:
            'Only rows about this entity type. API-written rows use the ' +
            'singular (`store`, `order`); DB-trigger rows use the table ' +
            'name (`stores`, `product_variants`). An unknown type is a ' +
            '422, not an empty page.',
          example: 'store',
        }),
      entityId: z.string().uuid().optional().openapi({
        description: 'Only rows about this entity id (usually with `entityType`).',
      }),
      actorId: z.string().uuid().optional().openapi({
        description: 'Only rows this user acted in. System rows have no actor and never match.',
      }),
      action: z
        .enum(AUDIT_FILTER_ACTIONS)
        .optional()
        .openapi({
          description:
            'Only this action: an API catalog action (`store.approve`, ' +
            '`settings.update`) or a DB-trigger snapshot action ' +
            '(`stores.update`). An unknown action is a 422, not an ' +
            'empty page.',
          example: 'store.approve',
        }),
      from: z.string().datetime({ offset: true }).optional().openapi({
        description: 'Only rows at or after this instant (ISO 8601). Inclusive.',
        example: '2026-12-01T00:00:00Z',
      }),
      to: z
        .string()
        .datetime({ offset: true })
        .optional()
        .openapi({
          description:
            'Only rows before this instant (ISO 8601). Exclusive, so ' +
            '`from`/`to` tile adjacent windows without overlap.',
          example: '2026-12-08T00:00:00Z',
        }),
      cursor: cursorSchema,
      limit: limitSchema,
    })
    .strict()
    .superRefine((query, ctx) => {
      if (query.from === undefined || query.to === undefined) return;
      if (Date.parse(query.from) >= Date.parse(query.to)) {
        ctx.addIssue({
          code: 'custom',
          path: ['from'],
          message: '`from` must be before `to`',
          params: { rule: 'audit_range_inverted' },
        });
      }
    })
    .openapi({
      description:
        'Audit-browsing filters. All optional and combinable; the page ' +
        'is newest first either way.',
    }),
);
export type AuditListQuery = z.infer<typeof AuditListQuerySchema>;

export const AuditActorSchema = registry.register(
  'AuditActor',
  z
    .object({
      id: z.string().uuid(),
      role: z.enum(USER_ROLES),
      fullName: z
        .string()
        .describe('The actor’s current name (`Deleted user` after anonymisation).'),
      phoneMasked: z
        .string()
        .describe('Masked to the last four digits, e.g. `+977******4567`. Never the full number.'),
    })
    .openapi({
      description: 'Who acted, as a summary. The full profile is the admin user detail.',
      additionalProperties: false,
    }),
);
export type AuditActor = z.infer<typeof AuditActorSchema>;

const auditDataSchema = (description: string) =>
  z.record(z.string(), z.unknown()).nullable().openapi({ description });

export const AuditEntrySchema = registry.register(
  'AuditEntry',
  z
    .object({
      id: z
        .string()
        .describe('The audit row id (a BIGINT, carried as a string so it stays exact).'),
      action: z
        .string()
        .describe('Catalog action (`store.approve`) or trigger snapshot (`stores.update`).'),
      entityType: z.string().describe('What the row is about (`store`, or trigger `stores`).'),
      entityId: z
        .string()
        .uuid()
        .nullable()
        .describe('The entity’s id; null where the entity has none (settings snapshots).'),
      actor: AuditActorSchema.nullable().describe(
        'Who acted; null for system rows (scheduled jobs, provider webhooks).',
      ),
      oldData: auditDataSchema(
        'State before the event, as stored, with known secret/PII keys ' +
          'replaced by `[redacted]` on read. Null when nothing was stored.',
      ),
      newData: auditDataSchema(
        'State after / decision facts, as stored, redacted like `oldData`. ' +
          'Null when nothing was stored.',
      ),
      createdAt: z.string().datetime().describe('When the row was written, ISO 8601 UTC.'),
    })
    .openapi({
      description:
        'One append-only audit row. Read-only: no endpoint creates, ' + 'updates or deletes these.',
      additionalProperties: false,
    }),
);
export type AuditEntry = z.infer<typeof AuditEntrySchema>;

export const AuditListResponseSchema = registry.register(
  'AuditListResponse',
  z
    .object({
      items: z.array(AuditEntrySchema),
      nextCursor: z
        .string()
        .nullable()
        .describe('Cursor for the next page, or null when the walk is finished.'),
    })
    .openapi({
      description:
        'One keyset page of audit rows, newest first (`createdAt`, then ' +
        '`id`, both descending). No total: counting an append-only table ' +
        'per request is the cost keyset pagination exists to avoid.',
      additionalProperties: false,
    }),
);
export type AuditListResponse = z.infer<typeof AuditListResponseSchema>;
