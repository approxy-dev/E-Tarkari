import {
  ORDER_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  PRODUCT_UNITS,
  REFUND_STATUSES,
} from '@etarkari/shared/enums';
import { QUANTITY_STRING } from '../../modules/products/variant-rules.js';
import { registry, z } from '../registry.js';
import { CheckoutQuoteItemSchema } from './checkout.schema.js';

/**
 * Order-placement schemas (T4.07): `POST /me/orders`, the write the
 * checkout quote (T4.05) estimates.
 *
 * Decisions where the roadmap was silent, recorded in
 * `docs/phase4-notes.md` §7:
 *
 *   - **The same selection the quote accepts, minus coordinates.**
 *     One store, exactly one of `cartId` / `items`, a saved
 *     `addressId` (placement snapshots it, so raw coordinates have
 *     no recipient to snapshot), optional `offerCode` and
 *     `scheduledFor`. A verdict-free quote at the same prices
 *     totals exactly what placement derives.
 *   - **`Idempotency-Key` is a required header**, not a body field:
 *     8–100 characters of `[A-Za-z0-9._~-]`, scoped to the
 *     customer. The first placement answers 201; a replay with the
 *     same key and the same order answers 200 with the original
 *     order; the same key with a different order is 409
 *     `IDEMPOTENCY_CONFLICT`.
 *   - **The delivery code is returned once.** Only its HMAC is
 *     stored, so a replay answers `deliveryCode: null` — the code
 *     cannot be re-derived from the hash.
 *   - **`cod` and `wallet` place; `esewa` / `khalti` are 501**
 *     `NOT_IMPLEMENTED` until the provider adapters go live (T11.05) — never a
 *     fake success. COD additionally honours the `cod_enabled`
 *     platform setting (422 `PAYMENT_METHOD_UNAVAILABLE`).
 */

export const PlaceOrderRequestSchema = registry.register(
  'PlaceOrderRequest',
  z
    .object({
      storeId: z.string().uuid().openapi({ description: 'The store being ordered from.' }),
      cartId: z
        .string()
        .uuid()
        .optional()
        .openapi({
          description:
            'The caller’s active cart at this store; it becomes ' +
            '`converted` when the order places. Exactly one of ' +
            '`cartId` and `items`.',
        }),
      items: z
        .array(CheckoutQuoteItemSchema)
        .min(1)
        .max(100)
        .optional()
        .openapi({
          description:
            'Lines selected directly, 1–100 (the cart line cap), each ' +
            'variant once. Exactly one of `cartId` and `items`.',
        }),
      addressId: z
        .string()
        .uuid()
        .openapi({
          description:
            'A saved address of the caller’s to deliver to. The order ' +
            'snapshots recipient, text and pin, so later address edits ' +
            'do not move a placed order. Another customer’s address is ' +
            'the same 404 as a missing one.',
        }),
      offerCode: z
        .string()
        .trim()
        .min(1)
        .max(40)
        .optional()
        .openapi({
          description:
            'A coupon code to apply (case-insensitive). With a code, ' +
            'that offer applies or placement refuses with its code — ' +
            'no silent fallback. Without one, the best eligible ' +
            'auto-applied offer (a sale with no code) applies.',
          example: 'FEST50',
        }),
      paymentMethod: z.enum(PAYMENT_METHODS).openapi({
        description:
          '`cod` (cash at the door, subject to the `cod_enabled` ' +
          'platform setting) and `wallet` (debited from the wallet ' +
          'ledger in the placement transaction) place now; `esewa` ' +
          'and `khalti` answer 501 `NOT_IMPLEMENTED` until their ' +
          'provider adapters go live (T11.05).',
        example: 'cod',
      }),
      scheduledFor: z
        .string()
        .datetime({ offset: true })
        .optional()
        .openapi({
          description:
            'When delivery is wanted, ISO 8601 with offset: at least ' +
            '30 minutes ahead and at most 7 days out. Store-open is ' +
            'judged at that time (the store’s hours in its timezone); ' +
            'prices, stock and offers are judged at placement.',
        }),
      deliveryInstructions: z.string().trim().max(500).optional().openapi({
        description: 'Free-text instructions for the rider, at most 500 characters.',
        example: 'Ring the bell twice; gate code is with the guard.',
      }),
    })
    .strict()
    .superRefine((body, ctx) => {
      if ((body.cartId === undefined) === (body.items === undefined)) {
        ctx.addIssue({
          code: 'custom',
          path: [],
          params: {
            rule: body.cartId === undefined ? 'cart_or_items_required' : 'cart_and_items_conflict',
          },
        });
      }
      if (body.items !== undefined) {
        const seen = new Set<string>();
        for (const item of body.items) {
          if (seen.has(item.variantId)) {
            ctx.addIssue({
              code: 'custom',
              path: ['items'],
              params: { rule: 'duplicate_variant' },
            });
            break;
          }
          seen.add(item.variantId);
        }
      }
    })
    .openapi({
      description:
        'An order-placement request: one store, one selection (cart ' +
        'or items), one saved address, one payment method. Send with ' +
        'a required `Idempotency-Key` header.',
      additionalProperties: false,
    }),
);
export type PlaceOrderRequest = z.infer<typeof PlaceOrderRequestSchema>;

