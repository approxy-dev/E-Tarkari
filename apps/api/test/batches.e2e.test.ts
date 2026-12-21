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
import { JobsService } from '../src/modules/jobs/jobs.service.js';
import { BATCH_EXPIRY_JOB } from '../src/modules/jobs/maintenance-jobs.js';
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
 * T3.09 acceptance over real HTTP against real PostgreSQL:
 *
 *   - batch lifecycle: create (remaining defaults to quantity),
 *     patch through the status machine, DELETE discards
 *     idempotently, discarded is immutable; illegal transitions and
 *     incoherent merged states are 422;
 *   - **no inventory coupling (G8)**: batches never move
 *     `quantity_on_hand`, and the expiry job writes no spoilage
 *     movement;
 *   - list in expiry order (undated last) with status filter and
 *     keyset walk; near-expiry across the store (overdue first,
 *     horizon honoured, only `available`); the inventory
 *     `?lowStock=true` console list;
 *   - the `batch-expiry` job via manual `runJob`: flips only
 *     `available` batches past the Kathmandu today, audits
 *     `batch.expire` once per batch with a null actor, and a second
 *     run flips nothing;
 *   - staff read, manager writes, plain staff 403 on write,
 *     cross-store 404 on every verb, admin anywhere; cookie CSRF.
 *
 * Skips cleanly without `etarkari_test`, like every DB suite.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const CODE = '123456';
const PASSWORD = 'correct-horse-battery';
const RUN = randomUUID().slice(0, 8);

/** Today in Kathmandu, `YYYY-MM-DD` — the boundary the API and job judge. */
function kathmanduToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kathmandu',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

const TODAY = kathmanduToday();

interface Batch {
  id: string;
  productId: string;
  batchNumber: string | null;
  quantity: string;
  remainingQty: string;
  costPrice: string | null;
  harvestDate: string | null;
  expiryDate: string | null;
  status: string;
  supplierName: string | null;
  receivedAt: string;
}

