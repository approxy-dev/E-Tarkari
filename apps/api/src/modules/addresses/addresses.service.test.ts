import { describe, expect, it, vi } from 'vitest';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError } from '../../common/errors/app-error.js';
import type { DbService, TxClient } from '../../db/db.service.js';
import { AddressesService, MAX_ACTIVE_ADDRESSES } from './addresses.service.js';
import type { AddressesRepository, AddressRow } from './addresses.repository.js';

/**
 * Address-book decisions, against fakes: the limit, the first-address
 * default, the unset/set ordering of a default switch, promotion on
 * delete and on unsetting, and the cross-user 404. The e2e suite proves
 * the same rules against real PostgreSQL under concurrency; this file
 * proves the service asks for them in the right order.
 */

const CALLER: AuthenticatedUser = {
  id: '11111111-1111-4111-8111-111111111111',
  role: 'customer',
  sessionId: 'family-1',
};
const ADDRESS_ID = '22222222-2222-4222-8222-222222222222';
const OTHER_ID = '33333333-3333-4333-8333-333333333333';

function addressRow(overrides: Partial<AddressRow> = {}): AddressRow {
  return {
    id: ADDRESS_ID,
    label: 'Home',
    recipient_name: null,
    recipient_phone: null,
    address_text: 'Main Road',
    landmark: null,
    district: 'Kathmandu',
    municipality: null,
    ward_no: 1,
    tole: null,
    latitude: 28.687,
    longitude: 80.589,
    is_default: true,
    created_at: new Date('2026-01-01T00:00:00Z'),
    updated_at: new Date('2026-01-02T00:00:00Z'),
    ...overrides,
  };
}

interface Fakes {
  service: AddressesService;
  insert: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  unsetDefaults: ReturnType<typeof vi.fn>;
  setDefault: ReturnType<typeof vi.fn>;
  softDelete: ReturnType<typeof vi.fn>;
  order: string[];
  txOptions: unknown[];
}

function build(
  options: {
    count?: number;
    current?: AddressRow | null;
    successor?: string | null;
    locked?: boolean;
  } = {},
): Fakes {
  const order: string[] = [];
  const txOptions: unknown[] = [];
  const stubClient = { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as TxClient;
  const current = options.current === undefined ? addressRow() : options.current;

  const db = {
    withTx: async <T>(
      _actor: string | null,
      fn: (client: TxClient) => Promise<T>,
      opts?: unknown,
    ): Promise<T> => {
      txOptions.push(opts);
      return fn(stubClient);
    },
  } as unknown as DbService;

  const insert = vi.fn(async (_c: TxClient, _u: string, _f: object, isDefault: boolean) => {
    order.push('insert');
    return addressRow({ is_default: isDefault });
  });
  const update = vi.fn(async () => {
    order.push('update');
    return current;
  });
  const unsetDefaults = vi.fn(async () => {
    order.push('unsetDefaults');
  });
  const setDefault = vi.fn(async (_c: TxClient, _u: string, id: string) => {
    order.push(`setDefault:${id}`);
    return true;
  });
  const softDelete = vi.fn(async () => {
    order.push('softDelete');
    return true;
  });
  const repo = {
    lockCustomer: async () => options.locked ?? true,
    listForUser: async () => [addressRow()],
    findForUser: async () => current,
    lockForUser: async () => current,
    countForUser: async () => options.count ?? 0,
    mostRecentOtherId: async () => options.successor ?? null,
    unsetDefaults,
    setDefault,
    insert,
    update,
    softDelete,
  } as unknown as AddressesRepository;

  return {
    service: new AddressesService(db, repo),
    insert,
    update,
    unsetDefaults,
    setDefault,
    softDelete,
    order,
    txOptions,
  };
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    return (error as AppError).code;
  }
  throw new Error('expected the call to fail');
}

const CREATE = { addressText: 'Main Road', latitude: 28.687, longitude: 80.589 };