/** One placed line, from the `order_items` snapshot the DB filled. */
export const PlacedOrderItemSchema = registry.register(
  'PlacedOrderItem',
  z
    .object({
      variantId: z.string().uuid(),
      productNameEn: z.string(),
      productNameNe: z.string(),
      variantNameEn: z.string(),
      variantNameNe: z.string(),
      unit: z.enum(PRODUCT_UNITS).describe('What one sold unit of this variant is.'),
      quantity: z.string().describe('Ordered quantity in sold units, decimal string (3dp).'),
      unitPrice: z.string().describe('Price at placement, NPR decimal string.'),
      lineTotal: z.string().describe('Unit price × quantity, rounded half-up, NPR decimal string.'),
    })
    .openapi({
      description: 'One placed order line at its placement snapshot.',
      additionalProperties: false,
    }),
);
export type PlacedOrderItem = z.infer<typeof PlacedOrderItemSchema>;

export const PlaceOrderResponseSchema = registry.register(
  'PlaceOrderResponse',
  z
    .object({
      id: z.string().uuid(),
      orderNumber: z
        .string()
        .describe('The human order number (`order_number_seq`), as a decimal string.'),
      storeId: z.string().uuid(),
      status: z.enum(ORDER_STATUSES).describe('`pending` at placement.'),
      paymentMethod: z.enum(PAYMENT_METHODS),
      paymentStatus: z
        .enum(PAYMENT_STATUSES)
        .describe('`pending` for COD (cash at the door); `paid` for a wallet order.'),
      subtotal: z.string().describe('Sum of the rounded line totals, NPR decimal string.'),
      discount: z.string().describe('Goods discount from the applied offer, NPR decimal string.'),
      deliveryFee: z.string().describe('Delivery fee the DB derived, NPR decimal string.'),
      deliveryDiscount: z
        .string()
        .describe(
          'Delivery fee waived — by an applied free-delivery offer or ' +
            'the store’s free-delivery threshold — NPR decimal string.',
        ),
      taxTotal: z.string().describe('Always `"0.00"` in the pilot (no tax config source).'),
      packagingFee: z
        .string()
        .describe('Always `"0.00"` in the pilot (no packaging config source).'),
      total: z
        .string()
        .describe(
          '`subtotal - discount + deliveryFee - deliveryDiscount`, NPR ' +
            'decimal string — the DB-derived total, equal to a ' +
            'verdict-free quote at the same prices.',
        ),
      offerId: z
        .string()
        .uuid()
        .nullable()
        .describe('The applied offer (coupon or auto-applied sale), or null.'),
      deliveryCode: z
        .string()
        .nullable()
        .describe(
          'The 4-digit handover code, returned once on the 201. Only ' +
            'its HMAC is stored, so an idempotent replay answers null.',
        ),
      items: z.array(PlacedOrderItemSchema).describe('Lines in cart/input order.'),
      placedAt: z.string().describe('When the order was placed, ISO 8601 UTC.'),
      scheduledFor: z
        .string()
        .nullable()
        .describe('The scheduled delivery time, ISO 8601 UTC, or null for as-soon-as-possible.'),
    })
    .openapi({
      description:
        'The placed order summary. 201 on first placement; 200 with ' +
        'the same body (but `deliveryCode: null`) on an idempotent replay.',
      additionalProperties: false,
    }),
);
export type PlaceOrderResponse = z.infer<typeof PlaceOrderResponseSchema>;

