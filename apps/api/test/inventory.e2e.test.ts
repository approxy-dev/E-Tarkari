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
 * T3.08 acceptance over real HTTP against real PostgreSQL:
 *
 *   - restock/spoilage/return/adjustment move the balances the
 *     trigger maintains; reserved stock (a database-written
 *     reservation) is untouchable — spoilage below it is 409
 *     `OUT_OF_STOCK`, never a 500;
 *   - `sale`/`reservation`/`reservation_release`, wrong signs, zero
 *     and JSON numbers are 422;
 *   - the threshold PATCH flips `lowStock`, is audited once, and a
 *     no-op writes nothing; movements write no audit row (the ledger
 *     is the trail) and `v_inventory_drift` stays empty;
 *   - staff read, manager writes, plain staff 403 on write,
 *     cross-store 404 on every verb, admin anywhere;
 *   - keyset list/history, inactive included, deleted excluded from
 *     the list but kept in history;
 *   - parallel spoilage: exactly one of two 6 kg write-offs against
 *     10 kg succeeds — the trigger's inventory row lock decides;
 *   - cookie CSRF on writes.
 *
 * Skips cleanly without `etarkari_test`, like every DB suite.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const CODE = '123456';
const PASSWORD = 'correct-horse-battery';
const RUN = randomUUID().slice(0, 8);

interface InventoryItem {
  productId: string;
  nameEn: string;
  baseUnit: string;
  isActive: boolean;
  quantityOnHand: string;
  reservedQty: string;
  availableQty: string;
  lowStockThreshold: string;
  lowStock: boolean;
  inStock: boolean;
}

interface Movement {
  id: string;
  productId: string;
  reason: string;
  quantity: string;
  note: string | null;
  createdBy: string | null;
}

