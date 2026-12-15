import { dictionaries } from '@etarkari/shared/i18n';
import { describe, expect, it } from 'vitest';
import {
  QUEUE_HREFS,
  QUEUE_KEYS,
  anonymiseConfirmMatches,
  candidateSelectionTotals,
  defaultSettlementPeriod,
  documentReviewActions,
  isPlatformAdmin,
  isRemittance,
  kycActions,
  kycApprovalBlockers,
  maskPhone,
  normalizeAdminMoneyInput,
  normalizeBonusInput,
  normalizeCommissionInput,
  offerDecidable,
  optionalReasonBody,
  optionalReferenceBody,
  payoutDecidable,
  queueAge,
  queueCards,
  refundDecidable,
  refundStale,
  returnDecidable,
  settlementCreatePreview,
  settlementDecidable,
  signedUrlUsable,
  storeActionReasonRequired,
  storeActions,
  userActions,
  validatePositiveMoney,
  validateReason,
  validateReference,
  validateSettlementCreate,
  validateSettlementPeriod,
  validateUserSearch,
  worklistTotal,
  type AdminQueues,
  type SettlementCandidate,
} from './admin-ops';

const snapshot = (): AdminQueues => ({
  generatedAt: '2026-12-14T12:00:00.000Z',
  queues: {
    stores: { count: 2, oldestAt: '2026-12-14T11:30:00.000Z' },
    offers: { count: 1, oldestAt: '2026-12-13T12:00:00.000Z' },
    riderKyc: { count: 0, oldestAt: null },
    refunds: { count: 3, oldestAt: '2026-12-10T12:00:00.000Z', staleCount: 1 },
    returns: { count: 1, oldestAt: '2026-12-14T10:00:00.000Z' },
    riderPayouts: { count: 4, oldestAt: '2026-12-14T09:00:00.000Z' },
    settlements: { count: 1, oldestAt: '2026-12-14T08:00:00.000Z' },
    failedDeliveries: { count: 1, oldestAt: '2026-12-14T11:00:00.000Z' },
    staleReadyOrders: {
      count: 2,
      oldestAt: '2026-12-14T11:00:00.000Z',
      thresholdMinutes: 15,
    },
    supportIssues: { count: 5, oldestAt: '2026-12-14T01:00:00.000Z' },
  },
});

describe('admin permission predicate', () => {
  it('only the platform admin may render admin sections', () => {
    expect(isPlatformAdmin('admin')).toBe(true);
    expect(isPlatformAdmin('store_owner')).toBe(false);
    expect(isPlatformAdmin('store_staff')).toBe(false);
    expect(isPlatformAdmin(null)).toBe(false);
    expect(isPlatformAdmin(undefined)).toBe(false);
  });
});

describe('queue cards (T7.04 snapshot → worklists)', () => {
  it('maps all ten queues, seven with worklists', () => {
    const cards = queueCards(snapshot());
    expect(cards.map((card) => card.key)).toEqual([...QUEUE_KEYS]);
    expect(cards.filter((card) => card.href !== null)).toHaveLength(7);
    expect(QUEUE_HREFS.failedDeliveries).toBeNull();
    expect(QUEUE_HREFS.staleReadyOrders).toBeNull();
    expect(QUEUE_HREFS.supportIssues).toBeNull();
    expect(QUEUE_HREFS.returns).toBe('/queues');
  });

  it('carries staleCount and thresholdMinutes only where the API sends them', () => {
    const cards = queueCards(snapshot());
    expect(cards.find((card) => card.key === 'refunds')?.staleCount).toBe(1);
    expect(cards.find((card) => card.key === 'stores')?.staleCount).toBeNull();
    expect(cards.find((card) => card.key === 'staleReadyOrders')?.thresholdMinutes).toBe(15);
    expect(cards.find((card) => card.key === 'refunds')?.thresholdMinutes).toBeNull();
  });

  it('worklist total excludes the rescue/intake counts', () => {
    expect(worklistTotal(snapshot())).toBe(2 + 1 + 0 + 3 + 1 + 4 + 1);
  });

  it('ages the oldest item in whole units from the snapshot instant', () => {
    const at = '2026-12-14T12:00:00.000Z';
    expect(queueAge(at, null)).toBeNull();
    expect(queueAge(at, '2026-12-14T11:30:00.000Z')).toEqual({ unit: 'minutes', value: 30 });
    expect(queueAge(at, '2026-12-13T12:00:00.000Z')).toEqual({ unit: 'hours', value: 24 });
    expect(queueAge(at, '2026-12-10T12:00:00.000Z')).toEqual({ unit: 'days', value: 4 });
    expect(queueAge(at, '2026-12-14T12:30:00.000Z')).toEqual({ unit: 'minutes', value: 0 });
  });
});

