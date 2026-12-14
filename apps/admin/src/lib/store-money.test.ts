import { dictionaries } from '@etarkari/shared/i18n';
import { describe, expect, it } from 'vitest';
import {
  OFFER_SERVER_RULE_KEYS,
  buildCreateOfferBody,
  buildUpdateOfferBody,
  canReadSales,
  canReadSettlements,
  canWriteOffers,
  defaultSalesRange,
  emptyOfferDraft,
  instantToKathmanduInput,
  isMaterialOfferEdit,
  kathmanduDay,
  kathmanduInputToInstant,
  moneyStringToPaisa,
  offerDraftFrom,
  offerWindowState,
  paisaToMoneyString,
  salesDailySumsToTotal,
  salesPresetRange,
  salesReportCsv,
  settlementItemsNet,
  settlementReconciles,
  sumMoney,
  validateOfferDraft,
  validateSalesRange,
  type Offer,
  type OfferDraft,
  type SalesReport,
  type Settlement,
} from './store-money';

const offer: Offer = {
  id: 'offer-1',
  storeId: 'store-1',
  scope: 'store',
  code: 'FEST50',
  titleEn: 'Festival sale',
  titleNe: 'चाडपर्व सेल',
  descriptionEn: null,
  descriptionNe: null,
  discountType: 'percentage',
  discountValue: '10.00',
  maxDiscountAmount: '200.00',
  minOrderAmount: '500.00',
  startsAt: '2026-12-14T00:00:00.000Z',
  endsAt: '2026-12-21T00:00:00.000Z',
  usageLimitTotal: 100,
  usageLimitPerUser: 1,
  usedCount: 3,
  firstOrderOnly: false,
  isActive: true,
  fundedBy: 'store',
  approval: 'approved',
  approvedBy: 'admin-1',
  appliesTo: 'all_products',
  autoApplied: false,
  targets: [],
  createdBy: 'owner-1',
  createdAt: '2026-12-13T00:00:00.000Z',
  updatedAt: '2026-12-13T00:00:00.000Z',
};

function draft(overrides: Partial<OfferDraft> = {}): OfferDraft {
  return {
    ...emptyOfferDraft(new Date('2026-12-14T04:15:00.000Z')),
    titleEn: 'Sale',
    titleNe: 'सेल',
    discountValue: '10',
    ...overrides,
  };
}

describe('money permissions (mirror the API)', () => {
  it('offer writes are owner/manager; staff read only', () => {
    expect(canWriteOffers('owner')).toBe(true);
    expect(canWriteOffers('manager')).toBe(true);
    expect(canWriteOffers('staff')).toBe(false);
    expect(canWriteOffers(null)).toBe(false);
  });

  it('settlements and the sales page are owner/manager money', () => {
    for (const predicate of [canReadSettlements, canReadSales]) {
      expect(predicate('owner')).toBe(true);
      expect(predicate('manager')).toBe(true);
      expect(predicate('staff')).toBe(false);
      expect(predicate(null)).toBe(false);
    }
  });
});

describe('signed money strings (BigInt paisa)', () => {
  it('scales and unscales exactly, including negatives', () => {
    expect(moneyStringToPaisa('55.10')).toBe(5510n);
    expect(moneyStringToPaisa('-5.50')).toBe(-550n);
    expect(moneyStringToPaisa('0.00')).toBe(0n);
    expect(paisaToMoneyString(-550n)).toBe('-5.50');
    expect(paisaToMoneyString(5n)).toBe('0.05');
    expect(sumMoney(['100.10', '-0.20', '0.30'])).toBe('100.20');
  });
});

describe('Kathmandu wall-clock conversion', () => {
  it('round-trips instants through datetime-local values at UTC+05:45', () => {
    // 2026-12-14T00:00Z is 05:45 in Kathmandu.
    expect(instantToKathmanduInput('2026-12-14T00:00:00.000Z')).toBe('2026-12-14T05:45');
    expect(kathmanduInputToInstant('2026-12-14T05:45')).toBe('2026-12-14T00:00:00.000Z');
    expect(kathmanduInputToInstant('2026-12-14T00:00')).toBe('2026-12-13T18:15:00.000Z');
  });

  it('refuses impossible dates instead of rolling over', () => {
    expect(kathmanduInputToInstant('2026-02-31T10:00')).toBeNull();
    expect(kathmanduInputToInstant('2026-12-14T24:00')).toBeNull();
    expect(kathmanduInputToInstant('not-a-date')).toBeNull();
  });

  it('names the Kathmandu day containing an instant', () => {
    expect(kathmanduDay(new Date('2026-12-14T18:14:00.000Z'))).toBe('2026-12-14');
    expect(kathmanduDay(new Date('2026-12-14T18:15:00.000Z'))).toBe('2026-12-15');
  });
});