/**
 * Customer order reads + cancel schemas (T4.08), recorded in
 * `docs/phase4-notes.md` §8. The list is a summary card per order;
 * the detail is the whole snapshot record. **No delivery code on
 * either read**: only its HMAC is stored (T4.07), so it cannot be
 * redisplayed, and regenerating it on a read would invalidate the
 * copy the placement response handed the client — the client
 * stores the code from the 201. This deliberately deviates from
 * the roadmap's "delivery code only while undelivered" line.
 */

export const OrdersQuerySchema = registry.register(
  'OrdersQuery',
  z
    .object({
      status: z
        .enum(ORDER_STATUSES)
        .optional()
        .openapi({
          description:
            'Only orders in this status. Omit for every status; ' +
            'clients group active vs past orders themselves.',
          example: 'pending',
        }),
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
    })
    .strict()
    .openapi({
      description: 'Order list query: newest placed first, optionally one status.',
      additionalProperties: false,
    }),
);
export type OrdersQuery = z.infer<typeof OrdersQuerySchema>;

/** The selling store as order cards and detail render it (live names/slug). */
export const OrderStoreSummarySchema = registry.register(
  'OrderStoreSummary',
  z
    .object({
      id: z.string().uuid(),
      slug: z.string().describe('The store’s public slug, for linking to it.'),
      nameEn: z.string(),
      nameNe: z.string(),
      logoUrl: z.string().nullable().describe('Public URL of the store logo, when set.'),
      phone: z.string().describe('The store’s contact phone.'),
    })
    .openapi({
      description:
        'The store an order was placed at. Names, slug, logo and phone are ' +
        'the store’s current values — orders snapshot the delivery address ' +
        'and the lines, not the storefront.',
      additionalProperties: false,
    }),
);
export type OrderStoreSummary = z.infer<typeof OrderStoreSummarySchema>;

/** One order as the list renders it: enough for a card, no lines. */
export const OrderSummarySchema = registry.register(
  'OrderSummary',
  z
    .object({
      id: z.string().uuid(),
      orderNumber: z.string().describe('The human order number, as a decimal string.'),
      store: OrderStoreSummarySchema,
      status: z.enum(ORDER_STATUSES),
      paymentMethod: z.enum(PAYMENT_METHODS),
      paymentStatus: z.enum(PAYMENT_STATUSES),
      total: z.string().describe('Current order total, NPR decimal string.'),
      itemCount: z.number().int().describe('Snapshot lines on the order.'),
      placedAt: z.string().describe('When the order was placed, ISO 8601 UTC.'),
      scheduledFor: z
        .string()
        .nullable()
        .describe('The scheduled delivery time, ISO 8601 UTC, or null.'),
    })
    .openapi({
      description: 'One of the caller’s orders as a list card.',
      additionalProperties: false,
    }),
);
export type OrderSummary = z.infer<typeof OrderSummarySchema>;

export const OrdersResponseSchema = registry.register(
  'OrdersResponse',
  z
    .object({
      items: z.array(OrderSummarySchema),
      nextCursor: z
        .string()
        .nullable()
        .describe('Cursor for the next page, or null when the walk is finished.'),
    })
    .openapi({
      description: 'One keyset page of the caller’s orders, newest placed first.',
      additionalProperties: false,
    }),
);
export type OrdersResponse = z.infer<typeof OrdersResponseSchema>;

