import { describe, expect, it, vi } from 'vitest';
import type { AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError } from '../../common/errors/app-error.js';
import type { DbService, TxClient } from '../../db/db.service.js';
import type { CreateStoreBody } from '../../openapi/schemas/stores.schema.js';
import type { StoragePort } from '../../storage/storage.port.js';
import type { OwnershipService } from '../ownership/ownership.service.js';
import type { UploadsService } from '../uploads/uploads.service.js';
import type { StoreRow, StoresRepository } from './stores.repository.js';
import { StoresService } from './stores.service.js';

/**
 * Store lifecycle decisions against fakes (T3.03): slug derivation and
 * collision answers, commission copying, staff read-only, slug
 * immutability, audit ownership (API row only when the DB trigger does
 * not write one) and staff provisioning branches. The e2e suite proves
 * the same rules against real PostgreSQL.
 */

const OWNER: AuthenticatedUser = {
  id: '11111111-1111-4111-8111-111111111111',
  role: 'store_owner',
  sessionId: 'family-1',
};
const STAFF: AuthenticatedUser = {
  id: '22222222-2222-4222-8222-222222222222',
  role: 'store_staff',
  sessionId: 'family-2',
};
const ADMIN: AuthenticatedUser = {
  id: '33333333-3333-4333-8333-333333333333',
  role: 'admin',
  sessionId: 'family-3',
};
const STORE_ID = '44444444-4444-4444-8444-444444444444';

function storeRow(overrides: Partial<StoreRow> = {}): StoreRow {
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
    ...overrides,
  };
}

const CREATE_BODY: CreateStoreBody = {
  nameEn: 'Fresh Pasal',
  nameNe: 'ताजा पसल',
  phone: '+9779812345678',
  addressText: 'Main Road',
  latitude: 28.687,
  longitude: 80.589,
};

interface Fakes {
  service: StoresService;
  insert: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  auditRecord: ReturnType<typeof vi.fn>;
  insertStaffUser: ReturnType<typeof vi.fn>;
  insertStaff: ReturnType<typeof vi.fn>;
}

function build(
  options: {
    takenSlugs?: string[];
    current?: StoreRow;
    updated?: StoreRow;
    openOrders?: number;
    existingUser?: { id: string; role: string; status: string; full_name: string } | null;
    staffRole?: 'manager' | 'staff' | null;
  } = {},
): Fakes {
  const stubClient = { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as TxClient;
  const db = {
    withTx: async <T>(_actor: string | null, fn: (client: TxClient) => Promise<T>): Promise<T> =>
      fn(stubClient),
  } as unknown as DbService;

  const current = options.current ?? storeRow();
  const insert = vi.fn(async (_c: TxClient, _o: string, _b: object, slug: string, rate: string) =>
    storeRow({ slug, commission_rate: rate }),
  );
  const update = vi.fn(async () => options.updated ?? current);
  const insertStaffUser = vi.fn(async () => '55555555-5555-4555-8555-555555555555');
  const insertStaff = vi.fn(async () => undefined);
  const repo = {
    slugTaken: vi.fn(async (_c: TxClient, slug: string) =>
      (options.takenSlugs ?? []).includes(slug),
    ),
    defaultCommissionRate: vi.fn(async () => '12.50'),
    insert,
    lockById: vi.fn(async () => current),
    findById: vi.fn(async () => current),
    update,
    setOpen: vi.fn(async (_c: TxClient, _id: string, _caller: string, isOpen: boolean) =>
      storeRow({ ...current, is_open: isOpen }),
    ),
    countOpenOrders: vi.fn(async () => options.openOrders ?? 0),
    softDelete: vi.fn(async () => true),
    findUserByPhone: vi.fn(async () => options.existingUser ?? null),
    insertStaffUser,
    staffRoleOf: vi.fn(async () => options.staffRole ?? null),
    insertStaff,
    findStaff: vi.fn(async (_c: TxClient, _s: string, userId: string) => ({
      user_id: userId,
      full_name: 'Staff Person',
      phone: '+9779800000009',
      role: 'staff' as const,
      user_status: 'active' as const,
      created_at: new Date('2026-01-01T00:00:00Z'),
    })),
  } as unknown as StoresRepository;

  const ownership = {
    assertStoreAccess: vi.fn(async () => undefined),
  } as unknown as OwnershipService;
  const uploads = {
    assertOwnedConfirmedUpload: vi.fn(async () => ({})),
  } as unknown as UploadsService;
  const auditRecord = vi.fn(async () => true);
  const audit = { record: auditRecord } as unknown as AuditService;
  const storage = {
    publicUrl: vi.fn((key: string) => `/api/v1/uploads/${key}`),
  } as unknown as StoragePort;

  return {
    service: new StoresService(db, repo, ownership, uploads, audit, storage),
    insert,
    update,
    auditRecord,
    insertStaffUser,
    insertStaff,
  };
}

async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toMatchObject({ code });
}

