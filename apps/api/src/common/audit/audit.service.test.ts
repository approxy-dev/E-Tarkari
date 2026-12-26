import { describe, expect, it } from 'vitest';
import { AUDIT_ACTIONS } from './audit.service.js';

/**
 * The catalog, pinned exactly: the T2.18 eleven plus the two spellings
 * earlier tasks already write (`auth.logout`, `auth.admin_created`), the
 * T3.02 upload actions, the T3.03 store actions the DB trigger does
 * not already write (see `storeUpdate` in the catalog) and the T3.04
 * store-config actions (no trigger exists on the config tables), the
 * T3.05 category actions (no trigger on `categories`), the T3.06
 * product actions (no trigger on `products`) and the T3.07 variant
 * actions (the DB trigger owns price/mrp/is_active updates, so only
 * create and non-trigger updates are API-written; there is no
 * `variant.delete` — DELETE deactivates via the trigger) and the T3.08
 * threshold action (movements audit themselves in the ledger) and the
 * T3.09 batch actions (no trigger on `stock_batches`; DELETE discards
 * under `batch.update`, the expiry job writes `batch.expire` with a
 * null actor) and the T3.10 store-decision actions (the trigger
 * snapshots the status flip as `stores.update`; the API row carries
 * the admin's reason — see phase3-notes §10) and the T4.06 offer
 * actions (the trigger owns create/deactivate/watched updates;
 * `offer.update` covers the rest, `offer.approve`/`offer.reject`
 * carry the decision reason) the T4.07 `order.place` action
 * (no audit trigger on `orders`), the T4.08 `order.cancel`
 * decision record beside the status history and the T4.09 store
 * operations (`order.accept/reject/preparing/ready` beside
 * history, `order.weigh` the only actor record weighing has), the
 * T5.02 `payment.initiate` action (no audit trigger on
 * `payments`), the T5.03 `payment.webhook` action (verified
 * provider callbacks, null actor) and the T5.04
 * `wallet.topup_initiate` / `wallet.credit` actions (the
 * initiation actor record and the callback's money movement)
 * and the T5.05 `refund.process` / `refund.fail` actions (the
 * admin decision record; no audit trigger on `refunds`) and the
 * T5.06 `return.*` actions (claim, review, pickup/receive walk,
 * completion settlement; no audit trigger or status history on
 * `return_requests`) and the T5.08 `review.create` action (the
 * stores/riders DB triggers do not fire on rating columns) and the
 * T6.01 `rider.update` action (the riders DB trigger owns insert
 * and kyc/commission/bonus/expiry/vehicle-number updates, so only
 * non-trigger profile changes and document attaches are
 * API-written; there is no `rider.onboard`) and the T6.02 KYC
 * decision actions (`rider.kyc_approve`/`rider.kyc_reject` carry
 * the reason beside the trigger's `riders.update` snapshot;
 * `rider.document_review` is the only record a document review
 * has, `rider_documents` carrying no trigger) and the T7.01
 * `user.anonymise` action (the admin erasure decision record
 * beside the trigger's redacted `users.update` snapshot) and
 * the T7.09 `order.report_issue` action (the support report's
 * only durable record — no ticket table in the pilot).
 * A rename here splits the audit trail for one event
 * across two actions, and a removal orphans the rows already written — both
 * must be deliberate, reviewed changes to this list, not side effects.
 */
describe('AUDIT_ACTIONS catalog', () => {
  it('contains exactly the spec catalog plus the adopted actions', () => {
    expect(Object.values(AUDIT_ACTIONS).sort()).toEqual(
      [
        'auth.admin_created',
        'auth.login',
        'auth.login_blocked',
        'auth.login_failed',
        'auth.logout',
        'auth.logout_all',
        'auth.mfa_enrolled',
        'auth.password_change',
        'auth.password_reset',
        'auth.recovery_code_used',
        'batch.create',
        'batch.expire',
        'banner.create',
        'banner.delete',
        'banner.update',
        'batch.update',
        'auth.refresh_reuse',
        'category.create',
        'inventory.threshold_update',
        'offer.approve',
        'offer.reject',
        'offer.update',
        'order.place',
        'order.cancel',
        'order.accept',
        'order.reject',
        'order.preparing',
        'order.ready',
        'order.weigh',
        'order.auto_cancel',
        'payment.initiate',
        'payment.webhook',
        'wallet.topup_initiate',
        'wallet.credit',
        'refund.process',
        'refund.fail',
        'return.request',
        'return.approve',
        'return.reject',
        'return.pickup_schedule',
        'return.receive',
        'return.complete',
        'order.reorder',
        'review.create',
        'rider.update',
        'rider.kyc_approve',
        'rider.kyc_reject',
        'rider.document_review',
        'rider.online',
        'rider.offline',
        'rider.license_expired',
        'assignment.offer',
        'assignment.accept',
        'assignment.reject',
        'assignment.expire',
        'order.pickup',
        'order.delivery_code_verify',
        'order.deliver',
        'order.drop',
        'order.delivery_failure_report',
        'order.delivery_failure_confirm',
        'order.report_issue',
        'payout.request',
        'payout.process',
        'payout.reject',
        'cod.remit',
        'settlement.create',
        'settlement.process',
        'settlement.fail',
        'settings.update',
        'category.deactivate',
        'category.update',
        'product.create',
        'product.delete',
        'product.update',
        'store.approve',
        'store.close',
        'store.hours_update',
        'store.suspend',
        'store.staff_add',
        'store.staff_remove',
        'store.staff_update',
        'store.tier_create',
        'store.tier_delete',
        'store.tier_update',
        'store.update',
        'store.zone_create',
        'store.zone_delete',
        'store.zone_update',
        'upload.confirm',
        'upload.create',
        'upload.download',
        'user.anonymise',
        'rider.deletion_request',
        'rider.deletion_request_cancel',
        'rider.deletion_request_approve',
        'rider.deletion_request_reject',
        'rider.temporary_delete',
        'rider.restore_temporary_delete',
        'rider.permanent_delete',
        'user.delete_account',
        'user.status_change',
        'variant.create',
        'variant.update',
        'rider.registration_submit',
        'rider.identity_reveal',
        'package.reserve',
        'package.confirm',
        'package.release',
        'cod.deposit_submit',
        'cod.deposit_confirm',
        'cod.deposit_reject',
        'commission_rule.update',
        'flash_deal.update',
      ].sort(),
    );
  });

  it('fits the audit_logs.action VARCHAR(60) column', () => {
    for (const action of Object.values(AUDIT_ACTIONS)) {
      expect(action.length).toBeLessThanOrEqual(60);
    }
  });
});
