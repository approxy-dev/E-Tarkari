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
 * T4.08 acceptance over real HTTP against real PostgreSQL:
 *
 *   - list/detail are the caller's only (foreign/missing/malformed
 *     one 404), newest first, keyset-paged, status-filtered, and
 *     never carry the delivery code;
 *   - detail renders snapshot lines with fulfilled quantities,
 *     money, store, address snapshot, history and refunds;
 *   - cancel from pending/accepted/preparing with a required
 *     reason restores reserved stock and coupon usage (the coupon
 *     is usable again), queues a pending refund for a wallet
 *     order, stamps cancelled_by/reason/at, writes history with
 *     the customer as actor and an `order.cancel` audit row;
 *   - cancel from `ready_for_pickup` and a repeat cancel are 409
 *     `INVALID_ORDER_STATE`; anonymous 401, rider 403, cookie
 *     without CSRF 403.
 *
 * Orders are placed through the real placement endpoint; store
 * transitions walk by SQL until T4.09 lands. Fixtures carry a
 * unique token. Skips cleanly without `etarkari_test`.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const CODE = '123456';

interface PlacedBody {
  id: string;
  total: string;
  deliveryCode: string | null;
  [key: string]: unknown;
}

describeDb('customer order reads + cancel (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;
  let keyCounter = 0;

  const token = `reads${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  const ids: Record<string, string> = {};
  let riderToken = '';

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.109.${(ipCounter % 250) + 1}`;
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

  function itemsBody(
    customer: { addressId: string },
    overrides: Record<string, unknown> = {},
  ): Record<string, unknown> {
    return {
      storeId: ids.main,
      items: [
        { variantId: ids.tomatoKg, quantity: '2' },
        { variantId: ids.potatoKg, quantity: '1' },
      ],
      addressId: customer.addressId,
      paymentMethod: 'cod',
      ...overrides,
    };
  }

  async function placeOk(auth: string, body: Record<string, unknown>): Promise<PlacedBody> {
    keyCounter += 1;
    const res = await call('post', `${BASE}/me/orders`, auth)
      .set('Idempotency-Key', `${token}-key-${keyCounter}`)
      .send(body);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as PlacedBody;
  }

  function cancel(auth: string, orderId: string, body: Record<string, unknown>) {
    return call('post', `${BASE}/me/orders/${orderId}/cancel`, auth).send(body);
  }

  async function countRows(sql: string, params: unknown[]): Promise<number> {
    const rows = await helper.query<{ count: string }>(sql, params);
    return Number(rows[0].count);
  }

  async function reservedQty(productId: string): Promise<number> {
    const rows = await helper.query<{ reserved_qty: string }>(
      'SELECT reserved_qty::text FROM inventory WHERE product_id = $1',
      [productId],
    );
    return Number(rows[0].reserved_qty);
  }

  /** Store-side walk by SQL until T4.09; actor null, as a job's would be. */
  async function walk(orderId: string, ...statuses: string[]): Promise<void> {
    for (const status of statuses) {
      await helper.query('UPDATE orders SET status = $2 WHERE id = $1', [orderId, status]);
    }
  }

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-reads-e2e-'));

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = CODE;
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-at-least-32-bytes-long';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-at-least-32-bytes';
    process.env.HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
    process.env.ENCRYPTION_KEY_VERSION = '1';
    delete process.env.ENCRYPTION_KEY_PREVIOUS;
    delete process.env.ENCRYPTION_KEY_PREVIOUS_VERSIONS;
    process.env.COOKIE_SECURE = 'false';
    delete process.env.COOKIE_DOMAIN;
    delete process.env.REDIS_URL;
    process.env.STORAGE_PROVIDER = 'local';
    process.env.STORAGE_LOCAL_DIR = storageDir;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    (app as unknown as { set: (key: string, value: unknown) => void }).set('trust proxy', 1);
    app.setGlobalPrefix(API_GLOBAL_PREFIX, { exclude: [...GLOBAL_PREFIX_EXEMPT_ROUTES] });
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    tokens = app.get(TokenService);

    ids.admin = await insertUser(helper, { role: 'admin', phone: uniquePhone() });
    ids.owner = await insertUser(helper, { role: 'store_owner', phone: uniquePhone() });
    const riderId = await insertUser(helper, { role: 'rider', phone: uniquePhone() });
    createdUsers.push(ids.admin, ids.owner, riderId);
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
      [ids.owner, `Reads ${token}`, `${token}-main`, uniquePhone()],
    );
    ids.main = stores[0].id;
    await helper.query(
      `INSERT INTO delivery_fee_tiers (store_id, up_to_distance_m, fee)
       VALUES ($1, 3000, 50), ($1, 6000, 80)`,
      [ids.main],
    );

    for (const [key, nameEn, price] of [
      ['tomato', `Tomato ${token}`, '100'],
      ['potato', `Potato ${token}`, '40'],
    ] as const) {
      const products = await helper.query<{ id: string }>(
        `INSERT INTO products (store_id, name_en, name_ne, base_unit, is_active)
         VALUES ($1, $2, 'तरकारी', 'kg', true) RETURNING id`,
        [ids.main, nameEn],
      );
      ids[key] = products[0].id;
      await helper.query(
        `INSERT INTO inventory_movements (product_id, reason, qty_change)
         VALUES ($1, 'restock', 1000)`,
        [ids[key]],
      );
      const variants = await helper.query<{ id: string }>(
        `INSERT INTO product_variants (product_id, name_en, name_ne, unit, base_qty, price,
                                       allow_fractional, qty_step, min_order_qty, is_active)
         VALUES ($1, 'Per kg', 'प्रति केजी', 'kg', 1, $2, true, 0.25, 0.5, true)
         RETURNING id`,
        [ids[key], price],
      );
      ids[`${key}Kg`] = variants[0].id;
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

  it('detail renders the snapshot record; foreign/missing/malformed are one 404', async () => {
    const customer = await makeCustomer();
    const other = await makeCustomer();
    const order = await placeOk(customer.token, itemsBody(customer));
    expect(order.deliveryCode).toMatch(/^\d{4}$/);

    // Packed quantities appear once the store weighs (SQL walk).
    await walk(order.id, 'accepted', 'preparing');
    await helper.query(
      `UPDATE order_items SET quantity_fulfilled = quantity
        WHERE order_id = $1 AND variant_id = $2`,
      [order.id, ids.tomatoKg],
    );

    const res = await call('get', `${BASE}/me/orders/${order.id}`, customer.token);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const detail = res.body;
    expect(detail).toMatchObject({
      id: order.id,
      status: 'preparing',
      paymentMethod: 'cod',
      paymentStatus: 'pending',
      subtotal: '240.00',
      deliveryFee: '50.00',
      cancellationReason: null,
      store: { id: ids.main, slug: `${token}-main` },
      delivery: { addressText: 'Main Road, Kathmandu', recipientName: 'Test User' },
    });
    expect(detail.items).toHaveLength(2);
    const tomato = detail.items.find(
      (item: { variantId: string }) => item.variantId === ids.tomatoKg,
    );
    expect(tomato).toMatchObject({
      quantity: '2.000',
      quantityFulfilled: '2.000',
      unitPrice: '100.00',
      lineTotal: '200.00',
    });
    expect(detail.statusHistory.map((entry: { toStatus: string }) => entry.toStatus)).toEqual([
      'pending',
      'accepted',
      'preparing',
    ]);
    expect(detail.statusHistory[0].fromStatus).toBeNull();
    expect(detail.refunds).toEqual([]);
    // The code exists only in the placement response.
    expect(detail).not.toHaveProperty('deliveryCode');
    expect(JSON.stringify(detail)).not.toContain(order.deliveryCode);

    for (const [auth, id] of [
      [other.token, order.id],
      [customer.token, randomUUID()],
      [customer.token, 'not-a-uuid'],
    ] as const) {
      const missing = await call('get', `${BASE}/me/orders/${id}`, auth);
      expect(missing.status).toBe(404);
      expect(missing.body.code).toBe('NOT_FOUND');
    }
    const foreignCancel = await cancel(other.token, order.id, { reason: 'not mine' });
    expect(foreignCancel.status).toBe(404);
  });

  it('list is newest first, keyset-paged and status-filtered, own orders only', async () => {
    const customer = await makeCustomer();
    const other = await makeCustomer();
    const first = await placeOk(customer.token, itemsBody(customer));
    const second = await placeOk(customer.token, itemsBody(customer));
    const third = await placeOk(customer.token, itemsBody(customer));
    await placeOk(other.token, itemsBody(other));
    const cancelled = await cancel(customer.token, second.id, { reason: 'Duplicate' });
    expect(cancelled.status).toBe(200);

    const page1 = await call('get', `${BASE}/me/orders?limit=2`, customer.token);
    expect(page1.status).toBe(200);
    expect(page1.body.items.map((item: { id: string }) => item.id)).toEqual([third.id, second.id]);
    expect(page1.body.items[0]).toMatchObject({ itemCount: 2, status: 'pending' });
    expect(page1.body.items[0]).not.toHaveProperty('deliveryCode');
    expect(page1.body.nextCursor).not.toBeNull();

    const page2 = await call(
      'get',
      `${BASE}/me/orders?limit=2&cursor=${encodeURIComponent(page1.body.nextCursor)}`,
      customer.token,
    );
    expect(page2.body.items.map((item: { id: string }) => item.id)).toEqual([first.id]);
    expect(page2.body.nextCursor).toBeNull();

    const pending = await call('get', `${BASE}/me/orders?status=pending`, customer.token);
    expect(pending.body.items.map((item: { id: string }) => item.id)).toEqual([third.id, first.id]);
    const cancelledOnly = await call('get', `${BASE}/me/orders?status=cancelled`, customer.token);
    expect(cancelledOnly.body.items.map((item: { id: string }) => item.id)).toEqual([second.id]);

    const badCursor = await call('get', `${BASE}/me/orders?cursor=garbage!!`, customer.token);
    expect(badCursor.status).toBe(422);
    const badStatus = await call('get', `${BASE}/me/orders?status=shipped`, customer.token);
    expect(badStatus.status).toBe(422);
  });

  it('cancel restores stock, stamps the record, history actor and audit; repeat is 409', async () => {
    const customer = await makeCustomer();
    const reservedBefore = await reservedQty(ids.tomato);
    const order = await placeOk(customer.token, itemsBody(customer));
    expect(await reservedQty(ids.tomato)).toBe(reservedBefore + 2);

    // Reason is required.
    const noReason = await cancel(customer.token, order.id, {});
    expect(noReason.status).toBe(422);
    const blank = await cancel(customer.token, order.id, { reason: '   ' });
    expect(blank.status).toBe(422);

    const res = await cancel(customer.token, order.id, { reason: '  Ordered by mistake  ' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({
      status: 'cancelled',
      cancellationReason: 'Ordered by mistake',
      refunds: [],
    });
    expect(res.body.cancelledAt).not.toBeNull();
    expect(res.body.statusHistory.map((entry: { toStatus: string }) => entry.toStatus)).toEqual([
      'pending',
      'cancelled',
    ]);

    // Stock reservation released by the DB effects.
    expect(await reservedQty(ids.tomato)).toBe(reservedBefore);
    expect(
      await countRows(
        `SELECT count(*)::text AS count FROM inventory_movements
          WHERE order_id = $1 AND reason = 'reservation_release'`,
        [order.id],
      ),
    ).toBe(2);

    const rows = await helper.query<Record<string, string>>(
      `SELECT cancelled_by, cancellation_reason, cancelled_at::text AS cancelled_at
         FROM orders WHERE id = $1`,
      [order.id],
    );
    expect(rows[0].cancelled_by).toBe(customer.id);
    expect(rows[0].cancellation_reason).toBe('Ordered by mistake');
    expect(rows[0].cancelled_at).not.toBeNull();

    // History actor is the customer (app.user_id via withTx).
    const history = await helper.query<{ changed_by: string }>(
      `SELECT changed_by FROM order_status_history
        WHERE order_id = $1 AND to_status = 'cancelled'`,
      [order.id],
    );
    expect(history).toHaveLength(1);
    expect(history[0].changed_by).toBe(customer.id);

    const audit = await helper.query<{ action: string; new_data: Record<string, unknown> }>(
      `SELECT action, new_data FROM audit_logs
        WHERE entity_type = 'order' AND entity_id = $1 AND action = 'order.cancel'`,
      [order.id],
    );
    expect(audit).toHaveLength(1);
    expect(audit[0].new_data).toMatchObject({
      fromStatus: 'pending',
      reason: 'Ordered by mistake',
      paymentMethod: 'cod',
      refundQueued: null,
    });

    // No COD money existed, so no refund was queued.
    expect(
      await countRows('SELECT count(*)::text AS count FROM refunds WHERE order_id = $1', [
        order.id,
      ]),
    ).toBe(0);

    const repeat = await cancel(customer.token, order.id, { reason: 'again' });
    expect(repeat.status).toBe(409);
    expect(repeat.body.code).toBe('INVALID_ORDER_STATE');
    expect(repeat.body.params).toMatchObject({ fromStatus: 'cancelled' });
  });

  it('cancel releases coupon usage; the coupon works again', async () => {
    const code = `${token.toUpperCase()}50`;
    const offers = await helper.query<{ id: string }>(
      `INSERT INTO offers (scope, store_id, created_by, code, title_en, title_ne,
                           discount_type, discount_value, max_discount_amount,
                           min_order_amount, applies_to, first_order_only,
                           starts_at, ends_at, usage_limit_total,
                           usage_limit_per_user, is_active, approval)
       VALUES ('store', $1, $2, $3, 'Festival', 'चाड', 'percentage', 50, 60,
               0, 'all_products', false, now() - interval '1 hour',
               now() + interval '1 day', NULL, 1, true, 'pending')
       RETURNING id`,
      [ids.main, ids.owner, code],
    );
    const offerId = offers[0].id;
    await helper.query('UPDATE offers SET approval = $2, approved_by = $3 WHERE id = $1', [
      offerId,
      'approved',
      ids.admin,
    ]);

    const customer = await makeCustomer();
    const order = await placeOk(customer.token, itemsBody(customer, { offerCode: code }));
    const used = async (): Promise<number> => {
      const rows = await helper.query<{ used_count: number }>(
        'SELECT used_count FROM offers WHERE id = $1',
        [offerId],
      );
      return rows[0].used_count;
    };
    expect(await used()).toBe(1);

    await walk(order.id, 'accepted');
    const res = await cancel(customer.token, order.id, { reason: 'Wrong address' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.offerCode).toBe(code);

    expect(await used()).toBe(0);
    const redemptions = await helper.query<{ released_at: string | null }>(
      'SELECT released_at::text AS released_at FROM offer_redemptions WHERE order_id = $1',
      [order.id],
    );
    expect(redemptions).toHaveLength(1);
    expect(redemptions[0].released_at).not.toBeNull();

    // Per-user limit was 1: only the release lets this place.
    const again = await placeOk(customer.token, itemsBody(customer, { offerCode: code }));
    expect(again.id).not.toBe(order.id);
    expect(await used()).toBe(1);
  });

  it('cancelling a wallet order queues a pending refund for the paid total', async () => {
    const customer = await makeCustomer();
    await helper.query(
      `INSERT INTO wallet_transactions (user_id, amount, reason, created_by)
       VALUES ($1, 1000, 'topup', $1)`,
      [customer.id],
    );
    const order = await placeOk(customer.token, itemsBody(customer, { paymentMethod: 'wallet' }));

    const res = await cancel(customer.token, order.id, { reason: 'Changed my mind' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.paymentStatus).toBe('paid');
    expect(res.body.refunds).toHaveLength(1);
    expect(res.body.refunds[0]).toMatchObject({
      amount: order.total,
      status: 'pending',
      reason: 'order cancelled',
      processedAt: null,
    });

    const refunds = await helper.query<Record<string, string>>(
      `SELECT r.amount::text AS amount, r.status, p.method AS payment_method
         FROM refunds r JOIN payments p ON p.id = r.payment_id
        WHERE r.order_id = $1`,
      [order.id],
    );
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({
      amount: order.total,
      status: 'pending',
      payment_method: 'wallet',
    });

    // Queued, not processed: the wallet is not re-credited yet.
    const balance = await helper.query<{ balance: string }>(
      'SELECT balance::text FROM wallets WHERE user_id = $1',
      [customer.id],
    );
    expect(Number(balance[0].balance)).toBeCloseTo(1000 - Number(order.total), 2);
  });

  it('cancel after ready_for_pickup is 409 INVALID_ORDER_STATE, order untouched', async () => {
    const customer = await makeCustomer();
    const order = await placeOk(customer.token, itemsBody(customer));
    await walk(order.id, 'accepted', 'preparing');
    await helper.query('UPDATE order_items SET quantity_fulfilled = quantity WHERE order_id = $1', [
      order.id,
    ]);
    await walk(order.id, 'ready_for_pickup');

    const res = await cancel(customer.token, order.id, { reason: 'Too late?' });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('INVALID_ORDER_STATE');
    expect(res.body.params).toMatchObject({
      fromStatus: 'ready_for_pickup',
      toStatus: 'cancelled',
    });

    const detail = await call('get', `${BASE}/me/orders/${order.id}`, customer.token);
    expect(detail.body.status).toBe('ready_for_pickup');
    expect(detail.body.cancellationReason).toBeNull();
  });

  it('anonymous 401, rider 403, cookie cancel needs CSRF', async () => {
    const customer = await makeCustomer();
    const order = await placeOk(customer.token, itemsBody(customer));

    expect((await call('get', `${BASE}/me/orders`)).status).toBe(401);
    expect((await call('get', `${BASE}/me/orders/${order.id}`)).status).toBe(401);
    expect((await cancel('', order.id, { reason: 'x' })).status).toBe(401);
    expect((await call('get', `${BASE}/me/orders`, riderToken)).status).toBe(403);
    expect((await call('get', `${BASE}/me/orders/${order.id}`, riderToken)).status).toBe(403);
    expect((await cancel(riderToken, order.id, { reason: 'x' })).status).toBe(403);

    const cookieOnly = await request(app.getHttpServer())
      .post(`${BASE}/me/orders/${order.id}/cancel`)
      .set('X-Forwarded-For', nextIp())
      .set('Cookie', `et_at=${customer.token}`)
      .send({ reason: 'cookie without csrf' });
    expect(cookieOnly.status).toBe(403);
    expect(cookieOnly.body.code).toBe('CSRF_INVALID');

    const detail = await call('get', `${BASE}/me/orders/${order.id}`, customer.token);
    expect(detail.body.status).toBe('pending');
  });
});
