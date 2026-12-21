import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { TokenService } from '../src/auth/token.service.js';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter.js';
import { PasswordService } from '../src/crypto/password.service.js';
import { API_GLOBAL_PREFIX, GLOBAL_PREFIX_EXEMPT_ROUTES } from '../src/http/routing.js';
import {
  databaseAvailable,
  insertUser,
  openTestDb,
  releaseUsers,
  testDatabaseUrl,
  testOwnerDatabaseUrl,
  uniquePhone,
  type TestDb,
} from './db-test-helper.js';

/**
 * T3.06 acceptance over real HTTP against real PostgreSQL:
 *
 *   - owner creates a product in a pending store; the public shelf
 *     404s until approval, then lists it; duplicate English name in
 *     the store is 409 `PRODUCT_NAME_TAKEN` (case-insensitive), the
 *     same name in another store is fine;
 *   - category assignment: active ok, missing/inactive (including an
 *     active child of an inactive parent) 422;
 *   - the trigger-created inventory row drives `inStock`: restock
 *     movement → true, fully reserved → false, released → true;
 *   - inactive/deleted products vanish publicly; owner/staff/admin
 *     still read inactive; `includeInactive` is 401 anonymous, 404
 *     without store access; soft-delete frees the name and keeps
 *     history rows;
 *   - staff read / manager write / plain-staff 403, cross-owner and
 *     cross-store 404; keyset pagination with category + `q`
 *     filters; image attach own/foreign/wrong-purpose; cookie CSRF;
 *     audit rows counted.
 *
 * Skips cleanly without `etarkari_test`, like every DB suite.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const CODE = '123456';
const PASSWORD = 'correct-horse-battery';
const RUN = randomUUID().slice(0, 8);
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(100, 3),
]);

interface ProductBody {
  id: string;
  storeId: string;
  categoryId: string | null;
  nameEn: string;
  nameNe: string;
  baseUnit: string;
  isActive: boolean;
  sortOrder: number;
  inStock: boolean;
  imageFileKey: string | null;
  imageUrl: string | null;
  extraImages: Array<{ fileKey: string | null; url: string }>;
  attributes: Record<string, unknown>;
}

describeDb('products (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let ownerPool: pg.Pool;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const createdStores: string[] = [];
  const createdCategories: string[] = [];
  const phones: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.104.${(ipCounter % 250) + 1}`;
  }

  function freshPhone(): string {
    const phone = uniquePhone();
    phones.push(phone);
    return phone;
  }

  /** One HTTP call on its own source IP, so rate limits never decide the answer. */
  function call(method: 'get' | 'post' | 'patch' | 'delete' | 'put', path: string, token?: string) {
    const req = request(app.getHttpServer())[method](path).set('X-Forwarded-For', nextIp());
    if (token) req.set('Authorization', `Bearer ${token}`);
    return req;
  }

  async function makeUser(
    role: 'admin' | 'store_owner' | 'store_staff' | 'customer',
    options: { withPassword?: boolean } = {},
  ): Promise<{ id: string; phone: string; token: string }> {
    const phone = freshPhone();
    const id = await insertUser(helper, { role, phone });
    createdUsers.push(id);
    if (options.withPassword) {
      const hash = await new PasswordService().hash(PASSWORD);
      await helper.query(
        'UPDATE users SET password_hash = $2, phone_verified_at = now() WHERE id = $1',
        [id, hash],
      );
    }
    const { token } = await tokens.sign({ userId: id, role, sessionId: randomUUID() });
    return { id, phone, token };
  }

  async function createStore(token: string): Promise<{ id: string }> {
    const res = await call('post', `${BASE}/stores`, token).send({
      nameEn: `Product Pasal ${RUN} ${randomUUID().slice(0, 8)}`,
      nameNe: 'तरकारी पसल',
      phone: freshPhone(),
      addressText: 'Main Road, Kathmandu',
      latitude: 28.687,
      longitude: 80.589,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    createdStores.push(res.body.id as string);
    return res.body as { id: string };
  }

  /** Approves the store directly (admin approval is T3.10). */
  async function approve(storeId: string): Promise<void> {
    await ownerPool.query(`UPDATE stores SET status = 'approved' WHERE id = $1`, [storeId]);
  }

  async function addStaff(
    storeId: string,
    role: 'manager' | 'staff',
  ): Promise<{ id: string; token: string }> {
    const user = await makeUser('store_staff');
    await helper.query('INSERT INTO store_staff (store_id, user_id, role) VALUES ($1, $2, $3)', [
      storeId,
      user.id,
      role,
    ]);
    return user;
  }

  async function createProduct(
    token: string,
    storeId: string,
    overrides: Record<string, unknown> = {},
  ): Promise<ProductBody> {
    const res = await call('post', `${BASE}/stores/${storeId}/products`, token).send({
      nameEn: `Product ${RUN} ${randomUUID().slice(0, 8)}`,
      nameNe: 'तरकारी',
      baseUnit: 'kg',
      ...overrides,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as ProductBody;
  }

  async function createCategory(
    adminToken: string,
    overrides: Record<string, unknown> = {},
  ): Promise<{ id: string }> {
    const res = await call('post', `${BASE}/admin/categories`, adminToken).send({
      nameEn: `ProdCat ${RUN} ${randomUUID().slice(0, 8)}`,
      nameNe: 'समूह',
      ...overrides,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    createdCategories.push(res.body.id as string);
    return res.body as { id: string };
  }

  async function auditCount(productId: string, action: string): Promise<number> {
    const rows = await helper.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM audit_logs WHERE entity_id = $1 AND action = $2',
      [productId, action],
    );
    return Number(rows[0]?.count ?? 0);
  }

  async function confirmedImage(token: string, purpose: string): Promise<string> {
    const grant = await call('post', `${BASE}/me/uploads`, token).send({
      purpose,
      contentType: 'image/png',
      sizeBytes: PNG.length,
    });
    expect(grant.status, JSON.stringify(grant.body)).toBe(201);
    const put = await call('put', grant.body.uploadUrl as string, token)
      .set('Content-Type', 'image/png')
      .send(PNG);
    expect(put.status).toBe(200);
    const confirm = await call(
      'post',
      `${BASE}/me/uploads/${grant.body.uploadId as string}/confirm`,
      token,
    ).send({});
    expect(confirm.status).toBe(200);
    return grant.body.fileKey as string;
  }

  beforeAll(async () => {
    helper = openTestDb();
    ownerPool = new pg.Pool({ connectionString: testOwnerDatabaseUrl, max: 1 });
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-products-e2e-'));

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = CODE;
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-at-least-32-bytes-long';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-at-least-32-bytes-long';
    process.env.HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 17).toString('base64');
    process.env.ENCRYPTION_KEY_VERSION = '1';
    delete process.env.ENCRYPTION_KEY_PREVIOUS;
    delete process.env.ENCRYPTION_KEY_PREVIOUS_VERSIONS;
    process.env.COOKIE_SECURE = 'false';
    delete process.env.COOKIE_DOMAIN;
    delete process.env.REDIS_URL;
    process.env.STORAGE_PROVIDER = 'local';
    process.env.STORAGE_LOCAL_DIR = storageDir;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    (app as unknown as { set: (key: string, value: unknown) => void }).set('trust proxy', 1);
    app.setGlobalPrefix(API_GLOBAL_PREFIX, { exclude: [...GLOBAL_PREFIX_EXEMPT_ROUTES] });
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    tokens = app.get(TokenService);
  });

  afterAll(async () => {
    await app?.close();
    if (helper !== undefined) {
      // This run's products/categories go away (audit rows keep the
      // ids). Movements first: their product FK has no cascade.
      if (createdStores.length > 0) {
        await ownerPool
          .query(
            `DELETE FROM inventory_movements WHERE product_id IN
               (SELECT id FROM products WHERE store_id = ANY($1::uuid[]))`,
            [createdStores],
          )
          .catch(() => undefined);
        await ownerPool
          .query('DELETE FROM products WHERE store_id = ANY($1::uuid[])', [createdStores])
          .catch(() => undefined);
      }
      if (createdCategories.length > 0) {
        await ownerPool
          .query('UPDATE categories SET parent_id = NULL WHERE id = ANY($1::uuid[])', [
            createdCategories,
          ])
          .catch(() => undefined);
        await ownerPool
          .query('DELETE FROM categories WHERE id = ANY($1::uuid[])', [createdCategories])
          .catch(() => undefined);
      }
      for (const phone of phones) {
        await helper
          .query('DELETE FROM otp_codes WHERE phone = $1', [phone])
          .catch(() => undefined);
      }
      await releaseUsers(helper, createdUsers);
      await ownerPool.end();
      await helper.close();
      await rm(storageDir, { recursive: true, force: true });
    }
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) delete process.env[key];
    }
    Object.assign(process.env, savedEnv);
  });

  it('CRUD: pending store stocks, public shelf after approval, duplicate 409, in-stock flag', async () => {
    const owner = await makeUser('store_owner');
    const otherOwner = await makeUser('store_owner');
    const admin = await makeUser('admin');
    const store = await createStore(owner.token);
    const otherStore = await createStore(otherOwner.token);
    const category = await createCategory(admin.token);

    // Both names required; a missing Nepali name is 422, never copied.
    const noNe = await call('post', `${BASE}/stores/${store.id}/products`, owner.token).send({
      nameEn: `Tomato ${RUN}`,
      baseUnit: 'kg',
    });
    expect(noNe.status).toBe(422);

    // Stocking a pending store is allowed; its shelf is not public yet.
    const tomato = await createProduct(owner.token, store.id, {
      nameEn: `Tomato ${RUN}`,
      nameNe: 'गोलभेडा',
      categoryId: category.id,
      searchKeywords: 'golbheda tamatar',
      descriptionEn: 'Desi tomato',
      isOrganic: true,
      origin: 'Kathmandu',
      shelfLifeDays: 5,
      attributes: { grade: 'A' },
    });
    expect(tomato.categoryId).toBe(category.id);
    expect(tomato.inStock).toBe(false);
    expect(tomato.attributes).toEqual({ grade: 'A' });
    expect((await call('get', `${BASE}/stores/${store.id}/products`)).status).toBe(404);
    expect((await call('get', `${BASE}/stores/${store.id}/products/${tomato.id}`)).status).toBe(
      404,
    );
    // The owner lists their pending store with the management view.
    const mine = await call(
      'get',
      `${BASE}/stores/${store.id}/products?includeInactive=true`,
      owner.token,
    );
    expect(mine.status).toBe(200);
    expect((mine.body.items as ProductBody[]).map((p) => p.id)).toEqual([tomato.id]);

    // The inventory row was auto-created by the trigger at zero.
    const inventory = await helper.query<{ quantity_on_hand: string }>(
      'SELECT quantity_on_hand::text AS quantity_on_hand FROM inventory WHERE product_id = $1',
      [tomato.id],
    );
    expect(inventory).toHaveLength(1);
    expect(Number(inventory[0]?.quantity_on_hand)).toBe(0);

    await approve(store.id);
    const shelf = await call('get', `${BASE}/stores/${store.id}/products`);
    expect(shelf.status).toBe(200);
    expect((shelf.body.items as ProductBody[]).map((p) => p.id)).toEqual([tomato.id]);

    // Duplicate name in the store: 409, case-insensitive.
    const duplicate = await call('post', `${BASE}/stores/${store.id}/products`, owner.token).send({
      nameEn: `tomato ${RUN}`,
      nameNe: 'गोलभेडा',
      baseUnit: 'kg',
    });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.code).toBe('PRODUCT_NAME_TAKEN');

    // The same name in another store is fine.
    const namesake = await createProduct(otherOwner.token, otherStore.id, {
      nameEn: `Tomato ${RUN}`,
      nameNe: 'गोलभेडा',
    });
    expect(namesake.storeId).toBe(otherStore.id);

    // Category assignment rules: missing, inactive, and an active
    // child of an inactive parent are all 422.
    const missingCat = await call('post', `${BASE}/stores/${store.id}/products`, owner.token).send({
      nameEn: `NoCat ${RUN}`,
      nameNe: 'तरकारी',
      baseUnit: 'kg',
      categoryId: randomUUID(),
    });
    expect(missingCat.status).toBe(422);
    expect(JSON.stringify(missingCat.body)).toContain('category_not_found');

    const inactiveCat = await createCategory(admin.token, { isActive: false });
    const inactiveChild = await createCategory(admin.token, { parentId: inactiveCat.id });
    for (const categoryId of [inactiveCat.id, inactiveChild.id]) {
      const refused = await call('post', `${BASE}/stores/${store.id}/products`, owner.token).send({
        nameEn: `BadCat ${RUN} ${randomUUID().slice(0, 6)}`,
        nameNe: 'तरकारी',
        baseUnit: 'kg',
        categoryId,
      });
      expect(refused.status).toBe(422);
      expect(JSON.stringify(refused.body)).toContain('category_inactive');
    }

    // inStock follows the ledger: restock → true, fully reserved →
    // false, reservation released → true. No quantity on the wire.
    async function movement(reason: string, qty: string): Promise<void> {
      await helper.query(
        `INSERT INTO inventory_movements (product_id, reason, qty_change, created_by)
         VALUES ($1, $2, $3, $4)`,
        [tomato.id, reason, qty, owner.id],
      );
    }
    async function publicInStock(): Promise<boolean> {
      const res = await call('get', `${BASE}/stores/${store.id}/products/${tomato.id}`);
      expect(res.status).toBe(200);
      expect(res.body).not.toHaveProperty('availableQty');
      expect(res.body).not.toHaveProperty('quantityOnHand');
      return res.body.inStock as boolean;
    }
    expect(await publicInStock()).toBe(false);
    await movement('restock', '5');
    expect(await publicInStock()).toBe(true);
    await movement('reservation', '5');
    expect(await publicInStock()).toBe(false);
    await movement('reservation_release', '-5');
    expect(await publicInStock()).toBe(true);

    // PATCH: rename + policy; baseUnit is immutable; claim window rule.
    const patched = await call(
      'patch',
      `${BASE}/stores/${store.id}/products/${tomato.id}`,
      owner.token,
    ).send({ nameEn: `Tomato Desi ${RUN}`, returnWindowHours: 48 });
    expect(patched.status, JSON.stringify(patched.body)).toBe(200);
    expect(patched.body.nameEn).toBe(`Tomato Desi ${RUN}`);

    const unitPatch = await call(
      'patch',
      `${BASE}/stores/${store.id}/products/${tomato.id}`,
      owner.token,
    ).send({ baseUnit: 'g' });
    expect(unitPatch.status).toBe(422);

    const claimPatch = await call(
      'patch',
      `${BASE}/stores/${store.id}/products/${tomato.id}`,
      owner.token,
    ).send({ returnWindowHours: 0 });
    expect(claimPatch.status).toBe(422);
    expect(JSON.stringify(claimPatch.body)).toContain('claim_window_required');

    expect(await auditCount(tomato.id, 'product.create')).toBe(1);
    expect(await auditCount(tomato.id, 'product.update')).toBe(1);
  });

  it('inactive and deleted vanish publicly; soft-delete frees the name, history intact', async () => {
    const owner = await makeUser('store_owner');
    const admin = await makeUser('admin');
    const customer = await makeUser('customer');
    const store = await createStore(owner.token);
    await approve(store.id);
    const staff = await addStaff(store.id, 'staff');

    const product = await createProduct(owner.token, store.id, {
      nameEn: `Spinach ${RUN}`,
      nameNe: 'पालुङ्गो',
    });
    await helper.query(
      `INSERT INTO inventory_movements (product_id, reason, qty_change, created_by)
       VALUES ($1, 'restock', '3', $2)`,
      [product.id, owner.id],
    );

    // Deactivate via PATCH toggle: public detail/list lose it,
    // owner/staff/admin keep it.
    const off = await call(
      'patch',
      `${BASE}/stores/${store.id}/products/${product.id}`,
      owner.token,
    ).send({ isActive: false });
    expect(off.status).toBe(200);
    expect(off.body.isActive).toBe(false);
    expect((await call('get', `${BASE}/stores/${store.id}/products/${product.id}`)).status).toBe(
      404,
    );
    expect(
      (await call('get', `${BASE}/stores/${store.id}/products/${product.id}`, customer.token))
        .status,
    ).toBe(404);
    for (const token of [owner.token, staff.token, admin.token]) {
      const res = await call('get', `${BASE}/stores/${store.id}/products/${product.id}`, token);
      expect(res.status).toBe(200);
      expect(res.body.isActive).toBe(false);
    }
    const shelf = await call('get', `${BASE}/stores/${store.id}/products`);
    expect((shelf.body.items as ProductBody[]).map((p) => p.id)).not.toContain(product.id);

    // includeInactive: anonymous 401, customer 404, owner sees it.
    expect(
      (await call('get', `${BASE}/stores/${store.id}/products?includeInactive=true`)).status,
    ).toBe(401);
    expect(
      (
        await call(
          'get',
          `${BASE}/stores/${store.id}/products?includeInactive=true`,
          customer.token,
        )
      ).status,
    ).toBe(404);
    const managed = await call(
      'get',
      `${BASE}/stores/${store.id}/products?includeInactive=true`,
      owner.token,
    );
    expect((managed.body.items as ProductBody[]).map((p) => p.id)).toContain(product.id);

    // A stale presented token on the public route is 401, not a
    // silent downgrade to the anonymous view.
    const stale = await call('get', `${BASE}/stores/${store.id}/products`, 'not-a-token');
    expect(stale.status).toBe(401);

    // Soft-delete: gone for everyone, second delete 404, name freed,
    // movement/inventory history rows remain.
    const deleted = await call(
      'delete',
      `${BASE}/stores/${store.id}/products/${product.id}`,
      owner.token,
    );
    expect(deleted.status).toBe(204);
    expect(
      (await call('get', `${BASE}/stores/${store.id}/products/${product.id}`, owner.token)).status,
    ).toBe(404);
    expect(
      (await call('delete', `${BASE}/stores/${store.id}/products/${product.id}`, owner.token))
        .status,
    ).toBe(404);
    const history = await helper.query<{ movements: string; inventory: string }>(
      `SELECT (SELECT count(*)::text FROM inventory_movements WHERE product_id = $1) AS movements,
              (SELECT count(*)::text FROM inventory WHERE product_id = $1) AS inventory`,
      [product.id],
    );
    expect(Number(history[0]?.movements)).toBe(1);
    expect(Number(history[0]?.inventory)).toBe(1);
    expect(await auditCount(product.id, 'product.delete')).toBe(1);

    const recreated = await createProduct(owner.token, store.id, {
      nameEn: `Spinach ${RUN}`,
      nameNe: 'पालुङ्गो',
    });
    expect(recreated.id).not.toBe(product.id);
    const shelfAfter = await call('get', `${BASE}/stores/${store.id}/products`);
    expect((shelfAfter.body.items as ProductBody[]).map((p) => p.id)).toEqual([recreated.id]);
  });

  it('staff read, manager write, plain staff 403; cross-owner and cross-store 404', async () => {
    const owner = await makeUser('store_owner');
    const otherOwner = await makeUser('store_owner');
    const customer = await makeUser('customer');
    const store = await createStore(owner.token);
    const otherStore = await createStore(otherOwner.token);
    await approve(store.id);
    await approve(otherStore.id);
    const manager = await addStaff(store.id, 'manager');
    const staff = await addStaff(store.id, 'staff');
    const product = await createProduct(owner.token, store.id);

    // Manager writes; plain staff reads (including inactive) but 403s on writes.
    const byManager = await createProduct(manager.token, store.id);
    expect(byManager.storeId).toBe(store.id);
    const staffPatch = await call(
      'patch',
      `${BASE}/stores/${store.id}/products/${product.id}`,
      staff.token,
    ).send({ isActive: false });
    expect(staffPatch.status).toBe(403);
    expect(
      (
        await call('post', `${BASE}/stores/${store.id}/products`, staff.token).send({
          nameEn: `StaffMade ${RUN}`,
          nameNe: 'तरकारी',
          baseUnit: 'kg',
        })
      ).status,
    ).toBe(403);
    expect(
      (await call('delete', `${BASE}/stores/${store.id}/products/${product.id}`, staff.token))
        .status,
    ).toBe(403);
    const staffList = await call(
      'get',
      `${BASE}/stores/${store.id}/products?includeInactive=true`,
      staff.token,
    );
    expect(staffList.status).toBe(200);

    // Cross-owner: every write verb and the management view are 404.
    expect(
      (
        await call('post', `${BASE}/stores/${store.id}/products`, otherOwner.token).send({
          nameEn: `Cross ${RUN}`,
          nameNe: 'तरकारी',
          baseUnit: 'kg',
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await call(
          'patch',
          `${BASE}/stores/${store.id}/products/${product.id}`,
          otherOwner.token,
        ).send({ isActive: false })
      ).status,
    ).toBe(404);
    expect(
      (await call('delete', `${BASE}/stores/${store.id}/products/${product.id}`, otherOwner.token))
        .status,
    ).toBe(404);
    expect(
      (
        await call(
          'get',
          `${BASE}/stores/${store.id}/products?includeInactive=true`,
          otherOwner.token,
        )
      ).status,
    ).toBe(404);

    // Cross-store product id: the product exists, just not under
    // this store — 404 on detail, patch and delete alike.
    expect(
      (await call('get', `${BASE}/stores/${otherStore.id}/products/${product.id}`, owner.token))
        .status,
    ).toBe(404);
    expect(
      (
        await call(
          'patch',
          `${BASE}/stores/${otherStore.id}/products/${product.id}`,
          otherOwner.token,
        ).send({ isActive: false })
      ).status,
    ).toBe(404);
    expect(
      (
        await call(
          'delete',
          `${BASE}/stores/${otherStore.id}/products/${product.id}`,
          otherOwner.token,
        )
      ).status,
    ).toBe(404);

    // Wrong role / no credential on writes.
    expect(
      (
        await call('post', `${BASE}/stores/${store.id}/products`, customer.token).send({
          nameEn: `Cust ${RUN}`,
          nameNe: 'तरकारी',
          baseUnit: 'kg',
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call('post', `${BASE}/stores/${store.id}/products`).send({
          nameEn: `Anon ${RUN}`,
          nameNe: 'तरकारी',
          baseUnit: 'kg',
        })
      ).status,
    ).toBe(401);
  });

  it('keyset pagination, category filter and q search', async () => {
    const owner = await makeUser('store_owner');
    const admin = await makeUser('admin');
    const store = await createStore(owner.token);
    await approve(store.id);
    const leafy = await createCategory(admin.token);
    const roots = await createCategory(admin.token);

    const made: ProductBody[] = [];
    const specs: Array<Record<string, unknown>> = [
      { nameEn: `Alpha ${RUN}`, categoryId: leafy.id, sortOrder: 3, searchKeywords: 'saag' },
      { nameEn: `Bravo ${RUN}`, categoryId: roots.id, sortOrder: 1 },
      { nameEn: `Charlie ${RUN}`, categoryId: leafy.id, sortOrder: 2 },
      { nameEn: `Delta ${RUN}`, sortOrder: 4, nameNe: 'मुला' },
      { nameEn: `Echo ${RUN}`, categoryId: leafy.id, sortOrder: 5 },
    ];
    for (const spec of specs) {
      made.push(await createProduct(owner.token, store.id, spec));
    }
    const bySort = [...made].sort((a, b) => a.sortOrder - b.sortOrder);

    // Walk limit=2: exact-once, shelf order, nextCursor null at end.
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 4; page++) {
      const url =
        `${BASE}/stores/${store.id}/products?limit=2` +
        (cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`);
      const res = await call('get', url);
      expect(res.status).toBe(200);
      seen.push(...(res.body.items as ProductBody[]).map((p) => p.id));
      cursor = res.body.nextCursor as string | null;
      if (cursor === null) break;
    }
    expect(seen).toEqual(bySort.map((p) => p.id));
    expect(cursor).toBeNull();

    // Category filter does not roll up; unknown category is empty.
    const leafyList = await call(
      'get',
      `${BASE}/stores/${store.id}/products?categoryId=${leafy.id}&limit=100`,
    );
    expect((leafyList.body.items as ProductBody[]).map((p) => p.nameEn)).toEqual([
      `Charlie ${RUN}`,
      `Alpha ${RUN}`,
      `Echo ${RUN}`,
    ]);
    const unknown = await call(
      'get',
      `${BASE}/stores/${store.id}/products?categoryId=${randomUUID()}`,
    );
    expect(unknown.status).toBe(200);
    expect(unknown.body.items).toEqual([]);

    // q matches keywords, English substring (case-insensitive) and
    // the Nepali name; LIKE wildcards in q are literal.
    const byKeyword = await call('get', `${BASE}/stores/${store.id}/products?q=saag`);
    expect((byKeyword.body.items as ProductBody[]).map((p) => p.nameEn)).toEqual([`Alpha ${RUN}`]);
    const byName = await call('get', `${BASE}/stores/${store.id}/products?q=bravo`);
    expect((byName.body.items as ProductBody[]).map((p) => p.nameEn)).toEqual([`Bravo ${RUN}`]);
    const byNepali = await call(
      'get',
      `${BASE}/stores/${store.id}/products?q=${encodeURIComponent('मुला')}`,
    );
    expect((byNepali.body.items as ProductBody[]).map((p) => p.nameEn)).toEqual([`Delta ${RUN}`]);
    const wildcard = await call('get', `${BASE}/stores/${store.id}/products?q=%25`);
    expect(wildcard.body.items).toEqual([]);

    // Garbage cursor 422; oversized limit clamps instead of failing.
    expect((await call('get', `${BASE}/stores/${store.id}/products?cursor=banana`)).status).toBe(
      422,
    );
    const clamped = await call('get', `${BASE}/stores/${store.id}/products?limit=1000`);
    expect(clamped.status).toBe(200);
    expect(clamped.body.items).toHaveLength(5);
  });

  it('image attach: own confirmed product_image works, foreign and wrong-purpose 422', async () => {
    const owner = await makeUser('store_owner');
    const other = await makeUser('store_owner');
    const store = await createStore(owner.token);
    await approve(store.id);

    const mainKey = await confirmedImage(owner.token, 'product_image');
    const extraKey = await confirmedImage(owner.token, 'product_image');
    const product = await createProduct(owner.token, store.id, {
      imageFileKey: mainKey,
      extraImageFileKeys: [extraKey],
    });
    expect(product.imageFileKey).toBe(mainKey);
    expect(product.imageUrl).toBe(`${BASE}/uploads/${mainKey}`);
    expect(product.extraImages).toEqual([
      { fileKey: extraKey, url: `${BASE}/uploads/${extraKey}` },
    ]);

    await createStore(other.token);
    const foreignKey = await confirmedImage(other.token, 'product_image');
    const foreign = await call(
      'patch',
      `${BASE}/stores/${store.id}/products/${product.id}`,
      owner.token,
    ).send({ imageFileKey: foreignKey });
    expect(foreign.status).toBe(422);
    expect(foreign.body.params.fields).toEqual([
      { field: 'imageFileKey', rule: 'not_owned_confirmed_upload' },
    ]);

    // category_image is admin-only to mint now; store_logo is the
    // wrong-purpose upload an affiliated owner can still produce.
    const wrongPurpose = await confirmedImage(owner.token, 'store_logo');
    const wrong = await call(
      'patch',
      `${BASE}/stores/${store.id}/products/${product.id}`,
      owner.token,
    ).send({ extraImageFileKeys: [wrongPurpose] });
    expect(wrong.status).toBe(422);
    expect(wrong.body.params.fields).toEqual([
      { field: 'extraImageFileKeys', rule: 'not_owned_confirmed_upload' },
    ]);

    const cleared = await call(
      'patch',
      `${BASE}/stores/${store.id}/products/${product.id}`,
      owner.token,
    ).send({ imageFileKey: null, extraImageFileKeys: [] });
    expect(cleared.status).toBe(200);
    expect(cleared.body.imageFileKey).toBeNull();
    expect(cleared.body.imageUrl).toBeNull();
    expect(cleared.body.extraImages).toEqual([]);
  });

  it('cookie writes need CSRF', async () => {
    const owner = await makeUser('store_owner', { withPassword: true });
    const store = await createStore(owner.token);

    // Console login sets the session cookies directly for an owner
    // (TOTP enrollment is the admin first-login flow).
    const login = await call('post', `${BASE}/auth/console/login`).send({
      identifier: owner.phone,
      password: PASSWORD,
    });
    expect(login.status, JSON.stringify(login.body)).toBe(200);
    const setCookie = (login.headers['set-cookie'] as string[] | undefined) ?? [];
    const cookies = new Map(
      setCookie.map((line) => {
        const pair = line.split(';')[0] as string;
        const eq = pair.indexOf('=');
        return [pair.slice(0, eq), decodeURIComponent(pair.slice(eq + 1))] as const;
      }),
    );
    const cookieHeader = [...cookies.entries()].map(([n, v]) => `${n}=${v}`).join('; ');
    const body = { nameEn: `Csrf ${RUN}`, nameNe: 'तरकारी', baseUnit: 'kg' };

    const noCsrf = await call('post', `${BASE}/stores/${store.id}/products`)
      .set('Cookie', cookieHeader)
      .send(body);
    expect(noCsrf.status).toBe(403);
    expect(noCsrf.body.code).toBe('CSRF_INVALID');

    const withCsrf = await call('post', `${BASE}/stores/${store.id}/products`)
      .set('Cookie', cookieHeader)
      .set('X-CSRF-Token', cookies.get('et_csrf') as string)
      .send(body);
    expect(withCsrf.status, JSON.stringify(withCsrf.body)).toBe(201);
  });
});
