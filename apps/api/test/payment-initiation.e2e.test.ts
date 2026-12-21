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
 * T5.02 initiation + T5.03 stub acceptance over real HTTP against
 * real PostgreSQL:
 *
 *   - disabled `esewa`/`khalti` initiation answers 501 `NOT_IMPLEMENTED`
 *     and rolls back whole: no payment row, no method switch, the
 *     order unpaid and still the COD order it was (the accept
 *     guard arms only once a real adapter switches the method);
 *     the webhook stub refuses 501 and an unknown provider 404s;
 *   - parallel double-submit with one key creates one payment
 *     (wallet, the method that pays today);
 *   - `cod` is refused `ORDER_NOT_PAYABLE` with guidance, a
 *     missing key and a client `amount` are 422;
 *   - `wallet` pays a pending COD order: exact ledger debit, paid
 *     payment, order paid and method switched — and a later
 *     under-weigh queues the weight-adjustment refund the switch
 *     enables; insufficient balance rolls back whole, a seeded
 *     pending attempt and the method included;
 *   - the amount after a weigh adjustment is the adjusted total;
 *   - a failed attempt can be retried (provider retry still 501,
 *     wallet pays); paid/cancelled orders refuse;
 *   - foreign order 404 on both operations, anonymous 401, rider
 *     403, cookie without CSRF 403.
 *
 * The pending-provider happy path (replay/reuse/supersede, the
 * accept block, webhook marking paid) is proven with a simulated
 * adapter in `payment-webhook.e2e.test.ts`, since the real
 * adapters are stubs until T11.05.
 *
 * Amounts assert against the order's own total, because another
 * suite's live platform auto-offer may legitimately discount a
 * no-code order in the parallel unit run. Skips cleanly without
 * `etarkari_test`.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const CODE = '123456';
const HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';

interface OrderBody {
  id: string;
  status: string;
  paymentMethod: string;
  paymentStatus: string;
  total: string;
}

interface PaymentBody {
  id: string;
  orderId: string;
  purpose: string;
  method: string;
  status: string;
  amount: string;
  provider: string | null;
  redirect: unknown;
  createdAt: string;
  paidAt: string | null;
}

