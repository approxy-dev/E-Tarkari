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
import type { AppConfig } from '../src/config/config.module.js';
import { DbService } from '../src/db/db.service.js';
import { API_GLOBAL_PREFIX, GLOBAL_PREFIX_EXEMPT_ROUTES } from '../src/http/routing.js';
import { MaintenanceJobs } from '../src/modules/jobs/maintenance-jobs.js';
import type { MoneyReconciliation } from '../src/modules/payments/reconciliation.js';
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
 * T5.09 acceptance: the admin payments report and the nightly
 * money-reconciliation job, against real PostgreSQL.
 *
 *   - report totals match seeded payments/refunds/wallet
 *     movements by method/purpose/status on an isolated
 *     historical Kathmandu day (the shared test database holds
 *     other suites' rows, so the range is a random day decades
 *     back that only this suite seeds; a payment the day before
 *     proves the boundary excludes it);
 *   - clean seeded data produces no findings for our rows, a
 *     refund pending 49 h is flagged stale and one pending 47 h
 *     is not;
 *   - owner-role corruption (the app role cannot write
 *     `wallets`, and no API path writes a wrong payment status)
 *     of one order's `payment_status` and one wallet balance is
 *     flagged exactly — by the report and by the job, twice,
 *     with the corrupted values still in place afterwards:
 *     report-only, never auto-fixed;
 *   - non-admins get 403, anonymous 401, invalid ranges 422.
 *
 * Corruption is restored in `finally`/`afterAll` so a failure
 * here cannot poison later suites with a standing discrepancy.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const CODE = '123456';
const HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';

interface ReportBody {
  from: string;
  to: string;
  timezone: string;
  payments: Array<{
    method: string;
    purpose: string;
    status: string;
    count: number;
    amount: string;
  }>;
  refunds: Array<{ status: string; count: number; amount: string }>;
  walletMovements: Array<{
    reason: string;
    count: number;
    credits: string;
    debits: string;
    net: string;
  }>;
  summary: {
    orderPaymentsCollected: string;
    walletTopupsCollected: string;
    refundsProcessed: string;
    netCollected: string;
    pendingRefundCount: number;
    pendingRefundAmount: string;
    walletBalanceTotal: string;
    walletCount: number;
  };
  reconciliation: MoneyReconciliation;
}

