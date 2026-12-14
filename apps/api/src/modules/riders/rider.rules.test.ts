import { describe, expect, it } from 'vitest';
import { AppError } from '../../common/errors/app-error.js';
import {
  LOCATION_HISTORY_THROTTLE_SECONDS,
  ONLINE_LOCATION_MAX_AGE_MINUTES,
  assertKycApproved,
  isAcceptableLicenseExpiry,
  isCalendarDate,
  isKycApproved,
  isLicenseExpiredOn,
  isLocationFresh,
  maskIdentityNumber,
  normalizeIdentityNumber,
  normalizeVehicleNumber,
} from './rider.rules.js';

/**
 * T6.01 pure rules: canonicalisation, masking, expiry, the KYC
 * gate; T6.03: location freshness and the licence-expiry line.
 */
describe('rider rules (T6.01)', () => {
  it('canonicalises identity numbers across spellings', () => {
    expect(normalizeIdentityNumber('27-01-72-01234')).toBe('27017201234');
    expect(normalizeIdentityNumber('27 01 72 01234')).toBe('27017201234');
    expect(normalizeIdentityNumber(' 27017201234 ')).toBe('27017201234');
    expect(normalizeIdentityNumber('ab/12.345')).toBe('AB12345');
  });

  it('refuses identity numbers that cannot be one', () => {
    expect(normalizeIdentityNumber('1234')).toBeNull();
    expect(normalizeIdentityNumber('27-01-72-0123!')).toBeNull();
    expect(normalizeIdentityNumber('')).toBeNull();
    expect(normalizeIdentityNumber('A'.repeat(31))).toBeNull();
  });

  it('canonicalises vehicle numbers, keeping Devanagari plates', () => {
    expect(normalizeVehicleNumber('SU 1 PA 1111')).toBe('SU1PA1111');
    expect(normalizeVehicleNumber('su-1-pa-1111')).toBe('SU1PA1111');
    expect(normalizeVehicleNumber('बा २ ख १२३४')).toBe('बा२ख१२३४');
    expect(normalizeVehicleNumber('!')).toBeNull();
    expect(normalizeVehicleNumber('A')).toBeNull();
  });

  it('masks to the last four only', () => {
    expect(maskIdentityNumber('27017201234')).toBe('****1234');
    expect(maskIdentityNumber('AB12345')).toBe('****2345');
  });

  it('judges calendar dates and license expiry bounds', () => {
    expect(isCalendarDate('2028-02-29')).toBe(true);
    expect(isCalendarDate('2028-02-31')).toBe(false);
    expect(isCalendarDate('2028-13-01')).toBe(false);
    expect(isCalendarDate('15-01-2028')).toBe(false);
    const today = '2026-12-14';
    expect(isAcceptableLicenseExpiry('2026-12-14', today)).toBe(false);
    expect(isAcceptableLicenseExpiry('2026-12-15', today)).toBe(true);
    expect(isAcceptableLicenseExpiry('2046-12-14', today)).toBe(true);
    expect(isAcceptableLicenseExpiry('2046-12-15', today)).toBe(false);
    expect(isAcceptableLicenseExpiry('2020-01-01', today)).toBe(false);
  });

  it('gates on approved KYC, with the status in params', () => {
    expect(isKycApproved('approved')).toBe(true);
    expect(isKycApproved('pending')).toBe(false);
    expect(isKycApproved(null)).toBe(false);
    expect(() => assertKycApproved('approved')).not.toThrow();
    for (const [status, param] of [
      ['pending', 'pending'],
      ['rejected', 'rejected'],
      ['expired', 'expired'],
      [null, 'not_onboarded'],
      [undefined, 'not_onboarded'],
    ] as const) {
      try {
        assertKycApproved(status);
        expect.unreachable();
      } catch (error) {
        expect(error).toBeInstanceOf(AppError);
        expect((error as AppError).code).toBe('KYC_REQUIRED');
        expect((error as AppError).statusCode).toBe(403);
        expect((error as AppError).params).toEqual({ kycStatus: param });
      }
    }
  });
  it('judges location freshness for going online (T6.03)', () => {
    const now = new Date('2026-12-14T06:00:00.000Z');
    expect(ONLINE_LOCATION_MAX_AGE_MINUTES).toBe(5);
    expect(LOCATION_HISTORY_THROTTLE_SECONDS).toBe(30);
    expect(isLocationFresh(null, now)).toBe(false);
    expect(isLocationFresh(new Date(now.getTime() - 4 * 60 * 1000), now)).toBe(true);
    expect(isLocationFresh(new Date(now.getTime() - 5 * 60 * 1000), now)).toBe(true);
    expect(isLocationFresh(new Date(now.getTime() - 5 * 60 * 1000 - 1), now)).toBe(false);
    // Small future skew (app/DB clock drift) is fresh, not stale.
    expect(isLocationFresh(new Date(now.getTime() + 30 * 1000), now)).toBe(true);
  });

  it('draws the licence-expiry line where onboarding does (T6.03)', () => {
    const today = '2026-12-14';
    expect(isLicenseExpiredOn('2026-12-13', today)).toBe(true);
    expect(isLicenseExpiredOn('2026-12-14', today)).toBe(true);
    expect(isLicenseExpiredOn('2026-12-15', today)).toBe(false);
  });
});
