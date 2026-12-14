import { describe, expect, it } from 'vitest';
import {
  estimateEta,
  isLocationStale,
  isRiderVisibleStatus,
  remainingPrepMinutes,
  riderFirstName,
  travelMinutes,
  type EtaInput,
} from './tracking.rules.js';

/**
 * T6.07 tracking policy: the rider-visibility window, pin
 * staleness, remaining prep and the ETA range per status —
 * including the nulls (terminal, stale/missing pin, far-future
 * schedule) that keep the estimate honest.
 */

const NOW = Date.parse('2026-12-14T06:00:00.000Z');

function etaInput(overrides: Partial<EtaInput> = {}): EtaInput {
  return {
    status: 'pending',
    avgPrepMinutes: 20,
    preparingSinceMs: null,
    scheduledForMs: null,
    storeToCustomerM: 2000,
    riderToStoreM: null,
    riderToCustomerM: null,
    vehicleType: null,
    riderPinUnusable: true,
    nowMs: NOW,
    ...overrides,
  };
}

describe('rider visibility + first name', () => {
  it('shows the rider only while assigned or picked up', () => {
    expect(isRiderVisibleStatus('rider_assigned')).toBe(true);
    expect(isRiderVisibleStatus('picked_up')).toBe(true);
    for (const status of [
      'pending',
      'accepted',
      'preparing',
      'ready_for_pickup',
      'delivered',
      'cancelled',
      'rejected',
    ]) {
      expect(isRiderVisibleStatus(status), status).toBe(false);
    }
  });

  it('derives the first name token only', () => {
    expect(riderFirstName('Sita Sharma')).toBe('Sita');
    expect(riderFirstName('  Ram  Bahadur Thapa ')).toBe('Ram');
    expect(riderFirstName('Madonna')).toBe('Madonna');
    expect(riderFirstName('   ')).toBe('');
  });
});

describe('pin staleness', () => {
  it('flags pins older than three minutes, untimestamped pins, and nothing else', () => {
    expect(isLocationStale(NOW - 60_000, NOW)).toBe(false);
    expect(isLocationStale(NOW - 180_000, NOW)).toBe(false);
    expect(isLocationStale(NOW - 181_000, NOW)).toBe(true);
    expect(isLocationStale(null, NOW)).toBe(true);
    // Clock skew: a pin stamped slightly ahead is fresh, not stale.
    expect(isLocationStale(NOW + 30_000, NOW)).toBe(false);
  });
});

describe('travel + remaining prep', () => {
  it('scales straight-line distance by the road factor at the vehicle speed', () => {
    expect(travelMinutes(1000, null)).toBeCloseTo(3.9);
    expect(travelMinutes(1000, 'motorcycle')).toBeCloseTo(3.12);
    expect(travelMinutes(1000, 'bicycle')).toBeCloseTo(6.5);
    expect(travelMinutes(1000, 'rocket')).toBeCloseTo(3.9);
    expect(travelMinutes(0, 'motorcycle')).toBe(0);
  });

  it('keeps the full average before preparing and without a stamp', () => {
    expect(
      remainingPrepMinutes({
        status: 'pending',
        avgPrepMinutes: 20,
        preparingSinceMs: null,
        nowMs: NOW,
      }),
    ).toBe(20);
    expect(
      remainingPrepMinutes({
        status: 'preparing',
        avgPrepMinutes: 20,
        preparingSinceMs: null,
        nowMs: NOW,
      }),
    ).toBe(20);
  });

  it('subtracts bench time, floored once packing overruns its average', () => {
    const since = (minutesAgo: number) => NOW - minutesAgo * 60_000;
    expect(
      remainingPrepMinutes({
        status: 'preparing',
        avgPrepMinutes: 20,
        preparingSinceMs: since(10),
        nowMs: NOW,
      }),
    ).toBe(10);
    // Still packing at minute 19 of a 20 average: the conditional
    // remainder is the five-minute floor, not one minute.
    expect(
      remainingPrepMinutes({
        status: 'preparing',
        avgPrepMinutes: 20,
        preparingSinceMs: since(19),
        nowMs: NOW,
      }),
    ).toBe(5);
    expect(
      remainingPrepMinutes({
        status: 'preparing',
        avgPrepMinutes: 20,
        preparingSinceMs: since(45),
        nowMs: NOW,
      }),
    ).toBe(5);
    // A small average floors proportionally, never above itself.
    expect(
      remainingPrepMinutes({
        status: 'preparing',
        avgPrepMinutes: 8,
        preparingSinceMs: since(30),
        nowMs: NOW,
      }),
    ).toBe(2);
  });
});

