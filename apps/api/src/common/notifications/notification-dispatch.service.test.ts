import { describe, expect, it } from 'vitest';
import type { DbService, TxClient } from '../../db/db.service.js';
import type { PushMessage, PushProvider, PushSendResult } from '../../push/push-provider.js';
import type { SendOutcome } from '../../sms/sms.service.js';
import { Errors } from '../errors/app-error.js';
import {
  NOTIFICATION_MAX_ATTEMPTS,
  NotificationDispatchService,
  notificationBackoffMs,
  type NotificationSmsSender,
} from './notification-dispatch.service.js';

/**
 * Dispatch judgement against a fake database (T7.07): the claim
 * SQL shape, backoff arithmetic, terminal vs retry verdicts,
 * invalid-token pruning and redacted `last_error` codes. The e2e
 * proves the same against real PostgreSQL (SKIP LOCKED, grants).
 */

const NOW = Date.parse('2026-12-14T00:00:00.000Z');
const USER_ID = '00000000-0000-4000-8000-0000000000aa';

interface ClaimedFixture {
  id: string;
  channel: 'push' | 'sms';
  attempts: number;
}

interface Harness {
  service: NotificationDispatchService;
  marks: Array<{ text: string; params: readonly unknown[] }>;
  pruned: string[][];
  actors: Array<string | null>;
  claimParams: readonly unknown[] | null;
}

function build(options: {
  claimed: ClaimedFixture[];
  devices?: Array<{ id: string; push_token: string; platform: 'ios' | 'android' | 'web' }>;
  recipient?: { phone: string; preferred_language: string } | null;
  push?: PushProvider;
  sms?: NotificationSmsSender;
}): Harness {
  const marks: Harness['marks'] = [];
  const pruned: string[][] = [];
  const actors: Array<string | null> = [];
  let claimParams: readonly unknown[] | null = null;

  const client = {
    query: async (text: string, params: readonly unknown[] = []) => {
      if (text.includes('WITH due')) {
        claimParams = params;
        return {
          rows: options.claimed.map((row) => ({
            id: row.id,
            user_id: USER_ID,
            channel: row.channel,
            title: 'Title',
            body: 'Body',
            data: {},
            attempts: row.attempts,
          })),
          rowCount: options.claimed.length,
        };
      }
      if (text.includes('DELETE FROM device_tokens')) {
        pruned.push(params[0] as string[]);
        return { rows: [], rowCount: (params[0] as string[]).length };
      }
      marks.push({ text, params });
      return { rows: [], rowCount: 1 };
    },
  } as unknown as TxClient;

  const db = {
    withTx: async <T>(actor: string | null, fn: (c: TxClient) => Promise<T>): Promise<T> => {
      actors.push(actor);
      return fn(client);
    },
    query: async () => options.devices ?? [],
    queryOne: async () =>
      options.recipient === undefined
        ? { phone: '+9779812345678', preferred_language: 'ne' }
        : options.recipient,
  } as unknown as DbService;

  const push: PushProvider = options.push ?? {
    name: 'fake',
    send: async (): Promise<PushSendResult> => ({ status: 'sent' }),
  };
  const sms: NotificationSmsSender = options.sms ?? {
    sendNotification: async (): Promise<SendOutcome> => ({ sent: true }),
  };

  return {
    service: new NotificationDispatchService(db, push, sms),
    marks,
    pruned,
    actors,
    get claimParams() {
      return claimParams;
    },
  } as Harness;
}

const device = (id: string) => ({
  id,
  push_token: `token-${id}`,
  platform: 'android' as const,
});

describe('notificationBackoffMs', () => {
  it('doubles from 15s and caps at 15 minutes', () => {
    expect(notificationBackoffMs(1)).toBe(15_000);
    expect(notificationBackoffMs(2)).toBe(30_000);
    expect(notificationBackoffMs(3)).toBe(60_000);
    expect(notificationBackoffMs(4)).toBe(120_000);
    expect(notificationBackoffMs(20)).toBe(15 * 60_000);
  });
});