describeDb('stock batches (e2e)', () => {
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
    return `198.51.107.${(ipCounter % 250) + 1}`;
  }

  function freshPhone(): string {
    const phone = uniquePhone();
    phones.push(phone);
    return phone;
  }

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
      nameEn: `Batch Pasal ${RUN} ${randomUUID().slice(0, 8)}`,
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

  const batchesPath = (storeId: string, productId: string) =>
    `${BASE}/stores/${storeId}/products/${productId}/batches`;
  const batchPath = (storeId: string, productId: string, batchId: string) =>
    `${batchesPath(storeId, productId)}/${batchId}`;
  const nearExpiryPath = (storeId: string) => `${BASE}/stores/${storeId}/batches/near-expiry`;

  async function createBatch(
    token: string,
    storeId: string,
    productId: string,
    body: Record<string, unknown>,
  ) {
    return call('post', batchesPath(storeId, productId), token).send(body);
  }

  async function mustCreateBatch(
    token: string,
    storeId: string,
    productId: string,
    body: Record<string, unknown>,
  ): Promise<Batch> {
    const res = await createBatch(token, storeId, productId, body);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as Batch;
  }

  /** A batch row straight in the database (states the API refuses to create). */
  async function insertBatchRow(
    productId: string,
    fields: { status: string; expiryDate: string | null; remainingQty?: string },
  ): Promise<string> {
    const rows = await helper.query<{ id: string }>(
      `INSERT INTO stock_batches (product_id, quantity, remaining_qty, expiry_date, status)
       VALUES ($1, 10, $2, $3::date, $4::batch_status) RETURNING id`,
      [productId, fields.remainingQty ?? '10', fields.expiryDate, fields.status],
    );
    return rows[0]?.id as string;
  }

  beforeAll(async () => {
    helper = openTestDb();
    ownerPool = new pg.Pool({ connectionString: testOwnerDatabaseUrl, max: 1 });
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-batches-e2e-'));

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = CODE;
    process.env.JWT_ACCESS_SECRET = 'test-jwt-access-secret-at-least-32-bytes';
    process.env.JWT_REFRESH_SECRET = 'test-jwt-refresh-secret-at-least-32-bytes';
    process.env.HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 19).toString('base64');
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
        // Cascades to stock_batches and inventory.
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

  it('lifecycle: create, patch through the machine, discard; inventory untouched', async () => {
    const owner = await makeUser('store_owner');
    const store = await createStore(owner.token);
    const product = await createProduct(owner.token, store.id);

    const batch = await mustCreateBatch(owner.token, store.id, product.id, {
      batchNumber: 'KAL-1',
      quantity: '25.5',
      costPrice: '42.5',
      harvestDate: addDays(TODAY, -1),
      expiryDate: addDays(TODAY, 6),
      supplierName: 'Kalimati Wholesale',
    });
    expect(batch).toMatchObject({
      productId: product.id,
      batchNumber: 'KAL-1',
      quantity: '25.500',
      remainingQty: '25.500',
      costPrice: '42.50',
      harvestDate: addDays(TODAY, -1),
      expiryDate: addDays(TODAY, 6),
      status: 'available',
      supplierName: 'Kalimati Wholesale',
    });

    // G8: recording the batch did not stock the shelf.
    const item = await call(
      'get',
      `${BASE}/stores/${store.id}/inventory/${product.id}`,
      owner.token,
    );
    expect(item.body).toMatchObject({ quantityOnHand: '0.000', inStock: false });

    // Use some of it, then deplete: remainder and status must agree.
    const used = await call('patch', batchPath(store.id, product.id, batch.id), owner.token).send({
      remainingQty: '4.25',
    });
    expect(used.status, JSON.stringify(used.body)).toBe(200);
    expect(used.body.remainingQty).toBe('4.250');
    const premature = await call(
      'patch',
      batchPath(store.id, product.id, batch.id),
      owner.token,
    ).send({ status: 'depleted' });
    expect(premature.status).toBe(422);
    const depleted = await call(
      'patch',
      batchPath(store.id, product.id, batch.id),
      owner.token,
    ).send({ remainingQty: '0', status: 'depleted' });
    expect(depleted.status, JSON.stringify(depleted.body)).toBe(200);
    expect(depleted.body).toMatchObject({ status: 'depleted', remainingQty: '0.000' });

    // Correction back to available needs a positive remainder in the same patch.
    const bareReactivate = await call(
      'patch',
      batchPath(store.id, product.id, batch.id),
      owner.token,
    ).send({ status: 'available' });
    expect(bareReactivate.status).toBe(422);
    const reactivated = await call(
      'patch',
      batchPath(store.id, product.id, batch.id),
      owner.token,
    ).send({ status: 'available', remainingQty: '1.5' });
    expect(reactivated.status, JSON.stringify(reactivated.body)).toBe(200);

    // A no-op PATCH (same values, other spellings) audits nothing.
    const auditBefore = await helper.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM audit_logs WHERE entity_id = $1 AND action LIKE 'batch.%'`,
      [batch.id],
    );
    const noop = await call('patch', batchPath(store.id, product.id, batch.id), owner.token).send({
      quantity: '25.500',
      remainingQty: '1.500',
    });
    expect(noop.status).toBe(200);

    // DELETE discards and returns the row; again is idempotent.
    const discarded = await call('delete', batchPath(store.id, product.id, batch.id), owner.token);
    expect(discarded.status, JSON.stringify(discarded.body)).toBe(200);
    expect(discarded.body).toMatchObject({ status: 'discarded', remainingQty: '1.500' });
    const again = await call('delete', batchPath(store.id, product.id, batch.id), owner.token);
    expect(again.status).toBe(200);
    expect(again.body.status).toBe('discarded');

    // Discarded is immutable.
    const editDiscarded = await call(
      'patch',
      batchPath(store.id, product.id, batch.id),
      owner.token,
    ).send({ supplierName: 'Other' });
    expect(editDiscarded.status).toBe(422);

    // Still readable, still in the list (the disposal record).
    const read = await call('get', batchPath(store.id, product.id, batch.id), owner.token);
    expect(read.status).toBe(200);
    expect(read.body.status).toBe('discarded');

    // Audit: create + the real updates + one discard; no cost/supplier values.
    const audit = await helper.query<{
      action: string;
      entity_type: string;
      actor_user_id: string | null;
      new_data: unknown;
    }>(
      `SELECT action, entity_type, actor_user_id, new_data FROM audit_logs
        WHERE entity_id = $1 AND action LIKE 'batch.%' ORDER BY created_at, id`,
      [batch.id],
    );
    expect(audit.map((row) => row.action)).toEqual([
      'batch.create',
      'batch.update',
      'batch.update',
      'batch.update',
      'batch.update',
    ]);
    expect(audit.every((row) => row.entity_type === 'batch')).toBe(true);
    expect(audit.every((row) => row.actor_user_id === owner.id)).toBe(true);
    expect(Number(auditBefore[0]?.count)).toBe(4);
    const serialized = JSON.stringify(audit);
    expect(serialized).not.toContain('42.50');
    expect(serialized).not.toContain('Kalimati');

    // Inventory never moved through any of it.
    const after = await call(
      'get',
      `${BASE}/stores/${store.id}/inventory/${product.id}`,
      owner.token,
    );
    expect(after.body.quantityOnHand).toBe('0.000');
  });

  it('validation: past expiry, incoherent states, illegal transitions are 422', async () => {
    const owner = await makeUser('store_owner');
    const store = await createStore(owner.token);
    const product = await createProduct(owner.token, store.id);

    for (const body of [
      { quantity: '10', expiryDate: addDays(TODAY, -1) }, // available but past expiry
      { quantity: '10', harvestDate: addDays(TODAY, 2), expiryDate: addDays(TODAY, 1) },
      { quantity: '10', remainingQty: '10.001' },
      { quantity: '0' },
      { quantity: 10 },
      { quantity: '10', costPrice: 42.5 },
      { quantity: '10', expiryDate: '2026-02-30' },
      { quantity: '10', status: 'depleted' },
      { quantity: '10', status: 'sold_out' },
    ]) {
      const res = await createBatch(owner.token, store.id, product.id, body);
      expect(res.status, JSON.stringify(body)).toBe(422);
      expect(res.body.code).toBe('VALIDATION_ERROR');
    }

    // The expired delivery, recorded as what it is; expiry today is available.
    const expired = await mustCreateBatch(owner.token, store.id, product.id, {
      quantity: '10',
      expiryDate: addDays(TODAY, -1),
      status: 'expired',
    });
    expect(expired.status).toBe('expired');
    const today = await mustCreateBatch(owner.token, store.id, product.id, {
      quantity: '10',
      expiryDate: TODAY,
    });
    expect(today.status).toBe('available');

    // expired -> depleted is not a move; expired -> available with a
    // still-past expiry is incoherent; correcting the date first works.
    for (const body of [{ status: 'depleted', remainingQty: '0' }, { status: 'available' }]) {
      const res = await call(
        'patch',
        batchPath(store.id, product.id, expired.id),
        owner.token,
      ).send(body);
      expect(res.status, JSON.stringify(body)).toBe(422);
    }
    const revived = await call(
      'patch',
      batchPath(store.id, product.id, expired.id),
      owner.token,
    ).send({ status: 'available', expiryDate: addDays(TODAY, 3) });
    expect(revived.status, JSON.stringify(revived.body)).toBe(200);
    expect(revived.body.status).toBe('available');
  });

  it('list: expiry order, undated last, status filter, keyset walk', async () => {
    const owner = await makeUser('store_owner');
    const store = await createStore(owner.token);
    const product = await createProduct(owner.token, store.id);

    const undated = await mustCreateBatch(owner.token, store.id, product.id, { quantity: '1' });
    const late = await mustCreateBatch(owner.token, store.id, product.id, {
      quantity: '1',
      expiryDate: addDays(TODAY, 10),
    });
    const soon = await mustCreateBatch(owner.token, store.id, product.id, {
      quantity: '1',
      expiryDate: addDays(TODAY, 2),
    });
    const gone = await mustCreateBatch(owner.token, store.id, product.id, {
      quantity: '1',
      expiryDate: addDays(TODAY, 1),
      status: 'expired',
      // expired at create needs a past-or-any expiry; +1 is fine too.
    });

    const page1 = await call('get', `${batchesPath(store.id, product.id)}?limit=3`, owner.token);
    expect(page1.status, JSON.stringify(page1.body)).toBe(200);
    expect(page1.body.items.map((b: Batch) => b.id)).toEqual([gone.id, soon.id, late.id]);
    expect(page1.body.nextCursor).not.toBeNull();
    const page2 = await call(
      'get',
      `${batchesPath(store.id, product.id)}?limit=3&cursor=${page1.body.nextCursor}`,
      owner.token,
    );
    expect(page2.body.items.map((b: Batch) => b.id)).toEqual([undated.id]);
    expect(page2.body.nextCursor).toBeNull();

    const availableOnly = await call(
      'get',
      `${batchesPath(store.id, product.id)}?status=available`,
      owner.token,
    );
    expect(availableOnly.body.items.map((b: Batch) => b.id)).toEqual([
      soon.id,
      late.id,
      undated.id,
    ]);
  });

  it('near-expiry: overdue first, horizon, only available; low-stock list', async () => {
    const owner = await makeUser('store_owner');
    const otherOwner = await makeUser('store_owner');
    const store = await createStore(owner.token);
    const otherStore = await createStore(otherOwner.token);
    const tomato = await createProduct(owner.token, store.id, { nameEn: `Tomato ${RUN}` });
    const potato = await createProduct(owner.token, store.id, { nameEn: `Potato ${RUN}` });
    const otherProduct = await createProduct(otherOwner.token, otherStore.id);

    // Overdue available (the API refuses to create it; the job has
    // not run yet — exactly what the console list must surface).
    const overdue = await insertBatchRow(tomato.id, {
      status: 'available',
      expiryDate: addDays(TODAY, -2),
    });
    const inTwoDays = await mustCreateBatch(owner.token, store.id, potato.id, {
      quantity: '5',
      expiryDate: addDays(TODAY, 2),
    });
    await mustCreateBatch(owner.token, store.id, tomato.id, {
      quantity: '5',
      expiryDate: addDays(TODAY, 30),
    });
    await mustCreateBatch(owner.token, store.id, tomato.id, { quantity: '5' }); // undated
    await insertBatchRow(potato.id, { status: 'depleted', expiryDate: TODAY, remainingQty: '0' });
    await insertBatchRow(potato.id, { status: 'expired', expiryDate: addDays(TODAY, -1) });
    await mustCreateBatch(otherOwner.token, otherStore.id, otherProduct.id, {
      quantity: '5',
      expiryDate: TODAY,
    });

    const week = await call('get', nearExpiryPath(store.id), owner.token);
    expect(week.status, JSON.stringify(week.body)).toBe(200);
    expect(week.body.items.map((b: Batch) => b.id)).toEqual([overdue, inTwoDays.id]);
    expect(week.body.items[0]).toMatchObject({
      productId: tomato.id,
      nameEn: `Tomato ${RUN}`,
      baseUnit: 'kg',
      expiryDate: addDays(TODAY, -2),
    });

    const todayOnly = await call('get', `${nearExpiryPath(store.id)}?days=0`, owner.token);
    expect(todayOnly.body.items.map((b: Batch) => b.id)).toEqual([overdue]);
    const month = await call('get', `${nearExpiryPath(store.id)}?days=30`, owner.token);
    expect(month.body.items).toHaveLength(3);
    const badDays = await call('get', `${nearExpiryPath(store.id)}?days=366`, owner.token);
    expect(badDays.status).toBe(422);

    // Keyset walk over the near-expiry list.
    const first = await call('get', `${nearExpiryPath(store.id)}?days=30&limit=2`, owner.token);
    const second = await call(
      'get',
      `${nearExpiryPath(store.id)}?days=30&limit=2&cursor=${first.body.nextCursor}`,
      owner.token,
    );
    const walked = [...first.body.items, ...second.body.items].map((b: Batch) => b.id);
    expect(new Set(walked).size).toBe(3);

    // The other console list: inventory ?lowStock=true.
    await call('post', `${BASE}/stores/${store.id}/inventory/movements`, owner.token).send({
      productId: tomato.id,
      reason: 'restock',
      quantity: '3',
    });
    await call('patch', `${BASE}/stores/${store.id}/inventory/${tomato.id}`, owner.token).send({
      lowStockThreshold: '5',
    });
    await call('post', `${BASE}/stores/${store.id}/inventory/movements`, owner.token).send({
      productId: potato.id,
      reason: 'restock',
      quantity: '50',
    });
    await call('patch', `${BASE}/stores/${store.id}/inventory/${potato.id}`, owner.token).send({
      lowStockThreshold: '5',
    });
    const low = await call(
      'get',
      `${BASE}/stores/${store.id}/inventory?lowStock=true`,
      owner.token,
    );
    expect(low.status, JSON.stringify(low.body)).toBe(200);
    expect(low.body.items.map((i: { productId: string }) => i.productId)).toEqual([tomato.id]);
    expect(low.body.items[0].lowStock).toBe(true);
    const notLow = await call(
      'get',
      `${BASE}/stores/${store.id}/inventory?lowStock=false`,
      owner.token,
    );
    expect(notLow.body.items.map((i: { productId: string }) => i.productId)).toEqual([potato.id]);
    const badFilter = await call(
      'get',
      `${BASE}/stores/${store.id}/inventory?lowStock=yes`,
      owner.token,
    );
    expect(badFilter.status).toBe(422);
  });

  it('expiry job: flips only available past-expiry, audits, twice-run safe, no spoilage', async () => {
    const owner = await makeUser('store_owner');
    const store = await createStore(owner.token);
    const product = await createProduct(owner.token, store.id);

    const overdue = await insertBatchRow(product.id, {
      status: 'available',
      expiryDate: addDays(TODAY, -1),
      remainingQty: '3.5',
    });
    const expiresToday = await insertBatchRow(product.id, {
      status: 'available',
      expiryDate: TODAY,
    });
    const future = await insertBatchRow(product.id, {
      status: 'available',
      expiryDate: addDays(TODAY, 5),
    });
    const undated = await insertBatchRow(product.id, { status: 'available', expiryDate: null });
    const depleted = await insertBatchRow(product.id, {
      status: 'depleted',
      expiryDate: addDays(TODAY, -1),
      remainingQty: '0',
    });
    const alreadyExpired = await insertBatchRow(product.id, {
      status: 'expired',
      expiryDate: addDays(TODAY, -3),
    });
    const discarded = await insertBatchRow(product.id, {
      status: 'discarded',
      expiryDate: addDays(TODAY, -1),
    });

    const movementsBefore = await helper.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM inventory_movements WHERE product_id = $1',
      [product.id],
    );

    const jobs = app.get(JobsService);
    const first = await jobs.runJob(BATCH_EXPIRY_JOB);
    expect(first.rowsAffected).toBeGreaterThanOrEqual(1);

    const statuses = await helper.query<{ id: string; status: string }>(
      'SELECT id, status FROM stock_batches WHERE product_id = $1',
      [product.id],
    );
    const byId = new Map(statuses.map((row) => [row.id, row.status]));
    expect(byId.get(overdue)).toBe('expired');
    expect(byId.get(expiresToday)).toBe('available');
    expect(byId.get(future)).toBe('available');
    expect(byId.get(undated)).toBe('available');
    expect(byId.get(depleted)).toBe('depleted');
    expect(byId.get(alreadyExpired)).toBe('expired');
    expect(byId.get(discarded)).toBe('discarded');

    // One batch.expire audit row, null actor, remainder on record.
    const audit = await helper.query<{
      actor_user_id: string | null;
      entity_type: string;
      new_data: { remainingQty?: string; expiryDate?: string } | null;
    }>(
      `SELECT actor_user_id, entity_type, new_data FROM audit_logs
        WHERE entity_id = $1 AND action = 'batch.expire'`,
      [overdue],
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]?.actor_user_id).toBeNull();
    expect(audit[0]?.entity_type).toBe('batch');
    expect(audit[0]?.new_data).toMatchObject({
      remainingQty: '3.500',
      expiryDate: addDays(TODAY, -1),
    });

    // G8: no spoilage movement, balances untouched.
    const movementsAfter = await helper.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM inventory_movements WHERE product_id = $1',
      [product.id],
    );
    expect(movementsAfter[0]?.count).toBe(movementsBefore[0]?.count);

    // Twice-run safe: the second run flips and audits nothing.
    const second = await jobs.runJob(BATCH_EXPIRY_JOB);
    expect(second.rowsAffected).toBe(0);
    const auditAfter = await helper.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM audit_logs
        WHERE entity_id = $1 AND action = 'batch.expire'`,
      [overdue],
    );
    expect(auditAfter[0]?.count).toBe('1');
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
    const batch = await mustCreateBatch(owner.token, store.id, product.id, { quantity: '10' });

    for (const path of [
      batchesPath(store.id, product.id),
      batchPath(store.id, product.id, batch.id),
      nearExpiryPath(store.id),
    ]) {
      const res = await call('get', path, staff.token);
      expect(res.status, path).toBe(200);
    }
    expect((await createBatch(staff.token, store.id, product.id, { quantity: '1' })).status).toBe(
      403,
    );
    expect(
      (
        await call('patch', batchPath(store.id, product.id, batch.id), staff.token).send({
          remainingQty: '5',
        })
      ).status,
    ).toBe(403);
    expect(
      (await call('delete', batchPath(store.id, product.id, batch.id), staff.token)).status,
    ).toBe(403);

    const managerBatch = await mustCreateBatch(manager.token, store.id, product.id, {
      quantity: '2',
    });
    expect(managerBatch.status).toBe('available');
    const managerPatch = await call(
      'patch',
      batchPath(store.id, product.id, managerBatch.id),
      manager.token,
    ).send({ remainingQty: '1' });
    expect(managerPatch.status).toBe(200);

    const otherStore = await createStore(otherOwner.token);
    const otherProduct = await createProduct(otherOwner.token, otherStore.id);
    for (const res of [
      await call('get', batchesPath(store.id, product.id), otherOwner.token),
      await call('get', batchPath(store.id, product.id, batch.id), otherOwner.token),
      await call('get', nearExpiryPath(store.id), otherOwner.token),
      await createBatch(otherOwner.token, store.id, product.id, { quantity: '1' }),
      await call('patch', batchPath(store.id, product.id, batch.id), otherOwner.token).send({
        remainingQty: '5',
      }),
      await call('delete', batchPath(store.id, product.id, batch.id), otherOwner.token),
      // Own store, someone else's product/batch ids.
      await call('get', batchesPath(otherStore.id, product.id), otherOwner.token),
      await call('get', batchPath(otherStore.id, otherProduct.id, batch.id), otherOwner.token),
    ]) {
      expect(res.status, JSON.stringify(res.body)).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    }

    expect((await call('get', batchesPath(store.id, product.id), admin.token)).status).toBe(200);
    expect((await createBatch(admin.token, store.id, product.id, { quantity: '1' })).status).toBe(
      201,
    );
    expect((await call('get', batchesPath(store.id, product.id), customer.token)).status).toBe(403);
    expect((await call('get', batchesPath(store.id, product.id))).status).toBe(401);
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

    const noCsrf = await call('post', batchesPath(store.id, product.id))
      .set('Cookie', cookieHeader)
      .send({ quantity: '5' });
    expect(noCsrf.status).toBe(403);
    expect(noCsrf.body.code).toBe('CSRF_INVALID');

    const withCsrf = await call('post', batchesPath(store.id, product.id))
      .set('Cookie', cookieHeader)
      .set('X-CSRF-Token', cookies.get('et_csrf') as string)
      .send({ quantity: '5' });
    expect(withCsrf.status, JSON.stringify(withCsrf.body)).toBe(201);
  });
});
