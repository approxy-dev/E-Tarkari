import { describe, expect, it, vi } from 'vitest';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError } from '../../common/errors/app-error.js';
import type { DbService, TxClient } from '../../db/db.service.js';
import { DevicesService, MAX_DEVICES_PER_USER, toDevice } from './devices.service.js';
import type { DevicesRepository, DeviceRow } from './devices.repository.js';

/**
 * Device-registration decisions, against fakes: lock-then-upsert-then-prune
 * ordering, the cap arithmetic, the dead-account 401, and the silent
 * unregister. The e2e suite proves the same rules against real PostgreSQL
 * (idempotency, reassignment, pruning); this file proves the service asks
 * for them in the right order and never returns the token.
 */

const CALLER: AuthenticatedUser = {
  id: '11111111-1111-4111-8111-111111111111',
  role: 'rider',
  sessionId: 'family-1',
};
const DEVICE_ID = '22222222-2222-4222-8222-222222222222';

function deviceRow(overrides: Partial<DeviceRow> = {}): DeviceRow {
  return {
    id: DEVICE_ID,
    platform: 'android',
    last_seen_at: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  };
}

interface Fakes {
  service: DevicesService;
  upsert: ReturnType<typeof vi.fn>;
  pruneBeyondCap: ReturnType<typeof vi.fn>;
  deleteForUser: ReturnType<typeof vi.fn>;
  order: string[];
  txActors: Array<string | null>;
  txOptions: unknown[];
}

function build(options: { locked?: boolean; deleted?: number } = {}): Fakes {
  const order: string[] = [];
  const txActors: Array<string | null> = [];
  const txOptions: unknown[] = [];
  const stubClient = { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as TxClient;

  const db = {
    withTx: async <T>(
      actor: string | null,
      fn: (client: TxClient) => Promise<T>,
      opts?: unknown,
    ): Promise<T> => {
      txActors.push(actor);
      txOptions.push(opts);
      return fn(stubClient);
    },
  } as unknown as DbService;

  const upsert = vi.fn(async () => {
    order.push('upsert');
    return deviceRow();
  });
  const pruneBeyondCap = vi.fn(async () => {
    order.push('prune');
    return 0;
  });
  const deleteForUser = vi.fn(async () => {
    order.push('delete');
    return options.deleted ?? 1;
  });
  const repo = {
    lockLiveUser: async () => {
      order.push('lock');
      return options.locked ?? true;
    },
    upsert,
    pruneBeyondCap,
    deleteForUser,
  } as unknown as DevicesRepository;

  return {
    service: new DevicesService(db, repo),
    upsert,
    pruneBeyondCap,
    deleteForUser,
    order,
    txActors,
    txOptions,
  };
}

describe('DevicesService.register', () => {
  it('locks, upserts, then prunes to the cap, as the caller', async () => {
    const fakes = build();
    const result = await fakes.service.register(CALLER, {
      pushToken: 'push-abc',
      platform: 'android',
    });

    expect(fakes.order).toEqual(['lock', 'upsert', 'prune']);
    expect(fakes.txActors).toEqual([CALLER.id]);
    expect(fakes.txOptions).toEqual([{ retries: 2 }]);
    expect(fakes.upsert).toHaveBeenCalledWith(expect.anything(), CALLER.id, 'push-abc', 'android');
    // The just-registered device is kept by id; the cap leaves room for it.
    expect(fakes.pruneBeyondCap).toHaveBeenCalledWith(
      expect.anything(),
      CALLER.id,
      DEVICE_ID,
      MAX_DEVICES_PER_USER - 1,
    );
    expect(result).toEqual({ platform: 'android', lastSeenAt: '2026-01-01T00:00:00.000Z' });
  });

  it('never returns the push token', async () => {
    const fakes = build();
    const result = await fakes.service.register(CALLER, {
      pushToken: 'push-secret-value',
      platform: 'ios',
    });
    expect(JSON.stringify(result)).not.toContain('push-secret-value');
    expect(Object.keys(result).sort()).toEqual(['lastSeenAt', 'platform']);
  });

  it('answers 401 and writes nothing when the account is gone', async () => {
    const fakes = build({ locked: false });
    await expect(
      fakes.service.register(CALLER, { pushToken: 'push-abc', platform: 'web' }),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED', statusCode: 401 });
    expect(fakes.upsert).not.toHaveBeenCalled();
    expect(fakes.pruneBeyondCap).not.toHaveBeenCalled();
  });
});

describe('DevicesService.unregister', () => {
  it('deletes scoped to the caller, under the user-row lock', async () => {
    const fakes = build();
    await fakes.service.unregister(CALLER, { pushToken: 'push-abc' });
    expect(fakes.order).toEqual(['lock', 'delete']);
    expect(fakes.deleteForUser).toHaveBeenCalledWith(expect.anything(), CALLER.id, 'push-abc');
    expect(fakes.txActors).toEqual([CALLER.id]);
  });

  it('is a silent success when no row was the caller’s', async () => {
    // Another user's token, an unknown token and an already-removed token
    // all reach the service as "0 rows"; none of them may become an error,
    // or the answer would reveal that the token exists elsewhere.
    const fakes = build({ deleted: 0 });
    await expect(fakes.service.unregister(CALLER, { pushToken: 'push-abc' })).resolves.toBe(
      undefined,
    );
  });

  it('answers 401 and deletes nothing when the account is gone', async () => {
    const fakes = build({ locked: false });
    const failure = await fakes.service
      .unregister(CALLER, { pushToken: 'push-abc' })
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(AppError);
    expect(failure).toMatchObject({ code: 'UNAUTHORIZED', statusCode: 401 });
    expect(fakes.deleteForUser).not.toHaveBeenCalled();
  });
});

describe('toDevice', () => {
  it('maps the row field by field', () => {
    expect(toDevice(deviceRow({ platform: 'ios' }))).toEqual({
      platform: 'ios',
      lastSeenAt: '2026-01-01T00:00:00.000Z',
    });
  });
});