describe('NotificationDispatchService', () => {
  it('claims due rows SKIP LOCKED under a lease, null actor, bounded batch', async () => {
    const h = build({ claimed: [] });
    const result = await h.service.dispatch(NOW);
    expect(result.claimed).toBe(0);
    expect(h.actors).toEqual([null]);
    // Due bound, batch limit, lease expiry (now + 2 min).
    expect(h.claimParams?.[0]).toEqual(new Date(NOW));
    expect(h.claimParams?.[1]).toBe(50);
    expect(h.claimParams?.[2]).toEqual(new Date(NOW + 2 * 60_000));
  });

  it('marks a delivered push sent, guarded by the claimed attempts', async () => {
    const h = build({
      claimed: [{ id: 'n1', channel: 'push', attempts: 1 }],
      devices: [device('d1'), device('d2')],
    });
    const result = await h.service.dispatch(NOW);
    expect(result).toMatchObject({ claimed: 1, sent: 1, prunedDevices: 0 });
    expect(h.marks).toHaveLength(1);
    expect(h.marks[0]?.text).toContain("status = 'sent'");
    expect(h.marks[0]?.params).toEqual(['n1', 1, new Date(NOW)]);
  });

  it('skips a push with no devices instead of failing it', async () => {
    const h = build({ claimed: [{ id: 'n1', channel: 'push', attempts: 1 }], devices: [] });
    const result = await h.service.dispatch(NOW);
    expect(result).toMatchObject({ skipped: 1, failed: 0, retried: 0 });
    expect(h.marks[0]?.params).toEqual(['n1', 1, 'skipped', 'no_device_tokens']);
  });

  it('prunes invalid tokens and still sends to the live device', async () => {
    const push: PushProvider = {
      name: 'fake',
      send: async (message: PushMessage): Promise<PushSendResult> =>
        message.token === 'token-d1' ? { status: 'invalid_token' } : { status: 'sent' },
    };
    const h = build({
      claimed: [{ id: 'n1', channel: 'push', attempts: 1 }],
      devices: [device('d1'), device('d2')],
      push,
    });
    const result = await h.service.dispatch(NOW);
    expect(result).toMatchObject({ sent: 1, prunedDevices: 1 });
    expect(h.pruned).toEqual([['d1']]);
  });

  it('skips when every token is dead, after pruning them all', async () => {
    const push: PushProvider = {
      name: 'fake',
      send: async (): Promise<PushSendResult> => ({ status: 'invalid_token' }),
    };
    const h = build({
      claimed: [{ id: 'n1', channel: 'push', attempts: 1 }],
      devices: [device('d1')],
      push,
    });
    const result = await h.service.dispatch(NOW);
    expect(result).toMatchObject({ skipped: 1, prunedDevices: 1 });
    expect(h.marks[0]?.params).toEqual(['n1', 1, 'skipped', 'invalid_device_tokens']);
  });

  it('retries a transient push failure with backoff and a redacted code', async () => {
    const push: PushProvider = {
      name: 'fake',
      send: async (): Promise<PushSendResult> => {
        throw new Error('provider exploded for token-d1 with body Body');
      },
    };
    const h = build({
      claimed: [{ id: 'n1', channel: 'push', attempts: 2 }],
      devices: [device('d1')],
      push,
    });
    const result = await h.service.dispatch(NOW);
    expect(result).toMatchObject({ retried: 1, failed: 0 });
    expect(h.marks[0]?.params).toEqual(['n1', 2, 'push_provider_error', new Date(NOW + 30_000)]);
    // The provider message (token, body) never reaches last_error.
    expect(JSON.stringify(h.marks)).not.toContain('token-d1');
  });

  it('parks failed at max attempts instead of retrying forever', async () => {
    const push: PushProvider = {
      name: 'fake',
      send: async (): Promise<PushSendResult> => {
        throw new Error('down');
      },
    };
    const h = build({
      claimed: [{ id: 'n1', channel: 'push', attempts: NOTIFICATION_MAX_ATTEMPTS }],
      devices: [device('d1')],
      push,
    });
    const result = await h.service.dispatch(NOW);
    expect(result).toMatchObject({ failed: 1, retried: 0 });
    expect(h.marks[0]?.params).toEqual([
      'n1',
      NOTIFICATION_MAX_ATTEMPTS,
      'failed',
      'push_provider_error',
    ]);
  });

  it('parks a not-implemented push adapter failed at once, no retry spin', async () => {
    const push: PushProvider = {
      name: 'expo',
      send: async (): Promise<PushSendResult> => {
        throw Errors.notImplemented('supply the account');
      },
    };
    const h = build({
      claimed: [{ id: 'n1', channel: 'push', attempts: 1 }],
      devices: [device('d1')],
      push,
    });
    const result = await h.service.dispatch(NOW);
    expect(result).toMatchObject({ failed: 1, retried: 0 });
    expect(h.marks[0]?.params).toEqual(['n1', 1, 'failed', 'push_not_implemented']);
  });

  it('sends SMS through the budget-guarded sender and marks sent', async () => {
    const seen: unknown[] = [];
    const sms: NotificationSmsSender = {
      sendNotification: async (input) => {
        seen.push(input);
        return { sent: true };
      },
    };
    const h = build({ claimed: [{ id: 'n1', channel: 'sms', attempts: 1 }], sms });
    const result = await h.service.dispatch(NOW);
    expect(result).toMatchObject({ sent: 1 });
    expect(seen).toEqual([{ phone: '+9779812345678', body: 'Title: Body', language: 'ne' }]);
  });

  it('skips SMS on budget exhaustion and parks it on a stub gateway', async () => {
    const budget = build({
      claimed: [{ id: 'n1', channel: 'sms', attempts: 1 }],
      sms: { sendNotification: async () => ({ sent: false, reason: 'budget' }) },
    });
    expect(await budget.service.dispatch(NOW)).toMatchObject({ skipped: 1 });
    expect(budget.marks[0]?.params).toEqual(['n1', 1, 'skipped', 'sms_budget_exhausted']);

    const stub = build({
      claimed: [{ id: 'n2', channel: 'sms', attempts: 1 }],
      sms: { sendNotification: async () => ({ sent: false, reason: 'not_implemented' }) },
    });
    expect(await stub.service.dispatch(NOW)).toMatchObject({ failed: 1, retried: 0 });
    expect(stub.marks[0]?.params).toEqual(['n2', 1, 'failed', 'sms_not_implemented']);
  });

  it('skips SMS for a deleted recipient and retries a provider failure', async () => {
    const gone = build({
      claimed: [{ id: 'n1', channel: 'sms', attempts: 1 }],
      recipient: null,
    });
    expect(await gone.service.dispatch(NOW)).toMatchObject({ skipped: 1 });
    expect(gone.marks[0]?.params).toEqual(['n1', 1, 'skipped', 'recipient_unavailable']);

    const flaky = build({
      claimed: [{ id: 'n2', channel: 'sms', attempts: 1 }],
      sms: { sendNotification: async () => ({ sent: false, reason: 'provider' }) },
    });
    expect(await flaky.service.dispatch(NOW)).toMatchObject({ retried: 1 });
    expect(flaky.marks[0]?.params).toEqual(['n2', 1, 'sms_provider_error', new Date(NOW + 15_000)]);
  });

  it('batches through sendBatch, records tickets, prunes dead, counts errors transient (T11.05)', async () => {
    const batches: PushMessage[][] = [];
    const push: PushProvider = {
      name: 'expo',
      send: async (): Promise<PushSendResult> => {
        throw new Error('send must not be used when sendBatch exists');
      },
      sendBatch: async (messages) => {
        batches.push([...messages]);
        return [
          { status: 'sent', providerMessageId: 'ticket-1' },
          { status: 'invalid_token' },
          { status: 'error', code: 'MessageRateExceeded' },
        ];
      },
    };
    const h = build({
      claimed: [{ id: 'n1', channel: 'push', attempts: 1 }],
      devices: [device('d1'), device('d2'), device('d3')],
      push,
    });
    const result = await h.service.dispatch(NOW);
    // One device accepted: the row is sent; the dead device is
    // pruned and the ticket recorded for receipt read-back.
    expect(result).toMatchObject({ sent: 1, prunedDevices: 1 });
    expect(batches).toHaveLength(1);
    expect(batches[0]).toHaveLength(3);
    expect(h.pruned).toEqual([['d2']]);
    const ticketInsert = h.marks.find((m) => m.text.includes('INSERT INTO push_tickets'));
    expect(ticketInsert).toBeDefined();
    expect(JSON.stringify(ticketInsert?.params)).toContain('ticket-1');
  });

  it('a batch provider failure retries; batch NOT_IMPLEMENTED parks (T11.05)', async () => {
    const flaky: PushProvider = {
      name: 'expo',
      send: async (): Promise<PushSendResult> => ({ status: 'sent' }),
      sendBatch: async () => {
        throw Errors.internal('expo send failed: transport_error');
      },
    };
    const retry = build({
      claimed: [{ id: 'n1', channel: 'push', attempts: 1 }],
      devices: [device('d1')],
      push: flaky,
    });
    expect(await retry.service.dispatch(NOW)).toMatchObject({ retried: 1 });

    const stub: PushProvider = {
      name: 'fcm',
      send: async (): Promise<PushSendResult> => ({ status: 'sent' }),
      sendBatch: async () => {
        throw Errors.notImplemented('supply the account');
      },
    };
    const parked = build({
      claimed: [{ id: 'n2', channel: 'push', attempts: 1 }],
      devices: [device('d1')],
      push: stub,
    });
    expect(await parked.service.dispatch(NOW)).toMatchObject({ failed: 1, retried: 0 });
  });
});
