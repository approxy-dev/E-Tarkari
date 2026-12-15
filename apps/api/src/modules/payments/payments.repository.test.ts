import { describe, expect, it, vi } from 'vitest';
import type { DbService, TxClient } from '../../db/db.service.js';
import { PaymentsRepository } from './payments.repository.js';

/**
 * The COD-revert statement's guard predicates, pinned at the SQL
 * seam: a failed online attempt returns a COD-origin order to
 * cash-on-delivery (pending), and nothing else may move. The live
 * behaviour (accept guard, delivery cash row) is e2e territory.
 */
describe('PaymentsRepository.revertCodOrderAfterFailedAttempt', () => {
  it('updates only a COD-origin, non-terminal order with no live/captured payment', async () => {
    const queries: Array<{ text: string; params: unknown[] }> = [];
    const client = {
      query: vi.fn(async (text: string, params: unknown[]) => {
        queries.push({ text, params });
        return { rows: [{ id: 'order-1' }] };
      }),
    } as unknown as TxClient;
    const repo = new PaymentsRepository({} as DbService);

    await expect(
      repo.revertCodOrderAfterFailedAttempt(client, 'payment-1', 'order-1'),
    ).resolves.toBe(true);

    expect(queries).toHaveLength(1);
    const { text, params } = queries[0]!;
    expect(params).toEqual(['payment-1', 'order-1']);
    expect(text).toContain("SET payment_method = 'cod', payment_status = 'pending'");
    expect(text).toContain("o.payment_method IN ('esewa', 'khalti')");
    expect(text).toContain("o.status NOT IN ('delivered', 'cancelled', 'rejected')");
    // Origin proof: the initiation audit row's previous method.
    expect(text).toContain("a.new_data->>'previousPaymentMethod' = 'cod'");
    // A live attempt or captured money owns the method; never revert.
    expect(text).toContain("p.status IN ('pending', 'paid', 'partially_refunded', 'refunded')");
  });

  it('answers false when the guards match nothing (e.g. online-origin order)', async () => {
    const client = {
      query: vi.fn(async () => ({ rows: [] })),
    } as unknown as TxClient;
    const repo = new PaymentsRepository({} as DbService);
    await expect(
      repo.revertCodOrderAfterFailedAttempt(client, 'payment-1', 'order-1'),
    ).resolves.toBe(false);
  });
});
