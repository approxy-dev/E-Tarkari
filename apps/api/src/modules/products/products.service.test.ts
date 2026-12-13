import { describe, expect, it, vi } from 'vitest';
import type { AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError, Errors } from '../../common/errors/app-error.js';
import type { DbService, TxClient } from '../../db/db.service.js';
import type { StoragePort } from '../../storage/storage.port.js';
import type { UploadsService } from '../uploads/uploads.service.js';
import type { ProductRow, ProductsRepository, ProductStoreRow } from './products.repository.js';
import type { VariantRow, VariantsRepository } from './variants.repository.js';
import { ProductsService } from './products.service.js';

/**
 * Product decisions against fakes (T3.06): who may write (manager
 * yes, plain staff 403, cross-store 404, admin yes), duplicate-name
 * 409, category assignability, the claim-window merged check, image
 * remapping, and the public-vs-management visibility of list/detail.
 * The e2e suite proves the same rules against real PostgreSQL.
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
const CATEGORY_ID = '99999999-9999-4999-8999-999999999999';

function storeRow(overrides: Partial<ProductStoreRow> = {}): ProductStoreRow {
  return {
    id: STORE_ID,
    owner_id: OWNER.id,
    status: 'approved',
    staff_role: null,
    ...overrides,
  };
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
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    product_id: PRODUCT_ID,
    name_en: 'Per kg',
    name_ne: 'प्रति केजी',
    unit: 'kg',
    base_qty: '1.000',
    price: '100.00',
    mrp: null,
    allow_fractional: true,
    min_order_qty: '0.250',
    qty_step: '0.250',
    max_order_qty: '10.000',
    sku: null,
    barcode: null,
    weight_grams: null,
    is_active: true,
    created_at: new Date('2026-12-14T00:00:00Z'),
    updated_at: new Date('2026-12-14T00:00:00Z'),
    ...overrides,
  };
}

interface Fakes {
  service: ProductsService;
  insert: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  softDelete: ReturnType<typeof vi.fn>;
  auditRecord: ReturnType<typeof vi.fn>;
  list: ReturnType<typeof vi.fn>;
  variantList: ReturnType<typeof vi.fn>;
}

function build(
  options: {
    store?: ProductStoreRow | null;
    current?: ProductRow | null;
    nameTaken?: boolean;
    categoryState?: 'ok' | 'missing' | 'inactive';
    imageRejected?: boolean;
    variants?: VariantRow[];
  } = {},
): Fakes {
  const stubClient = { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as TxClient;
  const db = {
    withTx: async <T>(_actor: string | null, fn: (client: TxClient) => Promise<T>): Promise<T> =>
      fn(stubClient),
  } as unknown as DbService;

  const store = options.store === undefined ? storeRow() : options.store;
  const current = options.current === undefined ? productRow() : options.current;
  const insert = vi.fn(async (_c: TxClient, _s: string, fields: Record<string, unknown>) =>
    productRow({
      name_en: fields.nameEn as string,
      sort_order: fields.sortOrder as number,
      category_id: (fields.categoryId as string | null) ?? null,
    }),
  );
  const update = vi.fn(
    async (_c: TxClient, _s: string, _p: string, fields: Record<string, unknown>) =>
      productRow({
        ...(current ?? productRow()),
        ...(fields.nameEn !== undefined ? { name_en: fields.nameEn as string } : {}),
        ...(fields.isActive !== undefined ? { is_active: fields.isActive as boolean } : {}),
        ...(fields.categoryId !== undefined
          ? { category_id: fields.categoryId as string | null }
          : {}),
      }),
  );
  const softDelete = vi.fn(async () => true);
  const list = vi.fn(async () => (current === null ? [] : [current]));
  const repo = {
    findStore: vi.fn(async () => store),
    lockStore: vi.fn(async () => store),
    list,
    findById: vi.fn(async () => current),
    lockById: vi.fn(async () => current),
    nameTaken: vi.fn(async () => options.nameTaken ?? false),
    categoryState: vi.fn(async () => options.categoryState ?? 'ok'),
    nextSortOrder: vi.fn(async () => 7),
    insert,
    update,
    softDelete,
  } as unknown as ProductsRepository;

  const uploads = {
    assertOwnedConfirmedUpload: vi.fn(async () => {
      if (options.imageRejected) {
        throw Errors.validation([{ field: 'fileKey', rule: 'not_owned_confirmed_upload' }]);
      }
      return {};
    }),
  } as unknown as UploadsService;
  const auditRecord = vi.fn(async () => true);
  const audit = { record: auditRecord } as unknown as AuditService;
  const storage = {
    publicUrl: vi.fn((key: string) => `/api/v1/uploads/${key}`),
  } as unknown as StoragePort;

  const variantList = vi.fn(async () => options.variants ?? []);
  const variants = { list: variantList } as unknown as VariantsRepository;

  return {
    service: new ProductsService(db, repo, variants, uploads, audit, storage),
    insert,
    update,
    softDelete,
    auditRecord,
    list,
    variantList,
  };
}

async function expectCode(promise: Promise<unknown>, code: string): Promise<AppError> {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
  return error as AppError;
}

const CREATE = { nameEn: 'Tomato', nameNe: 'गोलभेडा', baseUnit: 'kg' as const };

describe('ProductsService.create', () => {
  it('owner creates: sortOrder appends, audit product.create, inStock false', async () => {
    const { service, insert, auditRecord } = build();
    const created = await service.create(OWNER, STORE_ID, CREATE);
    expect(created.sortOrder).toBe(7);
    expect(created.inStock).toBe(false);
    expect(insert).toHaveBeenCalledOnce();
    expect(auditRecord).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'product.create', entityType: 'product' }),
    );
  });

  it('manager and admin may write; plain staff 403; cross-store owner 404; customer 403', async () => {
    const manager = build({ store: storeRow({ staff_role: 'manager' }) });
    await expect(manager.service.create(MANAGER, STORE_ID, CREATE)).resolves.toBeDefined();

    const admin = build();
    await expect(admin.service.create(ADMIN, STORE_ID, CREATE)).resolves.toBeDefined();

    const staff = build({ store: storeRow({ staff_role: 'staff' }) });
    await expectCode(staff.service.create(STAFF, STORE_ID, CREATE), 'FORBIDDEN');
    expect(staff.insert).not.toHaveBeenCalled();

    const cross = build();
    await expectCode(cross.service.create(OTHER_OWNER, STORE_ID, CREATE), 'NOT_FOUND');

    const customer = build();
    await expectCode(customer.service.create(CUSTOMER, STORE_ID, CREATE), 'FORBIDDEN');

    const missing = build({ store: null });
    await expectCode(missing.service.create(ADMIN, STORE_ID, CREATE), 'NOT_FOUND');
  });

  it('duplicate name in the store is 409 PRODUCT_NAME_TAKEN without inserting', async () => {
    const { service, insert } = build({ nameTaken: true });
    const error = await expectCode(service.create(OWNER, STORE_ID, CREATE), 'PRODUCT_NAME_TAKEN');
    expect(error.statusCode).toBe(409);
    expect(insert).not.toHaveBeenCalled();
  });

  it('missing/inactive category is a field 422', async () => {
    for (const [state, rule] of [
      ['missing', 'category_not_found'],
      ['inactive', 'category_inactive'],
    ] as const) {
      const { service, insert } = build({ categoryState: state });
      const error = await expectCode(
        service.create(OWNER, STORE_ID, { ...CREATE, categoryId: CATEGORY_ID }),
        'VALIDATION_ERROR',
      );
      expect(error.params).toEqual({ fields: [{ field: 'categoryId', rule }] });
      expect(insert).not.toHaveBeenCalled();
    }
  });

  it('a claimable product needs a positive return window', async () => {
    const { service } = build();
    const error = await expectCode(
      service.create(OWNER, STORE_ID, { ...CREATE, returnWindowHours: 0 }),
      'VALIDATION_ERROR',
    );
    expect(error.params).toEqual({
      fields: [{ field: 'returnWindowHours', rule: 'claim_window_required' }],
    });
    // Neither returnable nor refundable: a zero window is coherent.
    await expect(
      service.create(OWNER, STORE_ID, {
        ...CREATE,
        isReturnable: false,
        isRefundable: false,
        returnWindowHours: 0,
      }),
    ).resolves.toBeDefined();
  });

  it('a foreign image is remapped to the sent field', async () => {
    const { service } = build({ imageRejected: true });
    const error = await expectCode(
      service.create(OWNER, STORE_ID, { ...CREATE, imageFileKey: 'product_image/x.png' }),
      'VALIDATION_ERROR',
    );
    expect(error.params).toEqual({
      fields: [{ field: 'imageFileKey', rule: 'not_owned_confirmed_upload' }],
    });
    const extra = await expectCode(
      service.create(OWNER, STORE_ID, {
        ...CREATE,
        extraImageFileKeys: ['product_image/x.png'],
      }),
      'VALIDATION_ERROR',
    );
    expect(extra.params).toEqual({
      fields: [{ field: 'extraImageFileKeys', rule: 'not_owned_confirmed_upload' }],
    });
  });
});

describe('ProductsService.update/remove', () => {
  it('toggles isActive and audits only an actual change', async () => {
    const { service, auditRecord } = build();
    const updated = await service.update(OWNER, STORE_ID, PRODUCT_ID, { isActive: false });
    expect(updated.isActive).toBe(false);
    expect(auditRecord).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'product.update' }),
    );

    const noop = build();
    await noop.service.update(OWNER, STORE_ID, PRODUCT_ID, { isActive: true });
    expect(noop.auditRecord).not.toHaveBeenCalled();
  });

  it('keeping a since-deactivated category is fine; changing to one is 422', async () => {
    const current = productRow({ category_id: CATEGORY_ID });
    const keep = build({ current, categoryState: 'inactive' });
    await expect(
      keep.service.update(OWNER, STORE_ID, PRODUCT_ID, { nameEn: 'Tomato Desi' }),
    ).resolves.toBeDefined();
    await expect(
      keep.service.update(OWNER, STORE_ID, PRODUCT_ID, { categoryId: CATEGORY_ID }),
    ).resolves.toBeDefined();

    const change = build({ categoryState: 'inactive' });
    await expectCode(
      change.service.update(OWNER, STORE_ID, PRODUCT_ID, { categoryId: CATEGORY_ID }),
      'VALIDATION_ERROR',
    );
  });

  it('merged claim window: flipping refundable on over a zero window is 422', async () => {
    const current = productRow({
      is_returnable: false,
      is_refundable: false,
      return_window_hours: 0,
    });
    const { service } = build({ current });
    await expectCode(
      service.update(OWNER, STORE_ID, PRODUCT_ID, { isRefundable: true }),
      'VALIDATION_ERROR',
    );
  });

  it('extras repeating the stored main image are duplicate_image', async () => {
    const current = productRow({ image_url: 'product_image/main.png' });
    const { service } = build({ current });
    const error = await expectCode(
      service.update(OWNER, STORE_ID, PRODUCT_ID, {
        extraImageFileKeys: ['product_image/main.png'],
      }),
      'VALIDATION_ERROR',
    );
    expect(error.params).toEqual({
      fields: [{ field: 'extraImageFileKeys', rule: 'duplicate_image' }],
    });
  });

  it('plain staff cannot delete (403); manager can; audit product.delete', async () => {
    const staff = build({ store: storeRow({ staff_role: 'staff' }) });
    await expectCode(staff.service.remove(STAFF, STORE_ID, PRODUCT_ID), 'FORBIDDEN');
    expect(staff.softDelete).not.toHaveBeenCalled();

    const manager = build({ store: storeRow({ staff_role: 'manager' }) });
    await manager.service.remove(MANAGER, STORE_ID, PRODUCT_ID);
    expect(manager.softDelete).toHaveBeenCalledOnce();
    expect(manager.auditRecord).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'product.delete', entityType: 'product' }),
    );
  });

  it('a product of another store is 404 on patch and delete', async () => {
    const { service } = build({ current: null });
    await expectCode(service.update(OWNER, STORE_ID, PRODUCT_ID, { isActive: false }), 'NOT_FOUND');
    await expectCode(service.remove(OWNER, STORE_ID, PRODUCT_ID), 'NOT_FOUND');
  });
});

describe('ProductsService public reads', () => {
  it('anonymous lists an approved store active-only', async () => {
    const { service, list } = build();
    const page = await service.list(undefined, STORE_ID, {});
    expect(page.items).toHaveLength(1);
    expect(list).toHaveBeenCalledWith(
      STORE_ID,
      expect.objectContaining({ includeInactive: false }),
    );
  });

  it('anonymous includeInactive is 401; signed-in without access 404; owner widens', async () => {
    const { service } = build();
    await expectCode(service.list(undefined, STORE_ID, { includeInactive: true }), 'UNAUTHORIZED');
    await expectCode(service.list(CUSTOMER, STORE_ID, { includeInactive: true }), 'NOT_FOUND');
    await expectCode(service.list(OTHER_OWNER, STORE_ID, { includeInactive: true }), 'NOT_FOUND');
    const page = await service.list(OWNER, STORE_ID, { includeInactive: true });
    expect(page.items).toHaveLength(1);
  });

  it('an unapproved store is 404 publicly but listable by its owner', async () => {
    const pending = build({ store: storeRow({ status: 'pending' }) });
    await expectCode(pending.service.list(undefined, STORE_ID, {}), 'NOT_FOUND');
    await expectCode(pending.service.list(CUSTOMER, STORE_ID, {}), 'NOT_FOUND');
    await expect(pending.service.list(OWNER, STORE_ID, {})).resolves.toBeDefined();
    await expect(
      pending.service.list(ADMIN, STORE_ID, { includeInactive: true }),
    ).resolves.toBeDefined();
  });

  it('detail: active+approved is public; inactive is store-access only', async () => {
    const active = build();
    await expect(active.service.get(undefined, STORE_ID, PRODUCT_ID)).resolves.toBeDefined();

    const inactive = build({ current: productRow({ is_active: false }) });
    await expectCode(inactive.service.get(undefined, STORE_ID, PRODUCT_ID), 'NOT_FOUND');
    await expectCode(inactive.service.get(CUSTOMER, STORE_ID, PRODUCT_ID), 'NOT_FOUND');
    await expect(inactive.service.get(OWNER, STORE_ID, PRODUCT_ID)).resolves.toBeDefined();
    await expect(inactive.service.get(ADMIN, STORE_ID, PRODUCT_ID)).resolves.toBeDefined();

    const staffView = build({
      store: storeRow({ staff_role: 'staff' }),
      current: productRow({ is_active: false }),
    });
    await expect(staffView.service.get(STAFF, STORE_ID, PRODUCT_ID)).resolves.toBeDefined();
  });

  it('detail: active product of a pending store is not public', async () => {
    const pending = build({ store: storeRow({ status: 'pending' }) });
    await expectCode(pending.service.get(undefined, STORE_ID, PRODUCT_ID), 'NOT_FOUND');
    await expect(pending.service.get(OWNER, STORE_ID, PRODUCT_ID)).resolves.toBeDefined();
  });
  it('detail embeds variants (active publicly, all for store access); min price rides along', async () => {
    const activeVariant = variantRow();
    const inactiveVariant = variantRow({
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      name_en: '500 g pack',
      is_active: false,
    });
    const { service, variantList } = build({
      current: productRow({ min_variant_price: '55.00' }),
      variants: [activeVariant],
    });
    const publicDetail = await service.get(undefined, STORE_ID, PRODUCT_ID);
    expect(publicDetail.minVariantPrice).toBe('55.00');
    expect(publicDetail.variants.map((v) => v.id)).toEqual([activeVariant.id]);
    expect(publicDetail.variants[0]?.price).toBe('100.00');
    expect(variantList).toHaveBeenCalledWith(STORE_ID, PRODUCT_ID, false);

    const ownerView = build({ variants: [activeVariant, inactiveVariant] });
    const ownerDetail = await ownerView.service.get(OWNER, STORE_ID, PRODUCT_ID);
    expect(ownerDetail.variants).toHaveLength(2);
    expect(ownerView.variantList).toHaveBeenCalledWith(STORE_ID, PRODUCT_ID, true);
  });
});