/** One snapshot line on the detail, including what was actually packed. */
export const OrderDetailItemSchema = registry.register(
  'OrderDetailItem',
  z
    .object({
      id: z.string().uuid().describe('The `order_items` row id (returns address lines by it).'),
      variantId: z.string().uuid(),
      productNameEn: z.string(),
      productNameNe: z.string(),
      variantNameEn: z.string(),
      variantNameNe: z.string(),
      unit: z.enum(PRODUCT_UNITS).describe('What one sold unit of this variant is.'),
      quantity: z.string().describe('Ordered quantity in sold units, decimal string (3dp).'),
      quantityFulfilled: z
        .string()
        .nullable()
        .describe(
          'Actually weighed/packed quantity once the store packs the order, ' +
            'decimal string; null until then. `lineTotal` follows it.',
        ),
      unitPrice: z.string().describe('Price at placement, NPR decimal string.'),
      discountAmount: z.string().describe('Line-level sale discount snapshot, NPR decimal string.'),
      lineTotal: z
        .string()
        .describe(
          'Unit price × fulfilled (else ordered) quantity, rounded half-up, ' +
            'minus `discountAmount`, NPR decimal string.',
        ),
      isReturnable: z.boolean().describe('Return policy frozen at placement.'),
      isRefundable: z.boolean().describe('Refund policy frozen at placement.'),
      returnWindowHours: z.number().int().describe('Return window frozen at placement.'),
    })
    .openapi({
      description: 'One order line at its placement snapshot, with fulfilment.',
      additionalProperties: false,
    }),
);
export type OrderDetailItem = z.infer<typeof OrderDetailItemSchema>;

/** One status transition, oldest first on the detail. */
export const OrderStatusHistoryEntrySchema = registry.register(
  'OrderStatusHistoryEntry',
  z
    .object({
      fromStatus: z.enum(ORDER_STATUSES).nullable().describe('Null on the placement entry.'),
      toStatus: z.enum(ORDER_STATUSES),
      at: z.string().describe('When the transition happened, ISO 8601 UTC.'),
    })
    .openapi({
      description:
        'One `order_status_history` transition. The actor is not exposed ' +
        'to the customer; the cancellation/rejection reason rides the ' +
        'detail’s `cancellationReason`.',
      additionalProperties: false,
    }),
);
export type OrderStatusHistoryEntry = z.infer<typeof OrderStatusHistoryEntrySchema>;

/** One refund row the DB queued or processed for the order. */
export const OrderRefundSchema = registry.register(
  'OrderRefund',
  z
    .object({
      id: z.string().uuid(),
      amount: z.string().describe('Refund amount, NPR decimal string.'),
      status: z.enum(REFUND_STATUSES),
      reason: z
        .string()
        .nullable()
        .describe('Why the refund exists, as the DB recorded it (e.g. "order cancelled").'),
      createdAt: z.string().describe('When the refund was queued, ISO 8601 UTC.'),
      processedAt: z
        .string()
        .nullable()
        .describe('When the refund was processed, ISO 8601 UTC, or null while pending.'),
    })
    .openapi({
      description:
        'A refund against the order. Cancelling a prepaid order queues ' +
        'one `pending` refund for the paid amount; processing is Phase 5.',
      additionalProperties: false,
    }),
);
export type OrderRefund = z.infer<typeof OrderRefundSchema>;

/** The delivery snapshot exactly as placed — later address edits do not move it. */
export const OrderDeliverySchema = registry.register(
  'OrderDelivery',
  z
    .object({
      addressId: z
        .string()
        .uuid()
        .nullable()
        .describe('The saved address the snapshot came from, when it still exists.'),
      recipientName: z.string(),
      recipientPhone: z.string(),
      addressText: z.string(),
      latitude: z.number(),
      longitude: z.number(),
      instructions: z.string().nullable().describe('Rider instructions given at placement.'),
      distanceM: z
        .number()
        .int()
        .nullable()
        .describe('Store-to-door distance the DB measured at placement, metres.'),
    })
    .openapi({
      description: 'Where the order is going, snapshotted at placement.',
      additionalProperties: false,
    }),
);
export type OrderDelivery = z.infer<typeof OrderDeliverySchema>;

