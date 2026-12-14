import { describe, expect, it, vi } from 'vitest';
import { mockNotifications } from '../../common/notifications/notification-mock.js';
import type { AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError } from '../../common/errors/app-error.js';
import type { DbService, TxClient } from '../../db/db.service.js';
import type { CreateOfferBody } from '../../openapi/schemas/offers.schema.js';
import type {
  OfferCrudRow,
  OfferStoreRow,
  OffersCrudRepository,
} from './offers-crud.repository.js';
import { OffersService } from './offers.service.js';

/**
 * Offers decisions against fakes (T4.06): pending-on-create for
 * store offers whoever creates them, manager-created offers
 * recording the owner, auto-approved platform offers, material
 * edits re-pending, the decision state machine, and audit rows
 * only where the DB trigger cannot capture the change. The e2e
 * suite proves the same against real PostgreSQL.
 */

const ADMIN: AuthenticatedUser = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  role: 'admin',
  sessionId: 'family-1',
};
const OWNER: AuthenticatedUser = {
  ...ADMIN,
  id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  role: 'store_owner',
};
const MANAGER: AuthenticatedUser = {
  ...ADMIN,
  id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  role: 'store_staff',
};
const STAFF: AuthenticatedUser = {
  ...ADMIN,
  id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  role: 'store_staff',
};
const CUSTOMER: AuthenticatedUser = {
  ...ADMIN,
  id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
  role: 'customer',
};
const STORE_ID = '44444444-4444-4444-8444-444444444444';
const OFFER_ID = '55555555-5555-4555-8555-555555555555';
const PRODUCT_ID = '66666666-6666-4666-8666-666666666666';
const OTHER_STORE = '77777777-7777-4777-8777-777777777777';

const BODY: CreateOfferBody = {
  code: 'fest50',
  titleEn: 'Festival sale',
  titleNe: 'चाडपर्व छुट',
  discountType: 'percentage',
  discountValue: '10.00',
  startsAt: '2026-12-20T00:00:00.000Z',
  endsAt: '2026-12-27T00:00:00.000Z',
};

function storeRow(overrides: Partial<OfferStoreRow> = {}): OfferStoreRow {
  return { id: STORE_ID, owner_id: OWNER.id, status: 'approved', staff_role: null, ...overrides };
}

function offerRow(overrides: Partial<OfferCrudRow> = {}): OfferCrudRow {
  return {
    id: OFFER_ID,
    scope: 'store',
    store_id: STORE_ID,
    created_by: OWNER.id,
    funded_by: 'store',
    code: 'FEST50',
    title_en: 'Festival sale',
    title_ne: 'चाडपर्व छुट',
    description_en: null,
    description_ne: null,
    discount_type: 'percentage',
    discount_value: '10.00',
    max_discount_amount: null,
    min_order_amount: '0.00',
    applies_to: 'all_products',
    targets: [],
    starts_at: new Date(BODY.startsAt),
    ends_at: new Date(BODY.endsAt),
    usage_limit_total: null,
    usage_limit_per_user: 1,
    used_count: 0,
    first_order_only: false,
    approval: 'approved',
    approved_by: ADMIN.id,
    is_active: true,
    created_at: new Date('2026-12-14T00:00:00.000Z'),
    updated_at: new Date('2026-12-14T00:00:00.000Z'),
    created_at_cursor: '2026-12-14T00:00:00.000000Z',
    ends_at_cursor: '2026-12-27T00:00:00.000000Z',
    ...overrides,
  };
}

interface Fakes {
  service: OffersService;
  insert: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  setApproval: ReturnType<typeof vi.fn>;
  setActive: ReturnType<typeof vi.fn>;
  auditRecord: ReturnType<typeof vi.fn>;
}

