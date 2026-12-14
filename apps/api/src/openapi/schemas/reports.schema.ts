import { DEFAULT_TIMEZONE } from '@etarkari/shared/constants';
import { ORDER_STATUSES, PRODUCT_UNITS, USER_ROLES } from '@etarkari/shared/enums';
import { DATE_STRING, isCalendarDate } from '../../modules/batches/batch-rules.js';
import { MAX_REPORT_DAYS, reportRangeDays } from '../../modules/payments/payments-report.rules.js';
import { registry, z } from '../registry.js';

/**
 * Report schemas (T7.08): `GET /admin/reports/overview`,
 * `GET /stores/:id/reports/sales`, `GET /admin/reports/riders`.
 *
 * The range rules are T5.09's, shared verbatim: whole
 * Asia/Kathmandu calendar days, inclusive at both ends, both
 * bounds optional (`to` = today in Kathmandu, `from` = 30 days
 * ending at `to`), span capped at 366 days, inverted/over-long/
 * malformed/unknown-key all 422 `VALIDATION_ERROR`.
 *
 * Definitions where the roadmap was silent, recorded in
 * `docs/phase7-notes.md` §8:
 *
 *   - **GMV is delivered merchandise value**: the sum of
 *     `store_gross_amount` (goods after store-funded discount,
 *     plus packaging; delivery fee and tax excluded — the
 *     settlement snapshot in `v_order_settlement`) over orders
 *     *delivered* in range. Not placed-order totals: a placed
 *     order may still cancel, and its total mixes in the
 *     delivery fee the store never sees. The same gross is the
 *     store sales report's revenue, so store revenues sum to
 *     platform GMV. Average order value is GMV per delivered
 *     order.
 *   - **Orders by status is the placed cohort**: orders placed
 *     in range by their *current* status, every status present
 *     (zero-filled). Cancellation rate is
 *     (cancelled + rejected) / placed in that cohort.
 *     `deliveredOrders` is a different cohort — delivered in
 *     range whenever placed — because it is GMV's denominator;
 *     the two delivered counts differ whenever an order crosses
 *     the range boundary, and each field says which it is.
 *   - **Commission and delivery margin** come from
 *     `v_order_settlement` over the delivered cohort:
 *     commission is the snapshotted `commission_amount`,
 *     delivery margin is `delivery_fee - delivery_discount -
 *     rider_fee` (signed; a free-delivery promotion can make
 *     it negative).
 *   - **Refunds processed** is by `processed_at` (the cash
 *     view, matching the T5.09 summary), not queue time.
 *   - **New users/stores/riders** are rows created in range,
 *     excluding since-deleted accounts/stores — a registration
 *     that was erased is not growth the admin still has.
 *     Riders appear both in `newUsersByRole` (the account) and
 *     `newRiders` (the rider profile); stores are not users.
 *   - **Store sales** daily rows carry both cohorts labelled:
 *     `ordersPlaced` by placed day, `deliveredOrders`/`revenue`
 *     by delivered day, every day in range present
 *     (zero-filled). Revenue is settlement gross, never
 *     commission or net — plain staff may read sales, and
 *     settlement money stays owner/manager (T6.09). Top
 *     products are delivered lines in range by line total
 *     (order-level discount and packaging are not allocated
 *     into lines, so top-product revenue need not sum to
 *     revenue).
 *   - **Riders**: deliveries and earnings are the delivered
 *     cohort (earnings are the `rider_earnings` rows those
 *     deliveries created); COD outstanding is a *current*
 *     value from `v_rider_balance`, labelled as such, because
 *     cash still held is a liability now whenever it was
 *     collected. Rows are riders with deliveries in range or
 *     COD outstanding now, capped at 100 with the true total.
 *   - Money is NPR decimal strings, counts ints, no names or
 *     phone numbers anywhere (riders are ids only).
 */

const reportDate = (description: string) =>
  z
    .string()
    .regex(DATE_STRING)
    .refine(isCalendarDate, 'must be a real calendar date')
    .openapi({ description, example: '2026-12-01' });

