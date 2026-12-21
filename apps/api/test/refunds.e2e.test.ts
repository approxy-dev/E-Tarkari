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
 * T5.05 refund processing acceptance, real stub adapters:
 *
 *   - a queued weight-adjustment refund (wallet-paid,
 *     under-weighed, ready) appears in the admin queue and
 *     processes to a wallet credit — balance, ledger entry,
 *     `processed_by`, audit — and a repeat process conflicts
 *     without crediting twice;
 *   - a COD refund credits the wallet (cash already collected;
 *     the 0009 `refund_effects` route);
 *   - a provider refund meets the stub: 501, still `pending`,
 *     nothing stamped, no audit row;
 *   - failing is terminal with the reason stored; process and
 *     re-fail after it conflict;
 *   - the queue is oldest first with status filter, cursor
 *     paging and queue age; non-admins get 403, anonymous 401,
 *     cookie-without-CSRF 403.
 *
 * The simulated-provider success shape is
 * `refunds-provider.e2e.test.ts`. Skips cleanly without
 * `etarkari_test`.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const CODE = '123456';
const HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';

interface OrderBody {
  id: string;
  total: string;
  refunds: Array<{ id: string; amount: string; status: string }>;
}

interface RefundBody {
  id: string;
  orderId: string;
  orderNumber: string;
  customer: { id: string; fullName: string; phone: string };
  paymentId: string | null;
  method: string;
  destination: string;
  amount: string;
  status: string;
  reason: string | null;
  providerRef: string | null;
  processedBy: string | null;
  processedAt: string | null;
  ageSeconds: number;
}

