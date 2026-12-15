import { describe, expect, it, vi } from 'vitest';
import { mockNotifications } from '../../common/notifications/notification-mock.js';
import type { AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError } from '../../common/errors/app-error.js';
import type { DbService, TxClient } from '../../db/db.service.js';
import type { StoragePort } from '../../storage/storage.port.js';
import type { AdminStoresRepository, AdminStoreRow } from './admin-stores.repository.js';
import { AdminStoresService } from './admin-stores.service.js';

/**
 * Admin store decisions against fakes (T3.10): the transition guard,
 * the decision audit row (action, reason, actor), commission's
 * deliberate lack of an API audit row, and non-admin refusal. The
 * exhaustive action × status table is in admin-stores.rules.test.ts;
 * the trigger pairing is proven in the e2e suite.
 */

const ADMIN: AuthenticatedUser = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  role: 'admin',
  sessionId: 'family-admin',
};
const OWNER: AuthenticatedUser = {
  id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  role: 'store_owner',
  sessionId: 'family-owner',
};
const STORE_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

function storeRow(overrides: Partial<AdminStoreRow> = {}): AdminStoreRow {
  return {
    id: STORE_ID,
    owner_id: OWNER.id,
    name_en: 'Fresh Pasal',
    name_ne: 'ताजा पसल',
    slug: 'fresh-pasal',
    description_en: null,
    description_ne: null,
    phone: '+9779812345678',
    email: null,
    address_text: 'Main Road',
    address_text_ne: null,
    district: 'Kathmandu',
    municipality: null,
    ward_no: 1,
    latitude: 28.687,
    longitude: 80.589,
    logo_url: null,
    banner_url: null,
    registration_number: null,
    status: 'pending',
    approved_by: null,
    approved_at: null,
    is_open: false,
    min_order_amount: '0.00',
    free_delivery_above: null,
    max_delivery_distance_m: 5000,
    avg_prep_minutes: 20,
    timezone: 'Asia/Kathmandu',
    commission_rate: '10.00',
    rating_avg: '0.00',
    rating_count: 0,
    staff_role: null,
    created_at: new Date('2026-01-01T00:00:00Z'),
    updated_at: new Date('2026-01-01T00:00:00Z'),
    owner_full_name: 'Ram Bahadur',
    owner_phone: '+9779800000002',
    owner_status: 'active',
    product_count: 3,
    staff_count: 1,
    created_at_cursor: '2026-01-01T00:00:00.000000Z',
    ...overrides,
  };
}

interface Fakes {
  service: AdminStoresService;
  transition: ReturnType<typeof vi.fn>;
  updateCommission: ReturnType<typeof vi.fn>;
  auditRecord: ReturnType<typeof vi.fn>;
  txActors: Array<string | null>;
}

function build(options: { store?: AdminStoreRow | null } = {}): Fakes {
  const txActors: Array<string | null> = [];
  const stubClient = { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as TxClient;
  const store = options.store === undefined ? storeRow() : options.store;

  const db = {
    withTx: async <T>(actor: string | null, fn: (client: TxClient) => Promise<T>): Promise<T> => {
      txActors.push(actor);
      return fn(stubClient);
    },
  } as unknown as DbService;

  const transition = vi.fn(
    async (
      _c: TxClient,
      _id: string,
      action: 'approve' | 'suspend' | 'close',
      _from: readonly string[],
      adminId: string,
    ) => {
      if (store === null) return null;
      const to = action === 'approve' ? 'approved' : action === 'suspend' ? 'suspended' : 'closed';
      return storeRow({
        ...store,
        status: to,
        is_open: action === 'approve' ? store.is_open : false,
        ...(action === 'approve'
          ? { approved_by: adminId, approved_at: new Date('2026-01-02T00:00:00Z') }
          : {}),
      });
    },
  );
  const updateCommission = vi.fn(async (_c: TxClient, _id: string, rate: string) =>
    store === null ? null : storeRow({ ...store, commission_rate: rate }),
  );
  const repo = {
    list: async () => (store === null ? [] : [store]),
    findById: async () => store,
    lockById: async () => store,
    transition,
    updateCommission,
  } as unknown as AdminStoresRepository;

  const auditRecord = vi.fn(async () => true);
  const audit = { record: auditRecord } as unknown as AuditService;
  const storage = {
    publicUrl: (key: string) => `https://files.example.test/${key}`,
  } as unknown as StoragePort;

  return {
    service: new AdminStoresService(db, repo, audit, storage, mockNotifications().service),
    transition,
    updateCommission,
    auditRecord,
    txActors,
  };
}

async function expectCode(promise: Promise<unknown>, code: string): Promise<AppError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe(code);
    return error as AppError;
  }
  throw new Error(`expected ${code}, but the call succeeded`);
}