describeDb('admin payments report + money reconciliation (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let owner: pg.Pool;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;
  let adminId = '';
  let adminToken = '';
  let customerToken = '';
  let riderToken = '';
  let storeId = '';
  let variantId = '';

  const token = `rep${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  // An isolated historical day: 1970 + up to ~49 years of random
  // offset. 04:15 UTC is mid-morning in Kathmandu under every
  // historical offset, so the seeded rows fall inside the day.
  const dayOffset = Math.floor(Math.random() * 18_000);
  const reportDay = new Date(Date.UTC(1970, 0, 1 + dayOffset)).toISOString().slice(0, 10);
  const inRange = `${reportDay}T04:15:00.000Z`;
  const beforeRange = new Date(Date.parse(inRange) - 86_400_000).toISOString();

  const ids: Record<string, string> = {};

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.115.${(ipCounter % 250) + 1}`;
  }

  function call(path: string, auth?: string) {
    const req = request(app.getHttpServer()).get(path).set('X-Forwarded-For', nextIp());
    if (auth) req.set('Authorization', `Bearer ${auth}`);
    return req;
  }

  async function makeCustomer(): Promise<string> {
    const id = await insertUser(helper, { role: 'customer', phone: uniquePhone() });
    createdUsers.push(id);
    return id;
  }

  /** An order with `quantity` kg of the 100-NPR variant: total = quantity × 100. */
  async function seedOrder(customerId: string, method: string, quantity: number): Promise<string> {
    return helper.tx(customerId, async (client) => {
      const orders = await client.query<{ id: string }>(
        `INSERT INTO orders (store_id, customer_id, recipient_name, recipient_phone,
                             delivery_address_text, delivery_location, payment_method,
                             payment_status)
         VALUES ($1, $2, 'Test User', $3, 'Main Road, Kathmandu',
                 ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography,
                 $4::payment_method, 'pending')
         RETURNING id`,
        [storeId, customerId, uniquePhone(), method],
      );
      await client.query(
        'INSERT INTO order_items (order_id, variant_id, quantity) VALUES ($1, $2, $3)',
        [orders.rows[0].id, variantId, quantity],
      );
      return orders.rows[0].id;
    });
  }

  async function seedPayment(input: {
    orderId: string | null;
    userId: string;
    purpose: 'order' | 'wallet_topup';
    method: string;
    amount: string;
    status: 'pending' | 'paid';
    createdAt: string;
  }): Promise<string> {
    const rows = await helper.query<{ id: string }>(
      `INSERT INTO payments (order_id, user_id, purpose, method, amount, status,
                             provider, provider_txn_id, paid_at, created_at)
       VALUES ($1, $2, $3::payment_purpose, $4::payment_method, $5,
               $6::payment_status,
               CASE WHEN $4 IN ('esewa', 'khalti') THEN $4 END,
               CASE WHEN $4 IN ('esewa', 'khalti') THEN $7 END,
               CASE WHEN $6 = 'paid' THEN $8::timestamptz END,
               $8::timestamptz)
       RETURNING id`,
      [
        input.orderId,
        input.userId,
        input.purpose,
        input.method,
        input.amount,
        input.status,
        `${token}-txn-${randomUUID().slice(0, 8)}`,
        input.createdAt,
      ],
    );
    return rows[0].id;
  }

  /** Restores the two corrupted values; safe to call repeatedly. */
  async function restoreCorruption(): Promise<void> {
    if (ids.order1) {
      await owner.query(
        `UPDATE orders SET payment_status = 'partially_refunded' WHERE id = $1
           AND payment_status = 'pending'`,
        [ids.order1],
      );
    }
    if (ids.customerB) {
      await owner.query(
        `UPDATE wallets SET balance = balance - 7.77 WHERE user_id = $1 AND balance = 407.77`,
        [ids.customerB],
      );
    }
  }

  beforeAll(async () => {
    helper = openTestDb();
    owner = new pg.Pool({ connectionString: testOwnerDatabaseUrl, max: 1 });
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-payments-report-e2e-'));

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

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    (app as unknown as { set: (key: string, value: unknown) => void }).set('trust proxy', 1);
    app.setGlobalPrefix(API_GLOBAL_PREFIX, { exclude: [...GLOBAL_PREFIX_EXEMPT_ROUTES] });
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    tokens = app.get(TokenService);

    adminId = await insertUser(helper, { role: 'admin', phone: uniquePhone() });
    const ownerId = await insertUser(helper, { role: 'store_owner', phone: uniquePhone() });
    const riderId = await insertUser(helper, { role: 'rider', phone: uniquePhone() });
    createdUsers.push(adminId, ownerId, riderId);
    adminToken = (await tokens.sign({ userId: adminId, role: 'admin', sessionId: randomUUID() }))
      .token;
    riderToken = (await tokens.sign({ userId: riderId, role: 'rider', sessionId: randomUUID() }))
      .token;

    const stores = await helper.query<{ id: string }>(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text,
                           location, status, is_open, min_order_amount,
                           max_delivery_distance_m)
       VALUES ($1, $2, 'तरकारी पसल', $3, $4, 'Main Road, Kathmandu',
               ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography,
               'approved', true, 100, 5000)
       RETURNING id`,
      [ownerId, `Report Store ${token}`, `${token}-main`, uniquePhone()],
    );
    storeId = stores[0].id;
    // A zero-fee tier: the DB derives delivery_fee from the quote,
    // and zero keeps order totals exactly quantity × price.
    await helper.query(
      `INSERT INTO delivery_fee_tiers (store_id, up_to_distance_m, fee) VALUES ($1, 6000, 0)`,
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

    // --- the isolated historical day -----------------------------------
    // A: esewa order 200, paid, 60 refunded processed in range.
    const customerA = await makeCustomer();
    customerToken = (
      await tokens.sign({ userId: customerA, role: 'customer', sessionId: randomUUID() })
    ).token;
    ids.order1 = await seedOrder(customerA, 'esewa', 2);
    const payment1 = await seedPayment({
      orderId: ids.order1,
      userId: customerA,
      purpose: 'order',
      method: 'esewa',
      amount: '200.00',
      status: 'paid',
      createdAt: inRange,
    });
    const refunds1 = await helper.query<{ id: string }>(
      `INSERT INTO refunds (order_id, payment_id, amount, reason, created_at)
       VALUES ($1, $2, 60, 'weight adjustment', $3::timestamptz) RETURNING id`,
      [ids.order1, payment1, inRange],
    );
    await helper.query(
      `UPDATE refunds SET status = 'processed', processed_by = $2,
              processed_at = $3::timestamptz + interval '1 hour'
        WHERE id = $1`,
      [refunds1[0].id, adminId, inRange],
    );

    // B: esewa top-up 500 credited, wallet order 100 paid by wallet.
    ids.customerB = await makeCustomer();
    const topup = await seedPayment({
      orderId: null,
      userId: ids.customerB,
      purpose: 'wallet_topup',
      method: 'esewa',
      amount: '500.00',
      status: 'paid',
      createdAt: inRange,
    });
    await helper.query(
      `INSERT INTO wallet_transactions (user_id, amount, reason, payment_id, created_by, created_at)
       VALUES ($1, 500, 'topup', $2, $1, $3::timestamptz)`,
      [ids.customerB, topup, inRange],
    );
    ids.order2 = await seedOrder(ids.customerB, 'wallet', 1);
    await seedPayment({
      orderId: ids.order2,
      userId: ids.customerB,
      purpose: 'order',
      method: 'wallet',
      amount: '100.00',
      status: 'paid',
      createdAt: inRange,
    });
    await helper.query(
      `INSERT INTO wallet_transactions (user_id, amount, reason, order_id, created_by, created_at)
       VALUES ($1, -100, 'order_payment', $2, $1, $3::timestamptz)`,
      [ids.customerB, ids.order2, inRange],
    );

    // C: khalti pending in range; a COD pending the day before
    // must not appear in the range at all.
    const customerC = await makeCustomer();
    ids.order3 = await seedOrder(customerC, 'khalti', 2);
    await seedPayment({
      orderId: ids.order3,
      userId: customerC,
      purpose: 'order',
      method: 'khalti',
      amount: '200.00',
      status: 'pending',
      createdAt: inRange,
    });
    await seedPayment({
      orderId: ids.order3,
      userId: customerC,
      purpose: 'order',
      method: 'cod',
      amount: '200.00',
      status: 'pending',
      createdAt: beforeRange,
    });

    // D (today): COD paid 100; refunds pending 49 h (stale) and
    // 47 h (not stale).
    const customerD = await makeCustomer();
    ids.order4 = await seedOrder(customerD, 'cod', 1);
    const payment4 = await seedPayment({
      orderId: ids.order4,
      userId: customerD,
      purpose: 'order',
      method: 'cod',
      amount: '100.00',
      status: 'paid',
      createdAt: new Date().toISOString(),
    });
    const stale = await helper.query<{ id: string }>(
      `INSERT INTO refunds (order_id, payment_id, amount, reason, created_at)
       VALUES ($1, $2, 30, 'order cancelled', now() - interval '49 hours') RETURNING id`,
      [ids.order4, payment4],
    );
    ids.staleRefund = stale[0].id;
    const fresh = await helper.query<{ id: string }>(
      `INSERT INTO refunds (order_id, payment_id, amount, reason, created_at)
       VALUES ($1, $2, 10, 'weight adjustment', now() - interval '47 hours') RETURNING id`,
      [ids.order4, payment4],
    );
    ids.freshRefund = fresh[0].id;
  });

  afterAll(async () => {
    await restoreCorruption().catch(() => undefined);
    await app?.close();
    if (helper !== undefined) {
      await releaseUsers(helper, createdUsers);
      await helper.close();
    }
    await owner?.end();
    await rm(storageDir, { recursive: true, force: true });
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) delete process.env[key];
    }
    Object.assign(process.env, savedEnv);
  });

  it('report totals match the seeded day by method, purpose and status', async () => {
    const res = await call(
      `${BASE}/admin/reports/payments?from=${reportDay}&to=${reportDay}`,
      adminToken,
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const body = res.body as ReportBody;
    expect(body.from).toBe(reportDay);
    expect(body.to).toBe(reportDay);
    expect(body.timezone).toBe('Asia/Kathmandu');
    expect(body.payments).toEqual([
      {
        method: 'esewa',
        purpose: 'order',
        status: 'partially_refunded',
        count: 1,
        amount: '200.00',
      },
      { method: 'esewa', purpose: 'wallet_topup', status: 'paid', count: 1, amount: '500.00' },
      { method: 'khalti', purpose: 'order', status: 'pending', count: 1, amount: '200.00' },
      { method: 'wallet', purpose: 'order', status: 'paid', count: 1, amount: '100.00' },
    ]);
    expect(body.refunds).toEqual([{ status: 'processed', count: 1, amount: '60.00' }]);
    expect(body.walletMovements).toEqual([
      { reason: 'order_payment', count: 1, credits: '0.00', debits: '100.00', net: '-100.00' },
      { reason: 'topup', count: 1, credits: '500.00', debits: '0.00', net: '500.00' },
    ]);
    expect(body.summary).toMatchObject({
      orderPaymentsCollected: '300.00',
      walletTopupsCollected: '500.00',
      refundsProcessed: '60.00',
      netCollected: '740.00',
    });
    // Current values ride beside the range (shared DB: at least ours).
    expect(body.summary.pendingRefundCount).toBeGreaterThanOrEqual(2);
    expect(body.summary.walletCount).toBeGreaterThanOrEqual(1);
  });

  it('clean rows are silent; the 49 h refund is stale, the 47 h one is not', async () => {
    const res = await call(`${BASE}/admin/reports/payments`, adminToken);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const findings = (res.body as ReportBody).reconciliation;
    expect(findings.orderPaymentStatusMismatches.items.map((i) => i.orderId)).not.toContain(
      ids.order1,
    );
    expect(findings.walletBalanceMismatches.items.map((i) => i.userId)).not.toContain(
      ids.customerB,
    );
    const staleIds = findings.stalePendingRefunds.items.map((i) => i.refundId);
    expect(staleIds).toContain(ids.staleRefund);
    expect(staleIds).not.toContain(ids.freshRefund);
    const stale = findings.stalePendingRefunds.items.find((i) => i.refundId === ids.staleRefund);
    expect(stale).toMatchObject({ orderId: ids.order4, amount: '30.00' });
    expect(stale?.ageSeconds).toBeGreaterThan(48 * 3600);
  });

  it('owner-corrupted status and balance are flagged exactly, never auto-fixed', async () => {
    const db = new DbService({
      DATABASE_URL: testDatabaseUrl,
      DB_POOL_MAX: 2,
      DB_SSL: false,
      DB_STATEMENT_TIMEOUT_MS: 10_000,
      DB_IDLE_TX_TIMEOUT_MS: 15_000,
    } as unknown as AppConfig);
    const alerts: MoneyReconciliation[] = [];
    const jobs = new MaintenanceJobs(
      db,
      { onInventoryDrift: () => undefined },
      undefined,
      undefined,
      { onMoneyReconciliationFindings: (findings) => alerts.push(findings) },
    );
    try {
      await owner.query(`UPDATE orders SET payment_status = 'pending' WHERE id = $1`, [ids.order1]);
      await owner.query(`UPDATE wallets SET balance = balance + 7.77 WHERE user_id = $1`, [
        ids.customerB,
      ]);

      const res = await call(`${BASE}/admin/reports/payments`, adminToken);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const findings = (res.body as ReportBody).reconciliation;
      expect(
        findings.orderPaymentStatusMismatches.items.find((i) => i.orderId === ids.order1),
      ).toMatchObject({
        expectedStatus: 'partially_refunded',
        actualStatus: 'pending',
        orderTotal: '200.00',
        paidTotal: '200.00',
        refundedTotal: '60.00',
      });
      expect(
        findings.walletBalanceMismatches.items.find((i) => i.userId === ids.customerB),
      ).toEqual({
        userId: ids.customerB,
        balance: '407.77',
        ledgerSum: '400.00',
        difference: '7.77',
      });

      // The job flags the same rows, twice, identically.
      const first = await jobs.reconcileMoney(Date.now());
      const second = await jobs.reconcileMoney(Date.now());
      expect(second).toEqual(first);
      expect(alerts).toHaveLength(2);
      for (const alert of alerts) {
        expect(alert.orderPaymentStatusMismatches.items.map((i) => i.orderId)).toContain(
          ids.order1,
        );
        expect(alert.walletBalanceMismatches.items.map((i) => i.userId)).toContain(ids.customerB);
        expect(alert.stalePendingRefunds.items.map((i) => i.refundId)).toContain(ids.staleRefund);
      }

      // Report-only: the corrupted values are still exactly as
      // seeded — neither surface healed them.
      const order = await helper.query<{ payment_status: string }>(
        'SELECT payment_status::text AS payment_status FROM orders WHERE id = $1',
        [ids.order1],
      );
      expect(order[0].payment_status).toBe('pending');
      const wallet = await helper.query<{ balance: string }>(
        'SELECT balance::text AS balance FROM wallets WHERE user_id = $1',
        [ids.customerB],
      );
      expect(wallet[0].balance).toBe('407.77');
    } finally {
      await restoreCorruption();
      await db.onApplicationShutdown();
    }

    const healed = await call(`${BASE}/admin/reports/payments`, adminToken);
    const findings = (healed.body as ReportBody).reconciliation;
    expect(findings.orderPaymentStatusMismatches.items.map((i) => i.orderId)).not.toContain(
      ids.order1,
    );
    expect(findings.walletBalanceMismatches.items.map((i) => i.userId)).not.toContain(
      ids.customerB,
    );
  });

  it('non-admins get 403, anonymous 401, invalid ranges 422', async () => {
    expect((await call(`${BASE}/admin/reports/payments`)).status).toBe(401);
    expect((await call(`${BASE}/admin/reports/payments`, customerToken)).status).toBe(403);
    expect((await call(`${BASE}/admin/reports/payments`, riderToken)).status).toBe(403);

    const invalid = [
      'from=2026-12-15&to=2026-12-14',
      'from=2026-02-30&to=2026-03-01',
      'from=2024-01-01&to=2025-01-01',
      'from=2999-01-01',
      'storeId=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    ];
    for (const query of invalid) {
      const res = await call(`${BASE}/admin/reports/payments?${query}`, adminToken);
      expect(res.status, query).toBe(422);
      expect(res.body.code).toBe('VALIDATION_ERROR');
    }
  });
});
