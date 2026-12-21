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
 * T5.03 webhook acceptance with a simulated adapter injected at
 * the provider port (the real eSewa/Khalti adapters are stubs
 * until T11.05; their refusal is proven in
 * `payment-initiation.e2e.test.ts`):
 *
 *   - initiation pends with a redirect, switches the method,
 *     blocks store accept, audits; replay/reuse/supersede keep
 *     their T5.02 shape;
 *   - a verified paid callback (signature over the raw bytes)
 *     marks the payment paid, stores the transaction id and the
 *     redacted payload, recomputes the order to paid, audits
 *     `payment.webhook`; re-delivery is a duplicate no-op ack;
 *   - an amount mismatch is 409 `PAYMENT_AMOUNT_MISMATCH`, the
 *     payment stays pending with the evidence stored, and a
 *     corrected callback with the same transaction id pays;
 *   - an unknown payment is 404 (the provider keeps retrying), a
 *     bad signature is 401 before any state is read;
 *   - a failed callback fails the attempt, a later paid callback
 *     for it refuses 409 instead of resurrecting it, and wallet
 *     retry pays;
 *   - a transaction id replayed against a different payment
 *     refuses 409.
 *
 * Skips cleanly without `etarkari_test`.
 */

/**
 * The test double. Signature = the `x-sim-signature: valid`
 * header; the payload is parsed from the raw bytes, so a missing
 * raw body (parser misconfiguration) fails here rather than
 * silently passing on the parsed object.
 */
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
const CODE = '123456';
const HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';

interface OrderBody {
  id: string;
  paymentMethod: string;
  paymentStatus: string;
  total: string;
}

interface PaymentBody {
  id: string;
  method: string;
  status: string;
  amount: string;
  provider: string | null;
  redirect: { url: string; fields: Record<string, string> | null } | null;
}

