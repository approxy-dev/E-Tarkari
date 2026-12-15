/**
 * TypeScript mirrors of the PostgreSQL enums in `Table_05.sql` (section 1).
 *
 * One source of truth rule: when a migration adds a value to a DB enum,
 * add it here in the same PR. The `DB_ENUM_VALUES` table below is used by the
 * `enums.test.ts` guard, which fails when a value is missing.
 */

export const USER_ROLES = ['admin', 'store_owner', 'store_staff', 'customer', 'rider'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const ACCOUNT_STATUSES = ['pending_verification', 'active', 'suspended', 'deleted'] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export const KYC_STATUSES = ['pending', 'approved', 'rejected', 'expired'] as const;
export type KycStatus = (typeof KYC_STATUSES)[number];

export const STORE_STATUSES = ['pending', 'approved', 'suspended', 'closed'] as const;
export type StoreStatus = (typeof STORE_STATUSES)[number];

export const PRODUCT_UNITS = ['kg', 'g', 'piece', 'dozen', 'bunch', 'litre', 'pack'] as const;
export type ProductUnit = (typeof PRODUCT_UNITS)[number];

export const ORDER_STATUSES = [
  'pending',
  'accepted',
  'rejected',
  'preparing',
  'ready_for_pickup',
  'rider_assigned',
  'picked_up',
  'delivered',
  'cancelled',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** Terminal states: nothing may move out of these. */
export const TERMINAL_ORDER_STATUSES = ['delivered', 'cancelled', 'rejected'] as const;
export type TerminalOrderStatus = (typeof TERMINAL_ORDER_STATUSES)[number];

export const PAYMENT_METHODS = ['cod', 'esewa', 'khalti', 'wallet'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_STATUSES = [
  'pending',
  'paid',
  'failed',
  'refunded',
  'partially_refunded',
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

// 0008 (T5.01): a payment funds an order or a wallet top-up.
export const PAYMENT_PURPOSES = ['order', 'wallet_topup'] as const;
export type PaymentPurpose = (typeof PAYMENT_PURPOSES)[number];

export const RIDER_STATUSES = ['offline', 'online', 'busy'] as const;
export type RiderStatus = (typeof RIDER_STATUSES)[number];

export const VEHICLE_TYPES = ['bicycle', 'motorcycle', 'scooter', 'electric_bike'] as const;
export type VehicleType = (typeof VEHICLE_TYPES)[number];

export const RIDER_DOC_TYPES = [
  'nid_front',
  'nid_back',
  'license',
  'vehicle_registration',
  'vehicle_photo',
  'selfie',
] as const;
export type RiderDocType = (typeof RIDER_DOC_TYPES)[number];

// Redesign Phase F (0025): registration draft lifecycle + the coded
// rejection reasons the rider app translates EN/NE (the free-text
// note beside the code is reviewer detail, never the only reason).
export const RIDER_REGISTRATION_STATUSES = [
  'draft',
  'submitted',
  'under_review',
  'approved',
  'rejected',
] as const;
export type RiderRegistrationStatus = (typeof RIDER_REGISTRATION_STATUSES)[number];

export const KYC_REJECTION_REASON_CODES = [
  'document_unreadable',
  'document_mismatch',
  'license_expired',
  'vehicle_mismatch',
  'photo_unclear',
  'duplicate_account',
  'other',
] as const;
export type KycRejectionReasonCode = (typeof KYC_REJECTION_REASON_CODES)[number];

// 0026: package reservation lifecycle.
export const PACKAGE_RESERVATION_STATUSES = [
  'reserved',
  'confirmed',
  'released',
  'expired',
] as const;
export type PackageReservationStatus = (typeof PACKAGE_RESERVATION_STATUSES)[number];

// 0027: COD deposit lifecycle + methods.
export const COD_DEPOSIT_STATUSES = ['pending', 'confirmed', 'rejected'] as const;
export type CodDepositStatus = (typeof COD_DEPOSIT_STATUSES)[number];
export const COD_DEPOSIT_METHODS = ['cash', 'bank', 'esewa', 'khalti'] as const;
export type CodDepositMethod = (typeof COD_DEPOSIT_METHODS)[number];

// 0029: banner targeting.
export const BANNER_PLACEMENTS = ['home_top', 'home_mid', 'category', 'store'] as const;
export type BannerPlacement = (typeof BANNER_PLACEMENTS)[number];
export const BANNER_AUDIENCES = ['all', 'new', 'returning'] as const;
export type BannerAudience = (typeof BANNER_AUDIENCES)[number];

export const ASSIGNMENT_STATUSES = [
  'offered',
  'accepted',
  'rejected',
  'expired',
  'cancelled',
] as const;
export type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[number];

export const DISCOUNT_TYPES = ['percentage', 'fixed_amount', 'free_delivery'] as const;
export type DiscountType = (typeof DISCOUNT_TYPES)[number];

export const OFFER_SCOPES = ['platform', 'store'] as const;
export type OfferScope = (typeof OFFER_SCOPES)[number];

export const OFFER_TARGETS = ['all_products', 'categories', 'products'] as const;
export type OfferTarget = (typeof OFFER_TARGETS)[number];

export const OFFER_FUNDERS = ['platform', 'store'] as const;
export type OfferFunder = (typeof OFFER_FUNDERS)[number];

export const APPROVAL_STATUSES = ['pending', 'approved', 'rejected'] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export const CART_STATUSES = ['active', 'converted', 'abandoned'] as const;
export type CartStatus = (typeof CART_STATUSES)[number];

export const INVENTORY_REASONS = [
  'restock',
  'sale',
  'reservation',
  'reservation_release',
  'spoilage',
  'return',
  'adjustment',
] as const;
export type InventoryReason = (typeof INVENTORY_REASONS)[number];

/** Movements the store console may write. The DB writes the rest. */
export const STORE_INVENTORY_REASONS = ['restock', 'spoilage', 'return', 'adjustment'] as const;
export type StoreInventoryReason = (typeof STORE_INVENTORY_REASONS)[number];

export const BATCH_STATUSES = ['available', 'depleted', 'expired', 'discarded'] as const;
export type BatchStatus = (typeof BATCH_STATUSES)[number];

export const RETURN_STATUSES = [
  'requested',
  'approved',
  'rejected',
  'pickup_scheduled',
  'received',
  'completed',
  'cancelled',
] as const;
export type ReturnStatus = (typeof RETURN_STATUSES)[number];

export const RETURN_REASONS = [
  'damaged',
  'poor_quality',
  'not_fresh',
  'wrong_item',
  'missing_item',
  'other',
] as const;
export type ReturnReason = (typeof RETURN_REASONS)[number];

export const RESOLUTION_TYPES = ['refund', 'replacement', 'store_credit'] as const;
export type ResolutionType = (typeof RESOLUTION_TYPES)[number];

export const REFUND_STATUSES = ['pending', 'processed', 'failed'] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];

export const EARNING_STATUSES = ['pending', 'approved', 'paid', 'voided'] as const;
export type EarningStatus = (typeof EARNING_STATUSES)[number];

export const PAYOUT_STATUSES = [
  'requested',
  'processing',
  'paid',
  'rejected',
  'cancelled',
] as const;
export type PayoutStatus = (typeof PAYOUT_STATUSES)[number];

/**
 * How a rider payout is paid (T6.08). `rider_payouts.method` is a
 * VARCHAR whose 0001 comment names exactly these four — there is
 * no DB enum, so this list is the API's allowlist and the 0014
 * CHECK mirrors it. `cash` is collected in person and carries no
 * account reference; the other three require one.
 */
export const RIDER_PAYOUT_METHODS = ['bank', 'esewa', 'khalti', 'cash'] as const;
export type RiderPayoutMethod = (typeof RIDER_PAYOUT_METHODS)[number];

export const SETTLEMENT_STATUSES = ['pending', 'processing', 'paid', 'failed'] as const;
export type SettlementStatus = (typeof SETTLEMENT_STATUSES)[number];

export const WALLET_TXN_REASONS = [
  'topup',
  'order_payment',
  'refund',
  'store_credit',
  'payout',
  'adjustment',
] as const;
export type WalletTxnReason = (typeof WALLET_TXN_REASONS)[number];

/**
 * Machine-readable mirror used by the enum guard test.
 * Keep in sync with `Table_05.sql` — the DB is the authority.
 */
export const DB_ENUM_VALUES = {
  user_role: USER_ROLES,
  account_status: ACCOUNT_STATUSES,
  kyc_status: KYC_STATUSES,
  store_status: STORE_STATUSES,
  product_unit: PRODUCT_UNITS,
  order_status: ORDER_STATUSES,
  payment_method: PAYMENT_METHODS,
  payment_status: PAYMENT_STATUSES,
  payment_purpose: PAYMENT_PURPOSES,
  rider_status: RIDER_STATUSES,
  vehicle_type: VEHICLE_TYPES,
  rider_doc_type: RIDER_DOC_TYPES,
  assignment_status: ASSIGNMENT_STATUSES,
  discount_type: DISCOUNT_TYPES,
  offer_scope: OFFER_SCOPES,
  offer_target: OFFER_TARGETS,
  offer_funder: OFFER_FUNDERS,
  approval_status: APPROVAL_STATUSES,
  cart_status: CART_STATUSES,
  inventory_reason: INVENTORY_REASONS,
  batch_status: BATCH_STATUSES,
  return_status: RETURN_STATUSES,
  return_reason: RETURN_REASONS,
  resolution_type: RESOLUTION_TYPES,
  refund_status: REFUND_STATUSES,
  earning_status: EARNING_STATUSES,
  payout_status: PAYOUT_STATUSES,
  settlement_status: SETTLEMENT_STATUSES,
  wallet_txn_reason: WALLET_TXN_REASONS,
} as const;

/** Runtime guard: `isEnumValue(ORDER_STATUSES, input)`. */
export function isEnumValue<T extends readonly string[]>(
  values: T,
  input: unknown,
): input is T[number] {
  return typeof input === 'string' && (values as readonly string[]).includes(input);
}
