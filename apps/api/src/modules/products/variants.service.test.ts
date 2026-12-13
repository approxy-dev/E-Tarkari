import { describe, expect, it, vi } from 'vitest';
import type { AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError } from '../../common/errors/app-error.js';
import type { DbService, TxClient } from '../../db/db.service.js';
import type { ProductRow, ProductsRepository, ProductStoreRow } from './products.repository.js';
import type { VariantRow, VariantsRepository } from './variants.repository.js';
import { VariantsService } from './variants.service.js';

/**
 * Variant decisions against fakes (T3.07): who may write (manager
 * yes, plain staff 403, cross-store 404, admin yes), merged-state
 * rules as field errors, duplicate name/SKU 409s, the audit split
 * (trigger owns price/mrp/is_active; API writes create and
 * non-trigger updates; DELETE writes no API row), no-op PATCH, and
 * public-vs-management visibility. The e2e suite proves the same
 * against real PostgreSQL, including the trigger row itself.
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
const VARIANT_ID = '99999999-9999-4999-8999-999999999999';

function storeRow(overrides: Partial<ProductStoreRow> = {}): ProductStoreRow {
  return { id: STORE_ID, owner_id: OWNER.id, status: 'approved', staff_role: null, ...overrides };
}

function productRow(overrides: Partial<ProductRow> = {}): ProductRow {
  return {
    id: PRODUCT_ID,
    store_id: STORE_ID,
    category_id: null,
    name_en: 'Tomato',
    name_ne: 'गोलभेडा',
    description_en: null,
    description_ne: null,
    search_keywords: null,
    image_url: null,
    extra_images: [],
    base_unit: 'kg',
    is_organic: false,
    origin: null,
    is_perishable: true,
    shelf_life_days: null,
    storage_note_en: null,
    storage_note_ne: null,
    is_returnable: false,
    is_refundable: true,
    return_window_hours: 24,
    return_policy_note_en: null,
    return_policy_note_ne: null,
    is_active: true,
    sort_order: 1,
    attributes: {},
    in_stock: false,
    min_variant_price: null,
    created_at: new Date('2026-12-14T00:00:00Z'),
    updated_at: new Date('2026-12-14T00:00:00Z'),
    ...overrides,
  };
}

function variantRow(overrides: Partial<VariantRow> = {}): VariantRow {
  return {
    id: VARIANT_ID,
    product_id: PRODUCT_ID,
    name_en: '500 g pack',
    name_ne: '५०० ग्राम प्याक',
    unit: 'pack',
    base_qty: '0.500',
    price: '55.00',
    mrp: '60.00',
    allow_fractional: false,
    min_order_qty: '1.000',
    qty_step: '1.000',
    max_order_qty: '10.000',
    sku: 'TOM-500G',
    barcode: null,
    weight_grams: 500,
    is_active: true,
    created_at: new Date('2026-12-14T00:00:00Z'),
    updated_at: new Date('2026-12-14T00:00:00Z'),
    ...overrides,
  };
}

interface Fakes {
  service: VariantsService;
  insert: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  auditRecord: ReturnType<typeof vi.fn>;
  list: ReturnType<typeof vi.fn>;
}

function build(
  options: {
    store?: ProductStoreRow | null;
    product?: ProductRow | null;
    current?: VariantRow | null;
    nameTaken?: boolean;
    skuTaken?: boolean;
  } = {},
): Fakes {
  const stubClient = { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as TxClient;
  const db = {
    withTx: async <T>(_actor: string | null, fn: (client: TxClient) => Promise<T>): Promise<T> =>
      fn(stubClient),
  } as unknown as DbService;

  const store = options.store === undefined ? storeRow() : options.store;
  const product = options.product === undefined ? productRow() : options.product;
  const current = options.current === undefined ? variantRow() : options.current;

  const products = {
    findStore: vi.fn(async () => store),
    lockStore: vi.fn(async () => store),
    findById: vi.fn(async () => product),
    lockById: vi.fn(async () => product),
  } as unknown as ProductsRepository;

  const insert = vi.fn(async (_c: TxClient, _p: string, fields: Record<string, unknown>) =>
    variantRow({
      name_en: fields.nameEn as string,
      price: fields.price as string,
      sku: (fields.sku as string | null) ?? null,
    }),
  );
  const update = vi.fn(
    async (_c: TxClient, _p: string, _v: string, fields: Record<string, unknown>) =>
      variantRow({
        ...(current ?? variantRow()),
        ...(fields.nameEn !== undefined ? { name_en: fields.nameEn as string } : {}),
        ...(fields.price !== undefined ? { price: fields.price as string } : {}),
        ...(fields.isActive !== undefined ? { is_active: fields.isActive as boolean } : {}),
      }),
  );
  const list = vi.fn(async () => (current === null ? [] : [current]));
  const repo = {
    list,
    findById: vi.fn(async () => current),
    lockById: vi.fn(async () => current),
    nameOrSkuTaken: vi.fn(async () => ({
      nameTaken: options.nameTaken ?? false,
      skuTaken: options.skuTaken ?? false,
    })),
    insert,
    update,
  } as unknown as VariantsRepository;

  const auditRecord = vi.fn(async () => true);
  const audit = { record: auditRecord } as unknown as AuditService;

  return {
    service: new VariantsService(db, products, repo, audit),
    insert,
    update,
    auditRecord,
    list,
  };
}

async function expectCode(promise: Promise<unknown>, code: string): Promise<AppError> {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
  return error as AppError;
}

const CREATE = {
  nameEn: '500 g pack',
  nameNe: '५०० ग्राम प्याक',
  unit: 'pack' as const,
  baseQty: '0.500',
  price: '55.00',
};

describe('VariantsService.create', () => {
  it('owner creates: decimal strings out, audit variant.create', async () => {
    const { service, auditRecord } = build();
    const created = await service.create(OWNER, STORE_ID, PRODUCT_ID, CREATE);
    expect(created.price).toBe('55.00');
    expect(created.baseQty).toBe('0.500');
    expect(auditRecord).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'variant.create', entityType: 'variant' }),
    );
  });

  it('manager and admin write; plain staff 403; cross-store 404', async () => {
    const manager = build({ store: storeRow({ staff_role: 'manager' }) });
    await expect(
      manager.service.create(MANAGER, STORE_ID, PRODUCT_ID, CREATE),
    ).resolves.toBeDefined();
    const admin = build();
    await expect(admin.service.create(ADMIN, STORE_ID, PRODUCT_ID, CREATE)).resolves.toBeDefined();

    const staff = build({ store: storeRow({ staff_role: 'staff' }) });
    await expectCode(staff.service.create(STAFF, STORE_ID, PRODUCT_ID, CREATE), 'FORBIDDEN');
    expect(staff.insert).not.toHaveBeenCalled();

    const cross = build();
    await expectCode(cross.service.create(OTHER_OWNER, STORE_ID, PRODUCT_ID, CREATE), 'NOT_FOUND');
  });

  it('a product of another store (or deleted) is 404', async () => {
    const { service } = build({ product: null });
    await expectCode(service.create(OWNER, STORE_ID, PRODUCT_ID, CREATE), 'NOT_FOUND');
  });

  it('mrp below price and fractional whole-only are 422 field errors', async () => {
    const { service, insert } = build();
    const mrp = await expectCode(
      service.create(OWNER, STORE_ID, PRODUCT_ID, { ...CREATE, mrp: '50.00' }),
      'VALIDATION_ERROR',
    );
    expect(mrp.params).toEqual({ fields: [{ field: 'mrp', rule: 'mrp_below_price' }] });

    const fractional = await expectCode(
      service.create(OWNER, STORE_ID, PRODUCT_ID, {
        ...CREATE,
        minOrderQty: '0.500',
        qtyStep: '0.500',
      }),
      'VALIDATION_ERROR',
    );
    expect(fractional.params).toEqual({
      fields: [
        { field: 'minOrderQty', rule: 'whole_only' },
        { field: 'qtyStep', rule: 'whole_only' },
      ],
    });
    expect(insert).not.toHaveBeenCalled();
  });

  it('duplicate name and duplicate SKU are distinct 409s', async () => {
    const name = build({ nameTaken: true });
    await expectCode(
      name.service.create(OWNER, STORE_ID, PRODUCT_ID, CREATE),
      'VARIANT_NAME_TAKEN',
    );
    const sku = build({ skuTaken: true });
    await expectCode(
      sku.service.create(OWNER, STORE_ID, PRODUCT_ID, { ...CREATE, sku: 'TOM-500G' }),
      'VARIANT_SKU_TAKEN',
    );
  });
});

describe('VariantsService.update', () => {
  it('price-only patch writes no API audit row (the DB trigger owns it)', async () => {
    const { service, auditRecord } = build();
    const updated = await service.update(OWNER, STORE_ID, PRODUCT_ID, VARIANT_ID, {
      price: '58.00',
    });
    expect(updated.price).toBe('58.00');
    expect(auditRecord).not.toHaveBeenCalled();
  });

  it('name-only patch writes variant.update; name+price still only the trigger row', async () => {
    const nameOnly = build();
    await nameOnly.service.update(OWNER, STORE_ID, PRODUCT_ID, VARIANT_ID, {
      nameEn: 'Half kilo pack',
    });
    expect(nameOnly.auditRecord).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'variant.update', entityType: 'variant' }),
    );

    const both = build();
    await both.service.update(OWNER, STORE_ID, PRODUCT_ID, VARIANT_ID, {
      nameEn: 'Half kilo pack',
      price: '58.00',
    });
    expect(both.auditRecord).not.toHaveBeenCalled();
  });

  it('no-op patch (same price, different spelling) writes nothing', async () => {
    const { service, update, auditRecord } = build();
    const result = await service.update(OWNER, STORE_ID, PRODUCT_ID, VARIANT_ID, {
      price: '55.0',
    });
    expect(result.price).toBe('55.00');
    expect(update).not.toHaveBeenCalled();
    expect(auditRecord).not.toHaveBeenCalled();
  });

  it('merged rules: raising price above stored mrp is 422; flipping fractional off too', async () => {
    const { service } = build();
    const error = await expectCode(
      service.update(OWNER, STORE_ID, PRODUCT_ID, VARIANT_ID, { price: '61.00' }),
      'VALIDATION_ERROR',
    );
    expect(error.params).toEqual({ fields: [{ field: 'mrp', rule: 'mrp_below_price' }] });

    const fractional = build({
      current: variantRow({
        unit: 'kg',
        base_qty: '1.000',
        allow_fractional: true,
        min_order_qty: '0.250',
        qty_step: '0.250',
      }),
    });
    const flip = await expectCode(
      fractional.service.update(OWNER, STORE_ID, PRODUCT_ID, VARIANT_ID, {
        allowFractional: false,
      }),
      'VALIDATION_ERROR',
    );
    expect(flip.params).toEqual({
      fields: [
        { field: 'minOrderQty', rule: 'whole_only' },
        { field: 'qtyStep', rule: 'whole_only' },
      ],
    });
  });
});

describe('VariantsService.remove', () => {
  it('deactivates, returns the row, writes no API audit row (trigger owns is_active)', async () => {
    const { service, update, auditRecord } = build();
    const removed = await service.remove(OWNER, STORE_ID, PRODUCT_ID, VARIANT_ID);
    expect(removed.isActive).toBe(false);
    expect(update).toHaveBeenCalledWith(expect.anything(), PRODUCT_ID, VARIANT_ID, {
      isActive: false,
    });
    expect(auditRecord).not.toHaveBeenCalled();
  });

  it('idempotent on an inactive variant; plain staff 403', async () => {
    const inactive = build({ current: variantRow({ is_active: false }) });
    const result = await inactive.service.remove(OWNER, STORE_ID, PRODUCT_ID, VARIANT_ID);
    expect(result.isActive).toBe(false);
    expect(inactive.update).not.toHaveBeenCalled();

    const staff = build({ store: storeRow({ staff_role: 'staff' }) });
    await expectCode(staff.service.remove(STAFF, STORE_ID, PRODUCT_ID, VARIANT_ID), 'FORBIDDEN');
  });
});

describe('VariantsService public reads', () => {
  it('anonymous lists active variants of an approved store', async () => {
    const { service, list } = build();
    const result = await service.list(undefined, STORE_ID, PRODUCT_ID, {});
    expect(result.items).toHaveLength(1);
    expect(list).toHaveBeenCalledWith(STORE_ID, PRODUCT_ID, false);
  });

  it('includeInactive: anonymous 401, without access 404, owner widens', async () => {
    const { service, list } = build();
    await expectCode(
      service.list(undefined, STORE_ID, PRODUCT_ID, { includeInactive: true }),
      'UNAUTHORIZED',
    );
    await expectCode(
      service.list(CUSTOMER, STORE_ID, PRODUCT_ID, { includeInactive: true }),
      'NOT_FOUND',
    );
    await service.list(OWNER, STORE_ID, PRODUCT_ID, { includeInactive: true });
    expect(list).toHaveBeenCalledWith(STORE_ID, PRODUCT_ID, true);
  });

  it('inactive product / unapproved store hide variants publicly, not from the owner', async () => {
    const inactiveProduct = build({ product: productRow({ is_active: false }) });
    await expectCode(
      inactiveProduct.service.list(undefined, STORE_ID, PRODUCT_ID, {}),
      'NOT_FOUND',
    );
    await expect(
      inactiveProduct.service.list(OWNER, STORE_ID, PRODUCT_ID, {}),
    ).resolves.toBeDefined();

    const pending = build({ store: storeRow({ status: 'pending' }) });
    await expectCode(pending.service.get(undefined, STORE_ID, PRODUCT_ID, VARIANT_ID), 'NOT_FOUND');
    await expect(
      pending.service.get(OWNER, STORE_ID, PRODUCT_ID, VARIANT_ID),
    ).resolves.toBeDefined();
  });

  it('inactive variant detail is store-access only', async () => {
    const { service } = build({ current: variantRow({ is_active: false }) });
    await expectCode(service.get(undefined, STORE_ID, PRODUCT_ID, VARIANT_ID), 'NOT_FOUND');
    await expectCode(service.get(CUSTOMER, STORE_ID, PRODUCT_ID, VARIANT_ID), 'NOT_FOUND');
    await expect(service.get(OWNER, STORE_ID, PRODUCT_ID, VARIANT_ID)).resolves.toBeDefined();
    await expect(service.get(ADMIN, STORE_ID, PRODUCT_ID, VARIANT_ID)).resolves.toBeDefined();
  });
});
