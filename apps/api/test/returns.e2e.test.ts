import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { TokenService } from '../src/auth/token.service.js';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter.js';
import { API_GLOBAL_PREFIX, GLOBAL_PREFIX_EXEMPT_ROUTES } from '../src/http/routing.js';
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
 * T5.06 returns acceptance, real PostgreSQL + local storage:
 *
 *   - a delivered COD order claimed with a private evidence photo
 *     walks requested → approved → pickup_scheduled → received →
 *     completed (plain staff work the physical walk, never the
 *     decisions), queues a store-credit refund, and an admin
 *     processing it credits the wallet exactly;
 *   - out-of-window, cumulative over-quantity and undelivered
 *     claims are 422 `RETURN_NOT_ELIGIBLE`; a foreign photo cannot
 *     attach; rejection frees the claimed quantity;
 *   - completion respects the paid cap: a refund beyond it
 *     refuses whole and the return stays uncompleted;
 *   - a replacement claim completes into a zero-total replacement
 *     order (fee waived, stock reserved, note-linked), and a
 *     repeat completion conflicts;
 *   - role/CSRF/ownership answers match the matrix.
 *
 * Skips cleanly without `etarkari_test`.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(100, 3),
]);

interface ReturnBody {
  id: string;
  orderId: string;
  status: string;
  resolution: string;
  amount: string;
  refundId: string | null;
  replacementOrderId: string | null;
  replacementOrderNumber: string | null;
  reviewNote: string | null;
  items: Array<{ orderItemId: string; quantity: string; amount: string }>;
  photos: Array<{ uploadId: string | null }>;
}

