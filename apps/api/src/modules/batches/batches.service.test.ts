import { describe, expect, it, vi } from 'vitest';
import type { AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import type { DbService, TxClient } from '../../db/db.service.js';
import type { BatchRow, BatchStoreRow, BatchesRepository } from './batches.repository.js';
import { BatchesService } from './batches.service.js';

/**
 * Batch decisions against fakes (T3.09): who may read (any staff)
 * and who may write (manager yes, plain staff 403, cross-store 404,
 * admin yes), merged-state rules and illegal transitions refused
 * before any write, the discarded terminal state, DELETE-discard
 * idempotence, the no-op PATCH, and the audit split (create/update
 * API-written, cost/supplier values never in the payload). Dates
 * use far past/future years so "today" never decides the outcome.
 * The e2e suite proves the same over HTTP against real PostgreSQL,
 * including the expiry job.
 */

const OWNER: AuthenticatedUser = {
  id: '11111111-1111-4111-8111-111111111111',
  role: 'store_owner',
  sessionId: 'family-1',
};
const OTHER_OWNER: AuthenticatedUser = { ...OWNER, id: '22222222-2222-4222-8222-222222222222' };
const MANAGER: AuthenticatedUser = {
  id: '33333333-3333-4333-8333-333333333333',
  role: 'store_staff',
  sessionId: 'family-3',
};
const STAFF: AuthenticatedUser = { ...MANAGER, id: '44444444-4444-4444-8444-444444444444' };
const ADMIN: AuthenticatedUser = {
  id: '55555555-5555-4555-8555-555555555555',
  role: 'admin',
  sessionId: 'family-5',
};
const CUSTOMER: AuthenticatedUser = {
  id: '66666666-6666-4666-8666-666666666666',
  role: 'customer',
  sessionId: 'family-6',
};

const STORE_ID = '77777777-7777-4777-8777-777777777777';
const PRODUCT_ID = '88888888-8888-4888-8888-888888888888';
const BATCH_ID = '99999999-9999-4999-8999-999999999999';

function storeRow(overrides: Partial<BatchStoreRow> = {}): BatchStoreRow {
  return { id: STORE_ID, owner_id: OWNER.id, status: 'approved', staff_role: null, ...overrides };
}

function batchRow(overrides: Partial<BatchRow> = {}): BatchRow {
  return {
    id: BATCH_ID,
    product_id: PRODUCT_ID,
    batch_number: 'KAL-1',
    quantity: '10.000',
    remaining_qty: '10.000',
    cost_price: '42.50',
    harvest_date: '2999-01-01',
    expiry_date: '2999-01-10',
    status: 'available',
    supplier_name: 'Kalimati Wholesale',
    received_at: new Date('2026-12-14T00:00:00Z'),
    received_at_cursor: '2026-12-14T00:00:00.000000Z',
    ...overrides,
  };
}

function build(
  options: {
    store?: BatchStoreRow | null;
    batch?: BatchRow | null;
    productInStore?: boolean;
  } = {},
) {
  const stubClient = { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as TxClient;
  const db = {
    withTx: async <T>(_actor: string | null, fn: (client: TxClient) => Promise<T>): Promise<T> =>
      fn(stubClient),
  } as unknown as DbService;

  const store = options.store === undefined ? storeRow() : options.store;
  const batch = options.batch === undefined ? batchRow() : options.batch;

  const repo = {
    findStore: vi.fn(async () => store),
    lockStore: vi.fn(async () => store),
    productInStore: vi.fn(async () => options.productInStore ?? true),
    lockProduct: vi.fn(async () => ((options.productInStore ?? true) ? { id: PRODUCT_ID } : null)),
    list: vi.fn(async () => (batch === null ? [] : [batch])),
    findById: vi.fn(async () => batch),
    lockById: vi.fn(async () => batch),
    listNearExpiry: vi.fn(async () =>
      batch === null
        ? []
        : [{ ...batch, name_en: 'Tomato', name_ne: 'गोलभेडा', base_unit: 'kg' as const }],
    ),
    insert: vi.fn(async () => batchRow()),
    update: vi.fn(async () => batchRow({ status: 'discarded' })),
  };
  const audit = { record: vi.fn(async () => true) };
  const service = new BatchesService(
    db,
    repo as unknown as BatchesRepository,
    audit as unknown as AuditService,
  );
  return { service, repo, audit };
}

describe('BatchesService reads', () => {
  it('lets plain staff read list, detail and near-expiry', async () => {
    const { service } = build({ store: storeRow({ staff_role: 'staff' }) });
    await expect(service.list(STAFF, STORE_ID, PRODUCT_ID, {})).resolves.toMatchObject({
      items: [{ id: BATCH_ID, quantity: '10.000', status: 'available' }],
      nextCursor: null,
    });
    await expect(service.get(STAFF, STORE_ID, PRODUCT_ID, BATCH_ID)).resolves.toMatchObject({
      costPrice: '42.50',
      expiryDate: '2999-01-10',
    });
    await expect(service.listNearExpiry(STAFF, STORE_ID, {})).resolves.toMatchObject({
      items: [{ id: BATCH_ID, nameEn: 'Tomato', baseUnit: 'kg' }],
    });
  });

  it('answers the ownership 404 to another store’s owner, 403 to customers', async () => {
    const { service } = build();
    await expect(service.list(OTHER_OWNER, STORE_ID, PRODUCT_ID, {})).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(service.listNearExpiry(OTHER_OWNER, STORE_ID, {})).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(service.list(CUSTOMER, STORE_ID, PRODUCT_ID, {})).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('404s a product of another store and a missing batch', async () => {
    const cross = build({ productInStore: false });
    await expect(cross.service.list(OWNER, STORE_ID, PRODUCT_ID, {})).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    const missing = build({ batch: null });
    await expect(missing.service.get(OWNER, STORE_ID, PRODUCT_ID, BATCH_ID)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('lets an admin read a store they do not own', async () => {
    const { service } = build();
    await expect(service.get(ADMIN, STORE_ID, PRODUCT_ID, BATCH_ID)).resolves.toMatchObject({
      id: BATCH_ID,
    });
  });
});

describe('BatchesService.create', () => {
  it('defaults remainingQty to quantity and audits without cost/supplier values', async () => {
    const { service, repo, audit } = build({ store: storeRow({ staff_role: 'manager' }) });
    const result = await service.create(MANAGER, STORE_ID, PRODUCT_ID, {
      quantity: '10',
      costPrice: '42.50',
      supplierName: 'Kalimati Wholesale',
      expiryDate: '2999-01-10',
    });
    expect(repo.insert).toHaveBeenCalledWith(
      expect.anything(),
      PRODUCT_ID,
      expect.objectContaining({ quantity: '10', remainingQty: '10', status: 'available' }),
    );
    expect(result.id).toBe(BATCH_ID);
    expect(audit.record).toHaveBeenCalledTimes(1);
    const event = audit.record.mock.calls[0]?.[1] as { action: string; data: unknown };
    expect(event.action).toBe('batch.create');
    expect(JSON.stringify(event.data)).not.toContain('42.50');
    expect(JSON.stringify(event.data)).not.toContain('Kalimati');
  });

  it('refuses plain staff 403 and cross-store 404, before any insert', async () => {
    const staff = build({ store: storeRow({ staff_role: 'staff' }) });
    await expect(
      staff.service.create(STAFF, STORE_ID, PRODUCT_ID, { quantity: '10' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(staff.repo.insert).not.toHaveBeenCalled();

    const cross = build();
    await expect(
      cross.service.create(OTHER_OWNER, STORE_ID, PRODUCT_ID, { quantity: '10' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(cross.repo.insert).not.toHaveBeenCalled();
  });

  it('refuses incoherent batches as field errors, before any insert', async () => {
    const { service, repo } = build();
    // Past expiry while available; the same delivery as expired is fine.
    await expect(
      service.create(OWNER, STORE_ID, PRODUCT_ID, { quantity: '10', expiryDate: '2000-01-01' }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      params: { fields: [{ field: 'expiryDate', rule: 'expiry_in_past' }] },
    });
    await expect(
      service.create(OWNER, STORE_ID, PRODUCT_ID, {
        quantity: '10',
        expiryDate: '2000-01-01',
        status: 'expired',
      }),
    ).resolves.toMatchObject({ id: BATCH_ID });
    await expect(
      service.create(OWNER, STORE_ID, PRODUCT_ID, { quantity: '10', remainingQty: '11' }),
    ).rejects.toMatchObject({
      params: { fields: [{ field: 'remainingQty', rule: 'remaining_exceeds_quantity' }] },
    });
    await expect(
      service.create(OWNER, STORE_ID, PRODUCT_ID, { quantity: '0' }),
    ).rejects.toMatchObject({
      params: {
        fields: expect.arrayContaining([{ field: 'quantity', rule: 'must_be_positive' }]),
      },
    });
    expect(repo.insert).toHaveBeenCalledTimes(1);
  });
});

describe('BatchesService.update', () => {
  it('applies a legal transition and audits old/new status', async () => {
    const { service, repo, audit } = build();
    repo.update.mockResolvedValue(batchRow({ status: 'expired' }));
    const result = await service.update(OWNER, STORE_ID, PRODUCT_ID, BATCH_ID, {
      status: 'expired',
    });
    expect(result.status).toBe('expired');
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'batch.update',
        entityType: 'batch',
        entityId: BATCH_ID,
        oldData: { status: 'available' },
        data: expect.objectContaining({ fields: ['status'], status: 'expired' }),
      }),
    );
  });

  it('refuses illegal transitions and merged incoherence, before any write', async () => {
    const depleted = build({
      batch: batchRow({ status: 'depleted', remaining_qty: '0.000' }),
    });
    await expect(
      depleted.service.update(OWNER, STORE_ID, PRODUCT_ID, BATCH_ID, { status: 'expired' }),
    ).rejects.toMatchObject({
      params: {
        fields: expect.arrayContaining([{ field: 'status', rule: 'illegal_status_transition' }]),
      },
    });
    expect(depleted.repo.update).not.toHaveBeenCalled();

    // Lowering quantity below the stored remainder strands the row.
    const { service, repo } = build();
    await expect(
      service.update(OWNER, STORE_ID, PRODUCT_ID, BATCH_ID, { quantity: '5' }),
    ).rejects.toMatchObject({
      params: { fields: [{ field: 'remainingQty', rule: 'remaining_exceeds_quantity' }] },
    });
    // Depleting with stock still believed left is incoherent.
    await expect(
      service.update(OWNER, STORE_ID, PRODUCT_ID, BATCH_ID, { status: 'depleted' }),
    ).rejects.toMatchObject({
      params: {
        fields: [{ field: 'remainingQty', rule: 'remaining_must_be_zero_when_depleted' }],
      },
    });
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('refuses every PATCH on a discarded batch', async () => {
    const { service, repo } = build({ batch: batchRow({ status: 'discarded' }) });
    await expect(
      service.update(OWNER, STORE_ID, PRODUCT_ID, BATCH_ID, { supplierName: 'Other' }),
    ).rejects.toMatchObject({
      params: { fields: [{ field: 'status', rule: 'batch_discarded' }] },
    });
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('treats equal values spelled differently as a no-op', async () => {
    const { service, repo, audit } = build();
    const result = await service.update(OWNER, STORE_ID, PRODUCT_ID, BATCH_ID, {
      quantity: '10',
      costPrice: '42.5',
      status: 'available',
    });
    expect(result.quantity).toBe('10.000');
    expect(repo.update).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('refuses plain staff 403 and cross-store 404', async () => {
    const staff = build({ store: storeRow({ staff_role: 'staff' }) });
    await expect(
      staff.service.update(STAFF, STORE_ID, PRODUCT_ID, BATCH_ID, { status: 'expired' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const cross = build();
    await expect(
      cross.service.update(OTHER_OWNER, STORE_ID, PRODUCT_ID, BATCH_ID, { status: 'expired' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('BatchesService.remove (DELETE discards)', () => {
  it('discards, returns the row and audits batch.update via delete', async () => {
    const { service, repo, audit } = build();
    const result = await service.remove(OWNER, STORE_ID, PRODUCT_ID, BATCH_ID);
    expect(result.status).toBe('discarded');
    expect(repo.update).toHaveBeenCalledWith(expect.anything(), PRODUCT_ID, BATCH_ID, {
      status: 'discarded',
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'batch.update',
        oldData: { status: 'available' },
        data: expect.objectContaining({ status: 'discarded', via: 'delete' }),
      }),
    );
  });

  it('is idempotent on a discarded batch: no write, no audit', async () => {
    const { service, repo, audit } = build({ batch: batchRow({ status: 'discarded' }) });
    const result = await service.remove(OWNER, STORE_ID, PRODUCT_ID, BATCH_ID);
    expect(result.status).toBe('discarded');
    expect(repo.update).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });
});
