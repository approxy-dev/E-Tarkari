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
  'ACCOUNT_STATUS_CONFLICT',
  'ADDRESS_LIMIT_REACHED',
  'ADDRESS_DEFAULT_CONFLICT',
  'ROLE_IMMUTABLE',
  'ROLE_MISMATCH',
  'RELATED_RECORD_NOT_FOUND',
  'DB_TIMEOUT',
  // Database unreachable (connection refused/reset, cannot-connect,
  // too many connections): retryable 503, distinct from a bug's 500
  // so clients/alerts can tell "DB down, retry" from INTERNAL_ERROR.
  'SERVICE_UNAVAILABLE',
  'NOT_IMPLEMENTED',

  // ---- Phase 3: stores and catalog --------------------------------------
  'SLUG_TAKEN',
  'STORE_HAS_OPEN_ORDERS',
  'STORE_STAFF_EXISTS',
  'PRODUCT_NAME_TAKEN',
  'VARIANT_NAME_TAKEN',
  'VARIANT_SKU_TAKEN',
  'STORE_STATUS_CONFLICT',

  // ---- Phase 4: discovery, cart, checkout, orders, offers ----------------
  'FAVORITE_LIMIT_REACHED',
  'CART_LIMIT_REACHED',
  // Checkout quote verdicts (T4.05). The quote is advisory and answers
  // 200 with these in `verdicts`; placement (T4.07) throws the same
  // codes, so a client renders one dictionary entry for both.
  'COUPON_NOT_APPLICABLE',
  'COUPON_FIRST_ORDER_ONLY',
  'COUPON_MIN_ORDER_NOT_MET',
  'ITEM_UNAVAILABLE',
  'DELIVERY_UNAVAILABLE',
  // Named by the roadmap for T5.01; the wallet trigger's prose
  // (`wallet balance cannot go negative`) is mapped in T4.05 (G3),
  // so the code lands here and T5.01 reuses it.
  'INSUFFICIENT_WALLET_BALANCE',
  // Offers CRUD (T4.06): a coupon code already taken anywhere
  // (`uq_offer_code` is global on `upper(code)`), and an admin
  // approve/reject transition the offer's approval state forbids.
  'COUPON_CODE_TAKEN',
  'OFFER_STATUS_CONFLICT',
  // Order placement (T4.07): the chosen payment method is switched
  // off platform-wide (`cod_enabled`), and an Idempotency-Key was
  // replayed with a different order than the one it first placed.
  'PAYMENT_METHOD_UNAVAILABLE',
  'IDEMPOTENCY_CONFLICT',
  // Store order operations (T4.09): marking an order ready while a
  // line still has no weighed/packed quantity. Distinct from
  // INVALID_ORDER_STATE (the transition itself is legal from
  // `preparing`) so the packing client can highlight the unweighed
  // lines instead of reporting a state error.
  'ORDER_ITEMS_UNWEIGHED',

  // ---- Phase 5: payments, wallet, refunds (T5.01) ------------------------
  // The 0008 transition guards refuse illegal payment/refund walks
  // (paid -> pending, processed -> failed, a forged refunded payment).
  // Like STORE/OFFER_STATUS_CONFLICT, the current status is the conflict.
  'PAYMENT_STATUS_CONFLICT',
  'REFUND_STATUS_CONFLICT',
  // Provider go-live (T11.05): the online provider could not be
  // reached or refused the initiation/lookup/refund call. 502,
  // retryable, and distinct from PAYMENT_FAILED (the customer
  // payment itself failed) and PAYMENT_METHOD_UNAVAILABLE (the
  // method is switched off): the attempt is marked failed and a
  // fresh initiation is the retry.
  'PAYMENT_PROVIDER_UNAVAILABLE',
  // Returns (T5.06): a claim the item's frozen policy refuses —
  // undelivered order, closed claim window, ineligible item, or
  // more than was bought across cumulative claims
  // (`guard_return_item` prose) — and a return-status walk the
  // current status forbids, like the other status conflicts.
  'RETURN_NOT_ELIGIBLE',
  'RETURN_STATUS_CONFLICT',
  // Reviews (T5.08): the order already carries its one review
  // (UNIQUE(order_id)). Distinct from INVALID_ORDER_STATE (the
  // order is not delivered yet) so the client can show the
  // existing review instead of a state error.
  'REVIEW_ALREADY_EXISTS',

  // ---- Phase 6: rider, delivery, payouts (T6.01) -------------------------
  // Rider onboarding collisions (T6.01): the citizenship/license HMAC
  // hash uniques and the vehicle-number unique, each its own 409 like
  // PHONE_TAKEN so the client can point at the field — the answer names
  // the field, never the rider who already holds the value. A second
  // onboarding for the same account is its own conflict (PATCH is the
  // edit path). KYC_REQUIRED already existed above (403).
  'CITIZENSHIP_TAKEN',
  'DRIVING_LICENSE_TAKEN',
  'VEHICLE_NUMBER_TAKEN',
  'RIDER_ALREADY_ONBOARDED',
  // KYC review (T6.02): an approve/reject/document decision the
  // current KYC status forbids (409, like STORE_STATUS_CONFLICT),
  // and approval attempted before the required documents are all
  // present and un-rejected (422; params name the missing/rejected
  // document types so the console can point at them).
  'KYC_STATUS_CONFLICT',
  'KYC_DOCUMENTS_INCOMPLETE',
  // Availability + location (T6.03): going offline (or back online)
  // while a delivery is in hand is a conflict with current state
  // (409, like the other status conflicts); going online without a
  // fresh location is fixable by sending one (422, like
  // KYC_DOCUMENTS_INCOMPLETE — params carry the freshness bound).
  'RIDER_BUSY',
  'LOCATION_REQUIRED',
  // Dispatch (T6.04): an offer that can no longer be taken — the
  // accept race's loser, an expired/cancelled/rejected offer, or
  // an order another rider (or an admin assign) already took.
  // One code for every flavour, params name the assignment/order
  // status, so the rider client just drops the card. An admin
  // manual assign to an offline rider is its own conflict: the
  // DB guard requires online and there is no override (the
  // rider must go online; busy keeps RIDER_BUSY above).
  'ASSIGNMENT_NOT_AVAILABLE',
  'RIDER_OFFLINE',
  // Delivery execution (T6.06): delivering before the handover
  // code was verified is its own conflict (the client must ask
  // for the code, not re-read state — DELIVERY_CODE_INVALID
  // already existed for a wrong code), and exhausting the
  // wrong-code attempts locks verification for the order (429,
  // like OTP_LOCKED; the failed-delivery path is the exit).
  'DELIVERY_CODE_NOT_VERIFIED',
  'DELIVERY_CODE_LOCKED',
  // Rider money (T6.08): a payout request whose bundle exceeds the
  // balance available after COD cash held and open payouts (or
  // with nothing unpaid to bundle) is 422 — remit the cash / wait
  // for earnings and the same request shape succeeds. An admin
  // process/reject the payout status forbids (double-process
  // included) is the usual 409 status conflict. A COD remittance
  // larger than the cash the rider still holds is 422 like the
  // payout bound: record at most the outstanding amount.
  'PAYOUT_EXCEEDS_BALANCE',
  'PAYOUT_STATUS_CONFLICT',
  'COD_REMITTANCE_EXCEEDS_OUTSTANDING',
  // Store settlement (T6.09): an order already settled (or being
  // settled by a concurrent batch) cannot settle again — its own
  // 409 so the admin console can drop those orders from the
  // selection and retry the rest. A process/fail the settlement
  // status forbids (paid is immutable, failed is final) is the
  // usual status conflict, like PAYOUT_STATUS_CONFLICT.
  'SETTLEMENT_CONFLICT',
  'SETTLEMENT_STATUS_CONFLICT',

  // ---- Phase 7: admin management (T7.01) -------------------------------
  // Admin-mediated anonymisation refused while money or work is still
  // open (open orders, unpaid earnings, unsettled settlement, wallet
  // balance, pending refund/return/payment). One code for every
  // blocker flavour, params.blockers names them comma-joined (the
  // KYC_DOCUMENTS_INCOMPLETE precedent); 409 like
  // ACCOUNT_HAS_ACTIVE_ORDERS, which stays the customer self-delete
  // answer.
  'ACCOUNT_ANONYMISATION_BLOCKED',
  // Platform settings (T7.02): `maintenance_mode` is on, so new order
  // placement is refused (503, like DB_TIMEOUT — retry later, the
  // request itself is fine). In-flight orders, payments and every
  // admin/store/rider flow keep working so work drains; the flag is
  // also published on `GET /app/config` for the client screen.
  'MAINTENANCE_MODE',

  // ---- Redesign Phase F: rider registration, packages, COD ------------
  // Registration submit with missing steps/documents/consent is 422
  // (fixable by completing the draft; params name what is missing);
  // editing a submitted/approved registration conflicts with its
  // state (409). A confirm-take after the 15-minute hold lapsed is
  // its own 409 so the rider app can re-list instead of guessing,
  // and the anti-hoarding cap is a 409 with the limit in params.
  // Overdue COD cash blocks going online / taking packages with 403
  // (deposit first; the deadline and amount ride in params).
  'REGISTRATION_INCOMPLETE',
  'REGISTRATION_STATUS_CONFLICT',
  'PACKAGE_RESERVATION_EXPIRED',
  'PACKAGE_LIMIT_REACHED',
  'COD_OVERDUE',
  'COD_DEPOSIT_STATUS_CONFLICT',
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
  ACCOUNT_STATUS_CONFLICT: 409,
  ADDRESS_LIMIT_REACHED: 409,
  ADDRESS_DEFAULT_CONFLICT: 409,
  ROLE_IMMUTABLE: 409,
  ROLE_MISMATCH: 409,
  RELATED_RECORD_NOT_FOUND: 409,
  // The database gave up rather than the request being wrong: retryable.
  DB_TIMEOUT: 503,
  SERVICE_UNAVAILABLE: 503,
  NOT_IMPLEMENTED: 501,

  // ---- Phase 3: stores and catalog --------------------------------------
  // A slug collision is a conflict with existing state, like PHONE_TAKEN.
  SLUG_TAKEN: 409,
  // Deleting a store with orders still in flight, and adding a staff
  // member who already staffs the store: both conflicts with state.
  STORE_HAS_OPEN_ORDERS: 409,
  STORE_STAFF_EXISTS: 409,
  // A product name collision inside one store (T3.06): the partial unique
  // index is per store, so the same name in another store is fine.
  PRODUCT_NAME_TAKEN: 409,
  // Variant name/SKU collisions inside one product (T3.07): the DB
  // uniques are (product_id, name_en) and (product_id, sku), so the
  // same name or SKU on another product is fine.
  VARIANT_NAME_TAKEN: 409,
  VARIANT_SKU_TAKEN: 409,
  // An admin store-status transition the state machine does not allow
  // from the store's current status (T3.10): approving an approved
  // store, suspending a pending one, closing a closed one.
  STORE_STATUS_CONFLICT: 409,

  // ---- Phase 4: discovery, cart, checkout, orders, offers ----------------
  // The favorites cap (T4.03), like ADDRESS_LIMIT_REACHED: a conflict
  // with the caller's own saved state, resolved by removing one first.
  FAVORITE_LIMIT_REACHED: 409,
  // The cart line cap (T4.04), same shape: a conflict with the
  // caller's own cart, resolved by removing a line first.
  CART_LIMIT_REACHED: 409,
  // Coupon verdicts (T4.05), 422 like COUPON_INVALID/COUPON_EXPIRED:
  // the code is real but this cart/customer cannot use it — no
  // eligible lines (or a free-delivery code with no fee left to
  // waive), a first-order-only offer after a prior order, or a
  // subtotal below the offer's own minimum (distinct from the
  // store's MIN_ORDER_NOT_MET, so the client can say which bar to
  // clear and by how much).
  COUPON_NOT_APPLICABLE: 422,
  COUPON_FIRST_ORDER_ONLY: 422,
  COUPON_MIN_ORDER_NOT_MET: 422,
  // A quoted/placed line whose variant or product stopped being
  // live (T4.05): a conflict with current state, like OUT_OF_STOCK.
  ITEM_UNAVAILABLE: 409,
  // The point prices no delivery for a config reason that is not
  // distance (`no_fee_tier`, T4.05): 422 like OUT_OF_RANGE.
  DELIVERY_UNAVAILABLE: 422,
  // Wallet debit beyond the balance (mapped T4.05, spent T5.04):
  // 402 like PAYMENT_FAILED — the payment method cannot cover it.
  INSUFFICIENT_WALLET_BALANCE: 402,
  // Like SLUG_TAKEN: a collision with existing state (T4.06).
  COUPON_CODE_TAKEN: 409,
  // Like STORE_STATUS_CONFLICT: an illegal approval transition (T4.06).
  OFFER_STATUS_CONFLICT: 409,
  // The method is real but switched off (T4.07, `cod_enabled`):
  // 422 like the coupon rejections — choose another method and the
  // same order places. Distinct from NOT_IMPLEMENTED (501), which
  // is a method the platform has not built at all (eSewa/Khalti).
  PAYMENT_METHOD_UNAVAILABLE: 422,
  // An Idempotency-Key replayed with a different payload (T4.07):
  // a conflict with the order that key already placed; the client
  // must mint a fresh key for a genuinely new order.
  IDEMPOTENCY_CONFLICT: 409,
  // Ready with an unweighed line (T4.09): a conflict with the
  // order's current state, like INVALID_ORDER_STATE — weigh every
  // line first and the same call succeeds.
  ORDER_ITEMS_UNWEIGHED: 409,
  // Phase 5 (T5.01): illegal payment/refund transitions, 409 like the
  // other status conflicts.
  PAYMENT_STATUS_CONFLICT: 409,
  REFUND_STATUS_CONFLICT: 409,
  PAYMENT_PROVIDER_UNAVAILABLE: 502,
  // T5.06: the claim is well-formed but this order/item cannot be
  // claimed (window closed, ineligible, over quantity) — 422 like
  // the coupon verdicts, choose another item/resolution and the
  // same request shape succeeds. The status walk is a 409 conflict
  // with current state, like REFUND_STATUS_CONFLICT.
  RETURN_NOT_ELIGIBLE: 422,
  RETURN_STATUS_CONFLICT: 409,
  // T5.08: a second review of one order collides with the review
  // already there — 409 like the other *_TAKEN collisions.
  REVIEW_ALREADY_EXISTS: 409,
  // T6.01: onboarding collisions with existing state, 409 like
  // PHONE_TAKEN/SLUG_TAKEN.
  CITIZENSHIP_TAKEN: 409,
  DRIVING_LICENSE_TAKEN: 409,
  VEHICLE_NUMBER_TAKEN: 409,
  RIDER_ALREADY_ONBOARDED: 409,
  // T6.02: illegal KYC transition 409; incomplete required
  // documents at approval 422 (fixable by attaching/replacing).
  KYC_STATUS_CONFLICT: 409,
  KYC_DOCUMENTS_INCOMPLETE: 422,
  // T6.03: busy is a state conflict; a missing/stale location is
  // fixable by the client sending a fresh ping.
  RIDER_BUSY: 409,
  LOCATION_REQUIRED: 422,
  // T6.04: both conflicts with current state, like RIDER_BUSY.
  ASSIGNMENT_NOT_AVAILABLE: 409,
  RIDER_OFFLINE: 409,
  // T6.06: unverified delivery conflicts with current state
  // (409); the attempt lockout is a rate refusal (429).
  DELIVERY_CODE_NOT_VERIFIED: 409,
  DELIVERY_CODE_LOCKED: 429,
  // T6.08: payout/remittance bounds are fixable by the caller
  // (422, like KYC_DOCUMENTS_INCOMPLETE); an illegal payout
  // transition conflicts with current state (409).
  PAYOUT_EXCEEDS_BALANCE: 422,
  PAYOUT_STATUS_CONFLICT: 409,
  COD_REMITTANCE_EXCEEDS_OUTSTANDING: 422,
  // T6.09: both conflicts with current state (an order settles
  // exactly once; a decided settlement cannot be re-decided).
  SETTLEMENT_CONFLICT: 409,
  SETTLEMENT_STATUS_CONFLICT: 409,
  // T7.01: anonymisation conflicts with open work/money state.
  ACCOUNT_ANONYMISATION_BLOCKED: 409,
  // T7.02: maintenance refuses new orders only; retryable later.
  MAINTENANCE_MODE: 503,
  // Redesign Phase F.
  REGISTRATION_INCOMPLETE: 422,
  REGISTRATION_STATUS_CONFLICT: 409,
  PACKAGE_RESERVATION_EXPIRED: 409,
  PACKAGE_LIMIT_REACHED: 409,
  COD_OVERDUE: 403,
  COD_DEPOSIT_STATUS_CONFLICT: 409,
};

