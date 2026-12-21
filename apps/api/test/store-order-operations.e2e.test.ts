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
 * T4.09 acceptance over real HTTP against real PostgreSQL:
 *
 *   - the full pending → accepted → preparing → (weigh) →
 *     ready_for_pickup walk, driven by plain staff (orders are
 *     operations), with history actors, audit rows, timestamps
 *     and the reservation converting to a sale at the weighed
 *     quantity;
 *   - the queue is pending-priority oldest-first, status-filtered
 *     and keyset-paged; the detail carries the customer phone in
 *     full, the card does not;
 *   - reject (manager/owner/admin only, reason required) restores
 *     reserved stock and coupon usage and queues the prepaid
 *     refund; plain staff get 403;
 *   - ready with an unweighed line is 409 ORDER_ITEMS_UNWEIGHED;
 *   - COD over-weigh within 5% adjusts the total, beyond it is
 *     WEIGHT_TOLERANCE_EXCEEDED; prepaid over-weigh is always
 *     rejected and under-weigh queues the weight-adjustment
 *     refund at ready;
 *   - accepting an unpaid online order is ORDER_NOT_PAYABLE;
 *   - cross-store probes are the one 404; anonymous 401,
 *     customer/rider 403, cookie without CSRF 403.
 *
 * Orders are placed through the real placement endpoint.
 * Fixtures carry a unique token. Skips cleanly without
 * `etarkari_test`.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const CODE = '123456';

interface PlacedBody {
  id: string;
  total: string;
  [key: string]: unknown;
}

