import { describe, expect, it, vi } from 'vitest';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { Errors } from '../../common/errors/app-error.js';
import type { OwnershipService } from '../ownership/ownership.service.js';
import type { AuditBrowsingRepository, AuditLogRow } from './audit-browsing.repository.js';
import { AuditBrowsingService } from './audit-browsing.service.js';

/**
 * Audit-browsing access decisions (T7.05), judged without a
 * database: admin-only trail, owner+manager store trail with
 * plain staff 403 and cross-store 404, actor masking, and
 * read-side redaction on the way out. The SQL scope itself is
 * the e2e suite's to prove.
 */

const STORE_ID = '00000000-0000-4000-8000-0000000000aa';
const OWNER_ID = '00000000-0000-4000-8000-0000000000bb';
const STAFF_ID = '00000000-0000-4000-8000-0000000000cc';

function caller(role: AuthenticatedUser['role'], id = OWNER_ID): AuthenticatedUser {
  return { id, role } as AuthenticatedUser;
}

function row(overrides: Partial<AuditLogRow> = {}): AuditLogRow {
  return {
    id: '42',
    action: 'store.approve',
    entity_type: 'store',
    entity_id: STORE_ID,
    old_data: { status: 'pending', password_hash: 'planted' },
    new_data: { status: 'approved' },
    created_at: new Date('2026-12-14T00:00:00.000Z'),
    created_at_cursor: '2026-12-14T00:00:00.000000Z',
    actor_user_id: OWNER_ID,
    actor_role: 'admin',
    actor_name: 'Admin One',
    actor_phone: '+9779812344567',
    ...overrides,
  };
}

function harness(options: {
  staffRole?: 'manager' | 'staff' | null;
  storeExists?: boolean;
  accessThrows?: boolean;
  rows?: AuditLogRow[];
}) {
  const repo = {
    listAdmin: vi.fn(async () => options.rows ?? [row()]),
    listStore: vi.fn(async () => options.rows ?? [row()]),
    storeAccessFacts: vi.fn(async () => ({
      owner_id: OWNER_ID,
      staff_role: options.staffRole ?? null,
    })),
    storeExists: vi.fn(async () => options.storeExists ?? true),
  };
  const ownership = {
    assertStoreAccess: vi.fn(async () => {
      if (options.accessThrows) throw Errors.notFound();
    }),
  };
  const service = new AuditBrowsingService(
    repo as unknown as AuditBrowsingRepository,
    ownership as unknown as OwnershipService,
  );
  return { service, repo, ownership };
}

describe('AuditBrowsingService', () => {
  it('the admin trail refuses a non-admin caller', async () => {
    const { service } = harness({});
    await expect(service.listAdmin(caller('store_owner'), {})).rejects.toMatchObject({
      code: 'FORBIDDEN',
      statusCode: 403,
    });
  });

  it('an admin page masks the actor phone and redacts planted secrets', async () => {
    const { service } = harness({});
    const page = await service.listAdmin(caller('admin'), {});
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.actor).toEqual({
      id: OWNER_ID,
      role: 'admin',
      fullName: 'Admin One',
      phoneMasked: '+977******4567',
    });
    expect(page.items[0]?.oldData).toEqual({
      status: 'pending',
      password_hash: '[redacted]',
    });
    expect(page.nextCursor).toBeNull();
  });

  it('a system row answers a null actor', async () => {
    const { service } = harness({
      rows: [
        row({
          actor_user_id: null,
          actor_role: null,
          actor_name: null,
          actor_phone: null,
        }),
      ],
    });
    const page = await service.listAdmin(caller('admin'), {});
    expect(page.items[0]?.actor).toBeNull();
  });

  it('garbage cursor is a 422, never a restart', async () => {
    const { service } = harness({});
    await expect(
      service.listAdmin(caller('admin'), { cursor: 'not-a-cursor!!' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR', statusCode: 422 });
  });

  it('the owner and a manager may read the store trail; plain staff 403', async () => {
    const owner = harness({});
    await expect(
      owner.service.listStore(caller('store_owner'), STORE_ID, {}),
    ).resolves.toMatchObject({ items: [{ action: 'store.approve' }] });

    const manager = harness({ staffRole: 'manager' });
    await expect(
      manager.service.listStore(caller('store_staff', STAFF_ID), STORE_ID, {}),
    ).resolves.toMatchObject({ items: [{ action: 'store.approve' }] });

    const staff = harness({ staffRole: 'staff' });
    await expect(
      staff.service.listStore(caller('store_staff', STAFF_ID), STORE_ID, {}),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', statusCode: 403 });
    expect(staff.repo.listStore).not.toHaveBeenCalled();
  });

  it('a caller with no relationship to the store answers 404', async () => {
    const { service, repo } = harness({ accessThrows: true });
    await expect(
      service.listStore(caller('store_owner', STAFF_ID), STORE_ID, {}),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', statusCode: 404 });
    expect(repo.listStore).not.toHaveBeenCalled();
  });

  it('an admin may read any store trail, but a missing store is 404', async () => {
    const admin = harness({});
    await expect(admin.service.listStore(caller('admin'), STORE_ID, {})).resolves.toMatchObject({
      items: [{ action: 'store.approve' }],
    });

    const missing = harness({ storeExists: false });
    await expect(missing.service.listStore(caller('admin'), STORE_ID, {})).rejects.toMatchObject({
      code: 'NOT_FOUND',
      statusCode: 404,
    });
  });

  it('a customer reaching the service answers 403 before any lookup', async () => {
    const { service, repo, ownership } = harness({});
    await expect(
      service.listStore(caller('customer', STAFF_ID), STORE_ID, {}),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', statusCode: 403 });
    expect(ownership.assertStoreAccess).not.toHaveBeenCalled();
    expect(repo.listStore).not.toHaveBeenCalled();
  });
});
