import { Injectable } from '@nestjs/common';
import { DEFAULT_TIMEZONE } from '@etarkari/shared/constants';
import type { Row, TxClient } from '../../db/db.service.js';
import type { ReportDateRange } from '../payments/payments-report.rules.js';

/**
 * The T7.08 report aggregates: read-only GROUP BYs run inside
 * the service's read-only repeatable-read transaction, so every
 * section of a report is one snapshot (the T5.09 pattern).
 *
 * Timestamp basis, one per section and documented on the wire
 * (`reports.schema.ts`): orders by status on `placed_at`
 * (current status), GMV/commission/delivery margin on
 * `delivered_at` through `v_order_settlement`, refunds on
 * `processed_at`, registrations on `created_at`, store daily
 * placed/delivered on their own stamps, rider deliveries and
 * earnings on the delivered cohort, COD outstanding current
 * from `v_rider_balance`. Bounds are Kathmandu days:
 * `[from 00:00, to+1 00:00)` in `Asia/Kathmandu`, computed in
 * SQL from the bound date parameters. Money stays decimal
 * strings end to end; counts are ints.
 *
 * The range axes ride migration 0020's indexes (placed_at,
 * delivered_at partial, created_at, processed_at partial, COD
 * collector partial).
 */

/** Rows the riders report returns at most; the total rides along. */
export const RIDER_REPORT_ROW_CAP = 100;

/** Products the store sales report returns at most. */
export const TOP_PRODUCTS_CAP = 10;

export interface StatusCountRow extends Row {
  status: string;
  count: number;
}

export interface DeliveredTotalsRow extends Row {
  delivered_orders: number;
  gmv: string;
  average_order_value: string;
  commission_earned: string;
  delivery_margin: string;
}

export interface RefundsProcessedRow extends Row {
  count: number;
  amount: string;
}

export interface RoleCountRow extends Row {
  role: string;
  count: number;
}

export interface NewEntitiesRow extends Row {
  new_stores: number;
  new_riders: number;
}

export interface StoreSalesDayRow extends Row {
  date: string;
  orders_placed: number;
  delivered_orders: number;
  revenue: string;
}

export interface StoreTopProductRow extends Row {
  variant_id: string;
  product_name_en: string;
  product_name_ne: string;
  variant_name_en: string;
  variant_name_ne: string;
  unit: string;
  orders: number;
  quantity: string;
  revenue: string;
}

export interface RiderReportRow extends Row {
  rider_id: string;
  deliveries: number;
  earnings: string;
  cod_outstanding: string;
  total: number;
}

export interface RidersSummaryRow extends Row {
  deliveries: number;
  earnings: string;
  active_riders: number;
  cod_outstanding: string;
  riders_with_cod_outstanding: number;
}

/** The half-open Kathmandu-day bounds every aggregate shares. */
const BOUNDS = `WITH bounds AS (
  SELECT ($1::date::timestamp AT TIME ZONE $3) AS start_at,
         (($2::date + 1)::timestamp AT TIME ZONE $3) AS end_at
)`;

@Injectable()
export class ReportsRepository {
  /** Orders placed in range, by current status. Missing = zero. */
  async ordersByStatus(client: TxClient, range: ReportDateRange): Promise<StatusCountRow[]> {
    const { rows } = await client.query<StatusCountRow>(
      `${BOUNDS}
       SELECT o.status::text AS status, count(*)::int AS count
         FROM orders o, bounds b
        WHERE o.placed_at >= b.start_at AND o.placed_at < b.end_at
        GROUP BY o.status`,
      [range.from, range.to, DEFAULT_TIMEZONE],
    );
    return rows;
  }

  /**
   * The delivered cohort's money, from the settlement view so
   * GMV, commission and delivery margin are the DB's snapshots,
   * never recomputed here. AOV is GMV per delivered order,
   * rounded in SQL so no float ever touches it.
   */
  async deliveredTotals(client: TxClient, range: ReportDateRange): Promise<DeliveredTotalsRow> {
    const { rows } = await client.query<DeliveredTotalsRow>(
      `${BOUNDS}
       SELECT count(*)::int AS delivered_orders,
              COALESCE(SUM(v.store_gross_amount), 0.00)::text AS gmv,
              CASE WHEN count(*) = 0 THEN '0.00'
                   ELSE round(SUM(v.store_gross_amount) / count(*), 2)::text
              END AS average_order_value,
              COALESCE(SUM(v.commission_amount), 0.00)::text AS commission_earned,
              COALESCE(SUM(v.delivery_margin), 0.00)::text AS delivery_margin
         FROM v_order_settlement v, bounds b
        WHERE v.delivered_at >= b.start_at AND v.delivered_at < b.end_at`,
      [range.from, range.to, DEFAULT_TIMEZONE],
    );
    const row = rows[0];
    if (row === undefined) throw new Error('overview delivered totals returned no row');
    return row;
  }