describeDb('payment initiation (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;
  let keyCounter = 0;

  const token = `pay${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  const ids: Record<string, string> = {};
  let ownerToken = '';
  let riderToken = '';

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.109.${(ipCounter % 250) + 1}`;
  }

  function nextKey(): string {
    keyCounter += 1;
    return `${token}-key-${keyCounter}`;
  }

  function call(method: 'get' | 'post' | 'patch', path: string, auth?: string) {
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

  /** 2 kg tomato + 1 kg potato, COD: the pending order initiation pays. */
  async function placeCod(customer: { token: string; addressId: string }): Promise<OrderBody> {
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
    return res.body as OrderBody;
  }

  function initiate(auth: string, orderId: string, method: string, key: string | null = nextKey()) {
    const req = call('post', `${BASE}/me/orders/${orderId}/payments`, auth);
    if (key !== null) req.set('Idempotency-Key', key);
    return req.send({ method });
  }

  async function initiateOk(
    auth: string,
    orderId: string,
    method: string,
    key?: string,
  ): Promise<PaymentBody> {
    const res = await initiate(auth, orderId, method, key ?? nextKey());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as PaymentBody;
  }

  async function orderRow(orderId: string) {
    const rows = await helper.query<{
      status: string;
      payment_method: string;
      payment_status: string;
      total: string;
    }>(
      `SELECT status, payment_method, payment_status, total::text AS total
         FROM orders WHERE id = $1`,
      [orderId],
    );
    return rows[0];
  }

  async function countRows(sql: string, params: unknown[]): Promise<number> {
    const rows = await helper.query<{ count: string }>(sql, params);
    return Number(rows[0].count);
  }

  async function fundWallet(customerId: string, amount: string): Promise<void> {
    await helper.query(
      `INSERT INTO wallet_transactions (user_id, amount, reason, created_by)
       VALUES ($1, $2, 'topup', $1)`,
      [customerId, amount],
    );
  }

  /**
   * A pending provider attempt as a live adapter (or the T5.02-era
   * local provider) would have left it, seeded directly because
   * the stub adapters refuse to create one. Switches the order
   * method to match, as initiation would have.
   */
  async function seedPendingAttempt(
    customerId: string,
    order: OrderBody,
    method: 'esewa' | 'khalti',
  ): Promise<string> {
    const rows = await helper.query<{ id: string }>(
      `INSERT INTO payments (order_id, user_id, purpose, method, amount, status,
                             provider, idempotency_key)
       VALUES ($1, $2, 'order', $3::payment_method, $4, 'pending', $3, $5)
       RETURNING id`,
      [order.id, customerId, method, order.total, nextKey()],
    );
    await helper.query(`UPDATE orders SET payment_method = $2 WHERE id = $1`, [order.id, method]);
    return rows[0].id;
  }

  async function walletBalance(customerId: string): Promise<string> {
    const rows = await helper.query<{ balance: string }>(
      `SELECT COALESCE((SELECT balance FROM wallets WHERE user_id = $1), 0)::text AS balance`,
      [customerId],
    );
    return rows[0].balance;
  }

  function act(orderId: string, action: string) {
    return call('post', `${BASE}/stores/${ids.main}/orders/${orderId}/${action}`, ownerToken).send(
      {},
    );
  }

  async function weighOk(orderId: string, variantId: string, quantityFulfilled: string) {
    const items = await helper.query<{ id: string }>(
      'SELECT id FROM order_items WHERE order_id = $1 AND variant_id = $2',
      [orderId, variantId],
    );
    const res = await call(
      'patch',
      `${BASE}/stores/${ids.main}/orders/${orderId}/items/${items[0].id}`,
      ownerToken,
    ).send({ quantityFulfilled });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as OrderBody & { refunds: Array<{ amount: string; status: string }> };
  }

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-pay-e2e-'));

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = CODE;
    process.env.JWT_ACCESS_SECRET = 'test-jwt-access-secret-at-least-32-bytes';
    process.env.JWT_REFRESH_SECRET = 'test-jwt-refresh-secret-at-least-32-bytes';
    process.env.HMAC_KEY = HMAC_KEY;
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

    ids.owner = await insertUser(helper, { role: 'store_owner', phone: uniquePhone() });
    const riderId = await insertUser(helper, { role: 'rider', phone: uniquePhone() });
    createdUsers.push(ids.owner, riderId);
    ownerToken = (
      await tokens.sign({ userId: ids.owner, role: 'store_owner', sessionId: randomUUID() })
    ).token;
    riderToken = (await tokens.sign({ userId: riderId, role: 'rider', sessionId: randomUUID() }))
      .token;

    const stores = await helper.query<{ id: string }>(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text,
                           location, status, is_open, min_order_amount,
                           max_delivery_distance_m)
       VALUES ($1, $2, 'तरकारी पसल', $3, $4, 'Main Road, Kathmandu',
               ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography,
               'approved', true, 200, 5000)
       RETURNING id`,
      [ids.owner, `Pay ${token}`, `${token}-main`, uniquePhone()],
    );
    ids.main = stores[0].id;
    await helper.query(
      `INSERT INTO delivery_fee_tiers (store_id, up_to_distance_m, fee)
       VALUES ($1, 3000, 50), ($1, 6000, 80)`,
      [ids.main],
    );

    for (const [key, nameEn, price] of [
      ['tomatoKg', `Tomato ${token}`, '100'],
      ['potatoKg', `Potato ${token}`, '40'],
    ] as const) {
      const products = await helper.query<{ id: string }>(
        `INSERT INTO products (store_id, name_en, name_ne, base_unit, is_active)
         VALUES ($1, $2, 'तरकारी', 'kg', true) RETURNING id`,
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

  it('esewa/khalti initiation is 501 and writes nothing; disabled webhook/return refuse', async () => {
    const customer = await makeCustomer();
    const order = await placeCod(customer);

    for (const method of ['esewa', 'khalti']) {
      const res = await initiate(customer.token, order.id, method);
      expect(res.status, JSON.stringify(res.body)).toBe(501);
      expect(res.body.code).toBe('NOT_IMPLEMENTED');
    }

    // Rollback whole: no orphan pending row, no method switch,
    // order unpaid — and no audit row for an initiation that
    // never happened.
    expect(
      await countRows('SELECT count(*)::text AS count FROM payments WHERE order_id = $1', [
        order.id,
      ]),
    ).toBe(0);
    const row = await orderRow(order.id);
    expect(row.payment_method).toBe('cod');
    expect(row.payment_status).toBe('pending');
    const list = await call('get', `${BASE}/me/orders/${order.id}/payments`, customer.token);
    expect(list.status).toBe(200);
    expect(list.body.items).toEqual([]);
    expect(
      await countRows(
        `SELECT count(*)::text AS count FROM audit_logs
          WHERE action = 'payment.initiate' AND new_data->>'orderId' = $1`,
        [order.id],
      ),
    ).toBe(0);

    // Nothing switched, so the order is still the COD order it
    // was and the store may accept it as cash. The accept guard
    // arms when a real adapter switches the method (proven with
    // the simulated adapter in the webhook suite).
    expect((await act(order.id, 'accept')).status).toBe(200);

    // The webhook exists, is public, and the stub rejects before
    // reading any state; an unknown provider is the plain 404.
    for (const provider of ['esewa', 'khalti']) {
      const hook = await call('post', `${BASE}/webhooks/payments/${provider}`).send({
        anything: true,
      });
      expect(hook.status, JSON.stringify(hook.body)).toBe(501);
      expect(hook.body.code).toBe('NOT_IMPLEMENTED');
    }
    const unknown = await call('post', `${BASE}/webhooks/payments/paypal`).send({});
    expect(unknown.status).toBe(404);
    expect(unknown.body.code).toBe('NOT_FOUND');

    // Browser return routes (T11.05): disabled providers refuse
    // 501 like the webhook; eSewa's failure landing judges
    // nothing and answers the failed acknowledgement.
    for (const provider of ['esewa', 'khalti']) {
      const ret = await call('get', `${BASE}/webhooks/payments/${provider}/return`);
      expect(ret.status, JSON.stringify(ret.body)).toBe(501);
      expect(ret.body.code).toBe('NOT_IMPLEMENTED');
    }
    const failure = await call('get', `${BASE}/webhooks/payments/esewa/return/failure`);
    expect(failure.status).toBe(200);
    expect(failure.body).toEqual({ received: true, outcome: 'failed', paymentId: null });
  });

  it('parallel double-submit with one key creates one payment', async () => {
    const customer = await makeCustomer();
    await fundWallet(customer.id, '1000');
    const order = await placeCod(customer);
    const key = nextKey();
    const [first, second] = await Promise.all([
      initiate(customer.token, order.id, 'wallet', key),
      initiate(customer.token, order.id, 'wallet', key),
    ]);
    expect([first.status, second.status].sort()).toEqual([200, 201]);
    expect(first.body.id).toBe(second.body.id);
    expect(
      await countRows('SELECT count(*)::text AS count FROM payments WHERE order_id = $1', [
        order.id,
      ]),
    ).toBe(1);
  });

  it('cod is refused with guidance; missing key and client amount are 422', async () => {
    const customer = await makeCustomer();
    const order = await placeCod(customer);

    const cod = await initiate(customer.token, order.id, 'cod');
    expect(cod.status).toBe(409);
    expect(cod.body.code).toBe('ORDER_NOT_PAYABLE');
    expect(cod.body.params).toMatchObject({
      reason: 'cod_needs_no_initiation',
      paymentMethod: 'cod',
    });

    const noKey = await initiate(customer.token, order.id, 'esewa', null);
    expect(noKey.status).toBe(422);
    expect(noKey.body.code).toBe('VALIDATION_ERROR');

    const withAmount = await call('post', `${BASE}/me/orders/${order.id}/payments`, customer.token)
      .set('Idempotency-Key', nextKey())
      .send({ method: 'esewa', amount: '1.00' });
    expect(withAmount.status).toBe(422);

    expect(
      await countRows('SELECT count(*)::text AS count FROM payments WHERE order_id = $1', [
        order.id,
      ]),
    ).toBe(0);
    expect((await orderRow(order.id)).payment_method).toBe('cod');
  });

  it('wallet pays a pending COD order exactly; replay does not double-debit; paid refuses', async () => {
    const customer = await makeCustomer();
    await fundWallet(customer.id, '1000');
    const order = await placeCod(customer);
    const key = nextKey();

    const payment = await initiateOk(customer.token, order.id, 'wallet', key);
    expect(payment).toMatchObject({
      method: 'wallet',
      status: 'paid',
      amount: order.total,
      provider: null,
      redirect: null,
    });
    expect(payment.paidAt).not.toBeNull();

    const row = await orderRow(order.id);
    expect(row.payment_method).toBe('wallet');
    expect(row.payment_status).toBe('paid');
    expect(Number(await walletBalance(customer.id))).toBeCloseTo(1000 - Number(order.total), 2);
    const ledger = await helper.query<{ amount: string; reason: string }>(
      `SELECT amount::text, reason FROM wallet_transactions
        WHERE user_id = $1 AND order_id = $2`,
      [customer.id, order.id],
    );
    expect(ledger).toHaveLength(1);
    expect(ledger[0].reason).toBe('order_payment');
    expect(Number(ledger[0].amount)).toBeCloseTo(-Number(order.total), 2);

    const replay = await initiate(customer.token, order.id, 'wallet', key);
    expect(replay.status).toBe(200);
    expect(replay.body.id).toBe(payment.id);
    expect(Number(await walletBalance(customer.id))).toBeCloseTo(1000 - Number(order.total), 2);

    const again = await initiate(customer.token, order.id, 'esewa');
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('ORDER_NOT_PAYABLE');
    expect(again.body.params).toMatchObject({ reason: 'already_paid' });
  });

  it('insufficient wallet rolls back whole: pending attempt and method untouched', async () => {
    const customer = await makeCustomer();
    await fundWallet(customer.id, '10');
    const order = await placeCod(customer);
    const pendingId = await seedPendingAttempt(customer.id, order, 'esewa');
    const pending = { id: pendingId };

    const res = await initiate(customer.token, order.id, 'wallet');
    expect(res.status).toBe(402);
    expect(res.body.code).toBe('INSUFFICIENT_WALLET_BALANCE');
    expect(res.body.params).toMatchObject({ total: order.total, balance: '10.00' });

    const list = await call('get', `${BASE}/me/orders/${order.id}/payments`, customer.token);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0]).toMatchObject({ id: pending.id, status: 'pending' });
    expect((await orderRow(order.id)).payment_method).toBe('esewa');
    expect(await walletBalance(customer.id)).toBe('10.00');
    expect(
      await countRows(
        `SELECT count(*)::text AS count FROM wallet_transactions
          WHERE user_id = $1 AND order_id = $2`,
        [customer.id, order.id],
      ),
    ).toBe(0);
  });

  it('the amount after a weigh adjustment is the adjusted total', async () => {
    const customer = await makeCustomer();
    const order = await placeCod(customer);
    expect((await act(order.id, 'accept')).status).toBe(200);
    expect((await act(order.id, 'preparing')).status).toBe(200);
    // Under-weigh the tomato 2 kg -> 1.5 kg; the total drops.
    await weighOk(order.id, ids.tomatoKg, '1.5');
    await weighOk(order.id, ids.potatoKg, '1');
    const ready = await act(order.id, 'ready');
    expect(ready.status, JSON.stringify(ready.body)).toBe(200);
    const adjustedTotal = (ready.body as OrderBody).total;
    expect(Number(adjustedTotal)).toBeLessThan(Number(order.total));

    await fundWallet(customer.id, '1000');
    const payment = await initiateOk(customer.token, order.id, 'wallet');
    expect(payment.amount).toBe(adjustedTotal);
    expect(payment.amount).toBe((await orderRow(order.id)).total);
  });

  it('wallet-paid then under-weighed queues the weight-adjustment refund', async () => {
    const customer = await makeCustomer();
    await fundWallet(customer.id, '1000');
    const order = await placeCod(customer);
    await initiateOk(customer.token, order.id, 'wallet');

    expect((await act(order.id, 'accept')).status).toBe(200);
    expect((await act(order.id, 'preparing')).status).toBe(200);
    await weighOk(order.id, ids.tomatoKg, '1.5');
    await weighOk(order.id, ids.potatoKg, '1');
    const ready = await act(order.id, 'ready');
    expect(ready.status, JSON.stringify(ready.body)).toBe(200);
    // The method switch is what lets the DB queue this refund:
    // a still-`cod` order would have skipped it.
    const refunds = (ready.body as { refunds: Array<{ amount: string; status: string }> }).refunds;
    expect(refunds).toHaveLength(1);
    expect(refunds[0].status).toBe('pending');
    expect(Number(refunds[0].amount)).toBeCloseTo(
      Number(order.total) - Number((ready.body as OrderBody).total),
      2,
    );
  });

  it('a failed attempt can be retried; a cancelled order refuses', async () => {
    const customer = await makeCustomer();
    const order = await placeCod(customer);
    const failedId = await seedPendingAttempt(customer.id, order, 'esewa');
    // The provider callback's failure walk.
    await helper.query(`UPDATE payments SET status = 'failed' WHERE id = $1`, [failedId]);
    expect((await orderRow(order.id)).payment_status).toBe('failed');

    // A provider retry still meets the stub and changes nothing.
    const providerRetry = await initiate(customer.token, order.id, 'khalti');
    expect(providerRetry.status).toBe(501);
    expect((await orderRow(order.id)).payment_status).toBe('failed');
    expect((await orderRow(order.id)).payment_method).toBe('esewa');

    await fundWallet(customer.id, '1000');
    const retry = await initiateOk(customer.token, order.id, 'wallet');
    expect(retry.status).toBe('paid');
    expect((await orderRow(order.id)).payment_status).toBe('paid');

    const cancelled = await placeCod(customer);
    const cancel = await call(
      'post',
      `${BASE}/me/orders/${cancelled.id}/cancel`,
      customer.token,
    ).send({ reason: 'changed my mind' });
    expect(cancel.status, JSON.stringify(cancel.body)).toBe(200);
    const res = await initiate(customer.token, cancelled.id, 'esewa');
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ORDER_NOT_PAYABLE');
    expect(res.body.params).toMatchObject({ reason: 'order_terminal' });
  });

  it('foreign order 404s on both operations; anonymous 401, rider 403, cookie needs CSRF', async () => {
    const customer = await makeCustomer();
    const other = await makeCustomer();
    const order = await placeCod(customer);

    const foreignPost = await initiate(other.token, order.id, 'esewa');
    expect(foreignPost.status).toBe(404);
    const foreignGet = await call('get', `${BASE}/me/orders/${order.id}/payments`, other.token);
    expect(foreignGet.status).toBe(404);
    const malformed = await initiate(customer.token, 'not-a-uuid', 'esewa');
    expect(malformed.status).toBe(404);

    const anonymous = await call('post', `${BASE}/me/orders/${order.id}/payments`)
      .set('Idempotency-Key', nextKey())
      .send({ method: 'esewa' });
    expect(anonymous.status).toBe(401);
    const rider = await initiate(riderToken, order.id, 'esewa');
    expect(rider.status).toBe(403);

    const cookieOnly = await request(app.getHttpServer())
      .post(`${BASE}/me/orders/${order.id}/payments`)
      .set('X-Forwarded-For', nextIp())
      .set('Cookie', `et_at=${customer.token}`)
      .set('Idempotency-Key', nextKey())
      .send({ method: 'esewa' });
    expect(cookieOnly.status).toBe(403);
    expect(cookieOnly.body.code).toBe('CSRF_INVALID');

    expect(
      await countRows('SELECT count(*)::text AS count FROM payments WHERE order_id = $1', [
        order.id,
      ]),
    ).toBe(0);
  });
});