describeDb('store order operations (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;
  let keyCounter = 0;

  const token = `storeops${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  const ids: Record<string, string> = {};
  const auth: Record<string, string> = {};

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.110.${(ipCounter % 250) + 1}`;
  }

  function call(method: 'get' | 'post' | 'patch', path: string, bearer?: string) {
    const req = request(app.getHttpServer())[method](path).set('X-Forwarded-For', nextIp());
    if (bearer) req.set('Authorization', `Bearer ${bearer}`);
    return req;
  }

  async function makeUser(role: string): Promise<{ id: string; token: string }> {
    const id = await insertUser(helper, {
      role: role as 'admin' | 'store_owner' | 'store_staff' | 'customer' | 'rider',
      phone: uniquePhone(),
    });
    createdUsers.push(id);
    const signed = await tokens.sign({
      userId: id,
      role: role as 'admin' | 'store_owner' | 'store_staff' | 'customer' | 'rider',
      sessionId: randomUUID(),
    });
    return { id, token: signed.token };
  }

  async function makeCustomer(): Promise<{ id: string; token: string; addressId: string }> {
    const user = await makeUser('customer');
    const rows = await helper.query<{ id: string }>(
      `INSERT INTO addresses (user_id, label, recipient_name, recipient_phone,
                              address_text, location)
       VALUES ($1, 'Home', 'Test User', $2, 'Main Road, Kathmandu',
               ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography)
       RETURNING id`,
      [user.id, uniquePhone()],
    );
    return { ...user, addressId: rows[0].id };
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

  async function placeOk(bearer: string, body: Record<string, unknown>): Promise<PlacedBody> {
    keyCounter += 1;
    const res = await call('post', `${BASE}/me/orders`, bearer)
      .set('Idempotency-Key', `${token}-key-${keyCounter}`)
      .send(body);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as PlacedBody;
  }

  function storePath(storeId: string, orderId?: string, suffix = ''): string {
    return orderId === undefined
      ? `${BASE}/stores/${storeId}/orders${suffix}`
      : `${BASE}/stores/${storeId}/orders/${orderId}${suffix}`;
  }

  function act(bearer: string, orderId: string, action: string, body?: Record<string, unknown>) {
    return call('post', storePath(ids.main, orderId, `/${action}`), bearer).send(body ?? {});
  }

  async function detailOk(bearer: string, orderId: string, storeId = ids.main) {
    const res = await call('get', storePath(storeId, orderId), bearer);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body;
  }

  async function itemIdOf(orderId: string, variantId: string): Promise<string> {
    const rows = await helper.query<{ id: string }>(
      'SELECT id FROM order_items WHERE order_id = $1 AND variant_id = $2',
      [orderId, variantId],
    );
    return rows[0].id;
  }

  function weigh(bearer: string, orderId: string, itemId: string, quantityFulfilled: string) {
    return call('patch', storePath(ids.main, orderId, `/items/${itemId}`), bearer).send({
      quantityFulfilled,
    });
  }

  async function inventory(productId: string): Promise<{ onHand: number; reserved: number }> {
    const rows = await helper.query<{ quantity_on_hand: string; reserved_qty: string }>(
      'SELECT quantity_on_hand::text, reserved_qty::text FROM inventory WHERE product_id = $1',
      [productId],
    );
    return {
      onHand: Number(rows[0].quantity_on_hand),
      reserved: Number(rows[0].reserved_qty),
    };
  }

  async function auditActions(orderId: string): Promise<string[]> {
    const rows = await helper.query<{ action: string }>(
      `SELECT action FROM audit_logs
        WHERE entity_type = 'order' AND entity_id = $1 AND action LIKE 'order.%'
        ORDER BY id`,
      [orderId],
    );
    return rows.map((row) => row.action);
  }

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-storeops-e2e-'));

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = CODE;
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-at-least-32-bytes-long';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-at-least-32-bytes';
    process.env.HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 13).toString('base64');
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

    for (const [key, role] of [
      ['admin', 'admin'],
      ['owner', 'store_owner'],
      ['otherOwner', 'store_owner'],
      ['manager', 'store_staff'],
      ['staff', 'store_staff'],
      ['rider', 'rider'],
    ] as const) {
      const user = await makeUser(role);
      ids[key] = user.id;
      auth[key] = user.token;
    }

    async function makeStore(slug: string, ownerId: string): Promise<string> {
      const stores = await helper.query<{ id: string }>(
        `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text,
                             location, status, is_open, min_order_amount,
                             max_delivery_distance_m)
         VALUES ($1, $2, 'तरकारी पसल', $3, $4, 'Main Road, Kathmandu',
                 ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography,
                 'approved', true, 200, 5000)
         RETURNING id`,
        [ownerId, `StoreOps ${slug}`, `${token}-${slug}`, uniquePhone()],
      );
      const storeId = stores[0].id;
      await helper.query(
        `INSERT INTO delivery_fee_tiers (store_id, up_to_distance_m, fee)
         VALUES ($1, 3000, 50), ($1, 6000, 80)`,
        [storeId],
      );
      return storeId;
    }

    ids.main = await makeStore('main', ids.owner);
    ids.other = await makeStore('other', ids.otherOwner);
    ids.queue = await makeStore('queue', ids.owner);

    await helper.query(
      `INSERT INTO store_staff (store_id, user_id, role) VALUES ($1, $2, 'manager'), ($1, $3, 'staff')`,
      [ids.main, ids.manager, ids.staff],
    );

    async function makeProduct(
      storeId: string,
      key: string,
      nameEn: string,
      price: string,
    ): Promise<void> {
      const products = await helper.query<{ id: string }>(
        `INSERT INTO products (store_id, name_en, name_ne, base_unit, is_active)
         VALUES ($1, $2, 'तरकारी', 'kg', true) RETURNING id`,
        [storeId, nameEn],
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

    await makeProduct(ids.main, 'tomato', `Tomato ${token}`, '100');
    await makeProduct(ids.main, 'potato', `Potato ${token}`, '40');
    await makeProduct(ids.queue, 'queueTomato', `Queue Tomato ${token}`, '100');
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

  it('pending to ready walk by plain staff, COD over-weigh adjusting the total', async () => {
    const customer = await makeCustomer();
    const order = await placeOk(customer.token, itemsBody(customer));
    // 2kg tomato @100 + 1kg potato @40 + 50 fee.
    expect(order.total).toBe('290.00');
    const tomatoItem = await itemIdOf(order.id, ids.tomatoKg);
    const potatoItem = await itemIdOf(order.id, ids.potatoKg);
    const tomatoBefore = await inventory(ids.tomato);
    expect(tomatoBefore.reserved).toBeGreaterThanOrEqual(2);

    // The queue card names the recipient, never the phone; the
    // detail carries the phone in full for the substitution call.
    const queue = await call('get', `${storePath(ids.main)}?status=pending&limit=100`, auth.staff);
    expect(queue.status, JSON.stringify(queue.body)).toBe(200);
    const card = queue.body.items.find((item: { id: string }) => item.id === order.id);
    expect(card).toMatchObject({ status: 'pending', recipientName: 'Test User', itemCount: 2 });
    expect(card).not.toHaveProperty('customerPhone');
    const detail = await detailOk(auth.staff, order.id);
    expect(detail.customerId).toBe(customer.id);
    expect(detail.customerPhone).toMatch(/^\+?977/);
    expect(detail.delivery.recipientPhone).toMatch(/^\+?977/);
    expect(detail).not.toHaveProperty('deliveryCode');

    // No skips: preparing/ready/weigh from pending are refused.
    for (const action of ['preparing', 'ready']) {
      const res = await act(auth.staff, order.id, action);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('INVALID_ORDER_STATE');
      expect(res.body.params).toMatchObject({ fromStatus: 'pending' });
    }
    const earlyWeigh = await weigh(auth.staff, order.id, tomatoItem, '2');
    expect(earlyWeigh.status).toBe(409);
    expect(earlyWeigh.body.code).toBe('INVALID_ORDER_STATE');

    const accepted = await act(auth.staff, order.id, 'accept');
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    expect(accepted.body.status).toBe('accepted');
    expect(accepted.body.acceptedAt).not.toBeNull();

    // A repeat accept is not a replayed 200.
    const repeat = await act(auth.staff, order.id, 'accept');
    expect(repeat.status).toBe(409);
    expect(repeat.body.code).toBe('INVALID_ORDER_STATE');

    const preparing = await act(auth.staff, order.id, 'preparing');
    expect(preparing.body.status).toBe('preparing');

    // COD over-weigh exactly at the 5% ceiling: 2.000 -> 2.100,
    // line 200 -> 210, total 290 -> 300.
    const weighed = await weigh(auth.staff, order.id, tomatoItem, '2.100');
    expect(weighed.status, JSON.stringify(weighed.body)).toBe(200);
    expect(weighed.body.total).toBe('300.00');
    expect(weighed.body.totalAdjustedAt).not.toBeNull();
    const tomatoLine = weighed.body.items.find((item: { id: string }) => item.id === tomatoItem);
    expect(tomatoLine).toMatchObject({ quantityFulfilled: '2.100', lineTotal: '210.00' });

    const potatoWeighed = await weigh(auth.staff, order.id, potatoItem, '1');
    expect(potatoWeighed.status).toBe(200);
    expect(potatoWeighed.body.total).toBe('300.00');

    const ready = await act(auth.staff, order.id, 'ready');
    expect(ready.status, JSON.stringify(ready.body)).toBe(200);
    expect(ready.body.status).toBe('ready_for_pickup');
    expect(ready.body.readyAt).not.toBeNull();
    expect(ready.body.refunds).toHaveLength(0);

    // History names the staff actor; audit carries every step.
    const history = ready.body.statusHistory as Array<{
      toStatus: string;
      changedBy: string | null;
    }>;
    expect(history.map((entry) => entry.toStatus)).toEqual([
      'pending',
      'accepted',
      'preparing',
      'ready_for_pickup',
    ]);
    expect(history.slice(1).every((entry) => entry.changedBy === ids.staff)).toBe(true);
    expect(await auditActions(order.id)).toEqual([
      'order.place',
      'order.accept',
      'order.preparing',
      'order.weigh',
      'order.weigh',
      'order.ready',
    ]);

    // The reservation became a sale at the weighed quantity.
    const tomatoAfter = await inventory(ids.tomato);
    expect(tomatoAfter.reserved).toBeCloseTo(tomatoBefore.reserved - 2, 3);
    expect(tomatoAfter.onHand).toBeCloseTo(tomatoBefore.onHand - 2.1, 3);

    // Lines are locked once ready.
    const lateWeigh = await weigh(auth.staff, order.id, tomatoItem, '2');
    expect(lateWeigh.status).toBe(409);
    expect(lateWeigh.body.code).toBe('INVALID_ORDER_STATE');
  });

  it('queue is pending-priority oldest-first, filtered and keyset-paged', async () => {
    const customer = await makeCustomer();
    const body = () => ({
      storeId: ids.queue,
      items: [{ variantId: ids.queueTomatoKg, quantity: '2' }],
      addressId: customer.addressId,
      paymentMethod: 'cod',
    });
    const first = await placeOk(customer.token, body());
    const second = await placeOk(customer.token, body());
    const third = await placeOk(customer.token, body());

    const accepted = await call('post', storePath(ids.queue, first.id, '/accept'), auth.owner).send(
      {},
    );
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);

    const queue = await call('get', storePath(ids.queue), auth.owner);
    expect(queue.status).toBe(200);
    // Pending (oldest first) ahead of the older accepted order.
    expect(queue.body.items.map((item: { id: string }) => item.id)).toEqual([
      second.id,
      third.id,
      first.id,
    ]);
    expect(queue.body.nextCursor).toBeNull();

    const pending = await call('get', `${storePath(ids.queue)}?status=pending`, auth.owner);
    expect(pending.body.items.map((item: { id: string }) => item.id)).toEqual([
      second.id,
      third.id,
    ]);

    const page1 = await call('get', `${storePath(ids.queue)}?limit=2`, auth.owner);
    expect(page1.body.items.map((item: { id: string }) => item.id)).toEqual([second.id, third.id]);
    expect(page1.body.nextCursor).not.toBeNull();
    const page2 = await call(
      'get',
      `${storePath(ids.queue)}?limit=2&cursor=${encodeURIComponent(page1.body.nextCursor)}`,
      auth.owner,
    );
    expect(page2.body.items.map((item: { id: string }) => item.id)).toEqual([first.id]);
    expect(page2.body.nextCursor).toBeNull();
  });

  it('reject restores stock and coupon, queues the refund; plain staff cannot', async () => {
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
    await helper.query(
      `INSERT INTO wallet_transactions (user_id, amount, reason, created_by)
       VALUES ($1, 1000, 'topup', $1)`,
      [customer.id],
    );
    const tomatoBefore = await inventory(ids.tomato);
    const order = await placeOk(
      customer.token,
      itemsBody(customer, { paymentMethod: 'wallet', offerCode: code }),
    );
    expect((await inventory(ids.tomato)).reserved).toBeCloseTo(tomatoBefore.reserved + 2, 3);

    // Plain staff operate but do not reject; the reason is required.
    const staffReject = await act(auth.staff, order.id, 'reject', { reason: 'no stock' });
    expect(staffReject.status).toBe(403);
    expect(staffReject.body.code).toBe('FORBIDDEN');
    const noReason = await act(auth.manager, order.id, 'reject', {});
    expect(noReason.status).toBe(422);

    const rejected = await act(auth.manager, order.id, 'reject', {
      reason: 'Out of fresh tomatoes today',
    });
    expect(rejected.status, JSON.stringify(rejected.body)).toBe(200);
    expect(rejected.body.status).toBe('rejected');
    expect(rejected.body.cancellationReason).toBe('Out of fresh tomatoes today');
    expect(rejected.body.cancelledBy).toBe(ids.manager);
    expect(rejected.body.cancelledAt).not.toBeNull();
    expect(rejected.body.refunds).toHaveLength(1);
    expect(rejected.body.refunds[0]).toMatchObject({
      amount: order.total,
      status: 'pending',
      reason: 'order rejected',
    });

    // Stock and coupon usage are back; the coupon works again.
    expect((await inventory(ids.tomato)).reserved).toBeCloseTo(tomatoBefore.reserved, 3);
    const used = await helper.query<{ used_count: number }>(
      'SELECT used_count FROM offers WHERE id = $1',
      [offerId],
    );
    expect(used[0].used_count).toBe(0);
    const again = await placeOk(
      customer.token,
      itemsBody(customer, { paymentMethod: 'wallet', offerCode: code }),
    );
    expect(again.id).not.toBe(order.id);

    const audit = await helper.query<{ new_data: Record<string, unknown> }>(
      `SELECT new_data FROM audit_logs
        WHERE entity_type = 'order' AND entity_id = $1 AND action = 'order.reject'`,
      [order.id],
    );
    expect(audit).toHaveLength(1);
    expect(audit[0].new_data).toMatchObject({
      reason: 'Out of fresh tomatoes today',
      refundQueued: order.total,
    });

    // Terminal: no repeat reject, no accept after reject.
    expect((await act(auth.manager, order.id, 'reject', { reason: 'again' })).status).toBe(409);
    expect((await act(auth.owner, order.id, 'accept')).status).toBe(409);
  });

  it('ready with an unweighed line is ORDER_ITEMS_UNWEIGHED', async () => {
    const customer = await makeCustomer();
    const order = await placeOk(customer.token, itemsBody(customer));
    await act(auth.owner, order.id, 'accept');
    await act(auth.owner, order.id, 'preparing');
    const tomatoItem = await itemIdOf(order.id, ids.tomatoKg);
    await weigh(auth.owner, order.id, tomatoItem, '2');

    const ready = await act(auth.owner, order.id, 'ready');
    expect(ready.status).toBe(409);
    expect(ready.body.code).toBe('ORDER_ITEMS_UNWEIGHED');
    expect(ready.body.params).toMatchObject({ unweighedCount: 1 });
    expect((await detailOk(auth.owner, order.id)).status).toBe('preparing');
  });

  it('COD beyond 5% is refused; under-weigh drops the total', async () => {
    const customer = await makeCustomer();
    const order = await placeOk(customer.token, itemsBody(customer));
    await act(auth.owner, order.id, 'accept');
    await act(auth.owner, order.id, 'preparing');
    const tomatoItem = await itemIdOf(order.id, ids.tomatoKg);

    const over = await weigh(auth.owner, order.id, tomatoItem, '2.101');
    expect(over.status).toBe(422);
    expect(over.body.code).toBe('WEIGHT_TOLERANCE_EXCEEDED');
    expect(over.body.params).toMatchObject({
      quantity: '2.000',
      quantityFulfilled: '2.101',
      tolerancePct: '5.000',
    });
    expect((await detailOk(auth.owner, order.id)).total).toBe('290.00');

    const under = await weigh(auth.owner, order.id, tomatoItem, '1.500');
    expect(under.status, JSON.stringify(under.body)).toBe(200);
    // 150 + 40 + 50 fee.
    expect(under.body.total).toBe('240.00');
  });

  it('prepaid over-weigh is refused; under-weigh queues the adjustment refund at ready', async () => {
    const customer = await makeCustomer();
    await helper.query(
      `INSERT INTO wallet_transactions (user_id, amount, reason, created_by)
       VALUES ($1, 1000, 'topup', $1)`,
      [customer.id],
    );
    const order = await placeOk(customer.token, itemsBody(customer, { paymentMethod: 'wallet' }));
    expect(order.total).toBe('290.00');
    await act(auth.owner, order.id, 'accept');
    await act(auth.owner, order.id, 'preparing');
    const tomatoItem = await itemIdOf(order.id, ids.tomatoKg);
    const potatoItem = await itemIdOf(order.id, ids.potatoKg);

    const over = await weigh(auth.owner, order.id, tomatoItem, '2.001');
    expect(over.status).toBe(422);
    expect(over.body.code).toBe('WEIGHT_TOLERANCE_EXCEEDED');
    expect(over.body.params).toMatchObject({ tolerancePct: '0.000' });

    await weigh(auth.owner, order.id, tomatoItem, '1.500');
    await weigh(auth.owner, order.id, potatoItem, '1');
    const ready = await act(auth.owner, order.id, 'ready');
    expect(ready.status, JSON.stringify(ready.body)).toBe(200);
    expect(ready.body.total).toBe('240.00');
    expect(ready.body.refunds).toHaveLength(1);
    expect(ready.body.refunds[0]).toMatchObject({
      amount: '50.00',
      status: 'pending',
      reason: 'weight adjustment',
    });
  });

  it('accepting an unpaid online order is ORDER_NOT_PAYABLE', async () => {
    const customer = await makeCustomer();
    const order = await placeOk(customer.token, itemsBody(customer));
    // Phase 5's gateway will create this state; until then the
    // row is shaped directly to prove the guard.
    await helper.query(`UPDATE orders SET payment_method = 'esewa' WHERE id = $1`, [order.id]);

    const refused = await act(auth.owner, order.id, 'accept');
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('ORDER_NOT_PAYABLE');
    expect(refused.body.params).toMatchObject({
      paymentMethod: 'esewa',
      paymentStatus: 'pending',
    });
    expect((await detailOk(auth.owner, order.id)).status).toBe('pending');

    await helper.query(`UPDATE orders SET payment_status = 'paid' WHERE id = $1`, [order.id]);
    const accepted = await act(auth.owner, order.id, 'accept');
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    expect(accepted.body.status).toBe('accepted');
  });

  it('cross-store is the one 404; anonymous 401, customer/rider 403, cookie needs CSRF', async () => {
    const customer = await makeCustomer();
    const order = await placeOk(customer.token, itemsBody(customer));

    // Another store's owner under this store, and this owner
    // under the other store: the same 404 as a missing order.
    expect((await call('get', storePath(ids.main), auth.otherOwner)).status).toBe(404);
    expect((await call('get', storePath(ids.main, order.id), auth.otherOwner)).status).toBe(404);
    expect((await call('get', storePath(ids.other, order.id), auth.owner)).status).toBe(404);
    expect(
      (await call('post', storePath(ids.other, order.id, '/accept'), auth.owner).send({})).status,
    ).toBe(404);
    expect(
      (await call('post', storePath(ids.main, order.id, '/accept'), auth.otherOwner).send({}))
        .status,
    ).toBe(404);
    expect((await call('get', storePath(ids.main, 'not-a-uuid'), auth.owner)).status).toBe(404);

    // Admin reads any store's queue.
    expect((await call('get', storePath(ids.main), auth.admin)).status).toBe(200);

    expect((await call('get', storePath(ids.main))).status).toBe(401);
    expect((await call('get', storePath(ids.main), customer.token)).status).toBe(403);
    expect((await call('get', storePath(ids.main, order.id), auth.rider)).status).toBe(403);
    expect((await act(customer.token, order.id, 'accept')).status).toBe(403);

    const cookieOnly = await request(app.getHttpServer())
      .post(storePath(ids.main, order.id, '/accept'))
      .set('X-Forwarded-For', nextIp())
      .set('Cookie', `et_at=${auth.owner}`)
      .send({});
    expect(cookieOnly.status).toBe(403);
    expect(cookieOnly.body.code).toBe('CSRF_INVALID');
    expect((await detailOk(auth.owner, order.id)).status).toBe('pending');
  });
});
