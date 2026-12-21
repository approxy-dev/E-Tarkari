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
 * Phase 4 exit smoke (roadmap §6), as a permanent e2e test rather
 * than a one-off script, so the exit criteria stay proven:
 *
 *   customer discovers a seeded-like store (serviceable, open,
 *   fee-quoted at their pin) → browses its catalog → carts →
 *   quotes (no verdicts, exact total) → places a COD order from
 *   the cart (delivery code once, stock reserved, quote == placed)
 *   → store accepts, prepares, weighs (COD over-weigh inside the
 *   5% tolerance adjusting the total) and readies → the customer
 *   polls the detail with its ETag (304) → a second order is
 *   cancelled by the customer with its stock restored.
 *
 * The store/product/stock fixture is inserted the way the demo
 * seed would leave it; every step after that goes through the
 * public HTTP surface. Role-matrix completeness and the
 * concurrency suite are their own gates. Skips cleanly without
 * `etarkari_test`.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const LAT = 28.687;
const LNG = 80.589;

describeDb('phase 4 exit smoke (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;

  const token = `phase4${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  const ids: Record<string, string> = {};
  const auth: Record<string, string> = {};

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.112.${(ipCounter % 250) + 1}`;
  }

  function call(method: 'get' | 'post' | 'patch', path: string, bearer?: string) {
    const req = request(app.getHttpServer())[method](path).set('X-Forwarded-For', nextIp());
    if (bearer) req.set('Authorization', `Bearer ${bearer}`);
    return req;
  }

  async function makeUser(role: 'store_owner' | 'customer') {
    const id = await insertUser(helper, { role, phone: uniquePhone() });
    createdUsers.push(id);
    const signed = await tokens.sign({ userId: id, role, sessionId: randomUUID() });
    return { id, token: signed.token };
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

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-phase4-smoke-'));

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
    process.env.STORAGE_PROVIDER = 'local';
    process.env.STORAGE_LOCAL_DIR = storageDir;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    (app as unknown as { set: (key: string, value: unknown) => void }).set('trust proxy', 1);
    app.setGlobalPrefix(API_GLOBAL_PREFIX, { exclude: [...GLOBAL_PREFIX_EXEMPT_ROUTES] });
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    tokens = app.get(TokenService);

    // The seeded-like store: approved, open, tier-priced, stocked.
    const owner = await makeUser('store_owner');
    ids.owner = owner.id;
    auth.owner = owner.token;
    const stores = await helper.query<{ id: string }>(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text,
                           location, status, is_open, min_order_amount,
                           max_delivery_distance_m, rating_avg, rating_count)
       VALUES ($1, $2, 'ताजा तरकारी पसल', $3, $4, 'Main Road, Kathmandu',
               ST_SetSRID(ST_MakePoint($6, $5), 4326)::geography,
               'approved', true, 200, 5000, 4.50, 12)
       RETURNING id`,
      [ids.owner, `Phase4 Fresh ${token}`, `${token}-store`, uniquePhone(), LAT, LNG],
    );
    ids.store = stores[0].id;
    await helper.query(
      'INSERT INTO delivery_fee_tiers (store_id, up_to_distance_m, fee) VALUES ($1, 3000, 50)',
      [ids.store],
    );

    async function makeProduct(key: string, nameEn: string, price: string): Promise<void> {
      const products = await helper.query<{ id: string }>(
        `INSERT INTO products (store_id, name_en, name_ne, base_unit, is_active)
         VALUES ($1, $2, 'तरकारी', 'kg', true) RETURNING id`,
        [ids.store, nameEn],
      );
      ids[key] = products[0].id;
      await helper.query(
        `INSERT INTO inventory_movements (product_id, reason, qty_change)
         VALUES ($1, 'restock', 50)`,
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
    await makeProduct('tomato', `Tomato ${token}`, '100');
    await makeProduct('potato', `Potato ${token}`, '40');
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

  it('discover → cart → quote → place COD → accept/weigh/ready → second order cancelled, stock restored', async () => {
    const customer = await makeUser('customer');

    // 1. Discovery at the customer's pin: serviceable and priced.
    const discovery = await call(
      'get',
      `${BASE}/stores?query=${token}&latitude=${LAT}&longitude=${LNG}`,
    );
    expect(discovery.status, JSON.stringify(discovery.body)).toBe(200);
    const found = (discovery.body.items as Array<Record<string, unknown>>).find(
      (item) => item.id === ids.store,
    );
    expect(found).toMatchObject({
      slug: `${token}-store`,
      serviceable: true,
      reason: null,
      openNow: true,
      isOpen: true,
      fee: '50.00',
      feeSource: 'tier',
    });

    // 2. Catalog: both products live, in stock, priced.
    const catalog = await call('get', `${BASE}/stores/${ids.store}/products`);
    expect(catalog.status, JSON.stringify(catalog.body)).toBe(200);
    const listed = catalog.body.items as Array<Record<string, unknown>>;
    expect(listed.find((p) => p.id === ids.tomato)).toMatchObject({
      inStock: true,
      minVariantPrice: '100.00',
    });
    expect(listed.find((p) => p.id === ids.potato)).toMatchObject({
      inStock: true,
      minVariantPrice: '40.00',
    });

    // 3. Address + cart through the API.
    const address = await call('post', `${BASE}/me/addresses`, customer.token).send({
      label: 'Home',
      recipientName: 'Smoke Customer',
      recipientPhone: uniquePhone(),
      addressText: 'Main Road, Kathmandu',
      latitude: LAT,
      longitude: LNG,
    });
    expect(address.status, JSON.stringify(address.body)).toBe(201);
    const addressId = address.body.id as string;

    const addTomato = await call('post', `${BASE}/me/cart/items`, customer.token).send({
      storeId: ids.store,
      variantId: ids.tomatoKg,
      quantity: '2',
    });
    expect(addTomato.status, JSON.stringify(addTomato.body)).toBe(200);
    const cartId = addTomato.body.cart.id as string;
    const addPotato = await call('post', `${BASE}/me/cart/items`, customer.token).send({
      storeId: ids.store,
      variantId: ids.potatoKg,
      quantity: '1',
    });
    expect(addPotato.status, JSON.stringify(addPotato.body)).toBe(200);
    expect(addPotato.body.cart.id).toBe(cartId);

    // 4. Quote the cart: no verdicts, exact money.
    const quote = await call('post', `${BASE}/me/checkout/quote`, customer.token).send({
      storeId: ids.store,
      cartId,
      addressId,
    });
    expect(quote.status, JSON.stringify(quote.body)).toBe(200);
    expect(quote.body.verdicts).toEqual([]);
    expect(quote.body.subtotal).toBe('240.00');
    expect(quote.body.deliveryFee).toBe('50.00');
    expect(quote.body.total).toBe('290.00');

    // 5. Place COD from the cart: quote == placed, code once,
    //    stock reserved.
    const tomatoBefore = await inventory(ids.tomato);
    const placed = await call('post', `${BASE}/me/orders`, customer.token)
      .set('Idempotency-Key', `${token}-smoke-1`)
      .send({ storeId: ids.store, cartId, addressId, paymentMethod: 'cod' });
    expect(placed.status, JSON.stringify(placed.body)).toBe(201);
    expect(placed.body.status).toBe('pending');
    expect(placed.body.paymentMethod).toBe('cod');
    expect(placed.body.total).toBe(quote.body.total);
    expect(placed.body.deliveryCode).toMatch(/^\d{4}$/);
    const orderId = placed.body.id as string;
    expect((await inventory(ids.tomato)).reserved).toBeCloseTo(tomatoBefore.reserved + 2, 3);

    // 6. The store works the queue: accept → preparing → weigh →
    //    ready. COD over-weigh at the 5% ceiling adjusts the total.
    const queue = await call(
      'get',
      `${BASE}/stores/${ids.store}/orders?status=pending`,
      auth.owner,
    );
    expect(queue.status, JSON.stringify(queue.body)).toBe(200);
    expect((queue.body.items as Array<{ id: string }>).some((item) => item.id === orderId)).toBe(
      true,
    );

    const storeOrder = `${BASE}/stores/${ids.store}/orders/${orderId}`;
    const accepted = await call('post', `${storeOrder}/accept`, auth.owner).send({});
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    expect(accepted.body.status).toBe('accepted');
    const preparing = await call('post', `${storeOrder}/preparing`, auth.owner).send({});
    expect(preparing.body.status).toBe('preparing');

    const items = preparing.body.items as Array<{ id: string; variantId: string }>;
    const tomatoItem = items.find((item) => item.variantId === ids.tomatoKg);
    const potatoItem = items.find((item) => item.variantId === ids.potatoKg);
    const weighed = await call('patch', `${storeOrder}/items/${tomatoItem?.id}`, auth.owner).send({
      quantityFulfilled: '2.100',
    });
    expect(weighed.status, JSON.stringify(weighed.body)).toBe(200);
    expect(weighed.body.total).toBe('300.00');
    const potatoWeighed = await call(
      'patch',
      `${storeOrder}/items/${potatoItem?.id}`,
      auth.owner,
    ).send({ quantityFulfilled: '1' });
    expect(potatoWeighed.status).toBe(200);

    const ready = await call('post', `${storeOrder}/ready`, auth.owner).send({});
    expect(ready.status, JSON.stringify(ready.body)).toBe(200);
    expect(ready.body.status).toBe('ready_for_pickup');
    expect(ready.body.total).toBe('300.00');
    // Reservation became a sale at the weighed quantity.
    const tomatoAfter = await inventory(ids.tomato);
    expect(tomatoAfter.reserved).toBeCloseTo(tomatoBefore.reserved, 3);
    expect(tomatoAfter.onHand).toBeCloseTo(tomatoBefore.onHand - 2.1, 3);

    // 7. The customer polls the detail; unchanged is a 304.
    const detail = await call('get', `${BASE}/me/orders/${orderId}`, customer.token);
    expect(detail.status).toBe(200);
    expect(detail.body.status).toBe('ready_for_pickup');
    expect(detail.body).not.toHaveProperty('deliveryCode');
    const etag = detail.headers.etag as string;
    expect(etag).toBeDefined();
    const poll = await call('get', `${BASE}/me/orders/${orderId}`, customer.token).set(
      'If-None-Match',
      etag,
    );
    expect(poll.status).toBe(304);
    expect(poll.text).toBe('');

    // 8. A second order, cancelled by the customer: stock restored.
    const reservedBeforeSecond = (await inventory(ids.tomato)).reserved;
    const second = await call('post', `${BASE}/me/orders`, customer.token)
      .set('Idempotency-Key', `${token}-smoke-2`)
      .send({
        storeId: ids.store,
        items: [{ variantId: ids.tomatoKg, quantity: '2' }],
        addressId,
        paymentMethod: 'cod',
      });
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    expect((await inventory(ids.tomato)).reserved).toBeCloseTo(reservedBeforeSecond + 2, 3);

    const cancelled = await call(
      'post',
      `${BASE}/me/orders/${second.body.id}/cancel`,
      customer.token,
    ).send({ reason: 'Changed my mind' });
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
    expect(cancelled.body.status).toBe('cancelled');
    expect(cancelled.body.cancellationReason).toBe('Changed my mind');
    expect(cancelled.body.refunds).toHaveLength(0);
    expect((await inventory(ids.tomato)).reserved).toBeCloseTo(reservedBeforeSecond, 3);
  });
});
