import { dictionaries } from '@etarkari/shared/i18n';
import { describe, expect, it } from 'vitest';
import {
  ORDER_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  PRODUCT_UNITS,
  RESOLUTION_TYPES,
  RETURN_REASONS,
  RETURN_STATUSES,
  actionsForStatus,
  allItemsWeighed,
  baseUnitEquivalent,
  canDecideOrders,
  canOperateOrders,
  canPerformAction,
  canPerformReturnAction,
  exceedsWeighingTolerance,
  groupQueue,
  isTerminalOrderStatus,
  maxFulfilledQuantity,
  nextUnweighedItemId,
  newPendingIds,
  pendingDocumentTitle,
  pendingIdSet,
  returnActionsForStatus,
  shouldPoll,
  soundEnabledFromStored,
  tolerancePctFor,
  unweighedCount,
  validateOptionalNote,
  validateReason,
  validateWeighInput,
  type OrderDetailItem,
  type StoreOrderSummary,
} from './orders';

function summary(id: string, status: StoreOrderSummary['status']): StoreOrderSummary {
  return {
    id,
    orderNumber: id,
    status,
    paymentMethod: 'cod',
    paymentStatus: 'pending',
    total: '100.00',
    itemCount: 1,
    recipientName: 'Test',
    placedAt: '2026-12-14T00:00:00.000Z',
    scheduledFor: null,
  };
}

function item(quantityFulfilled: string | null): OrderDetailItem {
  return {
    id: 'item-1',
    variantId: 'variant-1',
    productNameEn: 'Tomato',
    productNameNe: 'गोलभेंडा',
    variantNameEn: '1 kg',
    variantNameNe: '१ के.जी.',
    unit: 'kg',
    quantity: '2.000',
    quantityFulfilled,
    unitPrice: '100.00',
    originalUnitPrice: null,
    flashDealId: null,
    flashDealQty: null,
    discountAmount: '0.00',
    lineTotal: '200.00',
    isReturnable: true,
    isRefundable: true,
    returnWindowHours: 24,
  };
}

describe('order permissions mirror the API', () => {
  it('any member operates, only owner/manager reject or decide returns', () => {
    for (const role of ['owner', 'manager', 'staff'] as const) {
      expect(canOperateOrders(role)).toBe(true);
    }
    expect(canOperateOrders(null)).toBe(false);
    expect(canDecideOrders('owner')).toBe(true);
    expect(canDecideOrders('manager')).toBe(true);
    expect(canDecideOrders('staff')).toBe(false);
    expect(canDecideOrders(null)).toBe(false);
  });

  it('actions are single-transition and reject is manager-gated', () => {
    expect(actionsForStatus('pending')).toEqual(['accept', 'reject']);
    expect(actionsForStatus('accepted')).toEqual(['preparing']);
    expect(actionsForStatus('preparing')).toEqual(['ready']);
    expect(actionsForStatus('ready_for_pickup')).toEqual([]);
    expect(actionsForStatus('delivered')).toEqual([]);
    expect(canPerformAction('accept', 'pending', 'staff')).toBe(true);
    expect(canPerformAction('reject', 'pending', 'staff')).toBe(false);
    expect(canPerformAction('reject', 'pending', 'manager')).toBe(true);
    expect(canPerformAction('ready', 'accepted', 'owner')).toBe(false);
  });

  it('return walk: staff schedule/receive, managers approve/reject/complete', () => {
    expect(returnActionsForStatus('requested')).toEqual(['approve', 'reject']);
    expect(returnActionsForStatus('approved')).toEqual([
      'reject',
      'schedule-pickup',
      'receive',
      'complete',
    ]);
    expect(returnActionsForStatus('received')).toEqual(['complete']);
    expect(returnActionsForStatus('completed')).toEqual([]);
    expect(canPerformReturnAction('approve', 'requested', 'staff')).toBe(false);
    expect(canPerformReturnAction('receive', 'approved', 'staff')).toBe(true);
    expect(canPerformReturnAction('complete', 'received', 'staff')).toBe(false);
    expect(canPerformReturnAction('reject', 'received', 'owner')).toBe(false);
  });
});

