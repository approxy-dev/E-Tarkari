import 'reflect-metadata';
import { randomBytes, randomUUID } from 'node:crypto';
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
 * T6.09 store-settlement acceptance, real PostgreSQL:
 *
 *   - candidates are exact for delivered orders, refunded ones
 *     included (breakdown + whole-filter summary + period filter
 *     + keyset walk);
 *   - create totals equal the snapshot sums, the refund
 *     deduction derives from processed refunds, replay answers
 *     the original batch and a reused key with another payload
 *     conflicts;
 *   - settling the same order twice is 409 SETTLEMENT_CONFLICT;
 *     another store's order refuses the whole batch;
 *   - process pays and paid is immutable (double-process and
 *     fail-after-paid conflict);
 *   - fail releases the orders for re-settlement, the failed
 *     batch keeping its reason and released items as history;
 *   - the owner and a manager see their own settlements, plain
 *     staff answer 403 and another store's owner 404;
 *   - concurrent creates over overlapping orders: one wins, the
 *     loser conflicts; concurrent same-key creates create +
 *     replay.
 *
 * Fixtures sit in Biratnagar, away from the other rider suites,
 * so dispatch candidates are only this file's rider. Every order
 * totals 150.00 (100 goods + 50 fee); the store snapshot is
 * gross 100.00, commission 10.00 (10%), net 90.00, rider fee
 * 45.00, delivery margin 5.00. Skips cleanly without
 * `etarkari_test`.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const STORE_PIN = { latitude: 26.4525, longitude: 87.2718 };

function digits(length: number): string {
  let out = '';
  while (out.length < length) out += String(Math.floor(Math.random() * 1e9));
  return out.slice(0, length);
}

/** A Kathmandu calendar date offset from today, `YYYY-MM-DD`. */
function kathmanduDate(offsetDays: number): string {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kathmandu',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const shifted = new Date(Date.parse(`${today}T00:00:00.000Z`) + offsetDays * 86_400_000);
  return shifted.toISOString().slice(0, 10);
}

interface StoreFixture {
  storeId: string;
  variantId: string;
  owner: { id: string; token: string };
}

