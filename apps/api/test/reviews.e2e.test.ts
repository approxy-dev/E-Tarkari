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
 * T5.08 reviews acceptance, real PostgreSQL:
 *
 *   - reviewing a delivered order answers the maintained store
 *     and rider aggregates exactly, and a second customer's review
 *     averages the store while a missing rider rating leaves the
 *     rider aggregate untouched (the 0011 trigger, read back from
 *     the columns discovery orders by);
 *   - a second review of one order is 409 REVIEW_ALREADY_EXISTS,
 *     an undelivered order 409 INVALID_ORDER_STATE, another
 *     customer's order the ownership 404;
 *   - the public store list is anonymous, keyset-paginated and
 *     masked — no customer id, phone or rider rating crosses —
 *     and a non-public store is the discovery 404;
 *   - role/CSRF/validation answers match the matrix.
 *
 * Skips cleanly without `etarkari_test`.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';

interface ReviewBody {
  id: string;
  orderId: string;
  storeRating: number;
  riderRating: number | null;
  comment: string | null;
  storeRatingAvg: string;
  storeRatingCount: number;
  riderRatingAvg: string | null;
  riderRatingCount: number | null;
}

describeDb('reviews (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;
  let keyCounter = 0;
  let riderToken = '';
  let riderRowId = '';

  const token = `rev${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  const ids: Record<string, string> = {};

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.116.${(ipCounter % 250) + 1}`;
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
    fullName: string,
  ): Promise<{ id: string; token: string; addressId: string; phone: string }> {
    const phone = uniquePhone();
    const id = await insertUser(helper, { role: 'customer', phone });
    createdUsers.push(id);
    await helper.query('UPDATE users SET full_name = $2 WHERE id = $1', [id, fullName]);
    const { token: auth } = await tokens.sign({
      userId: id,
      role: 'customer',
      sessionId: randomUUID(),
    });
    const rows = await helper.query<{ id: string }>(
      `INSERT INTO addresses (user_id, label, recipient_name, recipient_phone,
                              address_text, location)
       VALUES ($1, 'Home', $2, $3, 'Main Road, Kathmandu',
               ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography)
       RETURNING id`,
      [id, fullName, uniquePhone()],
    );
    return { id, token: auth, addressId: rows[0].id, phone };
  }

  /** 2 kg tomato (100/kg) + 1 kg potato (40/kg), COD: total 290. */
  async function placeCod(customer: { token: string; addressId: string }): Promise<string> {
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
    return res.body.id as string;
  }

  /** Walks an order to delivered through the state machine (Phase 6 owns the rider flow). */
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

  function review(auth: string, orderId: string, body: Record<string, unknown>) {
    return call('post', `${BASE}/me/orders/${orderId}/review`, auth).send(body);
  }

  async function storeRating(): Promise<{ avg: string; count: number }> {
    const rows = await helper.query<{ rating_avg: string; rating_count: number }>(
      'SELECT rating_avg::text AS rating_avg, rating_count FROM stores WHERE id = $1',
      [ids.main],
    );
    return { avg: rows[0].rating_avg, count: rows[0].rating_count };
  }

  async function riderRating(): Promise<{ avg: string; count: number }> {
    const rows = await helper.query<{ rating_avg: string; rating_count: number }>(
      'SELECT rating_avg::text AS rating_avg, rating_count FROM riders WHERE id = $1',
      [riderRowId],
    );
    return { avg: rows[0].rating_avg, count: rows[0].rating_count };
  }

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-reviews-e2e-'));

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = '123456';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-at-least-32-bytes-long';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-at-least-32-bytes-long';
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

    ids.owner = await insertUser(helper, { role: 'store_owner', phone: uniquePhone() });
    const riderUserId = await insertUser(helper, { role: 'rider', phone: uniquePhone() });
    createdUsers.push(ids.owner, riderUserId);
    riderToken = (
      await tokens.sign({ userId: riderUserId, role: 'rider', sessionId: randomUUID() })
    ).token;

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
        `REV-${token.slice(3)}`,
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
      [ids.owner, `Reviews ${token}`, `${token}-main`, uniquePhone()],
    );
    ids.main = stores[0].id;
    await helper.query(
      `INSERT INTO delivery_fee_tiers (store_id, up_to_distance_m, fee) VALUES ($1, 6000, 50)`,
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

  it('reviewing delivered orders maintains store/rider aggregates exactly', async () => {
    const asha = await makeCustomer('Asha Sharma');
    const orderId = await placeCod(asha);
    await deliver(orderId);

    const created = await review(asha.token, orderId, {
      storeRating: 5,
      riderRating: 4,
      comment: '  Fresh tomatoes, fast rider  ',
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const body = created.body as ReviewBody;
    expect(body).toMatchObject({
      orderId,
      storeRating: 5,
      riderRating: 4,
      comment: 'Fresh tomatoes, fast rider',
      storeRatingAvg: '5.00',
      storeRatingCount: 1,
      riderRatingAvg: '4.00',
      riderRatingCount: 1,
    });
    expect(await storeRating()).toEqual({ avg: '5.00', count: 1 });
    expect(await riderRating()).toEqual({ avg: '4.00', count: 1 });

    // The audit row is the actor record, without the comment text.
    const audit = await helper.query<{ action: string; new_data: Record<string, unknown> }>(
      `SELECT action, new_data FROM audit_logs
        WHERE entity_type = 'review' AND entity_id = $1`,
      [body.id],
    );
    expect(audit).toHaveLength(1);
    expect(audit[0].action).toBe('review.create');
    expect(audit[0].new_data).toMatchObject({ storeRating: 5, riderRating: 4, hasComment: true });
    expect(JSON.stringify(audit[0].new_data)).not.toContain('Fresh tomatoes');

    // A second review of the same order is a 409, never an edit,
    // and moves nothing.
    const second = await review(asha.token, orderId, { storeRating: 1 });
    expect(second.status, JSON.stringify(second.body)).toBe(409);
    expect(second.body.code).toBe('REVIEW_ALREADY_EXISTS');
    expect(await storeRating()).toEqual({ avg: '5.00', count: 1 });

    // A second customer averages the store; no rider rating leaves
    // the rider aggregate exactly as it was.
    const ram = await makeCustomer('Ram Bahadur Thapa');
    const ramOrder = await placeCod(ram);
    await deliver(ramOrder);
    const ramReview = await review(ram.token, ramOrder, { storeRating: 4 });
    expect(ramReview.status, JSON.stringify(ramReview.body)).toBe(201);
    expect(ramReview.body).toMatchObject({
      riderRating: null,
      comment: null,
      storeRatingAvg: '4.50',
      storeRatingCount: 2,
      riderRatingAvg: '4.00',
      riderRatingCount: 1,
    });
    expect(await storeRating()).toEqual({ avg: '4.50', count: 2 });
    expect(await riderRating()).toEqual({ avg: '4.00', count: 1 });

    // My reviews: own rows only, newest first.
    const mine = await call('get', `${BASE}/me/reviews`, asha.token);
    expect(mine.status).toBe(200);
    expect((mine.body.items as ReviewBody[]).map((item) => item.id)).toEqual([body.id]);

    // Public list: anonymous, masked, paginated exact-once, and
    // no identifier or rider rating anywhere in the payload.
    const page1 = await call('get', `${BASE}/stores/${ids.main}/reviews?limit=1`);
    expect(page1.status, JSON.stringify(page1.body)).toBe(200);
    expect(page1.headers['cache-control']).toContain('public');
    expect(page1.body.items).toHaveLength(1);
    expect(page1.body.items[0]).toMatchObject({
      storeRating: 4,
      customerDisplayName: 'Ram T.',
    });
    expect(page1.body.nextCursor).not.toBeNull();
    const page2 = await call(
      'get',
      `${BASE}/stores/${ids.main}/reviews?limit=1&cursor=${encodeURIComponent(page1.body.nextCursor)}`,
    );
    expect(page2.status).toBe(200);
    expect(page2.body.items).toHaveLength(1);
    expect(page2.body.items[0]).toMatchObject({
      storeRating: 5,
      comment: 'Fresh tomatoes, fast rider',
      customerDisplayName: 'Asha S.',
    });
    expect(page2.body.nextCursor).toBeNull();
    const publicJson = JSON.stringify([page1.body, page2.body]);
    expect(publicJson).not.toContain(asha.phone);
    expect(publicJson).not.toContain(ram.phone);
    expect(publicJson).not.toContain(asha.id);
    expect(publicJson).not.toContain('riderRating');
    expect(publicJson).not.toContain('Sharma');
    for (const item of [...page1.body.items, ...page2.body.items]) {
      expect(Object.keys(item).sort()).toEqual([
        'comment',
        'createdAt',
        'customerDisplayName',
        'id',
        'storeRating',
      ]);
    }
  });

  it('undelivered, foreign, missing and malformed orders refuse correctly', async () => {
    const customer = await makeCustomer('Sita Karki');
    const pending = await placeCod(customer);

    const undelivered = await review(customer.token, pending, { storeRating: 5 });
    expect(undelivered.status, JSON.stringify(undelivered.body)).toBe(409);
    expect(undelivered.body.code).toBe('INVALID_ORDER_STATE');
    expect(undelivered.body.params).toMatchObject({ status: 'pending' });

    const stranger = await makeCustomer('Hari Prasad');
    expect((await review(stranger.token, pending, { storeRating: 5 })).status).toBe(404);
    expect((await review(customer.token, randomUUID(), { storeRating: 5 })).status).toBe(404);
    expect((await review(customer.token, 'not-a-uuid', { storeRating: 5 })).status).toBe(404);

    // Validation: bounds, fractional, over-long comment, missing rating.
    for (const bad of [
      { storeRating: 0 },
      { storeRating: 6 },
      { storeRating: 4.5 },
      { storeRating: 5, riderRating: 0 },
      { storeRating: 5, comment: 'x'.repeat(1001) },
      {},
    ]) {
      const res = await review(customer.token, pending, bad);
      expect(res.status, JSON.stringify(bad)).toBe(422);
      expect(res.body.code).toBe('VALIDATION_ERROR');
    }

    // Roles: anonymous 401, rider 403.
    const anon = await call('post', `${BASE}/me/orders/${pending}/review`).send({ storeRating: 5 });
    expect(anon.status).toBe(401);
    expect((await review(riderToken, pending, { storeRating: 5 })).status).toBe(403);
    expect((await call('get', `${BASE}/me/reviews`)).status).toBe(401);

    // Cookie-authenticated create needs the CSRF header.
    await deliver(pending);
    const cookieOnly = await request(app.getHttpServer())
      .post(`${BASE}/me/orders/${pending}/review`)
      .set('X-Forwarded-For', nextIp())
      .set('Cookie', `et_at=${customer.token}`)
      .send({ storeRating: 5 });
    expect(cookieOnly.status).toBe(403);
    expect(cookieOnly.body.code).toBe('CSRF_INVALID');
    const withCsrf = await request(app.getHttpServer())
      .post(`${BASE}/me/orders/${pending}/review`)
      .set('X-Forwarded-For', nextIp())
      .set('Cookie', `et_at=${customer.token}; et_csrf=csrf-value-123`)
      .set('X-CSRF-Token', 'csrf-value-123')
      .send({ storeRating: 5 });
    expect(withCsrf.status, JSON.stringify(withCsrf.body)).toBe(201);
  });

  it('non-public stores answer the discovery 404 on the public list', async () => {
    const pendingStores = await helper.query<{ id: string }>(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text,
                           location, status, is_open, min_order_amount)
       VALUES ($1, $2, 'x', $3, $4, 'x',
               ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography,
               'pending', false, 0)
       RETURNING id`,
      [ids.owner, `Pending ${token}`, `${token}-pending`, uniquePhone()],
    );
    expect((await call('get', `${BASE}/stores/${pendingStores[0].id}/reviews`)).status).toBe(404);
    expect((await call('get', `${BASE}/stores/${randomUUID()}/reviews`)).status).toBe(404);
    expect((await call('get', `${BASE}/stores/not-a-uuid/reviews`)).status).toBe(404);
    const badCursor = await call('get', `${BASE}/stores/${ids.main}/reviews?cursor=garbage`);
    expect(badCursor.status).toBe(422);
  });
});
