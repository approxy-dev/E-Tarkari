import { Injectable, Logger } from '@nestjs/common';
import type { TxClient } from '../../db/db.service.js';

/**
 * Auth and account events, written to `audit_logs` (spec T2.18, §7.3).
 *
 * ## The catalog is a type, not a convention
 *
 * `AUDIT_ACTIONS` is the whole vocabulary: the eleven actions the spec
 * lists, plus `auth.logout` and `auth.admin_created`, which earlier tasks
 * already write and which are adopted into the catalog rather than renamed
 * (renaming would split the trail for the same event across two spellings).
 * `AuditEvent.action` is typed as the union of the catalog's values, so a
 * typo'd or invented action is a compile error at the call site instead of
 * a row nobody can query for later. Adding an action means adding it here
 * first — deliberately, in the same change as its first writer.
 *
 * ## Why the INSERT normally lives inside the caller's transaction
 *
 * The audit row must commit with the thing it describes. A `refresh_reuse` row
 * written in a separate connection can survive a rollback of the revocation, or
 * vanish after it — either way the trail and the state disagree.
 *
 * ## ...and why a savepoint wraps it
 *
 * The spec requires that an audit failure must not break the request. Catching
 * the error is not enough inside a transaction: in PostgreSQL the first failed
 * statement aborts the whole transaction, so every statement after it fails with
 * "current transaction is aborted" and the caller's remaining work is lost.
 * Wrapping the INSERT in a savepoint makes "the audit row failed" recoverable
 * while leaving the caller's transaction usable. The failure is logged at
 * `error` — silently dropping audit rows would be worse than the failure.
 *
 * ## Nothing here may carry a secret
 *
 * No token, no code, no password, no hash. `old_data`/`new_data` describe the
 * event (`familyId`, `reason`, previous/new status), never the credential that
 * caused it. Audit rows are readable by more roles and kept far longer than
 * the session tables.
 *
 * ## Why the INSERT is allowed at all
 *
 * Migration `0002` revokes only `UPDATE, DELETE` on `audit_logs`, so
 * `app_backend` deliberately keeps `INSERT` — the trail is append-only, not
 * write-only. Do not "tighten" it to `SELECT`-only; that breaks every write
 * in this file.
 */