export const OrderDetailSchema = registry.register(
  'OrderDetail',
  z
    .object({
      id: z.string().uuid(),
      orderNumber: z.string().describe('The human order number, as a decimal string.'),
      store: OrderStoreSummarySchema,
      status: z.enum(ORDER_STATUSES),
      paymentMethod: z.enum(PAYMENT_METHODS),
      paymentStatus: z.enum(PAYMENT_STATUSES),
      subtotal: z.string().describe('Sum of the rounded line totals, NPR decimal string.'),
      discount: z.string().describe('Goods discount from the applied offer, NPR decimal string.'),
      deliveryFee: z.string().describe('Delivery fee the DB derived, NPR decimal string.'),
      deliveryDiscount: z.string().describe('Delivery fee waived, NPR decimal string.'),
      taxTotal: z.string().describe('NPR decimal string; `"0.00"` in the pilot.'),
      packagingFee: z.string().describe('NPR decimal string; `"0.00"` in the pilot.'),
      total: z
        .string()
        .describe(
          '`subtotal - discount + deliveryFee - deliveryDiscount + taxTotal + packagingFee`.',
        ),
      offerId: z.string().uuid().nullable().describe('The applied offer, or null.'),
      offerCode: z
        .string()
        .nullable()
        .describe('The applied offer’s code; null for none or an auto-applied sale.'),
      items: z.array(OrderDetailItemSchema).describe('Snapshot lines, name-ordered.'),
      delivery: OrderDeliverySchema,
      statusHistory: z
        .array(OrderStatusHistoryEntrySchema)
        .describe('Every transition, oldest first; placement is the first entry.'),
      refunds: z.array(OrderRefundSchema).describe('Refunds against the order, oldest first.'),
      cancellationReason: z
        .string()
        .nullable()
        .describe('Why the order was cancelled or rejected; null otherwise.'),
      placedAt: z.string().describe('When the order was placed, ISO 8601 UTC.'),
      scheduledFor: z.string().nullable().describe('Scheduled delivery, ISO 8601 UTC, or null.'),
      acceptedAt: z.string().nullable(),
      readyAt: z.string().nullable(),
      pickedUpAt: z.string().nullable(),
      deliveredAt: z.string().nullable(),
      cancelledAt: z.string().nullable().describe('When cancelled or rejected, or null.'),
      updatedAt: z
        .string()
        .describe('Last change to the order row, ISO 8601 UTC — a polling client’s version.'),
    })
    .openapi({
      description:
        'The caller’s order in full: snapshot lines with fulfilled ' +
        'quantities, money breakdown, delivery snapshot, status history ' +
        'and refunds. The delivery code is never returned here — only ' +
        'its HMAC is stored, so the code from the placement 201 is the ' +
        'only copy; the client stores it.',
      additionalProperties: false,
    }),
);
export type OrderDetail = z.infer<typeof OrderDetailSchema>;

export const CancelOrderRequestSchema = registry.register(
  'CancelOrderRequest',
  z
    .object({
      reason: z
        .string()
        .trim()
        .min(1)
        .max(500)
        .openapi({
          description:
            'Why the customer is cancelling, required, stored verbatim ' +
            '(trimmed) on the order. A client may send a canned choice ' +
            'or free text; the column is text, not an enum.',
          example: 'Ordered by mistake',
        }),
    })
    .strict()
    .openapi({
      description: 'A customer cancellation: the reason is the whole body.',
      additionalProperties: false,
    }),
);
export type CancelOrderRequest = z.infer<typeof CancelOrderRequestSchema>;

/**
 * Store order operations schemas (T4.09), recorded in
 * `docs/phase4-notes.md` §9. The queue is oldest-first with
 * `pending` priority (a pending order is awaiting a decision
 * against the accept timeout; everything else is work in
 * progress). The detail is the customer's snapshot record plus
 * what the bench needs and the customer detail withholds: the
 * account name/phone in full (the store must be able to call
 * about a substitution — masking would defeat the contact the
 * order itself created; the queue card carries the recipient
 * name only, so the number is one deliberate open away), the
 * history actors, and who cancelled/rejected. The delivery code
 * is absent here too: only its HMAC is stored, and the store
 * never needs the handover secret.
 */

export const StoreOrdersQuerySchema = registry.register(
  'StoreOrdersQuery',
  z
    .object({
      status: z
        .enum(ORDER_STATUSES)
        .optional()
        .openapi({
          description:
            'Only orders in this status. Omit for the whole queue: ' +
            '`pending` first (oldest first — the decision queue), ' +
            'then every other status oldest first.',
          example: 'pending',
        }),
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
    })
    .strict()
    .openapi({
      description: 'Store order queue query: pending-priority, oldest first.',
      additionalProperties: false,
    }),
);
export type StoreOrdersQuery = z.infer<typeof StoreOrdersQuerySchema>;

