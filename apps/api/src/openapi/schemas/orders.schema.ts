import {
  ORDER_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  PRODUCT_UNITS,
  REFUND_STATUSES,
  VEHICLE_TYPES,
} from '@etarkari/shared/enums';
import { QUANTITY_STRING } from '../../modules/products/variant-rules.js';
import { registry, z } from '../registry.js';
import { CartItemSchema, CartSummarySchema } from './cart.schema.js';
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
      unitPrice: z
        .string()
        .describe(
          'Price at placement, NPR decimal string (the flash-deal price when the whole line was inside the deal cap).',
        ),
      originalUnitPrice: z
        .string()
        .nullable()
        .describe(
          'Regular price at placement when a flash deal priced (part of) the line, else null.',
        ),
      flashDealId: z
        .string()
        .uuid()
        .nullable()
        .describe('The flash deal that priced this line, or null.'),
      flashDealQty: z
        .string()
        .nullable()
        .describe(
          'Quantity priced at the deal price, decimal string; the rest priced regular. Null without a deal.',
        ),
      discountAmount: z
        .string()
        .describe(
          'Line-level discount snapshot (deal saving on a cap-straddling line), NPR decimal string.',
        ),
      lineTotal: z.string().describe('What the line charges, rounded half-up, NPR decimal string.'),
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
      originalUnitPrice: z
        .string()
        .nullable()
        .describe(
          'Regular price at placement when a flash deal priced (part of) the line, else null.',
        ),
      flashDealId: z
        .string()
        .uuid()
        .nullable()
        .describe('The flash deal that priced this line, or null.'),
      flashDealQty: z
        .string()
        .nullable()
        .describe(
          'Quantity priced at the deal price, decimal string; the rest priced regular. Null without a deal.',
        ),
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

/**
 * The order's payment summary (T5.07 polish), on both detail reads.
 * Before this the detail carried only `paymentMethod` /
 * `paymentStatus` / `total` plus the refund rows: a client could
 * not say how much was actually captured, how much came back, what
 * is still owed, or whether the money sits in the wallet or with a
 * provider without summing rows it did not have (payments were a
 * separate endpoint). Every amount is summed in SQL from
 * `payments` / `refunds`; `paidAmount` is gross captured (the
 * `recompute_payment_status` definition — `paid`,
 * `partially_refunded` and `refunded` payments), so
 * `netPaidAmount = paidAmount - refundedAmount`.
 */
export const OrderPaymentSummarySchema = registry.register(
  'OrderPaymentSummary',
  z
    .object({
      method: z
        .enum(PAYMENT_METHODS)
        .describe('The order’s current payment method (the top-level `paymentMethod`).'),
      status: z
        .enum(PAYMENT_STATUSES)
        .describe('The order’s payment status (the top-level `paymentStatus`).'),
      total: z.string().describe('Current order total, NPR decimal string.'),
      paidAmount: z
        .string()
        .describe(
          'Gross captured amount across every payment for the order ' +
            '(`paid`/`partially_refunded`/`refunded` rows), NPR decimal ' +
            'string. `"0.00"` for an unpaid COD order — its payment row ' +
            'is written at delivery.',
        ),
      refundedAmount: z
        .string()
        .describe('Processed refunds total, NPR decimal string. Failed refunds never count.'),
      pendingRefundAmount: z
        .string()
        .describe(
          'Refunds queued but not yet processed, NPR decimal string — ' +
            'money owed back to the customer, not yet sent.',
        ),
      netPaidAmount: z.string().describe('`paidAmount - refundedAmount`, NPR decimal string.'),
      amountDue: z
        .string()
        .describe(
          'What the customer still owes: `total - paidAmount` ' +
            '(gross — a refund never re-opens a debt), floored at ' +
            '`"0.00"`, and `"0.00"` for a cancelled/rejected ' +
            'order (no payment obligation survives; prepaid money is ' +
            'the refund rows’ story). A zero-total replacement order ' +
            'owes `"0.00"` before delivery.',
        ),
      paidByMethod: z
        .object({
          cod: z.string().describe('Captured cash-on-delivery amount, NPR decimal string.'),
          wallet: z.string().describe('Captured wallet amount, NPR decimal string.'),
          esewa: z.string().describe('Captured eSewa amount, NPR decimal string.'),
          khalti: z.string().describe('Captured Khalti amount, NPR decimal string.'),
        })
        .openapi({
          description:
            'The gross captured split by method; the four sum to ' +
            '`paidAmount`. All four are always present (`"0.00"` when ' +
            'unused) so a client renders the split without probing.',
          additionalProperties: false,
        }),
    })
    .openapi({
      description:
        'How the order stands money-wise: method, status, captured, ' +
        'refunded, pending-refund, net, still-due, and the captured ' +
        'split by method. Additive beside the top-level ' +
        '`paymentMethod`/`paymentStatus`/`total`, which are unchanged.',
      additionalProperties: false,
    }),
);
export type OrderPaymentSummary = z.infer<typeof OrderPaymentSummarySchema>;

