import { Errors } from '../../common/errors/app-error.js';
import { decodeCursor } from '../../common/pagination/pagination.js';
import type {
  Settlement,
  SettlementCandidate,
  SettlementCandidatesSummary,
  SettlementItem,
} from '../../openapi/schemas/settlement.schema.js';
import type {
  SettlementCandidateRow,
  SettlementCandidatesSummaryRow,
  SettlementItemRow,
  SettlementRow,
} from './settlement.repository.js';

/**
 * Wire rendering shared by the admin and store settlement
 * surfaces (T6.09): one shape per fact, whichever surface
 * answers it. No bank details exist on `stores` to mask; the
 * `reference` is the admin's transaction reference, shown to
 * the store it paid.
 */

export function toSettlementWire(row: SettlementRow): Settlement {
  return {
    id: row.id,
    storeId: row.store_id,
    store: {
      id: row.store_id,
      nameEn: row.store_name_en,
      nameNe: row.store_name_ne,
      slug: row.store_slug,
    },
    periodStart: row.period_start,
    periodEnd: row.period_end,
    grossAmount: row.gross_amount,
    commissionAmount: row.commission_amount,
    refundAmount: row.refund_amount,
    adjustment: row.adjustment,
    netAmount: row.net_amount,
    status: row.status,
    reference: row.reference,
    note: row.note,
    failureReason: row.failure_reason,
    ordersCount: row.orders_count,
    createdAt: row.created_at.toISOString(),
    processedAt: row.processed_at?.toISOString() ?? null,
  };
}

export function toSettlementItemWire(row: SettlementItemRow): SettlementItem {
  return {
    id: row.id,
    orderId: row.order_id,
    orderNumber: row.order_number,
    deliveredAt: row.delivered_at?.toISOString() ?? null,
    grossAmount: row.gross_amount,
    commissionAmount: row.commission_amount,
    netAmount: row.net_amount,
    releasedAt: row.released_at?.toISOString() ?? null,
  };
}

export function toCandidateWire(row: SettlementCandidateRow): SettlementCandidate {
  return {
    orderId: row.order_id,
    orderNumber: row.order_number,
    deliveredAt: row.delivered_at.toISOString(),
    paymentMethod: row.payment_method,
    paymentStatus: row.payment_status,
    grossAmount: row.gross_amount,
    commissionAmount: row.commission_amount,
    storeNetAmount: row.store_net_amount,
    customerTotal: row.customer_total,
    deliveryFee: row.delivery_fee,
    deliveryDiscount: row.delivery_discount,
    riderFee: row.rider_fee,
    deliveryMargin: row.delivery_margin,
    refundedAmount: row.refunded_amount,
    pendingRefundAmount: row.pending_refund_amount,
    netAfterRefundsAmount: row.net_after_refunds_amount,
  };
}

export function toCandidatesSummaryWire(
  row: SettlementCandidatesSummaryRow,
): SettlementCandidatesSummary {
  return {
    orderCount: row.order_count,
    grossAmount: row.gross_amount,
    commissionAmount: row.commission_amount,
    storeNetAmount: row.store_net_amount,
    refundedAmount: row.refunded_amount,
    netAfterRefundsAmount: row.net_after_refunds_amount,
  };
}

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CURSOR_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

/** Shape check only; a malformed id is a nonexistent settlement, not a 422. */
export function isSettlementIdShape(id: string): boolean {
  return UUID_SHAPE.test(id);
}

/** Decodes a settlement-list cursor, refusing anything the lists did not mint. */
export function parseSettlementCursor(raw: string | undefined): { c: string; id: string } | null {
  if (raw === undefined) return null;
  const cursor = decodeCursor<{ c: string; id: string }>(raw, {
    c: 'string',
    id: 'string',
  });
  if (!(CURSOR_TIMESTAMP.test(cursor.c) && UUID_SHAPE.test(cursor.id))) {
    throw Errors.validation([{ field: 'cursor', rule: 'cursor_invalid' }]);
  }
  return cursor;
}
