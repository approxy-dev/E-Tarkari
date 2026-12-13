import { describe, expect, it } from 'vitest';
import { AUDIT_ACTIONS } from './audit.service.js';

/**
 * The T2.18 catalog, pinned exactly: the eleven actions the spec lists plus
 * the two spellings earlier tasks already write (`auth.logout`,
 * `auth.admin_created`). A rename here splits the audit trail for one event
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
        'auth.refresh_reuse',
        'user.delete_account',
        'user.status_change',
      ].sort(),
    );
  });

  it('fits the audit_logs.action VARCHAR(60) column', () => {
    for (const action of Object.values(AUDIT_ACTIONS)) {
      expect(action.length).toBeLessThanOrEqual(60);
    }
  });
});