export const ReportRangeQuerySchema = registry.register(
  'ReportRangeQuery',
  z
    .object({
      from: reportDate(
        'First day of the range, `YYYY-MM-DD` in Asia/Kathmandu, inclusive. ' +
          'Defaults to 30 days ending at `to`.',
      ).optional(),
      to: reportDate(
        'Last day of the range, `YYYY-MM-DD` in Asia/Kathmandu, inclusive. ' +
          'Defaults to today in Asia/Kathmandu. The span may not exceed 366 days.',
      ).optional(),
    })
    .strict()
    .superRefine((query, ctx) => {
      if (query.from === undefined || query.to === undefined) return;
      const days = reportRangeDays({ from: query.from, to: query.to });
      if (days < 1) {
        ctx.addIssue({
          code: 'custom',
          path: ['from'],
          message: '`from` must not be after `to`',
        });
      } else if (days > MAX_REPORT_DAYS) {
        ctx.addIssue({
          code: 'custom',
          path: ['to'],
          message: `range may not exceed ${MAX_REPORT_DAYS} days`,
        });
      }
    })
    .openapi({
      description:
        'Report date range. Whole Asia/Kathmandu days, inclusive ' +
        'at both ends, at most 366 days.',
      additionalProperties: false,
    }),
);
export type ReportRangeQuery = z.infer<typeof ReportRangeQuerySchema>;

const money = (description: string) => z.string().describe(description);
const rangeFields = {
  from: z.string().describe('Resolved first day, `YYYY-MM-DD` Asia/Kathmandu.'),
  to: z.string().describe('Resolved last day, `YYYY-MM-DD` Asia/Kathmandu.'),
  timezone: z.literal(DEFAULT_TIMEZONE),
};

export const OrderStatusCountSchema = registry.register(
  'OrderStatusCount',
  z
    .object({
      status: z.enum(ORDER_STATUSES).describe('The orders’ current status.'),
      count: z.number().int(),
    })
    .openapi({
      description:
        'Orders placed in the range now in one status. Every status is ' +
        'present, zero-filled, in lifecycle order.',
      additionalProperties: false,
    }),
);
export type OrderStatusCount = z.infer<typeof OrderStatusCountSchema>;

export const NewUsersByRoleSchema = registry.register(
  'NewUsersByRole',
  z
    .object({
      role: z.enum(USER_ROLES),
      count: z.number().int(),
    })
    .openapi({
      description:
        'Accounts created in the range for one role, since-deleted excluded. ' +
        'Every role is present, zero-filled.',
      additionalProperties: false,
    }),
);
export type NewUsersByRole = z.infer<typeof NewUsersByRoleSchema>;

export const AdminOverviewReportSchema = registry.register(
  'AdminOverviewReport',
  z
    .object({
      ...rangeFields,
      ordersByStatus: z
        .array(OrderStatusCountSchema)
        .describe('Placed cohort: orders placed in range, by current status.'),
      totalOrders: z.number().int().describe('Orders placed in the range, all statuses.'),
      cancellationRatePct: z
        .string()
        .describe(
          '(cancelled + rejected) / placed in range, as a percent decimal ' +
            'string with two places (`"40.00"`); `"0.00"` when nothing was placed.',
        ),
      deliveredOrders: z
        .number()
        .int()
        .describe(
          'Orders delivered in the range, whenever placed — the GMV cohort, ' +
            'not the placed cohort’s delivered row.',
        ),
      gmv: money(
        'Delivered merchandise value: sum of settlement gross (goods after ' +
          'store-funded discount, plus packaging; delivery fee and tax ' +
          'excluded) over orders delivered in range. NPR decimal string.',
      ),
      averageOrderValue: money(
        'GMV per delivered order, rounded to the paisa; `"0.00"` when no ' +
          'order was delivered. NPR decimal string.',
      ),
      commissionEarned: money(
        'Snapshotted commission over orders delivered in range. NPR decimal string.',
      ),
      deliveryMargin: money(
        'Delivery fee minus delivery discount minus rider fee over orders ' +
          'delivered in range; signed (free-delivery promotions can make it ' +
          'negative). NPR decimal string.',
      ),
      refundsProcessed: z
        .object({
          count: z.number().int(),
          amount: money('Sum of processed refund amounts, NPR decimal string.'),
        })
        .openapi({
          description: 'Refunds processed in the range, by processed_at.',
          additionalProperties: false,
        }),
      newUsersByRole: z.array(NewUsersByRoleSchema),
      newUsersTotal: z.number().int().describe('Accounts created in the range, all roles.'),
      newStores: z.number().int().describe('Stores created in the range, since-deleted excluded.'),
      newRiders: z
        .number()
        .int()
        .describe(
          'Rider profiles created in the range (the same people also count ' +
            'in newUsersByRole under `rider`).',
        ),
    })
    .openapi({
      description: 'The admin overview report for a Kathmandu date range.',
      additionalProperties: false,
    }),
);
export type AdminOverviewReport = z.infer<typeof AdminOverviewReportSchema>;