/** One queue card: enough to triage, no lines, no phone number. */
export const StoreOrderSummarySchema = registry.register(
  'StoreOrderSummary',
  z
    .object({
      id: z.string().uuid(),
      orderNumber: z.string().describe('The human order number, as a decimal string.'),
      status: z.enum(ORDER_STATUSES),
      paymentMethod: z.enum(PAYMENT_METHODS),
      paymentStatus: z
        .enum(PAYMENT_STATUSES)
        .describe('An unpaid online order cannot be accepted (`ORDER_NOT_PAYABLE`).'),
      total: z.string().describe('Current order total, NPR decimal string.'),
      itemCount: z.number().int().describe('Snapshot lines on the order.'),
      recipientName: z
        .string()
        .describe('Delivery recipient from the placement snapshot. The phone is on the detail.'),
      placedAt: z.string().describe('When the order was placed, ISO 8601 UTC.'),
      scheduledFor: z
        .string()
        .nullable()
        .describe('The scheduled delivery time, ISO 8601 UTC, or null.'),
    })
    .openapi({
      description: 'One order in the store queue, as a triage card.',
      additionalProperties: false,
    }),
);
export type StoreOrderSummary = z.infer<typeof StoreOrderSummarySchema>;

export const StoreOrdersResponseSchema = registry.register(
  'StoreOrdersResponse',
  z
    .object({
      items: z.array(StoreOrderSummarySchema),
      nextCursor: z
        .string()
        .nullable()
        .describe('Cursor for the next page, or null when the walk is finished.'),
    })
    .openapi({
      description: 'One keyset page of the store queue, pending-priority oldest first.',
      additionalProperties: false,
    }),
);
export type StoreOrdersResponse = z.infer<typeof StoreOrdersResponseSchema>;

/** One transition with its actor — insiders see who moved the order. */
export const StoreOrderStatusHistoryEntrySchema = registry.register(
  'StoreOrderStatusHistoryEntry',
  z
    .object({
      fromStatus: z.enum(ORDER_STATUSES).nullable().describe('Null on the placement entry.'),
      toStatus: z.enum(ORDER_STATUSES),
      changedBy: z
        .string()
        .uuid()
        .nullable()
        .describe('The acting user (customer, store staff, admin), or null for a job.'),
      at: z.string().describe('When the transition happened, ISO 8601 UTC.'),
    })
    .openapi({
      description:
        'One `order_status_history` transition with its actor, oldest ' +
        'first on the detail. The customer detail withholds the actor; ' +
        'the store detail keeps it for accountability.',
      additionalProperties: false,
    }),
);
export type StoreOrderStatusHistoryEntry = z.infer<typeof StoreOrderStatusHistoryEntrySchema>;

