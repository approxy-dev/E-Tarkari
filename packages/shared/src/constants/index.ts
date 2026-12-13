/**
 * Stable error codes: the contract between the API and every client
 * (Playbook 2.2). The server sends a code; the client renders text from its
 * own dictionary. ADDITIONS ARE FINE, RENAMES ARE BREAKING.
 */
export const ERROR_CODES = [
  'INTERNAL_ERROR',
  'VALIDATION_ERROR',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'RATE_LIMITED',
  'OUT_OF_STOCK',
  'STORE_CLOSED',
  'STORE_NOT_APPROVED',
  'OUT_OF_RANGE',
  'MIN_ORDER_NOT_MET',
  'QTY_STEP_INVALID',
  'QTY_MIN_INVALID',
  'QTY_MAX_INVALID',
  'PRICE_CHANGED',
  'COUPON_INVALID',
  'COUPON_EXPIRED',
  'COUPON_LIMIT_REACHED',
  'PAYMENT_FAILED',
  'PAYMENT_AMOUNT_MISMATCH',
  'ORDER_NOT_PAYABLE',
  'INVALID_ORDER_STATE',
  'WEIGHT_TOLERANCE_EXCEEDED',
  'DELIVERY_CODE_INVALID',
  'ACCOUNT_SUSPENDED',
  'OTP_LOCKED',
  'KYC_REQUIRED',
  'EMAIL_TAKEN',
  'PHONE_TAKEN',

  // ---- Phase 2: identity and access -------------------------------------
  'INVALID_CREDENTIALS',
  'OTP_INVALID',
  'REFRESH_INVALID',
  'REFRESH_REUSED',
  'ACCOUNT_UNAVAILABLE',
  'MFA_REQUIRED',
  'MFA_INVALID',
  'CSRF_INVALID',
  'ACCOUNT_HAS_ACTIVE_ORDERS',
  'ADDRESS_LIMIT_REACHED',
  'ADDRESS_DEFAULT_CONFLICT',
  'ROLE_IMMUTABLE',
  'ROLE_MISMATCH',
  'RELATED_RECORD_NOT_FOUND',
  'DB_TIMEOUT',
  'NOT_IMPLEMENTED',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && (ERROR_CODES as readonly string[]).includes(value);
}

/** The one error envelope every endpoint returns. */
export interface ApiErrorBody {
  statusCode: number;
  code: ErrorCode;
  messageKey: string;
  /**
   * Values are interpolated into the client's translated message.
   * `fields` is the one structured entry: `[{ field, rule }]` for a validation
   * failure. It names the field and the rule, never the submitted value.
   */
  params?: Record<string, string | number | ValidationFieldError[]>;
  requestId: string;
}

/** A validation failure, described by field name and rule only. */
export interface ValidationFieldError {
  field: string;
  rule: string;
}

export const API_ERROR_STATUS: Record<ErrorCode, number> = {
  INTERNAL_ERROR: 500,
  VALIDATION_ERROR: 422,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  RATE_LIMITED: 429,
  OUT_OF_STOCK: 409,
  STORE_CLOSED: 409,
  STORE_NOT_APPROVED: 409,
  OUT_OF_RANGE: 422,
  MIN_ORDER_NOT_MET: 422,
  QTY_STEP_INVALID: 422,
  QTY_MIN_INVALID: 422,
  QTY_MAX_INVALID: 422,
  PRICE_CHANGED: 409,
  COUPON_INVALID: 422,
  COUPON_EXPIRED: 422,
  COUPON_LIMIT_REACHED: 409,
  PAYMENT_FAILED: 402,
  PAYMENT_AMOUNT_MISMATCH: 409,
  ORDER_NOT_PAYABLE: 409,
  INVALID_ORDER_STATE: 409,
  WEIGHT_TOLERANCE_EXCEEDED: 422,
  DELIVERY_CODE_INVALID: 422,
  ACCOUNT_SUSPENDED: 403,
  OTP_LOCKED: 429,
  KYC_REQUIRED: 403,
  EMAIL_TAKEN: 409,
  PHONE_TAKEN: 409,

  // ---- Phase 2: identity and access -------------------------------------
  // 401 for anything the client could fix by authenticating again; 403 only
  // when the identity is known and the action is refused.
  INVALID_CREDENTIALS: 401,
  OTP_INVALID: 401,
  REFRESH_INVALID: 401,
  REFRESH_REUSED: 401,
  ACCOUNT_UNAVAILABLE: 401,
  MFA_REQUIRED: 401,
  MFA_INVALID: 401,
  CSRF_INVALID: 403,
  ACCOUNT_HAS_ACTIVE_ORDERS: 409,
  ADDRESS_LIMIT_REACHED: 409,
  ADDRESS_DEFAULT_CONFLICT: 409,
  ROLE_IMMUTABLE: 409,
  ROLE_MISMATCH: 409,
  RELATED_RECORD_NOT_FOUND: 409,
  // The database gave up rather than the request being wrong: retryable.
  DB_TIMEOUT: 503,
  NOT_IMPLEMENTED: 501,
};

/** Nepal mobile numbers: 98XXXXXXXX / 97XXXXXXXX / 96XXXXXXXX, optionally +977. */
export const NEPAL_MOBILE_REGEX = /^(?:\+?977[- ]?)?(?:98|97|96)\d{8}$/;

/** Normalizes to E.164 (+97798XXXXXXXX). Returns null when the number is not Nepali mobile. */
export function normalizeNepaliPhone(input: string): string | null {
  const digits = input.replace(/[\s\-()]/g, '');
  if (!NEPAL_MOBILE_REGEX.test(digits)) return null;
  const national = digits.replace(/^\+?977/, '');
  return `+977${national}`;
}

/** Formats +9779812345678 for display: 981-234-5678. */
export function formatNepaliPhone(e164: string): string {
  const national = e164.replace(/^\+977/, '');
  if (national.length !== 10) return e164;
  return `${national.slice(0, 3)}-${national.slice(3, 6)}-${national.slice(6)}`;
}

/** Nepal bounding box, used to reject impossible map pins. */
export const NEPAL_BOUNDS = {
  minLat: 26.3,
  maxLat: 30.5,
  minLng: 80.0,
  maxLng: 88.3,
} as const;

export function isInsideNepal(lat: number, lng: number): boolean {
  return (
    lat >= NEPAL_BOUNDS.minLat &&
    lat <= NEPAL_BOUNDS.maxLat &&
    lng >= NEPAL_BOUNDS.minLng &&
    lng <= NEPAL_BOUNDS.maxLng
  );
}

/** Nepal is a single timezone; the column stays for future markets. */
export const DEFAULT_TIMEZONE = 'Asia/Kathmandu';

/** Dev-only fixed OTP marker. Production config validation must reject it (Playbook 2.4 pitfall). */
export const DEV_FIXED_OTP = '123456';