describe('decision reason/reference validation mirrors the API', () => {
  it('required reasons refuse blank/whitespace and over-500', () => {
    expect(validateReason('', true)).toBe('reasonRequired');
    expect(validateReason('   ', true)).toBe('reasonRequired');
    expect(validateReason('x'.repeat(501), true)).toBe('reasonTooLong');
    expect(validateReason('  spam listings  ', true)).toBeNull();
  });

  it('optional reasons may be blank but never over-long', () => {
    expect(validateReason('', false)).toBeNull();
    expect(validateReason('x'.repeat(501), false)).toBe('reasonTooLong');
  });

  it('optional body fragments omit blanks and trim', () => {
    expect(optionalReasonBody('')).toEqual({});
    expect(optionalReasonBody('  ok ')).toEqual({ reason: 'ok' });
    expect(optionalReferenceBody(' ')).toEqual({});
    expect(optionalReferenceBody(' TXN-1 ')).toEqual({ reference: 'TXN-1' });
  });

  it('references: COD required, process optional, 100 cap', () => {
    expect(validateReference('', true)).toBe('referenceRequired');
    expect(validateReference('', false)).toBeNull();
    expect(validateReference('x'.repeat(101), false)).toBe('referenceTooLong');
  });
});

describe('money and commission inputs mirror the API regexes', () => {
  it('normalises money, folds Devanagari digits, refuses 3 decimals', () => {
    expect(normalizeAdminMoneyInput('250')).toBe('250.00');
    expect(normalizeAdminMoneyInput(' 250.5 ')).toBe('250.50');
    expect(normalizeAdminMoneyInput('२५०.५०')).toBe('250.50');
    expect(normalizeAdminMoneyInput('250.505')).toBeNull();
    expect(normalizeAdminMoneyInput('-5')).toBeNull();
    expect(normalizeAdminMoneyInput('-5.5', true)).toBe('-5.50');
    expect(normalizeAdminMoneyInput('007')).toBeNull();
    expect(normalizeAdminMoneyInput('')).toBeNull();
  });

  it('COD amount must be positive', () => {
    expect(validatePositiveMoney('0')).toBe('moneyNotPositive');
    expect(validatePositiveMoney('0.00')).toBe('moneyNotPositive');
    expect(validatePositiveMoney('abc')).toBe('moneyInvalid');
    expect(validatePositiveMoney('10.25')).toBeNull();
  });

  it('commission is 0–100 with at most two decimals', () => {
    expect(normalizeCommissionInput('10')).toBe('10.00');
    expect(normalizeCommissionInput('100')).toBe('100.00');
    expect(normalizeCommissionInput('100.01')).toBeNull();
    expect(normalizeCommissionInput('10.005')).toBeNull();
    expect(normalizeCommissionInput('-1')).toBeNull();
  });

  it('rider bonus is 0–10000', () => {
    expect(normalizeBonusInput('50')).toBe('50.00');
    expect(normalizeBonusInput('10000')).toBe('10000.00');
    expect(normalizeBonusInput('10000.01')).toBeNull();
  });
});

describe('store lifecycle actions', () => {
  it('offers only transitions the API accepts', () => {
    expect(storeActions('pending')).toEqual(['approve', 'close']);
    expect(storeActions('approved')).toEqual(['suspend', 'close']);
    expect(storeActions('suspended')).toEqual(['approve', 'close']);
    expect(storeActions('closed')).toEqual(['approve']);
  });

  it('suspend/close reasons required, approve optional', () => {
    expect(storeActionReasonRequired('approve')).toBe(false);
    expect(storeActionReasonRequired('suspend')).toBe(true);
    expect(storeActionReasonRequired('close')).toBe(true);
  });
});