describe('StoresService.create', () => {
  it('derives the slug, suffixes past taken ones, copies the platform commission', async () => {
    const { service, insert } = build({ takenSlugs: ['fresh-pasal', 'fresh-pasal-2'] });
    const created = await service.create(OWNER, CREATE_BODY);
    expect(created.slug).toBe('fresh-pasal-3');
    expect(created.commissionRate).toBe('12.50');
    expect(created.status).toBe('pending');
    expect(created.isOpen).toBe(false);
    expect(created.myRole).toBe('owner');
    expect(insert).toHaveBeenCalledWith(
      expect.anything(),
      OWNER.id,
      CREATE_BODY,
      'fresh-pasal-3',
      '12.50',
    );
  });

  it('answers SLUG_TAKEN for an explicit taken slug, without inserting', async () => {
    const { service, insert } = build({ takenSlugs: ['my-pasal'] });
    await expectCode(service.create(OWNER, { ...CREATE_BODY, slug: 'my-pasal' }), 'SLUG_TAKEN');
    expect(insert).not.toHaveBeenCalled();
  });

  it('refuses a reserved explicit slug with a validation error', async () => {
    const { service } = build();
    const error = await service.create(OWNER, { ...CREATE_BODY, slug: 'mine' }).catch((e) => e);
    expect(error).toBeInstanceOf(AppError);
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.params).toEqual({ fields: [{ field: 'slug', rule: 'slug_reserved' }] });
  });

  it('refuses non-owners', async () => {
    const { service } = build();
    await expectCode(service.create(STAFF, CREATE_BODY), 'FORBIDDEN');
    await expectCode(service.create(ADMIN, CREATE_BODY), 'FORBIDDEN');
  });
});

describe('StoresService.update', () => {
  it('staff are read-only: 403', async () => {
    const { service } = build({ current: storeRow({ staff_role: 'manager' }) });
    await expectCode(service.update(STAFF, STORE_ID, { nameEn: 'New' }), 'FORBIDDEN');
  });

  it('an owner may not set commission; an admin may', async () => {
    const { service } = build();
    await expectCode(service.update(OWNER, STORE_ID, { commissionRate: '5.00' }), 'FORBIDDEN');
    const admin = build({
      updated: storeRow({ commission_rate: '5.00' }),
    });
    const result = await admin.service.update(ADMIN, STORE_ID, { commissionRate: '5.00' });
    expect(result.commissionRate).toBe('5.00');
    expect(result.myRole).toBe('admin');
    // Commission is a trigger-watched column: the DB writes the audit
    // row, the API must not duplicate it.
    expect(admin.auditRecord).not.toHaveBeenCalled();
  });

  it('writes store.update audit for a profile-only patch, naming fields not values', async () => {
    const { service, auditRecord } = build({
      updated: storeRow({ name_en: 'Renamed Pasal' }),
    });
    await service.update(OWNER, STORE_ID, { nameEn: 'Renamed Pasal' });
    expect(auditRecord).toHaveBeenCalledTimes(1);
    const event = auditRecord.mock.calls[0]?.[1] as { action: string; data: unknown };
    expect(event.action).toBe('store.update');
    expect(event.data).toEqual({ fields: ['nameEn'] });
  });

  it('slug is immutable once approved, except for admins', async () => {
    const approved = storeRow({ status: 'approved', is_open: true });
    const { service } = build({ current: approved });
    const error = await service.update(OWNER, STORE_ID, { slug: 'new-slug' }).catch((e) => e);
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.params).toEqual({ fields: [{ field: 'slug', rule: 'slug_immutable' }] });

    const admin = build({
      current: approved,
      updated: storeRow({ ...approved, slug: 'new-slug' }),
    });
    await expect(
      admin.service.update(ADMIN, STORE_ID, { slug: 'new-slug' }),
    ).resolves.toMatchObject({
      slug: 'new-slug',
    });
  });
});

