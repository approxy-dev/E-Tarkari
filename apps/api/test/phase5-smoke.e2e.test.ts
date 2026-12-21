import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { TokenService } from '../src/auth/token.service.js';
import { AppError } from '../src/common/errors/app-error.js';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter.js';
import { configureBodyParsers } from '../src/http/body-parsers.js';
import { API_GLOBAL_PREFIX, GLOBAL_PREFIX_EXEMPT_ROUTES } from '../src/http/routing.js';
import {
  PAYMENT_PROVIDER,
  type PaymentProviderPort,
  type ProviderCallbackInput,
  type ProviderInitiationInput,
  type VerifiedCallback,
} from '../src/modules/payments/payment-provider.port.js';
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
 * Phase 5 exit smoke (roadmap §7), as a permanent e2e test rather
 * than a one-off script, so the exit criteria stay proven:
 *
 *   wallet top-up credited through the verified-callback path →
 *   wallet-funded order placed and paid from the balance → store
 *   weighs under, the weight-adjustment refund queues pending and
 *   an admin processing it credits the wallet (payment summary
 *   exact at each step) → delivered, a return with a private
 *   photo is approved and completed, its refund processed back
 *   to the wallet → a review updates the store rating → eSewa
 *   initiation fails loud (501, no orphan payment, order
 *   unchanged).
 *
 * Two app instances share one database, because the journey
 * needs both provider shapes honestly: the simulated adapter
 * (the `wallet-topup.e2e` double) for the top-up initiation and
 * signed webhook — no real adapter exists until T11.05 — and
 * the real stub adapters for the eSewa fail-loud step, which a
 * simulated adapter would fake. Everything else goes through
 * the public HTTP surface; the store/product/stock/rider
 * fixture is owner-seeded as in the phase 4 smoke, and delivery
 * is walked through the state machine by owner SQL because the
 * rider flow is Phase 6 (the returns/reviews pattern). Skips
 * cleanly without `etarkari_test`.
 */

/** The test double from `wallet-topup.e2e.test.ts`: header signature, raw-byte payload. */
class SimulatedPaymentProvider implements PaymentProviderPort {
  isEnabled() {
    return true;
  }

  initiate(input: ProviderInitiationInput) {
    return Promise.resolve({
      redirect: {
        url: `https://provider.example.invalid/pay/${input.paymentId}`,
        fields: { paymentId: input.paymentId, amount: input.amount },
      },
      providerRef: `sim-${input.paymentId}`,
    });
  }

  verifyCallback(input: ProviderCallbackInput): Promise<VerifiedCallback> {
    if (input.headers['x-sim-signature'] !== 'valid') {
      return Promise.reject(new AppError('UNAUTHORIZED'));
    }
    if (input.rawBody.length === 0) {
      return Promise.reject(new AppError('VALIDATION_ERROR'));
    }
    const body = JSON.parse(input.rawBody.toString('utf8')) as {
      paymentId: string;
      txnId: string;
      amount: string | null;
      outcome: 'paid' | 'failed';
      providerRef?: string;
    };
    return Promise.resolve({
      paymentId: body.paymentId,
      providerTxnId: body.txnId,
      outcome: body.outcome,
      amount: body.amount,
      payload: body,
      providerRef: body.providerRef ?? `sim-${body.paymentId}`,
    });
  }

  refund() {
    return Promise.resolve({ providerRefundId: 'sim-refund-1', status: 'processed' as const });
  }
}

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(100, 3),
]);

