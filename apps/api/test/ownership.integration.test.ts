import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config/config.module.js';
import { DbService } from '../src/db/db.service.js';
import { OwnershipService } from '../src/modules/ownership/ownership.service.js';
import {
  databaseAvailable,
  insertUser,
  openTestDb,
  releaseUsers,
  testDatabaseUrl,
  uniquePhone,
  type TestDb,
} from './db-test-helper.js';

/**
 * `OwnershipService` against the real schema (T2.14): the owner/staff
 * `UNION ALL`, the `deleted_at` filter, and the role triggers that make
 * the fixtures honest (a store's owner must be a `store_owner`, staff
 * membership requires a `store_staff` user — the fixtures cannot cheat
 * by inserting shapes production forbids).
 *
 * Fixtures are created as the app role, the same privileges the API
 * runs with. Skips cleanly without `etarkari_test`; the branching logic
 * is covered without a database in `ownership.service.test.ts`.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

function configFor(): AppConfig {
  return {
    DATABASE_URL: testDatabaseUrl,
    DB_POOL_MAX: 4,
    DB_SSL: false,
    DB_STATEMENT_TIMEOUT_MS: 10_000,
    DB_IDLE_TX_TIMEOUT_MS: 15_000,
  } as unknown as AppConfig;
}

describeDb('OwnershipService (integration)', () => {
  let db: DbService;
  let helper: TestDb;
  let ownership: OwnershipService;
  const createdUsers: string[] = [];
  const createdStores: string[] = [];

  let owner: { id: string; role: 'store_owner' };
  let otherOwner: { id: string; role: 'store_owner' };
  let staff: { id: string; role: 'store_staff' };
  let outsiderStaff: { id: string; role: 'store_staff' };
  let customer: { id: string; role: 'customer' };
  let admin: { id: string; role: 'admin' };
  let storeId: string;
  let deletedStoreId: string;

  async function freshUser<R extends string>(role: R): Promise<{ id: string; role: R }> {
    const id = await insertUser(helper, { phone: uniquePhone(), role });
    createdUsers.push(id);
    return { id, role };
  }

  async function freshStore(ownerId: string): Promise<string> {
    const rows = await helper.query<{ id: string }>(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text, location)
       VALUES ($1, 'Ownership Test Store', 'Ownership Test Store', $2, $3, 'Kathmandu',
               ST_SetSRID(ST_MakePoint(85.324, 27.7172), 4326)::geography)
       RETURNING id`,
      [ownerId, `ownership-test-${randomUUID()}`, uniquePhone()],
    );
    createdStores.push(rows[0].id);
    return rows[0].id;
  }

  beforeAll(async () => {
    helper = openTestDb();
    db = new DbService(configFor());
    ownership = new OwnershipService(db);

    owner = await freshUser('store_owner');
    otherOwner = await freshUser('store_owner');
    staff = await freshUser('store_staff');
    outsiderStaff = await freshUser('store_staff');
    customer = await freshUser('customer');
    admin = await freshUser('admin');

    storeId = await freshStore(owner.id);
    await helper.query(
      `INSERT INTO store_staff (store_id, user_id, role) VALUES ($1, $2, 'manager')`,
      [storeId, staff.id],
    );

    deletedStoreId = await freshStore(owner.id);
    await helper.query(`UPDATE stores SET deleted_at = now() WHERE id = $1`, [deletedStoreId]);
  });

  afterAll(async () => {
    for (const id of createdStores) {
      await helper
        .query('DELETE FROM store_staff WHERE store_id = $1', [id])
        .catch(() => undefined);
      await helper.query('DELETE FROM stores WHERE id = $1', [id]).catch(() => undefined);
    }
    await releaseUsers(helper, createdUsers);
    await db?.onApplicationShutdown();
    await helper?.close();
  });

  it('allows the store owner', async () => {
    await expect(ownership.assertStoreAccess(owner, storeId)).resolves.toBeUndefined();
    await expect(
      ownership.assertStoreAccess(owner, storeId, { ownerOnly: true }),
    ).resolves.toBeUndefined();
  });

  it('allows staff membership, but not under ownerOnly', async () => {
    await expect(ownership.assertStoreAccess(staff, storeId)).resolves.toBeUndefined();
    await expect(
      ownership.assertStoreAccess(staff, storeId, { ownerOnly: true }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', statusCode: 404 });
  });

  it('refuses another store owner, other staff, and a customer identically', async () => {
    for (const caller of [otherOwner, outsiderStaff, customer]) {
      await expect(ownership.assertStoreAccess(caller, storeId)).rejects.toMatchObject({
        code: 'NOT_FOUND',
        statusCode: 404,
      });
    }
  });

  it('answers 403 for a non-member only when hiding is opted out of', async () => {
    await expect(
      ownership.assertStoreAccess(otherOwner, storeId, { hideExistence: false }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', statusCode: 403 });
  });

  it('refuses even the owner once the store is soft-deleted', async () => {
    await expect(ownership.assertStoreAccess(owner, deletedStoreId)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('refuses a well-formed id that names no store, same as not-yours', async () => {
    await expect(ownership.assertStoreAccess(owner, randomUUID())).rejects.toMatchObject({
      code: 'NOT_FOUND',
      statusCode: 404,
    });
  });

  it('lets an admin pass for any store, existing or not', async () => {
    await expect(ownership.assertStoreAccess(admin, storeId)).resolves.toBeUndefined();
    await expect(
      ownership.assertStoreAccess(admin, storeId, { ownerOnly: true }),
    ).resolves.toBeUndefined();
    await expect(ownership.assertStoreAccess(admin, randomUUID())).resolves.toBeUndefined();
  });
});