describe('StoresService.setOpen / remove', () => {
  it('a pending store cannot open: STORE_NOT_APPROVED', async () => {
    const { service } = build();
    await expectCode(service.setOpen(OWNER, STORE_ID, true), 'STORE_NOT_APPROVED');
  });

  it('staff may close an approved open store', async () => {
    const { service } = build({
      current: storeRow({ status: 'approved', is_open: true, staff_role: 'staff' }),
    });
    const closed = await service.setOpen(STAFF, STORE_ID, false);
    expect(closed.isOpen).toBe(false);
    expect(closed.myRole).toBe('staff');
  });

  it('delete is blocked by open orders', async () => {
    const { service } = build({ openOrders: 2 });
    await expectCode(service.remove(OWNER, STORE_ID), 'STORE_HAS_OPEN_ORDERS');
  });
});

describe('StoresService.addStaff', () => {
  const body = { phone: '+9779800000009', fullName: 'Staff Person', role: 'staff' as const };

  it('creates a passwordless staff account for a new phone and audits without the phone', async () => {
    const { service, insertStaffUser, insertStaff, auditRecord } = build();
    const result = await service.addStaff(OWNER, STORE_ID, body);
    expect(result.userCreated).toBe(true);
    expect(insertStaffUser).toHaveBeenCalledWith(expect.anything(), body.phone, body.fullName);
    expect(insertStaff).toHaveBeenCalled();
    const event = auditRecord.mock.calls[0]?.[1] as { action: string; data: unknown };
    expect(event.action).toBe('store.staff_add');
    expect(JSON.stringify(event.data)).not.toContain(body.phone);
  });

  it('reuses an existing store_staff account', async () => {
    const { service, insertStaffUser } = build({
      existingUser: {
        id: '66666666-6666-4666-8666-666666666666',
        role: 'store_staff',
        status: 'active',
        full_name: 'Existing Name',
      },
    });
    const result = await service.addStaff(OWNER, STORE_ID, body);
    expect(result.userCreated).toBe(false);
    expect(result.userId).toBe('66666666-6666-4666-8666-666666666666');
    expect(insertStaffUser).not.toHaveBeenCalled();
  });

  it('refuses a phone held by another role', async () => {
    const { service } = build({
      existingUser: {
        id: '66666666-6666-4666-8666-666666666666',
        role: 'customer',
        status: 'active',
        full_name: 'Customer',
      },
    });
    await expectCode(service.addStaff(OWNER, STORE_ID, body), 'ROLE_MISMATCH');
  });

  it('refuses someone already staffing this store', async () => {
    const { service } = build({
      existingUser: {
        id: '66666666-6666-4666-8666-666666666666',
        role: 'store_staff',
        status: 'active',
        full_name: 'Existing Name',
      },
      staffRole: 'staff',
    });
    await expectCode(service.addStaff(OWNER, STORE_ID, body), 'STORE_STAFF_EXISTS');
  });
});
