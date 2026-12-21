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
 * T5.07 acceptance over real HTTP against real PostgreSQL:
 *
 *   - reorder builds a fresh cart from the source snapshots at
 *     current prices, replacing (abandoning) any active cart at
 *     the store, with `priceChanged` flagging a price that moved
 *     since the source order;
 *   - unavailable variants are skipped and reported with reasons
 *     (inactive, insufficient stock), never silently dropped and
 *     never clamped; an all-skipped reorder writes nothing and
 *     leaves the existing cart untouched;
 *   - another customer's order, a missing id and a malformed id
 *     are one 404; anonymous 401, rider 403, cookie without CSRF
 *     403;
 *   - cancelled and zero-total replacement orders reorder like
 *     any other (a replacement's lines become a priced cart);
 *   - the order detail's payment summary is exact after a wallet
 *     payment and a processed partial refund, split included,
 *     and the refund row carries its destination.
 *
 * Orders are placed through the real placement endpoint; the
 * replacement is minted through the real returns flow. Fixtures
 * carry a unique token. Skips cleanly without `etarkari_test`.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';

describeDb('reorder + payment summary (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;
  let keyCounter = 0;
  let productCounter = 0;

  const token = `reorder${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  const ids: Record<string, string> = {};
  let adminToken = '';
  let ownerToken = '';
  let riderToken = '';
  let riderRowId = '';

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.110.${(ipCounter % 250) + 1}`;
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

  /** A fresh product+variant per scenario, so price/stock edits never leak. */
  async function makeVariant(
    price: string,
    stock = 1000,
  ): Promise<{ productId: string; variantId: string }> {
    productCounter += 1;
    const products = await helper.query<{ id: string }>(
      `INSERT INTO products (store_id, name_en, name_ne, base_unit, is_active,
                             is_returnable, is_refundable, return_window_hours)
       VALUES ($1, $2, 'तरकारी', 'kg', true, true, true, 24) RETURNING id`,
      [ids.main, `Veg ${token} ${productCounter}`],
    );
    await helper.query(
      `INSERT INTO inventory_movements (product_id, reason, qty_change)
       VALUES ($1, 'restock', $2)`,
      [products[0].id, stock],
    );
    const variants = await helper.query<{ id: string }>(
      `INSERT INTO product_variants (product_id, name_en, name_ne, unit, base_qty, price,
                                     allow_fractional, qty_step, min_order_qty, is_active)
       VALUES ($1, 'Per kg', 'प्रति केजी', 'kg', 1, $2, true, 0.25, 0.5, true)
       RETURNING id`,
      [products[0].id, price],
    );
    return { productId: products[0].id, variantId: variants[0].id };
  }

  async function place(
    customer: { token: string; addressId: string },
    items: { variantId: string; quantity: string }[],
    paymentMethod = 'cod',
  ): Promise<{ id: string; total: string }> {
    keyCounter += 1;
    const res = await call('post', `${BASE}/me/orders`, customer.token)
      .set('Idempotency-Key', `${token}-key-${keyCounter}`)
      .send({ storeId: ids.main, items, addressId: customer.addressId, paymentMethod });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as { id: string; total: string };
  }

  function reorder(auth: string, orderId: string) {
    return call('post', `${BASE}/me/orders/${orderId}/reorder`, auth).send({});
  }

  /** Walks an order to delivered (the returns suite's pattern). */
  async function deliver(orderId: string): Promise<void> {
    for (const step of ['accepted', 'preparing'] as const) {
      await helper.query('UPDATE orders SET status = $2 WHERE id = $1', [orderId, step]);
    }
    await helper.query('UPDATE order_items SET quantity_fulfilled = quantity WHERE order_id = $1', [
      orderId,
    ]);
    await helper.query("UPDATE orders SET status = 'ready_for_pickup' WHERE id = $1", [orderId]);
    await helper.query("UPDATE orders SET rider_id = $2, status = 'rider_assigned' WHERE id = $1", [
      orderId,
      riderRowId,
    ]);
    await helper.query("UPDATE orders SET status = 'picked_up' WHERE id = $1", [orderId]);
    await helper.query('UPDATE orders SET delivery_verified_at = now() WHERE id = $1', [orderId]);
    await helper.query("UPDATE orders SET status = 'delivered' WHERE id = $1", [orderId]);
  }

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-reorder-e2e-'));

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = '123456';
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

    const adminId = await insertUser(helper, { role: 'admin', phone: uniquePhone() });
    ids.owner = await insertUser(helper, { role: 'store_owner', phone: uniquePhone() });
    const riderUserId = await insertUser(helper, { role: 'rider', phone: uniquePhone() });
    createdUsers.push(adminId, ids.owner, riderUserId);
    const sign = async (id: string, role: string) =>
      (await tokens.sign({ userId: id, role: role as never, sessionId: randomUUID() })).token;
    adminToken = await sign(adminId, 'admin');
    ownerToken = await sign(ids.owner, 'store_owner');
    riderToken = await sign(riderUserId, 'rider');

    const riders = await helper.query<{ id: string }>(
      `INSERT INTO riders (user_id, address_text, home_location,
                           citizenship_no_enc, citizenship_no_hash,
                           license_no_enc, license_no_hash, license_expiry,
                           vehicle_type, vehicle_number, kyc_status)
       VALUES ($1, 'Kathmandu', ST_SetSRID(ST_MakePoint(80.59, 28.69), 4326)::geography,
               $2, $3, $4, $5, current_date + 365, 'motorcycle', $6, 'approved')
       RETURNING id`,
      [
        riderUserId,
        Buffer.from(`enc-${token}`),
        Buffer.from(`cit-${token}`),
        Buffer.from(`enc2-${token}`),
        Buffer.from(`lic-${token}`),
        `REO-${token.slice(7)}`,
      ],
    );
    riderRowId = riders[0].id;

    const stores = await helper.query<{ id: string }>(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text,
                           location, status, is_open, min_order_amount,
                           max_delivery_distance_m)
       VALUES ($1, $2, 'तरकारी पसल', $3, $4, 'Main Road, Kathmandu',
               ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography,
               'approved', true, 200, 5000)
       RETURNING id`,
      [ids.owner, `Reorder ${token}`, `${token}-main`, uniquePhone()],
    );
    ids.main = stores[0].id;
    await helper.query(
      `INSERT INTO delivery_fee_tiers (store_id, up_to_distance_m, fee) VALUES ($1, 6000, 50)`,
      [ids.main],
    );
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

  it('builds a fresh cart at current prices, flags the moved price, replaces the old cart', async () => {
    const customer = await makeCustomer();
    const tomato = await makeVariant('100');
    const potato = await makeVariant('40');
    const order = await place(customer, [
      { variantId: tomato.variantId, quantity: '2' },
      { variantId: potato.variantId, quantity: '1' },
    ]);
    expect(order.total).toBe('290.00');

    // The price moves after the order; a cart is being built meanwhile.
    await helper.query('UPDATE product_variants SET price = 120 WHERE id = $1', [tomato.variantId]);
    const existing = await call('post', `${BASE}/me/cart/items`, customer.token).send({
      storeId: ids.main,
      variantId: potato.variantId,
      quantity: '0.5',
    });
    expect(existing.status, JSON.stringify(existing.body)).toBe(200);
    const existingCartId = existing.body.cart.id as string;

    const res = await reorder(customer.token, order.id);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({
      sourceOrderId: order.id,
      storeId: ids.main,
      replacedExistingCart: true,
      addedItemCount: 2,
      skippedItems: [],
      subtotal: '280.00',
      itemCount: 2,
    });
    expect(res.body.cart.id).not.toBe(existingCartId);
    const byVariant = new Map(
      (res.body.items as Array<Record<string, unknown>>).map((item) => [item.variantId, item]),
    );
    expect(byVariant.get(tomato.variantId)).toMatchObject({
      quantity: '2.000',
      unitPriceAtAdd: '100.00',
      currentUnitPrice: '120.00',
      priceChanged: true,
      lineTotal: '240.00',
    });
    expect(byVariant.get(potato.variantId)).toMatchObject({
      quantity: '1.000',
      unitPriceAtAdd: '40.00',
      currentUnitPrice: '40.00',
      priceChanged: false,
      lineTotal: '40.00',
    });

    // The replaced cart is abandoned history; the fresh cart is the read.
    const old = await helper.query<{ status: string }>('SELECT status FROM carts WHERE id = $1', [
      existingCartId,
    ]);
    expect(old[0].status).toBe('abandoned');
    const read = await call('get', `${BASE}/me/cart?storeId=${ids.main}`, customer.token);
    expect(read.body.cart.id).toBe(res.body.cart.id);
    expect(read.body.subtotal).toBe('280.00');

    // The replacement is audited against the source order.
    const audit = await helper.query<{ action: string; new_data: Record<string, unknown> }>(
      `SELECT action, new_data FROM audit_logs
        WHERE entity_type = 'order' AND entity_id = $1 AND action = 'order.reorder'`,
      [order.id],
    );
    expect(audit).toHaveLength(1);
    expect(audit[0].new_data).toMatchObject({
      replacedCartId: existingCartId,
      addedItemCount: 2,
      skippedItemCount: 0,
    });
  });

  it('skips unavailable variants with reasons; all-skipped leaves the cart untouched', async () => {
    const customer = await makeCustomer();
    const tomato = await makeVariant('100');
    const onion = await makeVariant('60', 10);
    const spinach = await makeVariant('80', 10);
    const order = await place(customer, [
      { variantId: tomato.variantId, quantity: '2' },
      { variantId: onion.variantId, quantity: '1' },
      { variantId: spinach.variantId, quantity: '1' },
    ]);

    // Onion deactivated; spinach stock drained below the ordered 1 kg
    // (the order reserved 1 of 10; spoilage takes 8.5 more).
    await helper.query('UPDATE product_variants SET is_active = false WHERE id = $1', [
      onion.variantId,
    ]);
    await helper.query(
      `INSERT INTO inventory_movements (product_id, reason, qty_change)
       VALUES ($1, 'spoilage', -8.5)`,
      [spinach.productId],
    );

    const res = await reorder(customer.token, order.id);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.addedItemCount).toBe(1);
    expect(res.body.itemCount).toBe(1);
    expect(res.body.items[0].variantId).toBe(tomato.variantId);
    const skipped = new Map(
      (res.body.skippedItems as Array<Record<string, unknown>>).map((item) => [
        item.variantId,
        item,
      ]),
    );
    expect(skipped.get(onion.variantId)).toMatchObject({
      reason: 'variant_unavailable',
      quantity: '1.000',
      originalUnitPrice: '60.00',
      availableUnits: '0',
    });
    expect(skipped.get(spinach.variantId)).toMatchObject({
      reason: 'insufficient_stock',
      quantity: '1.000',
      availableUnits: '0.5',
    });

    // Now every line is unavailable: nothing is written and the
    // cart built above survives exactly as it was.
    await helper.query('UPDATE product_variants SET is_active = false WHERE id = $1', [
      tomato.variantId,
    ]);
    const cartIdBefore = res.body.cart.id as string;
    const again = await reorder(customer.token, order.id);
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(again.body).toMatchObject({
      addedItemCount: 0,
      replacedExistingCart: false,
      itemCount: 1,
    });
    expect(again.body.cart.id).toBe(cartIdBefore);
    expect(again.body.skippedItems).toHaveLength(3);
    const carts = await helper.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM carts
        WHERE customer_id = $1 AND store_id = $2 AND status = 'active'`,
      [customer.id, ids.main],
    );
    expect(carts[0].count).toBe('1');
  });

  it('foreign/missing/malformed are one 404; anonymous 401, rider 403, cookie CSRF 403', async () => {
    const customer = await makeCustomer();
    const other = await makeCustomer();
    const tomato = await makeVariant('100');
    const order = await place(customer, [{ variantId: tomato.variantId, quantity: '2' }]);

    expect((await reorder(other.token, order.id)).status).toBe(404);
    expect((await reorder(customer.token, randomUUID())).status).toBe(404);
    expect((await reorder(customer.token, 'not-a-uuid')).status).toBe(404);
    expect((await reorder(riderToken, order.id)).status).toBe(403);
    const anon = await call('post', `${BASE}/me/orders/${order.id}/reorder`).send({});
    expect(anon.status).toBe(401);

    // Cookie-authenticated reorder needs the CSRF header.
    const cookieOnly = await request(app.getHttpServer())
      .post(`${BASE}/me/orders/${order.id}/reorder`)
      .set('X-Forwarded-For', nextIp())
      .set('Cookie', `et_at=${customer.token}`)
      .send({});
    expect(cookieOnly.status).toBe(403);
    expect(cookieOnly.body.code).toBe('CSRF_INVALID');
    const withCsrf = await request(app.getHttpServer())
      .post(`${BASE}/me/orders/${order.id}/reorder`)
      .set('X-Forwarded-For', nextIp())
      .set('Cookie', `et_at=${customer.token}; et_csrf=csrf-value-123`)
      .set('X-CSRF-Token', 'csrf-value-123')
      .send({});
    expect(withCsrf.status, JSON.stringify(withCsrf.body)).toBe(200);

    // The foreign attempt built no cart for the other customer.
    const carts = await helper.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM carts WHERE customer_id = $1',
      [other.id],
    );
    expect(carts[0].count).toBe('0');
  });

  it('cancelled and replacement orders reorder like any other', async () => {
    const customer = await makeCustomer();
    const tomato = await makeVariant('100');
    const potato = await makeVariant('40');

    // Cancelled: the prime reorder case.
    const cancelled = await place(customer, [
      { variantId: tomato.variantId, quantity: '2' },
      { variantId: potato.variantId, quantity: '1' },
    ]);
    const cancel = await call(
      'post',
      `${BASE}/me/orders/${cancelled.id}/cancel`,
      customer.token,
    ).send({ reason: 'Ordered by mistake' });
    expect(cancel.status, JSON.stringify(cancel.body)).toBe(200);
    expect(cancel.body.paymentSummary).toMatchObject({
      method: 'cod',
      status: 'pending',
      total: '290.00',
      paidAmount: '0.00',
      amountDue: '0.00',
    });
    const fromCancelled = await reorder(customer.token, cancelled.id);
    expect(fromCancelled.status, JSON.stringify(fromCancelled.body)).toBe(200);
    expect(fromCancelled.body).toMatchObject({ addedItemCount: 2, subtotal: '240.00' });

    // Replacement: delivered order, replacement claim for 0.5 kg
    // tomato, completed into the zero-total order — then reordered
    // into a normally-priced cart of the claimed quantity.
    const original = await place(customer, [
      { variantId: tomato.variantId, quantity: '2' },
      { variantId: potato.variantId, quantity: '1' },
    ]);
    await deliver(original.id);
    const itemRows = await helper.query<{ id: string }>(
      'SELECT id FROM order_items WHERE order_id = $1 AND variant_id = $2',
      [original.id, tomato.variantId],
    );
    const claim = await call(
      'post',
      `${BASE}/me/orders/${original.id}/returns`,
      customer.token,
    ).send({
      items: [{ orderItemId: itemRows[0].id, quantity: '0.5' }],
      reason: 'damaged',
      resolution: 'replacement',
      photoUploadIds: [],
    });
    expect(claim.status, JSON.stringify(claim.body)).toBe(201);
    const returnId = claim.body.id as string;
    const approve = await call(
      'post',
      `${BASE}/stores/${ids.main}/returns/${returnId}/approve`,
      ownerToken,
    ).send({});
    expect(approve.status, JSON.stringify(approve.body)).toBe(200);
    const complete = await call(
      'post',
      `${BASE}/stores/${ids.main}/returns/${returnId}/complete`,
      ownerToken,
    ).send({});
    expect(complete.status, JSON.stringify(complete.body)).toBe(200);
    const replacementId = complete.body.replacementOrderId as string;
    expect(replacementId).not.toBeNull();

    // The replacement's own detail: zero total, nothing due.
    const detail = await call('get', `${BASE}/me/orders/${replacementId}`, customer.token);
    expect(detail.status, JSON.stringify(detail.body)).toBe(200);
    expect(detail.body.total).toBe('0.00');
    expect(detail.body.paymentSummary).toMatchObject({
      total: '0.00',
      paidAmount: '0.00',
      amountDue: '0.00',
    });

    const fromReplacement = await reorder(customer.token, replacementId);
    expect(fromReplacement.status, JSON.stringify(fromReplacement.body)).toBe(200);
    expect(fromReplacement.body).toMatchObject({
      sourceOrderId: replacementId,
      addedItemCount: 1,
      skippedItems: [],
      subtotal: '50.00',
    });
    expect(fromReplacement.body.items[0]).toMatchObject({
      variantId: tomato.variantId,
      quantity: '0.500',
      currentUnitPrice: '100.00',
      priceChanged: false,
      lineTotal: '50.00',
    });
  });

  it('payment summary is exact after wallet payment and a processed partial refund', async () => {
    const customer = await makeCustomer();
    const tomato = await makeVariant('100');
    const potato = await makeVariant('40');
    await helper.query(
      `INSERT INTO wallet_transactions (user_id, amount, reason, created_by)
       VALUES ($1, 1000, 'topup', $1)`,
      [customer.id],
    );
    const order = await place(
      customer,
      [
        { variantId: tomato.variantId, quantity: '2' },
        { variantId: potato.variantId, quantity: '1' },
      ],
      'wallet',
    );
    expect(order.total).toBe('290.00');

    const paid = await call('get', `${BASE}/me/orders/${order.id}`, customer.token);
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    expect(paid.body.paymentSummary).toEqual({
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

    // A partial refund queues (the guard links the wallet payment),
    // then an admin processes it back to the wallet.
    const refunds = await helper.query<{ id: string }>(
      `INSERT INTO refunds (order_id, amount, reason)
       VALUES ($1, 50, 'weight adjustment') RETURNING id`,
      [order.id],
    );
    const pending = await call('get', `${BASE}/me/orders/${order.id}`, customer.token);
    expect(pending.body.paymentSummary).toMatchObject({
      refundedAmount: '0.00',
      pendingRefundAmount: '50.00',
      netPaidAmount: '290.00',
      amountDue: '0.00',
    });
    expect(pending.body.refunds[0]).toMatchObject({
      amount: '50.00',
      status: 'pending',
      method: 'wallet',
      destination: 'wallet',
    });
    expect(pending.body.refunds[0].paymentId).not.toBeNull();

    const processed = await call(
      'post',
      `${BASE}/admin/refunds/${refunds[0].id}/process`,
      adminToken,
    ).send({});
    expect(processed.status, JSON.stringify(processed.body)).toBe(200);

    const after = await call('get', `${BASE}/me/orders/${order.id}`, customer.token);
    expect(after.body.paymentStatus).toBe('partially_refunded');
    expect(after.body.paymentSummary).toEqual({
      method: 'wallet',
      status: 'partially_refunded',
      total: '290.00',
      paidAmount: '290.00',
      refundedAmount: '50.00',
      pendingRefundAmount: '0.00',
      netPaidAmount: '240.00',
      amountDue: '0.00',
      paidByMethod: { cod: '0.00', wallet: '290.00', esewa: '0.00', khalti: '0.00' },
    });
    expect(after.body.refunds[0]).toMatchObject({ status: 'processed', destination: 'wallet' });

    // The store detail carries the same summary.
    const storeDetail = await call(
      'get',
      `${BASE}/stores/${ids.main}/orders/${order.id}`,
      ownerToken,
    );
    expect(storeDetail.status, JSON.stringify(storeDetail.body)).toBe(200);
    expect(storeDetail.body.paymentSummary).toEqual(after.body.paymentSummary);
    expect(storeDetail.body.refunds[0]).toMatchObject({ destination: 'wallet' });
  });
});
