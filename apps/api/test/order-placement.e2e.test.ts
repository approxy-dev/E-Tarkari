import 'reflect-metadata';
import { createHmac, randomUUID } from 'node:crypto';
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
 * T4.07 acceptance over real HTTP against real PostgreSQL:
 *
 *   - happy path reserves stock, snapshots the address, returns
 *     the delivery code once (only its HMAC stored), audits
 *     `order.place`, writes no COD payment row;
 *   - quote total == placed total, cart converted;
 *   - oversell (single and racing customers) is `OUT_OF_STOCK`
 *     with no partial order or reservation;
 *   - double-submit with one Idempotency-Key — sequential and
 *     parallel — is one order, one reservation, 201 then 200;
 *     the same key with a different order is 409; a missing key
 *     is 422;
 *   - suspended customer rejected; anonymous 401; rider 403;
 *     cookie CSRF;
 *   - scheduled orders judge hours at `scheduledFor`, inside the
 *     30-minute/7-day window;
 *   - coupon redemption consumes usage once (`used_count`,
 *     redemption amount = total benefit) and the per-user limit
 *     refuses the second order;
 *   - eSewa/Khalti 501, switched-off COD 422, wallet debit exact
 *     and insufficient wallet placing nothing;
 *   - verdicts as hard errors: closed, out of range, minimum,
 *     quantity step, unknown coupon; foreign cart/address 404,
 *     cross-store variant 422.
 *
 * Fixtures carry a unique token so the suite is exact on a shared
 * test database. Totals assert the arithmetic identity plus the
 * exact subtotal/fee, because another suite's live platform
 * auto-offer may legitimately discount a no-code order in the
 * parallel unit run; the coupon test pins exact money through a
 * code, which never falls back. Skips cleanly without
 * `etarkari_test`.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const CODE = '123456';
const HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';

interface OrderBody {
  id: string;
  orderNumber: string;
  storeId: string;
  status: string;
  paymentMethod: string;
  paymentStatus: string;
  subtotal: string;
  discount: string;
  deliveryFee: string;
  deliveryDiscount: string;
  taxTotal: string;
  packagingFee: string;
  total: string;
  offerId: string | null;
  deliveryCode: string | null;
  items: Array<{ variantId: string; quantity: string; unitPrice: string; lineTotal: string }>;
  placedAt: string;
  scheduledFor: string | null;
}

