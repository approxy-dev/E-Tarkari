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
 * T6.06 delivery execution acceptance, real PostgreSQL:
 *
 *   - the full COD walk: accept -> current (phone masked, first
 *     name only, no code) -> picked-up (phone full) -> wrong
 *     code `DELIVERY_CODE_INVALID` -> verify -> delivered, with
 *     the DB effects asserted (paid COD payment collected by
 *     the rider, earning row, `v_rider_cod_daily`, rider freed
 *     online, audit rows);
 *   - deliver without verification refused, verify before
 *     pickup refused, another rider's verbs are 404;
 *   - drop re-offers excluding the dropper, who also cannot
 *     pull-claim the dropped order back;
 *   - failed delivery: report keeps `picked_up`, plain staff
 *     cannot confirm, owner confirm cancels with the prepaid
 *     refund queued and the rider freed;
 *   - wallet-paid delivery writes no COD payment duplicate;
 *   - wrong codes spend DB attempts, the per-order bucket
 *     rate-limits, and a spent attempt bound locks even the
 *     correct code.
 *
 * Fixtures sit in Butwal, away from the Kathmandu dispatch,
 * Pokhara pull and Kathmandu suites, so candidates are only
 * this file's riders. Skips cleanly without `etarkari_test`.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
// Butwal; 0.001° of latitude is roughly 111 m.
const STORE_PIN = { latitude: 27.7006, longitude: 83.4483 };
const north = (metres: number) => STORE_PIN.latitude + metres / 111_000;

function digits(length: number): string {
  let out = '';
  while (out.length < length) out += String(Math.floor(Math.random() * 1e9));
  return out.slice(0, length);
}

interface RiderFixture {
  userId: string;
  token: string;
  riderId: string;
}