describe('offer draft validation (mirrors T4.06)', () => {
  it('accepts a plain percentage offer and a free-delivery offer', () => {
    expect(validateOfferDraft(draft())).toEqual({});
    expect(validateOfferDraft(draft({ discountType: 'free_delivery', discountValue: '' }))).toEqual(
      {},
    );
  });

  it('enforces discount value rules per type', () => {
    expect(validateOfferDraft(draft({ discountValue: '0' })).discountValue).toBe(
      'percentageAboveZero',
    );
    expect(validateOfferDraft(draft({ discountValue: '100.01' })).discountValue).toBe(
      'percentageAbove100',
    );
    expect(validateOfferDraft(draft({ discountValue: '100' }))).toEqual({});
    expect(
      validateOfferDraft(draft({ discountType: 'fixed_amount', discountValue: '0.00' }))
        .discountValue,
    ).toBe('fixedAboveZero');
    // Three decimals are refused, never rounded.
    expect(validateOfferDraft(draft({ discountValue: '10.505' })).discountValue).toBe(
      'moneyInvalid',
    );
    // Devanagari digits fold.
    expect(validateOfferDraft(draft({ discountValue: '१०' }))).toEqual({});
  });

  it('refuses a cap on free delivery and a zero cap elsewhere', () => {
    expect(
      validateOfferDraft(
        draft({ discountType: 'free_delivery', discountValue: '', maxDiscountAmount: '100' }),
      ).maxDiscountAmount,
    ).toBe('freeDeliveryCap');
    expect(validateOfferDraft(draft({ maxDiscountAmount: '0' })).maxDiscountAmount).toBe(
      'capAboveZero',
    );
  });

  it('enforces code shape, titles and the validity window', () => {
    expect(validateOfferDraft(draft({ code: 'AB' })).code).toBe('codeLength');
    expect(validateOfferDraft(draft({ code: '-ABC' })).code).toBe('codeFormat');
    expect(validateOfferDraft(draft({ code: 'fest-50_x' }))).toEqual({});
    expect(validateOfferDraft(draft({ titleNe: ' ' })).titleNe).toBe('required');
    const same = draft();
    expect(validateOfferDraft({ ...same, endsAt: same.startsAt }).endsAt).toBe('endsAfterStarts');
  });

  it('enforces usage limits against each other and the used count', () => {
    expect(
      validateOfferDraft(draft({ usageLimitTotal: '5', usageLimitPerUser: '6' })).usageLimitPerUser,
    ).toBe('perUserExceedsTotal');
    expect(validateOfferDraft(draft({ usageLimitTotal: '2' }), 3).usageLimitTotal).toBe(
      'totalBelowUsed',
    );
    expect(validateOfferDraft(draft({ usageLimitTotal: '0' })).usageLimitTotal).toBe(
      'usageInvalid',
    );
    expect(validateOfferDraft(draft({ usageLimitTotal: '', usageLimitPerUser: '' }))).toEqual({});
  });

  it('boundaries: code/title/target/usage limits are exact', () => {
    expect(validateOfferDraft(draft({ code: 'A'.repeat(40) }))).toEqual({});
    expect(validateOfferDraft(draft({ code: 'A'.repeat(41) })).code).toBe('codeLength');
    expect(validateOfferDraft(draft({ titleEn: 'x'.repeat(150) }))).toEqual({});
    expect(validateOfferDraft(draft({ titleEn: 'x'.repeat(151) })).titleEn).toBe('tooLong');
    const hundred = Array.from({ length: 100 }, (_, i) => `id-${i}`);
    expect(validateOfferDraft(draft({ targetKind: 'products', targetIds: hundred }))).toEqual({});
    expect(
      validateOfferDraft(draft({ targetKind: 'products', targetIds: [...hundred, 'id-100'] }))
        .targetIds,
    ).toBe('targetsTooMany');
    expect(validateOfferDraft(draft({ usageLimitTotal: '1000000' }))).toEqual({});
    expect(validateOfferDraft(draft({ usageLimitTotal: '1000001' })).usageLimitTotal).toBe(
      'usageInvalid',
    );
    expect(validateOfferDraft(draft({ minOrderAmount: '-5' })).minOrderAmount).toBe('moneyInvalid');
    expect(validateOfferDraft(draft({ minOrderAmount: '0' }))).toEqual({});
  });

  it('enforces target selection', () => {
    expect(validateOfferDraft(draft({ targetKind: 'products', targetIds: [] })).targetIds).toBe(
      'targetsRequired',
    );
    expect(
      validateOfferDraft(draft({ targetKind: 'categories', targetIds: ['a', 'a'] })).targetIds,
    ).toBe('targetsDuplicate');
    expect(validateOfferDraft(draft({ targetKind: 'products', targetIds: ['a', 'b'] }))).toEqual(
      {},
    );
  });
});

