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
 * T5.04 top-up acceptance with a simulated adapter injected at
 * the provider port (the real eSewa/Khalti adapters are stubs
 * until T11.05; their 501 rollback is proven in
 * `wallet.e2e.test.ts`):
 *
 *   - initiation pends with a redirect and audits
 *     `wallet.topup_initiate`; the balance does not move;
 *   - idempotent replay answers the same top-up (200, redirect
 *     re-issued while pending, as-is once paid); the same key
 *     for a different amount/method conflicts, and the same
 *     key under another payer is their own top-up;
 *   - a verified paid callback marks the top-up paid and
 *     credits the wallet exactly once — linked ledger entry
 *     (reason `topup`, `payment_id`), `wallet.credit` audit —
 *     and duplicate delivery is a no-op ack with no second
 *     credit;
 *   - a failed callback credits nothing; an amount mismatch
 *     refuses and credits nothing, and the corrected callback
 *     then credits;
 *   - the credited balance pays an order by wallet (T5.02
 *     initiation), debiting exactly the total, and the ledger
 *     sums to the remaining balance.
 *
 * Skips cleanly without `etarkari_test`.
 */

/** The test double from `payment-webhook.e2e.test.ts`: header signature, raw-byte payload. */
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

interface TopupBody {
  id: string;
  purpose: string;
  method: string;
  status: string;
  amount: string;
  provider: string;
  redirect: { url: string; fields: Record<string, string> | null } | null;
  paidAt: string | null;
}

interface WalletBody {
  balance: string;
  currency: string;
  ledger: {
    items: Array<{
      id: string;
      reason: string;
      amount: string;
      balanceAfter: string;
      orderId: string | null;
      paymentId: string | null;
    }>;
    nextCursor: string | null;
  };
}