  /** Refunds processed in range (the cash view, T5.09's basis). */
  async refundsProcessed(client: TxClient, range: ReportDateRange): Promise<RefundsProcessedRow> {
    const { rows } = await client.query<RefundsProcessedRow>(
      `${BOUNDS}
       SELECT count(*)::int AS count,
              COALESCE(SUM(r.amount), 0.00)::text AS amount
         FROM refunds r, bounds b
        WHERE r.status = 'processed'
          AND r.processed_at >= b.start_at AND r.processed_at < b.end_at`,
      [range.from, range.to, DEFAULT_TIMEZONE],
    );
    const row = rows[0];
    if (row === undefined) throw new Error('overview refunds processed returned no row');
    return row;
  }

  /** Accounts created in range by role, since-deleted excluded. */
  async newUsersByRole(client: TxClient, range: ReportDateRange): Promise<RoleCountRow[]> {
    const { rows } = await client.query<RoleCountRow>(
      `${BOUNDS}
       SELECT u.role::text AS role, count(*)::int AS count
         FROM users u, bounds b
        WHERE u.created_at >= b.start_at AND u.created_at < b.end_at
          AND u.deleted_at IS NULL
        GROUP BY u.role`,
      [range.from, range.to, DEFAULT_TIMEZONE],
    );
    return rows;
  }

  /** Stores and rider profiles created in range, deleted excluded. */
  async newEntities(client: TxClient, range: ReportDateRange): Promise<NewEntitiesRow> {
    const { rows } = await client.query<NewEntitiesRow>(
      `${BOUNDS}
       SELECT
         (SELECT count(*)::int FROM stores s, bounds b
           WHERE s.created_at >= b.start_at AND s.created_at < b.end_at
             AND s.deleted_at IS NULL) AS new_stores,
         (SELECT count(*)::int FROM riders r
            JOIN users u ON u.id = r.user_id, bounds b
           WHERE r.created_at >= b.start_at AND r.created_at < b.end_at
             AND u.deleted_at IS NULL) AS new_riders`,
      [range.from, range.to, DEFAULT_TIMEZONE],
    );
    const row = rows[0];
    if (row === undefined) throw new Error('overview new entities returned no row');
    return row;
  }

  /** Whether a live store with this id exists (the admin 404). */
  async storeExists(client: TxClient, storeId: string): Promise<boolean> {
    const { rows } = await client.query<{ found: number }>(
      `SELECT 1 AS found FROM stores WHERE id = $1 AND deleted_at IS NULL LIMIT 1`,
      [storeId],
    );
    return rows.length > 0;
  }

  /**
   * One row per Kathmandu day in range, zero-filled by the
   * `generate_series` spine: placed counts on `placed_at`,
   * delivered counts and settlement-gross revenue on
   * `delivered_at`, both scoped to the store.
   */
  async storeSalesDaily(
    client: TxClient,
    storeId: string,
    range: ReportDateRange,
  ): Promise<StoreSalesDayRow[]> {
    const { rows } = await client.query<StoreSalesDayRow>(
      `${BOUNDS},
       days AS (
         SELECT generate_series($1::date, $2::date, interval '1 day')::date AS day
       ),
       placed AS (
         SELECT (o.placed_at AT TIME ZONE $3)::date AS day,
                count(*)::int AS orders_placed
           FROM orders o, bounds b
          WHERE o.store_id = $4
            AND o.placed_at >= b.start_at AND o.placed_at < b.end_at
          GROUP BY 1
       ),
       delivered AS (
         SELECT (v.delivered_at AT TIME ZONE $3)::date AS day,
                count(*)::int AS delivered_orders,
                SUM(v.store_gross_amount) AS revenue
           FROM v_order_settlement v, bounds b
          WHERE v.store_id = $4
            AND v.delivered_at >= b.start_at AND v.delivered_at < b.end_at
          GROUP BY 1
       )
       SELECT to_char(d.day, 'YYYY-MM-DD') AS date,
              COALESCE(p.orders_placed, 0) AS orders_placed,
              COALESCE(v.delivered_orders, 0) AS delivered_orders,
              COALESCE(v.revenue, 0.00)::text AS revenue
         FROM days d
         LEFT JOIN placed p ON p.day = d.day
         LEFT JOIN delivered v ON v.day = d.day
        ORDER BY d.day`,
      [range.from, range.to, DEFAULT_TIMEZONE, storeId],
    );
    return rows;
  }