describe('offer bodies', () => {
  it('builds a create body: upper-cased code, canonical money, no fundedBy', () => {
    const body = buildCreateOfferBody(
      draft({ code: ' fest50 ', discountValue: '10.5', minOrderAmount: '', maxDiscountAmount: '' }),
    );
    expect(body.code).toBe('FEST50');
    expect(body.discountValue).toBe('10.50');
    expect(body.minOrderAmount).toBe('0.00');
    expect(body.maxDiscountAmount).toBeNull();
    expect(body.usageLimitPerUser).toBe(1);
    expect('fundedBy' in body).toBe(false);
    expect(body.targets).toEqual([]);
  });

  it('free delivery sends zero value and a null cap; empty code is auto-applied', () => {
    const body = buildCreateOfferBody(
      draft({ discountType: 'free_delivery', discountValue: '99', maxDiscountAmount: '5' }),
    );
    expect(body.code).toBeNull();
    expect(body.discountValue).toBe('0.00');
    expect(body.maxDiscountAmount).toBeNull();
  });

  it('targets carry their kind; update restates the merged state', () => {
    const body = buildUpdateOfferBody(draft({ targetKind: 'categories', targetIds: ['cat-1'] }));
    expect(body.targets).toEqual([{ type: 'category', id: 'cat-1' }]);
  });

  it('draftFrom round-trips an offer without inventing changes', () => {
    const roundTripped = offerDraftFrom(offer);
    expect(validateOfferDraft(roundTripped, offer.usedCount)).toEqual({});
    expect(isMaterialOfferEdit(offer, roundTripped)).toBe(false);
  });

  it('material edit detection: isActive-only is not material, value change is', () => {
    const base = offerDraftFrom(offer);
    expect(isMaterialOfferEdit(offer, { ...base, isActive: false })).toBe(false);
    expect(isMaterialOfferEdit(offer, { ...base, discountValue: '20' })).toBe(true);
    expect(isMaterialOfferEdit(offer, { ...base, discountValue: '10.00' })).toBe(false);
    expect(isMaterialOfferEdit(offer, { ...base, titleEn: 'New title' })).toBe(true);
  });

  it('window state follows starts/ends', () => {
    expect(offerWindowState(offer, new Date('2026-12-13T00:00:00.000Z'))).toBe('upcoming');
    expect(offerWindowState(offer, new Date('2026-12-15T00:00:00.000Z'))).toBe('live');
    expect(offerWindowState(offer, new Date('2026-12-22T00:00:00.000Z'))).toBe('expired');
  });
});

const settlement: Settlement = {
  id: 'settlement-1',
  storeId: 'store-1',
  store: { id: 'store-1', nameEn: 'Store', nameNe: 'पसल', slug: 'store' },
  status: 'paid',
  periodStart: '2026-12-01',
  periodEnd: '2026-12-07',
  ordersCount: 2,
  grossAmount: '1000.00',
  commissionAmount: '100.00',
  refundAmount: '50.00',
  adjustment: '-10.00',
  netAmount: '840.00',
  reference: 'BANK-REF-1',
  note: null,
  failureReason: null,
  createdAt: '2026-12-08T00:00:00.000Z',
  processedAt: '2026-12-09T00:00:00.000Z',
};