describeDb('delivery execution (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const riderIds: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;
  let keyCounter = 0;
  const token = `dlv${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  let storeId: string;
  let variantId: string;
  let owner: { id: string; token: string };
  let admin: { id: string; token: string };
  let staff: { id: string; token: string };
  let customer: { id: string; token: string; addressId: string; phone: string };

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.131.${(ipCounter % 250) + 1}`;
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

  async function makeRider(): Promise<RiderFixture> {
    const user = await makeUser('rider');
    const rows = await helper.query<{ id: string }>(
      `INSERT INTO riders (user_id, address_text, home_location,
                           citizenship_no_enc, citizenship_no_hash,
                           license_no_enc, license_no_hash, license_expiry,
                           vehicle_type, vehicle_number, kyc_status, status,
                           rider_commission_rate, per_delivery_bonus)
       VALUES ($1, 'Butwal', ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography,
               $4, $5, $6, $7, '2030-01-15', 'motorcycle', $8, 'approved',
               'offline', 80, 5)
       RETURNING id`,
      [
        user.id,
        STORE_PIN.longitude,
        STORE_PIN.latitude,
        randomBytes(16),
        randomBytes(32),
        randomBytes(16),
        randomBytes(32),
        `DLV${digits(8)}`,
      ],
    );
    riderIds.push(rows[0].id);
    return { userId: user.id, token: user.token, riderId: rows[0].id };
  }

  async function allRidersOffline(): Promise<void> {
    await helper.query(`UPDATE riders SET status = 'offline' WHERE id = ANY($1::uuid[])`, [
      riderIds,
    ]);
  }

  async function configureRider(
    rider: RiderFixture,
    options: { status?: 'online' | 'offline' | 'busy'; metresNorth?: number } = {},
  ): Promise<void> {
    await helper.query(
      `UPDATE riders
          SET status = $2,
              current_location =
                ST_SetSRID(ST_MakePoint($3, $4), 4326)::geography,
              location_updated_at = now()
        WHERE id = $1`,
      [
        rider.riderId,
        options.status ?? 'online',
        STORE_PIN.longitude,
        north(options.metresNorth ?? 100),
      ],
    );
  }

  async function placeOrder(
    paymentMethod: 'cod' | 'wallet' = 'cod',
  ): Promise<{ id: string; deliveryCode: string; total: string }> {
    keyCounter += 1;
    const placed = await call('post', `${BASE}/me/orders`, customer.token)
      .set('Idempotency-Key', `${token}-key-${keyCounter}`)
      .send({
        storeId,
        items: [{ variantId, quantity: '1' }],
        addressId: customer.addressId,
        paymentMethod,
      });
    expect(placed.status, JSON.stringify(placed.body)).toBe(201);
    expect(placed.body.deliveryCode).toMatch(/^\d{4}$/);
    return {
      id: placed.body.id as string,
      deliveryCode: placed.body.deliveryCode as string,
      total: placed.body.total as string,
    };
  }

  /** Places an order and walks it to ready; dispatch fires on ready. */
  async function readyOrder(paymentMethod: 'cod' | 'wallet' = 'cod') {
    const order = await placeOrder(paymentMethod);
    for (const action of ['accept', 'preparing']) {
      const res = await call(
        'post',
        `${BASE}/stores/${storeId}/orders/${order.id}/${action}`,
        owner.token,
      ).send({});
      expect(res.status, `${action}: ${JSON.stringify(res.body)}`).toBe(200);
    }
    const items = await helper.query<{ id: string }>(
      'SELECT id FROM order_items WHERE order_id = $1',
      [order.id],
    );
    const weighed = await request(app.getHttpServer())
      .patch(`${BASE}/stores/${storeId}/orders/${order.id}/items/${items[0].id}`)
      .set('X-Forwarded-For', nextIp())
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ quantityFulfilled: '1' });
    expect(weighed.status, JSON.stringify(weighed.body)).toBe(200);
    const ready = await call(
      'post',
      `${BASE}/stores/${storeId}/orders/${order.id}/ready`,
      owner.token,
    ).send({});
    expect(ready.status, JSON.stringify(ready.body)).toBe(200);
    return order;
  }

  /** The rider's open offer on an order, accepted through the API. */
  async function acceptOffer(rider: RiderFixture, orderId: string): Promise<void> {
    const offers = await call('get', `${BASE}/me/rider/assignments`, rider.token);
    expect(offers.status, JSON.stringify(offers.body)).toBe(200);
    const offer = offers.body.items.find((entry: { orderId: string }) => entry.orderId === orderId);
    expect(offer, `offer for ${orderId}`).toBeDefined();
    const accepted = await call(
      'post',
      `${BASE}/me/rider/assignments/${offer.id}/accept`,
      rider.token,
    ).send({});
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    expect(accepted.body.orderStatus).toBe('rider_assigned');
  }

  async function auditsOf(orderId: string) {
    return helper.query<{ action: string; actor_user_id: string | null; new_data: unknown }>(
      `SELECT action, actor_user_id, new_data FROM audit_logs
        WHERE entity_type = 'order' AND entity_id = $1
        ORDER BY id`,
      [orderId],
    );
  }

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-delivery-e2e-'));

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = '123456';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-at-least-32-bytes-long';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-at-least-32-bytes-long';
    process.env.HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 19).toString('base64');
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

    owner = await makeUser('store_owner');
    admin = await makeUser('admin');
    staff = await makeUser('store_staff');
    const customerUser = await makeUser('customer');
    const phone = uniquePhone();
    const addresses = await helper.query<{ id: string }>(
      `INSERT INTO addresses (user_id, label, recipient_name, recipient_phone,
                              address_text, location)
       VALUES ($1, 'Home', 'Delivery Customer', $2, 'Traffic Chowk, Butwal',
               ST_SetSRID(ST_MakePoint($3, $4), 4326)::geography)
       RETURNING id`,
      [customerUser.id, phone, STORE_PIN.longitude, STORE_PIN.latitude],
    );
    customer = { ...customerUser, addressId: addresses[0].id, phone };
    await helper.query(
      `INSERT INTO wallet_transactions (user_id, amount, reason, created_by)
       VALUES ($1, 5000, 'topup', $1)`,
      [customer.id],
    );

    const stores = await helper.query<{ id: string }>(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text,
                           location, status, is_open, min_order_amount,
                           max_delivery_distance_m)
       VALUES ($1, 'Delivery Store', 'डेलिभरी पसल', $2, $3, 'Traffic Chowk, Butwal',
               ST_SetSRID(ST_MakePoint($4, $5), 4326)::geography,
               'approved', true, 0, 5000)
       RETURNING id`,
      [owner.id, `${token}-store`, uniquePhone(), STORE_PIN.longitude, STORE_PIN.latitude],
    );
    storeId = stores[0].id;
    await helper.query(
      `INSERT INTO store_staff (store_id, user_id, role) VALUES ($1, $2, 'staff')`,
      [storeId, staff.id],
    );
    await helper.query(
      `INSERT INTO delivery_fee_tiers (store_id, up_to_distance_m, fee) VALUES ($1, 3000, 50)`,
      [storeId],
    );
    const products = await helper.query<{ id: string }>(
      `INSERT INTO products (store_id, name_en, name_ne, base_unit, is_active)
       VALUES ($1, $2, 'तरकारी', 'kg', true) RETURNING id`,
      [storeId, `Delivery Tomato ${token}`],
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
    variantId = variants[0].id;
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

  it('full COD walk: masked phone, verify gate, DB effects at delivery', async () => {
    const rider = await makeRider();
    const other = await makeRider();
    await allRidersOffline();
    await configureRider(rider, { metresNorth: 100 });
    const order = await readyOrder('cod');
    await acceptOffer(rider, order.id);
    await configureRider(other, { metresNorth: 200 });

    // Current: masked phone, first name only, COD to collect, no code.
    const current = await call('get', `${BASE}/me/rider/orders/current`, rider.token);
    expect(current.status, JSON.stringify(current.body)).toBe(200);
    expect(current.body).toMatchObject({
      orderId: order.id,
      status: 'rider_assigned',
      store: { id: storeId, nameEn: 'Delivery Store' },
      paymentMethod: 'cod',
      orderTotal: '150.00',
      codAmountToCollect: '150.00',
      riderFeeEstimate: '45.00',
      itemCount: 1,
      deliveryVerifiedAt: null,
      deliveryFailure: null,
    });
    expect(current.body.dropOff.customerFirstName).toBe('Delivery');
    expect(current.body.dropOff.customerPhoneMasked).toBe(true);
    expect(current.body.dropOff.customerPhone).toMatch(/^\+\d{3}\*{8}\d{3}$/);
    expect(JSON.stringify(current.body)).not.toContain(customer.phone);
    expect(JSON.stringify(current.body)).not.toContain('Customer');
    expect(current.body).not.toHaveProperty('deliveryCode');

    // Another rider: no current order, and every verb is 404.
    expect((await call('get', `${BASE}/me/rider/orders/current`, other.token)).status).toBe(404);
    for (const verb of ['picked-up', 'delivered', 'drop']) {
      const res = await call(
        'post',
        `${BASE}/me/rider/orders/${order.id}/${verb}`,
        other.token,
      ).send({});
      expect(res.status, verb).toBe(404);
    }
    const foreignVerify = await call(
      'post',
      `${BASE}/me/rider/orders/${order.id}/verify-code`,
      other.token,
    ).send({ code: order.deliveryCode });
    expect(foreignVerify.status).toBe(404);

    // Verify and deliver both refuse before pickup.
    const earlyVerify = await call(
      'post',
      `${BASE}/me/rider/orders/${order.id}/verify-code`,
      rider.token,
    ).send({ code: order.deliveryCode });
    expect(earlyVerify.status).toBe(409);
    expect(earlyVerify.body.code).toBe('INVALID_ORDER_STATE');
    const earlyDeliver = await call(
      'post',
      `${BASE}/me/rider/orders/${order.id}/delivered`,
      rider.token,
    ).send({});
    expect(earlyDeliver.status).toBe(409);

    // Pickup unmasks the phone.
    const picked = await call(
      'post',
      `${BASE}/me/rider/orders/${order.id}/picked-up`,
      rider.token,
    ).send({});
    expect(picked.status, JSON.stringify(picked.body)).toBe(200);
    expect(picked.body.status).toBe('picked_up');
    expect(picked.body.dropOff.customerPhone).toBe(customer.phone);
    expect(picked.body.dropOff.customerPhoneMasked).toBe(false);
    expect(picked.body.pickedUpAt).not.toBeNull();

    // Deliver without verification is refused distinctly.
    const unverified = await call(
      'post',
      `${BASE}/me/rider/orders/${order.id}/delivered`,
      rider.token,
    ).send({});
    expect(unverified.status).toBe(409);
    expect(unverified.body.code).toBe('DELIVERY_CODE_NOT_VERIFIED');

    // A wrong code spends an attempt; the correct code verifies.
    const wrongCode = order.deliveryCode === '0000' ? '0001' : '0000';
    const wrong = await call(
      'post',
      `${BASE}/me/rider/orders/${order.id}/verify-code`,
      rider.token,
    ).send({ code: wrongCode });
    expect(wrong.status).toBe(422);
    expect(wrong.body.code).toBe('DELIVERY_CODE_INVALID');
    expect(wrong.body.params.attemptsRemaining).toBe(9);
    const attempts = await helper.query<{ delivery_code_attempts: number }>(
      'SELECT delivery_code_attempts FROM orders WHERE id = $1',
      [order.id],
    );
    expect(attempts[0].delivery_code_attempts).toBe(1);

    const verified = await call(
      'post',
      `${BASE}/me/rider/orders/${order.id}/verify-code`,
      rider.token,
    ).send({ code: order.deliveryCode });
    expect(verified.status, JSON.stringify(verified.body)).toBe(200);
    expect(verified.body.deliveryVerifiedAt).not.toBeNull();
    const reverified = await call(
      'post',
      `${BASE}/me/rider/orders/${order.id}/verify-code`,
      rider.token,
    ).send({ code: wrongCode });
    expect(reverified.status).toBe(200);

    // Delivered: DB effects read back.
    const delivered = await call(
      'post',
      `${BASE}/me/rider/orders/${order.id}/delivered`,
      rider.token,
    ).send({});
    expect(delivered.status, JSON.stringify(delivered.body)).toBe(200);
    expect(delivered.body).toMatchObject({
      status: 'delivered',
      paymentMethod: 'cod',
      paymentStatus: 'paid',
      orderTotal: '150.00',
      codCollectedAmount: '150.00',
      riderFee: '45.00',
      riderStatus: 'online',
    });

    const payments = await helper.query<{
      method: string;
      amount: string;
      status: string;
      collected_by_rider: string | null;
    }>(
      `SELECT method, amount::text AS amount, status, collected_by_rider
         FROM payments WHERE order_id = $1`,
      [order.id],
    );
    expect(payments).toEqual([
      { method: 'cod', amount: '150.00', status: 'paid', collected_by_rider: rider.riderId },
    ]);
    const earnings = await helper.query<{ base_fee: string; total_amount: string }>(
      `SELECT base_fee::text AS base_fee, total_amount::text AS total_amount
         FROM rider_earnings WHERE order_id = $1`,
      [order.id],
    );
    expect(earnings).toEqual([{ base_fee: '45.00', total_amount: '45.00' }]);
    const codDaily = await helper.query<{ orders: string; cod_collected: string }>(
      `SELECT orders::text AS orders, cod_collected::text AS cod_collected
         FROM v_rider_cod_daily WHERE rider_id = $1`,
      [rider.riderId],
    );
    expect(codDaily).toHaveLength(1);
    expect(codDaily[0]).toMatchObject({ orders: '1', cod_collected: '150.00' });
    const riderRows = await helper.query<{ status: string; total_deliveries: number }>(
      'SELECT status, total_deliveries FROM riders WHERE id = $1',
      [rider.riderId],
    );
    expect(riderRows[0]).toEqual({ status: 'online', total_deliveries: 1 });
    expect((await call('get', `${BASE}/me/rider/orders/current`, rider.token)).status).toBe(404);

    // Repeat delivered is idempotent: one payment, one earning.
    const repeat = await call(
      'post',
      `${BASE}/me/rider/orders/${order.id}/delivered`,
      rider.token,
    ).send({});
    expect(repeat.status).toBe(200);
    const counts = await helper.query<{ payments: string; earnings: string }>(
      `SELECT (SELECT count(*) FROM payments WHERE order_id = $1)::text AS payments,
              (SELECT count(*) FROM rider_earnings WHERE order_id = $1)::text AS earnings`,
      [order.id],
    );
    expect(counts[0]).toEqual({ payments: '1', earnings: '1' });

    const actions = (await auditsOf(order.id)).map((row) => row.action);
    expect(actions).toContain('order.pickup');
    expect(actions.filter((action) => action === 'order.delivery_code_verify')).toHaveLength(2);
    expect(actions.filter((action) => action === 'order.deliver')).toHaveLength(1);
    const auditJson = JSON.stringify(await auditsOf(order.id));
    expect(auditJson).not.toContain(order.deliveryCode);
    expect(auditJson).not.toContain(customer.phone);
  });

  it('drop re-offers excluding the dropper, who cannot pull it back', async () => {
    const dropper = await makeRider();
    const next = await makeRider();
    await allRidersOffline();
    await configureRider(dropper, { metresNorth: 100 });
    const order = await readyOrder('cod');
    await acceptOffer(dropper, order.id);
    await configureRider(next, { metresNorth: 200 });

    const dropped = await call(
      'post',
      `${BASE}/me/rider/orders/${order.id}/drop`,
      dropper.token,
    ).send({ reason: 'bike broke' });
    expect(dropped.status, JSON.stringify(dropped.body)).toBe(200);
    expect(dropped.body).toMatchObject({ status: 'ready_for_pickup', riderStatus: 'online' });
    expect(dropped.body.reofferedCount).toBeGreaterThanOrEqual(1);

    const assignments = await helper.query<{
      rider_id: string;
      status: string;
      cancel_reason: string | null;
    }>(
      `SELECT rider_id, status, cancel_reason FROM rider_assignments
        WHERE order_id = $1 ORDER BY offered_at, id`,
      [order.id],
    );
    expect(assignments.find((row) => row.rider_id === dropper.riderId)).toMatchObject({
      status: 'cancelled',
      cancel_reason: 'rider_drop',
    });
    expect(assignments.find((row) => row.rider_id === next.riderId)?.status).toBe('offered');
    const orderRows = await helper.query<{ status: string; rider_id: string | null }>(
      'SELECT status, rider_id FROM orders WHERE id = $1',
      [order.id],
    );
    expect(orderRows[0]).toEqual({ status: 'ready_for_pickup', rider_id: null });

    // Pull excludes the dropped order for the dropper, and a
    // direct claim refuses it too.
    const list = await call('get', `${BASE}/me/rider/available-orders`, dropper.token);
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    expect(list.body.items.some((entry: { orderId: string }) => entry.orderId === order.id)).toBe(
      false,
    );
    const reclaim = await call(
      'post',
      `${BASE}/me/rider/available-orders/${order.id}/claim`,
      dropper.token,
    ).send({});
    expect(reclaim.status).toBe(409);
    expect(reclaim.body.code).toBe('ASSIGNMENT_NOT_AVAILABLE');
    expect(reclaim.body.params.reason).toBe('previously_dropped');

    // The next rider takes it through the re-offer.
    await acceptOffer(next, order.id);
    const current = await call('get', `${BASE}/me/rider/orders/current`, next.token);
    expect(current.body.orderId).toBe(order.id);

    const actions = (await auditsOf(order.id)).map((row) => row.action);
    expect(actions).toContain('order.drop');
  });

  it('failed delivery: report, staff refused, owner confirm cancels + refund', async () => {
    const rider = await makeRider();
    await allRidersOffline();
    await configureRider(rider, { metresNorth: 100 });
    const order = await readyOrder('wallet');
    await acceptOffer(rider, order.id);
    const picked = await call(
      'post',
      `${BASE}/me/rider/orders/${order.id}/picked-up`,
      rider.token,
    ).send({});
    expect(picked.status).toBe(200);
    expect(picked.body.codAmountToCollect).toBe('0.00');

    // No drop after pickup.
    const drop = await call('post', `${BASE}/me/rider/orders/${order.id}/drop`, rider.token).send(
      {},
    );
    expect(drop.status).toBe(409);
    expect(drop.body.params.reason).toBe('drop_after_pickup');

    // Confirm with no report refuses.
    const unreported = await call(
      'post',
      `${BASE}/stores/${storeId}/orders/${order.id}/failed-delivery/confirm`,
      owner.token,
    ).send({});
    expect(unreported.status).toBe(409);
    expect(unreported.body.params.reason).toBe('delivery_failure_not_reported');

    const reported = await call(
      'post',
      `${BASE}/me/rider/orders/${order.id}/failed`,
      rider.token,
    ).send({ reason: 'customer unreachable' });
    expect(reported.status, JSON.stringify(reported.body)).toBe(200);
    expect(reported.body.status).toBe('picked_up');
    expect(reported.body.deliveryFailure.reason).toBe('customer unreachable');

    // Plain staff cannot confirm a cancellation.
    const staffConfirm = await call(
      'post',
      `${BASE}/stores/${storeId}/orders/${order.id}/failed-delivery/confirm`,
      staff.token,
    ).send({});
    expect(staffConfirm.status).toBe(403);

    const confirmed = await call(
      'post',
      `${BASE}/stores/${storeId}/orders/${order.id}/failed-delivery/confirm`,
      owner.token,
    ).send({});
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
    expect(confirmed.body).toMatchObject({
      status: 'cancelled',
      cancellationReason: 'customer unreachable',
      paymentMethod: 'wallet',
      refundQueuedAmount: '150.00',
      riderStatus: 'online',
    });

    const refunds = await helper.query<{ amount: string; status: string; reason: string }>(
      `SELECT amount::text AS amount, status, reason FROM refunds WHERE order_id = $1`,
      [order.id],
    );
    expect(refunds).toEqual([{ amount: '150.00', status: 'pending', reason: 'order cancelled' }]);
    const assignments = await helper.query<{ status: string; cancel_reason: string | null }>(
      `SELECT status, cancel_reason FROM rider_assignments
        WHERE order_id = $1 AND rider_id = $2`,
      [order.id, rider.riderId],
    );
    expect(assignments).toEqual([{ status: 'cancelled', cancel_reason: 'delivery_failed' }]);
    expect((await call('get', `${BASE}/me/rider/orders/current`, rider.token)).status).toBe(404);

    // Repeat confirm is idempotent; one refund only.
    const repeat = await call(
      'post',
      `${BASE}/stores/${storeId}/orders/${order.id}/failed-delivery/confirm`,
      owner.token,
    ).send({});
    expect(repeat.status).toBe(200);
    expect(repeat.body.refundQueuedAmount).toBe('150.00');
    const refundCount = await helper.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM refunds WHERE order_id = $1',
      [order.id],
    );
    expect(refundCount[0].count).toBe('1');

    const actions = (await auditsOf(order.id)).map((row) => row.action);
    expect(actions).toContain('order.delivery_failure_report');
    expect(actions.filter((action) => action === 'order.delivery_failure_confirm')).toHaveLength(1);
  });

  it('wallet delivery writes no COD duplicate; attempts bucket and lock', async () => {
    const rider = await makeRider();
    await allRidersOffline();
    await configureRider(rider, { metresNorth: 100 });
    const walletOrder = await readyOrder('wallet');
    await acceptOffer(rider, walletOrder.id);
    await call('post', `${BASE}/me/rider/orders/${walletOrder.id}/picked-up`, rider.token).send({});
    const verified = await call(
      'post',
      `${BASE}/me/rider/orders/${walletOrder.id}/verify-code`,
      rider.token,
    ).send({ code: walletOrder.deliveryCode });
    expect(verified.status).toBe(200);
    const delivered = await call(
      'post',
      `${BASE}/me/rider/orders/${walletOrder.id}/delivered`,
      rider.token,
    ).send({});
    expect(delivered.status, JSON.stringify(delivered.body)).toBe(200);
    expect(delivered.body).toMatchObject({
      paymentMethod: 'wallet',
      paymentStatus: 'paid',
      codCollectedAmount: '0.00',
      riderFee: '45.00',
    });
    const payments = await helper.query<{ method: string; status: string }>(
      'SELECT method, status FROM payments WHERE order_id = $1',
      [walletOrder.id],
    );
    expect(payments).toEqual([{ method: 'wallet', status: 'paid' }]);

    // Wrong-code probing: five judged tries, then the bucket.
    const codOrder = await readyOrder('cod');
    await acceptOffer(rider, codOrder.id);
    await call('post', `${BASE}/me/rider/orders/${codOrder.id}/picked-up`, rider.token).send({});
    const wrongCode = codOrder.deliveryCode === '0000' ? '0001' : '0000';
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const wrong = await call(
        'post',
        `${BASE}/me/rider/orders/${codOrder.id}/verify-code`,
        rider.token,
      ).send({ code: wrongCode });
      expect(wrong.status, `attempt ${attempt + 1}`).toBe(422);
      expect(wrong.body.code).toBe('DELIVERY_CODE_INVALID');
    }
    const limited = await call(
      'post',
      `${BASE}/me/rider/orders/${codOrder.id}/verify-code`,
      rider.token,
    ).send({ code: codOrder.deliveryCode });
    expect(limited.status).toBe(429);
    expect(limited.body.code).toBe('RATE_LIMITED');
    const attempts = await helper.query<{ delivery_code_attempts: number }>(
      'SELECT delivery_code_attempts FROM orders WHERE id = $1',
      [codOrder.id],
    );
    expect(attempts[0].delivery_code_attempts).toBe(5);

    // A spent attempt bound locks even the correct code; the
    // failed-delivery path (admin confirm) is the exit.
    await helper.query('UPDATE orders SET delivery_code_attempts = 10 WHERE id = $1', [
      codOrder.id,
    ]);
    const locked = await call(
      'post',
      `${BASE}/me/rider/orders/${codOrder.id}/verify-code`,
      rider.token,
    ).send({ code: codOrder.deliveryCode });
    expect(locked.status).toBe(429);
    expect(locked.body.code).toBe('DELIVERY_CODE_LOCKED');

    const reported = await call(
      'post',
      `${BASE}/me/rider/orders/${codOrder.id}/failed`,
      rider.token,
    ).send({ reason: 'delivery code locked' });
    expect(reported.status).toBe(200);
    const confirmed = await call(
      'post',
      `${BASE}/stores/${storeId}/orders/${codOrder.id}/failed-delivery/confirm`,
      admin.token,
    ).send({ reason: 'code verification locked' });
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
    expect(confirmed.body).toMatchObject({
      status: 'cancelled',
      cancellationReason: 'code verification locked',
      refundQueuedAmount: null,
      riderStatus: 'online',
    });
  });
});