describeDb('store settlement (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const riderIds: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;
  let keyCounter = 0;
  const token = `stl${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  let admin: { id: string; token: string };
  let customer: { id: string; token: string; addressId: string };
  let manager: { id: string; token: string };
  let staff: { id: string; token: string };
  let rider: { userId: string; token: string; riderId: string };
  let storeA: StoreFixture;
  let storeB: StoreFixture;
  const today = kathmanduDate(0);

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.142.${(ipCounter % 250) + 1}`;
  }

  function call(method: 'get' | 'post', path: string, auth?: string) {
    const req = request(app.getHttpServer())[method](path).set('X-Forwarded-For', nextIp());
    if (auth) req.set('Authorization', `Bearer ${auth}`);
    return req;
  }

  async function makeUser(
    role: 'admin' | 'store_owner' | 'store_staff' | 'customer' | 'rider',
  ): Promise<{ id: string; token: string }> {
    const id = await insertUser(helper, { role, phone: uniquePhone() });
    createdUsers.push(id);
    const signed = await tokens.sign({ userId: id, role, sessionId: randomUUID() });
    return { id, token: signed.token };
  }

  async function makeStore(label: string): Promise<StoreFixture> {
    const owner = await makeUser('store_owner');
    const stores = await helper.query<{ id: string }>(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text,
                           location, status, is_open, min_order_amount,
                           max_delivery_distance_m)
       VALUES ($1, $2, 'हिसाब पसल', $3, $4, 'Main Road, Biratnagar',
               ST_SetSRID(ST_MakePoint($5, $6), 4326)::geography,
               'approved', true, 0, 5000)
       RETURNING id`,
      [
        owner.id,
        `Settlement ${label} ${token}`,
        `${token}-${label.toLowerCase()}`,
        uniquePhone(),
        STORE_PIN.longitude,
        STORE_PIN.latitude,
      ],
    );
    const storeId = stores[0].id;
    await helper.query(
      `INSERT INTO delivery_fee_tiers (store_id, up_to_distance_m, fee) VALUES ($1, 3000, 50)`,
      [storeId],
    );
    const products = await helper.query<{ id: string }>(
      `INSERT INTO products (store_id, name_en, name_ne, base_unit, is_active)
       VALUES ($1, $2, 'तरकारी', 'kg', true) RETURNING id`,
      [storeId, `Settlement Tomato ${label} ${token}`],
    );
    await helper.query(
      `INSERT INTO inventory_movements (product_id, reason, qty_change)
       VALUES ($1, 'restock', 1000)`,
      [products[0].id],
    );
    const variants = await helper.query<{ id: string }>(
      `INSERT INTO product_variants (product_id, name_en, name_ne, unit, base_qty, price,
                                     allow_fractional, qty_step, min_order_qty, is_active)
       VALUES ($1, 'Per kg', 'प्रति केजी', 'kg', 1, 100, true, 0.25, 0.5, true)
       RETURNING id`,
      [products[0].id],
    );
    return { storeId, variantId: variants[0].id, owner };
  }

  /** Places an order at a store and walks it to delivered. */
  async function deliver(store: StoreFixture, paymentMethod: 'cod' | 'wallet'): Promise<string> {
    await helper.query(`UPDATE riders SET status = 'offline' WHERE id = ANY($1::uuid[])`, [
      riderIds,
    ]);
    await helper.query(
      `UPDATE riders SET status = 'online',
              current_location = ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography,
              location_updated_at = now()
        WHERE id = $1`,
      [rider.riderId, STORE_PIN.longitude, STORE_PIN.latitude + 0.001],
    );
    keyCounter += 1;
    const placed = await call('post', `${BASE}/me/orders`, customer.token)
      .set('Idempotency-Key', `${token}-key-${keyCounter}`)
      .send({
        storeId: store.storeId,
        items: [{ variantId: store.variantId, quantity: '1' }],
        addressId: customer.addressId,
        paymentMethod,
      });
    expect(placed.status, JSON.stringify(placed.body)).toBe(201);
    const orderId = placed.body.id as string;
    const deliveryCode = placed.body.deliveryCode as string;
    expect(placed.body.total).toBe('150.00');
    for (const action of ['accept', 'preparing']) {
      const res = await call(
        'post',
        `${BASE}/stores/${store.storeId}/orders/${orderId}/${action}`,
        store.owner.token,
      ).send({});
      expect(res.status, `${action}: ${JSON.stringify(res.body)}`).toBe(200);
    }
    const items = await helper.query<{ id: string }>(
      'SELECT id FROM order_items WHERE order_id = $1',
      [orderId],
    );
    const weighed = await request(app.getHttpServer())
      .patch(`${BASE}/stores/${store.storeId}/orders/${orderId}/items/${items[0].id}`)
      .set('X-Forwarded-For', nextIp())
      .set('Authorization', `Bearer ${store.owner.token}`)
      .send({ quantityFulfilled: '1' });
    expect(weighed.status, JSON.stringify(weighed.body)).toBe(200);
    const ready = await call(
      'post',
      `${BASE}/stores/${store.storeId}/orders/${orderId}/ready`,
      store.owner.token,
    ).send({});
    expect(ready.status, JSON.stringify(ready.body)).toBe(200);

    const offers = await call('get', `${BASE}/me/rider/assignments`, rider.token);
    const offer = offers.body.items.find((entry: { orderId: string }) => entry.orderId === orderId);
    expect(offer, `offer for ${orderId}`).toBeDefined();
    const accepted = await call(
      'post',
      `${BASE}/me/rider/assignments/${offer.id}/accept`,
      rider.token,
    ).send({});
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    const picked = await call(
      'post',
      `${BASE}/me/rider/orders/${orderId}/picked-up`,
      rider.token,
    ).send({});
    expect(picked.status, JSON.stringify(picked.body)).toBe(200);
    const verified = await call(
      'post',
      `${BASE}/me/rider/orders/${orderId}/verify-code`,
      rider.token,
    ).send({ code: deliveryCode });
    expect(verified.status, JSON.stringify(verified.body)).toBe(200);
    const delivered = await call(
      'post',
      `${BASE}/me/rider/orders/${orderId}/delivered`,
      rider.token,
    ).send({});
    expect(delivered.status, JSON.stringify(delivered.body)).toBe(200);
    return orderId;
  }

  function candidates(storeId: string, query = '') {
    return call(
      'get',
      `${BASE}/admin/settlements/candidates?storeId=${storeId}${query}`,
      admin.token,
    );
  }

  function createSettlement(body: Record<string, unknown>) {
    return call('post', `${BASE}/admin/settlements`, admin.token).send(body);
  }

  function settlementBody(store: StoreFixture, orderIds: string[], key: string) {
    return {
      storeId: store.storeId,
      orderIds,
      periodStart: today,
      periodEnd: today,
      idempotencyKey: `${token}-${key}`,
    };
  }

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-settlement-e2e-'));

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = '123456';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-at-least-32-bytes-long';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-at-least-32-bytes-long';
    process.env.HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 29).toString('base64');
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

    admin = await makeUser('admin');
    const customerUser = await makeUser('customer');
    const addresses = await helper.query<{ id: string }>(
      `INSERT INTO addresses (user_id, label, recipient_name, recipient_phone,
                              address_text, location)
       VALUES ($1, 'Home', 'Settlement Customer', $2, 'Main Road, Biratnagar',
               ST_SetSRID(ST_MakePoint($3, $4), 4326)::geography)
       RETURNING id`,
      [customerUser.id, uniquePhone(), STORE_PIN.longitude, STORE_PIN.latitude],
    );
    customer = { ...customerUser, addressId: addresses[0].id };
    await helper.query(
      `INSERT INTO wallet_transactions (user_id, amount, reason, created_by)
       VALUES ($1, 10000, 'topup', $1)`,
      [customer.id],
    );

    const riderUser = await makeUser('rider');
    const riders = await helper.query<{ id: string }>(
      `INSERT INTO riders (user_id, address_text, home_location,
                           citizenship_no_enc, citizenship_no_hash,
                           license_no_enc, license_no_hash, license_expiry,
                           vehicle_type, vehicle_number, kyc_status, status,
                           rider_commission_rate, per_delivery_bonus)
       VALUES ($1, 'Biratnagar', ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography,
               $4, $5, $6, $7, '2030-01-15', 'motorcycle', $8, 'approved',
               'offline', 80, 5)
       RETURNING id`,
      [
        riderUser.id,
        STORE_PIN.longitude,
        STORE_PIN.latitude,
        randomBytes(16),
        randomBytes(32),
        randomBytes(16),
        randomBytes(32),
        `STL${digits(8)}`,
      ],
    );
    riderIds.push(riders[0].id);
    rider = { userId: riderUser.id, token: riderUser.token, riderId: riders[0].id };

    storeA = await makeStore('A');
    storeB = await makeStore('B');
    manager = await makeUser('store_staff');
    staff = await makeUser('store_staff');
    await helper.query(
      `INSERT INTO store_staff (store_id, user_id, role) VALUES ($1, $2, 'manager'), ($1, $3, 'staff')`,
      [storeA.storeId, manager.id, staff.id],
    );
  });

  afterAll(async () => {
    await app?.close();
    if (helper !== undefined) {
      await helper.query(
        `UPDATE rider_assignments SET status = 'cancelled', responded_at = now()
          WHERE rider_id = ANY($1::uuid[]) AND status = 'offered'`,
        [riderIds],
      );
      await helper.query(`UPDATE riders SET status = 'offline' WHERE id = ANY($1::uuid[])`, [
        riderIds,
      ]);
      await releaseUsers(helper, createdUsers);
      await helper.close();
    }
    if (storageDir) await rm(storageDir, { recursive: true, force: true });
    process.env = savedEnv;
  });

  it('candidates exact incl. refund, create derives totals, process pays, paid immutable', async () => {
    const orderA1 = await deliver(storeA, 'cod');
    const orderA2 = await deliver(storeA, 'wallet');
    // A processed refund against the wallet order.
    const refunds = await helper.query<{ id: string }>(
      `INSERT INTO refunds (order_id, amount, reason) VALUES ($1, 30, 'damaged goods')
       RETURNING id`,
      [orderA2],
    );
    await helper.query(
      `UPDATE refunds SET status = 'processed', processed_at = now(), processed_by = $2
        WHERE id = $1`,
      [refunds[0].id, admin.id],
    );

    // Candidates: exact breakdown, summary, period filter, keyset.
    const listed = await candidates(storeA.storeId);
    expect(listed.status, JSON.stringify(listed.body)).toBe(200);
    expect(listed.body.summary).toEqual({
      orderCount: 2,
      grossAmount: '200.00',
      commissionAmount: '20.00',
      storeNetAmount: '180.00',
      refundedAmount: '30.00',
      netAfterRefundsAmount: '150.00',
    });
    expect(listed.body.items.map((item: { orderId: string }) => item.orderId)).toEqual([
      orderA1,
      orderA2,
    ]);
    expect(listed.body.items[0]).toMatchObject({
      paymentMethod: 'cod',
      grossAmount: '100.00',
      commissionAmount: '10.00',
      storeNetAmount: '90.00',
      customerTotal: '150.00',
      deliveryFee: '50.00',
      deliveryDiscount: '0.00',
      riderFee: '45.00',
      deliveryMargin: '5.00',
      refundedAmount: '0.00',
      pendingRefundAmount: '0.00',
      netAfterRefundsAmount: '90.00',
    });
    expect(listed.body.items[1]).toMatchObject({
      paymentMethod: 'wallet',
      refundedAmount: '30.00',
      netAfterRefundsAmount: '60.00',
    });
    const inPeriod = await candidates(
      storeA.storeId,
      `&periodStart=${today}&periodEnd=${today}&limit=1`,
    );
    expect(inPeriod.body.items).toHaveLength(1);
    expect(inPeriod.body.nextCursor).not.toBeNull();
    const page2 = await candidates(
      storeA.storeId,
      `&periodStart=${today}&periodEnd=${today}&limit=1&cursor=${inPeriod.body.nextCursor}`,
    );
    expect(page2.body.items[0].orderId).toBe(orderA2);
    expect(page2.body.nextCursor).toBeNull();
    const yesterday = kathmanduDate(-1);
    const outPeriod = await candidates(
      storeA.storeId,
      `&periodStart=${yesterday}&periodEnd=${yesterday}`,
    );
    expect(outPeriod.body.items).toHaveLength(0);
    expect(outPeriod.body.summary.orderCount).toBe(0);

    // Create: refund derived (30), totals equal snapshot sums.
    const body = { ...settlementBody(storeA, [orderA1, orderA2], 'batch-1'), note: 'daily run' };
    const created = await createSettlement(body);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({
      storeId: storeA.storeId,
      periodStart: today,
      periodEnd: today,
      grossAmount: '200.00',
      commissionAmount: '20.00',
      refundAmount: '30.00',
      adjustment: '0.00',
      netAmount: '150.00',
      status: 'pending',
      note: 'daily run',
      failureReason: null,
      ordersCount: 2,
      processedAt: null,
    });
    const settlementId = created.body.id as string;

    const detail = await call('get', `${BASE}/admin/settlements/${settlementId}`, admin.token);
    expect(detail.status, JSON.stringify(detail.body)).toBe(200);
    expect(detail.body.items).toHaveLength(2);
    for (const item of detail.body.items) {
      expect(item).toMatchObject({
        grossAmount: '100.00',
        commissionAmount: '10.00',
        netAmount: '90.00',
        releasedAt: null,
      });
    }

    // Replay answers the original; a different payload conflicts.
    const replay = await createSettlement(body);
    expect(replay.status, JSON.stringify(replay.body)).toBe(200);
    expect(replay.body.id).toBe(settlementId);
    const keyConflict = await createSettlement({ ...body, adjustment: '1.00' });
    expect(keyConflict.status).toBe(409);
    expect(keyConflict.body.code).toBe('IDEMPOTENCY_CONFLICT');

    // Settling the same order twice conflicts, naming it.
    const twice = await createSettlement(settlementBody(storeA, [orderA1], 'batch-twice'));
    expect(twice.status, JSON.stringify(twice.body)).toBe(409);
    expect(twice.body.code).toBe('SETTLEMENT_CONFLICT');
    expect(twice.body.params).toMatchObject({ reason: 'already_settled', orderIds: orderA1 });
    expect((await candidates(storeA.storeId)).body.items).toHaveLength(0);

    // Visibility: owner + manager read, plain staff 403,
    // another store's owner 404, customer role 403.
    const ownerList = await call(
      'get',
      `${BASE}/stores/${storeA.storeId}/settlements`,
      storeA.owner.token,
    );
    expect(ownerList.status, JSON.stringify(ownerList.body)).toBe(200);
    expect(ownerList.body.items.map((item: { id: string }) => item.id)).toContain(settlementId);
    const managerDetail = await call(
      'get',
      `${BASE}/stores/${storeA.storeId}/settlements/${settlementId}`,
      manager.token,
    );
    expect(managerDetail.status, JSON.stringify(managerDetail.body)).toBe(200);
    const staffList = await call(
      'get',
      `${BASE}/stores/${storeA.storeId}/settlements`,
      staff.token,
    );
    expect(staffList.status).toBe(403);
    expect(staffList.body.code).toBe('FORBIDDEN');
    const crossList = await call(
      'get',
      `${BASE}/stores/${storeA.storeId}/settlements`,
      storeB.owner.token,
    );
    expect(crossList.status).toBe(404);
    const crossDetail = await call(
      'get',
      `${BASE}/stores/${storeB.storeId}/settlements/${settlementId}`,
      storeB.owner.token,
    );
    expect(crossDetail.status).toBe(404);
    const customerList = await call(
      'get',
      `${BASE}/stores/${storeA.storeId}/settlements`,
      customer.token,
    );
    expect(customerList.status).toBe(403);

    // Admin queue sees it pending; process pays; paid immutable.
    const queue = await call(
      'get',
      `${BASE}/admin/settlements?status=pending&storeId=${storeA.storeId}`,
      admin.token,
    );
    expect(queue.body.items.map((item: { id: string }) => item.id)).toContain(settlementId);
    const processed = await call(
      'post',
      `${BASE}/admin/settlements/${settlementId}/process`,
      admin.token,
    ).send({ reference: 'TXN-SET-1' });
    expect(processed.status, JSON.stringify(processed.body)).toBe(200);
    expect(processed.body).toMatchObject({ status: 'paid', reference: 'TXN-SET-1' });
    expect(processed.body.processedAt).not.toBeNull();
    const again = await call(
      'post',
      `${BASE}/admin/settlements/${settlementId}/process`,
      admin.token,
    ).send({});
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('SETTLEMENT_STATUS_CONFLICT');
    expect(again.body.params).toMatchObject({ fromStatus: 'paid' });
    const failPaid = await call(
      'post',
      `${BASE}/admin/settlements/${settlementId}/fail`,
      admin.token,
    ).send({ reason: 'too late' });
    expect(failPaid.status).toBe(409);
    expect(failPaid.body.code).toBe('SETTLEMENT_STATUS_CONFLICT');

    // Audit: trigger snapshots beside API decisions, key nowhere.
    const audits = await helper.query<{ action: string; new_data: unknown }>(
      `SELECT action, new_data FROM audit_logs
        WHERE entity_id = $1 AND entity_type IN ('settlement', 'store_payouts')
        ORDER BY id`,
      [settlementId],
    );
    expect(audits.map((row) => row.action)).toEqual([
      'store_payouts.insert',
      'settlement.create',
      'store_payouts.update',
      'settlement.process',
    ]);
    expect(JSON.stringify(audits)).not.toContain(`${token}-batch-1`);
    expect(JSON.stringify(audits)).not.toContain('idempotency_key');
  });

  it('another store’s order refuses the whole batch; fail releases for re-settlement', async () => {
    const orderA3 = await deliver(storeA, 'cod');
    const orderB1 = await deliver(storeB, 'cod');

    const mixed = await createSettlement(settlementBody(storeA, [orderA3, orderB1], 'batch-mixed'));
    expect(mixed.status, JSON.stringify(mixed.body)).toBe(422);
    expect(mixed.body.code).toBe('VALIDATION_ERROR');
    expect(mixed.body.params).toMatchObject({ reason: 'order_other_store', orderIds: orderB1 });
    // Nothing settled: both orders are still candidates.
    expect(
      (await candidates(storeA.storeId)).body.items.map((i: { orderId: string }) => i.orderId),
    ).toEqual([orderA3]);
    expect((await candidates(storeB.storeId)).body.items).toHaveLength(1);

    const created = await createSettlement({
      ...settlementBody(storeA, [orderA3], 'batch-fail'),
      refundAmount: '0.00',
      adjustment: '-5.00',
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({ grossAmount: '100.00', netAmount: '85.00' });
    const failedId = created.body.id as string;

    const failed = await call(
      'post',
      `${BASE}/admin/settlements/${failedId}/fail`,
      admin.token,
    ).send({
      reason: 'bank account mismatch',
    });
    expect(failed.status, JSON.stringify(failed.body)).toBe(200);
    expect(failed.body).toMatchObject({
      status: 'failed',
      failureReason: 'bank account mismatch',
      netAmount: '85.00',
      ordersCount: 1,
    });
    expect(failed.body.processedAt).not.toBeNull();

    // The order is a candidate again; the failed batch is history.
    expect(
      (await candidates(storeA.storeId)).body.items.map((i: { orderId: string }) => i.orderId),
    ).toEqual([orderA3]);
    const ownerDetail = await call(
      'get',
      `${BASE}/stores/${storeA.storeId}/settlements/${failedId}`,
      storeA.owner.token,
    );
    expect(ownerDetail.body.failureReason).toBe('bank account mismatch');
    expect(ownerDetail.body.items[0].releasedAt).not.toBeNull();

    const failAgain = await call(
      'post',
      `${BASE}/admin/settlements/${failedId}/fail`,
      admin.token,
    ).send({
      reason: 'again',
    });
    expect(failAgain.status).toBe(409);
    expect(failAgain.body.code).toBe('SETTLEMENT_STATUS_CONFLICT');
    const processFailed = await call(
      'post',
      `${BASE}/admin/settlements/${failedId}/process`,
      admin.token,
    ).send({});
    expect(processFailed.status).toBe(409);

    // Re-settlement of the released order succeeds and pays.
    const recreated = await createSettlement(settlementBody(storeA, [orderA3], 'batch-retry'));
    expect(recreated.status, JSON.stringify(recreated.body)).toBe(201);
    expect(recreated.body).toMatchObject({ netAmount: '90.00', status: 'pending' });
    const paid = await call(
      'post',
      `${BASE}/admin/settlements/${recreated.body.id}/process`,
      admin.token,
    ).send({});
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    expect(paid.body.status).toBe('paid');
    expect((await candidates(storeA.storeId)).body.items).toHaveLength(0);
  });

  it('concurrent overlapping creates: one wins; same key creates + replays', async () => {
    const orderA4 = await deliver(storeA, 'cod');
    const orderA5 = await deliver(storeA, 'cod');
    const orderA6 = await deliver(storeA, 'cod');

    const [first, second] = await Promise.all([
      createSettlement(settlementBody(storeA, [orderA4, orderA5], 'batch-race-1')),
      createSettlement(settlementBody(storeA, [orderA5, orderA6], 'batch-race-2')),
    ]);
    expect([first.status, second.status].sort()).toEqual([201, 409]);
    const loser = first.status === 409 ? first : second;
    expect(loser.body.code).toBe('SETTLEMENT_CONFLICT');
    expect(loser.body.params.orderIds).toContain(orderA5);

    // Exactly one active item holds the overlap; one order remains.
    const active = await helper.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM store_payout_items
        WHERE order_id = $1 AND released_at IS NULL`,
      [orderA5],
    );
    expect(active[0].count).toBe(1);
    const remaining = (await candidates(storeA.storeId)).body.items as Array<{ orderId: string }>;
    expect(remaining).toHaveLength(1);
    expect([orderA4, orderA6]).toContain(remaining[0].orderId);

    const body = settlementBody(storeA, [remaining[0].orderId], 'batch-race-same-key');
    const [one, two] = await Promise.all([createSettlement(body), createSettlement(body)]);
    expect([one.status, two.status].sort()).toEqual([200, 201]);
    expect(one.body.id).toBe(two.body.id);
    expect((await candidates(storeA.storeId)).body.items).toHaveLength(0);
  });

  it('validation and role guards', async () => {
    const orderA7 = await deliver(storeA, 'cod');

    const noStore = await call('get', `${BASE}/admin/settlements/candidates`, admin.token);
    expect(noStore.status).toBe(422);
    const unknownStore = await candidates('99999999-9999-4999-8999-999999999999');
    expect(unknownStore.status).toBe(404);

    const duplicate = await createSettlement(
      settlementBody(storeA, [orderA7, orderA7], 'batch-dup'),
    );
    expect(duplicate.status).toBe(422);
    const empty = await createSettlement(settlementBody(storeA, [], 'batch-empty'));
    expect(empty.status).toBe(422);
    const inverted = await createSettlement({
      ...settlementBody(storeA, [orderA7], 'batch-inverted'),
      periodStart: today,
      periodEnd: kathmanduDate(-1),
    });
    expect(inverted.status).toBe(422);
    const future = await createSettlement({
      ...settlementBody(storeA, [orderA7], 'batch-future'),
      periodEnd: kathmanduDate(1),
    });
    expect(future.status).toBe(422);
    expect(future.body.params).toMatchObject({ reason: 'period_in_future' });
    const outsidePeriod = await createSettlement({
      ...settlementBody(storeA, [orderA7], 'batch-outside'),
      periodStart: kathmanduDate(-7),
      periodEnd: kathmanduDate(-1),
    });
    expect(outsidePeriod.status).toBe(422);
    expect(outsidePeriod.body.params).toMatchObject({ reason: 'order_outside_period' });
    const bigAdjustment = await createSettlement({
      ...settlementBody(storeA, [orderA7], 'batch-adjustment'),
      adjustment: '100.01',
    });
    expect(bigAdjustment.status).toBe(422);
    expect(bigAdjustment.body.params).toMatchObject({ reason: 'adjustment_exceeds_gross' });
    const negativeNet = await createSettlement({
      ...settlementBody(storeA, [orderA7], 'batch-negative'),
      refundAmount: '90.01',
    });
    expect(negativeNet.status).toBe(422);
    expect(negativeNet.body.params).toMatchObject({ reason: 'net_negative' });

    // An undelivered order cannot settle.
    keyCounter += 1;
    const placed = await call('post', `${BASE}/me/orders`, customer.token)
      .set('Idempotency-Key', `${token}-key-${keyCounter}`)
      .send({
        storeId: storeA.storeId,
        items: [{ variantId: storeA.variantId, quantity: '1' }],
        addressId: customer.addressId,
        paymentMethod: 'cod',
      });
    expect(placed.status, JSON.stringify(placed.body)).toBe(201);
    const undelivered = await createSettlement(
      settlementBody(storeA, [placed.body.id], 'batch-undelivered'),
    );
    expect(undelivered.status).toBe(422);
    expect(undelivered.body.params).toMatchObject({ reason: 'order_not_delivered' });

    const ownerCreate = await call('post', `${BASE}/admin/settlements`, storeA.owner.token).send(
      settlementBody(storeA, [orderA7], 'batch-owner'),
    );
    expect(ownerCreate.status).toBe(403);
    const anonymous = await call('get', `${BASE}/admin/settlements`);
    expect(anonymous.status).toBe(401);

    // The refusals settled nothing; a clean create still works.
    const created = await createSettlement(settlementBody(storeA, [orderA7], 'batch-final'));
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.netAmount).toBe('90.00');
  });
});