describe('offer/KYC/return decidability', () => {
  it('offers decide only while pending', () => {
    expect(offerDecidable('pending')).toBe(true);
    expect(offerDecidable('approved')).toBe(false);
    expect(offerDecidable('rejected')).toBe(false);
  });

  it('KYC actions exclude the already-in-state decision', () => {
    expect(kycActions('pending')).toEqual(['approve', 'reject']);
    expect(kycActions('approved')).toEqual(['reject']);
    expect(kycActions('rejected')).toEqual(['approve']);
    expect(kycActions('expired')).toEqual(['approve', 'reject']);
  });

  it('document review never offers expired or the current state', () => {
    expect(documentReviewActions('pending')).toEqual(['approved', 'rejected']);
    expect(documentReviewActions('approved')).toEqual(['rejected']);
    expect(documentReviewActions('rejected')).toEqual(['approved']);
    expect(documentReviewActions('expired')).toEqual(['approved', 'rejected']);
  });

  it('returns decide only while requested', () => {
    expect(returnDecidable('requested')).toBe(true);
    expect(returnDecidable('approved')).toBe(false);
  });
});

describe('KYC approval blockers and signed URLs', () => {
  const rider = { missingRequiredDocuments: [] as never[], licenseExpiry: '2027-01-01' };

  it('names missing, rejected-required and expired-licence blockers', () => {
    expect(kycApprovalBlockers(rider, null, '2026-12-14')).toEqual([]);
    expect(
      kycApprovalBlockers(
        { missingRequiredDocuments: ['license'], licenseExpiry: '2027-01-01' },
        null,
        '2026-12-14',
      ),
    ).toEqual(['license']);
    expect(
      kycApprovalBlockers(
        rider,
        [
          {
            docType: 'nid_front',
            status: 'rejected',
            createdAt: '',
            reviewedAt: null,
            reviewedBy: null,
            signedUrl: null,
            signedUrlExpiresAt: null,
            uploadId: null,
          },
        ],
        '2026-12-14',
      ),
    ).toEqual(['nid_front']);
    expect(
      kycApprovalBlockers({ ...rider, licenseExpiry: '2026-12-13' }, null, '2026-12-14'),
    ).toEqual(['license_expired']);
  });

  it('signed URL usable only before expiry', () => {
    const now = new Date('2026-12-14T12:00:00.000Z');
    expect(signedUrlUsable({ signedUrl: null, signedUrlExpiresAt: null }, now)).toBe(false);
    expect(
      signedUrlUsable(
        { signedUrl: 'https://example.invalid/x', signedUrlExpiresAt: '2026-12-14T12:04:00.000Z' },
        now,
      ),
    ).toBe(true);
    expect(
      signedUrlUsable(
        { signedUrl: 'https://example.invalid/x', signedUrlExpiresAt: '2026-12-14T11:59:00.000Z' },
        now,
      ),
    ).toBe(false);
  });
});

describe('user management rules', () => {
  it('search mirrors the schema: ≥3, phone suffix ≥4 digits', () => {
    expect(validateUserSearch('')).toBeNull();
    expect(validateUserSearch('ab')).toBe('searchTooShort');
    expect(validateUserSearch('456')).toBe('searchPhoneTooShort');
    expect(validateUserSearch('4567')).toBeNull();
    expect(validateUserSearch('+977 9812')).toBeNull();
    expect(validateUserSearch('sita')).toBeNull();
  });

  it('self and other admins are protected; others suspend/reactivate', () => {
    expect(userActions({ id: 'a', role: 'admin', status: 'active' }, 'self')).toEqual({
      statusAction: null,
      canAnonymise: false,
      protectedAccount: true,
    });
    expect(
      userActions({ id: 'self', role: 'customer', status: 'active' }, 'self').protectedAccount,
    ).toBe(true);
    expect(userActions({ id: 'c', role: 'customer', status: 'active' }, 'self')).toEqual({
      statusAction: 'suspend',
      canAnonymise: true,
      protectedAccount: false,
    });
    expect(userActions({ id: 'c', role: 'rider', status: 'suspended' }, 'self').statusAction).toBe(
      'reactivate',
    );
  });

  it('type-to-confirm needs the exact name', () => {
    expect(anonymiseConfirmMatches('Sita Sharma', 'Sita Sharma')).toBe(true);
    expect(anonymiseConfirmMatches('  Sita Sharma ', 'Sita Sharma')).toBe(true);
    expect(anonymiseConfirmMatches('sita sharma', 'Sita Sharma')).toBe(false);
    expect(anonymiseConfirmMatches('', 'Sita Sharma')).toBe(false);
  });
});