describeDb('payment webhook with simulated provider (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;
  let keyCounter = 0;

  const token = `hook${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  const ids: Record<string, string> = {};
  let ownerToken = '';

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.110.${(ipCounter % 250) + 1}`;
  }

  function nextKey(): string {
    keyCounter += 1;
    return `${token}-key-${keyCounter}`;
  }

  function call(method: 'get' | 'post', path: string, auth?: string) {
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

  async function placeCod(customer: { token: string; addressId: string }): Promise<OrderBody> {
    const res = await call('post', `${BASE}/me/orders`, customer.token)
      .set('Idempotency-Key', nextKey())
      .send({
        storeId: ids.main,
        items: [{ variantId: ids.tomatoKg, quantity: '2' }],
        addressId: customer.addressId,
        paymentMethod: 'cod',
      });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as OrderBody;
  }

  function initiate(auth: string, orderId: string, method: string, key: string = nextKey()) {
    return call('post', `${BASE}/me/orders/${orderId}/payments`, auth)
      .set('Idempotency-Key', key)
      .send({ method });
  }

  async function initiateOk(auth: string, orderId: string, method: string): Promise<PaymentBody> {
    const res = await initiate(auth, orderId, method);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as PaymentBody;
  }

  /** One callback delivery. Raw string body: the signature covers bytes. */
  function webhook(
    provider: string,
    payload: Record<string, unknown>,
    signature: string | null = 'valid',
  ) {
    const req = call('post', `${BASE}/webhooks/payments/${provider}`)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify(payload, null, 2));
    if (signature !== null) req.set('x-sim-signature', signature);
    return req;
  }

  async function orderRow(orderId: string) {
    const rows = await helper.query<{
      payment_method: string;
      payment_status: string;
      total: string;
    }>(
      `SELECT payment_method, payment_status, total::text AS total
         FROM orders WHERE id = $1`,
      [orderId],
    );
    return rows[0];
  }

  async function paymentRow(paymentId: string) {
    const rows = await helper.query<{
      status: string;
      provider_txn_id: string | null;
      provider_payload: Record<string, unknown> | null;
      paid_at: string | null;
    }>(
      `SELECT status, provider_txn_id, provider_payload, paid_at::text AS paid_at
         FROM payments WHERE id = $1`,
      [paymentId],
    );
    return rows[0];
  }

  async function webhookAudits(paymentId: string): Promise<string[]> {
    const rows = await helper.query<{ outcome: string }>(
      `SELECT new_data->>'outcome' AS outcome FROM audit_logs
        WHERE action = 'payment.webhook' AND entity_id = $1
        ORDER BY created_at, id`,
      [paymentId],
    );
    return rows.map((row) => row.outcome);
  }

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-hook-e2e-'));

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = CODE;
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-at-least-32-bytes-long';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-at-least-32-bytes-long';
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

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PAYMENT_PROVIDER)
      .useValue(new SimulatedPaymentProvider())
      .compile();
    app = moduleRef.createNestApplication({ logger: false, rawBody: true });
    (app as unknown as { set: (key: string, value: unknown) => void }).set('trust proxy', 1);
    app.setGlobalPrefix(API_GLOBAL_PREFIX, { exclude: [...GLOBAL_PREFIX_EXEMPT_ROUTES] });
    configureBodyParsers(app as NestExpressApplication);
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    tokens = app.get(TokenService);

    ids.owner = await insertUser(helper, { role: 'store_owner', phone: uniquePhone() });
    createdUsers.push(ids.owner);
    ownerToken = (
      await tokens.sign({ userId: ids.owner, role: 'store_owner', sessionId: randomUUID() })
    ).token;

    const stores = await helper.query<{ id: string }>(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text,
                           location, status, is_open, min_order_amount,
                           max_delivery_distance_m)
       VALUES ($1, $2, 'तरकारी पसल', $3, $4, 'Main Road, Kathmandu',
               ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography,
               'approved', true, 200, 5000)
       RETURNING id`,
      [ids.owner, `Hook ${token}`, `${token}-main`, uniquePhone()],
    );
    ids.main = stores[0].id;
    await helper.query(
      `INSERT INTO delivery_fee_tiers (store_id, up_to_distance_m, fee)
       VALUES ($1, 3000, 50), ($1, 6000, 80)`,
      [ids.main],
    );

    const products = await helper.query<{ id: string }>(
      `INSERT INTO products (store_id, name_en, name_ne, base_unit, is_active)
       VALUES ($1, $2, 'तरकारी', 'kg', true) RETURNING id`,
      [ids.main, `Tomato ${token}`],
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
    ids.tomatoKg = variants[0].id;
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

  it('initiation pends with redirect, switches method, blocks accept; replay/reuse/supersede', async () => {
    const customer = await makeCustomer();
    const order = await placeCod(customer);
    const key = nextKey();

    const res = await initiate(customer.token, order.id, 'esewa', key);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const payment = res.body as PaymentBody;
    expect(payment).toMatchObject({
      method: 'esewa',
      status: 'pending',
      amount: order.total,
      provider: 'esewa',
    });
    expect(payment.redirect?.url).toContain(payment.id);

    const row = await orderRow(order.id);
    expect(row.payment_method).toBe('esewa');
    expect(row.payment_status).toBe('pending');

    // The unpaid online order cannot be accepted.
    const accept = await call(
      'post',
      `${BASE}/stores/${ids.main}/orders/${order.id}/accept`,
      ownerToken,
    ).send({});
    expect(accept.status).toBe(409);
    expect(accept.body.code).toBe('ORDER_NOT_PAYABLE');

    const audit = await helper.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM audit_logs
        WHERE entity_type = 'payment' AND entity_id = $1 AND action = 'payment.initiate'`,
      [payment.id],
    );
    expect(Number(audit[0].count)).toBe(1);

    // Replay: same key/order/method answers the same payment, 200.
    const replay = await initiate(customer.token, order.id, 'esewa', key);
    expect(replay.status).toBe(200);
    expect(replay.body.id).toBe(payment.id);

    // The same key for a different method is a conflict.
    const conflict = await initiate(customer.token, order.id, 'khalti', key);
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe('IDEMPOTENCY_CONFLICT');

    // A fresh key for the same method at the same total reuses
    // the live pending attempt and re-issues the redirect.
    const reused = await initiate(customer.token, order.id, 'esewa');
    expect(reused.status).toBe(200);
    expect(reused.body.id).toBe(payment.id);
    expect((reused.body as PaymentBody).redirect?.url).toContain(payment.id);

    // A different method supersedes: new pending khalti, the
    // esewa attempt failed.
    const khalti = await initiateOk(customer.token, order.id, 'khalti');
    expect(khalti.amount).toBe(order.total);
    const list = await call('get', `${BASE}/me/orders/${order.id}/payments`, customer.token);
    expect(list.status).toBe(200);
    expect((list.body.items as PaymentBody[]).map((item) => [item.method, item.status])).toEqual([
      ['esewa', 'failed'],
      ['khalti', 'pending'],
    ]);
    expect((await orderRow(order.id)).payment_method).toBe('khalti');
  });

  it('verified paid callback marks paid; duplicate delivery is a no-op ack', async () => {
    const customer = await makeCustomer();
    const order = await placeCod(customer);
    const payment = await initiateOk(customer.token, order.id, 'esewa');
    const payload = {
      paymentId: payment.id,
      txnId: `${token}-txn-paid`,
      amount: order.total,
      outcome: 'paid',
      signature: 'should-not-be-stored',
    };

    const res = await webhook('esewa', payload);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toEqual({ received: true, outcome: 'paid', paymentId: payment.id });

    const paid = await paymentRow(payment.id);
    expect(paid.status).toBe('paid');
    expect(paid.provider_txn_id).toBe(payload.txnId);
    expect(paid.paid_at).not.toBeNull();
    // Stored for disputes, secret-shaped keys redacted.
    expect(paid.provider_payload).toMatchObject({
      txnId: payload.txnId,
      signature: '[redacted]',
    });
    expect((await orderRow(order.id)).payment_status).toBe('paid');
    expect(await webhookAudits(payment.id)).toEqual(['paid']);

    // Re-delivery: duplicate ack, nothing moves.
    const again = await webhook('esewa', payload);
    expect(again.status).toBe(200);
    expect(again.body).toEqual({ received: true, outcome: 'duplicate', paymentId: payment.id });
    expect((await paymentRow(payment.id)).paid_at).toBe(paid.paid_at);
    expect((await orderRow(order.id)).payment_status).toBe('paid');
    expect(await webhookAudits(payment.id)).toEqual(['paid', 'duplicate']);

    // Paid, so the store may accept now.
    const accept = await call(
      'post',
      `${BASE}/stores/${ids.main}/orders/${order.id}/accept`,
      ownerToken,
    ).send({});
    expect(accept.status, JSON.stringify(accept.body)).toBe(200);
  });

  it('amount mismatch refuses 409, keeps evidence, corrected callback pays', async () => {
    const customer = await makeCustomer();
    const order = await placeCod(customer);
    const payment = await initiateOk(customer.token, order.id, 'khalti');
    const txnId = `${token}-txn-mismatch`;

    const res = await webhook('khalti', {
      paymentId: payment.id,
      txnId,
      amount: '1.00',
      outcome: 'paid',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect(res.body.code).toBe('PAYMENT_AMOUNT_MISMATCH');
    expect(res.body.params).toMatchObject({
      expectedAmount: order.total,
      receivedAmount: '1.00',
    });

    const row = await paymentRow(payment.id);
    expect(row.status).toBe('pending');
    expect(row.provider_txn_id).toBe(txnId);
    expect(row.provider_payload).toMatchObject({ amount: '1.00' });
    expect((await orderRow(order.id)).payment_status).toBe('pending');
    expect(await webhookAudits(payment.id)).toEqual(['amount_mismatch']);

    const corrected = await webhook('khalti', {
      paymentId: payment.id,
      txnId,
      amount: order.total,
      outcome: 'paid',
    });
    expect(corrected.status, JSON.stringify(corrected.body)).toBe(200);
    expect(corrected.body.outcome).toBe('paid');
    expect((await paymentRow(payment.id)).status).toBe('paid');
    expect((await orderRow(order.id)).payment_status).toBe('paid');
    expect(await webhookAudits(payment.id)).toEqual(['amount_mismatch', 'paid']);
  });

  it('unknown payment 404s with audit; bad signature 401s before any state', async () => {
    const unknownId = randomUUID();
    const res = await webhook('esewa', {
      paymentId: unknownId,
      txnId: `${token}-txn-unknown`,
      amount: '100.00',
      outcome: 'paid',
    });
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('NOT_FOUND');
    const audits = await helper.query<{ outcome: string }>(
      `SELECT new_data->>'outcome' AS outcome FROM audit_logs
        WHERE action = 'payment.webhook' AND new_data->>'paymentId' = $1`,
      [unknownId],
    );
    expect(audits.map((row) => row.outcome)).toEqual(['unknown_payment']);

    const customer = await makeCustomer();
    const order = await placeCod(customer);
    const payment = await initiateOk(customer.token, order.id, 'esewa');
    const forged = await webhook(
      'esewa',
      { paymentId: payment.id, txnId: `${token}-txn-forged`, amount: order.total, outcome: 'paid' },
      'wrong',
    );
    expect(forged.status).toBe(401);
    expect(forged.body.code).toBe('UNAUTHORIZED');
    expect((await paymentRow(payment.id)).status).toBe('pending');
    expect(await webhookAudits(payment.id)).toEqual([]);
  });

  it('a callback bound to another provider reference refuses 409 (T11.05)', async () => {
    const customer = await makeCustomer();
    const order = await placeCod(customer);
    const payment = await initiateOk(customer.token, order.id, 'khalti');

    // Initiation bound sim-<paymentId> as provider_ref; a
    // callback carrying a different reference (Khalti's pidx
    // replayed against another payment) must not judge it.
    const res = await webhook('khalti', {
      paymentId: payment.id,
      txnId: `${token}-txn-refmismatch`,
      amount: order.total,
      outcome: 'paid',
      providerRef: 'sim-someone-elses-pidx',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect(res.body.code).toBe('PAYMENT_STATUS_CONFLICT');
    expect((await paymentRow(payment.id)).status).toBe('pending');
    expect(await webhookAudits(payment.id)).toEqual(['provider_ref_mismatch']);

    // The correctly bound callback still pays.
    const ok = await webhook('khalti', {
      paymentId: payment.id,
      txnId: `${token}-txn-refok`,
      amount: order.total,
      outcome: 'paid',
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((await paymentRow(payment.id)).status).toBe('paid');
  });

  it('failed callback fails the attempt; paid callback cannot resurrect it; wallet retry pays', async () => {
    const customer = await makeCustomer();
    const order = await placeCod(customer);
    const payment = await initiateOk(customer.token, order.id, 'esewa');
    const txnId = `${token}-txn-failed`;

    const res = await webhook('esewa', {
      paymentId: payment.id,
      txnId,
      amount: null,
      outcome: 'failed',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.outcome).toBe('failed');
    expect((await paymentRow(payment.id)).status).toBe('failed');
    // ae2ab45 COD revert: the order started as COD, so a failed
    // online attempt returns it to cash-on-delivery (pending),
    // never stranding it unpaid-online.
    const reverted = await orderRow(order.id);
    expect(reverted.payment_status).toBe('pending');
    expect(reverted.payment_method).toBe('cod');

    const duplicate = await webhook('esewa', {
      paymentId: payment.id,
      txnId,
      amount: null,
      outcome: 'failed',
    });
    expect(duplicate.status).toBe(200);
    expect(duplicate.body.outcome).toBe('duplicate');

    // Money captured against a failed/superseded attempt is an
    // operations case: refuse loudly, never resurrect.
    const late = await webhook('esewa', {
      paymentId: payment.id,
      txnId: `${token}-txn-late`,
      amount: order.total,
      outcome: 'paid',
    });
    expect(late.status).toBe(409);
    expect(late.body.code).toBe('PAYMENT_STATUS_CONFLICT');
    expect((await paymentRow(payment.id)).status).toBe('failed');
    expect(await webhookAudits(payment.id)).toEqual(['failed', 'duplicate', 'status_conflict']);

    await helper.query(
      `INSERT INTO wallet_transactions (user_id, amount, reason, created_by)
       VALUES ($1, 1000, 'topup', $1)`,
      [customer.id],
    );
    const retry = await initiateOk(customer.token, order.id, 'wallet');
    expect(retry.status).toBe('paid');
    expect((await orderRow(order.id)).payment_status).toBe('paid');
  });

  it('a transaction id replayed against a different payment refuses 409', async () => {
    const customer = await makeCustomer();
    const first = await placeCod(customer);
    const firstPayment = await initiateOk(customer.token, first.id, 'esewa');
    const txnId = `${token}-txn-replay`;
    const paid = await webhook('esewa', {
      paymentId: firstPayment.id,
      txnId,
      amount: first.total,
      outcome: 'paid',
    });
    expect(paid.status).toBe(200);

    const second = await placeCod(customer);
    const secondPayment = await initiateOk(customer.token, second.id, 'esewa');
    const replay = await webhook('esewa', {
      paymentId: secondPayment.id,
      txnId,
      amount: second.total,
      outcome: 'paid',
    });
    expect(replay.status).toBe(409);
    expect(replay.body.code).toBe('PAYMENT_STATUS_CONFLICT');
    expect((await paymentRow(secondPayment.id)).status).toBe('pending');
    expect(await webhookAudits(secondPayment.id)).toEqual(['txn_replay']);
  });
});
