import { describe, expect, it } from 'vitest';
import {
  earningBreakdown,
  flashDiscountPct,
  isReservationLive,
  judgeCodDeposit,
  mapDeepLink,
  maskIdentityNumberLast3,
  missingRegistrationFields,
  requiredRegistrationDocuments,
  reservationSecondsRemaining,
} from './redesign.rules.js';

describe('redesign rules (Phase F)', () => {
  it('Boss commission model: 85% of Rs 40 fee + Rs 15 = Rs 49', () => {
    expect(earningBreakdown('40.00', '85.00', '15.00')).toEqual({
      deliveryFee: '40.00',
      commissionPct: '85.00',
      commissionAmount: '34.00',
      bonusAmount: '15.00',
      totalAmount: '49.00',
    });
  });

  it('breakdown rounds half-up to paisa like PostgreSQL round()', () => {
    // 30.00 x 85% = 25.50; 33.33 x 85% = 28.3305 -> 28.33
    expect(earningBreakdown('30.00', '85', '15').totalAmount).toBe('40.50');
    expect(earningBreakdown('33.33', '85', '15').commissionAmount).toBe('28.33');
  });

  it('registration requires citizenship/license/selfie docs, vehicle photo when motorised', () => {
    expect(requiredRegistrationDocuments('motorcycle')).toContain('vehicle_photo');
    expect(requiredRegistrationDocuments('bicycle')).not.toContain('vehicle_photo');
    const missing = missingRegistrationFields({
      fullName: 'A Rider',
      addressText: 'Thamel',
      hasHomeLocation: true,
      hasCitizenship: true,
      hasLicense: true,
      licenseExpiry: '2030-01-01',
      vehicleType: 'motorcycle',
      vehicleNumber: 'BA1PA1111',
      consentVersion: 'v1',
      documentTypes: ['nid_front', 'license'],
    });
    expect(missing).toEqual(['documents.nid_back', 'documents.selfie', 'documents.vehicle_photo']);
  });

  it('complete registration has nothing missing', () => {
    expect(
      missingRegistrationFields({
        fullName: 'A Rider',
        addressText: 'Thamel',
        hasHomeLocation: true,
        hasCitizenship: true,
        hasLicense: true,
        licenseExpiry: '2030-01-01',
        vehicleType: 'bicycle',
        vehicleNumber: 'FRAME1',
        consentVersion: 'v1',
        documentTypes: ['nid_front', 'nid_back', 'license', 'selfie'],
      }),
    ).toEqual([]);
  });

  it('reservation liveness is judged by expiry, not status alone', () => {
    const now = new Date('2026-12-15T10:00:00Z');
    const expires = new Date('2026-12-15T10:15:00Z');
    expect(isReservationLive('reserved', expires, now)).toBe(true);
    expect(isReservationLive('reserved', expires, new Date('2026-12-15T10:15:01Z'))).toBe(false);
    expect(isReservationLive('confirmed', expires, now)).toBe(false);
    expect(reservationSecondsRemaining(expires, now)).toBe(900);
  });

  it('Rider Admin masking shows last 3 only', () => {
    expect(maskIdentityNumberLast3('27017201234')).toBe('***234');
  });

  it('map deep-link is a free https maps link with coordinates', () => {
    const link = mapDeepLink(27.7154, 85.3123, 'Fresh Tarkari Thamel');
    expect(link).toContain('27.7154,85.3123');
    expect(link.startsWith('https://')).toBe(true);
  });

  it('flash discount pct and COD deposit judgement', () => {
    expect(flashDiscountPct('100.00', '79.00')).toBe(21);
    expect(judgeCodDeposit('500.00', '1000.00', '600.00')).toEqual({
      ok: false,
      reason: 'exceeds_held',
    });
    expect(judgeCodDeposit('400.00', '1000.00', '600.00')).toEqual({ ok: true });
    expect(judgeCodDeposit('0.00', '1000.00', '0.00')).toEqual({
      ok: false,
      reason: 'not_positive',
    });
  });
});