export const StoreOrderDetailSchema = registry.register(
  'StoreOrderDetail',
  z
    .object({
      id: z.string().uuid(),
      orderNumber: z.string().describe('The human order number, as a decimal string.'),
      storeId: z.string().uuid(),
      customerId: z.string().uuid().describe('The ordering account.'),
      customerName: z.string().describe('The account’s current name.'),
      customerPhone: z
        .string()
        .describe(
          'The account’s current phone, in full: the store may need to ' +
            'call about a substitution or a short item. The delivery ' +
            'snapshot’s recipient phone rides `delivery` and may differ.',
        ),
      status: z.enum(ORDER_STATUSES),
      paymentMethod: z.enum(PAYMENT_METHODS),
      paymentStatus: z.enum(PAYMENT_STATUSES),
      subtotal: z.string().describe('Sum of the rounded line totals, NPR decimal string.'),
      discount: z.string().describe('Goods discount from the applied offer, NPR decimal string.'),
      deliveryFee: z.string().describe('Delivery fee the DB derived, NPR decimal string.'),
      deliveryDiscount: z.string().describe('Delivery fee waived, NPR decimal string.'),
      taxTotal: z.string().describe('NPR decimal string; `"0.00"` in the pilot.'),
      packagingFee: z.string().describe('NPR decimal string; `"0.00"` in the pilot.'),
      total: z
        .string()
        .describe(
          '`subtotal - discount + deliveryFee - deliveryDiscount + taxTotal + packagingFee`. ' +
            'Follows the weighed quantities once packing starts.',
        ),
      offerId: z.string().uuid().nullable().describe('The applied offer, or null.'),
      offerCode: z
        .string()
        .nullable()
        .describe('The applied offer’s code; null for none or an auto-applied sale.'),
      items: z
        .array(OrderDetailItemSchema)
        .describe(
          'Snapshot lines, name-ordered. `quantityFulfilled` is null until ' +
            'the line is weighed during `preparing`; every line must be ' +
            'weighed before the order can be marked ready.',
        ),
      delivery: OrderDeliverySchema,
      statusHistory: z
        .array(StoreOrderStatusHistoryEntrySchema)
        .describe('Every transition with its actor, oldest first.'),
      refunds: z.array(OrderRefundSchema).describe('Refunds against the order, oldest first.'),
      cancellationReason: z
        .string()
        .nullable()
        .describe('Why the order was cancelled or rejected; null otherwise.'),
      cancelledBy: z.string().uuid().nullable().describe('Who cancelled or rejected, or null.'),
      placedAt: z.string().describe('When the order was placed, ISO 8601 UTC.'),
      scheduledFor: z.string().nullable().describe('Scheduled delivery, ISO 8601 UTC, or null.'),
      acceptedAt: z.string().nullable(),
      readyAt: z.string().nullable(),
      pickedUpAt: z.string().nullable(),
      deliveredAt: z.string().nullable(),
      cancelledAt: z.string().nullable().describe('When cancelled or rejected, or null.'),
      totalAdjustedAt: z
        .string()
        .nullable()
        .describe('When weighing last changed the total, ISO 8601 UTC, or null.'),
      updatedAt: z
        .string()
        .describe('Last change to the order row, ISO 8601 UTC — a polling client’s version.'),
    })
    .openapi({
      description:
        'One of the store’s orders in full: snapshot lines with weighed ' +
        'quantities, money breakdown, customer contact, delivery ' +
        'snapshot, status history with actors and refunds. Every store ' +
        'operation (accept/reject/preparing/ready/weigh) answers this ' +
        'shape as decided. The delivery code is never returned — only ' +
        'its HMAC is stored and the store has no use for the secret.',
      additionalProperties: false,
    }),
);
export type StoreOrderDetail = z.infer<typeof StoreOrderDetailSchema>;

export const RejectOrderRequestSchema = registry.register(
  'RejectOrderRequest',
  z
    .object({
      reason: z
        .string()
        .trim()
        .min(1)
        .max(500)
        .openapi({
          description:
            'Why the store is rejecting, required, stored verbatim ' +
            '(trimmed) on the order and shown to the customer. A ' +
            'client may send a canned choice or free text; the ' +
            'column is text, not an enum.',
          example: 'Out of fresh tomatoes today',
        }),
    })
    .strict()
    .openapi({
      description: 'A store rejection: the reason is the whole body.',
      additionalProperties: false,
    }),
);
export type RejectOrderRequest = z.infer<typeof RejectOrderRequestSchema>;

export const WeighOrderItemRequestSchema = registry.register(
  'WeighOrderItemRequest',
  z
    .object({
      quantityFulfilled: z
        .string()
        .regex(QUANTITY_STRING)
        .openapi({
          description:
            'Actually weighed/packed quantity in sold units, decimal ' +
            'string (never a JSON number), `"0"` for a line that ' +
            'could not be packed at all. Only during `preparing`. ' +
            'Over the ordered quantity: COD allows the ' +
            '`weight_tolerance_pct` platform setting (seeded 5%) and ' +
            'the total follows; prepaid allows no excess at all ' +
            '(`WEIGHT_TOLERANCE_EXCEEDED`). Under is always allowed ' +
            'and the total drops — a prepaid difference is queued ' +
            'as a refund when the order is marked ready.',
          example: '2.100',
        }),
    })
    .strict()
    .openapi({
      description: 'Weigh one line of a preparing order.',
      additionalProperties: false,
    }),
);
export type WeighOrderItemRequest = z.infer<typeof WeighOrderItemRequestSchema>;
