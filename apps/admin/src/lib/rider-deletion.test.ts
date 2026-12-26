import { dictionaries } from '@etarkari/shared/i18n';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiRequest = vi.fn();
vi.mock('./api', () => ({
  apiRequest: (...args: unknown[]) => apiRequest(...args),
}));

import {
  approveRiderDeletionRequest,
  canApproveDeletionRequest,
  canPermanentlyDelete,
  listRiderDeletionRequests,
  listTemporaryDeletedRiders,
  normalizeBlockers,
  normalizeTemporaryDeletedRider,
  permanentDeleteUser,
  permanentOnlyBlockers,
  rejectRiderDeletionRequest,
  restoreTemporaryDeletedUser,
  riderIsWorking,
  temporaryDeleteUser,
  temporaryMoveBlockers,
} from './rider-deletion';

/**
 * Boss policy, two-stage: approve/move → Temporary Deleted
 * (restorable, no rides/packages; working/active/reserved cannot
 * move), permanent delete only from Temporary Deleted (blocked
 * by remaining COD, working, unpaid earnings/open payout).
 */

describe('blocker normalisation + classification', () => {
  it('normalises codes, prose and objects', () => {
    expect(normalizeBlockers(['cod_remaining', 'Rider is busy', { code: 'open-payout' }])).toEqual([
      { code: 'cod_remaining', message: null },
      { code: null, message: 'Rider is busy' },
      { code: 'open_payout', message: null },
    ]);
    expect(normalizeBlockers(undefined)).toEqual([]);
    expect(normalizeBlockers([{ message: 'COD Rs 500 remains' }])).toEqual([
      { code: null, message: 'COD Rs 500 remains' },
    ]);
  });

  it('working/active/reserved block stage one; COD/unpaid/payout block only stage two', () => {
    const blockers = normalizeBlockers([
      'cod_remaining',
      'unpaid_earnings',
      'open_payout',
      'rider_working',
      'reserved_package',
    ]);
    expect(temporaryMoveBlockers(blockers).map((b) => b.code)).toEqual([
      'rider_working',
      'reserved_package',
    ]);
    expect(permanentOnlyBlockers(blockers).map((b) => b.code)).toEqual([
      'cod_remaining',
      'unpaid_earnings',
      'open_payout',
    ]);
  });

  it('approve (move to Temporary Deleted) is allowed with COD/unpaid but not while working', () => {
    expect(canApproveDeletionRequest(normalizeBlockers(['cod_remaining', 'open_payout']))).toBe(
      true,
    );
    expect(canApproveDeletionRequest(normalizeBlockers(['active_delivery']))).toBe(false);
    expect(canApproveDeletionRequest(normalizeBlockers(['rider_online']))).toBe(false);
    expect(canApproveDeletionRequest([])).toBe(true);
  });

  it('permanent delete needs zero blockers of any kind', () => {
    expect(canPermanentlyDelete([])).toBe(true);
    expect(canPermanentlyDelete(normalizeBlockers(['cod_remaining']))).toBe(false);
    expect(canPermanentlyDelete(normalizeBlockers(['unpaid']))).toBe(false);
    expect(canPermanentlyDelete(normalizeBlockers(['working']))).toBe(false);
  });
});

describe('riderIsWorking', () => {
  it('online, busy or holding a package cannot move to Temporary Deleted', () => {
    expect(riderIsWorking({ riderStatus: 'offline', currentOrderId: null })).toBe(false);
    expect(riderIsWorking({ riderStatus: 'online', currentOrderId: null })).toBe(true);
    expect(riderIsWorking({ riderStatus: 'busy', currentOrderId: null })).toBe(true);
    expect(riderIsWorking({ riderStatus: 'offline', currentOrderId: 'o1' })).toBe(true);
  });
});