describeDb('admin refund processing (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;
  let keyCounter = 0;
  let adminId = '';
  let adminToken = '';
  let ownerToken = '';
  let riderToken = '';

  const token = `ref${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  const ids: Record<string, string> = {};

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.114.${(ipCounter % 250) + 1}`;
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

  /** 2 kg tomato + 1 kg potato, COD. */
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

  async function fundWallet(customerId: string, amount: string): Promise<void> {
    await helper.query(
      `INSERT INTO wallet_transactions (user_id, amount, reason, created_by)
       VALUES ($1, $2, 'topup', $1)`,
      [customerId, amount],
    );
  }

  async function walletBalance(customerId: string): Promise<string> {
    const rows = await helper.query<{ balance: string }>(
      `SELECT COALESCE((SELECT balance FROM wallets WHERE user_id = $1), 0)::text AS balance`,
      [customerId],
    );
    return Number(rows[0].balance).toFixed(2);
  }

  async function countRows(sql: string, params: unknown[]): Promise<number> {
    const rows = await helper.query<{ count: string }>(sql, params);
    return Number(rows[0].count);
  }

  /**
   * A captured payment plus a queued refund against it, seeded
   * directly: the COD row is what the delivery trigger writes,
   * the provider row what a verified callback writes — neither
   * is reachable end-to-end until delivery/provider go-live.
   */
  async function seedRefund(
    customerId: string,
    order: OrderBody,
    method: 'cod' | 'esewa' | 'wallet',
    amount: string,
    reason: string,
    ageHours = 0,
  ): Promise<{ paymentId: string; refundId: string }> {
    const payments = await helper.query<{ id: string }>(
      `INSERT INTO payments (order_id, user_id, purpose, method, amount, status,
                             provider, provider_txn_id, paid_at)
       VALUES ($1, $2, 'order', $3::payment_method, $4, 'paid',
               CASE WHEN $3 IN ('esewa', 'khalti') THEN $3 END,
               CASE WHEN $3 IN ('esewa', 'khalti') THEN $5 END,
               now())
       RETURNING id`,
      [order.id, customerId, method, order.total, `${token}-txn-${nextKey()}`],
    );
    await helper.query(`UPDATE orders SET payment_method = $2 WHERE id = $1`, [order.id, method]);
    const refunds = await helper.query<{ id: string }>(
      `INSERT INTO refunds (order_id, payment_id, amount, reason, created_at)
       VALUES ($1, $2, $3, $4, now() - make_interval(hours => $5))
       RETURNING id`,
      [order.id, payments[0].id, amount, reason, ageHours],
    );
    return { paymentId: payments[0].id, refundId: refunds[0].id };
  }

  function processRefund(refundId: string, auth: string = adminToken) {
    return call('post', `${BASE}/admin/refunds/${refundId}/process`, auth).send({});
  }

  async function auditActions(refundId: string): Promise<string[]> {
    const rows = await helper.query<{ action: string }>(
      `SELECT action FROM audit_logs
        WHERE entity_type = 'refund' AND entity_id = $1
        ORDER BY created_at, id`,
      [refundId],
    );
    return rows.map((row) => row.action);
  }

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-refunds-e2e-'));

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
    ids.owner = await insertUser(helper, { role: 'store_owner', phone: uniquePhone() });
    const riderId = await insertUser(helper, { role: 'rider', phone: uniquePhone() });
    createdUsers.push(adminId, ids.owner, riderId);
    adminToken = (await tokens.sign({ userId: adminId, role: 'admin', sessionId: randomUUID() }))
      .token;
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
      [ids.owner, `Refunds ${token}`, `${token}-main`, uniquePhone()],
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

  it('queued weight refund processes to the wallet balance, exactly once', async () => {
    const customer = await makeCustomer();
    await fundWallet(customer.id, '1000');
    const order = await placeCod(customer);
    const pay = await call('post', `${BASE}/me/orders/${order.id}/payments`, customer.token)
      .set('Idempotency-Key', nextKey())
      .send({ method: 'wallet' });
    expect(pay.status, JSON.stringify(pay.body)).toBe(201);

    const act = (action: string) =>
      call('post', `${BASE}/stores/${ids.main}/orders/${order.id}/${action}`, ownerToken).send({});
    expect((await act('accept')).status).toBe(200);
    expect((await act('preparing')).status).toBe(200);
    for (const [variantId, quantityFulfilled] of [
      [ids.tomatoKg, '1.5'],
      [ids.potatoKg, '1'],
    ] as const) {
      const items = await helper.query<{ id: string }>(
        'SELECT id FROM order_items WHERE order_id = $1 AND variant_id = $2',
        [order.id, variantId],
      );
      const weighed = await call(
        'patch',
        `${BASE}/stores/${ids.main}/orders/${order.id}/items/${items[0].id}`,
        ownerToken,
      ).send({ quantityFulfilled });
      expect(weighed.status, JSON.stringify(weighed.body)).toBe(200);
    }
    const ready = await act('ready');
    expect(ready.status, JSON.stringify(ready.body)).toBe(200);
    const queued = (ready.body as OrderBody).refunds;
    expect(queued).toHaveLength(1);
    const refundId = queued[0].id;
    const adjustedTotal = (ready.body as OrderBody).total;
    expect(Number(queued[0].amount)).toBeCloseTo(Number(order.total) - Number(adjustedTotal), 2);

    // The queue row: original method, destination, age.
    const detail = await call('get', `${BASE}/admin/refunds/${refundId}`, adminToken);
    expect(detail.status, JSON.stringify(detail.body)).toBe(200);
    expect(detail.body).toMatchObject({
      id: refundId,
      orderId: order.id,
      method: 'wallet',
      destination: 'wallet',
      amount: queued[0].amount,
      status: 'pending',
      reason: 'weight adjustment',
      processedBy: null,
      processedAt: null,
    });
    expect((detail.body as RefundBody).customer.id).toBe(customer.id);
    expect((detail.body as RefundBody).ageSeconds).toBeGreaterThanOrEqual(0);

    const balanceBefore = await walletBalance(customer.id);
    expect(balanceBefore).toBe((1000 - Number(order.total)).toFixed(2));

    const processed = await processRefund(refundId);
    expect(processed.status, JSON.stringify(processed.body)).toBe(200);
    expect(processed.body).toMatchObject({
      status: 'processed',
      processedBy: adminId,
      destination: 'wallet',
    });
    expect((processed.body as RefundBody).processedAt).not.toBeNull();

    // Balance is exactly the top-up minus the weighed total,
    // with one refund ledger entry for the difference.
    expect(await walletBalance(customer.id)).toBe((1000 - Number(adjustedTotal)).toFixed(2));
    const ledger = await helper.query<{ reason: string; amount: string }>(
      `SELECT reason::text AS reason, amount::text AS amount
         FROM wallet_transactions WHERE user_id = $1 AND order_id = $2
        ORDER BY id`,
      [customer.id, order.id],
    );
    expect(ledger).toEqual([
      { reason: 'order_payment', amount: `-${order.total}` },
      { reason: 'refund', amount: queued[0].amount },
    ]);
    expect(await auditActions(refundId)).toEqual(['refund.process']);

    // Repeat process: 409, no second credit, no second audit.
    const again = await processRefund(refundId);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('REFUND_STATUS_CONFLICT');
    expect(await walletBalance(customer.id)).toBe((1000 - Number(adjustedTotal)).toFixed(2));
    expect(
      await countRows(
        `SELECT count(*)::text AS count FROM wallet_transactions
          WHERE user_id = $1 AND order_id = $2 AND reason = 'refund'`,
        [customer.id, order.id],
      ),
    ).toBe(1);
    expect(await auditActions(refundId)).toEqual(['refund.process']);
  });

  it('COD refund becomes wallet credit', async () => {
    const customer = await makeCustomer();
    const order = await placeCod(customer);
    const { paymentId, refundId } = await seedRefund(
      customer.id,
      order,
      'cod',
      '50.00',
      'spoiled item',
    );

    const detail = await call('get', `${BASE}/admin/refunds/${refundId}`, adminToken);
    expect(detail.body).toMatchObject({ method: 'cod', destination: 'wallet', status: 'pending' });

    const processed = await processRefund(refundId);
    expect(processed.status, JSON.stringify(processed.body)).toBe(200);
    expect(processed.body).toMatchObject({ status: 'processed', processedBy: adminId });

    expect(await walletBalance(customer.id)).toBe('50.00');
    const ledger = await helper.query<{ reason: string; amount: string; note: string }>(
      `SELECT reason::text AS reason, amount::text AS amount, note
         FROM wallet_transactions WHERE user_id = $1`,
      [customer.id],
    );
    expect(ledger).toEqual([
      { reason: 'refund', amount: '50.00', note: 'COD refund issued as wallet credit' },
    ]);
    const payment = await helper.query<{ status: string }>(
      'SELECT status::text AS status FROM payments WHERE id = $1',
      [paymentId],
    );
    expect(payment[0].status).toBe('partially_refunded');
  });

  it('provider refund meets the stub: 501 and still pending, nothing stamped', async () => {
    const customer = await makeCustomer();
    const order = await placeCod(customer);
    const { refundId } = await seedRefund(customer.id, order, 'esewa', '60.00', 'order cancelled');

    const detail = await call('get', `${BASE}/admin/refunds/${refundId}`, adminToken);
    expect(detail.body).toMatchObject({
      method: 'esewa',
      destination: 'provider',
      status: 'pending',
    });

    const refused = await processRefund(refundId);
    expect(refused.status, JSON.stringify(refused.body)).toBe(501);
    expect(refused.body.code).toBe('NOT_IMPLEMENTED');

    const after = await call('get', `${BASE}/admin/refunds/${refundId}`, adminToken);
    expect(after.body).toMatchObject({
      status: 'pending',
      processedBy: null,
      processedAt: null,
      providerRef: null,
    });
    expect(await walletBalance(customer.id)).toBe('0.00');
    expect(await auditActions(refundId)).toEqual([]);
  });

  it('fail is terminal, stores the reason, and frees nothing to process', async () => {
    const customer = await makeCustomer();
    const order = await placeCod(customer);
    const { refundId } = await seedRefund(
      customer.id,
      order,
      'wallet',
      '25.00',
      'weight adjustment',
    );

    const noReason = await call('post', `${BASE}/admin/refunds/${refundId}/fail`, adminToken).send(
      {},
    );
    expect(noReason.status).toBe(422);

    const failed = await call('post', `${BASE}/admin/refunds/${refundId}/fail`, adminToken).send({
      reason: 'duplicate of an earlier refund',
    });
    expect(failed.status, JSON.stringify(failed.body)).toBe(200);
    expect(failed.body).toMatchObject({
      status: 'failed',
      reason: 'duplicate of an earlier refund',
      processedBy: adminId,
    });
    expect(await walletBalance(customer.id)).toBe('0.00');
    expect(await auditActions(refundId)).toEqual(['refund.fail']);

    const processAfterFail = await processRefund(refundId);
    expect(processAfterFail.status).toBe(409);
    expect(processAfterFail.body.code).toBe('REFUND_STATUS_CONFLICT');
    const failAgain = await call('post', `${BASE}/admin/refunds/${refundId}/fail`, adminToken).send(
      { reason: 'again' },
    );
    expect(failAgain.status).toBe(409);
    expect(await walletBalance(customer.id)).toBe('0.00');
    expect(await auditActions(refundId)).toEqual(['refund.fail']);
  });

  it('queue is oldest first with status filter, cursor paging and age', async () => {
    const customer = await makeCustomer();
    const seeded: string[] = [];
    for (const ageHours of [5, 3, 1]) {
      const order = await placeCod(customer);
      const { refundId } = await seedRefund(
        customer.id,
        order,
        'cod',
        '10.00',
        'spoiled item',
        ageHours,
      );
      seeded.push(refundId);
    }

    const page = await call('get', `${BASE}/admin/refunds?status=pending&limit=100`, adminToken);
    expect(page.status, JSON.stringify(page.body)).toBe(200);
    const items = (page.body as { items: RefundBody[] }).items;
    const ours = items.filter((item) => seeded.includes(item.id));
    // Oldest first: the 5h refund precedes the 3h, then the 1h.
    expect(ours.map((item) => item.id)).toEqual(seeded);
    expect(ours[0].ageSeconds).toBeGreaterThanOrEqual(5 * 3600);
    expect(ours.every((item) => item.status === 'pending')).toBe(true);

    const decided = await call(
      'get',
      `${BASE}/admin/refunds?status=processed&limit=100`,
      adminToken,
    );
    expect(
      (decided.body as { items: RefundBody[] }).items.some((item) => seeded.includes(item.id)),
    ).toBe(false);

    const first = await call('get', `${BASE}/admin/refunds?limit=1`, adminToken);
    const firstBody = first.body as { items: RefundBody[]; nextCursor: string | null };
    expect(firstBody.items).toHaveLength(1);
    expect(firstBody.nextCursor).not.toBeNull();
    const second = await call(
      'get',
      `${BASE}/admin/refunds?limit=1&cursor=${encodeURIComponent(firstBody.nextCursor!)}`,
      adminToken,
    );
    expect((second.body as { items: RefundBody[] }).items[0].id).not.toBe(firstBody.items[0].id);

    const forged = await call('get', `${BASE}/admin/refunds?cursor=not-a-cursor`, adminToken);
    expect(forged.status).toBe(422);
    const missing = await call(
      'get',
      `${BASE}/admin/refunds/00000000-0000-4000-8000-000000000001`,
      adminToken,
    );
    expect(missing.status).toBe(404);
  });

  it('non-admin 403, anonymous 401, cookie without CSRF 403', async () => {
    const customer = await makeCustomer();
    const order = await placeCod(customer);
    const { refundId } = await seedRefund(customer.id, order, 'cod', '10.00', 'spoiled item');

    for (const auth of [customer.token, riderToken, ownerToken]) {
      expect((await call('get', `${BASE}/admin/refunds`, auth)).status).toBe(403);
      expect((await call('get', `${BASE}/admin/refunds/${refundId}`, auth)).status).toBe(403);
      expect((await processRefund(refundId, auth)).status).toBe(403);
      expect(
        (await call('post', `${BASE}/admin/refunds/${refundId}/fail`, auth).send({ reason: 'x' }))
          .status,
      ).toBe(403);
    }
    expect((await call('get', `${BASE}/admin/refunds`)).status).toBe(401);
    expect((await call('post', `${BASE}/admin/refunds/${refundId}/process`).send({})).status).toBe(
      401,
    );

    const cookieOnly = await request(app.getHttpServer())
      .post(`${BASE}/admin/refunds/${refundId}/process`)
      .set('X-Forwarded-For', nextIp())
      .set('Cookie', `et_at=${adminToken}`)
      .send({});
    expect(cookieOnly.status).toBe(403);
    expect(cookieOnly.body.code).toBe('CSRF_INVALID');

    // None of the refusals decided it.
    const detail = await call('get', `${BASE}/admin/refunds/${refundId}`, adminToken);
    expect(detail.body).toMatchObject({ status: 'pending', processedBy: null });
  });
});
