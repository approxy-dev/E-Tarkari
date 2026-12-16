import { describe, expect, it } from 'vitest';
import {
  canReserveMore,
  codView,
  deadlineLabel,
  earningsTotalForDay,
  emptyRegistrationForm,
  judgeDepositAmount,
  registrationDraftBody,
  registrationFormFromDraft,
  registrationStepProblems,
  reservationCountdown,
  resumeStep,
  sortPackages,
  withoutTakenPackages,
  withReleasedReservations,
  weeklyEarnings,
  type AvailablePackage,
  type CodLedger,
  type RiderRegistration,
} from './rider-redesign';

describe('registration steps', () => {
  it('judges personal step incl. Nepal pin bounds', () => {
    const form = emptyRegistrationForm();
    expect(registrationStepProblems(form, 1, null)).toEqual(['fullName', 'addressText', 'pin']);
    const filled = {
      ...form,
      fullName: 'Sagar Thapa',
      addressText: 'Thamel, Kathmandu',
      latitude: '27.7154',
      longitude: '85.3123',
    };
    expect(registrationStepProblems(filled, 1, null)).toEqual([]);
    expect(registrationStepProblems({ ...filled, latitude: '10' }, 1, null)).toContain('pin');
  });

  it('blank identity keeps the masked draft value; consent gates submit', () => {
    const draft = {
      citizenshipNumberMasked: '***123',
      licenseNumberMasked: '***456',
      currentStep: 2,
    } as RiderRegistration;
    const form = {
      ...emptyRegistrationForm(),
      licenseExpiry: '2030-01-15',
      vehicleNumber: 'BA 1 PA 1111',
    };
    expect(registrationStepProblems(form, 2, draft)).toEqual([]);
    expect(registrationStepProblems(form, 2, null)).toEqual(['citizenshipNumber', 'licenseNumber']);
    expect(registrationStepProblems(form, 3, draft)).toEqual(['consent']);
    expect(resumeStep(draft)).toBe(2);
    expect(resumeStep(null)).toBe(1);
  });

  it('draft body omits blanks and records consent version', () => {
    const body = registrationDraftBody(
      { ...emptyRegistrationForm(), fullName: ' Sagar ', consent: true },
      3,
    );
    expect(body.fullName).toBe('Sagar');
    expect(body.citizenshipNumber).toBeUndefined();
    expect(body.consentVersion).toBe('rider-kyc-consent-v1');
    expect(body.currentStep).toBe(3);
  });

  it('hydrates from draft without inventing identity numbers', () => {
    const form = registrationFormFromDraft(
      {
        fullName: 'Sagar',
        addressText: 'Baneshwor',
        latitude: 27.69,
        longitude: 85.33,
        licenseExpiry: '2030-01-15',
        vehicleType: 'scooter',
        vehicleNumber: 'BA 2 PA 2222',
        consentAt: '2026-12-15T00:00:00Z',
      } as RiderRegistration,
      'Fallback',
    );
    expect(form.citizenshipNumber).toBe('');
    expect(form.vehicleType).toBe('scooter');
    expect(form.consent).toBe(true);
  });
});

const pkg = (distanceToStoreM: number, totalAmount: string): AvailablePackage =>
  ({ distanceToStoreM, earning: { totalAmount } }) as AvailablePackage;

describe('available packages', () => {
  it('sorts nearest and highest earning', () => {
    const packages = [pkg(900, '80.00'), pkg(300, '50.00'), pkg(600, '120.00')];
    expect(sortPackages(packages, 'nearest').map((p) => p.distanceToStoreM)).toEqual([
      300, 600, 900,
    ]);
    expect(sortPackages(packages, 'earning').map((p) => p.earning.totalAmount)).toEqual([
      '120.00',
      '80.00',
      '50.00',
    ]);
  });

  it('confirm-taken and released packages leave stale state immediately', () => {
    const taken = { orderId: 'a', reservation: { expiresAt: 'x' } } as AvailablePackage;
    const released = { orderId: 'b', reservation: { expiresAt: 'x' } } as AvailablePackage;
    const other = { orderId: 'c', reservation: null } as AvailablePackage;
    const items = [taken, released, other];
    expect(withoutTakenPackages(items, new Set(['a'])).map((p) => p.orderId)).toEqual(['b', 'c']);
    expect(withReleasedReservations(items, new Set(['b']))[1]?.reservation).toBeNull();
    expect(withReleasedReservations(items, new Set(['b']))[0]?.reservation).not.toBeNull();
  });

  it('reservation countdown and cap', () => {
    const now = Date.parse('2026-12-15T10:00:00Z');
    expect(reservationCountdown('2026-12-15T10:14:30Z', now)).toBe('14:30');
    expect(reservationCountdown('2026-12-15T09:59:00Z', now)).toBeNull();
    expect(canReserveMore(1, 2)).toBe(true);
    expect(canReserveMore(2, 2)).toBe(false);
  });
});

describe('COD ledger', () => {
  const ledger = {
    codHeld: '1200.00',
    codPendingDeposit: '200.00',
    codCollected: '5000.00',
    codDeposited: '3800.00',
    overdue: true,
    depositDeadlineHour: 21,
    capAmount: '5000.00',
  } as CodLedger;

  it('depositable excludes pending; cap percent clamps', () => {
    const view = codView(ledger);
    expect(view.depositable).toBe('1000.00');
    expect(view.capPercent).toBe(24);
    expect(view.overdue).toBe(true);
    expect(deadlineLabel(21)).toBe('9 PM');
    expect(deadlineLabel(12)).toBe('12 PM');
    expect(deadlineLabel(0)).toBe('12 AM');
  });

  it('judges deposit amounts', () => {
    expect(judgeDepositAmount('500', '1000.00')).toBe('500.00');
    expect(judgeDepositAmount('1000.01', '1000.00')).toBeNull();
    expect(judgeDepositAmount('0', '1000.00')).toBeNull();
    expect(judgeDepositAmount('abc', '1000.00')).toBeNull();
  });
});

describe('earnings by Kathmandu day', () => {
  const earnings = [
    // 2026-12-15 20:00 UTC = 2026-12-16 01:45 Kathmandu.
    { createdAt: '2026-12-15T20:00:00Z', totalAmount: '100.00' },
    { createdAt: '2026-12-15T05:00:00Z', totalAmount: '66.00' },
  ];
  it('buckets by Kathmandu date, not UTC', () => {
    expect(earningsTotalForDay(earnings, '2026-12-15')).toBe('66.00');
    expect(earningsTotalForDay(earnings, '2026-12-16')).toBe('100.00');
    const week = weeklyEarnings(earnings, '2026-12-16');
    expect(week).toHaveLength(7);
    expect(week[6]).toEqual({ day: '2026-12-16', total: '100.00' });
  });
});