describeDb('phase 5 exit smoke (e2e)', () => {
  let app: INestApplication;
  let stubApp: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;
  let keyCounter = 0;
  let riderRowId = '';

  const token = `phase5${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  const ids: Record<string, string> = {};
  const auth: Record<string, string> = {};

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.116.${(ipCounter % 250) + 1}`;
  }

  function nextKey(): string {
    keyCounter += 1;
    return `${token}-key-${keyCounter}`;
  }

  function call(
    method: 'get' | 'post' | 'patch' | 'put',
    path: string,
    bearer?: string,
    target: INestApplication = app,
  ) {
    const req = request(target.getHttpServer())[method](path).set('X-Forwarded-For', nextIp());
    if (bearer) req.set('Authorization', `Bearer ${bearer}`);
    return req;
  }

  async function makeUser(role: 'admin' | 'store_owner' | 'customer' | 'rider') {
    const id = await insertUser(helper, { role, phone: uniquePhone() });
    createdUsers.push(id);
    const signed = await tokens.sign({ userId: id, role, sessionId: randomUUID() });
    return { id, token: signed.token };
  }

  async function walletBalance(bearer: string): Promise<string> {
    const res = await call('get', `${BASE}/me/wallet?limit=100`, bearer);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body.balance as string;
  }

  async function orderDetail(bearer: string, orderId: string) {
    const res = await call('get', `${BASE}/me/orders/${orderId}`, bearer);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body;
  }

  async function processRefund(refundId: string) {
    const res = await call('post', `${BASE}/admin/refunds/${refundId}/process`, auth.admin).send(
      {},
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ id: refundId, status: 'processed' });
    return res.body;
  }

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-phase5-smoke-'));

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = '123456';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-at-least-32-bytes-long';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-at-least-32-bytes-long';
    process.env.HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 23).toString('base64');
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

    async function boot(simulated: boolean): Promise<INestApplication> {
      const builder = Test.createTestingModule({ imports: [AppModule] });
      if (simulated) {
        builder.overrideProvider(PAYMENT_PROVIDER).useValue(new SimulatedPaymentProvider());
      }
      const moduleRef = await builder.compile();
      const instance = moduleRef.createNestApplication({ logger: false, rawBody: true });
      (instance as unknown as { set: (key: string, value: unknown) => void }).set('trust proxy', 1);
      instance.setGlobalPrefix(API_GLOBAL_PREFIX, { exclude: [...GLOBAL_PREFIX_EXEMPT_ROUTES] });
      configureBodyParsers(instance as NestExpressApplication);
      instance.useGlobalFilters(new AllExceptionsFilter());
      await instance.init();
      return instance;
    }
    app = await boot(true);
    stubApp = await boot(false);
    tokens = app.get(TokenService);

    const admin = await makeUser('admin');
    auth.admin = admin.token;
    const owner = await makeUser('store_owner');
    ids.owner = owner.id;
    auth.owner = owner.token;
    const rider = await makeUser('rider');
    const riders = await helper.query<{ id: string }>(
      `INSERT INTO riders (user_id, address_text, home_location,
                           citizenship_no_enc, citizenship_no_hash,
                           license_no_enc, license_no_hash, license_expiry,
                           vehicle_type, vehicle_number, kyc_status)
       VALUES ($1, 'Kathmandu', ST_SetSRID(ST_MakePoint(80.59, 28.69), 4326)::geography,
               $2, $3, $4, $5, current_date + 365, 'motorcycle', $6, 'approved')
       RETURNING id`,
      [
        rider.id,
        Buffer.from(`enc-${token}`),
        Buffer.from(`cit-${token}`),
        Buffer.from(`enc2-${token}`),
        Buffer.from(`lic-${token}`),
        `P5-${token.slice(6)}`,
      ],
    );
    riderRowId = riders[0].id;

    // The seeded-like store: approved, open, tier-priced, stocked,
    // returnable/refundable produce inside a 24 h window.
    const stores = await helper.query<{ id: string }>(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text,
                           location, status, is_open, min_order_amount,
                           max_delivery_distance_m)
       VALUES ($1, $2, 'ताजा तरकारी पसल', $3, $4, 'Main Road, Kathmandu',
               ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography,
               'approved', true, 200, 5000)
       RETURNING id`,
      [ids.owner, `Phase5 Fresh ${token}`, `${token}-store`, uniquePhone()],
    );
    ids.store = stores[0].id;
    await helper.query(
      'INSERT INTO delivery_fee_tiers (store_id, up_to_distance_m, fee) VALUES ($1, 3000, 50)',
      [ids.store],
    );

    async function makeProduct(key: string, nameEn: string, price: string): Promise<void> {
      const products = await helper.query<{ id: string }>(
        `INSERT INTO products (store_id, name_en, name_ne, base_unit, is_active,
                               is_returnable, is_refundable, return_window_hours)
         VALUES ($1, $2, 'तरकारी', 'kg', true, true, true, 24) RETURNING id`,
        [ids.store, nameEn],
      );
      await helper.query(
        `INSERT INTO inventory_movements (product_id, reason, qty_change)
         VALUES ($1, 'restock', 50)`,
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
    await makeProduct('tomatoKg', `Tomato ${token}`, '100');
    await makeProduct('potatoKg', `Potato ${token}`, '40');
  });

  afterAll(async () => {
    await stubApp?.close();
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

  it('top-up → wallet order → weight refund → return refund → review; eSewa fails loud', async () => {
    const customer = await makeUser('customer');
    const address = await call('post', `${BASE}/me/addresses`, customer.token).send({
      label: 'Home',
      recipientName: 'Smoke Customer',
      recipientPhone: uniquePhone(),
      addressText: 'Main Road, Kathmandu',
      latitude: 28.687,
      longitude: 80.589,
    });
    expect(address.status, JSON.stringify(address.body)).toBe(201);
    const addressId = address.body.id as string;

    // 1. Top-up: initiation pends without crediting; the verified
    //    webhook callback marks it paid and credits exactly once.
    const topup = await call('post', `${BASE}/me/wallet/topup`, customer.token)
      .set('Idempotency-Key', nextKey())
      .send({ amount: '1000.00', method: 'esewa' });
    expect(topup.status, JSON.stringify(topup.body)).toBe(201);
    expect(topup.body).toMatchObject({
      purpose: 'wallet_topup',
      method: 'esewa',
      status: 'pending',
      amount: '1000.00',
    });
    expect(await walletBalance(customer.token)).toBe('0.00');

    const webhook = await call('post', `${BASE}/webhooks/payments/esewa`)
      .set('Content-Type', 'application/json')
      .set('x-sim-signature', 'valid')
      .send(
        JSON.stringify(
          {
            paymentId: topup.body.id,
            txnId: `${token}-txn-topup`,
            amount: '1000.00',
            outcome: 'paid',
          },
          null,
          2,
        ),
      );
    expect(webhook.status, JSON.stringify(webhook.body)).toBe(200);
    expect(webhook.body).toMatchObject({ received: true, outcome: 'paid' });
    expect(await walletBalance(customer.token)).toBe('1000.00');

    // 2. Wallet-funded order: 2 kg tomato + 1 kg potato + fee =
    //    290, debited from the balance at placement.
    const placed = await call('post', `${BASE}/me/orders`, customer.token)
      .set('Idempotency-Key', nextKey())
      .send({
        storeId: ids.store,
        items: [
          { variantId: ids.tomatoKg, quantity: '2' },
          { variantId: ids.potatoKg, quantity: '1' },
        ],
        addressId,
        paymentMethod: 'wallet',
      });
    expect(placed.status, JSON.stringify(placed.body)).toBe(201);
    expect(placed.body).toMatchObject({
      status: 'pending',
      paymentMethod: 'wallet',
      paymentStatus: 'paid',
      total: '290.00',
    });
    const orderId = placed.body.id as string;
    expect(await walletBalance(customer.token)).toBe('710.00');
    expect((await orderDetail(customer.token, orderId)).paymentSummary).toEqual({
      method: 'wallet',
      status: 'paid',
      total: '290.00',
      paidAmount: '290.00',
      refundedAmount: '0.00',
      pendingRefundAmount: '0.00',
      netPaidAmount: '290.00',
      amountDue: '0.00',
      paidByMethod: { cod: '0.00', wallet: '290.00', esewa: '0.00', khalti: '0.00' },
    });

    // 3. The store weighs the tomato under (1.5 of 2 kg): total
    //    falls to 240 and a 50.00 weight-adjustment refund queues
    //    pending at ready — no money moves until an admin
    //    processes it back to the wallet.
    const storeOrder = `${BASE}/stores/${ids.store}/orders/${orderId}`;
    expect((await call('post', `${storeOrder}/accept`, auth.owner).send({})).status).toBe(200);
    const preparing = await call('post', `${storeOrder}/preparing`, auth.owner).send({});
    expect(preparing.body.status).toBe('preparing');
    const items = preparing.body.items as Array<{ id: string; variantId: string }>;
    for (const [variantId, quantityFulfilled] of [
      [ids.tomatoKg, '1.5'],
      [ids.potatoKg, '1'],
    ] as const) {
      const item = items.find((entry) => entry.variantId === variantId);
      const weighed = await call('patch', `${storeOrder}/items/${item?.id}`, auth.owner).send({
        quantityFulfilled,
      });
      expect(weighed.status, JSON.stringify(weighed.body)).toBe(200);
    }
    const ready = await call('post', `${storeOrder}/ready`, auth.owner).send({});
    expect(ready.status, JSON.stringify(ready.body)).toBe(200);
    expect(ready.body.total).toBe('240.00');
    expect(ready.body.refunds).toHaveLength(1);
    const weightRefund = ready.body.refunds[0] as {
      id: string;
      amount: string;
      status: string;
      reason: string;
    };
    expect(weightRefund).toMatchObject({
      amount: '50.00',
      status: 'pending',
      reason: 'weight adjustment',
    });
    expect(await walletBalance(customer.token)).toBe('710.00');
    expect((await orderDetail(customer.token, orderId)).paymentSummary).toMatchObject({
      total: '240.00',
      paidAmount: '290.00',
      refundedAmount: '0.00',
      pendingRefundAmount: '50.00',
      netPaidAmount: '290.00',
      amountDue: '0.00',
    });

    const queue = await call('get', `${BASE}/admin/refunds/${weightRefund.id}`, auth.admin);
    expect(queue.body).toMatchObject({
      method: 'wallet',
      destination: 'wallet',
      amount: '50.00',
      status: 'pending',
    });
    await processRefund(weightRefund.id);
    expect(await walletBalance(customer.token)).toBe('760.00');
    expect((await orderDetail(customer.token, orderId)).paymentSummary).toMatchObject({
      refundedAmount: '50.00',
      pendingRefundAmount: '0.00',
      netPaidAmount: '240.00',
      amountDue: '0.00',
    });

    // 4. Delivery (owner SQL walk; the rider flow is Phase 6),
    //    then a return with a private photo: 1 of the 1.5 kg
    //    fulfilled tomato at 100/kg claims exactly 100.00.
    await helper.query("UPDATE orders SET rider_id = $2, status = 'rider_assigned' WHERE id = $1", [
      orderId,
      riderRowId,
    ]);
    await helper.query("UPDATE orders SET status = 'picked_up' WHERE id = $1", [orderId]);
    await helper.query('UPDATE orders SET delivery_verified_at = now() WHERE id = $1', [orderId]);
    await helper.query("UPDATE orders SET status = 'delivered' WHERE id = $1", [orderId]);
    expect((await orderDetail(customer.token, orderId)).status).toBe('delivered');

    const grant = await call('post', `${BASE}/me/uploads`, customer.token).send({
      purpose: 'return_photo',
      contentType: 'image/png',
      sizeBytes: PNG.length,
    });
    expect(grant.status, JSON.stringify(grant.body)).toBe(201);
    const put = await call('put', grant.body.uploadUrl as string, customer.token)
      .set('Content-Type', 'image/png')
      .send(PNG);
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    const confirm = await call(
      'post',
      `${BASE}/me/uploads/${grant.body.uploadId}/confirm`,
      customer.token,
    ).send({});
    expect(confirm.status, JSON.stringify(confirm.body)).toBe(200);
    expect(confirm.body.publicUrl).toBeNull();

    const tomatoItem = items.find((entry) => entry.variantId === ids.tomatoKg);
    const claim = await call('post', `${BASE}/me/orders/${orderId}/returns`, customer.token).send({
      items: [{ orderItemId: tomatoItem?.id, quantity: '1' }],
      reason: 'not_fresh',
      resolution: 'refund',
      description: 'A kilo of the tomatoes was soft',
      photoUploadIds: [grant.body.uploadId],
    });
    expect(claim.status, JSON.stringify(claim.body)).toBe(201);
    expect(claim.body).toMatchObject({ status: 'requested', amount: '100.00' });
    expect(claim.body.photos).toEqual([{ uploadId: grant.body.uploadId }]);
    const returnId = claim.body.id as string;

    const approved = await call(
      'post',
      `${BASE}/stores/${ids.store}/returns/${returnId}/approve`,
      auth.owner,
    ).send({ note: 'photo is clear' });
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body.status).toBe('approved');

    // Completion queues the refund; the wallet waits for the
    // admin process, exactly like the weight refund.
    const completed = await call(
      'post',
      `${BASE}/stores/${ids.store}/returns/${returnId}/complete`,
      auth.owner,
    ).send({});
    expect(completed.status, JSON.stringify(completed.body)).toBe(200);
    expect(completed.body.status).toBe('completed');
    expect(completed.body.refundId).not.toBeNull();
    expect(await walletBalance(customer.token)).toBe('760.00');

    await processRefund(completed.body.refundId as string);
    expect(await walletBalance(customer.token)).toBe('860.00');
    expect((await orderDetail(customer.token, orderId)).paymentSummary).toMatchObject({
      total: '240.00',
      paidAmount: '290.00',
      refundedAmount: '150.00',
      pendingRefundAmount: '0.00',
      netPaidAmount: '140.00',
      amountDue: '0.00',
    });

    // The ledger tells the whole story and sums to the balance.
    const wallet = await call('get', `${BASE}/me/wallet?limit=100`, customer.token);
    expect(
      (wallet.body.ledger.items as Array<{ reason: string; amount: string }>).map((item) => [
        item.reason,
        item.amount,
      ]),
    ).toEqual([
      ['refund', '100.00'],
      ['refund', '50.00'],
      ['order_payment', '-290.00'],
      ['topup', '1000.00'],
    ]);
    expect(wallet.body.ledger.items[0].balanceAfter).toBe('860.00');

    // 5. Review: the store rating is maintained from the review.
    const review = await call('post', `${BASE}/me/orders/${orderId}/review`, customer.token).send({
      storeRating: 5,
      riderRating: 4,
      comment: 'Fresh, and the soft kilo was refunded without fuss',
    });
    expect(review.status, JSON.stringify(review.body)).toBe(201);
    expect(review.body).toMatchObject({
      storeRating: 5,
      storeRatingAvg: '5.00',
      storeRatingCount: 1,
      riderRatingAvg: '4.00',
      riderRatingCount: 1,
    });
    const publicReviews = await call('get', `${BASE}/stores/${ids.store}/reviews`);
    expect(publicReviews.status, JSON.stringify(publicReviews.body)).toBe(200);
    expect(publicReviews.body.items).toHaveLength(1);
    expect(publicReviews.body.items[0]).toMatchObject({ storeRating: 5 });

    // 6. eSewa initiation against the real stub adapters fails
    //    loud and rolls back whole: 501, no payment row, the COD
    //    order untouched.
    const cod = await call('post', `${BASE}/me/orders`, customer.token)
      .set('Idempotency-Key', nextKey())
      .send({
        storeId: ids.store,
        items: [{ variantId: ids.tomatoKg, quantity: '2' }],
        addressId,
        paymentMethod: 'cod',
      });
    expect(cod.status, JSON.stringify(cod.body)).toBe(201);
    expect(cod.body.total).toBe('250.00');
    const codOrderId = cod.body.id as string;

    const esewa = await call(
      'post',
      `${BASE}/me/orders/${codOrderId}/payments`,
      customer.token,
      stubApp,
    )
      .set('Idempotency-Key', nextKey())
      .send({ method: 'esewa' });
    expect(esewa.status, JSON.stringify(esewa.body)).toBe(501);
    expect(esewa.body.code).toBe('NOT_IMPLEMENTED');

    const payments = await call('get', `${BASE}/me/orders/${codOrderId}/payments`, customer.token);
    expect(payments.status, JSON.stringify(payments.body)).toBe(200);
    expect(payments.body.items).toEqual([]);
    const rows = await helper.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM payments WHERE order_id = $1',
      [codOrderId],
    );
    expect(rows[0].count).toBe('0');
    expect(await orderDetail(customer.token, codOrderId)).toMatchObject({
      status: 'pending',
      paymentMethod: 'cod',
      paymentStatus: 'pending',
      total: '250.00',
    });
    expect(await walletBalance(customer.token)).toBe('860.00');
  });
});