describeDb('order placement (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;
  let keyCounter = 0;

  const token = `place${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  const ids: Record<string, string> = {};
  let riderToken = '';

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.108.${(ipCounter % 250) + 1}`;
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

  async function makeCustomer(
    status = 'active',
  ): Promise<{ id: string; token: string; addressId: string }> {
    const id = await insertUser(helper, { role: 'customer', phone: uniquePhone(), status });
    createdUsers.push(id);
    const { token: auth } = await tokens.sign({
      userId: id,
      role: 'customer',
      sessionId: randomUUID(),
    });
    const addressId = await insertAddress(id);
    return { id, token: auth, addressId };
  }

  async function insertAddress(
    customerId: string,
    point: { lng: number; lat: number } = { lng: 80.589, lat: 28.687 },
    recipient: { name: string | null; phone: string | null } = {
      name: 'Test User',
      phone: uniquePhone(),
    },
  ): Promise<string> {
    const rows = await helper.query<{ id: string }>(
      `INSERT INTO addresses (user_id, label, recipient_name, recipient_phone,
                              address_text, location)
       VALUES ($1, 'Home', $2, $3, 'Main Road, Kathmandu',
               ST_SetSRID(ST_MakePoint($4, $5), 4326)::geography)
       RETURNING id`,
      [customerId, recipient.name, recipient.phone, point.lng, point.lat],
    );
    return rows[0].id;
  }

  /** The default selection: 2 kg tomato + 1 kg potato at the main store = Rs 240. */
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

  function place(auth: string, body: Record<string, unknown>, key: string | null = nextKey()) {
    const req = call('post', `${BASE}/me/orders`, auth);
    if (key !== null) req.set('Idempotency-Key', key);
    return req.send(body);
  }

  async function placeOk(
    auth: string,
    body: Record<string, unknown>,
    key?: string,
  ): Promise<OrderBody> {
    const res = await place(auth, body, key ?? nextKey());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as OrderBody;
  }

  async function countRows(sql: string, params: unknown[]): Promise<number> {
    const rows = await helper.query<{ count: string }>(sql, params);
    return Number(rows[0].count);
  }

  async function insertStore(
    key: string,
    options: { isOpen?: boolean; minOrder?: string } = {},
  ): Promise<string> {
    const rows = await helper.query<{ id: string }>(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text,
                           location, status, is_open, min_order_amount,
                           max_delivery_distance_m)
       VALUES ($1, $2, 'तरकारी पसल', $3, $4, 'Main Road, Kathmandu',
               ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography,
               'approved', $5, $6, 5000)
       RETURNING id`,
      [
        ids.owner,
        `Place ${token} ${key}`,
        `${token}-${key}`,
        uniquePhone(),
        options.isOpen ?? true,
        options.minOrder ?? '200',
      ],
    );
    const id = rows[0].id;
    ids[key] = id;
    await helper.query(
      `INSERT INTO delivery_fee_tiers (store_id, up_to_distance_m, fee)
       VALUES ($1, 3000, 50), ($1, 6000, 80)`,
      [id],
    );
    return id;
  }

  async function insertProduct(options: {
    key: string;
    storeId?: string;
    nameEn: string;
    stock: string;
    price: string;
  }): Promise<string> {
    const rows = await helper.query<{ id: string }>(
      `INSERT INTO products (store_id, name_en, name_ne, base_unit, is_active)
       VALUES ($1, $2, 'तरकारी', 'kg', true) RETURNING id`,
      [options.storeId ?? ids.main, options.nameEn],
    );
    const productId = rows[0].id;
    ids[options.key] = productId;
    await helper.query(
      `INSERT INTO inventory_movements (product_id, reason, qty_change)
       VALUES ($1, 'restock', $2)`,
      [productId, options.stock],
    );
    const variants = await helper.query<{ id: string }>(
      `INSERT INTO product_variants (product_id, name_en, name_ne, unit, base_qty, price,
                                     allow_fractional, qty_step, min_order_qty, is_active)
       VALUES ($1, 'Per kg', 'प्रति केजी', 'kg', 1, $2, true, 0.25, 0.5, true)
       RETURNING id`,
      [productId, options.price],
    );
    return variants[0].id;
  }

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-place-e2e-'));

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

    await insertStore('main');
    await insertStore('other');
    await insertStore('closed', { isOpen: false });
    await insertStore('hoursOpen');
    await insertStore('hoursClosed');
    for (let day = 0; day <= 6; day += 1) {
      await helper.query(
        `INSERT INTO store_hours (store_id, day_of_week, open_time, close_time)
         VALUES ($1, $2, '00:00', '23:59'), ($3, $2, '00:00', '00:01')`,
        [ids.hoursOpen, day, ids.hoursClosed],
      );
    }

    ids.tomatoKg = await insertProduct({
      key: 'tomato',
      nameEn: `Tomato ${token}`,
      stock: '1000',
      price: '100',
    });
    ids.potatoKg = await insertProduct({
      key: 'potato',
      nameEn: `Potato ${token}`,
      stock: '1000',
      price: '40',
    });
    ids.scarceKg = await insertProduct({
      key: 'scarce',
      nameEn: `Scarce ${token}`,
      stock: '1',
      price: '250',
    });
    for (const key of ['closed', 'hoursOpen', 'hoursClosed', 'other']) {
      ids[`${key}TomatoKg`] = await insertProduct({
        key: `${key}Tomato`,
        storeId: ids[key],
        nameEn: `Tomato ${token} ${key}`,
        stock: '1000',
        price: '100',
      });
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

  it('places a COD order: reserves, snapshots, code once, audit, no payment row', async () => {
    const customer = await makeCustomer();
    const reservedBefore = await helper.query<{ reserved_qty: string }>(
      'SELECT reserved_qty::text FROM inventory WHERE product_id = $1',
      [ids.tomato],
    );

    const order = await placeOk(customer.token, itemsBody(customer));
    expect(order.status).toBe('pending');
    expect(order.paymentMethod).toBe('cod');
    expect(order.paymentStatus).toBe('pending');
    expect(order.subtotal).toBe('240.00');
    expect(order.deliveryFee).toBe('50.00');
    expect(order.taxTotal).toBe('0.00');
    expect(order.packagingFee).toBe('0.00');
    // The identity, whatever an auto-offer did to the discount.
    expect(Number(order.total)).toBeCloseTo(
      Number(order.subtotal) -
        Number(order.discount) +
        Number(order.deliveryFee) -
        Number(order.deliveryDiscount),
      2,
    );
    expect(order.deliveryCode).toMatch(/^\d{4}$/);
    expect(order.items.map((item) => item.lineTotal)).toEqual(['200.00', '40.00']);
    expect(order.scheduledFor).toBeNull();
    expect(Number(order.orderNumber)).toBeGreaterThanOrEqual(100000);

    const rows = await helper.query<Record<string, string>>(
      `SELECT recipient_name, recipient_phone, delivery_address_text,
              delivery_code_hash, idempotency_key, status
         FROM orders WHERE id = $1`,
      [order.id],
    );
    expect(rows[0].recipient_name).toBe('Test User');
    expect(rows[0].delivery_address_text).toBe('Main Road, Kathmandu');
    expect(rows[0].status).toBe('pending');
    // Only the HMAC is stored, bound to this order.
    const expectedHash = createHmac('sha256', HMAC_KEY)
      .update(`delivery-code|${order.id}|${order.deliveryCode}`)
      .digest('hex');
    expect(rows[0].delivery_code_hash).toBe(expectedHash);
    expect(rows[0].delivery_code_hash).not.toContain(order.deliveryCode!);

    // Stock reserved: 2 kg of tomato held, available drops by 2.
    const reservedAfter = await helper.query<{ reserved_qty: string }>(
      'SELECT reserved_qty::text FROM inventory WHERE product_id = $1',
      [ids.tomato],
    );
    expect(Number(reservedAfter[0].reserved_qty) - Number(reservedBefore[0].reserved_qty)).toBe(2);
    expect(
      await countRows(
        `SELECT count(*)::text AS count FROM inventory_movements
          WHERE order_id = $1 AND reason = 'reservation'`,
        [order.id],
      ),
    ).toBe(2);

    // No COD payment until delivery; status history and audit exist.
    expect(
      await countRows('SELECT count(*)::text AS count FROM payments WHERE order_id = $1', [
        order.id,
      ]),
    ).toBe(0);
    expect(
      await countRows(
        `SELECT count(*)::text AS count FROM order_status_history
          WHERE order_id = $1 AND to_status = 'pending'`,
        [order.id],
      ),
    ).toBe(1);
    const audit = await helper.query<{ action: string; new_data: Record<string, unknown> }>(
      `SELECT action, new_data FROM audit_logs
        WHERE entity_type = 'order' AND entity_id = $1`,
      [order.id],
    );
    expect(audit).toHaveLength(1);
    expect(audit[0].action).toBe('order.place');
    expect(JSON.stringify(audit[0].new_data)).not.toContain(order.deliveryCode!);
  });

  it('quote total equals placed total, and the cart converts', async () => {
    const customer = await makeCustomer();
    // Build the cart through the API, quote it, then place it.
    for (const [variantId, quantity] of [
      [ids.tomatoKg, '2'],
      [ids.potatoKg, '1'],
    ] as const) {
      const res = await call('post', `${BASE}/me/cart/items`, customer.token).send({
        storeId: ids.main,
        variantId,
        quantity,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
    }
    const cart = await call('get', `${BASE}/me/cart?storeId=${ids.main}`, customer.token);
    const cartId = (cart.body as { cart: { id: string } }).cart.id;

    const quote = await call('post', `${BASE}/me/checkout/quote`, customer.token).send({
      storeId: ids.main,
      cartId,
      addressId: customer.addressId,
    });
    expect(quote.status, JSON.stringify(quote.body)).toBe(200);
    expect(quote.body.placeable).toBe(true);

    const order = await placeOk(customer.token, {
      storeId: ids.main,
      cartId,
      addressId: customer.addressId,
      paymentMethod: 'cod',
    });
    expect(order.subtotal).toBe(quote.body.subtotal);
    expect(order.discount).toBe(quote.body.discount);
    expect(order.deliveryFee).toBe(quote.body.deliveryFee);
    expect(order.deliveryDiscount).toBe(quote.body.deliveryDiscount);
    expect(order.total).toBe(quote.body.total);

    const carts = await helper.query<{ status: string }>('SELECT status FROM carts WHERE id = $1', [
      cartId,
    ]);
    expect(carts[0].status).toBe('converted');
    // The converted cart cannot place again under a fresh key.
    const again = await place(customer.token, {
      storeId: ids.main,
      cartId,
      addressId: customer.addressId,
      paymentMethod: 'cod',
    });
    expect(again.status).toBe(404);
  });

  it('replays one key to one order; a different order under it conflicts', async () => {
    const customer = await makeCustomer();
    const key = nextKey();
    const first = await placeOk(customer.token, itemsBody(customer), key);

    const replay = await place(customer.token, itemsBody(customer), key);
    expect(replay.status).toBe(200);
    expect(replay.body.id).toBe(first.id);
    expect(replay.body.orderNumber).toBe(first.orderNumber);
    expect(replay.body.deliveryCode).toBeNull();
    expect(replay.body.total).toBe(first.total);

    expect(
      await countRows('SELECT count(*)::text AS count FROM orders WHERE customer_id = $1', [
        customer.id,
      ]),
    ).toBe(1);
    expect(
      await countRows(
        `SELECT count(*)::text AS count FROM inventory_movements
          WHERE order_id = $1 AND reason = 'reservation'`,
        [first.id],
      ),
    ).toBe(2);

    const conflict = await place(
      customer.token,
      itemsBody(customer, { items: [{ variantId: ids.tomatoKg, quantity: '3' }] }),
      key,
    );
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe('IDEMPOTENCY_CONFLICT');

    const missing = await place(customer.token, itemsBody(customer), null);
    expect(missing.status).toBe(422);
    expect(missing.body.code).toBe('VALIDATION_ERROR');
    const short = await place(customer.token, itemsBody(customer), 'short');
    expect(short.status).toBe(422);
  });

  it('parallel double-submit with one key places exactly once', async () => {
    const customer = await makeCustomer();
    const key = nextKey();
    const [a, b] = await Promise.all([
      place(customer.token, itemsBody(customer), key),
      place(customer.token, itemsBody(customer), key),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(a.body.id).toBe(b.body.id);
    const codes = [a.body.deliveryCode, b.body.deliveryCode].filter((code) => code !== null);
    expect(codes).toHaveLength(1);
    expect(
      await countRows('SELECT count(*)::text AS count FROM orders WHERE customer_id = $1', [
        customer.id,
      ]),
    ).toBe(1);
  });

  it('oversell refuses whole: no partial order, no reservation', async () => {
    const customer = await makeCustomer();
    const res = await place(
      customer.token,
      itemsBody(customer, { items: [{ variantId: ids.scarceKg, quantity: '2' }] }),
    );
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('OUT_OF_STOCK');
    expect(
      await countRows('SELECT count(*)::text AS count FROM orders WHERE customer_id = $1', [
        customer.id,
      ]),
    ).toBe(0);
  });

  it('two customers racing for the last unit: one places, one is out of stock', async () => {
    const [one, two] = [await makeCustomer(), await makeCustomer()];
    const body = (customer: { addressId: string }) =>
      itemsBody(customer, { items: [{ variantId: ids.scarceKg, quantity: '1' }] });
    const [a, b] = await Promise.all([place(one.token, body(one)), place(two.token, body(two))]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    const loser = a.status === 409 ? a : b;
    expect(loser.body.code).toBe('OUT_OF_STOCK');
    // Exactly one reservation of the scarce product exists.
    expect(
      await countRows(
        `SELECT count(*)::text AS count FROM inventory_movements
          WHERE product_id = $1 AND reason = 'reservation'`,
        [ids.scarce],
      ),
    ).toBe(1);
  });

  it('coupon redemption consumes usage once; the per-user limit refuses again', async () => {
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
    const quote = await call('post', `${BASE}/me/checkout/quote`, customer.token).send({
      storeId: ids.main,
      items: [
        { variantId: ids.tomatoKg, quantity: '2' },
        { variantId: ids.potatoKg, quantity: '1' },
      ],
      addressId: customer.addressId,
      offerCode: code,
    });
    expect(quote.status, JSON.stringify(quote.body)).toBe(200);
    // 50% of 240 = 120, capped at 60.
    expect(quote.body.discount).toBe('60.00');
    expect(quote.body.total).toBe('230.00');

    const key = nextKey();
    const order = await placeOk(customer.token, itemsBody(customer, { offerCode: code }), key);
    expect(order.discount).toBe(quote.body.discount);
    expect(order.total).toBe(quote.body.total);
    expect(order.offerId).toBe(offerId);

    const redemptions = await helper.query<{ discount_amount: string }>(
      'SELECT discount_amount::text FROM offer_redemptions WHERE order_id = $1',
      [order.id],
    );
    expect(redemptions).toHaveLength(1);
    expect(redemptions[0].discount_amount).toBe('60.00');
    const used = await helper.query<{ used_count: number }>(
      'SELECT used_count FROM offers WHERE id = $1',
      [offerId],
    );
    expect(used[0].used_count).toBe(1);

    // Replay does not consume again.
    const replay = await place(customer.token, itemsBody(customer, { offerCode: code }), key);
    expect(replay.status).toBe(200);
    const usedAfterReplay = await helper.query<{ used_count: number }>(
      'SELECT used_count FROM offers WHERE id = $1',
      [offerId],
    );
    expect(usedAfterReplay[0].used_count).toBe(1);

    // A fresh order with the same code hits the per-user limit.
    const again = await place(customer.token, itemsBody(customer, { offerCode: code }));
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('COUPON_LIMIT_REACHED');
    expect(
      await countRows('SELECT count(*)::text AS count FROM orders WHERE customer_id = $1', [
        customer.id,
      ]),
    ).toBe(1);
  });

  it('rejects a suspended customer; anonymous 401, rider 403, cookie needs CSRF', async () => {
    const suspended = await makeCustomer('suspended');
    const res = await place(suspended.token, itemsBody(suspended));
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('ACCOUNT_UNAVAILABLE');
    expect(
      await countRows('SELECT count(*)::text AS count FROM orders WHERE customer_id = $1', [
        suspended.id,
      ]),
    ).toBe(0);

    const customer = await makeCustomer();
    const anonymous = await call('post', `${BASE}/me/orders`)
      .set('Idempotency-Key', nextKey())
      .send(itemsBody(customer));
    expect(anonymous.status).toBe(401);
    const rider = await place(riderToken, itemsBody(customer));
    expect(rider.status).toBe(403);

    const cookieOnly = await request(app.getHttpServer())
      .post(`${BASE}/me/orders`)
      .set('X-Forwarded-For', nextIp())
      .set('Cookie', `et_at=${customer.token}`)
      .set('Idempotency-Key', nextKey())
      .send(itemsBody(customer));
    expect(cookieOnly.status).toBe(403);
    expect(cookieOnly.body.code).toBe('CSRF_INVALID');
  });

  it('scheduled orders judge hours at scheduledFor, inside the window', async () => {
    const customer = await makeCustomer();
    const inTwoHours = new Date(Date.now() + 2 * 3600_000).toISOString();

    const closedAtTime = await place(customer.token, {
      storeId: ids.hoursClosed,
      items: [{ variantId: ids.hoursClosedTomatoKg, quantity: '2' }],
      addressId: customer.addressId,
      paymentMethod: 'cod',
      scheduledFor: inTwoHours,
    });
    expect(closedAtTime.status).toBe(409);
    expect(closedAtTime.body.code).toBe('STORE_CLOSED');

    const openAtTime = await placeOk(customer.token, {
      storeId: ids.hoursOpen,
      items: [{ variantId: ids.hoursOpenTomatoKg, quantity: '2' }],
      addressId: customer.addressId,
      paymentMethod: 'cod',
      scheduledFor: inTwoHours,
    });
    expect(openAtTime.scheduledFor).toBe(inTwoHours);

    const tooSoon = await place(
      customer.token,
      itemsBody(customer, { scheduledFor: new Date(Date.now() + 10 * 60_000).toISOString() }),
    );
    expect(tooSoon.status).toBe(422);
    const tooFar = await place(
      customer.token,
      itemsBody(customer, {
        scheduledFor: new Date(Date.now() + 8 * 24 * 3600_000).toISOString(),
      }),
    );
    expect(tooFar.status).toBe(422);

    // Immediate order at a switched-off store is closed now.
    const closedNow = await place(customer.token, {
      storeId: ids.closed,
      items: [{ variantId: ids.closedTomatoKg, quantity: '2' }],
      addressId: customer.addressId,
      paymentMethod: 'cod',
    });
    expect(closedNow.status).toBe(409);
    expect(closedNow.body.code).toBe('STORE_CLOSED');
  });

  it('eSewa/Khalti are 501; switched-off COD is 422 and wallet still places', async () => {
    const customer = await makeCustomer();
    for (const paymentMethod of ['esewa', 'khalti']) {
      const res = await place(customer.token, itemsBody(customer, { paymentMethod }));
      expect(res.status).toBe(501);
      expect(res.body.code).toBe('NOT_IMPLEMENTED');
    }
    expect(
      await countRows('SELECT count(*)::text AS count FROM orders WHERE customer_id = $1', [
        customer.id,
      ]),
    ).toBe(0);

    await helper.query(
      `UPDATE platform_settings SET value = 'false'::jsonb WHERE key = 'cod_enabled'`,
    );
    try {
      const cod = await place(customer.token, itemsBody(customer));
      expect(cod.status).toBe(422);
      expect(cod.body.code).toBe('PAYMENT_METHOD_UNAVAILABLE');
    } finally {
      await helper.query(
        `UPDATE platform_settings SET value = 'true'::jsonb WHERE key = 'cod_enabled'`,
      );
    }
    const after = await placeOk(customer.token, itemsBody(customer));
    expect(after.paymentMethod).toBe('cod');
  });

  it('wallet debits exactly the total; insufficient balance places nothing', async () => {
    const customer = await makeCustomer();
    await helper.query(
      `INSERT INTO wallet_transactions (user_id, amount, reason, created_by)
       VALUES ($1, 1000, 'topup', $1)`,
      [customer.id],
    );
    const order = await placeOk(customer.token, itemsBody(customer, { paymentMethod: 'wallet' }));
    expect(order.paymentStatus).toBe('paid');

    const balance = await helper.query<{ balance: string }>(
      'SELECT balance::text FROM wallets WHERE user_id = $1',
      [customer.id],
    );
    expect(Number(balance[0].balance)).toBeCloseTo(1000 - Number(order.total), 2);
    const payments = await helper.query<{ method: string; amount: string; status: string }>(
      'SELECT method, amount::text, status FROM payments WHERE order_id = $1',
      [order.id],
    );
    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({ method: 'wallet', amount: order.total, status: 'paid' });
    const ledger = await helper.query<{ amount: string; reason: string }>(
      `SELECT amount::text, reason FROM wallet_transactions
        WHERE user_id = $1 AND order_id = $2`,
      [customer.id, order.id],
    );
    expect(ledger).toHaveLength(1);
    expect(ledger[0].reason).toBe('order_payment');
    expect(Number(ledger[0].amount)).toBeCloseTo(-Number(order.total), 2);

    const broke = await makeCustomer();
    const res = await place(broke.token, itemsBody(broke, { paymentMethod: 'wallet' }));
    expect(res.status).toBe(402);
    expect(res.body.code).toBe('INSUFFICIENT_WALLET_BALANCE');
    expect(
      await countRows('SELECT count(*)::text AS count FROM orders WHERE customer_id = $1', [
        broke.id,
      ]),
    ).toBe(0);
  });

  it('verdicts and incoherence refuse with the quote codes', async () => {
    const customer = await makeCustomer();
    const other = await makeCustomer();

    // Foreign address and foreign cart are the one 404.
    const foreignAddress = await place(
      customer.token,
      itemsBody(customer, { addressId: other.addressId }),
    );
    expect(foreignAddress.status).toBe(404);

    // Cross-store variant is a 422 mismatch.
    const crossStore = await place(
      customer.token,
      itemsBody(customer, { items: [{ variantId: ids.otherTomatoKg, quantity: '2' }] }),
    );
    expect(crossStore.status).toBe(422);
    expect(crossStore.body.code).toBe('VALIDATION_ERROR');

    // Below the store minimum.
    const minimum = await place(
      customer.token,
      itemsBody(customer, { items: [{ variantId: ids.potatoKg, quantity: '1' }] }),
    );
    expect(minimum.status).toBe(422);
    expect(minimum.body.code).toBe('MIN_ORDER_NOT_MET');

    // Off-step quantity (0.6 kg against a 0.25 step), minimum met
    // by the rest of the basket.
    const step = await place(
      customer.token,
      itemsBody(customer, {
        items: [
          { variantId: ids.tomatoKg, quantity: '2' },
          { variantId: ids.potatoKg, quantity: '0.6' },
        ],
      }),
    );
    expect(step.status).toBe(422);
    expect(step.body.code).toBe('QTY_STEP_INVALID');

    // Unknown coupon is generic.
    const coupon = await place(customer.token, itemsBody(customer, { offerCode: 'NOPE123' }));
    expect(coupon.status).toBe(422);
    expect(coupon.body.code).toBe('COUPON_INVALID');

    // An address beyond the delivery radius.
    const farAddress = await insertAddress(customer.id, { lng: 80.589, lat: 28.75 });
    const range = await place(customer.token, itemsBody(customer, { addressId: farAddress }));
    expect(range.status).toBe(422);
    expect(range.body.code).toBe('OUT_OF_RANGE');

    expect(
      await countRows('SELECT count(*)::text AS count FROM orders WHERE customer_id = $1', [
        customer.id,
      ]),
    ).toBe(0);
  });
});
