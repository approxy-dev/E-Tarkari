import { describe, expect, it } from 'vitest';
import {
  classifyAdminUserSearch,
  judgeAnonymisationBlockers,
  maskPhoneLast4,
  type AnonymisationFacts,
} from './admin-users.rules.js';

/**
 * The T7.01 policy in isolation: wire masking, search meaning,
 * and the blocker judgement. SQL supplies the facts; these are
 * the decisions made about them.
 */

describe('maskPhoneLast4', () => {
  it('keeps the country code and last four of a Nepali mobile', () => {
    expect(maskPhoneLast4('+9779812344567')).toBe('+977******4567');
  });

  it('never echoes an unrecognised shape', () => {
    expect(maskPhoneLast4('+14155550132')).toBe('***0132');
    expect(maskPhoneLast4('9812344567')).toBe('***4567');
    expect(maskPhoneLast4('123')).toBe('[redacted]');
    expect(maskPhoneLast4(null)).toBe('[no-phone]');
    expect(maskPhoneLast4(undefined)).toBe('[no-phone]');
    expect(maskPhoneLast4('')).toBe('[no-phone]');
  });
});

describe('classifyAdminUserSearch', () => {
  it('treats a digits-only query as a phone suffix', () => {
    expect(classifyAdminUserSearch('4567')).toEqual({ kind: 'phoneSuffix', digits: '4567' });
    expect(classifyAdminUserSearch('9812344567')).toEqual({
      kind: 'phoneSuffix',
      digits: '9812344567',
    });
    expect(classifyAdminUserSearch('+977 9812-344567')).toEqual({
      kind: 'phoneSuffix',
      digits: '9779812344567',
    });
  });

  it('refuses a phone suffix shorter than four digits', () => {
    expect(classifyAdminUserSearch('123')).toEqual({ kind: 'tooShortPhoneSuffix' });
    expect(classifyAdminUserSearch('+977')).toEqual({ kind: 'tooShortPhoneSuffix' });
  });

  it('treats anything else as a name/email substring with wildcards escaped', () => {
    expect(classifyAdminUserSearch('sharma')).toEqual({ kind: 'text', pattern: '%sharma%' });
    expect(classifyAdminUserSearch('a@b.example')).toEqual({
      kind: 'text',
      pattern: '%a@b.example%',
    });
    expect(classifyAdminUserSearch('50%_off\\')).toEqual({
      kind: 'text',
      pattern: '%50\\%\\_off\\\\%',
    });
    // Digits plus a letter is a name, not a phone number.
    expect(classifyAdminUserSearch('9812a')).toEqual({ kind: 'text', pattern: '%9812a%' });
  });
});

const CLEAR: AnonymisationFacts = {
  openCustomerOrders: 0,
  openStoreOrders: 0,
  activeDeliveries: 0,
  unpaidEarnings: 0,
  openPayouts: 0,
  codOutstanding: '0.00',
  unsettledSettlements: 0,
  walletBalance: '0.00',
  pendingRefunds: 0,
  openReturns: 0,
  pendingPayments: 0,
};

describe('judgeAnonymisationBlockers', () => {
  it('clears an account with nothing open', () => {
    expect(judgeAnonymisationBlockers(CLEAR)).toEqual([]);
  });

  it('reports every blocker at once, in the declared order', () => {
    expect(
      judgeAnonymisationBlockers({
        openCustomerOrders: 1,
        openStoreOrders: 2,
        activeDeliveries: 1,
        unpaidEarnings: 3,
        openPayouts: 1,
        codOutstanding: '300.00',
        unsettledSettlements: 1,
        walletBalance: '50.00',
        pendingRefunds: 1,
        openReturns: 1,
        pendingPayments: 1,
      }),
    ).toEqual([
      'open_customer_orders',
      'open_store_orders',
      'active_delivery',
      'unpaid_earnings',
      'open_payout',
      'cod_outstanding',
      'unsettled_settlement',
      'wallet_balance',
      'pending_refund',
      'open_return',
      'pending_payment',
    ]);
  });

  it('treats a negative COD position as blocking (an anomaly, not a credit)', () => {
    expect(judgeAnonymisationBlockers({ ...CLEAR, codOutstanding: '-10.00' })).toEqual([
      'cod_outstanding',
    ]);
  });
});