export const StoreSalesDaySchema = registry.register(
  'StoreSalesDay',
  z
    .object({
      date: z.string().describe('The Kathmandu day, `YYYY-MM-DD`.'),
      ordersPlaced: z.number().int().describe('Orders placed at the store that day.'),
      deliveredOrders: z.number().int().describe('Orders delivered that day, whenever placed.'),
      revenue: money(
        'Settlement gross (goods after store-funded discount, plus ' +
          'packaging; delivery fee and tax excluded) of orders delivered ' +
          'that day. NPR decimal string.',
      ),
    })
    .openapi({
      description:
        'One day of store sales. Every day in the range is present, ' +
        'zero-filled, oldest first.',
      additionalProperties: false,
    }),
);
export type StoreSalesDay = z.infer<typeof StoreSalesDaySchema>;

export const StoreTopProductSchema = registry.register(
  'StoreTopProduct',
  z
    .object({
      variantId: z.string().uuid(),
      productNameEn: z.string().describe('Product name snapshot at sale time.'),
      productNameNe: z.string().describe('Product name snapshot at sale time.'),
      variantNameEn: z.string().describe('Variant name snapshot at sale time.'),
      variantNameNe: z.string().describe('Variant name snapshot at sale time.'),
      unit: z.enum(PRODUCT_UNITS),
      orders: z.number().int().describe('Delivered orders containing the variant.'),
      quantity: z
        .string()
        .describe('Fulfilled quantity summed over delivered lines, decimal string.'),
      revenue: money(
        'Sum of delivered line totals. Order-level discount and packaging ' +
          'are not allocated into lines. NPR decimal string.',
      ),
    })
    .openapi({
      description: 'One of the store’s top products by delivered line revenue in range.',
      additionalProperties: false,
    }),
);
export type StoreTopProduct = z.infer<typeof StoreTopProductSchema>;

export const StoreSalesReportSchema = registry.register(
  'StoreSalesReport',
  z
    .object({
      storeId: z.string().uuid(),
      ...rangeFields,
      daily: z.array(StoreSalesDaySchema),
      totals: z
        .object({
          ordersPlaced: z.number().int(),
          deliveredOrders: z.number().int(),
          revenue: money('Settlement gross delivered in range. NPR decimal string.'),
        })
        .openapi({ description: 'Range totals over the daily rows.', additionalProperties: false }),
      topProducts: z
        .array(StoreTopProductSchema)
        .describe('At most 10, by delivered line revenue descending.'),
    })
    .openapi({
      description:
        'One store’s sales report for a Kathmandu date range. Owner, ' +
        'manager and plain staff may read it; it carries no commission ' +
        'or settlement-net figures.',
      additionalProperties: false,
    }),
);
export type StoreSalesReport = z.infer<typeof StoreSalesReportSchema>;

export const RiderReportRowSchema = registry.register(
  'RiderReportRow',
  z
    .object({
      riderId: z.string().uuid(),
      deliveries: z.number().int().describe('Orders delivered in the range.'),
      earnings: money(
        'Rider earnings those deliveries created (base fee, bonus, tip, ' +
          'adjustment). NPR decimal string.',
      ),
      codOutstanding: money(
        'COD cash the rider still holds right now — a current value, not ' +
          'a range value. NPR decimal string.',
      ),
    })
    .openapi({
      description:
        'One rider with deliveries in range or COD outstanding now. ' +
        'Id only; no name or phone.',
      additionalProperties: false,
    }),
);
export type RiderReportRow = z.infer<typeof RiderReportRowSchema>;

export const AdminRidersReportSchema = registry.register(
  'AdminRidersReport',
  z
    .object({
      ...rangeFields,
      summary: z
        .object({
          deliveries: z.number().int().describe('Orders delivered in the range.'),
          earnings: money('Rider earnings those deliveries created. NPR decimal string.'),
          activeRiders: z
            .number()
            .int()
            .describe('Riders who delivered at least one order in the range.'),
          codOutstanding: money(
            'COD cash all riders still hold right now — a current value, ' +
              'not a range value. NPR decimal string.',
          ),
          ridersWithCodOutstanding: z.number().int().describe('Riders holding COD cash right now.'),
        })
        .openapi({ description: 'Headline totals.', additionalProperties: false }),
      riders: z.array(RiderReportRowSchema).describe('At most 100 rows, deliveries descending.'),
      ridersTotal: z
        .number()
        .int()
        .describe('Riders matching the row inclusion, capped list or not.'),
      truncated: z.boolean().describe('True when `riders` was capped below `ridersTotal`.'),
    })
    .openapi({
      description: 'The admin riders report for a Kathmandu date range.',
      additionalProperties: false,
    }),
);
export type AdminRidersReport = z.infer<typeof AdminRidersReportSchema>;