describe('estimateEta', () => {
  it('pending/accepted: full prep plus store-to-door, as a five-minute range', () => {
    // 20 prep + 7.8 travel = 27.8 → 25–40.
    expect(estimateEta(etaInput())).toEqual({ minMinutes: 25, maxMinutes: 40 });
    expect(estimateEta(etaInput({ status: 'accepted' }))).toEqual({
      minMinutes: 25,
      maxMinutes: 40,
    });
  });

  it('preparing: remaining prep plus travel', () => {
    // 10 remaining + 3.9 travel = 13.9 → 10–25.
    expect(
      estimateEta(
        etaInput({
          status: 'preparing',
          preparingSinceMs: NOW - 10 * 60_000,
          storeToCustomerM: 1000,
        }),
      ),
    ).toEqual({ minMinutes: 10, maxMinutes: 25 });
  });

  it('ready: dispatch wait plus travel, no prep term', () => {
    // 10 dispatch + 7.8 travel = 17.8 → 15–30.
    expect(estimateEta(etaInput({ status: 'ready_for_pickup' }))).toEqual({
      minMinutes: 15,
      maxMinutes: 30,
    });
  });

  it('rider_assigned: rider-to-store plus pickup buffer plus store-to-door', () => {
    // Motorcycle: 3.12 + 3 + 6.24 = 12.36 → 10–25.
    expect(
      estimateEta(
        etaInput({
          status: 'rider_assigned',
          riderToStoreM: 1000,
          vehicleType: 'motorcycle',
          riderPinUnusable: false,
        }),
      ),
    ).toEqual({ minMinutes: 10, maxMinutes: 25 });
  });

  it('picked_up: rider-to-door only', () => {
    // Motorcycle, 500 m: 1.56 → 0–10.
    expect(
      estimateEta(
        etaInput({
          status: 'picked_up',
          riderToCustomerM: 500,
          vehicleType: 'motorcycle',
          riderPinUnusable: false,
        }),
      ),
    ).toEqual({ minMinutes: 0, maxMinutes: 10 });
  });

  it('answers null for terminal orders', () => {
    for (const status of ['delivered', 'cancelled', 'rejected']) {
      expect(estimateEta(etaInput({ status })), status).toBeNull();
    }
  });

  it('answers null when the rider leg has no usable pin', () => {
    // Stale pin: distance known, freshness not trustworthy.
    expect(
      estimateEta(
        etaInput({
          status: 'picked_up',
          riderToCustomerM: 500,
          vehicleType: 'motorcycle',
          riderPinUnusable: true,
        }),
      ),
    ).toBeNull();
    // No pin at all.
    expect(
      estimateEta(
        etaInput({ status: 'rider_assigned', vehicleType: 'motorcycle', riderPinUnusable: false }),
      ),
    ).toBeNull();
  });

  it('stretches to a near schedule and refuses a far one', () => {
    expect(estimateEta(etaInput({ scheduledForMs: NOW + 60 * 60_000 }))).toEqual({
      minMinutes: 60,
      maxMinutes: 80,
    });
    expect(estimateEta(etaInput({ scheduledForMs: NOW + 300 * 60_000 }))).toBeNull();
    // A schedule already past changes nothing.
    expect(estimateEta(etaInput({ scheduledForMs: NOW - 60_000 }))).toEqual({
      minMinutes: 25,
      maxMinutes: 40,
    });
    // Once the rider is moving the schedule no longer binds.
    expect(
      estimateEta(
        etaInput({
          status: 'picked_up',
          riderToCustomerM: 500,
          vehicleType: 'motorcycle',
          riderPinUnusable: false,
          scheduledForMs: NOW + 300 * 60_000,
        }),
      ),
    ).toEqual({ minMinutes: 0, maxMinutes: 10 });
  });

  it('caps the range at four hours', () => {
    expect(estimateEta(etaInput({ storeToCustomerM: 100_000 }))).toEqual({
      minMinutes: 235,
      maxMinutes: 240,
    });
  });
});