describe('AdminStoresService (T3.10)', () => {
  it('approves a pending store, stamps the approver, audits the decision with reason', async () => {
    const { service, auditRecord, txActors } = build();
    const res = await service.approve(
      ADMIN,
      STORE_ID,
      { reason: 'Documents verified' },
      { ip: '198.51.100.9' },
    );
    expect(res.status).toBe('approved');
    expect(res.approvedBy).toBe(ADMIN.id);
    expect(res.approvedAt).toBe('2026-01-02T00:00:00.000Z');
    expect(res.isOpen).toBe(false); // approval never opens the store
    expect(res.owner).toEqual({
      id: OWNER.id,
      fullName: 'Ram Bahadur',
      phone: '+9779800000002',
      status: 'active',
    });
    expect(res.productCount).toBe(3);
    expect(res.myRole).toBe('admin');
    expect(txActors).toEqual([ADMIN.id]);
    expect(auditRecord).toHaveBeenCalledTimes(1);
    expect(auditRecord.mock.calls[0]?.[1]).toMatchObject({
      actorUserId: ADMIN.id,
      action: 'store.approve',
      entityType: 'store',
      entityId: STORE_ID,
      oldData: { status: 'pending', isOpen: false },
      data: { fromStatus: 'pending', toStatus: 'approved', reason: 'Documents verified' },
      ip: '198.51.100.9',
    });
  });

  it('approve without a reason audits no reason key', async () => {
    const { service, auditRecord } = build();
    await service.approve(ADMIN, STORE_ID, {}, {});
    expect(auditRecord.mock.calls[0]?.[1].data).toEqual({
      fromStatus: 'pending',
      toStatus: 'approved',
    });
  });

  it('suspends an approved open store and forces it closed in the response', async () => {
    const { service, auditRecord } = build({
      store: storeRow({ status: 'approved', is_open: true, approved_by: ADMIN.id }),
    });
    const res = await service.suspend(ADMIN, STORE_ID, { reason: 'Hygiene complaint' }, {});
    expect(res.status).toBe('suspended');
    expect(res.isOpen).toBe(false);
    expect(auditRecord.mock.calls[0]?.[1]).toMatchObject({
      action: 'store.suspend',
      data: { fromStatus: 'approved', toStatus: 'suspended', reason: 'Hygiene complaint' },
    });
  });

  it('closes a pending store (rejected application)', async () => {
    const { service, auditRecord } = build();
    const res = await service.close(ADMIN, STORE_ID, { reason: 'No registration' }, {});
    expect(res.status).toBe('closed');
    expect(auditRecord.mock.calls[0]?.[1]).toMatchObject({ action: 'store.close' });
  });

  it('refuses illegal transitions with STORE_STATUS_CONFLICT and writes nothing', async () => {
    const cases = [
      {
        store: storeRow({ status: 'approved' }),
        run: (s: AdminStoresService) => s.approve(ADMIN, STORE_ID, {}, {}),
      },
      {
        store: storeRow({ status: 'pending' }),
        run: (s: AdminStoresService) => s.suspend(ADMIN, STORE_ID, { reason: 'x' }, {}),
      },
      {
        store: storeRow({ status: 'closed' }),
        run: (s: AdminStoresService) => s.close(ADMIN, STORE_ID, { reason: 'x' }, {}),
      },
      {
        store: storeRow({ status: 'suspended' }),
        run: (s: AdminStoresService) => s.suspend(ADMIN, STORE_ID, { reason: 'x' }, {}),
      },
    ];
    for (const { store, run } of cases) {
      const { service, transition, auditRecord } = build({ store });
      const error = await expectCode(run(service), 'STORE_STATUS_CONFLICT');
      expect(error.statusCode).toBe(409);
      expect(error.params).toMatchObject({ fromStatus: store.status });
      expect(transition).not.toHaveBeenCalled();
      expect(auditRecord).not.toHaveBeenCalled();
    }
  });

  it('missing or malformed store is 404', async () => {
    const { service } = build({ store: null });
    await expectCode(service.get(ADMIN, STORE_ID), 'NOT_FOUND');
    await expectCode(service.approve(ADMIN, STORE_ID, {}, {}), 'NOT_FOUND');
    await expectCode(service.get(ADMIN, 'not-a-uuid'), 'NOT_FOUND');
    await expectCode(
      service.updateCommission(ADMIN, 'not-a-uuid', { commissionRate: '5' }),
      'NOT_FOUND',
    );
  });

  it('commission edit writes no API audit row (the trigger owns it)', async () => {
    const { service, auditRecord, updateCommission } = build({
      store: storeRow({ status: 'approved' }),
    });
    const res = await service.updateCommission(ADMIN, STORE_ID, { commissionRate: '7.50' });
    expect(res.commissionRate).toBe('7.50');
    expect(updateCommission).toHaveBeenCalledTimes(1);
    expect(auditRecord).not.toHaveBeenCalled();
  });

  it('non-admin callers are refused before any read or write', async () => {
    const { service, transition } = build();
    await expectCode(service.list(OWNER, {}), 'FORBIDDEN');
    await expectCode(service.get(OWNER, STORE_ID), 'FORBIDDEN');
    await expectCode(service.approve(OWNER, STORE_ID, {}, {}), 'FORBIDDEN');
    await expectCode(service.suspend(OWNER, STORE_ID, { reason: 'x' }, {}), 'FORBIDDEN');
    await expectCode(
      service.updateCommission(OWNER, STORE_ID, { commissionRate: '1' }),
      'FORBIDDEN',
    );
    expect(transition).not.toHaveBeenCalled();
  });

  it('list rejects a forged cursor shape', async () => {
    const { service } = build();
    const { encodeCursor } = await import('../../common/pagination/pagination.js');
    const bad = encodeCursor({ c: 'yesterday', id: STORE_ID });
    await expectCode(service.list(ADMIN, { cursor: bad }), 'VALIDATION_ERROR');
  });
});