describe('queue grouping and new-pending detection', () => {
  it('groups in bench order, preserving API order, dropping empty groups', () => {
    const groups = groupQueue([
      summary('a', 'preparing'),
      summary('b', 'pending'),
      summary('c', 'pending'),
      summary('d', 'delivered'),
    ]);
    expect(groups.map((g) => g.status)).toEqual(['pending', 'preparing', 'delivered']);
    expect(groups[0]?.orders.map((o) => o.id)).toEqual(['b', 'c']);
    expect(groupQueue([])).toEqual([]);
  });

  it('first load is a silent baseline; only fresh pending ids announce', () => {
    const first = [summary('a', 'pending')];
    expect(newPendingIds(null, first)).toEqual([]);
    const previous = pendingIdSet(first);
    expect(newPendingIds(previous, first)).toEqual([]);
    expect(newPendingIds(previous, [summary('a', 'pending'), summary('b', 'pending')])).toEqual([
      'b',
    ]);
    // An order leaving pending and a non-pending arrival announce nothing.
    expect(newPendingIds(previous, [summary('a', 'accepted'), summary('b', 'accepted')])).toEqual(
      [],
    );
  });

  it('badge title prefixes the count and strips a stale prefix', () => {
    expect(pendingDocumentTitle('E-Tarkari Console', 3)).toBe('(3) E-Tarkari Console');
    expect(pendingDocumentTitle('(3) E-Tarkari Console', 0)).toBe('E-Tarkari Console');
    expect(pendingDocumentTitle('(3) E-Tarkari Console', 5)).toBe('(5) E-Tarkari Console');
    expect(pendingDocumentTitle('E-Tarkari Console', 0)).toBe('E-Tarkari Console');
  });

  it('terminal statuses stop detail polling; live ones do not', () => {
    for (const status of ['delivered', 'cancelled', 'rejected'] as const) {
      expect(isTerminalOrderStatus(status)).toBe(true);
    }
    for (const status of ['pending', 'accepted', 'preparing', 'ready_for_pickup'] as const) {
      expect(isTerminalOrderStatus(status)).toBe(false);
    }
  });

  it('polling pauses only while hidden; sound defaults on', () => {
    expect(shouldPoll('visible')).toBe(true);
    expect(shouldPoll('hidden')).toBe(false);
    expect(soundEnabledFromStored(null)).toBe(true);
    expect(soundEnabledFromStored('on')).toBe(true);
    expect(soundEnabledFromStored('off')).toBe(false);
  });
});

describe('weighing tolerance', () => {
  it('COD allows the seeded 5%, prepaid allows no excess', () => {
    expect(tolerancePctFor('cod')).toBe(5);
    expect(tolerancePctFor('wallet')).toBe(0);
    expect(tolerancePctFor('esewa')).toBe(0);
    expect(maxFulfilledQuantity('2.000', 'cod')).toBe('2.100');
    expect(maxFulfilledQuantity('2.000', 'wallet')).toBe('2.000');
    expect(maxFulfilledQuantity('0.333', 'cod')).toBe('0.349');
  });

  it('exact BigInt comparison matches the API boundary', () => {
    expect(exceedsWeighingTolerance(2100n, 2000n, 5)).toBe(false);
    expect(exceedsWeighingTolerance(2101n, 2000n, 5)).toBe(true);
    expect(exceedsWeighingTolerance(2000n, 2000n, 0)).toBe(false);
    expect(exceedsWeighingTolerance(2001n, 2000n, 0)).toBe(true);
  });

  it('validates input: under and zero allowed, over blocked with the max', () => {
    expect(validateWeighInput('1.850', '2.000', 'cod')).toEqual({
      ok: true,
      quantityFulfilled: '1.850',
    });
    expect(validateWeighInput('0', '2.000', 'wallet')).toEqual({
      ok: true,
      quantityFulfilled: '0.000',
    });
    expect(validateWeighInput('2.100', '2.000', 'cod')).toEqual({
      ok: true,
      quantityFulfilled: '2.100',
    });
    expect(validateWeighInput('2.101', '2.000', 'cod')).toEqual({
      ok: false,
      error: 'overTolerance',
      maxQuantity: '2.100',
    });
    expect(validateWeighInput('2.001', '2.000', 'wallet')).toEqual({
      ok: false,
      error: 'overTolerance',
      maxQuantity: '2.000',
    });
    expect(validateWeighInput('', '2.000', 'cod').ok).toBe(false);
    expect(validateWeighInput('1.2345', '2.000', 'cod')).toMatchObject({ error: 'invalid' });
    expect(validateWeighInput('-1', '2.000', 'cod')).toMatchObject({ error: 'invalid' });
    // Devanagari digits fold like every other console quantity input.
    expect(validateWeighInput('१.५', '2.000', 'cod')).toEqual({
      ok: true,
      quantityFulfilled: '1.500',
    });
  });

  it('weighing focus advances to the next unweighed line, wrapping', () => {
    const line = (id: string, fulfilled: string | null) => ({ ...item(fulfilled), id });
    const items = [line('a', '1.000'), line('b', null), line('c', null)];
    expect(nextUnweighedItemId(items, 'a')).toBe('b');
    expect(nextUnweighedItemId(items, 'b')).toBe('c');
    expect(nextUnweighedItemId(items, 'c')).toBe('b');
    // All weighed: back to the first line for re-checking.
    const done = [line('a', '1.000'), line('b', '0.000')];
    expect(nextUnweighedItemId(done, 'b')).toBe('a');
    expect(nextUnweighedItemId([], 'a')).toBeNull();
    expect(nextUnweighedItemId(items, 'missing')).toBe('b');
  });

  it('tolerance boundary is exact at small and fractional quantities', () => {
    // 0.333 kg COD: floor(333 * 1.05) = 349 milli exactly.
    expect(validateWeighInput('0.349', '0.333', 'cod').ok).toBe(true);
    expect(validateWeighInput('0.350', '0.333', 'cod')).toMatchObject({
      error: 'overTolerance',
      maxQuantity: '0.349',
    });
    // Whitespace and a trailing unit-less decimal are tolerated by input folding.
    expect(validateWeighInput(' 2 ', '2.000', 'wallet')).toEqual({
      ok: true,
      quantityFulfilled: '2.000',
    });
    expect(validateWeighInput('   ', '2.000', 'cod')).toMatchObject({ error: 'required' });
  });

  it('ready needs every line weighed; zero counts as weighed', () => {
    expect(allItemsWeighed([item('2.000'), item('0.000')])).toBe(true);
    expect(allItemsWeighed([item('2.000'), item(null)])).toBe(false);
    expect(unweighedCount([item(null), item(null), item('1.000')])).toBe(2);
  });
});

