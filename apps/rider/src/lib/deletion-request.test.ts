import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiRequest = vi.fn();
vi.mock('./api', () => ({
  apiRequest: (...args: unknown[]) => apiRequest(...args),
}));

import {
  cancelDeletionRequest,
  canRequestDeletion,
  deletionRequestBody,
  deletionRequestPhase,
  fetchMyDeletionRequest,
  normalizeDeletionRequest,
  requestAccountDeletion,
  type RiderDeletionRequest,
} from './deletion-request';

/**
 * Boss policy: riders request deletion, never self-delete.
 * Two-stage: admin review → Temporary Deleted → permanent.
 */

function request(status: string): RiderDeletionRequest {
  return {
    id: 'req-1',
    status,
    reason: null,
    rejectionReason: null,
    createdAt: '2026-12-26T00:00:00.000Z',
  };
}

describe('deletionRequestPhase', () => {
  it('maps none/pending/rejected/cancelled', () => {
    expect(deletionRequestPhase(null)).toBe('none');
    expect(deletionRequestPhase(request('pending'))).toBe('pending');
    expect(deletionRequestPhase(request('rejected'))).toBe('rejected');
    expect(deletionRequestPhase(request('cancelled'))).toBe('cancelled');
  });

  it('treats approved and temporary_deleted as the Temporary Deleted stage', () => {
    expect(deletionRequestPhase(request('approved'))).toBe('approved');
    expect(deletionRequestPhase(request('temporary_deleted'))).toBe('approved');
    expect(deletionRequestPhase(request('temp_deleted'))).toBe('approved');
  });

  it('treats an unknown status as pending, never offering a duplicate', () => {
    expect(deletionRequestPhase(request('under_review'))).toBe('pending');
    expect(canRequestDeletion(request('under_review'))).toBe(false);
  });

  it('allows a fresh request only with none live, or after rejection/cancel', () => {
    expect(canRequestDeletion(null)).toBe(true);
    expect(canRequestDeletion(request('rejected'))).toBe(true);
    expect(canRequestDeletion(request('cancelled'))).toBe(true);
    expect(canRequestDeletion(request('pending'))).toBe(false);
    expect(canRequestDeletion(request('temporary_deleted'))).toBe(false);
  });
});

describe('normalizeDeletionRequest', () => {
  it('keeps the contract shape and the admin rejection note', () => {
    expect(
      normalizeDeletionRequest({
        id: 'r1',
        status: 'rejected',
        reason: 'leaving',
        rejectionReason: 'COD still to settle',
        createdAt: '2026-12-26T00:00:00.000Z',
      }),
    ).toEqual({
      id: 'r1',
      status: 'rejected',
      reason: 'leaving',
      rejectionReason: 'COD still to settle',
      createdAt: '2026-12-26T00:00:00.000Z',
    });
  });

  it('tolerates alternate admin-note fields and blanks', () => {
    const normalized = normalizeDeletionRequest({
      id: 'r2',
      status: 'rejected',
      reason: '  ',
      adminReason: 'finish your delivery first',
    });
    expect(normalized?.reason).toBeNull();
    expect(normalized?.rejectionReason).toBe('finish your delivery first');
    expect(normalized?.createdAt).toBe('');
  });

  it('rejects non-requests', () => {
    expect(normalizeDeletionRequest(null)).toBeNull();
    expect(normalizeDeletionRequest({ status: 'pending' })).toBeNull();
    expect(normalizeDeletionRequest('pending')).toBeNull();
  });
});

describe('deletionRequestBody', () => {
  it('omits a blank reason and trims/caps a given one', () => {
    expect(deletionRequestBody('')).toEqual({});
    expect(deletionRequestBody('   ')).toEqual({});
    expect(deletionRequestBody('  moving abroad ')).toEqual({ reason: 'moving abroad' });
    expect(deletionRequestBody('x'.repeat(600)).reason).toHaveLength(500);
  });
});

describe('deletion-request endpoints', () => {
  beforeEach(() => {
    apiRequest.mockReset();
  });

  it('GETs my request and unwraps { request }', async () => {
    apiRequest.mockResolvedValue({
      request: { id: 'r1', status: 'pending', reason: null, createdAt: '2026-12-26' },
    });
    await expect(fetchMyDeletionRequest()).resolves.toMatchObject({ id: 'r1', status: 'pending' });
    expect(apiRequest).toHaveBeenCalledWith('GET', '/api/v1/me/deletion-request');
  });

  it('GETs null when there is no request', async () => {
    apiRequest.mockResolvedValue({ request: null });
    await expect(fetchMyDeletionRequest()).resolves.toBeNull();
  });

  it('POSTs a request with the optional reason — never a self-delete', async () => {
    apiRequest.mockResolvedValue({ id: 'r9', status: 'pending', reason: 'leaving', createdAt: '' });
    await requestAccountDeletion(' leaving ');
    expect(apiRequest).toHaveBeenCalledWith('POST', '/api/v1/me/deletion-request', {
      reason: 'leaving',
    });
    const methods = apiRequest.mock.calls.map((call) => call[0]);
    expect(methods).not.toContain('DELETE');
  });

  it('DELETE cancels only the request', async () => {
    apiRequest.mockResolvedValue(undefined);
    await cancelDeletionRequest();
    expect(apiRequest).toHaveBeenCalledWith('DELETE', '/api/v1/me/deletion-request');
  });
});
