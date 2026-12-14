import { describe, expect, it, vi } from 'vitest';
import { mockNotifications } from '../../common/notifications/notification-mock.js';
import type { AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import type { DbService, TxClient } from '../../db/db.service.js';
import type {
  InventoryItemRow,
  InventoryRepository,
  InventoryStoreRow,
  MovementRow,
} from './inventory.repository.js';
import { InventoryService } from './inventory.service.js';

/**
 * Inventory decisions against fakes (T3.08): who may read (any staff)
 * and who may write (manager yes, plain staff 403, cross-store 404,
 * admin yes), sign violations as field errors before any insert,
 * `created_by` attribution, the threshold no-op, and the audit split
 * (movement = ledger row, no audit row; threshold = one API row).
 * The e2e suite proves the same against real PostgreSQL, including
 * the trigger, the definer function and `OUT_OF_STOCK`.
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

function storeRow(overrides: Partial<InventoryStoreRow> = {}): InventoryStoreRow {
  return { id: STORE_ID, owner_id: OWNER.id, status: 'approved', staff_role: null, ...overrides };
}

function itemRow(overrides: Partial<InventoryItemRow> = {}): InventoryItemRow {
  return {
    product_id: PRODUCT_ID,
    name_en: 'Tomato',
    name_ne: 'गोलभेडा',
    base_unit: 'kg',
    is_active: true,
    sort_order: 1,
    quantity_on_hand: '10.000',
    reserved_qty: '2.000',
    available_qty: '8.000',
    low_stock_threshold: '5.000',
    low_stock: false,
    in_stock: true,
    updated_at: new Date('2026-12-14T00:00:00Z'),
    ...overrides,
  };
}

function movementRow(overrides: Partial<MovementRow> = {}): MovementRow {
  return {
    id: '42',
    product_id: PRODUCT_ID,
    name_en: 'Tomato',
    name_ne: 'गोलभेडा',
    reason: 'restock',
    qty_change: '10.000',
    note: null,
    created_by: OWNER.id,
    created_at: new Date('2026-12-14T00:00:00Z'),
    ...overrides,
  };
}

function build(
  options: {
    store?: InventoryStoreRow | null;
    item?: InventoryItemRow | null;
    productInStore?: boolean;
  } = {},
) {
  const stubClient = { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as TxClient;
  const db = {
    withTx: async <T>(_actor: string | null, fn: (client: TxClient) => Promise<T>): Promise<T> =>
      fn(stubClient),
  } as unknown as DbService;

  const store = options.store === undefined ? storeRow() : options.store;
  const item = options.item === undefined ? itemRow() : options.item;

  const repo = {
    findStore: vi.fn(async () => store),
    findStoreTx: vi.fn(async () => store),
    lockStore: vi.fn(async () => store),
    listItems: vi.fn(async () => (item === null ? [] : [item])),
    findItem: vi.fn(async () => item),
    findItemTx: vi.fn(async () => item),
    productInStore: vi.fn(async () => options.productInStore ?? true),
    insertMovement: vi.fn(async () => movementRow()),
    listMovements: vi.fn(async () => [movementRow()]),
    setThreshold: vi.fn(async () => ({
      previous_threshold: '5.000',
      low_stock_threshold: '12.000',
    })),
  };
  const audit = { record: vi.fn(async () => true) };
  const service = new InventoryService(
    db,
    repo as unknown as InventoryRepository,
    audit as unknown as AuditService,
    mockNotifications().service,
  );
  return { service, repo, audit };
}

describe('InventoryService reads', () => {
  it('lets plain staff read list, detail and history', async () => {
    const { service } = build({ store: storeRow({ staff_role: 'staff' }) });
    await expect(service.list(STAFF, STORE_ID, {})).resolves.toMatchObject({
      items: [{ productId: PRODUCT_ID, availableQty: '8.000', lowStock: false }],
      nextCursor: null,
    });
    await expect(service.get(STAFF, STORE_ID, PRODUCT_ID)).resolves.toMatchObject({
      quantityOnHand: '10.000',
      reservedQty: '2.000',
    });
    await expect(service.listMovements(STAFF, STORE_ID, {})).resolves.toMatchObject({
      items: [{ id: '42', quantity: '10.000' }],
    });
  });

  it('answers the ownership 404 to another store’s owner and to customers', async () => {
    const { service } = build();
    await expect(service.list(OTHER_OWNER, STORE_ID, {})).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(service.get(OTHER_OWNER, STORE_ID, PRODUCT_ID)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(service.list(CUSTOMER, STORE_ID, {})).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('lets an admin read a store they do not own', async () => {
    const { service } = build();
    await expect(service.get(ADMIN, STORE_ID, PRODUCT_ID)).resolves.toMatchObject({
      productId: PRODUCT_ID,
    });
  });

  it('404s a history filter naming another store’s product', async () => {
    const { service } = build({ productInStore: false });
    await expect(
      service.listMovements(OWNER, STORE_ID, { productId: PRODUCT_ID }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('InventoryService.createMovement', () => {
  const body = { productId: PRODUCT_ID, reason: 'restock' as const, quantity: '10' };

  it('records the movement as the caller and writes no audit row', async () => {
    const { service, repo, audit } = build({ store: storeRow({ staff_role: 'manager' }) });
    const result = await service.createMovement(MANAGER, STORE_ID, body);
    expect(repo.insertMovement).toHaveBeenCalledWith(expect.anything(), STORE_ID, {
      productId: PRODUCT_ID,
      reason: 'restock',
      quantity: '10',
      note: null,
      createdBy: MANAGER.id,
    });
    expect(result.movement.id).toBe('42');
    expect(result.inventory.availableQty).toBe('8.000');
    // The ledger row is the audit trail; a second row would duplicate it.
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('refuses plain staff with 403 and cross-store with 404, before any insert', async () => {
    const staff = build({ store: storeRow({ staff_role: 'staff' }) });
    await expect(staff.service.createMovement(STAFF, STORE_ID, body)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect(staff.repo.insertMovement).not.toHaveBeenCalled();

    const cross = build();
    await expect(cross.service.createMovement(OTHER_OWNER, STORE_ID, body)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(cross.repo.insertMovement).not.toHaveBeenCalled();
  });

  it('answers sign violations as field errors, before any insert', async () => {
    const { service, repo } = build();
    await expect(
      service.createMovement(OWNER, STORE_ID, { ...body, quantity: '-1' }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      params: { fields: [{ field: 'quantity', rule: 'must_be_positive_for_reason' }] },
    });
    await expect(
      service.createMovement(OWNER, STORE_ID, { ...body, reason: 'spoilage', quantity: '1' }),
    ).rejects.toMatchObject({
      params: { fields: [{ field: 'quantity', rule: 'must_be_negative_for_reason' }] },
    });
    expect(repo.insertMovement).not.toHaveBeenCalled();
  });

  it('404s a product of another store', async () => {
    const { service, repo } = build({ productInStore: false });
    await expect(service.createMovement(OWNER, STORE_ID, body)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(repo.insertMovement).not.toHaveBeenCalled();
  });
});

describe('InventoryService.updateThreshold', () => {
  it('sets the threshold through the repository and audits old/new once', async () => {
    const { service, repo, audit } = build({
      item: itemRow({ low_stock_threshold: '5.000', low_stock: false }),
    });
    // The fake item does not change; the audit payload is the point.
    await service.updateThreshold(OWNER, STORE_ID, PRODUCT_ID, { lowStockThreshold: '12' });
    expect(repo.setThreshold).toHaveBeenCalledWith(expect.anything(), STORE_ID, PRODUCT_ID, '12');
    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        actorUserId: OWNER.id,
        action: 'inventory.threshold_update',
        entityType: 'inventory',
        entityId: PRODUCT_ID,
        oldData: { storeId: STORE_ID, lowStockThreshold: '5.000' },
        data: { storeId: STORE_ID, lowStockThreshold: '12' },
      }),
    );
  });

  it('treats an equal threshold spelled differently as a no-op', async () => {
    const { service, repo, audit } = build();
    const result = await service.updateThreshold(OWNER, STORE_ID, PRODUCT_ID, {
      lowStockThreshold: '5',
    });
    expect(result.lowStockThreshold).toBe('5.000');
    expect(repo.setThreshold).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('refuses plain staff with 403 and cross-store with 404', async () => {
    const staff = build({ store: storeRow({ staff_role: 'staff' }) });
    await expect(
      staff.service.updateThreshold(STAFF, STORE_ID, PRODUCT_ID, { lowStockThreshold: '1' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const cross = build();
    await expect(
      cross.service.updateThreshold(OTHER_OWNER, STORE_ID, PRODUCT_ID, {
        lowStockThreshold: '1',
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
