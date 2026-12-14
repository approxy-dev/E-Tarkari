import { Injectable } from '@nestjs/common';
import type {
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  ProductUnit,
  RiderStatus,
} from '@etarkari/shared/enums';
import type { Row, TxClient } from '../../db/db.service.js';

/**
 * The delivery-execution statements (T6.06), recorded in
 * `docs/phase6-notes.md` §6.
 *
 * Lock order is the dispatch design, extended: **order row
 * first**, then the assignment row, then the rider row. Every
 * delivery writer takes it — pickup, verify, delivered, drop,
 * failure report/confirm — so a drop racing a pickup, or a
 * confirm racing a delivery, serialises on the order instead of
 * deadlocking on each other's assignment/rider rows. The DB
 * transition guard and effects triggers remain the backstop and
 * do the consequential work; no statement here writes an
 * earning, a payment, a refund or a rider status.
 *
 * The current-order select is the one place customer facts are
 * read for a rider: recipient name (rendered first-name-only),
 * phone (masked by the service until pickup), drop address and
 * pin. The delivery code hash is selected only on the locked
 * judging row, never on a rendering row, so it cannot leak
 * through a response shape.
 */

/** The order facts a delivery write judges, under the order row lock. */
export interface DeliveryOrderRow extends Row {
  id: string;
  order_number: string;
  store_id: string;
  rider_id: string | null;
  status: OrderStatus;
  payment_method: PaymentMethod;
  payment_status: PaymentStatus;
  total: string;
  delivery_code_hash: string | null;
  delivery_verified_at: Date | null;
  delivery_code_attempts: number;
  picked_up_at: Date | null;
  delivered_at: Date | null;
  cancellation_reason: string | null;
  delivery_failure_reported_at: Date | null;
  delivery_failure_reported_by: string | null;
  delivery_failure_reason: string | null;
}

/** One active delivery as the current-order read renders it. */
export interface CurrentOrderRow extends Row {
  order_id: string;
  order_number: string;
  status: OrderStatus;
  store_id: string;
  store_name_en: string;
  store_name_ne: string;
  store_address_text: string;
  store_latitude: number;
  store_longitude: number;
  store_phone: string;
  recipient_name: string;
  recipient_phone: string;
  delivery_address_text: string;
  delivery_latitude: number;
  delivery_longitude: number;
  delivery_instructions: string | null;
  delivery_distance_m: number | null;
  payment_method: PaymentMethod;
  payment_status: PaymentStatus;
  order_total: string;
  rider_fee_estimate: string;
  ready_at: Date | null;
  picked_up_at: Date | null;
  delivery_verified_at: Date | null;
  delivery_failure_reported_at: Date | null;
  delivery_failure_reason: string | null;
}

/** One order line as the rider's items summary renders it. */
export interface DeliveryItemRow extends Row {
  product_name_en: string;
  product_name_ne: string;
  variant_name_en: string;
  variant_name_ne: string;
  unit: ProductUnit;
  quantity: string;
  quantity_fulfilled: string | null;
}

/** The caller's assignment on an order, locked, for drop judging. */
export interface DeliveryAssignmentRow extends Row {
  id: string;
  status: string;
  cancel_reason: string | null;
}

/** Money facts read back after the delivered transition's DB effects. */
export interface DeliveryCompletionRow extends Row {
  delivered_at: Date;
  payment_status: PaymentStatus;
  order_total: string;
  rider_fee: string;
  cod_collected: string;
}

/** The live store plus the caller's staff role (the store-orders shape). */
export interface DeliveryStoreRow extends Row {
  id: string;
  owner_id: string;
  staff_role: 'manager' | 'staff' | null;
}

const CURRENT_SELECT = `
  SELECT o.id AS order_id, o.order_number::text AS order_number, o.status,
         s.id AS store_id, s.name_en AS store_name_en, s.name_ne AS store_name_ne,
         s.address_text AS store_address_text,
         ST_Y(s.location::geometry) AS store_latitude,
         ST_X(s.location::geometry) AS store_longitude,
         s.phone AS store_phone,
         o.recipient_name, o.recipient_phone, o.delivery_address_text,
         ST_Y(o.delivery_location::geometry) AS delivery_latitude,
         ST_X(o.delivery_location::geometry) AS delivery_longitude,
         o.delivery_instructions, o.delivery_distance_m,
         o.payment_method, o.payment_status,
         o.total::text AS order_total,
         (round(o.delivery_fee * r.rider_commission_rate / 100, 2)
           + r.per_delivery_bonus)::text AS rider_fee_estimate,
         o.ready_at, o.picked_up_at, o.delivery_verified_at,
         o.delivery_failure_reported_at, o.delivery_failure_reason
    FROM orders o
    JOIN stores s ON s.id = o.store_id
    JOIN riders r ON r.id = o.rider_id`;