describeDb('wallet top-up with simulated provider (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;
  let keyCounter = 0;

  const token = `top${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  const ids: Record<string, string> = {};

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.113.${(ipCounter % 250) + 1}`;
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

  function topup(auth: string, amount: string, method: string, key: string = nextKey()) {
    return call('post', `${BASE}/me/wallet/topup`, auth)
      .set('Idempotency-Key', key)
      .send({ amount, method });
  }

  async function topupOk(
    auth: string,
    amount: string,
    method: string,
    key?: string,
  ): Promise<TopupBody> {
    const res = await topup(auth, amount, method, key);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as TopupBody;
  }

  async function getWallet(auth: string): Promise<WalletBody> {
    const res = await call('get', `${BASE}/me/wallet?limit=100`, auth);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as WalletBody;
  }

  function webhook(provider: string, payload: Record<string, unknown>) {
    return call('post', `${BASE}/webhooks/payments/${provider}`)
      .set('Content-Type', 'application/json')
      .set('x-sim-signature', 'valid')
      .send(JSON.stringify(payload, null, 2));
  }

  async function countRows(sql: string, params: unknown[]): Promise<number> {
    const rows = await helper.query<{ count: string }>(sql, params);
    return Number(rows[0].count);
  }

  async function auditActions(paymentId: string): Promise<string[]> {
    const rows = await helper.query<{ action: string }>(
      `SELECT action FROM audit_logs
        WHERE entity_type = 'payment' AND entity_id = $1
        ORDER BY created_at, id`,
      [paymentId],
    );
    return rows.map((row) => row.action);
  }

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-topup-e2e-'));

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
    const stores = await helper.query<{ id: string }>(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text,
                           location, status, is_open, min_order_amount,
                           max_delivery_distance_m)
       VALUES ($1, $2, 'तरकारी पसल', $3, $4, 'Main Road, Kathmandu',
               ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography,
               'approved', true, 200, 5000)
       RETURNING id`,
      [ids.owner, `Topup ${token}`, `${token}-main`, uniquePhone()],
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

  it('initiation pends with redirect + audit and does not credit; replay/conflict hold', async () => {
    const customer = await makeCustomer();
    const key = nextKey();

    const created = await topupOk(customer.token, '500.00', 'esewa', key);
    expect(created).toMatchObject({
      purpose: 'wallet_topup',
      method: 'esewa',
      status: 'pending',
      amount: '500.00',
      provider: 'esewa',
      paidAt: null,
    });
    expect(created.redirect?.url).toContain(created.id);
    expect(await auditActions(created.id)).toEqual(['wallet.topup_initiate']);

    const wallet = await getWallet(customer.token);
    expect(wallet.balance).toBe('0.00');
    expect(wallet.ledger.items).toEqual([]);

    // Replay: same key/amount/method, 200, same top-up,
    // redirect re-issued while pending, no second audit row.
    const replay = await topup(customer.token, '500', 'esewa', key);
    expect(replay.status, JSON.stringify(replay.body)).toBe(200);
    expect(replay.body.id).toBe(created.id);
    expect((replay.body as TopupBody).redirect?.url).toContain(created.id);
    expect(await auditActions(created.id)).toEqual(['wallet.topup_initiate']);

    // The same key for a different amount or method conflicts.
    for (const [amount, method] of [
      ['600.00', 'esewa'],
      ['500.00', 'khalti'],
    ] as const) {
      const conflict = await topup(customer.token, amount, method, key);
      expect(conflict.status).toBe(409);
      expect(conflict.body.code).toBe('IDEMPOTENCY_CONFLICT');
    }

    // A second top-up may pend beside the first — no supersede.
    const second = await topupOk(customer.token, '250.00', 'khalti');
    expect(second.id).not.toBe(created.id);
    expect(
      await countRows(
        `SELECT count(*)::text AS count FROM payments
          WHERE user_id = $1 AND purpose = 'wallet_topup' AND status = 'pending'`,
        [customer.id],
      ),
    ).toBe(2);

    // The same key under another payer is their own top-up.
    const other = await makeCustomer();
    const theirs = await topupOk(other.token, '500.00', 'esewa', key);
    expect(theirs.id).not.toBe(created.id);
  });

  it('verified paid callback credits exactly once; duplicate delivery is a no-op', async () => {
    const customer = await makeCustomer();
    const key = nextKey();
    const created = await topupOk(customer.token, '500.00', 'esewa', key);
    const payload = {
      paymentId: created.id,
      txnId: `${token}-txn-topup`,
      amount: '500.00',
      outcome: 'paid',
    };

    const res = await webhook('esewa', payload);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ received: true, outcome: 'paid', paymentId: created.id });

    const wallet = await getWallet(customer.token);
    expect(wallet.balance).toBe('500.00');
    expect(wallet.ledger.items).toHaveLength(1);
    expect(wallet.ledger.items[0]).toMatchObject({
      reason: 'topup',
      amount: '500.00',
      balanceAfter: '500.00',
      orderId: null,
      paymentId: created.id,
    });
    expect(await auditActions(created.id)).toEqual([
      'wallet.topup_initiate',
      'wallet.credit',
      'payment.webhook',
    ]);

    // Duplicate delivery: acked, no second credit, no second
    // wallet.credit audit.
    const duplicate = await webhook('esewa', payload);
    expect(duplicate.status).toBe(200);
    expect(duplicate.body.outcome).toBe('duplicate');
    const after = await getWallet(customer.token);
    expect(after.balance).toBe('500.00');
    expect(after.ledger.items).toHaveLength(1);
    expect(
      await countRows(
        `SELECT count(*)::text AS count FROM audit_logs
          WHERE entity_id = $1 AND action = 'wallet.credit'`,
        [created.id],
      ),
    ).toBe(1);

    // Replay after payment answers the paid top-up as-is.
    const replay = await topup(customer.token, '500.00', 'esewa', key);
    expect(replay.status).toBe(200);
    expect(replay.body).toMatchObject({ id: created.id, status: 'paid', redirect: null });
    expect((replay.body as TopupBody).paidAt).not.toBeNull();
  });

  it('failed callback credits nothing; mismatch refuses, corrected callback credits', async () => {
    const customer = await makeCustomer();

    const failed = await topupOk(customer.token, '300.00', 'khalti');
    const failedRes = await webhook('khalti', {
      paymentId: failed.id,
      txnId: `${token}-txn-failed`,
      amount: null,
      outcome: 'failed',
    });
    expect(failedRes.status).toBe(200);
    expect(failedRes.body.outcome).toBe('failed');
    expect((await getWallet(customer.token)).balance).toBe('0.00');

    const mismatched = await topupOk(customer.token, '400.00', 'esewa');
    const mismatchRes = await webhook('esewa', {
      paymentId: mismatched.id,
      txnId: `${token}-txn-mismatch`,
      amount: '399.00',
      outcome: 'paid',
    });
    expect(mismatchRes.status).toBe(409);
    expect(mismatchRes.body.code).toBe('PAYMENT_AMOUNT_MISMATCH');
    expect((await getWallet(customer.token)).balance).toBe('0.00');
    expect(
      await countRows(
        'SELECT count(*)::text AS count FROM wallet_transactions WHERE payment_id = $1',
        [mismatched.id],
      ),
    ).toBe(0);

    const corrected = await webhook('esewa', {
      paymentId: mismatched.id,
      txnId: `${token}-txn-mismatch`,
      amount: '400.00',
      outcome: 'paid',
    });
    expect(corrected.status, JSON.stringify(corrected.body)).toBe(200);
    const wallet = await getWallet(customer.token);
    expect(wallet.balance).toBe('400.00');
    expect(wallet.ledger.items).toHaveLength(1);
    expect(wallet.ledger.items[0].paymentId).toBe(mismatched.id);
  });

  it('credited balance pays an order by wallet, debiting exactly the total', async () => {
    const customer = await makeCustomer();
    const created = await topupOk(customer.token, '1000.00', 'esewa');
    const paid = await webhook('esewa', {
      paymentId: created.id,
      txnId: `${token}-txn-order`,
      amount: '1000.00',
      outcome: 'paid',
    });
    expect(paid.status).toBe(200);

    const orderRes = await call('post', `${BASE}/me/orders`, customer.token)
      .set('Idempotency-Key', nextKey())
      .send({
        storeId: ids.main,
        items: [{ variantId: ids.tomatoKg, quantity: '2' }],
        addressId: customer.addressId,
        paymentMethod: 'cod',
      });
    expect(orderRes.status, JSON.stringify(orderRes.body)).toBe(201);
    const order = orderRes.body as { id: string; total: string };

    const payRes = await call('post', `${BASE}/me/orders/${order.id}/payments`, customer.token)
      .set('Idempotency-Key', nextKey())
      .send({ method: 'wallet' });
    expect(payRes.status, JSON.stringify(payRes.body)).toBe(201);
    expect(payRes.body).toMatchObject({ method: 'wallet', status: 'paid', amount: order.total });

    const wallet = await getWallet(customer.token);
    const expectedBalance = (1000 - Number(order.total)).toFixed(2);
    expect(wallet.balance).toBe(expectedBalance);
    expect(
      wallet.ledger.items.map((item) => [item.reason, item.amount, item.balanceAfter]),
    ).toEqual([
      ['order_payment', `-${order.total}`, expectedBalance],
      ['topup', '1000.00', '1000.00'],
    ]);
    expect(wallet.ledger.items[0].orderId).toBe(order.id);
    expect(wallet.ledger.items[1].paymentId).toBe(created.id);

    // Ledger sums to balance, in the DB as on the wire.
    const rows = await helper.query<{ balance: string; ledger_sum: string }>(
      `SELECT (SELECT balance::text FROM wallets WHERE user_id = $1) AS balance,
              (SELECT COALESCE(SUM(amount), 0)::text
                 FROM wallet_transactions WHERE user_id = $1) AS ledger_sum`,
      [customer.id],
    );
    expect(rows[0].ledger_sum).toBe(rows[0].balance);
  });
});
