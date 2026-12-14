import { describe, expect, it } from 'vitest';
import {
  KYC_TRANSITIONS,
  REQUIRED_RIDER_DOC_TYPES,
  canDecideKyc,
  judgeRequiredDocuments,
  missingRequiredDocuments,
} from './admin-riders.rules.js';

/**
 * The KYC state machine and required-document rule (T6.02):
 * approve from pending/rejected/expired, reject from
 * pending/approved/expired, same-state repeats illegal;
 * `nid_front` + `license` required, a rejected required document
 * blocks, a pending one does not.
 */
describe('KYC transitions (T6.02)', () => {
  it('allows approve from pending, rejected and expired — never approved', () => {
    expect(canDecideKyc('approve', 'pending')).toBe(true);
    expect(canDecideKyc('approve', 'rejected')).toBe(true);
    expect(canDecideKyc('approve', 'expired')).toBe(true);
    expect(canDecideKyc('approve', 'approved')).toBe(false);
  });

  it('allows reject from pending, approved and expired — never rejected', () => {
    expect(canDecideKyc('reject', 'pending')).toBe(true);
    expect(canDecideKyc('reject', 'approved')).toBe(true);
    expect(canDecideKyc('reject', 'expired')).toBe(true);
    expect(canDecideKyc('reject', 'rejected')).toBe(false);
  });

  it('requires a reason only for rejection', () => {
    expect(KYC_TRANSITIONS.reject.reasonRequired).toBe(true);
    expect(KYC_TRANSITIONS.approve.reasonRequired).toBe(false);
  });
});

describe('required documents (T6.02)', () => {
  it('requires citizenship front and licence, nothing else', () => {
    expect(REQUIRED_RIDER_DOC_TYPES).toEqual(['nid_front', 'license']);
    expect(missingRequiredDocuments([])).toEqual(['nid_front', 'license']);
    expect(missingRequiredDocuments(['nid_front', 'selfie'])).toEqual(['license']);
    expect(missingRequiredDocuments(['license', 'nid_front', 'nid_back'])).toEqual([]);
  });

  it('judges missing and rejected separately; pending does not block', () => {
    expect(judgeRequiredDocuments([])).toEqual({
      missing: ['nid_front', 'license'],
      rejected: [],
    });
    expect(
      judgeRequiredDocuments([
        { docType: 'nid_front', status: 'pending' },
        { docType: 'license', status: 'pending' },
      ]),
    ).toEqual({ missing: [], rejected: [] });
    expect(
      judgeRequiredDocuments([
        { docType: 'nid_front', status: 'approved' },
        { docType: 'license', status: 'rejected' },
        { docType: 'selfie', status: 'rejected' },
      ]),
    ).toEqual({ missing: [], rejected: ['license'] });
  });
});