/** Every audit action this codebase may write. Values land in `audit_logs.action` (VARCHAR(60)). */
export const AUDIT_ACTIONS = {
  /** A session was issued after a proved credential (OTP, password, TOTP, enroll, register). */
  login: 'auth.login',
  /** A proved-identity credential check failed (wrong console password, wrong TOTP/recovery code). */
  loginFailed: 'auth.login_failed',
  /** A proved credential was refused on account state: locked, suspended, non-active, wrong surface. */
  loginBlocked: 'auth.login_blocked',
  /** One session (family) was ended by logout. Adopted from T2.11. */
  logout: 'auth.logout',
  /** Every session of a user was ended (logout-all, password reset, password change's others). */
  logoutAll: 'auth.logout_all',
  /** A revoked refresh token was presented again; the family was revoked. */
  refreshReuse: 'auth.refresh_reuse',
  /** A console password was reset with a `reset_password` OTP. */
  passwordReset: 'auth.password_reset',
  /** A signed-in console user changed their password. */
  passwordChange: 'auth.password_change',
  /** A recovery code was consumed to complete a login. */
  recoveryCodeUsed: 'auth.recovery_code_used',
  /** TOTP enrollment was confirmed and recovery codes were minted. */
  mfaEnrolled: 'auth.mfa_enrolled',
  /** The `create-admin` CLI created an admin. Adopted from T2.13. */
  adminCreated: 'auth.admin_created',
  /** An admin suspended or reactivated an account; actor is the admin, never null. */
  userStatusChange: 'user.status_change',
  /** A customer deleted their own account. */
  userDeleteAccount: 'user.delete_account',
  /**
   * An admin anonymised an account (T7.01, ADR 0023). Actor is the
   * admin; data carries the reason, the target's role and scrub
   * counts — never the name, phone or email being erased.
   */
  userAnonymise: 'user.anonymise',
  /** An upload grant was issued (T3.02). Data: purpose, content type, size — never the storage key. */
  uploadCreate: 'upload.create',
  /** Uploaded bytes were verified and the grant confirmed (T3.02). */
  uploadConfirm: 'upload.confirm',
  /** A private upload was downloaded by its owner or an admin (T3.02). Public files are not audited. */
  uploadDownload: 'upload.download',
  /**
   * A store profile update the DB trigger does not already audit (T3.03).
   * `audit_row_change()` on `stores` fires on INSERT and on any UPDATE
   * touching status/commission_rate/is_open/deleted_at/min_order_amount,
   * copying the whole row — so create, open, close, delete and
   * commission/min-order patches are the trigger's `stores.insert` /
   * `stores.update` rows, and the API writes `store.update` only for a
   * patch that changed none of the watched columns. One event, one row,
   * whichever layer owns it (roadmap §3 rule 8).
   */
  storeUpdate: 'store.update',
  /** A staff member was added to a store (T3.03). Data: staff user id, role, whether the account was created. Never the phone. */
  storeStaffAdd: 'store.staff_add',
  /** A staff member's store-level role changed (T3.03). */
  storeStaffUpdate: 'store.staff_update',
  /** A staff member was removed from a store (T3.03). The account remains. */
  storeStaffRemove: 'store.staff_remove',
  /**
   * An admin approved (or reinstated/reopened) a store (T3.10). The
   * status flip itself is also snapshotted by the DB trigger as
   * `stores.update` (entity `stores`, full old/new row) — that row
   * cannot carry the admin's reason, so this API row is the decision
   * record: from/to status plus the optional reason. The two rows
   * have non-overlapping payloads; neither duplicates the other.
   * See phase3-notes §10 for the reconciliation.
   */
  storeApprove: 'store.approve',
  /** An admin suspended an approved store (T3.10). Reason required; same trigger pairing as `storeApprove`. */
  storeSuspend: 'store.suspend',
  /** An admin closed a store (T3.10). Reason required; same trigger pairing as `storeApprove`. */
  storeClose: 'store.close',
  /**
   * The weekly hours grid was replaced (T3.04). No trigger exists on
   * `store_hours`, `delivery_fee_tiers` or `delivery_zones`, so these
   * config events are API-written (entity `store`, the config row id in
   * the payload) with no duplicate trigger row to avoid. Data carries
   * counts/thresholds/fees, never the zone polygon.
   */
  storeHoursUpdate: 'store.hours_update',
  /** A delivery fee tier was created (T3.04). Data: tier id, threshold, fee. */
  storeTierCreate: 'store.tier_create',
  /** A delivery fee tier changed (T3.04). Old/new threshold and fee. */
  storeTierUpdate: 'store.tier_update',
  /** A delivery fee tier was deleted (T3.04). Old threshold and fee. */
  storeTierDelete: 'store.tier_delete',
  /** A delivery zone was created (T3.04). Data: zone id, name, fee, minimum, vertex count. */
  storeZoneCreate: 'store.zone_create',
  /** A delivery zone changed (T3.04). Old/new name, fee, minimum, active flag. */
  storeZoneUpdate: 'store.zone_update',
  /** A delivery zone was deleted (T3.04). Old name, fee, minimum, active flag. */
  storeZoneDelete: 'store.zone_delete',
  /**
   * A category was created (T3.05). No trigger exists on `categories`,
   * so category events are API-written (entity `category`). Data:
   * slug, parent id, sort order, active flag, whether an image is
   * attached — never the image storage key.
   */
  categoryCreate: 'category.create',
  /** A category changed (T3.05). Changed field names, plus old/new slug, parent, sort order, active flag. */
  categoryUpdate: 'category.update',
  /** A category was deactivated via DELETE (T3.05, gap G13: never a row delete). Data: slug. */
  categoryDeactivate: 'category.deactivate',
  /**
   * A product was created (T3.06). No audit trigger exists on
   * `products` (the triggers are on stores/riders/offers/variants/
   * settings/payouts/users), so product events are API-written
   * (entity `product`). Data: store id, category id, English name,
   * base unit, active flag, image presence/count — never storage keys.
   */
  productCreate: 'product.create',
  /** A product changed (T3.06). Changed field names plus old/new safe values; image keys only as presence/count. */
  productUpdate: 'product.update',
  /** A product was soft-deleted (T3.06). Old data: store id, English name, active flag. */
  productDelete: 'product.delete',
  /**
   * A variant was created (T3.07). There is no INSERT trigger on
   * `product_variants`, so creation is API-written (entity `variant`).
   * Data: store/product ids, English name, unit, price — never the
   * barcode.
   */
  variantCreate: 'variant.create',
  /**
   * A variant changed in a way the DB trigger does not already audit
   * (T3.07). `trg_audit_variants_u` fires on any UPDATE touching
   * price, mrp or is_active, copying the whole row as
   * `product_variants.update` (entity_type `product_variants`) — so
   * price/mrp edits and DELETE-deactivation are the trigger's rows,
   * and the API writes `variant.update` only for a patch that changed
   * none of the watched columns. One event, one row, whichever layer
   * owns it (the `store.update` pattern, roadmap §3 rule 8). There is
   * deliberately no `variant.delete`: DELETE deactivates, and that
   * is_active flip is exactly what the trigger records.
   */
  variantUpdate: 'variant.update',
  /**
   * A product's low-stock threshold changed (T3.08). Stock movements
   * write no audit row — the append-only `inventory_movements`
   * ledger row is the trail — but the threshold has no ledger and
   * no trigger on `inventory`, so it is API-written (entity
   * `inventory`, entity id the product). Data: store id, old/new
   * threshold.
   */
  inventoryThresholdUpdate: 'inventory.threshold_update',
  /**
   * A stock batch was recorded (T3.09). No trigger exists on
   * `stock_batches`, so batch events are API-written (entity
   * `batch`). Data: store/product ids, quantity, remainder, status,
   * expiry. Cost price and supplier are margin data and stay out —
   * the trail records that a batch arrived, not what it cost.
   */
  batchCreate: 'batch.create',
  /**
   * A batch changed through PATCH, or was discarded through DELETE
   * (T3.09; DELETE discards — there is no `batch.delete`, the row
   * stays as the disposal record). Changed field names plus old/new
   * status, quantity and remainder; cost/supplier changes are named
   * in the field list without their values.
   */
  batchUpdate: 'batch.update',
  /**
   * The daily expiry job flipped an `available` batch past its
   * expiry date to `expired` (T3.09). Actor is null (no user behind
   * a scheduled job); one row per batch, inside the job's
   * transaction. No spoilage movement is written (G8) — the audit
   * row and the status are the record until a human reconciles.
   */
  batchExpire: 'batch.expire',
  /**
   * An offer changed in a way the DB trigger does not already audit
   * (T4.06). `trg_audit_offers_i` snapshots every INSERT as
   * `offers.insert` (so there is no `offer.create`), and
   * `trg_audit_offers_u` fires on approval/is_active/discount_value/
   * ends_at/usage_limit_total changes as `offers.update` — DELETE
   * deactivation is that is_active flip, so there is no
   * `offer.deactivate` either (the `variant.update` pattern). The
   * API writes `offer.update` only for a change the trigger cannot
   * capture: none of the watched columns moved, or the targets
   * changed (no trigger watches `offer_targets`). Data: scope,
   * store id, changed field names, target ids when they changed —
   * never the coupon code's value beyond its presence.
   */
  offerUpdate: 'offer.update',
  /**
   * An admin approved a store offer (T4.06). The approval flip is
   * also snapshotted by the trigger as `offers.update`; this API
   * row is the decision record carrying the optional reason (the
   * `store.approve` pairing). Data: from/to approval, reason.
   */
  offerApprove: 'offer.approve',
  /** An admin rejected a store offer (T4.06); same trigger pairing as `offerApprove`. */
  offerReject: 'offer.reject',
  /**
   * A customer placed an order (T4.07). No audit trigger exists on
   * `orders` (`order_status_history` records the status, not the
   * placement facts), so the API writes the placement record inside
   * the placing transaction. Data: store id, order number, payment
   * method, total, line count, offer id, scheduled time — never the
   * delivery code or the idempotency key. An idempotent replay
   * writes no second row.
   */
  orderPlace: 'order.place',
  /**
   * A customer cancelled their order (T4.08). The status history
   * already records the transition and its actor
   * (`log_order_status`, from `app.user_id`); this row is the
   * decision record beside it — the `offer.approve` pairing, not a
   * duplicate — carrying what history cannot: the reason, the
   * status cancelled from, and the refund the DB queued for
   * prepaid money. Data: from status, reason, payment method,
   * total, queued refund amount (null when nothing was prepaid).
   */
  orderCancel: 'order.cancel',
  /**
   * The store accepted a pending order (T4.09). History records the
   * transition and actor; this row is the decision record beside it
   * (the `order.cancel` pairing), carrying the store, payment
   * method/status and total the acceptance was judged against —
   * an unpaid online order never reaches here
   * (`ORDER_NOT_PAYABLE`). Data: store id, from/to status, payment
   * method/status, total.
   */
  orderAccept: 'order.accept',
  /**
   * The store rejected a pending order (T4.09; manager/owner/admin
   * only — plain staff operate but do not refuse revenue). Beside
   * the history row, carrying what history cannot: the required
   * reason and the refund the DB queued for prepaid money (stock
   * and coupon release are the trigger's). Data: store id, reason,
   * payment method, total, queued refund amount (null for COD).
   */
  orderReject: 'order.reject',
  /**
   * The store started preparing an accepted order (T4.09). The
   * history pairing again: who started packing, against which
   * total, is the record a later weighing dispute reads. Data:
   * store id, from/to status, payment method, total.
   */
  orderPreparing: 'order.preparing',
  /**
   * The store marked a weighed order ready for pickup (T4.09).
   * Beside history, carrying the final total after weighing and
   * the weight-adjustment refund the DB queued when a prepaid
   * order packed under (null when none). Data: store id, from/to
   * status, payment method, total, queued refund amount.
   */
  orderReady: 'order.ready',
  /**
   * A line's weighed/packed quantity was set during preparing
   * (T4.09). No history row exists for weighing — this audit row
   * is the only actor record — and it carries the before/after
   * quantities and totals, so a customer disputing the packed
   * weight or the adjusted total can be answered from the trail.
   * Data: store id, item/variant ids, ordered quantity, fulfilled
   * before/after, total before/after.
   */
  orderWeigh: 'order.weigh',
  /**
   * The order-expiry job auto-cancelled a pending order the store
   * did not accept within `order_accept_timeout_minutes` (T4.10).
   * Actor is null (no user behind a scheduled job; `cancelled_by`
   * stays null and the reason is `store_timeout`). Beside the
   * history row, carrying what it cannot: the timeout judged
   * against, the deadline crossed, and the refund the DB queued
   * for prepaid money. Data: store id, order number, reason,
   * timeout minutes, placed/scheduled/deadline times, payment
   * method, total, queued refund amount (null for COD).
   */
  orderAutoCancel: 'order.auto_cancel',
  /**
   * A customer initiated a payment against their order (T5.02):
   * a `pending` provider attempt, or a wallet payment paid on the
   * spot. No audit trigger exists on `payments`, so this row is
   * the actor record — who initiated what amount by which method,
   * what the order's method switched from, and which pending
   * attempts the initiation superseded. Data: order id/number,
   * store id, method, amount, payment status, previous payment
   * method, superseded payment ids — never the idempotency key or
   * any provider payload. An idempotent replay or a reused pending
   * attempt writes no second row.
   */
  paymentInitiate: 'payment.initiate',
  /**
   * A verified provider callback reached the webhook (T5.03).
   * Actor is null — the caller is the provider, authenticated by
   * signature, not a user. One row per verified callback outcome
   * (paid, failed, duplicate, amount mismatch, unknown payment,
   * conflicting transaction), because the callback that did not
   * mark anything paid is exactly the one a dispute asks about.
   * Data: provider, provider transaction id, outcome, order id,
   * expected/received amounts — never the payload or any secret
   * (the redacted payload lives on the payment row). An
   * unverified callback writes no row: the stub's 501 and a bad
   * signature's 401 are refused before any state is read, and
   * auditing unauthenticated input would let anyone fill the log.
   */
  paymentWebhook: 'payment.webhook',
  /**
   * A customer initiated a wallet top-up (T5.04): the `pending`
   * `wallet_topup` payment beside the provider handoff. No
   * audit trigger exists on `payments`, so this row is the
   * actor record — who asked to add how much by which method.
   * Data: method, amount, payment status — never the
   * idempotency key. An idempotent replay writes no second
   * row, and a stub-refused initiation rolls back with its
   * payment, so no row claims a top-up that never pended.
   */
  walletTopupInitiate: 'wallet.topup_initiate',
  /**
   * A verified top-up callback credited the wallet (T5.04).
   * Actor is null — the caller is the provider, authenticated
   * by signature (the `payment.webhook` row beside it carries
   * the callback judgement; this row carries the money
   * movement). Written only when the ledger credit is actually
   * inserted, so a duplicate delivery that credits nothing
   * audits no second credit. Data: user id, amount, provider,
   * provider transaction id, wallet transaction id.
   */
  walletCredit: 'wallet.credit',
  /**
   * An admin processed a refund (T5.05), or a provider accepted
   * one without settling yet (outcome `provider_pending`, the
   * refund stays pending). No audit trigger exists on
   * `refunds`, so this row is the decision record beside
   * `processed_by`. Data: order id/number, customer id,
   * payment id, method, destination, amount, outcome, and the
   * provider refund id when the adapter issued one. A
   * stub-refused provider refund writes no row: the
   * transaction rolls back with the refusal.
   */
  refundProcess: 'refund.process',
  /**
   * An admin failed a pending refund (T5.05), terminally. The
   * failure reason is stored on the refund (the customer sees
   * it on the order detail); old data preserves the queued
   * reason it replaced. Data: order id/number, customer id,
   * payment id, method, destination, amount, failure reason.
   */
  refundFail: 'refund.fail',
  /**
   * A customer claimed a return against a delivered order (T5.06).
   * No audit trigger exists on `return_requests`, so this row is
   * the actor record. Data: order id/number, store id, reason,
   * resolution, claimed items (order item id + quantity), claimed
   * amount, photo count — never a photo file key (the T3.02 rule:
   * private keys stay out of the audit log).
   */
  returnRequest: 'return.request',
  /**
   * A store owner/manager or admin approved a return (T5.06),
   * stamping `reviewed_by`/`reviewed_at`/`review_note` beside it.
   * Data: order id/number, store id, customer id, resolution,
   * claimed amount, note.
   */
  returnApprove: 'return.approve',
  /**
   * A store owner/manager or admin rejected a return (T5.06),
   * terminally; the required reason is the `review_note` the
   * customer sees. Data: as `return.approve`, with the reason.
   */
  returnReject: 'return.reject',
  /**
   * A return's pickup was scheduled (T5.06): `approved ->
   * pickup_scheduled`, any store staff. There is no return status
   * history table, so this row is the only actor record of the
   * walk. Data: order id/number, store id, from/to status.
   */
  returnPickupSchedule: 'return.pickup_schedule',
  /**
   * The store received the returned goods (T5.06): `approved` or
   * `pickup_scheduled -> received`, any store staff. Data: as
   * `return.pickup_schedule`.
   */
  returnReceive: 'return.receive',
  /**
   * A return was completed and settled (T5.06): the refund row it
   * queued (refund/store-credit resolutions — the money itself
   * moves when an admin processes that refund, T5.05) or the
   * zero-total replacement order it created. Data: order
   * id/number, store id, customer id, resolution, amount,
   * refund id, replacement order id/number.
   */
  returnComplete: 'return.complete',
  /**
   * A customer reordered from a past order (T5.07) and a fresh
   * cart was built, abandoning any active cart at that store.
   * Plain cart mutations write no audit row (T4.04 — a cart is
   * not consequential), but reorder discards the customer's
   * existing lines wholesale, so this row is the record support
   * reads for "my cart disappeared". Data: store id, source
   * order number/status, whether the source was a replacement
   * order, new/replaced cart ids, added/skipped line counts,
   * subtotal. The all-skipped reorder writes nothing and audits
   * nothing.
   */
  orderReorder: 'order.reorder',
  /**
   * A customer reviewed a delivered order (T5.08), moving the
   * store's and rider's public rating aggregates (0011 trigger;
   * the stores/riders DB audit triggers do not fire on rating
   * columns, so this row is the actor record). The roadmap called
   * audit "not required"; §3 rule 8 wins for a write that changes
   * what every shopper sees. Data: order id/number, store id,
   * rider id, both ratings, whether a comment was left — never
   * the comment text itself.
   */
  reviewCreate: 'review.create',
  /**
   * A rider profile change the DB trigger does not already audit
   * (T6.01). `trg_audit_riders_i` snapshots every INSERT as
   * `riders.insert` (entity `riders`, citizenship/license enc+hash
   * redacted), so there is deliberately no `rider.onboard` — the
   * `store.create`/`offer.create` precedent (roadmap §3 rule 8).
   * `trg_audit_riders_u` fires on kyc_status / commission / bonus /
   * license_expiry / vehicle_number changes as `riders.update`, so a
   * PATCH writes `rider.update` only when none of those moved.
   * Document attach/replace always writes it: `rider_documents` has
   * no trigger, and when the attach also resets KYC the trigger row
   * beside it carries the status diff while this row carries the
   * document type (the `store.approve` pairing). Data: changed field
   * names / document type, whether KYC was reset — never a
   * citizenship/license number (not even masked), address, home
   * location or a document file key.
   */
  riderUpdate: 'rider.update',
  /**
   * An admin approved a rider's KYC (T6.02). The DB trigger
   * snapshots the status flip as `riders.update` (entity `riders`,
   * full old/new row, identity columns redacted) and cannot carry
   * the reason; this API row is the decision record beside it —
   * the `store.approve` pairing, not a double-write. Data:
   * from/to KYC status, the optional reason — never an identity
   * number (not even masked), a document file key or a signed URL.
   */
  riderKycApprove: 'rider.kyc_approve',
  /**
   * An admin rejected (or revoked) a rider's KYC (T6.02); same
   * trigger pairing as `riderKycApprove`. The required reason is
   * also stored on the rider row (`kyc_rejection_reason`) where
   * the rider reads it; the audit copy is the immutable record.
   * Data: from/to KYC status, rider availability before/after
   * (rejection forces `offline`), the reason.
   */
  riderKycReject: 'rider.kyc_reject',
  /**
   * An admin reviewed one KYC document (T6.02). `rider_documents`
   * has no DB trigger, so this row is the only actor record; when
   * the review also returns an approved profile to `pending`, the
   * trigger's `riders.update` beside it carries that status diff.
   * Data: document type, from/to document status, whether the
   * profile KYC was reset, the reason when rejected — never the
   * file key or a signed URL.
   */
  riderDocumentReview: 'rider.document_review',
  /**
   * A rider went online (T6.03). `trg_audit_riders_u` does not
   * watch `status`, so this API row is the only record of the
   * transition. Data: from/to availability — never the location
   * that gated it (precise location is not audit material; the
   * history table is the location record).
   */
  riderOnline: 'rider.online',
  /**
   * A rider went offline (T6.03); the `riderOnline` pairing.
   * Data: from/to availability and how many open offers were
   * cancelled with it — never a location. The T6.10
   * location-staleness job writes the same action with a null
   * actor and `reason: 'location_stale'` (plus the silence age
   * and threshold): one transition, told apart by actor and
   * reason, rather than a second spelling for forced offline.
   */
  riderOffline: 'rider.offline',
  /**
   * The licence-expiry job expired an approved rider (T6.03):
   * forced `offline`, `kyc_status` to `expired`, licence document
   * to `expired`. The DB trigger snapshots the KYC flip as
   * `riders.update` beside it (the `rider.kyc_reject` pairing);
   * this row names the cause. Actor null — a scheduled job.
   * Data: licence expiry date, availability/KYC before and after.
   */
  riderLicenseExpired: 'rider.license_expired',
  /**
   * A ready order was offered to a rider (T6.04). There is no DB
   * audit trigger on `rider_assignments`, so the API owns all
   * four assignment events — no pairing, no double-write. The
   * actor names the cause: the store user whose `ready`
   * transition dispatched synchronously, the rejecting rider
   * whose reject re-dispatched, or null for the expiry job.
   * Data: order id/number, rider id, store id, how the offer
   * arose (`via`), the radius judged — never a rider or customer
   * location, distance, phone or address.
   */
  assignmentOffer: 'assignment.offer',
  /**
   * An offer was accepted (T6.04) — by the rider
   * (`via: 'rider_accept'`), by a pull claim (T6.05,
   * `via: 'rider_claim'`; the row is created already-accepted
   * unless the claim took the rider's own open offer), or by
   * an admin manual assign (`via: 'admin_manual'`, actor the
   * admin; the assignment row is created already-accepted, so
   * there is no separate offer row for it). One accept event
   * for all three causes, told apart by `via` — no separate
   * claim action. The DB trigger assigned the
   * order, busied the rider and cancelled the other open offers
   * in the same transaction; this row is the actor record.
   * Data: order id/number, rider id, store id, `via`.
   */
  assignmentAccept: 'assignment.accept',
  /**
   * A rider rejected an offer (T6.04); the re-dispatch it
   * triggered audits its own `assignment.offer` rows beside
   * this one, carrying `via: 'reject_redispatch'`. Data: order
   * id/number, rider id, store id.
   */
  assignmentReject: 'assignment.reject',
  /**
   * The expiry job flipped a stale offer to `expired` (T6.04),
   * actor null. The re-offers it triggered audit their own
   * `assignment.offer` rows. Data: order id/number, rider id,
   * store id, the expiry that passed.
   */
  assignmentExpire: 'assignment.expire',
  /**
   * The assigned rider picked the order up (T6.06),
   * `rider_assigned -> picked_up`. No audit trigger exists on
   * `orders`; `order_status_history` records the transition and
   * actor, and this row is the decision record beside it (the
   * `order.ready` pairing). Data: order id/number, store id,
   * rider id, from/to status — never the customer phone the
   * pickup unmasks.
   */
  orderPickup: 'order.pickup',
  /**
   * The rider verified the customer's handover code (T6.06),
   * stamping `delivery_verified_at`. No status changes, so no
   * history row exists — this row is the only actor record. A
   * failed attempt writes the same action with
   * `outcome: 'invalid'` and the attempt count, in the
   * transaction that increments the counter, so brute-force
   * probing leaves a trail. Data: order id/number, store id,
   * rider id, outcome, attempts — never the code, right or
   * wrong.
   */
  orderDeliveryCodeVerify: 'order.delivery_code_verify',
  /**
   * The rider delivered the order (T6.06), `picked_up ->
   * delivered`. The DB wrote the earning, the paid COD payment
   * and the rider-free flip; beside history, this row carries
   * the money facts judged at the door. Data: order id/number,
   * store id, rider id, payment method/status, total, COD
   * amount collected, rider fee — never the code or phone.
   */
  orderDeliver: 'order.deliver',
  /**
   * The rider dropped an assigned order before pickup (T6.06),
   * `rider_assigned -> ready_for_pickup`; the assignment is
   * cancelled with `cancel_reason = 'rider_drop'` and the order
   * re-dispatched in the same transaction (the offers audit
   * their own `assignment.offer` rows, `via: 'drop_redispatch'`).
   * Data: order id/number, store id, rider id, the optional
   * reason, how many riders were re-offered.
   */
  orderDrop: 'order.drop',
  /**
   * The rider reported a failed delivery after pickup (T6.06):
   * the order stays `picked_up` with the report triple stamped
   * (0013) until an admin/store confirm cancels it. No status
   * changes, so this row is the actor record beside the report
   * columns. Data: order id/number, store id, rider id, reason.
   */
  orderDeliveryFailureReport: 'order.delivery_failure_report',
  /**
   * An admin or store manager/owner confirmed a reported failed
   * delivery (T6.06), cancelling the order from `picked_up`;
   * the DB queued the prepaid refund and freed the rider. Beside
   * history, carrying what it cannot: who reported, the report
   * and confirm reasons, and the refund queued. Data: order
   * id/number, store id, rider id, reported-by user id, reasons,
   * payment method, total, refund queued.
   */
  orderDeliveryFailureConfirm: 'order.delivery_failure_confirm',
  /**
   * A rider requested a payout (T6.08), bundling every unpaid
   * earning. The DB trigger snapshots the insert as
   * `rider_payouts.insert` (entity `rider_payouts`, account_ref
   * and idempotency key redacted by 0014); this API row is the
   * request record beside it — the `store.approve` pairing —
   * carrying the method and bundle facts. Data: rider id, amount,
   * method, earnings count — never the account reference (not
   * even masked) or the idempotency key. An idempotent replay
   * writes no second row.
   */
  payoutRequest: 'payout.request',
  /**
   * An admin processed a rider payout to `paid` (T6.08). The
   * trigger snapshots the status flip as `rider_payouts.update`
   * beside it; this row is the decision record carrying the
   * reference. Data: rider id, amount, method, from/to status,
   * reference, earnings count — never the account reference.
   */
  payoutProcess: 'payout.process',
  /**
   * An admin rejected a rider payout (T6.08), releasing the
   * bundled earnings back to unpaid. Same trigger pairing as
   * `payoutProcess`. Data: rider id, amount, method, from/to
   * status, the reason (also stored on the payout for the
   * rider), earnings released.
   */
  payoutReject: 'payout.reject',
  /**
   * An admin recorded COD cash a rider handed back (T6.08): the
   * negative `paid` payout row. The trigger snapshots the insert
   * as `rider_payouts.insert` beside it; this row names the
   * remittance and the position it left. Data: rider id, amount
   * remitted, reference, COD outstanding after.
   */
  codRemit: 'cod.remit',
  /**
   * An admin created a store settlement batch (T6.09). The DB
   * trigger snapshots the insert as `store_payouts.insert`
   * (entity `store_payouts`, idempotency key redacted by 0015);
   * this API row is the creation record beside it — the
   * `payout.request` pairing — carrying the batch facts. Data:
   * store id, period, gross/commission/refund/adjustment/net,
   * orders count, whether the refund amount was derived from
   * processed refunds, the note — never the idempotency key. An
   * idempotent replay writes no second row.
   */
  settlementCreate: 'settlement.create',
  /**
   * An admin processed a store settlement to `paid` (T6.09).
   * The trigger snapshots the status flip as
   * `store_payouts.update` beside it; this row is the decision
   * record carrying the reference. Data: store id, net amount,
   * from/to status, reference, orders count.
   */
  settlementProcess: 'settlement.process',
  /**
   * An admin failed a store settlement (T6.09), releasing its
   * orders for re-settlement. Same trigger pairing as
   * `settlementProcess`. Data: store id, net amount, from/to
   * status, the reason (also stored on the settlement for the
   * store), orders released.
   */
  settlementFail: 'settlement.fail',
  /**
   * An admin patched platform settings (T7.02). The DB trigger
   * snapshots each changed row as `platform_settings.update`
   * (entity `platform_settings`, full old/new row — including the
   * published support number, which is a public line, not a
   * personal one); this API row is the one decision record for
   * the whole patch beside those snapshots — the `store.approve`
   * pairing — carrying every changed key's old → new in one row
   * (support phone masked last-4, §3 rule 8). A patch that
   * changes nothing writes no row at either layer.
   */
  settingsUpdate: 'settings.update',
  /**
   * A banner was created (T7.03). No trigger exists on `banners`,
   * so banner events are API-written (entity `banner`) with no
   * duplicate trigger row to avoid. Data: titles, link type/target,
   * window, sort order, active flag, image presence — never the
   * image storage key.
   */
  bannerCreate: 'banner.create',
  /** A banner changed (T7.03). Changed field names plus old/new safe values; image only as presence. */
  bannerUpdate: 'banner.update',
  /**
   * A banner was deleted (T7.03). DELETE removes the row — nothing
   * references a banner — so this row, carrying the banner as it
   * was in `old_data`, is the record that it existed.
   */
  bannerDelete: 'banner.delete',
} as const;

