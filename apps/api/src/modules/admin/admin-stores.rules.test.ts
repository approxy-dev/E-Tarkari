import { describe, expect, it } from 'vitest';
import type { StoreStatus } from '../../openapi/schemas/stores.schema.js';
import {
  STORE_TRANSITIONS,
  canTransition,
  type StoreTransitionAction,
} from './admin-stores.rules.js';

/**
 * The T3.10 state machine, exhaustively: every action × every status.
 * The table is the authority (no DB state machine for stores), so a
 * drift here is a behaviour change, not a refactor.
 */

const STATUSES: readonly StoreStatus[] = ['pending', 'approved', 'suspended', 'closed'];

const EXPECTED: Record<StoreTransitionAction, Record<StoreStatus, boolean>> = {
  // First approval, reinstate, reopen. Never re-approve.
  approve: { pending: true, approved: false, suspended: true, closed: true },
  // Only a live store suspends; pending is rejected by closing.
  suspend: { pending: false, approved: true, suspended: false, closed: false },
  // Reject, shut a live store, make a suspension permanent. Never re-close.
  close: { pending: true, approved: true, suspended: true, closed: false },
};

describe('store status transitions (T3.10)', () => {
  for (const action of Object.keys(EXPECTED) as StoreTransitionAction[]) {
    for (const status of STATUSES) {
      it(`${action} from ${status} is ${EXPECTED[action][status] ? 'allowed' : 'refused'}`, () => {
        expect(canTransition(action, status)).toBe(EXPECTED[action][status]);
      });
    }
  }

  it('lands in the status the action names', () => {
    expect(STORE_TRANSITIONS.approve.to).toBe('approved');
    expect(STORE_TRANSITIONS.suspend.to).toBe('suspended');
    expect(STORE_TRANSITIONS.close.to).toBe('closed');
  });

  it('requires a reason for suspend and close, not for approve', () => {
    expect(STORE_TRANSITIONS.approve.reasonRequired).toBe(false);
    expect(STORE_TRANSITIONS.suspend.reasonRequired).toBe(true);
    expect(STORE_TRANSITIONS.close.reasonRequired).toBe(true);
  });

  it('no transition starts from its own target status (same-state is a conflict)', () => {
    for (const transition of Object.values(STORE_TRANSITIONS)) {
      expect(transition.from).not.toContain(transition.to);
    }
  });
});
