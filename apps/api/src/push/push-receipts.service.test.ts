import { describe, expect, it, vi } from 'vitest';
import type { DbService } from '../db/db.service.js';
import type { PushProvider, PushReceipt } from './push-provider.js';
import {
  PUSH_RECEIPT_BATCH_LIMIT,
  PUSH_RECEIPT_MAX_AGE_MS,
  PUSH_RECEIPT_MIN_AGE_MS,
  PushReceiptsService,
} from './push-receipts.service.js';

/**
 * Receipt read-back judgement (T11.05): due boundary (15 min),
 * expiry sweep (24 h), dead-device pruning, resolved deletion,
 * not-ready retention, and the no-receipts provider no-op.
 * Fake DB records statements; SQL itself is proven by the
 * migration test + e2e.
 */

const NOW = Date.parse('2026-12-14T12:00:00.000Z');

function harness(options: {
  tickets?: Array<{ ticket_id: string; device_token_id: string }>;
  receipts?: Map<string, PushReceipt>;
  providerHasReceipts?: boolean;
  expiredCount?: number;
  prunedCount?: number;
}) {
  const statements: Array<{ text: string; params: unknown[] }> = [];
  const db = {
    query: vi.fn(async (text: string, params: unknown[]) => {
      statements.push({ text, params });
      return options.tickets ?? [];
    }),
    withTx: vi.fn(async (_actor: unknown, fn: (client: unknown) => Promise<unknown>) =>
      fn({
        query: async (text: string, params: unknown[]) => {
          statements.push({ text, params });
          if (text.includes('DELETE FROM device_tokens')) {
            return { rows: [], rowCount: options.prunedCount ?? 1 };
          }
          if (text.includes('created_at <')) {
            return { rows: [], rowCount: options.expiredCount ?? 0 };
          }
          return { rows: [], rowCount: 0 };
        },
      }),
    ),
  } as unknown as DbService;
  const checkReceipts = vi.fn(async () => options.receipts ?? new Map());
  const push = {
    name: 'expo',
    send: vi.fn(),
    ...(options.providerHasReceipts === false ? {} : { checkReceipts }),
  } as unknown as PushProvider;
  return { service: new PushReceiptsService(db, push), statements, checkReceipts };
}

describe('PushReceiptsService', () => {
  it('sweeps tickets older than 24h and selects due tickets at 15min, capped', async () => {
    const { service, statements } = harness({ tickets: [], expiredCount: 3 });
    const result = await service.checkReceipts(NOW);
    expect(result).toEqual({ checked: 0, resolved: 0, prunedDevices: 0, expired: 3 });

    const sweep = statements.find((s) => s.text.includes('DELETE FROM push_tickets'));
    expect(sweep?.params).toEqual([new Date(NOW - PUSH_RECEIPT_MAX_AGE_MS)]);
    const select = statements.find((s) => s.text.includes('SELECT ticket_id'));
    expect(select?.params).toEqual([
      new Date(NOW - PUSH_RECEIPT_MIN_AGE_MS),
      PUSH_RECEIPT_BATCH_LIMIT,
    ]);
  });

  it('prunes dead devices, deletes resolved tickets, retains not-ready ones', async () => {
    const tickets = [
      { ticket_id: 't-ok', device_token_id: 'dev-1' },
      { ticket_id: 't-dead', device_token_id: 'dev-2' },
      { ticket_id: 't-err', device_token_id: 'dev-3' },
      { ticket_id: 't-waiting', device_token_id: 'dev-4' },
    ];
    const receipts = new Map<string, PushReceipt>([
      ['t-ok', { status: 'ok' }],
      ['t-dead', { status: 'invalid_token' }],
      ['t-err', { status: 'error', code: 'InvalidCredentials' }],
    ]);
    const { service, statements, checkReceipts } = harness({ tickets, receipts });
    const result = await service.checkReceipts(NOW);
    expect(result).toEqual({ checked: 4, resolved: 3, prunedDevices: 1, expired: 0 });
    expect(checkReceipts).toHaveBeenCalledWith(['t-ok', 't-dead', 't-err', 't-waiting']);

    const prune = statements.find((s) => s.text.includes('DELETE FROM device_tokens'));
    expect(prune?.params).toEqual([['dev-2']]);
    const del = statements.find((s) => s.text.includes('ticket_id = ANY'));
    expect(del?.params).toEqual([['t-ok', 't-dead', 't-err']]);
  });

  it('writes nothing when no receipt is ready', async () => {
    const { service, statements } = harness({
      tickets: [{ ticket_id: 't-1', device_token_id: 'dev-1' }],
      receipts: new Map(),
    });
    const result = await service.checkReceipts(NOW);
    expect(result).toEqual({ checked: 1, resolved: 0, prunedDevices: 0, expired: 0 });
    expect(statements.some((s) => s.text.includes('DELETE FROM device_tokens'))).toBe(false);
    expect(statements.some((s) => s.text.includes('ticket_id = ANY'))).toBe(false);
  });

  it('provider without receipts: sweep only, no selection', async () => {
    const { service, statements } = harness({ providerHasReceipts: false, expiredCount: 2 });
    const result = await service.checkReceipts(NOW);
    expect(result).toEqual({ checked: 0, resolved: 0, prunedDevices: 0, expired: 2 });
    expect(statements).toHaveLength(1);
    expect(statements[0]?.text).toContain('DELETE FROM push_tickets');
  });
});