describe('settlement display checks', () => {
  it('reconciles gross − commission − refunds + adjustment = net exactly', () => {
    expect(settlementReconciles(settlement)).toBe(true);
    expect(settlementReconciles({ ...settlement, netAmount: '840.01' })).toBe(false);
  });

  it('sums item nets in exact paisa', () => {
    expect(
      settlementItemsNet([
        {
          id: 'i1',
          orderId: 'o1',
          orderNumber: '1001',
          grossAmount: '600.00',
          commissionAmount: '60.00',
          netAmount: '540.00',
          deliveredAt: null,
          releasedAt: null,
        },
        {
          id: 'i2',
          orderId: 'o2',
          orderNumber: '1002',
          grossAmount: '400.00',
          commissionAmount: '40.00',
          netAmount: '360.00',
          deliveredAt: null,
          releasedAt: null,
        },
      ]),
    ).toBe('900.00');
  });
});

const report: SalesReport = {
  storeId: 'store-1',
  timezone: 'Asia/Kathmandu',
  from: '2026-12-13',
  to: '2026-12-14',
  daily: [
    { date: '2026-12-13', ordersPlaced: 1, deliveredOrders: 0, revenue: '0.00' },
    { date: '2026-12-14', ordersPlaced: 2, deliveredOrders: 1, revenue: '250.50' },
  ],
  totals: { ordersPlaced: 3, deliveredOrders: 1, revenue: '250.50' },
  topProducts: [],
};

describe('sales report logic', () => {
  it('validates ranges like the endpoint (≤366 days, not inverted)', () => {
    expect(validateSalesRange('2026-12-01', '2026-12-14')).toBeNull();
    expect(validateSalesRange('2026-12-14', '2026-12-01')).toBe('rangeInverted');
    expect(validateSalesRange('2025-01-01', '2026-01-02')).toBe('rangeTooLong');
    expect(validateSalesRange('2026-02-31', '2026-03-01')).toBe('dateInvalid');
    expect(validateSalesRange('2026-01-01', '2027-01-01')).toBeNull(); // 366 inclusive
    expect(validateSalesRange('2026-01-01', '2027-01-02')).toBe('rangeTooLong'); // 367
    expect(validateSalesRange('2026-12-14', '2026-12-14')).toBeNull(); // single day
    expect(validateSalesRange('', '2026-12-14')).toBe('dateInvalid');
    expect(validateSalesRange('2024-02-29', '2024-02-29')).toBeNull(); // leap day exists
    expect(validateSalesRange('2026-02-29', '2026-03-01')).toBe('dateInvalid');
  });

  it('default and preset ranges end on the Kathmandu day', () => {
    const now = new Date('2026-12-14T10:00:00.000Z'); // 15:45 Kathmandu
    expect(defaultSalesRange(now)).toEqual({ from: '2026-11-15', to: '2026-12-14' });
    expect(salesPresetRange('last7', now)).toEqual({ from: '2026-12-08', to: '2026-12-14' });
  });

  it('daily rows sum to the server total; CSV carries rows plus totals', () => {
    expect(salesDailySumsToTotal(report)).toBe(true);
    expect(salesReportCsv(report)).toBe(
      'date,orders_placed,delivered_orders,revenue_npr\n' +
        '2026-12-13,1,0,0.00\n' +
        '2026-12-14,2,1,250.50\n' +
        'total_2026-12-13_to_2026-12-14,3,1,250.50\n',
    );
  });
});

describe('money i18n coverage', () => {
  it('every validation suffix the logic can emit exists in en + ne', () => {
    for (const suffix of Object.values(OFFER_SERVER_RULE_KEYS)) {
      expect(
        dictionaries.en.console.offers.validation[
          suffix as keyof typeof dictionaries.en.console.offers.validation
        ],
      ).toBeTruthy();
      expect(
        dictionaries.ne.console.offers.validation[
          suffix as keyof typeof dictionaries.ne.console.offers.validation
        ],
      ).toBeTruthy();
    }
    for (const approval of ['pending', 'approved', 'rejected'] as const) {
      expect(dictionaries.en.console.offers.approval[approval]).toBeTruthy();
      expect(dictionaries.ne.console.offers.approval[approval]).toBeTruthy();
    }
    for (const status of ['pending', 'processing', 'paid', 'failed'] as const) {
      expect(dictionaries.en.console.settlements.status[status]).toBeTruthy();
      expect(dictionaries.ne.console.settlements.status[status]).toBeTruthy();
    }
    for (const key of ['dateInvalid', 'rangeInverted', 'rangeTooLong'] as const) {
      expect(dictionaries.en.console.sales.validation[key]).toBeTruthy();
      expect(dictionaries.ne.console.sales.validation[key]).toBeTruthy();
    }
  });
});