/** One catalog action. Anything else does not compile. */
export type AuditAction = (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS];

/**
 * An audited entity (spec §7.3; `upload` joined at T3.02, `store` at
 * T3.03, `category` at T3.05, `product` at T3.06, `variant` at
 * T3.07, `batch` at T3.09, `offer` at T4.06, `order` at T4.07,
 * `payment` at T5.02, `refund` at T5.05, `return` at T5.06,
 * `review` at T5.08, `rider` at T6.01,
 * `assignment` at T6.04, `payout` at T6.08, `settlement` at
 * T6.09, `settings` at T7.02, `banner` at T7.03). Note the DB triggers write entity_type
 * as the table name (`stores`, `product_variants`) for their rows;
 * API-written events use the singular (`store`, `variant`).
 */
export type AuditEntityType =
  | 'user'
  | 'session'
  | 'upload'
  | 'store'
  | 'category'
  | 'product'
  | 'variant'
  | 'inventory'
  | 'batch'
  | 'offer'
  | 'order'
  | 'payment'
  | 'refund'
  | 'return'
  | 'review'
  | 'rider'
  | 'assignment'
  | 'payout'
  | 'settlement'
  | 'settings'
  | 'banner';

export interface AuditEvent {
  /** Who acted. Null only where there is genuinely no actor (a reuse attempt we cannot attribute). */
  actorUserId: string | null;
  /** A catalog action — see `AUDIT_ACTIONS`. */
  action: AuditAction;
  entityType: AuditEntityType;
  /** The user id, or the session/family id for session events, where known. */
  entityId?: string | null;
  /** State before the event, where there is one (e.g. previous account status). Never a credential. */
  oldData?: Record<string, unknown> | null;
  /** Describes the change. Never a credential. */
  data?: Record<string, unknown> | null;
  /** Stored in the `inet` column; an unparseable value fails the audit write, not the request. */
  ip?: string | null;
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger('Audit');

