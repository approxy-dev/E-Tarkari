/**
 * The notification template catalog (T7.06): every template key the
 * API may enqueue, the exact params it takes, and its default
 * channels. The text lives in the shared i18n dictionaries
 * (`notifications.*` in en + ne); this catalog is the typed,
 * server-side contract over those strings, and its unit test pins
 * catalog keys, dictionary keys and placeholders to each other so
 * the three cannot drift.
 *
 * ## Params are an allowlist, not a bag
 *
 * A notification body is rendered once, stored, pushed to a lock
 * screen and (for the one SMS event) sent to a phone. Params are
 * therefore limited to what a recipient may see there: order
 * numbers, amounts, store/product/offer names, a rider's first
 * name, a distance. Never a delivery code, phone number, address,
 * identity number, coupon code or free-text reason — those keys
 * simply do not exist in any template, and `enqueue` refuses any
 * param a template does not declare. A name that exists in both
 * languages is passed as a `<name>En`/`<name>Ne` pair and collapsed
 * to `<name>` in the recipient's language at enqueue.
 *
 * ## Channel policy
 *
 * `in_app` is always written (the inbox row is the record; the
 * service forces it even if a caller passes other channels).
 * `push` is for events the recipient should act on or would
 * otherwise miss: order lifecycle, a new order at the store, an
 * assignment offer, money decisions, KYC/store status. Console
 * workflow outcomes (offer approval, settlement) are in-app only —
 * the owner works that surface anyway and push would be noise.
 * The one admin event (a customer order-issue report, T7.09) is
 * likewise in-app only, to every live admin: admins work the
 * console queues, and the customer's free-text description is
 * never a param — it lives in the audit row the admin opens
 * from the queue (phase7-notes §9).
 * `sms` costs money per message and is queued for exactly one
 * event in the pilot: the rider assignment offer, where a missed
 * push is a missed delivery and the offer expires in seconds.
 * Everything else has an app surface; SMS for delivered/refund
 * receipts can be added per-template here when the pilot proves
 * the need (and the provider, T7.07).
 */

export const NOTIFICATION_CHANNELS = ['in_app', 'push', 'sms'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

export interface NotificationTemplate {
  /** Exact param names the template interpolates; all required. */
  readonly params: readonly string[];
  /** Default channels; `in_app` is forced by the service regardless. */
  readonly channels: readonly NotificationChannel[];
}

const IN_APP: readonly NotificationChannel[] = ['in_app'];
const PUSH: readonly NotificationChannel[] = ['in_app', 'push'];
const PUSH_SMS: readonly NotificationChannel[] = ['in_app', 'push', 'sms'];

export const NOTIFICATION_TEMPLATES = {
  // Customer order lifecycle.
  orderPlaced: { params: ['orderNumber', 'storeName'], channels: PUSH },
  orderAccepted: { params: ['orderNumber', 'storeName'], channels: PUSH },
  orderPreparing: { params: ['orderNumber', 'storeName'], channels: IN_APP },
  orderReady: { params: ['orderNumber'], channels: PUSH },
  riderAssigned: { params: ['orderNumber', 'riderName'], channels: PUSH },
  orderPickedUp: { params: ['orderNumber', 'riderName'], channels: PUSH },
  orderDelivered: { params: ['orderNumber'], channels: PUSH },
  orderRejected: { params: ['orderNumber', 'storeName'], channels: PUSH },
  orderCancelled: { params: ['orderNumber', 'storeName'], channels: PUSH },
  orderWeightAdjusted: { params: ['orderNumber', 'amount'], channels: PUSH },
  // Store operations.
  storeNewOrder: { params: ['orderNumber', 'amount'], channels: PUSH },
  storeOrderCancelled: { params: ['orderNumber'], channels: PUSH },
  lowStock: { params: ['productName', 'quantity'], channels: PUSH },
  // Rider dispatch: the one SMS event (see header).
  offerAvailable: { params: ['distance'], channels: PUSH_SMS },
  // Money back to the customer.
  refundProcessed: { params: ['orderNumber', 'amount'], channels: PUSH },
  refundFailed: { params: ['orderNumber', 'amount'], channels: PUSH },
  // Returns.
  returnRequested: { params: ['orderNumber'], channels: PUSH },
  returnApproved: { params: ['orderNumber'], channels: PUSH },
  returnRejected: { params: ['orderNumber'], channels: PUSH },
  returnCompleted: { params: ['orderNumber', 'amount'], channels: PUSH },
  // Rider KYC and licence.
  kycApproved: { params: [], channels: PUSH },
  kycRejected: { params: [], channels: PUSH },
  kycDocumentsNeedAttention: { params: [], channels: PUSH },
  licenceExpired: { params: [], channels: PUSH },
  // Rider payout.
  payoutProcessed: { params: ['amount'], channels: PUSH },
  payoutRejected: { params: ['amount'], channels: PUSH },
  // Store money and console workflow: in-app record only.
  settlementProcessed: { params: ['amount', 'storeName'], channels: IN_APP },
  settlementFailed: { params: ['amount', 'storeName'], channels: IN_APP },
  offerApproved: { params: ['offerTitle'], channels: IN_APP },
  offerRejected: { params: ['offerTitle'], channels: IN_APP },
  // Store status is existential for the owner: push.
  storeApproved: { params: ['storeName'], channels: PUSH },
  storeSuspended: { params: ['storeName'], channels: PUSH },
  storeClosed: { params: ['storeName'], channels: PUSH },
  // Admin support (T7.09): the bounded admin alert T7.06 left
  // room for. `category` rides as an en/ne label pair, collapsed
  // to the admin's language; the description never does.
  orderIssueReported: { params: ['orderNumber', 'category'], channels: IN_APP },
} as const satisfies Record<string, NotificationTemplate>;

export type NotificationTemplateKey = keyof typeof NOTIFICATION_TEMPLATES;