/** One refund row the DB queued or processed for the order. */
export const OrderRefundSchema = registry.register(
  'OrderRefund',
  z
    .object({
      id: z.string().uuid(),
      paymentId: z
        .string()
        .uuid()
        .nullable()
        .describe(
          'The captured payment this refund returns money from, or null ' +
            'when no single paid payment covers it (T5.07; the admin ' +
            'refund shape has carried it since T5.05).',
        ),
      returnRequestId: z
        .string()
        .uuid()
        .nullable()
        .describe('The return this refund settles, or null for a weight/cancellation refund.'),
      method: z
        .enum(PAYMENT_METHODS)
        .describe(
          'The original payment method: the linked payment’s method, or ' +
            'the order’s payment method when the refund is unlinked.',
        ),
      destination: z
        .enum(['wallet', 'store_credit', 'provider'])
        .describe(
          'Where processing sends the money (or would have sent it, ' +
            'for a failed refund): `wallet` credit ' +
            '(wallet and COD payments — collected cash becomes wallet ' +
            'credit), `store_credit` (a store-credit return resolution), ' +
            'or back through the `provider` to the original instrument. ' +
            'Derived by the same routing refund processing uses (T5.05).',
        ),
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
        'one `pending` refund for the paid amount; an admin processes ' +
        'it to its `destination` (T5.05).',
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
      paymentSummary: OrderPaymentSummarySchema.describe(
        'Captured/refunded/due totals and the split by method (T5.07).',
      ),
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

/**
 * Customer live tracking (T6.07), recorded in
 * `docs/phase6-notes.md` §7. The shape is the privacy policy:
 * the rider card and live pin exist only while the order is
 * `rider_assigned` / `picked_up`, and inside that window carry
 * first name, vehicle type and rating — never the phone, full
 * name or plate. The ETA is a five-minute-bucketed range or
 * null, never a point promise. There is deliberately no
 * server-now / pin-age field: the representation is the polling
 * validator (ADR 0022), and a ticking field would defeat every
 * 304 between rider pings.
 */
export const OrderTrackingTimelineSchema = registry.register(
  'OrderTrackingTimeline',
  z
    .object({
      placedAt: z.string().describe('When the order was placed, ISO 8601 UTC.'),
      acceptedAt: z.string().nullable().describe('When the store accepted, or null.'),
      preparingAt: z
        .string()
        .nullable()
        .describe('When packing began (status-history stamp), or null.'),
      readyAt: z.string().nullable().describe('When the order was ready for pickup, or null.'),
      riderAssignedAt: z
        .string()
        .nullable()
        .describe(
          'When the current rider was assigned (status-history stamp), or ' +
            'null before assignment and while a dropped order waits for ' +
            'its next rider.',
        ),
      pickedUpAt: z.string().nullable().describe('When the rider picked up, or null.'),
      deliveredAt: z.string().nullable().describe('When delivered, or null.'),
      cancelledAt: z.string().nullable().describe('When cancelled or rejected, or null.'),
    })
    .openapi({
      description: 'The order’s timeline stamps; unreached steps are null.',
      additionalProperties: false,
    }),
);
export type OrderTrackingTimeline = z.infer<typeof OrderTrackingTimelineSchema>;

export const OrderTrackingStoreSchema = registry.register(
  'OrderTrackingStore',
  z
    .object({
      id: z.string().uuid(),
      nameEn: z.string(),
      nameNe: z.string(),
      phone: z.string().describe('The store’s contact phone (public in discovery).'),
      latitude: z.number().describe('Store pin latitude.'),
      longitude: z.number().describe('Store pin longitude.'),
      avgPrepMinutes: z
        .number()
        .int()
        .describe('The store’s average preparation time, an ETA input.'),
    })
    .openapi({
      description: 'The store the order is coming from, with its map pin.',
      additionalProperties: false,
    }),
);
export type OrderTrackingStore = z.infer<typeof OrderTrackingStoreSchema>;

export const OrderTrackingDeliverySchema = registry.register(
  'OrderTrackingDelivery',
  z
    .object({
      addressText: z.string().describe('The delivery address snapshot text.'),
      latitude: z.number().describe('Delivery pin latitude (the caller’s own snapshot).'),
      longitude: z.number().describe('Delivery pin longitude (the caller’s own snapshot).'),
    })
    .openapi({
      description: 'Where the order is going, snapshotted at placement.',
      additionalProperties: false,
    }),
);
export type OrderTrackingDelivery = z.infer<typeof OrderTrackingDeliverySchema>;

export const OrderTrackingRiderLocationSchema = registry.register(
  'OrderTrackingRiderLocation',
  z
    .object({
      latitude: z.number().describe('Rider pin latitude, last reported.'),
      longitude: z.number().describe('Rider pin longitude, last reported.'),
      locationUpdatedAt: z
        .string()
        .nullable()
        .describe('When the rider last reported this pin, ISO 8601 UTC, or null.'),
      stale: z
        .boolean()
        .describe(
          'True when the pin is over three minutes old (or untimestamped): ' +
            'render it as last-seen, not live. The ETA is null while stale.',
        ),
    })
    .openapi({
      description:
        'The rider’s current pin, present only while `rider_assigned` / ' +
        '`picked_up` and only when a pin exists.',
      additionalProperties: false,
    }),
);
export type OrderTrackingRiderLocation = z.infer<typeof OrderTrackingRiderLocationSchema>;

export const OrderTrackingRiderSchema = registry.register(
  'OrderTrackingRider',
  z
    .object({
      firstName: z.string().describe('The rider’s first name only — never the full name or phone.'),
      vehicleType: z
        .enum(VEHICLE_TYPES)
        .describe('Vehicle kind; the plate number is never returned.'),
      ratingAvg: z.string().describe('Average rider rating, decimal string (e.g. "4.50").'),
      ratingCount: z.number().int().describe('Ratings behind `ratingAvg`.'),
      location: OrderTrackingRiderLocationSchema.nullable().describe(
        'Live pin, or null when the rider has no pin on record.',
      ),
    })
    .openapi({
      description:
        'The assigned rider as the customer may see them, only while the ' +
        'delivery is active (`rider_assigned` / `picked_up`); null in ' +
        'every other status, delivered and cancelled included.',
      additionalProperties: false,
    }),
);
export type OrderTrackingRider = z.infer<typeof OrderTrackingRiderSchema>;

export const OrderTrackingEtaSchema = registry.register(
  'OrderTrackingEta',
  z
    .object({
      minMinutes: z.number().int().describe('Optimistic end of the range, minutes from now.'),
      maxMinutes: z.number().int().describe('Pessimistic end of the range, minutes from now.'),
    })
    .openapi({
      description:
        'Estimated minutes until delivery as a range, bucketed to five ' +
        'minutes — an estimate from prep average, straight-line distance ' +
        'and assumed speed, never a promise. Null when not estimable ' +
        '(terminal order, missing/stale rider pin, far-future schedule).',
      additionalProperties: false,
    }),
);
export type OrderTrackingEta = z.infer<typeof OrderTrackingEtaSchema>;

export const OrderTrackingSchema = registry.register(
  'OrderTracking',
  z
    .object({
      id: z.string().uuid(),
      orderNumber: z.string().describe('The human order number, as a decimal string.'),
      status: z.enum(ORDER_STATUSES),
      isReplacement: z
        .boolean()
        .describe('True for a zero-total replacement order from a return claim.'),
      scheduledFor: z
        .string()
        .nullable()
        .describe('The scheduled delivery time, ISO 8601 UTC, or null.'),
      cancellationReason: z
        .string()
        .nullable()
        .describe('Why the order was cancelled or rejected; null otherwise.'),
      timeline: OrderTrackingTimelineSchema,
      store: OrderTrackingStoreSchema,
      delivery: OrderTrackingDeliverySchema,
      rider: OrderTrackingRiderSchema.nullable(),
      eta: OrderTrackingEtaSchema.nullable(),
    })
    .openapi({
      description:
        'One of the caller’s orders as live tracking renders it: status, ' +
        'timeline stamps, store and delivery pins, the rider card with ' +
        'live pin only while the delivery is active, and an ETA range.',
      additionalProperties: false,
    }),
);
export type OrderTracking = z.infer<typeof OrderTrackingSchema>;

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
      paymentSummary: OrderPaymentSummarySchema.describe(
        'Captured/refunded/due totals and the split by method (T5.07).',
      ),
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

/**
 * Reorder schemas (T5.07), recorded in `docs/phase5-notes.md` §7.
 * `POST /me/orders/:id/reorder` builds a **fresh** cart at the
 * source order's store from its snapshot lines, at current prices:
 * an existing active cart there is abandoned (the clear transition,
 * lines kept as history) and replaced — never merged, so quantities
 * never silently double. The one exception: when **no** line can be
 * added, nothing is written and the existing cart (if any) is
 * answered untouched, so a reorder of a dead order cannot destroy a
 * cart being built. Lines that cannot be added are reported in
 * `skippedItems` with a reason, never silently dropped and never
 * clamped to the available stock.
 */

export const ReorderSkippedItemSchema = registry.register(
  'ReorderSkippedItem',
  z
    .object({
      variantId: z.string().uuid(),
      productNameEn: z.string().describe('Snapshot name from the source order.'),
      productNameNe: z.string().describe('Snapshot name from the source order.'),
      variantNameEn: z.string().describe('Snapshot name from the source order.'),
      variantNameNe: z.string().describe('Snapshot name from the source order.'),
      unit: z.enum(PRODUCT_UNITS).describe('Snapshot unit from the source order.'),
      quantity: z
        .string()
        .describe('The ordered quantity that could not be added, decimal string (3dp).'),
      originalUnitPrice: z
        .string()
        .describe('The source order’s snapshot unit price, NPR decimal string.'),
      currentUnitPrice: z.string().describe('The variant’s price right now, NPR decimal string.'),
      availableUnits: z
        .string()
        .describe(
          'Orderable units right now, decimal string trimmed; `"0"` ' +
            'when the variant/product/store is no longer live (the ' +
            'cart view’s mask). On `insufficient_stock` this is what ' +
            'a client may offer to add instead — reorder never clamps.',
        ),
      reason: z
        .enum([
          'store_unavailable',
          'variant_unavailable',
          'out_of_stock',
          'insufficient_stock',
          'quantity_not_orderable',
          'cart_limit_reached',
        ])
        .describe(
          'Why the line was skipped: the store is no longer approved; ' +
            'the variant/product is inactive or deleted (or no longer ' +
            'sold by this store); no stock; some stock but less than ' +
            'the ordered quantity; the ordered quantity no longer ' +
            'satisfies the variant’s min/max/step rules; or the fresh ' +
            'cart’s 100-line cap was already reached.',
        ),
    })
    .openapi({
      description: 'One source-order line reorder could not add, with the reason.',
      additionalProperties: false,
    }),
);
export type ReorderSkippedItem = z.infer<typeof ReorderSkippedItemSchema>;

export const ReorderResponseSchema = registry.register(
  'ReorderResponse',
  z
    .object({
      sourceOrderId: z.string().uuid().describe('The order that was reordered from.'),
      cart: CartSummarySchema.nullable().describe(
        'The resulting active cart, or null when no line could be ' +
          'added and no cart existed at the store.',
      ),
      storeId: z.string().uuid().describe('The source order’s store; the cart belongs to it.'),
      items: z
        .array(CartItemSchema)
        .describe(
          'The resulting cart’s lines at current prices, in source-order ' +
            'line order. A line’s `unitPriceAtAdd` is the source order’s ' +
            'snapshot price, so `priceChanged` flags a price that moved ' +
            'since that order. When nothing could be added these are the ' +
            'pre-existing cart’s untouched lines.',
        ),
      subtotal: z.string().describe('Sum of the rounded line totals at current prices, NPR.'),
      itemCount: z.number().int().describe('Distinct lines in the resulting cart.'),
      replacedExistingCart: z
        .boolean()
        .describe(
          'Whether an existing active cart at the store was abandoned ' +
            'and replaced by the fresh reorder cart. False when there ' +
            'was none, and false when nothing could be added (the ' +
            'existing cart is then left untouched).',
        ),
      addedItemCount: z
        .number()
        .int()
        .describe(
          'Distinct source lines added to the fresh cart. `0` means ' +
            'nothing was written; read `skippedItems` for why.',
        ),
      skippedItems: z
        .array(ReorderSkippedItemSchema)
        .describe('Source lines that could not be added, each with its reason.'),
    })
    .openapi({
      description:
        'The fresh cart built from the source order (the cart envelope), ' +
        'plus what was skipped and whether a previous cart was replaced. ' +
        'Any source status reorders — cancelled and replacement orders ' +
        'included; a replacement’s lines become a normally-priced cart.',
      additionalProperties: false,
    }),
);
export type ReorderResponse = z.infer<typeof ReorderResponseSchema>;