@Injectable()
export class DeliveryRepository {
  /** The order, locked `FOR UPDATE` — delivery's serialisation point. */
  async lockOrder(client: TxClient, orderId: string): Promise<DeliveryOrderRow | null> {
    const { rows } = await client.query<DeliveryOrderRow>(
      `SELECT id, order_number::text AS order_number, store_id, rider_id, status,
              payment_method, payment_status, total::text AS total,
              delivery_code_hash, delivery_verified_at, delivery_code_attempts,
              picked_up_at, delivered_at, cancellation_reason,
              delivery_failure_reported_at, delivery_failure_reported_by,
              delivery_failure_reason
         FROM orders WHERE id = $1 FOR UPDATE`,
      [orderId],
    );
    return rows[0] ?? null;
  }

  /**
   * The caller's live-or-dropped assignment on the order, locked:
   * the accepted row a drop cancels, or the cancelled
   * `rider_drop` row a drop retry answers idempotently from.
   * Other decided rows are history and are not returned.
   */
  async lockOwnAssignment(
    client: TxClient,
    orderId: string,
    riderId: string,
  ): Promise<DeliveryAssignmentRow | null> {
    const { rows } = await client.query<DeliveryAssignmentRow>(
      `SELECT id, status, cancel_reason
         FROM rider_assignments
        WHERE order_id = $1 AND rider_id = $2
          AND (status = 'accepted'
               OR (status = 'cancelled' AND cancel_reason = 'rider_drop'))
        ORDER BY offered_at DESC, id DESC
        LIMIT 1
        FOR UPDATE`,
      [orderId, riderId],
    );
    return rows[0] ?? null;
  }

  /** The order's accepted assignment, locked (failure confirm). */
  async lockAcceptedAssignment(
    client: TxClient,
    orderId: string,
  ): Promise<DeliveryAssignmentRow | null> {
    const { rows } = await client.query<DeliveryAssignmentRow>(
      `SELECT id, status, cancel_reason
         FROM rider_assignments
        WHERE order_id = $1 AND status = 'accepted'
        FOR UPDATE`,
      [orderId],
    );
    return rows[0] ?? null;
  }

  /** The rider row, locked — last in the lock order. */
  async lockRider(
    client: TxClient,
    riderId: string,
  ): Promise<{ id: string; status: RiderStatus } | null> {
    const { rows } = await client.query<{ id: string; status: RiderStatus }>(
      `SELECT id, status FROM riders WHERE id = $1 FOR UPDATE`,
      [riderId],
    );
    return rows[0] ?? null;
  }

  /** The rider's availability as the DB effects left it. */
  async riderStatus(client: TxClient, riderId: string): Promise<RiderStatus | null> {
    const { rows } = await client.query<{ status: RiderStatus }>(
      `SELECT status FROM riders WHERE id = $1`,
      [riderId],
    );
    return rows[0]?.status ?? null;
  }

  /**
   * The rider's active delivery (`rider_assigned`/`picked_up`),
   * oldest first. The busy invariant admits one; the ordering
   * only decides which an inconsistent second row would show.
   */
  async currentOrder(client: TxClient, riderId: string): Promise<CurrentOrderRow | null> {
    const { rows } = await client.query<CurrentOrderRow>(
      `${CURRENT_SELECT}
        WHERE o.rider_id = $1
          AND o.status IN ('rider_assigned', 'picked_up')
        ORDER BY o.ready_at NULLS LAST, o.placed_at, o.id
        LIMIT 1`,
      [riderId],
    );
    return rows[0] ?? null;
  }

  /** One order in current-order shape, for mutation answers. */
  async currentOrderById(client: TxClient, orderId: string): Promise<CurrentOrderRow | null> {
    const { rows } = await client.query<CurrentOrderRow>(`${CURRENT_SELECT} WHERE o.id = $1`, [
      orderId,
    ]);
    return rows[0] ?? null;
  }

  /** The order's lines, snapshot names, in placement order. */
  async orderItems(client: TxClient, orderId: string): Promise<DeliveryItemRow[]> {
    const { rows } = await client.query<DeliveryItemRow>(
      `SELECT product_name_en, product_name_ne, variant_name_en, variant_name_ne,
              unit, quantity::text AS quantity,
              quantity_fulfilled::text AS quantity_fulfilled
         FROM order_items WHERE order_id = $1 ORDER BY id`,
      [orderId],
    );
    return rows;
  }

  /**
   * Moves the locked order to its next status. The status
   * predicate repeats the service's judgement as the backstop.
   * Cancelling stamps `cancelled_by`/`cancellation_reason` (the
   * DB CHECK demands the reason; `cancelled_at` is the trigger's
   * stamp). Every other effect — timestamps, earning, COD
   * payment, refund, rider-free, history — is the triggers'.
   */
  async transition(
    client: TxClient,
    order: {
      orderId: string;
      fromStatus: OrderStatus;
      toStatus: OrderStatus;
      actorId: string;
      cancellationReason: string | null;
    },
  ): Promise<number> {
    const { rowCount } = await client.query(
      `UPDATE orders
          SET status = $3::order_status,
              cancelled_by = CASE WHEN $3 = 'cancelled' THEN $4::uuid
                                  ELSE cancelled_by END,
              cancellation_reason = CASE WHEN $3 = 'cancelled' THEN $5
                                         ELSE cancellation_reason END
        WHERE id = $1 AND status = $2::order_status`,
      [order.orderId, order.fromStatus, order.toStatus, order.actorId, order.cancellationReason],
    );
    return rowCount ?? 0;
  }