describe('base-unit equivalents', () => {
  it('converts weight, count and volume exactly; bunch/pack have none', () => {
    expect(baseUnitEquivalent('2.100', 'kg')).toEqual({ quantity: '2100.000', unit: 'g' });
    expect(baseUnitEquivalent('500.000', 'g')).toEqual({ quantity: '0.5', unit: 'kg' });
    expect(baseUnitEquivalent('1.500', 'dozen')).toEqual({ quantity: '18.000', unit: 'piece' });
    expect(baseUnitEquivalent('6.000', 'piece')).toEqual({ quantity: '0.5', unit: 'dozen' });
    expect(baseUnitEquivalent('0.750', 'litre')).toEqual({ quantity: '750.000', unit: 'ml' });
    expect(baseUnitEquivalent('2.000', 'bunch')).toBeNull();
    expect(baseUnitEquivalent('2.000', 'pack')).toBeNull();
  });
});

describe('reasons and notes', () => {
  it('reject reason is required, trimmed, capped at 500', () => {
    expect(validateReason('  Out of tomatoes  ')).toEqual({ ok: true, reason: 'Out of tomatoes' });
    expect(validateReason('   ')).toEqual({ ok: false, error: 'required' });
    expect(validateReason('x'.repeat(501))).toEqual({ ok: false, error: 'tooLong' });
  });

  it('approval note is optional and capped', () => {
    expect(validateOptionalNote('')).toEqual({ ok: true, note: undefined });
    expect(validateOptionalNote(' Sorry ')).toEqual({ ok: true, note: 'Sorry' });
    expect(validateOptionalNote('x'.repeat(501)).ok).toBe(false);
  });
});

describe('orders/returns i18n coverage', () => {
  it('every status/method/unit/reason label exists in en and ne', () => {
    for (const status of ORDER_STATUSES) {
      expect(dictionaries.en.console.orders.status[status]).toBeTruthy();
      expect(dictionaries.ne.console.orders.status[status]).toBeTruthy();
      expect(dictionaries.en.console.orders.groups[status]).toBeTruthy();
      expect(dictionaries.ne.console.orders.groups[status]).toBeTruthy();
    }
    for (const method of PAYMENT_METHODS) {
      expect(dictionaries.en.console.orders.paymentMethod[method]).toBeTruthy();
      expect(dictionaries.ne.console.orders.paymentMethod[method]).toBeTruthy();
    }
    for (const status of PAYMENT_STATUSES) {
      expect(dictionaries.en.console.orders.paymentStatus[status]).toBeTruthy();
      expect(dictionaries.ne.console.orders.paymentStatus[status]).toBeTruthy();
    }
    for (const unit of [...PRODUCT_UNITS, 'ml'] as const) {
      expect(dictionaries.en.console.orders.units[unit]).toBeTruthy();
      expect(dictionaries.ne.console.orders.units[unit]).toBeTruthy();
    }
    for (const status of RETURN_STATUSES) {
      expect(dictionaries.en.console.returns.status[status]).toBeTruthy();
      expect(dictionaries.ne.console.returns.status[status]).toBeTruthy();
    }
    for (const reason of RETURN_REASONS) {
      expect(dictionaries.en.console.returns.reason[reason]).toBeTruthy();
      expect(dictionaries.ne.console.returns.reason[reason]).toBeTruthy();
    }
    for (const resolution of RESOLUTION_TYPES) {
      expect(dictionaries.en.console.returns.resolution[resolution]).toBeTruthy();
      expect(dictionaries.ne.console.returns.resolution[resolution]).toBeTruthy();
    }
  });
});
