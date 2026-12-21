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
import { AppError } from '../src/common/errors/app-error.js';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter.js';
import { API_GLOBAL_PREFIX, GLOBAL_PREFIX_EXEMPT_ROUTES } from '../src/http/routing.js';
import {
  PAYMENT_PROVIDER,
  type PaymentProviderPort,
  type ProviderRefund,
  type ProviderRefundInput,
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
 * T5.05 provider refund acceptance with a simulated adapter
 * injected at the provider port (the real eSewa/Khalti
 * adapters are stubs until T11.05; their 501-and-still-pending
 * shape is proven in `refunds.e2e.test.ts`):
 *
 *   - a provider-confirmed refund processes, stores the
 *     provider reference, syncs the payment, audits
 *     `refund.process`, and credits no wallet (the provider
 *     returned the money — crediting too would pay twice);
 *   - a repeat process conflicts and never re-asks the
 *     adapter;
 *   - a provider that accepts without settling (`pending`)
 *     leaves the refund pending with its reference recorded,
 *     and the admin's retry — same refund id, the adapter's
 *     idempotency key — completes it.
 *
 * Skips cleanly without `etarkari_test`.
 */

/**
 * Simulated adapter: records every refund ask. A refund whose
 * reason names `settle-later` answers `pending` on the first
 * ask and `processed` on the retry, deduped by refund id —
 * the contract the port requires of a real adapter.
 */
class SimulatedPaymentProvider implements PaymentProviderPort {
  readonly refundCalls: ProviderRefundInput[] = [];
  private readonly asked = new Set<string>();

  isEnabled() {
    return true;
  }

  initiate() {
    return Promise.resolve({ redirect: null, providerRef: 'sim-ref' });
  }

  verifyCallback() {
    return Promise.reject(new AppError('NOT_IMPLEMENTED'));
  }

  refund(input: ProviderRefundInput): Promise<ProviderRefund> {
    this.refundCalls.push(input);
    const firstAsk = !this.asked.has(input.refundId);
    this.asked.add(input.refundId);
    if (firstAsk && input.reason === 'settle-later') {
      return Promise.resolve({
        providerRefundId: `sim-pending-${input.refundId}`,
        status: 'pending',
      });
    }
    return Promise.resolve({
      providerRefundId: `sim-refund-${input.refundId}`,
      status: 'processed',
    });
  }
}

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const CODE = '123456';
const HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';

describeDb('provider refund processing with simulated adapter (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const savedEnv = { ...process.env };
  const provider = new SimulatedPaymentProvider();
  let ipCounter = 0;
  let adminId = '';
  let adminToken = '';
  let storeId = '';
  let variantId = '';

  const token = `prf${randomUUID().replace(/-/g, '').slice(0, 10)}`;

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.115.${(ipCounter % 250) + 1}`;
  }

  function call(method: 'get' | 'post', path: string, auth?: string) {
    const req = request(app.getHttpServer())[method](path).set('X-Forwarded-For', nextIp());
    if (auth) req.set('Authorization', `Bearer ${auth}`);
    return req;
  }

  /**
   * An order with a captured provider payment and a queued
   * refund, seeded directly — the payment row is what a
   * verified callback leaves, the refund what cancellation
   * queues. One line item, because an order without items is
   * refused; the refund cap judges against the paid payment,
   * which is the money being returned.
   */
  async function seedProviderRefund(
    method: 'esewa' | 'khalti',
    amount: string,
    reason: string,
  ): Promise<{ customerId: string; paymentId: string; refundId: string; txnId: string }> {
    const customerId = await insertUser(helper, { role: 'customer', phone: uniquePhone() });
    createdUsers.push(customerId);
    const orderId = await helper.tx(customerId, async (client) => {
      const orders = await client.query<{ id: string }>(
        `INSERT INTO orders (store_id, customer_id, recipient_name, recipient_phone,
                             delivery_address_text, delivery_location, payment_method,
                             payment_status)
         VALUES ($1, $2, 'Test User', $3, 'Main Road, Kathmandu',
                 ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography,
                 $4::payment_method, 'paid')
         RETURNING id`,
        [storeId, customerId, uniquePhone(), method],
      );
      await client.query(
        'INSERT INTO order_items (order_id, variant_id, quantity) VALUES ($1, $2, 2)',
        [orders.rows[0].id, variantId],
      );
      return orders.rows[0].id;
    });
    const orders = [{ id: orderId }];
    const txnId = `${token}-txn-${randomUUID().slice(0, 8)}`;
    const payments = await helper.query<{ id: string }>(
      `INSERT INTO payments (order_id, user_id, purpose, method, amount, status,
                             provider, provider_txn_id, paid_at)
       VALUES ($1, $2, 'order', $3::payment_method, 230, 'paid', $3, $4, now())
       RETURNING id`,
      [orders[0].id, customerId, method, txnId],
    );
    const refunds = await helper.query<{ id: string }>(
      `INSERT INTO refunds (order_id, payment_id, amount, reason)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [orders[0].id, payments[0].id, amount, reason],
    );
    return { customerId, paymentId: payments[0].id, refundId: refunds[0].id, txnId };
  }

  function processRefund(refundId: string) {
    return call('post', `${BASE}/admin/refunds/${refundId}/process`, adminToken).send({});
  }

  async function walletCredits(customerId: string): Promise<number> {
    const rows = await helper.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM wallet_transactions WHERE user_id = $1`,
      [customerId],
    );
    return Number(rows[0].count);
  }

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-refund-provider-e2e-'));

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
      .useValue(provider)
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    (app as unknown as { set: (key: string, value: unknown) => void }).set('trust proxy', 1);
    app.setGlobalPrefix(API_GLOBAL_PREFIX, { exclude: [...GLOBAL_PREFIX_EXEMPT_ROUTES] });
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    tokens = app.get(TokenService);

    adminId = await insertUser(helper, { role: 'admin', phone: uniquePhone() });
    const ownerId = await insertUser(helper, { role: 'store_owner', phone: uniquePhone() });
    createdUsers.push(adminId, ownerId);
    adminToken = (await tokens.sign({ userId: adminId, role: 'admin', sessionId: randomUUID() }))
      .token;
    const stores = await helper.query<{ id: string }>(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text,
                           location, status, is_open, min_order_amount,
                           max_delivery_distance_m)
       VALUES ($1, $2, 'तरकारी पसल', $3, $4, 'Main Road, Kathmandu',
               ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography,
               'approved', true, 200, 5000)
       RETURNING id`,
      [ownerId, `Provider Refunds ${token}`, `${token}-main`, uniquePhone()],
    );
    storeId = stores[0].id;
    await helper.query(
      `INSERT INTO delivery_fee_tiers (store_id, up_to_distance_m, fee)
       VALUES ($1, 3000, 50), ($1, 6000, 80)`,
      [storeId],
    );
    const products = await helper.query<{ id: string }>(
      `INSERT INTO products (store_id, name_en, name_ne, base_unit, is_active)
       VALUES ($1, $2, 'तरकारी', 'kg', true) RETURNING id`,
      [storeId, `Tomato ${token}`],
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
      await releaseUsers(helper, createdUsers);
      await helper.close();
    }
    await rm(storageDir, { recursive: true, force: true });
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) delete process.env[key];
    }
    Object.assign(process.env, savedEnv);
  });

  it('provider-confirmed refund processes, stores the reference, credits no wallet', async () => {
    const { customerId, paymentId, refundId, txnId } = await seedProviderRefund(
      'esewa',
      '60.00',
      'order cancelled',
    );

    const processed = await processRefund(refundId);
    expect(processed.status, JSON.stringify(processed.body)).toBe(200);
    expect(processed.body).toMatchObject({
      status: 'processed',
      method: 'esewa',
      destination: 'provider',
      providerRef: `sim-refund-${refundId}`,
      processedBy: adminId,
    });

    expect(provider.refundCalls).toContainEqual({
      provider: 'esewa',
      refundId,
      paymentId,
      providerTxnId: txnId,
      amount: '60.00',
      reason: 'order cancelled',
    });
    expect(await walletCredits(customerId)).toBe(0);
    const payment = await helper.query<{ status: string }>(
      'SELECT status::text AS status FROM payments WHERE id = $1',
      [paymentId],
    );
    expect(payment[0].status).toBe('partially_refunded');
    const audit = await helper.query<{ action: string; actor_user_id: string }>(
      `SELECT action, actor_user_id FROM audit_logs
        WHERE entity_type = 'refund' AND entity_id = $1`,
      [refundId],
    );
    expect(audit).toEqual([{ action: 'refund.process', actor_user_id: adminId }]);

    // Repeat: conflict, and the adapter is not asked again.
    const callsBefore = provider.refundCalls.length;
    const again = await processRefund(refundId);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('REFUND_STATUS_CONFLICT');
    expect(provider.refundCalls).toHaveLength(callsBefore);
    expect(await walletCredits(customerId)).toBe(0);
  });

  it('provider-pending stays pending with its reference; the retry completes it', async () => {
    const { customerId, refundId } = await seedProviderRefund('khalti', '40.00', 'settle-later');

    const accepted = await processRefund(refundId);
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    expect(accepted.body).toMatchObject({
      status: 'pending',
      destination: 'provider',
      providerRef: `sim-pending-${refundId}`,
      processedBy: null,
      processedAt: null,
    });
    expect(await walletCredits(customerId)).toBe(0);
    const audit = await helper.query<{ new_data: { outcome?: string } }>(
      `SELECT new_data FROM audit_logs
        WHERE entity_type = 'refund' AND entity_id = $1 AND action = 'refund.process'`,
      [refundId],
    );
    expect(audit).toHaveLength(1);
    expect(audit[0].new_data.outcome).toBe('provider_pending');

    const settled = await processRefund(refundId);
    expect(settled.status, JSON.stringify(settled.body)).toBe(200);
    expect(settled.body).toMatchObject({
      status: 'processed',
      providerRef: `sim-refund-${refundId}`,
      processedBy: adminId,
    });
    // Both asks carried the same refund id — the adapter's
    // idempotency key.
    const asks = provider.refundCalls.filter((call) => call.refundId === refundId);
    expect(asks).toHaveLength(2);
    expect(await walletCredits(customerId)).toBe(0);
  });
});