describe('AddressesService.create', () => {
  it('forces the first address to be the default, even when told not to', async () => {
    const fakes = build({ count: 0 });
    const created = await fakes.service.create(CALLER, { ...CREATE, isDefault: false });
    expect(created.isDefault).toBe(true);
    expect(fakes.insert).toHaveBeenCalledWith(
      expect.anything(),
      CALLER.id,
      expect.anything(),
      true,
    );
    expect(fakes.unsetDefaults).not.toHaveBeenCalled();
  });

  it('unsets the old default before inserting a new default', async () => {
    const fakes = build({ count: 3 });
    await fakes.service.create(CALLER, { ...CREATE, isDefault: true });
    expect(fakes.order).toEqual(['unsetDefaults', 'insert']);
  });

  it('refuses the eleventh active address with ADDRESS_LIMIT_REACHED', async () => {
    const fakes = build({ count: MAX_ACTIVE_ADDRESSES });
    await expect(codeOf(fakes.service.create(CALLER, CREATE))).resolves.toBe(
      'ADDRESS_LIMIT_REACHED',
    );
    expect(fakes.insert).not.toHaveBeenCalled();
  });

  it('answers 401 when the account behind the token is gone', async () => {
    const fakes = build({ locked: false });
    await expect(codeOf(fakes.service.create(CALLER, CREATE))).resolves.toBe('UNAUTHORIZED');
  });
});

describe('AddressesService ownership', () => {
  it('answers the shared 404 for a missing or foreign address', async () => {
    const fakes = build({ current: null });
    await expect(codeOf(fakes.service.get(CALLER, ADDRESS_ID))).resolves.toBe('NOT_FOUND');
    await expect(codeOf(fakes.service.update(CALLER, ADDRESS_ID, { label: 'Work' }))).resolves.toBe(
      'NOT_FOUND',
    );
    await expect(codeOf(fakes.service.remove(CALLER, ADDRESS_ID))).resolves.toBe('NOT_FOUND');
  });

  it('answers the same 404 for a malformed id, never a validation error', async () => {
    const fakes = build();
    await expect(codeOf(fakes.service.get(CALLER, 'not-a-uuid'))).resolves.toBe('NOT_FOUND');
  });

  it('refuses a non-customer', async () => {
    const fakes = build();
    await expect(codeOf(fakes.service.list({ ...CALLER, role: 'rider' }))).resolves.toBe(
      'FORBIDDEN',
    );
  });
});

describe('AddressesService.update default handling', () => {
  it('switches the default unset-then-set inside the transaction', async () => {
    const fakes = build({ current: addressRow({ is_default: false }) });
    await fakes.service.update(CALLER, ADDRESS_ID, { isDefault: true });
    expect(fakes.order).toEqual(['update', 'unsetDefaults', `setDefault:${ADDRESS_ID}`]);
    expect(fakes.txOptions).toEqual([{ retries: 2 }]);
  });

  it('promotes the most recent other address when the default is unset', async () => {
    const fakes = build({ current: addressRow({ is_default: true }), successor: OTHER_ID });
    await fakes.service.update(CALLER, ADDRESS_ID, { isDefault: false });
    expect(fakes.order).toEqual(['unsetDefaults', `setDefault:${OTHER_ID}`, 'update']);
  });

  it('refuses to unset the only address’s default with a 422', async () => {
    const fakes = build({ current: addressRow({ is_default: true }), successor: null });
    try {
      await fakes.service.update(CALLER, ADDRESS_ID, { isDefault: false });
      throw new Error('expected the call to fail');
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).code).toBe('VALIDATION_ERROR');
      expect((error as AppError).params).toEqual({
        fields: [{ field: 'isDefault', rule: 'sole_default' }],
      });
    }
    expect(fakes.update).not.toHaveBeenCalled();
  });
});

describe('AddressesService.remove', () => {
  it('promotes the most recent survivor when the default is deleted', async () => {
    const fakes = build({ current: addressRow({ is_default: true }), successor: OTHER_ID });
    await fakes.service.remove(CALLER, ADDRESS_ID);
    expect(fakes.order).toEqual(['softDelete', `setDefault:${OTHER_ID}`]);
  });

  it('promotes nobody when a non-default is deleted', async () => {
    const fakes = build({ current: addressRow({ is_default: false }), successor: OTHER_ID });
    await fakes.service.remove(CALLER, ADDRESS_ID);
    expect(fakes.order).toEqual(['softDelete']);
    expect(fakes.setDefault).not.toHaveBeenCalled();
  });
});