  /** Stamps `delivery_verified_at` once; returns the stamp. */
  async stampVerified(client: TxClient, orderId: string): Promise<Date | null> {
    const { rows } = await client.query<{ delivery_verified_at: Date }>(
      `UPDATE orders SET delivery_verified_at = now()
        WHERE id = $1 AND delivery_verified_at IS NULL
        RETURNING delivery_verified_at`,
      [orderId],
    );
    return rows[0]?.delivery_verified_at ?? null;
  }

  /**
   * Spends one wrong-code attempt, returning the new count. Runs
   * in the transaction that audits the failure and commits even
   * though the response is an error — the count is the lockout
   * authority (0013), so it must survive the refusal.
   */
  async incrementCodeAttempts(client: TxClient, orderId: string): Promise<number> {
    const { rows } = await client.query<{ delivery_code_attempts: number }>(
      `UPDATE orders
          SET delivery_code_attempts = delivery_code_attempts + 1
        WHERE id = $1
        RETURNING delivery_code_attempts`,
      [orderId],
    );
    return rows[0]?.delivery_code_attempts ?? 0;
  }

  /** Stamps (or restamps) the failed-delivery report triple. */
  async stampFailureReport(
    client: TxClient,
    orderId: string,
    reportedBy: string,
    reason: string,
  ): Promise<void> {
    await client.query(
      `UPDATE orders
          SET delivery_failure_reported_at = now(),
              delivery_failure_reported_by = $2,
              delivery_failure_reason = $3
        WHERE id = $1`,
      [orderId, reportedBy, reason],
    );
  }

  /**
   * Records why the drop trigger cancelled the accepted
   * assignment. The status flip is the trigger's; the reason is
   * written after it, under the locks, so the 0013 CHECK (reason
   * only on cancelled rows) holds at every instant.
   */
  async markAssignmentCancelReason(
    client: TxClient,
    assignmentId: string,
    reason: 'rider_drop' | 'delivery_failed',
  ): Promise<void> {
    await client.query(
      `UPDATE rider_assignments SET cancel_reason = $2
        WHERE id = $1 AND status = 'cancelled'`,
      [assignmentId, reason],
    );
  }

  /**
   * Cancels the order's accepted assignment with its reason
   * (failure confirm: the cancel trigger frees the rider but
   * leaves the assignment accepted, unlike the drop path).
   */
  async cancelAcceptedAssignment(
    client: TxClient,
    orderId: string,
    reason: 'delivery_failed',
  ): Promise<number> {
    const { rowCount } = await client.query(
      `UPDATE rider_assignments
          SET status = 'cancelled', responded_at = now(), cancel_reason = $2
        WHERE order_id = $1 AND status = 'accepted'`,
      [orderId, reason],
    );
    return rowCount ?? 0;
  }

  /** Money facts after delivery, as the DB effects recorded them. */
  async completionFacts(client: TxClient, orderId: string): Promise<DeliveryCompletionRow | null> {
    const { rows } = await client.query<DeliveryCompletionRow>(
      `SELECT o.delivered_at, o.payment_status,
              o.total::text AS order_total,
              o.rider_fee::text AS rider_fee,
              COALESCE((SELECT SUM(p.amount) FROM payments p
                         WHERE p.order_id = o.id AND p.method = 'cod'
                           AND p.status = 'paid'), 0)::numeric(12,2)::text
                AS cod_collected
         FROM orders o WHERE o.id = $1`,
      [orderId],
    );
    return rows[0] ?? null;
  }

  /**
   * The refund the cancellation trigger queued (`order_status_
   * effects` reasons it `'order cancelled'`), latest first, or
   * null when nothing was prepaid. Judged after the transition
   * inside the same transaction.
   */
  async cancellationRefundAmount(client: TxClient, orderId: string): Promise<string | null> {
    const { rows } = await client.query<{ amount: string }>(
      `SELECT amount::text AS amount FROM refunds
        WHERE order_id = $1 AND reason = 'order cancelled'
        ORDER BY created_at DESC, id DESC
        LIMIT 1`,
      [orderId],
    );
    return rows[0]?.amount ?? null;
  }

  /** The live store + caller's staff role, inside the confirm transaction. */
  async findStoreTx(
    client: TxClient,
    storeId: string,
    callerId: string,
  ): Promise<DeliveryStoreRow | null> {
    const { rows } = await client.query<DeliveryStoreRow>(
      `SELECT s.id, s.owner_id, ss.role AS staff_role
         FROM stores s
         LEFT JOIN store_staff ss ON ss.store_id = s.id AND ss.user_id = $2
        WHERE s.id = $1 AND s.deleted_at IS NULL`,
      [storeId, callerId],
    );
    return rows[0] ?? null;
  }
}
