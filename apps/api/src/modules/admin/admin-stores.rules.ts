import type { StoreStatus } from '../../openapi/schemas/stores.schema.js';

/**
 * The store-status state machine (T3.10). There is no DB state
 * machine for stores (roadmap §5) — `chk_store_open_only_when_approved`
 * is the only schema guard — so this table is the authority, and the
 * service enforces it under the store row lock.
 *
 *   approve : pending   → approved   (first approval)
 *             suspended → approved   (reinstate)
 *             closed    → approved   (reopen; admin-only like every
 *                                     transition here — closing is
 *                                     not deletion, so a mistaken or
 *                                     remediated closure is reversible)
 *   suspend : approved  → suspended  (only a live store can be
 *                                     suspended; a pending application
 *                                     is rejected by closing it)
 *   close   : pending   → closed     (rejected application)
 *             approved  → closed
 *             suspended → closed
 *
 * Everything else — including same-state repeats — is illegal and
 * answers 409 `STORE_STATUS_CONFLICT`. Re-approving an approved store
 * must not silently rewrite `approved_by`/`approved_at` (the original
 * approval is a fact the audit trail and the row should keep), and a
 * repeated suspend/close with a new reason would mint a second
 * decision row for a decision already taken. Contrast admin user
 * status (T2.15), where same-state is a success: there the reason is
 * the only payload and no provenance columns move.
 *
 * Approval never opens the store: `is_open` stays false and the owner
 * opens explicitly once hours/tiers are ready. Suspend and close
 * force `is_open = false` in the same UPDATE statement that flips
 * the status, so `chk_store_open_only_when_approved` is satisfied by
 * the new row and the audit trigger fires exactly once.
 */

export type StoreTransitionAction = 'approve' | 'suspend' | 'close';

export interface StoreTransition {
  /** The status the store lands in. */
  to: StoreStatus;
  /** Statuses the transition may start from. */
  from: readonly StoreStatus[];
  /** Whether the request must carry a reason for the audit log. */
  reasonRequired: boolean;
}

export const STORE_TRANSITIONS: Readonly<Record<StoreTransitionAction, StoreTransition>> = {
  approve: { to: 'approved', from: ['pending', 'suspended', 'closed'], reasonRequired: false },
  suspend: { to: 'suspended', from: ['approved'], reasonRequired: true },
  close: { to: 'closed', from: ['pending', 'approved', 'suspended'], reasonRequired: true },
};

/** Whether `action` may run on a store currently in `status`. */
export function canTransition(action: StoreTransitionAction, status: StoreStatus): boolean {
  return STORE_TRANSITIONS[action].from.includes(status);
}
