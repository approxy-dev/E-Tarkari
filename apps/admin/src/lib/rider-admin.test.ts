import { describe, expect, it } from 'vitest';
import {
  chartBarPercents,
  codTone,
  commissionRuleBody,
  flashDealBody,
  flashDealState,
  isMaskedIdentity,
  kathmanduDayOffset,
  locationAge,
  locationIsStale,
  riderInitials,
  riderStatusTone,
} from './rider-admin';

describe('locationAge / staleness', () => {
  it('buckets ages and never calls a stale pin live', () => {
    expect(locationAge(null)).toEqual({ unit: 'unknown' });
    expect(locationAge(30)).toEqual({ unit: 'now' });
    expect(locationAge(600)).toEqual({ unit: 'minutes', value: 10 });
    expect(locationAge(7200)).toEqual({ unit: 'hours', value: 2 });
    expect(locationAge(172800)).toEqual({ unit: 'days', value: 2 });
    expect(locationIsStale(60)).toBe(false);
    expect(locationIsStale(16 * 60)).toBe(true);
    expect(locationIsStale(null)).toBe(true);
  });
});

describe('rider tones + masking', () => {
  it('KYC state outranks availability; COD overdue warns', () => {
    expect(riderStatusTone({ kycStatus: 'pending', riderStatus: 'online' })).toBe('warn');
    expect(riderStatusTone({ kycStatus: 'rejected', riderStatus: 'offline' })).toBe('danger');
    expect(riderStatusTone({ kycStatus: 'approved', riderStatus: 'online' })).toBe('ok');
    expect(riderStatusTone({ kycStatus: 'approved', riderStatus: 'offline' })).toBe('muted');
    expect(codTone('0.00', false)).toBe('muted');
    expect(codTone('2850.00', false)).toBe('warn');
    expect(codTone('0.00', true)).toBe('warn');
  });

  it('only masked identity may render in lists', () => {
    expect(isMaskedIdentity('***123')).toBe(true);
    expect(isMaskedIdentity(null)).toBe(true);
    expect(isMaskedIdentity('123456789')).toBe(false);
    expect(riderInitials('Ram Bahadur')).toBe('RB');
    expect(riderInitials('  ')).toBe('?');
  });
});

const rule = {
  nameEn: 'Evening peak',
  nameNe: 'साँझ',
  commissionPct: '85',
  perDeliveryBonus: '25',
  priority: '10',
  zoneName: '',
  minDistanceM: '',
  maxDistanceM: '',
  peakStartHour: '17',
  peakEndHour: '21',
};

describe('commissionRuleBody', () => {
  it('shapes the seeded default shape (85% + Rs 15)', () => {
    expect(
      commissionRuleBody(
        {
          ...rule,
          nameEn: 'Default',
          commissionPct: '85',
          perDeliveryBonus: '15',
          priority: '0',
          peakStartHour: '',
          peakEndHour: '',
        },
        true,
      ),
    ).toMatchObject({
      commissionPct: '85',
      perDeliveryBonus: '15',
      zoneName: null,
      isActive: true,
    });
  });

  it('rejects out-of-range pct, inverted ranges and half peak windows', () => {
    expect(commissionRuleBody({ ...rule, commissionPct: '101' }, true)).toBeNull();
    expect(commissionRuleBody({ ...rule, perDeliveryBonus: '-5' }, true)).toBeNull();
    expect(
      commissionRuleBody({ ...rule, minDistanceM: '5000', maxDistanceM: '2000' }, true),
    ).toBeNull();
    expect(commissionRuleBody({ ...rule, peakEndHour: '' }, true)).toBeNull();
    expect(
      commissionRuleBody({ ...rule, peakStartHour: '21', peakEndHour: '17' }, true),
    ).toBeNull();
    expect(commissionRuleBody({ ...rule, nameNe: ' ' }, true)).toBeNull();
  });
});

describe('flash deals', () => {
  const deal = { isActive: true, startsAt: '2026-12-15T00:00:00Z', endsAt: '2026-12-16T00:00:00Z' };
  it('state follows window, inactive wins', () => {
    expect(flashDealState(deal, new Date('2026-12-15T12:00:00Z'))).toBe('live');
    expect(flashDealState(deal, new Date('2026-12-14T12:00:00Z'))).toBe('upcoming');
    expect(flashDealState(deal, new Date('2026-12-16T12:00:00Z'))).toBe('ended');
    expect(flashDealState({ ...deal, isActive: false }, new Date('2026-12-15T12:00:00Z'))).toBe(
      'inactive',
    );
  });

  it('body requires positive price and end after start', () => {
    const input = {
      storeId: 's1',
      variantId: 'v1',
      titleEn: 'Tomato deal',
      titleNe: 'गोलभेंडा',
      dealPrice: '79',
      startsAt: '2026-12-15T10:00',
      endsAt: '2026-12-15T20:00',
      stockLimit: '',
    };
    expect(flashDealBody(input)).toMatchObject({ dealPrice: '79', stockLimit: null });
    expect(flashDealBody({ ...input, dealPrice: '0' })).toBeNull();
    expect(flashDealBody({ ...input, endsAt: '2026-12-15T09:00' })).toBeNull();
    expect(flashDealBody({ ...input, stockLimit: '0' })).toBeNull();
  });
});

describe('dashboard chart helpers', () => {
  it('scales bars, zero week stays flat', () => {
    expect(chartBarPercents(['0.00', '0.00'])).toEqual([0, 0]);
    expect(chartBarPercents(['50.00', '100.00', '1.00'])).toEqual([50, 100, 4]);
  });

  it('Kathmandu day offsets are YYYY-MM-DD', () => {
    expect(kathmanduDayOffset(0, new Date('2026-12-15T12:00:00Z'))).toBe('2026-12-15');
    expect(kathmanduDayOffset(-6, new Date('2026-12-15T12:00:00Z'))).toBe('2026-12-09');
  });
});