describe('refund/payout/settlement decidability', () => {
  it('refunds decide only while pending; stale is >48h pending', () => {
    expect(refundDecidable('pending')).toBe(true);
    expect(refundDecidable('processed')).toBe(false);
    expect(refundStale({ status: 'pending', ageSeconds: 48 * 3600 })).toBe(false);
    expect(refundStale({ status: 'pending', ageSeconds: 48 * 3600 + 1 })).toBe(true);
    expect(refundStale({ status: 'processed', ageSeconds: 99 * 3600 })).toBe(false);
  });

  it('payouts decide from requested/processing; remittances never', () => {
    expect(payoutDecidable('requested')).toBe(true);
    expect(payoutDecidable('processing')).toBe(true);
    expect(payoutDecidable('paid')).toBe(false);
    expect(isRemittance({ type: 'cod_remittance' })).toBe(true);
    expect(isRemittance({ type: 'payout' })).toBe(false);
  });

  it('settlements decide from pending/processing', () => {
    expect(settlementDecidable('pending')).toBe(true);
    expect(settlementDecidable('processing')).toBe(true);
    expect(settlementDecidable('paid')).toBe(false);
    expect(settlementDecidable('failed')).toBe(false);
  });
});

const candidate = (overrides: Partial<SettlementCandidate>): SettlementCandidate => ({
  orderId: 'order-1',
  orderNumber: '1001',
  deliveredAt: '2026-12-13T10:00:00.000Z',
  paymentMethod: 'cod',
  paymentStatus: 'paid',
  grossAmount: '200.00',
  commissionAmount: '20.00',
  storeNetAmount: '180.00',
  customerTotal: '250.00',
  deliveryFee: '50.00',
  deliveryDiscount: '0.00',
  riderFee: '40.00',
  deliveryMargin: '10.00',
  refundedAmount: '0.00',
  pendingRefundAmount: '0.00',
  netAfterRefundsAmount: '180.00',
  ...overrides,
});