describeDb('store inventory (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let ownerPool: pg.Pool;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const createdStores: string[] = [];
  const phones: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.106.${(ipCounter % 250) + 1}`;
  }

  function freshPhone(): string {
    const phone = uniquePhone();
    phones.push(phone);
    return phone;
  }

  /** One HTTP call on its own source IP, so rate limits never decide the answer. */
  function call(method: 'get' | 'post' | 'patch' | 'delete', path: string, token?: string) {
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
      nameEn: `Inventory Pasal ${RUN} ${randomUUID().slice(0, 8)}`,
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
  ): Promise<{ id: string }> {
    const res = await call('post', `${BASE}/stores/${storeId}/products`, token).send({
      nameEn: `Product ${RUN} ${randomUUID().slice(0, 8)}`,
      nameNe: 'तरकारी',
      baseUnit: 'kg',
      ...overrides,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as { id: string };
  }

  const inventoryPath = (storeId: string) => `${BASE}/stores/${storeId}/inventory`;
  const movementsPath = (storeId: string) => `${inventoryPath(storeId)}/movements`;
  const itemPath = (storeId: string, productId: string) => `${inventoryPath(storeId)}/${productId}`;

  async function move(
    token: string,
    storeId: string,
    productId: string,
    reason: string,
    quantity: string,
    note?: string,
  ) {
    return call('post', movementsPath(storeId), token).send({
      productId,
      reason,
      quantity,
      ...(note === undefined ? {} : { note }),
    });
  }

  async function getItem(
    token: string,
    storeId: string,
    productId: string,
  ): Promise<InventoryItem> {
    const res = await call('get', itemPath(storeId, productId), token);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as InventoryItem;
  }

  beforeAll(async () => {
    helper = openTestDb();
    ownerPool = new pg.Pool({ connectionString: testOwnerDatabaseUrl, max: 1 });
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-inventory-e2e-'));

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = CODE;
    process.env.JWT_ACCESS_SECRET = 'test-jwt-access-secret-at-least-32-bytes';
    process.env.JWT_REFRESH_SECRET = 'test-jwt-refresh-secret-at-least-32-bytes';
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

  it('movements move balances; reserved is untouchable; threshold, history, audit, drift', async () => {
    const owner = await makeUser('store_owner');
    const store = await createStore(owner.token);
    const product = await createProduct(owner.token, store.id);

    // A pending store stocks before approval; the row starts at zero.
    const empty = await getItem(owner.token, store.id, product.id);
    expect(empty).toMatchObject({
      quantityOnHand: '0.000',
      reservedQty: '0.000',
      availableQty: '0.000',
      lowStockThreshold: '0.000',
      lowStock: false,
      inStock: false,
      baseUnit: 'kg',
    });

    const restock = await move(owner.token, store.id, product.id, 'restock', '10.5', 'Kalimati');
    expect(restock.status, JSON.stringify(restock.body)).toBe(201);
    expect(restock.body.movement).toMatchObject({
      productId: product.id,
      reason: 'restock',
      quantity: '10.500',
      note: 'Kalimati',
      createdBy: owner.id,
    });
    expect(typeof restock.body.movement.id).toBe('string');
    expect(restock.body.inventory).toMatchObject({
      quantityOnHand: '10.500',
      availableQty: '10.500',
      inStock: true,
    });

    for (const [reason, quantity, onHand] of [
      ['spoilage', '-0.5', '10.000'],
      ['return', '1', '11.000'],
      ['adjustment', '-1', '10.000'],
      ['adjustment', '0.250', '10.250'],
      ['adjustment', '-0.250', '10.000'],
    ] as const) {
      const res = await move(owner.token, store.id, product.id, reason, quantity);
      expect(res.status, `${reason} ${quantity}: ${JSON.stringify(res.body)}`).toBe(201);
      expect(res.body.inventory.quantityOnHand).toBe(onHand);
    }

    // A database-written reservation (what orders do): 4 of 10 promised.
    await helper.query(
      `INSERT INTO inventory_movements (product_id, reason, qty_change) VALUES ($1, 'reservation', 4)`,
      [product.id],
    );
    expect(await getItem(owner.token, store.id, product.id)).toMatchObject({
      quantityOnHand: '10.000',
      reservedQty: '4.000',
      availableQty: '6.000',
      inStock: true,
    });

    // Spoilage into the reserved stock, and below zero: OUT_OF_STOCK.
    for (const quantity of ['-7', '-11']) {
      const res = await move(owner.token, store.id, product.id, 'spoilage', quantity);
      expect(res.status, JSON.stringify(res.body)).toBe(409);
      expect(res.body.code).toBe('OUT_OF_STOCK');
    }
    // Exactly the available quantity is allowed; reserved stays.
    const drained = await move(owner.token, store.id, product.id, 'spoilage', '-6');
    expect(drained.status, JSON.stringify(drained.body)).toBe(201);
    expect(drained.body.inventory).toMatchObject({
      quantityOnHand: '4.000',
      reservedQty: '4.000',
      availableQty: '0.000',
      inStock: false,
    });
    await helper.query(
      `INSERT INTO inventory_movements (product_id, reason, qty_change)
       VALUES ($1, 'reservation_release', -4)`,
      [product.id],
    );

    // Threshold: 4 on hand against a threshold of 5 is low stock.
    const patched = await call('patch', itemPath(store.id, product.id), owner.token).send({
      lowStockThreshold: '5',
    });
    expect(patched.status, JSON.stringify(patched.body)).toBe(200);
    expect(patched.body).toMatchObject({ lowStockThreshold: '5.000', lowStock: true });
    const topped = await move(owner.token, store.id, product.id, 'restock', '2');
    expect(topped.body.inventory).toMatchObject({ quantityOnHand: '6.000', lowStock: false });

    // A no-op threshold PATCH (same value, other spelling) writes no audit row.
    const noop = await call('patch', itemPath(store.id, product.id), owner.token).send({
      lowStockThreshold: '5.000',
    });
    expect(noop.status).toBe(200);

    const audit = await helper.query<{
      action: string;
      entity_type: string;
      actor_user_id: string | null;
    }>(
      `SELECT action, entity_type, actor_user_id FROM audit_logs
        WHERE entity_id = $1 AND action LIKE 'inventory.%' ORDER BY created_at`,
      [product.id],
    );
    expect(audit).toEqual([
      {
        action: 'inventory.threshold_update',
        entity_type: 'inventory',
        actor_user_id: owner.id,
      },
    ]);

    // History: newest first, filterable, keyset-walkable.
    const history = await call(
      'get',
      `${movementsPath(store.id)}?productId=${product.id}&limit=3`,
      owner.token,
    );
    expect(history.status, JSON.stringify(history.body)).toBe(200);
    expect(history.body.items).toHaveLength(3);
    expect(history.body.items[0]).toMatchObject({ reason: 'restock', quantity: '2.000' });
    expect(history.body.nextCursor).not.toBeNull();
    const page2 = await call(
      'get',
      `${movementsPath(store.id)}?productId=${product.id}&limit=3&cursor=${history.body.nextCursor}`,
      owner.token,
    );
    const ids = [...history.body.items, ...page2.body.items].map((m: Movement) => m.id);
    expect(new Set(ids).size).toBe(ids.length);

    const spoilageOnly = await call(
      'get',
      `${movementsPath(store.id)}?reason=spoilage`,
      owner.token,
    );
    expect(spoilageOnly.body.items.every((m: Movement) => m.reason === 'spoilage')).toBe(true);
    expect(spoilageOnly.body.items).toHaveLength(2);
    const reservations = await call(
      'get',
      `${movementsPath(store.id)}?reason=reservation`,
      owner.token,
    );
    expect(reservations.body.items).toHaveLength(1);
    expect(reservations.body.items[0].createdBy).toBeNull();

    // The ledger still explains the balances exactly.
    const drift = await helper.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM v_inventory_drift WHERE product_id = $1',
      [product.id],
    );
    expect(drift[0]?.count).toBe('0');
  });

  it('validation: database reasons, wrong signs, zero, JSON numbers are 422', async () => {
    const owner = await makeUser('store_owner');
    const store = await createStore(owner.token);
    const product = await createProduct(owner.token, store.id);
    await move(owner.token, store.id, product.id, 'restock', '10');

    for (const [reason, quantity] of [
      ['sale', '-1'],
      ['reservation', '1'],
      ['reservation_release', '-1'],
      ['restock', '-1'],
      ['return', '-1'],
      ['spoilage', '1'],
      ['adjustment', '0'],
      ['restock', '0.000'],
      ['restock', '1.0001'],
      ['theft', '-1'],
    ] as const) {
      const res = await move(owner.token, store.id, product.id, reason, quantity);
      expect(res.status, `${reason} ${quantity}: ${JSON.stringify(res.body)}`).toBe(422);
      expect(res.body.code).toBe('VALIDATION_ERROR');
    }
    const numeric = await call('post', movementsPath(store.id), owner.token).send({
      productId: product.id,
      reason: 'restock',
      quantity: 5,
    });
    expect(numeric.status).toBe(422);

    // Nothing above moved stock or wrote a ledger row beyond the restock.
    expect((await getItem(owner.token, store.id, product.id)).quantityOnHand).toBe('10.000');
    const history = await call('get', movementsPath(store.id), owner.token);
    expect(history.body.items).toHaveLength(1);

    // Threshold body accepts the threshold and nothing else.
    for (const body of [
      { lowStockThreshold: '-1' },
      { lowStockThreshold: 5 },
      { lowStockThreshold: '5', quantityOnHand: '99' },
      {},
    ]) {
      const res = await call('patch', itemPath(store.id, product.id), owner.token).send(body);
      expect(res.status, JSON.stringify(body)).toBe(422);
    }
  });

  it('audience: staff read, manager writes, cross-store 404, admin anywhere', async () => {
    const owner = await makeUser('store_owner');
    const otherOwner = await makeUser('store_owner');
    const admin = await makeUser('admin');
    const customer = await makeUser('customer');
    const store = await createStore(owner.token);
    const product = await createProduct(owner.token, store.id);
    const manager = await addStaff(store.id, 'manager');
    const staff = await addStaff(store.id, 'staff');
    await move(owner.token, store.id, product.id, 'restock', '10');

    // Plain staff read everything.
    for (const path of [
      inventoryPath(store.id),
      itemPath(store.id, product.id),
      movementsPath(store.id),
    ]) {
      const res = await call('get', path, staff.token);
      expect(res.status, path).toBe(200);
    }
    // ...but write nothing.
    const staffMove = await move(staff.token, store.id, product.id, 'spoilage', '-1');
    expect(staffMove.status).toBe(403);
    const staffPatch = await call('patch', itemPath(store.id, product.id), staff.token).send({
      lowStockThreshold: '1',
    });
    expect(staffPatch.status).toBe(403);

    // Manager writes both.
    const managerMove = await move(manager.token, store.id, product.id, 'spoilage', '-1');
    expect(managerMove.status, JSON.stringify(managerMove.body)).toBe(201);
    expect(managerMove.body.movement.createdBy).toBe(manager.id);
    const managerPatch = await call('patch', itemPath(store.id, product.id), manager.token).send({
      lowStockThreshold: '3',
    });
    expect(managerPatch.status, JSON.stringify(managerPatch.body)).toBe(200);

    // Cross-store: 404 on every verb, including the product under the wrong store.
    const otherStore = await createStore(otherOwner.token);
    for (const res of [
      await call('get', inventoryPath(store.id), otherOwner.token),
      await call('get', itemPath(store.id, product.id), otherOwner.token),
      await call('get', movementsPath(store.id), otherOwner.token),
      await move(otherOwner.token, store.id, product.id, 'restock', '1'),
      await call('patch', itemPath(store.id, product.id), otherOwner.token).send({
        lowStockThreshold: '1',
      }),
      await move(owner.token, otherStore.id, product.id, 'restock', '1'),
      await call('get', `${movementsPath(store.id)}?productId=${randomUUID()}`, owner.token),
    ]) {
      expect(res.status, JSON.stringify(res.body)).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    }

    // Admin reads and writes a store they do not own; customer/anon refused.
    expect((await call('get', inventoryPath(store.id), admin.token)).status).toBe(200);
    const adminMove = await move(admin.token, store.id, product.id, 'adjustment', '1');
    expect(adminMove.status, JSON.stringify(adminMove.body)).toBe(201);
    expect((await call('get', inventoryPath(store.id), customer.token)).status).toBe(403);
    expect((await call('get', inventoryPath(store.id))).status).toBe(401);
  });

  it('list keyset: inactive included, deleted excluded, history keeps deleted', async () => {
    const owner = await makeUser('store_owner');
    const store = await createStore(owner.token);
    const a = await createProduct(owner.token, store.id, { nameEn: `Aaa ${RUN}` });
    const b = await createProduct(owner.token, store.id, {
      nameEn: `Bbb ${RUN}`,
      isActive: false,
    });
    const c = await createProduct(owner.token, store.id, { nameEn: `Ccc ${RUN}` });
    await move(owner.token, store.id, c.id, 'restock', '5');

    const page1 = await call('get', `${inventoryPath(store.id)}?limit=2`, owner.token);
    expect(page1.status, JSON.stringify(page1.body)).toBe(200);
    expect(page1.body.items.map((i: InventoryItem) => i.productId)).toEqual([a.id, b.id]);
    expect(page1.body.items[1].isActive).toBe(false);
    const page2 = await call(
      'get',
      `${inventoryPath(store.id)}?limit=2&cursor=${page1.body.nextCursor}`,
      owner.token,
    );
    expect(page2.body.items.map((i: InventoryItem) => i.productId)).toEqual([c.id]);
    expect(page2.body.nextCursor).toBeNull();

    // Soft-delete c: gone from list/detail, movements refused, history kept.
    const deleted = await call(
      'delete',
      `${BASE}/stores/${store.id}/products/${c.id}`,
      owner.token,
    );
    expect(deleted.status, JSON.stringify(deleted.body)).toBe(204);
    const list = await call('get', inventoryPath(store.id), owner.token);
    expect(list.body.items.map((i: InventoryItem) => i.productId)).toEqual([a.id, b.id]);
    expect((await call('get', itemPath(store.id, c.id), owner.token)).status).toBe(404);
    expect((await move(owner.token, store.id, c.id, 'restock', '1')).status).toBe(404);
    const history = await call('get', `${movementsPath(store.id)}?productId=${c.id}`, owner.token);
    expect(history.status).toBe(200);
    expect(history.body.items).toHaveLength(1);
  });

  it('parallel spoilage: exactly one of two write-offs wins', async () => {
    const owner = await makeUser('store_owner');
    const store = await createStore(owner.token);
    const product = await createProduct(owner.token, store.id);
    await move(owner.token, store.id, product.id, 'restock', '10');

    const results = await Promise.all([
      move(owner.token, store.id, product.id, 'spoilage', '-6'),
      move(owner.token, store.id, product.id, 'spoilage', '-6'),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(results.find((r) => r.status === 409)?.body.code).toBe('OUT_OF_STOCK');
    expect((await getItem(owner.token, store.id, product.id)).quantityOnHand).toBe('4.000');
  });

  it('cookie writes need CSRF', async () => {
    const owner = await makeUser('store_owner', { withPassword: true });
    const store = await createStore(owner.token);
    const product = await createProduct(owner.token, store.id);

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
    const body = { productId: product.id, reason: 'restock', quantity: '5' };

    const noCsrf = await call('post', movementsPath(store.id))
      .set('Cookie', cookieHeader)
      .send(body);
    expect(noCsrf.status).toBe(403);
    expect(noCsrf.body.code).toBe('CSRF_INVALID');

    const withCsrf = await call('post', movementsPath(store.id))
      .set('Cookie', cookieHeader)
      .set('X-CSRF-Token', cookies.get('et_csrf') as string)
      .send(body);
    expect(withCsrf.status, JSON.stringify(withCsrf.body)).toBe(201);
  });
});
