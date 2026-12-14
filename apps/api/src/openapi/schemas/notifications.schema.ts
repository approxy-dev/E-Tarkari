import { registry, z } from '../registry.js';

/**
 * Notification inbox schemas (T7.07).
 *
 * The inbox is the caller's `in_app` rows only — push/SMS rows are
 * delivery copies of the same event, and listing them would show
 * every event two or three times. Each item carries the rendered
 * snapshot (`title`/`body`, in the language the recipient
 * preferred when the event happened) beside `templateKey` +
 * `params`, so a client whose user has since switched language
 * can re-render from its own dictionaries instead of showing the
 * stale-language snapshot. `data` is the deep-link id allowlist
 * from enqueue — ids only, never PII.
 */

export const NotificationsQuerySchema = registry.register(
  'NotificationsQuery',
  z
    .object({
      cursor: z
        .string()
        .min(1)
        .max(512)
        .optional()
        .openapi({
          description:
            'Opaque keyset cursor from a previous response’s `nextCursor`. ' +
            'Omit for the first page; never construct one.',
        }),
      limit: z.coerce.number().int().optional().openapi({
        description: 'Page size, default 20, clamped to 1–100.',
        example: 20,
      }),
      unread: z
        .enum(['true', 'false'])
        .transform((value) => value === 'true')
        .optional()
        .openapi({
          description:
            'When `true`, only unread notifications. Absent or `false` lists ' +
            'read and unread together, newest first.',
          example: 'true',
        }),
    })
    .strict()
    .openapi({
      description: 'Inbox list query: newest first, optionally unread only.',
      additionalProperties: false,
    }),
);
export type NotificationsQuery = z.infer<typeof NotificationsQuerySchema>;

const stringRecord = (description: string) =>
  z.record(z.string(), z.string()).openapi({ description });

export const NotificationItemSchema = registry.register(
  'NotificationItem',
  z
    .object({
      id: z.string().uuid(),
      type: z.string().describe('The template key naming the event, e.g. `orderDelivered`.'),
      title: z
        .string()
        .describe('Rendered title snapshot, in the recipient’s language at enqueue.'),
      body: z
        .string()
        .nullable()
        .describe('Rendered body snapshot, in the recipient’s language at enqueue.'),
      templateKey: z
        .string()
        .nullable()
        .describe('Template key for client-side re-render after a language switch.'),
      params: stringRecord(
        'Resolved template params for re-rendering; allowlisted values only ' +
          '(order numbers, amounts, names — never a phone, code or address).',
      ),
      data: stringRecord('Deep-link ids for the event (entity/order/store ids only).'),
      readAt: z
        .string()
        .datetime()
        .nullable()
        .describe('When the caller marked this read, or null while unread.'),
      createdAt: z.string().datetime().describe('When the event notified, ISO 8601.'),
    })
    .openapi({
      description: 'One inbox notification (an `in_app` row).',
      additionalProperties: false,
    }),
);
export type NotificationItem = z.infer<typeof NotificationItemSchema>;

export const NotificationsResponseSchema = registry.register(
  'NotificationsResponse',
  z
    .object({
      items: z.array(NotificationItemSchema),
      nextCursor: z
        .string()
        .nullable()
        .describe('Cursor for the next page, or null when the walk is finished.'),
    })
    .openapi({
      description: 'One keyset page of the caller’s inbox, newest first.',
      additionalProperties: false,
    }),
);
export type NotificationsResponse = z.infer<typeof NotificationsResponseSchema>;

export const UnreadCountResponseSchema = registry.register(
  'UnreadCountResponse',
  z
    .object({
      unreadCount: z
        .number()
        .int()
        .min(0)
        .describe('Exact count of the caller’s unread inbox notifications.'),
    })
    .openapi({
      description: 'The inbox badge count.',
      additionalProperties: false,
    }),
);
export type UnreadCountResponse = z.infer<typeof UnreadCountResponseSchema>;

export const MarkAllReadResponseSchema = registry.register(
  'MarkAllReadResponse',
  z
    .object({
      markedRead: z
        .number()
        .int()
        .min(0)
        .describe('How many unread notifications this call marked read.'),
    })
    .openapi({
      description: 'The read-all outcome; a repeat call answers 0.',
      additionalProperties: false,
    }),
);
export type MarkAllReadResponse = z.infer<typeof MarkAllReadResponseSchema>;