/** Nepal mobile numbers: 98XXXXXXXX / 97XXXXXXXX / 96XXXXXXXX, optionally +977. */
export const NEPAL_MOBILE_REGEX = /^(?:\+?977[- ]?)?(?:98|97|96)\d{8}$/;

/**
 * Normalizes a Nepali mobile number to E.164 (`+97798XXXXXXXX`).
 *
 * Returns null when the input is not a Nepali mobile number.
 *
 * ## The leading zero is not optional in practice
 *
 * Nepal dials domestically with a trunk prefix: a subscriber writes
 * `09812345678`, not `9812345678`. That is the form a user types into a signup
 * form and the form on the back of a shop's signboard. The first version of this
 * function accepted only the 10-digit national form, so **the most common way a
 * Nepali number is written was rejected as invalid** — a signup that fails for
 * every user who types their number the way they have always typed it.
 *
 * `0` followed by a mobile prefix is unambiguous: there is no other reading of
 * `09812345678` in Nepal.
 *
 * ## The output satisfies the database
 *
 * `users.phone` has `CHECK (phone ~ '^\+?[0-9]{7,15}$')`, and the value returned
 * here is `+` plus 13 digits, which satisfies it. The database is the authority;
 * this function must not produce something it would reject.
 */
export function normalizeNepaliPhone(input: string): string | null {
  // Strip formatting only. Parentheses are included because `(098) 1234-5678`
  // is a normal way to write a number.
  const compact = input.replace(/[\s\-()]/g, '');
  if (compact === '') return null;

  // Drop the country code and then the trunk prefix, in that order, so
  // `+977 098…` also works. That double form is not valid E.164, but it is what
  // a form produces when it prepends `+977` to a number the user typed
  // domestically — a real failure mode, and cheaper to accept than to explain.
  const withoutCountry = compact.replace(/^\+?977/, '');
  // Only one leading zero is dropped; `0098…` is an international prefix
  // followed by a national number, not a Nepali domestic form.
  const national = withoutCountry.startsWith('0') ? withoutCountry.slice(1) : withoutCountry;

  if (!NEPAL_MOBILE_REGEX.test(national)) return null;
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

/**
 * Why a code was issued.
 *
 * ## Why this list is here and not in `apps/api`
 *
 * It must equal the `otp_codes.purpose` CHECK constraint exactly. The database
 * is the authority — a value this list allows and the CHECK rejects is a 500 at
 * insert time — so the list is shared, and `otp.repository.test` asserts it
 * against the migration text. Putting it in the API would let a client type and
 * the DB drift apart with nothing to catch it.
 *
 * ## Why not `'password_reset'` / `'phone_change'`
 *
 * The names match the schema (`reset_password`, `change_phone`), not the more
 * natural English order. `ApiErrorBody` consumers switch on the wire value, and
 * a rename is a breaking change for anything holding a stored row.
 */
export const OTP_PURPOSES = ['signup', 'login', 'reset_password', 'change_phone'] as const;
export type OtpPurpose = (typeof OTP_PURPOSES)[number];

/**
 * The purposes a client may ask for over the public API.
 *
 * `change_phone` is excluded: it requires an authenticated session and is
 * issued from inside a profile update, never from an anonymous request. Letting
 * the public endpoint accept it would mean a stranger could ask us to send a
 * code that invalidates the live login code of a phone they do not own.
 */
export const PUBLIC_OTP_PURPOSES = ['signup', 'login', 'reset_password'] as const;
export type PublicOtpPurpose = (typeof PUBLIC_OTP_PURPOSES)[number];

/**
 * Order issue categories a customer may report (T7.09,
 * `POST /me/orders/:id/report-issue`). No DB enum backs this —
 * there is no ticket table in the pilot (roadmap §14 backlog);
 * the value lands in the `order.report_issue` audit payload and
 * the admin notification, so the list is shared to keep the
 * client picker, the API schema and the stored spelling one
 * vocabulary. Labels live in `support.issueCategory.*` (en+ne).
 * Renaming a value orphans the audit rows already carrying it.
 */
export const ORDER_ISSUE_CATEGORIES = [
  'missing_items',
  'quality',
  'late_delivery',
  'rider_behaviour',
  'payment',
  'other',
] as const;
export type OrderIssueCategory = (typeof ORDER_ISSUE_CATEGORIES)[number];
