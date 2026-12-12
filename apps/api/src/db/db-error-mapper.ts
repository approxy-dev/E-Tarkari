import type { ErrorCode } from '@etarkari/shared/constants';

/**
 * Maps PostgreSQL errors to stable error codes.
 *
 * Two mechanisms (the schema uses both):
 *  1. Custom exceptions raised by DB functions with `RAISE EXCEPTION` and a
 *     message like `OUT_OF_STOCK: ...` — that prefix is the code.
 *  2. Named constraints (e.g. `orders_uq_idempotency`) that the triggers rely on.
 *
 * Anything unrecognised becomes INTERNAL_ERROR and is logged with full detail,
 * never exposed to the client (Playbook 2.2 #5).
 */

/** Raised by Table_05.sql functions. Kept in sync with the SQL suite. */
const SQLSTATE_TO_CODE: Record<string, ErrorCode> = {
  '23505': 'VALIDATION_ERROR', // unique_violation (unmapped ones)
  '23503': 'VALIDATION_ERROR', // foreign_key_violation
  '23514': 'VALIDATION_ERROR', // check_violation
  '22P02': 'VALIDATION_ERROR', // invalid_text_representation
  '40001': 'INTERNAL_ERROR', // serialization_failure -> retried by withTx
  '40P01': 'INTERNAL_ERROR', // deadlock_detected -> retried by withTx
};

const CONSTRAINT_TO_CODE: Array<[RegExp, ErrorCode]> = [
  [/inventory/i, 'OUT_OF_STOCK'],
  [/uq_order_idem|idempotency/i, 'VALIDATION_ERROR'],
  [/offer|redemption|coupon/i, 'COUPON_INVALID'],
  [/wallet/i, 'VALIDATION_ERROR'],
  [/users_phone/i, 'PHONE_TAKEN'],
  [/users_email/i, 'EMAIL_TAKEN'],
];

const MESSAGE_PREFIX_TO_CODE: Array<[RegExp, ErrorCode]> = [
  [/^OUT_OF_STOCK/i, 'OUT_OF_STOCK'],
  [/^STORE_CLOSED/i, 'STORE_CLOSED'],
  [/^STORE_NOT_APPROVED/i, 'STORE_NOT_APPROVED'],
  [/^OUT_OF_RANGE/i, 'OUT_OF_RANGE'],
  [/^MIN_ORDER/i, 'MIN_ORDER_NOT_MET'],
  [/^QTY_STEP/i, 'QTY_STEP_INVALID'],
  [/^QTY_MIN/i, 'QTY_MIN_INVALID'],
  [/^QTY_MAX/i, 'QTY_MAX_INVALID'],
  [/^COUPON_EXPIRED/i, 'COUPON_EXPIRED'],
  [/^COUPON_LIMIT/i, 'COUPON_LIMIT_REACHED'],
  [/^COUPON/i, 'COUPON_INVALID'],
  [/^WEIGHT_TOLERANCE/i, 'WEIGHT_TOLERANCE_EXCEEDED'],
  [/^DELIVERY_CODE/i, 'DELIVERY_CODE_INVALID'],
  [/^INVALID_ORDER_STATE|illegal order transition/i, 'INVALID_ORDER_STATE'],
  [/^PAYMENT_AMOUNT/i, 'PAYMENT_AMOUNT_MISMATCH'],
  [/^ORDER_NOT_PAYABLE/i, 'ORDER_NOT_PAYABLE'],
  [/^ACCOUNT_SUSPENDED/i, 'ACCOUNT_SUSPENDED'],
];

export interface MappedDbError {
  code: ErrorCode;
  /** True when the caller may safely retry (serialization failure, deadlock). */
  retryable: boolean;
  /** Original detail for logs. Never sent to the client. */
  detail: string;
}

interface PgLikeError {
  code?: string;
  constraint?: string;
  message?: string;
  detail?: string;
}

/** Maps a caught database error. Pure function: safe to unit-test. */
export function mapDbError(error: unknown): MappedDbError {
  const pgError = error as PgLikeError;
  const sqlstate = pgError?.code ?? '';
  const message = pgError?.message ?? (error instanceof Error ? error.message : String(error));
  const constraint = pgError?.constraint ?? '';

  for (const [pattern, code] of MESSAGE_PREFIX_TO_CODE) {
    if (pattern.test(message)) {
      return { code, retryable: false, detail: message };
    }
  }

  if (constraint) {
    for (const [pattern, code] of CONSTRAINT_TO_CODE) {
      if (pattern.test(constraint)) {
        return { code, retryable: false, detail: message };
      }
    }
  }

  const retryable = sqlstate === '40001' || sqlstate === '40P01';
  const fallback = SQLSTATE_TO_CODE[sqlstate];
  return {
    code: fallback ?? 'INTERNAL_ERROR',
    retryable,
    detail: `${sqlstate || 'no-sqlstate'}: ${message}`,
  };
}