  /**
   * Top delivered variants in range by line revenue. Snapshot
   * names ride the grouping, so a renamed product keeps the
   * name it sold under; quantity is fulfilled where weighed.
   */
  async storeTopProducts(
    client: TxClient,
    storeId: string,
    range: ReportDateRange,
  ): Promise<StoreTopProductRow[]> {
    const { rows } = await client.query<StoreTopProductRow>(
      `${BOUNDS}
       SELECT i.variant_id,
              i.product_name_en, i.product_name_ne,
              i.variant_name_en, i.variant_name_ne,
              i.unit::text AS unit,
              count(DISTINCT i.order_id)::int AS orders,
              SUM(COALESCE(i.quantity_fulfilled, i.quantity))::text AS quantity,
              SUM(i.line_total)::text AS revenue
         FROM orders o
         JOIN order_items i ON i.order_id = o.id, bounds b
        WHERE o.store_id = $4
          AND o.status = 'delivered'
          AND o.delivered_at >= b.start_at AND o.delivered_at < b.end_at
        GROUP BY i.variant_id, i.product_name_en, i.product_name_ne,
                 i.variant_name_en, i.variant_name_ne, i.unit
        ORDER BY SUM(i.line_total) DESC,
                 SUM(COALESCE(i.quantity_fulfilled, i.quantity)) DESC,
                 i.product_name_en, i.variant_id
        LIMIT $5`,
      [range.from, range.to, DEFAULT_TIMEZONE, storeId, TOP_PRODUCTS_CAP],
    );
    return rows;
  }

  /**
   * Per-rider rows: deliveries/earnings in range beside COD
   * outstanding now. A rider appears with either; the window
   * count carries the true total past the cap.
   */
  async riderRows(client: TxClient, range: ReportDateRange): Promise<RiderReportRow[]> {
    const { rows } = await client.query<RiderReportRow>(
      `${BOUNDS},
       activity AS (
         SELECT o.rider_id,
                count(*)::int AS deliveries,
                COALESCE(SUM(e.total_amount), 0.00) AS earnings
           FROM orders o
           LEFT JOIN rider_earnings e ON e.order_id = o.id, bounds b
          WHERE o.status = 'delivered'
            AND o.rider_id IS NOT NULL
            AND o.delivered_at >= b.start_at AND o.delivered_at < b.end_at
          GROUP BY o.rider_id
       )
       SELECT bal.rider_id,
              COALESCE(a.deliveries, 0) AS deliveries,
              COALESCE(a.earnings, 0.00)::text AS earnings,
              round(bal.cod_outstanding, 2)::text AS cod_outstanding,
              count(*) OVER ()::int AS total
         FROM v_rider_balance bal
         LEFT JOIN activity a ON a.rider_id = bal.rider_id
        WHERE a.rider_id IS NOT NULL OR bal.cod_outstanding <> 0
        ORDER BY COALESCE(a.deliveries, 0) DESC,
                 COALESCE(a.earnings, 0.00) DESC,
                 bal.rider_id
        LIMIT $4`,
      [range.from, range.to, DEFAULT_TIMEZONE, RIDER_REPORT_ROW_CAP],
    );
    return rows;
  }

  /** Headline rider totals; COD outstanding is current, all riders. */
  async ridersSummary(client: TxClient, range: ReportDateRange): Promise<RidersSummaryRow> {
    const { rows } = await client.query<RidersSummaryRow>(
      `${BOUNDS},
       activity AS (
         SELECT o.rider_id, e.total_amount
           FROM orders o
           LEFT JOIN rider_earnings e ON e.order_id = o.id, bounds b
          WHERE o.status = 'delivered'
            AND o.rider_id IS NOT NULL
            AND o.delivered_at >= b.start_at AND o.delivered_at < b.end_at
       )
       SELECT (SELECT count(*)::int FROM activity) AS deliveries,
              (SELECT COALESCE(SUM(total_amount), 0.00)::text FROM activity) AS earnings,
              (SELECT count(DISTINCT rider_id)::int FROM activity) AS active_riders,
              round(COALESCE((SELECT SUM(cod_outstanding) FROM v_rider_balance), 0), 2)::text
                AS cod_outstanding,
              (SELECT count(*)::int FROM v_rider_balance
                WHERE cod_outstanding <> 0) AS riders_with_cod_outstanding`,
      [range.from, range.to, DEFAULT_TIMEZONE],
    );
    const row = rows[0];
    if (row === undefined) throw new Error('riders report summary returned no row');
    return row;
  }
}