  /**
   * Writes one audit row inside `client`'s transaction.
   *
   * Returns whether the row was written, so a caller can log it — but never
   * throws for a failed write, because the event itself already happened.
   */
  async record(client: TxClient, event: AuditEvent): Promise<boolean> {
    await client.query('SAVEPOINT audit_log');
    try {
      await client.query(
        `INSERT INTO audit_logs
           (actor_user_id, action, entity_type, entity_id, old_data, new_data, ip_address)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::inet)`,
        [
          event.actorUserId,
          event.action,
          event.entityType,
          event.entityId ?? null,
          event.oldData ? JSON.stringify(event.oldData) : null,
          event.data ? JSON.stringify(event.data) : null,
          event.ip ?? null,
        ],
      );
      await client.query('RELEASE SAVEPOINT audit_log');
      return true;
    } catch (error) {
      // The savepoint rollback is what keeps the caller's transaction alive; if
      // even that fails the connection is beyond saving, and the original error
      // below is the one worth reporting.
      await client.query('ROLLBACK TO SAVEPOINT audit_log').catch(() => undefined);
      this.logger.error(
        `Could not record ${event.action} (entity ${event.entityType} ` +
          `${event.entityId ?? 'n/a'}): ${(error as Error).message}`,
      );
      return false;
    }
  }
}