describe('settlement creation rules', () => {
  it('period: real dates, not inverted, ≤366 days, end not future', () => {
    const today = '2026-12-14';
    expect(validateSettlementPeriod('2026-12-01', '2026-12-14', today)).toBeNull();
    expect(validateSettlementPeriod('2026-02-31', '2026-12-14', today)).toBe('periodInvalid');
    expect(validateSettlementPeriod('2026-12-14', '2026-12-01', today)).toBe('periodInverted');
    expect(validateSettlementPeriod('2025-01-01', '2026-12-14', today)).toBe('periodTooLong');
    expect(validateSettlementPeriod('2026-12-01', '2026-12-15', today)).toBe('periodInFuture');
  });

  it('default period is the last 30 Kathmandu days', () => {
    expect(defaultSettlementPeriod('2026-12-14')).toEqual({
      periodStart: '2026-11-15',
      periodEnd: '2026-12-14',
    });
  });

  it('selection totals are exact paisa sums of selected rows only', () => {
    const rows = [
      candidate({ orderId: 'a' }),
      candidate({
        orderId: 'b',
        grossAmount: '100.50',
        commissionAmount: '10.05',
        storeNetAmount: '90.45',
        refundedAmount: '5.00',
        pendingRefundAmount: '2.00',
        netAfterRefundsAmount: '85.45',
      }),
      candidate({ orderId: 'c', grossAmount: '999.00' }),
    ];
    expect(candidateSelectionTotals(rows, new Set(['a', 'b']))).toEqual({
      orderCount: 2,
      grossAmount: '300.50',
      commissionAmount: '30.05',
      storeNetAmount: '270.45',
      refundedAmount: '5.00',
      pendingRefundAmount: '2.00',
      netAfterRefundsAmount: '265.45',
    });
  });

  it('create validation mirrors batch rules', () => {
    const base = {
      periodStart: '2026-12-01',
      periodEnd: '2026-12-14',
      selectedCount: 2,
      grossAmount: '300.50',
      storeNetAmount: '270.45',
      refundedAmount: '5.00',
      refundOverride: '',
      adjustment: '',
      note: '',
    };
    expect(validateSettlementCreate(base, '2026-12-14')).toBeNull();
    expect(validateSettlementCreate({ ...base, selectedCount: 0 }, '2026-12-14')).toBe(
      'noOrdersSelected',
    );
    expect(validateSettlementCreate({ ...base, selectedCount: 201 }, '2026-12-14')).toBe(
      'tooManyOrders',
    );
    expect(validateSettlementCreate({ ...base, refundOverride: '-1' }, '2026-12-14')).toBe(
      'refundOverrideInvalid',
    );
    expect(validateSettlementCreate({ ...base, adjustment: 'abc' }, '2026-12-14')).toBe(
      'adjustmentInvalid',
    );
    expect(validateSettlementCreate({ ...base, adjustment: '300.51' }, '2026-12-14')).toBe(
      'adjustmentExceedsGross',
    );
    expect(
      validateSettlementCreate(
        { ...base, storeNetAmount: '15.00', adjustment: '-20.00' },
        '2026-12-14',
      ),
    ).toBe('netNegative');
    expect(validateSettlementCreate({ ...base, note: 'x'.repeat(501) }, '2026-12-14')).toBe(
      'noteTooLong',
    );
    // T9.09: an override that drives the final net negative is now
    // refused client-side too (270.45 store net − 300 override < 0),
    // and exactly-zero net is allowed.
    expect(validateSettlementCreate({ ...base, refundOverride: '300.00' }, '2026-12-14')).toBe(
      'netNegative',
    );
    expect(
      validateSettlementCreate({ ...base, refundOverride: '270.45' }, '2026-12-14'),
    ).toBeNull();
    expect(
      validateSettlementCreate(
        { ...base, refundOverride: '270.45', adjustment: '-0.01' },
        '2026-12-14',
      ),
    ).toBe('netNegative');
  });

  it('final-net preview is exact paisa arithmetic (T9.09)', () => {
    const totals = { storeNetAmount: '270.45', refundedAmount: '5.00' };
    expect(settlementCreatePreview(totals, '', '')).toEqual({
      refundDeduction: '5.00',
      adjustment: '0.00',
      finalNet: '265.45',
    });
    expect(settlementCreatePreview(totals, '10', '-20.50')).toEqual({
      refundDeduction: '10.00',
      adjustment: '-20.50',
      finalNet: '239.95',
    });
    expect(settlementCreatePreview(totals, '0', '5')).toEqual({
      refundDeduction: '0.00',
      adjustment: '5.00',
      finalNet: '275.45',
    });
    // Invalid money text hides the preview instead of guessing.
    expect(settlementCreatePreview(totals, 'abc', '')).toBeNull();
    expect(settlementCreatePreview(totals, '', '1.234')).toBeNull();
    expect(settlementCreatePreview(totals, '-1', '')).toBeNull();
  });
});

describe('admin i18n coverage en+ne', () => {
  it('has queue, status, validation and decision keys in both locales', () => {
    for (const dictionary of [dictionaries.en, dictionaries.ne]) {
      const admin = dictionary.console.admin;
      for (const key of QUEUE_KEYS) {
        expect(admin.queues.queue[key].title).toBeTruthy();
        expect(admin.queues.queue[key].help).toBeTruthy();
      }
      for (const status of ['pending', 'approved', 'suspended', 'closed'] as const) {
        expect(admin.stores.status[status]).toBeTruthy();
      }
      for (const status of ['pending', 'approved', 'rejected', 'expired'] as const) {
        expect(admin.kyc.kycStatus[status]).toBeTruthy();
        expect(admin.kyc.docStatus[status]).toBeTruthy();
      }
      for (const doc of [
        'nid_front',
        'nid_back',
        'license',
        'vehicle_registration',
        'selfie',
      ] as const) {
        expect(admin.kyc.docType[doc]).toBeTruthy();
      }
      for (const key of [
        'reasonRequired',
        'commissionInvalid',
        'periodInFuture',
        'netNegative',
        'confirmNameMismatch',
      ] as const) {
        expect(admin.validation[key]).toBeTruthy();
      }
      expect(admin.users.anonymiseHelp).toBeTruthy();
      expect(admin.payouts.codHelp).toBeTruthy();
      expect(admin.settlements.confirmCreateHelp).toBeTruthy();
      expect(dictionary.console.roles.customer).toBeTruthy();
      expect(dictionary.console.roles.rider).toBeTruthy();
    }
  });
});

describe('maskPhone (fix 4)', () => {
  it('keeps country code and last four only', () => {
    expect(maskPhone('+9779812345678')).toBe('+977******5678');
    expect(maskPhone('9812345678')).toBe('******5678');
    expect(maskPhone('123')).toBe('****');
  });
});