describe('temporary-deleted normalisation', () => {
  it('targets riderUserId for /admin/users/:id actions when present', () => {
    const rider = normalizeTemporaryDeletedRider({
      id: 'row-1',
      riderUserId: 'user-1',
      fullName: 'Sita Sharma',
      phone: '+977******4567',
      temporaryDeletedAt: '2026-12-26T00:00:00.000Z',
      reason: 'requested',
      blockers: ['cod_remaining'],
    });
    expect(rider?.userId).toBe('user-1');
    expect(rider?.blockers).toEqual([{ code: 'cod_remaining', message: null }]);
  });

  it('falls back to id as the user id', () => {
    expect(normalizeTemporaryDeletedRider({ id: 'user-2', fullName: 'Ram' })?.userId).toBe(
      'user-2',
    );
    expect(normalizeTemporaryDeletedRider({ fullName: 'No id' })).toBeNull();
  });
});

describe('deletion endpoints', () => {
  beforeEach(() => {
    apiRequest.mockReset();
    apiRequest.mockResolvedValue({ items: [] });
  });

  it('lists pending requests and temporary-deleted riders', async () => {
    await listRiderDeletionRequests();
    expect(apiRequest).toHaveBeenCalledWith(
      'GET',
      '/api/v1/admin/rider-deletion-requests?status=pending',
    );
    await listTemporaryDeletedRiders();
    expect(apiRequest).toHaveBeenCalledWith('GET', '/api/v1/admin/temporary-deleted-riders');
  });

  it('approve/reject hit the request endpoints', async () => {
    await approveRiderDeletionRequest('req 1');
    expect(apiRequest).toHaveBeenCalledWith(
      'POST',
      '/api/v1/admin/rider-deletion-requests/req%201/approve',
      {},
    );
    await rejectRiderDeletionRequest('req-1', 'COD remains');
    expect(apiRequest).toHaveBeenCalledWith(
      'POST',
      '/api/v1/admin/rider-deletion-requests/req-1/reject',
      { reason: 'COD remains' },
    );
  });

  it('temporary-delete / restore / permanent-delete hit the user endpoints', async () => {
    await temporaryDeleteUser('user-1', ' requested ');
    expect(apiRequest).toHaveBeenCalledWith('POST', '/api/v1/admin/users/user-1/temporary-delete', {
      reason: 'requested',
    });
    await restoreTemporaryDeletedUser('user-1');
    expect(apiRequest).toHaveBeenCalledWith(
      'POST',
      '/api/v1/admin/users/user-1/restore-temporary-delete',
      {},
    );
    await permanentDeleteUser('user-1', 'settled');
    expect(apiRequest).toHaveBeenCalledWith('POST', '/api/v1/admin/users/user-1/permanent-delete', {
      reason: 'settled',
    });
  });
});

describe('two-stage deletion i18n en+ne', () => {
  it('has request, temporary-deleted, restore and permanent copy in both locales', () => {
    for (const dictionary of [dictionaries.en, dictionaries.ne]) {
      const riderAdmin = dictionary.console.riderAdmin;
      expect(riderAdmin.tabs.deletion).toBeTruthy();
      expect(riderAdmin.tabs.temporaryDeleted).toBeTruthy();
      expect(riderAdmin.deletionApprove).toBeTruthy();
      expect(riderAdmin.moveToTemporaryDeleted).toBeTruthy();
      expect(riderAdmin.moveToTemporaryDeletedBlockedWorking).toBeTruthy();
      expect(riderAdmin.temporaryDeletedTitle).toBeTruthy();
      expect(riderAdmin.restore).toBeTruthy();
      expect(riderAdmin.permanentDelete).toBeTruthy();
      expect(riderAdmin.permanentDeleteBlocked).toBeTruthy();
      expect(riderAdmin.temporaryDeactivate).toBeTruthy();
      expect(riderAdmin.deletionBlocker.cod_remaining).toBeTruthy();
      expect(riderAdmin.deletionBlocker.unpaid_earnings).toBeTruthy();
      expect(riderAdmin.deletionBlocker.open_payout).toBeTruthy();
      expect(dictionary.mobile.riderDeletionTitle).toBeTruthy();
      expect(dictionary.mobile.riderDeletionPendingHelp).toBeTruthy();
      expect(dictionary.mobile.riderDeletionApprovedTitle).toBeTruthy();
      expect(dictionary.console.admin.users.suspend).toBeTruthy();
      expect(dictionary.console.admin.users.anonymise).toBeTruthy();
    }
  });
});