function build(
  options: {
    store?: OfferStoreRow | null;
    offer?: OfferCrudRow | null;
    codeTaken?: boolean;
    productStore?: string;
  } = {},
): Fakes {
  const stubClient = { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as TxClient;
  const db = {
    withTx: async <T>(_actor: string | null, fn: (client: TxClient) => Promise<T>): Promise<T> =>
      fn(stubClient),
  } as unknown as DbService;

  const insert = vi.fn(async (_client: TxClient, fields: Record<string, unknown>) =>
    offerRow({
      scope: fields.scope as OfferCrudRow['scope'],
      store_id: fields.storeId as string | null,
      created_by: fields.createdBy as string,
      funded_by: fields.fundedBy as OfferCrudRow['funded_by'],
      code: fields.code as string | null,
      approval: fields.approval as OfferCrudRow['approval'],
      approved_by: fields.approvedBy as string | null,
      usage_limit_per_user: fields.usageLimitPerUser as number | null,
    }),
  );
  const update = vi.fn(async (_client: TxClient, _id: string, fields: Record<string, unknown>) =>
    offerRow({
      ...(options.offer ?? {}),
      approval: fields.approval as OfferCrudRow['approval'],
      approved_by: fields.approvedBy as string | null,
      title_en: fields.titleEn as string,
      discount_value: fields.discountValue as string,
      is_active: fields.isActive as boolean,
      targets: fields.targets as OfferCrudRow['targets'],
    }),
  );
  const setApproval = vi.fn(
    async (_client: TxClient, _id: string, approval: string, approvedBy: string | null) =>
      offerRow({
        ...(options.offer ?? {}),
        approval: approval as OfferCrudRow['approval'],
        approved_by: approvedBy,
      }),
  );
  const setActive = vi.fn(async () => offerRow({ ...(options.offer ?? {}), is_active: false }));
  const repo = {
    findStore: async () => (options.store === undefined ? storeRow() : options.store),
    lockStore: async () => (options.store === undefined ? storeRow() : options.store),
    findById: async () => (options.offer === undefined ? offerRow() : options.offer),
    lockById: async () => (options.offer === undefined ? offerRow() : options.offer),
    codeTaken: async () => options.codeTaken ?? false,
    productTargetStates: async () =>
      new Map([
        [PRODUCT_ID, { id: PRODUCT_ID, storeId: options.productStore ?? STORE_ID, deleted: false }],
      ]),
    existingCategoryIds: async () => new Set<string>(),
    insert,
    update,
    setApproval,
    setActive,
    listPublic: async () => [],
    listForStore: async () => [],
    listAdmin: async () => [],
  } as unknown as OffersCrudRepository;

  const auditRecord = vi.fn(async () => true);
  const audit = { record: auditRecord } as unknown as AuditService;
  return {
    service: new OffersService(db, repo, audit, mockNotifications().service),
    insert,
    update,
    setApproval,
    setActive,
    auditRecord,
  };
}

async function expectCode(promise: Promise<unknown>, code: string): Promise<AppError> {
  const error = await promise.catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
  return error as AppError;
}

describe('store offer creation', () => {
  it('owner create starts pending, code upper-cased, per-user default 1', async () => {
    const { service, insert } = build();
    const created = await service.createForStore(OWNER, STORE_ID, BODY);
    expect(created.approval).toBe('pending');
    expect(created.code).toBe('FEST50');
    expect(created.usageLimitPerUser).toBe(1);
    expect(insert.mock.calls[0]?.[1]).toMatchObject({ createdBy: OWNER.id, fundedBy: 'store' });
  });

  it('manager create records the owner as creator; plain staff 403; cross-store 404', async () => {
    const manager = build({ store: storeRow({ staff_role: 'manager' }) });
    const created = await manager.service.createForStore(MANAGER, STORE_ID, BODY);
    expect(created.createdBy).toBe(OWNER.id);
    expect(created.approval).toBe('pending');

    const staff = build({ store: storeRow({ staff_role: 'staff' }) });
    await expectCode(staff.service.createForStore(STAFF, STORE_ID, BODY), 'FORBIDDEN');

    const foreign = build({ store: storeRow({ owner_id: OTHER_STORE }) });
    await expectCode(foreign.service.createForStore(OWNER, STORE_ID, BODY), 'NOT_FOUND');
    await expectCode(build().service.createForStore(CUSTOMER, STORE_ID, BODY), 'FORBIDDEN');
  });

  it('admin creating a store offer also starts pending', async () => {
    const { service } = build();
    const created = await service.createForStore(ADMIN, STORE_ID, BODY);
    expect(created.approval).toBe('pending');
    expect(created.createdBy).toBe(OWNER.id);
  });

  it('duplicate code is 409; cross-store target and platform funding are 422', async () => {
    await expectCode(
      build({ codeTaken: true }).service.createForStore(OWNER, STORE_ID, BODY),
      'COUPON_CODE_TAKEN',
    );
    const cross = build({ productStore: OTHER_STORE });
    const error = await expectCode(
      cross.service.createForStore(OWNER, STORE_ID, {
        ...BODY,
        targets: [{ type: 'product', id: PRODUCT_ID }],
      }),
      'VALIDATION_ERROR',
    );
    expect(JSON.stringify(error.params)).toContain('target_product_not_in_store');
    await expectCode(
      build().service.createForStore(OWNER, STORE_ID, { ...BODY, fundedBy: 'platform' }),
      'VALIDATION_ERROR',
    );
  });
});

describe('platform offers and decisions', () => {
  it('admin platform create starts approved, platform-funded', async () => {
    const { service } = build();
    const created = await service.createPlatform(ADMIN, BODY);
    expect(created).toMatchObject({
      scope: 'platform',
      storeId: null,
      approval: 'approved',
      approvedBy: ADMIN.id,
      fundedBy: 'platform',
    });
    await expectCode(service.createPlatform(OWNER, BODY), 'FORBIDDEN');
  });

  it('approve/reject transitions and conflicts, with decision audit', async () => {
    const pending = build({ offer: offerRow({ approval: 'pending', approved_by: null }) });
    const approved = await pending.service.approve(ADMIN, OFFER_ID, { reason: 'looks fine' });
    expect(approved.approval).toBe('approved');
    expect(pending.auditRecord.mock.calls[0]?.[1]).toMatchObject({
      action: 'offer.approve',
      data: { reason: 'looks fine', fromStatus: 'pending', toStatus: 'approved' },
    });

    const already = build({ offer: offerRow({ approval: 'approved' }) });
    await expectCode(already.service.approve(ADMIN, OFFER_ID, {}), 'OFFER_STATUS_CONFLICT');
    const rejected = await already.service.reject(ADMIN, OFFER_ID, {});
    expect(rejected.approval).toBe('rejected');
    expect(rejected.approvedBy).toBeNull();

    const platform = build({ offer: offerRow({ scope: 'platform', store_id: null }) });
    await expectCode(platform.service.reject(ADMIN, OFFER_ID, {}), 'OFFER_STATUS_CONFLICT');
  });

  it('admin PATCH of a store offer is 404', async () => {
    const { service } = build({ offer: offerRow({ scope: 'store' }) });
    await expectCode(service.updatePlatform(ADMIN, OFFER_ID, { titleEn: 'X' }), 'NOT_FOUND');
  });
});

describe('edits and re-pending', () => {
  it('material edit of an approved store offer re-pends and clears approver', async () => {
    const { service, update } = build();
    const edited = await service.updateForStore(OWNER, STORE_ID, OFFER_ID, {
      discountValue: '90.00',
    });
    expect(edited.approval).toBe('pending');
    expect(edited.approvedBy).toBeNull();
    expect(update.mock.calls[0]?.[2]).toMatchObject({ approval: 'pending' });
  });

  it('isActive-only toggle keeps approval; no-op writes nothing', async () => {
    const toggle = build();
    const edited = await toggle.service.updateForStore(OWNER, STORE_ID, OFFER_ID, {
      isActive: false,
    });
    expect(edited.approval).toBe('approved');

    const noop = build();
    await noop.service.updateForStore(OWNER, STORE_ID, OFFER_ID, { titleEn: 'Festival sale' });
    expect(noop.update).not.toHaveBeenCalled();
    expect(noop.auditRecord).not.toHaveBeenCalled();
  });

  it('rejected offer resubmits on material edit', async () => {
    const { service } = build({ offer: offerRow({ approval: 'rejected', approved_by: null }) });
    const edited = await service.updateForStore(OWNER, STORE_ID, OFFER_ID, { titleEn: 'Retry' });
    expect(edited.approval).toBe('pending');
  });

  it('audit: title-only edit on a pending offer is API-written; value edit is the trigger’s', async () => {
    const title = build({ offer: offerRow({ approval: 'pending', approved_by: null }) });
    await title.service.updateForStore(OWNER, STORE_ID, OFFER_ID, { titleEn: 'Renamed' });
    expect(title.auditRecord).toHaveBeenCalledTimes(1);
    expect(title.auditRecord.mock.calls[0]?.[1]).toMatchObject({ action: 'offer.update' });

    // Value change re-pends too; both watched columns are the
    // trigger's snapshot, so no API row.
    const value = build();
    await value.service.updateForStore(OWNER, STORE_ID, OFFER_ID, { discountValue: '20.00' });
    expect(value.auditRecord).not.toHaveBeenCalled();
  });

  it('deactivate is idempotent and writes no API audit row', async () => {
    const active = build();
    const done = await active.service.deactivateForStore(OWNER, STORE_ID, OFFER_ID);
    expect(done.isActive).toBe(false);
    expect(active.auditRecord).not.toHaveBeenCalled();

    const inactive = build({ offer: offerRow({ is_active: false }) });
    await inactive.service.deactivateForStore(OWNER, STORE_ID, OFFER_ID);
    expect(inactive.setActive).not.toHaveBeenCalled();
  });
});

describe('public vs management list audience', () => {
  it('management needs a caller with store access; approval filter needs management', async () => {
    const { service } = build();
    await expectCode(
      service.listForStore(undefined, STORE_ID, { management: true }),
      'UNAUTHORIZED',
    );
    await expectCode(service.listForStore(CUSTOMER, STORE_ID, { management: true }), 'NOT_FOUND');
    await expectCode(
      service.listForStore(undefined, STORE_ID, { approval: 'pending' }),
      'VALIDATION_ERROR',
    );
    const page = await service.listForStore(undefined, STORE_ID, {});
    expect(page.items).toEqual([]);
  });

  it('public list of an unapproved store is 404', async () => {
    const { service } = build({ store: storeRow({ status: 'suspended' }) });
    await expectCode(service.listForStore(undefined, STORE_ID, {}), 'NOT_FOUND');
  });
});