describeDb('returns (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;
  let keyCounter = 0;
  let adminToken = '';
  let ownerToken = '';
  let managerToken = '';
  let staffToken = '';
  let riderToken = '';
  let riderRowId = '';

  const token = `ret${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  const ids: Record<string, string> = {};

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.115.${(ipCounter % 250) + 1}`;
  }

  function nextKey(): string {
    keyCounter += 1;
    return `${token}-key-${keyCounter}`;
  }

  function call(method: 'get' | 'post' | 'put', path: string, auth?: string) {
    const req = request(app.getHttpServer())[method](path).set('X-Forwarded-For', nextIp());
    if (auth) req.set('Authorization', `Bearer ${auth}`);
    return req;
  }

  async function makeCustomer(): Promise<{ id: string; token: string; addressId: string }> {
    const id = await insertUser(helper, { role: 'customer', phone: uniquePhone() });
    createdUsers.push(id);
    const { token: auth } = await tokens.sign({
      userId: id,
      role: 'customer',
      sessionId: randomUUID(),
    });
    const rows = await helper.query<{ id: string }>(
      `INSERT INTO addresses (user_id, label, recipient_name, recipient_phone,
                              address_text, location)
       VALUES ($1, 'Home', 'Test User', $2, 'Main Road, Kathmandu',
               ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography)
       RETURNING id`,
      [id, uniquePhone()],
    );
    return { id, token: auth, addressId: rows[0].id };
  }

  /** 2 kg tomato (100/kg) + 1 kg potato (40/kg), COD: subtotal 240, fee 50, total 290. */
  async function placeCod(customer: { token: string; addressId: string }): Promise<string> {
    const res = await call('post', `${BASE}/me/orders`, customer.token)
      .set('Idempotency-Key', nextKey())
      .send({
        storeId: ids.main,
        items: [
          { variantId: ids.tomatoKg, quantity: '2' },
          { variantId: ids.potatoKg, quantity: '1' },
        ],
        addressId: customer.addressId,
        paymentMethod: 'cod',
      });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.total).toBe('290.00');
    return res.body.id as string;
  }

  /**
   * Walks an order to delivered through the state machine (the
   * rider flow is Phase 6): weigh everything, assign the fixture
   * rider, verify the handover, deliver — the DB writes the paid
   * COD payment.
   */
  async function deliver(orderId: string): Promise<void> {
    for (const step of ['accepted', 'preparing'] as const) {
      await helper.query('UPDATE orders SET status = $2 WHERE id = $1', [orderId, step]);
    }
    await helper.query('UPDATE order_items SET quantity_fulfilled = quantity WHERE order_id = $1', [
      orderId,
    ]);
    await helper.query("UPDATE orders SET status = 'ready_for_pickup' WHERE id = $1", [orderId]);
    await helper.query("UPDATE orders SET rider_id = $2, status = 'rider_assigned' WHERE id = $1", [
      orderId,
      riderRowId,
    ]);
    await helper.query("UPDATE orders SET status = 'picked_up' WHERE id = $1", [orderId]);
    await helper.query('UPDATE orders SET delivery_verified_at = now() WHERE id = $1', [orderId]);
    await helper.query("UPDATE orders SET status = 'delivered' WHERE id = $1", [orderId]);
  }

  async function orderItemId(orderId: string, variantId: string): Promise<string> {
    const rows = await helper.query<{ id: string }>(
      'SELECT id FROM order_items WHERE order_id = $1 AND variant_id = $2',
      [orderId, variantId],
    );
    return rows[0].id;
  }

  function claim(customer: { token: string }, orderId: string, body: Record<string, unknown>) {
    return call('post', `${BASE}/me/orders/${orderId}/returns`, customer.token).send(body);
  }

  function storeAction(returnId: string, action: string, auth: string, body: object = {}) {
    return call('post', `${BASE}/stores/${ids.main}/returns/${returnId}/${action}`, auth).send(
      body,
    );
  }

  /** Uploads + confirms one return_photo through the real grant flow. */
  async function uploadPhoto(auth: string): Promise<{ uploadId: string; fileKey: string }> {
    const grant = await call('post', `${BASE}/me/uploads`, auth).send({
      purpose: 'return_photo',
      contentType: 'image/png',
      sizeBytes: PNG.length,
    });
    expect(grant.status, JSON.stringify(grant.body)).toBe(201);
    const put = await call('put', grant.body.uploadUrl as string, auth)
      .set('Content-Type', 'image/png')
      .send(PNG);
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    const confirm = await call(
      'post',
      `${BASE}/me/uploads/${grant.body.uploadId}/confirm`,
      auth,
    ).send({});
    expect(confirm.status, JSON.stringify(confirm.body)).toBe(200);
    expect(confirm.body.publicUrl).toBeNull();
    return { uploadId: grant.body.uploadId as string, fileKey: grant.body.fileKey as string };
  }

  async function walletBalance(customerId: string): Promise<string> {
    const rows = await helper.query<{ balance: string }>(
      `SELECT COALESCE((SELECT balance FROM wallets WHERE user_id = $1), 0)::text AS balance`,
      [customerId],
    );
    return Number(rows[0].balance).toFixed(2);
  }

  async function auditActions(returnId: string): Promise<string[]> {
    const rows = await helper.query<{ action: string }>(
      `SELECT action FROM audit_logs
        WHERE entity_type = 'return' AND entity_id = $1
        ORDER BY created_at, id`,
      [returnId],
    );
    return rows.map((row) => row.action);
  }

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-returns-e2e-'));

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = '123456';
    process.env.JWT_ACCESS_SECRET = 'test-jwt-access-secret-at-least-32-bytes-long';
    process.env.JWT_REFRESH_SECRET = 'test-jwt-refresh-secret-at-least-32-bytes-long';
    process.env.HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
    process.env.ENCRYPTION_KEY_VERSION = '1';
    delete process.env.ENCRYPTION_KEY_PREVIOUS;
    delete process.env.ENCRYPTION_KEY_PREVIOUS_VERSIONS;
    process.env.COOKIE_SECURE = 'false';
    delete process.env.COOKIE_DOMAIN;
    delete process.env.REDIS_URL;
    delete process.env.ESEWA_ENABLED;
    delete process.env.KHALTI_ENABLED;
    process.env.STORAGE_PROVIDER = 'local';
    process.env.STORAGE_LOCAL_DIR = storageDir;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    (app as unknown as { set: (key: string, value: unknown) => void }).set('trust proxy', 1);
    app.setGlobalPrefix(API_GLOBAL_PREFIX, { exclude: [...GLOBAL_PREFIX_EXEMPT_ROUTES] });
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    tokens = app.get(TokenService);

    const adminId = await insertUser(helper, { role: 'admin', phone: uniquePhone() });
    ids.owner = await insertUser(helper, { role: 'store_owner', phone: uniquePhone() });
    const managerId = await insertUser(helper, { role: 'store_staff', phone: uniquePhone() });
    const staffId = await insertUser(helper, { role: 'store_staff', phone: uniquePhone() });
    const riderUserId = await insertUser(helper, { role: 'rider', phone: uniquePhone() });
    createdUsers.push(adminId, ids.owner, managerId, staffId, riderUserId);
    const sign = async (id: string, role: string) =>
      (await tokens.sign({ userId: id, role: role as never, sessionId: randomUUID() })).token;
    adminToken = await sign(adminId, 'admin');
    ownerToken = await sign(ids.owner, 'store_owner');
    managerToken = await sign(managerId, 'store_staff');
    staffToken = await sign(staffId, 'store_staff');
    riderToken = await sign(riderUserId, 'rider');

    const riders = await helper.query<{ id: string }>(
      `INSERT INTO riders (user_id, address_text, home_location,
                           citizenship_no_enc, citizenship_no_hash,
                           license_no_enc, license_no_hash, license_expiry,
                           vehicle_type, vehicle_number, kyc_status)
       VALUES ($1, 'Kathmandu', ST_SetSRID(ST_MakePoint(80.59, 28.69), 4326)::geography,
               $2, $3, $4, $5, current_date + 365, 'motorcycle', $6, 'approved')
       RETURNING id`,
      [
        riderUserId,
        Buffer.from(`enc-${token}`),
        Buffer.from(`cit-${token}`),
        Buffer.from(`enc2-${token}`),
        Buffer.from(`lic-${token}`),
        `RET-${token.slice(3)}`,
      ],
    );
    riderRowId = riders[0].id;

    const stores = await helper.query<{ id: string }>(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text,
                           location, status, is_open, min_order_amount,
                           max_delivery_distance_m)
       VALUES ($1, $2, 'तरकारी पसल', $3, $4, 'Main Road, Kathmandu',
               ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography,
               'approved', true, 200, 5000)
       RETURNING id`,
      [ids.owner, `Returns ${token}`, `${token}-main`, uniquePhone()],
    );
    ids.main = stores[0].id;
    await helper.query(
      `INSERT INTO delivery_fee_tiers (store_id, up_to_distance_m, fee) VALUES ($1, 6000, 50)`,
      [ids.main],
    );
    await helper.query(
      `INSERT INTO store_staff (store_id, user_id, role) VALUES ($1, $2, 'manager'), ($1, $3, 'staff')`,
      [ids.main, managerId, staffId],
    );
    for (const [key, nameEn, price] of [
      ['tomatoKg', `Tomato ${token}`, '100'],
      ['potatoKg', `Potato ${token}`, '40'],
    ] as const) {
      const products = await helper.query<{ id: string }>(
        `INSERT INTO products (store_id, name_en, name_ne, base_unit, is_active,
                               is_returnable, is_refundable, return_window_hours)
         VALUES ($1, $2, 'तरकारी', 'kg', true, true, true, 24) RETURNING id`,
        [ids.main, nameEn],
      );
      await helper.query(
        `INSERT INTO inventory_movements (product_id, reason, qty_change)
         VALUES ($1, 'restock', 1000)`,
        [products[0].id],
      );
      const variants = await helper.query<{ id: string }>(
        `INSERT INTO product_variants (product_id, name_en, name_ne, unit, base_qty, price,
                                       allow_fractional, qty_step, min_order_qty, is_active)
         VALUES ($1, 'Per kg', 'प्रति केजी', 'kg', 1, $2, true, 0.25, 0.5, true)
         RETURNING id`,
        [products[0].id, price],
      );
      ids[key] = variants[0].id;
      ids[`${key}Product`] = products[0].id;
    }
  });

  afterAll(async () => {
    await app?.close();
    if (helper !== undefined) {
      await releaseUsers(helper, createdUsers);
      await helper.close();
    }
    await rm(storageDir, { recursive: true, force: true });
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) delete process.env[key];
    }
    Object.assign(process.env, savedEnv);
  });

  it('walks a photo claim to completed and credits the wallet via refund processing', async () => {
    const customer = await makeCustomer();
    const orderId = await placeCod(customer);
    await deliver(orderId);
    const tomatoItem = await orderItemId(orderId, ids.tomatoKg);
    const photo = await uploadPhoto(customer.token);

    // Another customer's photo cannot attach.
    const stranger = await makeCustomer();
    const foreignPhoto = await uploadPhoto(stranger.token);
    const foreign = await claim(customer, orderId, {
      items: [{ orderItemId: tomatoItem, quantity: '1' }],
      reason: 'not_fresh',
      resolution: 'store_credit',
      photoUploadIds: [foreignPhoto.uploadId],
    });
    expect(foreign.status, JSON.stringify(foreign.body)).toBe(422);
    expect(foreign.body.code).toBe('VALIDATION_ERROR');

    const created = await claim(customer, orderId, {
      items: [{ orderItemId: tomatoItem, quantity: '1' }],
      reason: 'not_fresh',
      resolution: 'store_credit',
      description: 'Half the tomatoes were soft',
      photoUploadIds: [photo.uploadId],
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const ret = created.body as ReturnBody;
    expect(ret).toMatchObject({
      status: 'requested',
      resolution: 'store_credit',
      amount: '100.00',
    });
    expect(ret.items).toEqual([
      expect.objectContaining({ orderItemId: tomatoItem, quantity: '1.000', amount: '100.00' }),
    ]);
    expect(ret.photos).toEqual([{ uploadId: photo.uploadId }]);

    // The photo is private: no public fetch, owner/admin download only.
    const publicFetch = await call('get', `${BASE}/uploads/${photo.fileKey}`);
    expect(publicFetch.status).toBe(404);
    const ownerDownload = await call(
      'get',
      `${BASE}/me/uploads/${photo.uploadId}/download`,
      customer.token,
    );
    expect(ownerDownload.status).toBe(200);
    const storeDownload = await call(
      'get',
      `${BASE}/me/uploads/${photo.uploadId}/download`,
      ownerToken,
    );
    expect(storeDownload.status).toBe(404);
    const adminDownload = await call(
      'get',
      `${BASE}/me/uploads/${photo.uploadId}/download`,
      adminToken,
    );
    expect(adminDownload.status).toBe(200);

    // Customer list/detail; the store queue sees it requested.
    const mine = await call('get', `${BASE}/me/returns?status=requested`, customer.token);
    expect(mine.status).toBe(200);
    expect((mine.body.items as ReturnBody[]).map((r) => r.id)).toContain(ret.id);
    const queue = await call(
      'get',
      `${BASE}/stores/${ids.main}/returns?status=requested&limit=100`,
      staffToken,
    );
    expect(queue.status, JSON.stringify(queue.body)).toBe(200);
    expect((queue.body.items as ReturnBody[]).map((r) => r.id)).toContain(ret.id);

    // Plain staff cannot decide; the manager approves.
    expect((await storeAction(ret.id, 'approve', staffToken)).status).toBe(403);
    const approved = await storeAction(ret.id, 'approve', managerToken, { note: 'photo is clear' });
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body).toMatchObject({ status: 'approved', reviewNote: 'photo is clear' });

    // Staff work the physical walk; completion is a decision again.
    expect((await storeAction(ret.id, 'schedule-pickup', staffToken)).body.status).toBe(
      'pickup_scheduled',
    );
    expect((await storeAction(ret.id, 'receive', staffToken)).body.status).toBe('received');
    expect((await storeAction(ret.id, 'complete', staffToken)).status).toBe(403);
    const completed = await storeAction(ret.id, 'complete', ownerToken);
    expect(completed.status, JSON.stringify(completed.body)).toBe(200);
    const done = completed.body as ReturnBody;
    expect(done.status).toBe('completed');
    expect(done.refundId).not.toBeNull();
    expect(done.replacementOrderId).toBeNull();

    // No money yet: the refund is pending in the admin queue.
    expect(await walletBalance(customer.id)).toBe('0.00');
    const refundDetail = await call('get', `${BASE}/admin/refunds/${done.refundId}`, adminToken);
    expect(refundDetail.body).toMatchObject({
      amount: '100.00',
      status: 'pending',
      destination: 'store_credit',
      returnRequestId: ret.id,
    });

    const processed = await call(
      'post',
      `${BASE}/admin/refunds/${done.refundId}/process`,
      adminToken,
    ).send({});
    expect(processed.status, JSON.stringify(processed.body)).toBe(200);
    expect(await walletBalance(customer.id)).toBe('100.00');
    const ledger = await helper.query<{ reason: string; amount: string }>(
      `SELECT reason::text AS reason, amount::text AS amount
         FROM wallet_transactions WHERE user_id = $1`,
      [customer.id],
    );
    expect(ledger).toEqual([{ reason: 'store_credit', amount: '100.00' }]);

    expect(await auditActions(ret.id)).toEqual([
      'return.request',
      'return.approve',
      'return.pickup_schedule',
      'return.receive',
      'return.complete',
    ]);

    // A repeat completion conflicts and queues nothing more.
    const repeat = await storeAction(ret.id, 'complete', ownerToken);
    expect(repeat.status).toBe(409);
    expect(repeat.body.code).toBe('RETURN_STATUS_CONFLICT');
    const refunds = await helper.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM refunds WHERE return_request_id = $1',
      [ret.id],
    );
    expect(refunds[0].count).toBe('1');
  });

  it('refuses out-of-window, cumulative over-quantity and undelivered claims', async () => {
    const customer = await makeCustomer();
    const orderId = await placeCod(customer);
    const tomatoItem = await orderItemId(orderId, ids.tomatoKg);

    // Undelivered first.
    const undelivered = await claim(customer, orderId, {
      items: [{ orderItemId: tomatoItem, quantity: '1' }],
      reason: 'damaged',
      resolution: 'refund',
      photoUploadIds: [],
    });
    expect(undelivered.status).toBe(422);
    expect(undelivered.body.code).toBe('RETURN_NOT_ELIGIBLE');
    expect(undelivered.body.params).toMatchObject({ reason: 'order_not_delivered' });

    await deliver(orderId);

    // Cumulative cap: 1.5 claimed, another 1 exceeds the 2 delivered.
    const first = await claim(customer, orderId, {
      items: [{ orderItemId: tomatoItem, quantity: '1.5' }],
      reason: 'damaged',
      resolution: 'refund',
      photoUploadIds: [],
    });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect(first.body.amount).toBe('150.00');
    const over = await claim(customer, orderId, {
      items: [{ orderItemId: tomatoItem, quantity: '1' }],
      reason: 'damaged',
      resolution: 'refund',
      photoUploadIds: [],
    });
    expect(over.status).toBe(422);
    expect(over.body.code).toBe('RETURN_NOT_ELIGIBLE');
    expect(over.body.params).toMatchObject({ reason: 'quantity_exceeds_purchased' });

    // Rejecting frees the quantity; the customer sees the reason.
    const rejected = await storeAction(first.body.id as string, 'reject', ownerToken, {
      reason: 'tomatoes look fine in the photo',
    });
    expect(rejected.status, JSON.stringify(rejected.body)).toBe(200);
    expect(rejected.body).toMatchObject({
      status: 'rejected',
      reviewNote: 'tomatoes look fine in the photo',
    });
    const reclaimed = await claim(customer, orderId, {
      items: [{ orderItemId: tomatoItem, quantity: '2' }],
      reason: 'damaged',
      resolution: 'refund',
      photoUploadIds: [],
    });
    expect(reclaimed.status, JSON.stringify(reclaimed.body)).toBe(201);

    // Out of window: delivered 25h ago against a 24h window.
    const lateCustomer = await makeCustomer();
    const lateOrder = await placeCod(lateCustomer);
    await deliver(lateOrder);
    await helper.query(
      "UPDATE orders SET delivered_at = now() - interval '25 hours' WHERE id = $1",
      [lateOrder],
    );
    const lateItem = await orderItemId(lateOrder, ids.tomatoKg);
    const late = await claim(lateCustomer, lateOrder, {
      items: [{ orderItemId: lateItem, quantity: '1' }],
      reason: 'not_fresh',
      resolution: 'refund',
      photoUploadIds: [],
    });
    expect(late.status).toBe(422);
    expect(late.body.code).toBe('RETURN_NOT_ELIGIBLE');
    expect(late.body.params).toMatchObject({ reason: 'claim_window_closed' });

    // Another customer's order/return are the ownership 404.
    const stranger = await makeCustomer();
    expect(
      (
        await claim(stranger, orderId, {
          items: [{ orderItemId: tomatoItem, quantity: '0.5' }],
          reason: 'damaged',
          resolution: 'refund',
          photoUploadIds: [],
        })
      ).status,
    ).toBe(404);
    expect((await call('get', `${BASE}/me/returns/${first.body.id}`, stranger.token)).status).toBe(
      404,
    );
  });

  it('completion respects the paid cap and refuses whole', async () => {
    const customer = await makeCustomer();
    const orderId = await placeCod(customer);
    await deliver(orderId);
    const tomatoItem = await orderItemId(orderId, ids.tomatoKg);

    // A prior pending refund of 250 against the 290 paid leaves 40
    // of cap; the 100 return refund cannot queue until it clears.
    const prior = await helper.query<{ id: string }>(
      `INSERT INTO refunds (order_id, amount, reason) VALUES ($1, 250, 'earlier claim')
       RETURNING id`,
      [orderId],
    );
    const created = await claim(customer, orderId, {
      items: [{ orderItemId: tomatoItem, quantity: '1' }],
      reason: 'poor_quality',
      resolution: 'refund',
      photoUploadIds: [],
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const returnId = created.body.id as string;
    // Admin override on the store route.
    expect((await storeAction(returnId, 'approve', adminToken)).status).toBe(200);

    const refused = await storeAction(returnId, 'complete', ownerToken);
    expect(refused.status, JSON.stringify(refused.body)).toBe(409);
    expect(refused.body.code).toBe('PAYMENT_AMOUNT_MISMATCH');
    const after = await call('get', `${BASE}/me/returns/${returnId}`, customer.token);
    expect(after.body).toMatchObject({ status: 'approved', refundId: null });

    // Failing the prior refund frees the cap; completion succeeds.
    const failed = await call('post', `${BASE}/admin/refunds/${prior[0].id}/fail`, adminToken).send(
      { reason: 'duplicate' },
    );
    expect(failed.status, JSON.stringify(failed.body)).toBe(200);
    const completed = await storeAction(returnId, 'complete', ownerToken);
    expect(completed.status, JSON.stringify(completed.body)).toBe(200);
    expect(completed.body).toMatchObject({ status: 'completed', amount: '100.00' });
    expect(completed.body.refundId).not.toBeNull();
  });

  it('replacement completes into a zero-total order with stock reserved', async () => {
    const customer = await makeCustomer();
    const orderId = await placeCod(customer);
    await deliver(orderId);
    const tomatoItem = await orderItemId(orderId, ids.tomatoKg);

    const created = await claim(customer, orderId, {
      items: [{ orderItemId: tomatoItem, quantity: '0.5' }],
      reason: 'damaged',
      resolution: 'replacement',
      photoUploadIds: [],
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.amount).toBe('50.00');
    const returnId = created.body.id as string;
    expect((await storeAction(returnId, 'approve', ownerToken)).status).toBe(200);
    const completed = await storeAction(returnId, 'complete', ownerToken);
    expect(completed.status, JSON.stringify(completed.body)).toBe(200);
    const done = completed.body as ReturnBody;
    expect(done.status).toBe('completed');
    expect(done.refundId).toBeNull();
    expect(done.replacementOrderId).not.toBeNull();
    expect(done.replacementOrderNumber).not.toBeNull();

    const rows = await helper.query<{
      total: string;
      subtotal: string;
      delivery_fee: string;
      delivery_discount: string;
      status: string;
      delivery_instructions: string;
      replacement_return_id: string;
    }>(
      `SELECT total::text AS total, subtotal::text AS subtotal,
              delivery_fee::text AS delivery_fee,
              delivery_discount::text AS delivery_discount,
              status::text AS status, delivery_instructions,
              replacement_return_id
         FROM orders WHERE id = $1`,
      [done.replacementOrderId],
    );
    expect(rows[0]).toMatchObject({
      total: '0.00',
      subtotal: '0.00',
      delivery_fee: '50.00',
      delivery_discount: '50.00',
      status: 'pending',
      replacement_return_id: returnId,
    });
    expect(rows[0].delivery_instructions).toContain(`Replacement for return ${returnId}`);

    const items = await helper.query<{
      quantity: string;
      line_total: string;
      is_returnable: boolean;
      is_refundable: boolean;
    }>(
      `SELECT quantity::text AS quantity, line_total::text AS line_total,
              is_returnable, is_refundable
         FROM order_items WHERE order_id = $1`,
      [done.replacementOrderId],
    );
    expect(items).toEqual([
      { quantity: '0.500', line_total: '0.00', is_returnable: false, is_refundable: false },
    ]);
    const movements = await helper.query<{ reason: string; qty_change: string }>(
      `SELECT reason::text AS reason, qty_change::text AS qty_change
         FROM inventory_movements WHERE order_id = $1`,
      [done.replacementOrderId],
    );
    expect(movements).toEqual([{ reason: 'reservation', qty_change: '0.500' }]);

    // The customer sees the replacement as a zero-total order.
    const detail = await call(
      'get',
      `${BASE}/me/orders/${done.replacementOrderId}`,
      customer.token,
    );
    expect(detail.status, JSON.stringify(detail.body)).toBe(200);
    expect(detail.body.total).toBe('0.00');

    // A repeat completion conflicts; no second replacement exists.
    expect((await storeAction(returnId, 'complete', ownerToken)).status).toBe(409);
    const count = await helper.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM orders WHERE replacement_return_id = $1',
      [returnId],
    );
    expect(count[0].count).toBe('1');
    expect(await auditActions(returnId)).toEqual([
      'return.request',
      'return.approve',
      'return.complete',
    ]);
  });

  it('role, CSRF and cross-store answers', async () => {
    const customer = await makeCustomer();
    const orderId = await placeCod(customer);
    await deliver(orderId);
    const tomatoItem = await orderItemId(orderId, ids.tomatoKg);
    const created = await claim(customer, orderId, {
      items: [{ orderItemId: tomatoItem, quantity: '0.5' }],
      reason: 'other',
      resolution: 'refund',
      photoUploadIds: [],
    });
    const returnId = created.body.id as string;

    // Rider/customer cannot reach the store queue; anonymous 401.
    expect((await call('get', `${BASE}/stores/${ids.main}/returns`, riderToken)).status).toBe(403);
    expect((await call('get', `${BASE}/stores/${ids.main}/returns`, customer.token)).status).toBe(
      403,
    );
    expect((await call('get', `${BASE}/stores/${ids.main}/returns`)).status).toBe(401);
    expect((await call('get', `${BASE}/me/returns`, ownerToken)).status).toBe(403);

    // A store the owner does not belong to is the ownership 404,
    // and so is this return under a different store id.
    const dummyStore = '00000000-0000-4000-8000-000000000001';
    expect((await call('get', `${BASE}/stores/${dummyStore}/returns`, ownerToken)).status).toBe(
      404,
    );
    expect(
      (await call('get', `${BASE}/stores/${dummyStore}/returns/${returnId}`, adminToken)).status,
    ).toBe(404);

    // Cookie without CSRF cannot approve.
    const cookieOnly = await request(app.getHttpServer())
      .post(`${BASE}/stores/${ids.main}/returns/${returnId}/approve`)
      .set('X-Forwarded-For', nextIp())
      .set('Cookie', `et_at=${ownerToken}`)
      .send({});
    expect(cookieOnly.status).toBe(403);
    expect(cookieOnly.body.code).toBe('CSRF_INVALID');
    const after = await call('get', `${BASE}/me/returns/${returnId}`, customer.token);
    expect(after.body.status).toBe('requested');
  });
});
