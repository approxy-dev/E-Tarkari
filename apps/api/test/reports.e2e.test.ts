import 'reflect-metadata';
import { randomBytes, randomUUID } from 'node:crypto';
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
import { API_GLOBAL_PREFIX, GLOBAL_PREFIX_EXEMPT_ROUTES } from '../src/http/routing.js';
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
 * T7.08 acceptance: the admin overview, store sales and admin
 * riders reports reconcile with seeded delivered orders to the
 * paisa, on an isolated historical Kathmandu day (the shared
 * test database holds other suites' rows, so the range is a
 * random day in 1940–1967 that only this suite seeds; the
 * payments-report pattern, a different epoch so the two suites
 * cannot collide).
 *
 * The seeded day, all COD:
 *   - store A (10% commission, 50 fee): order 1 delivered
 *     (2 kg tomato @100 + 1 kg potato @40 = 240 gross, 290
 *     total), one cancelled, one rejected, one pending;
 *   - store B (20% commission, 30 fee): order 2 delivered
 *     (1 kg @100 = 100 gross, 130 total);
 *   - the day before: store A order 6 delivered (100 gross) —
 *     outside the overview day, inside the 3-day sales range,
 *     and its COD cash still counts in the rider's *current*
 *     outstanding;
 *   - a 25.00 refund processed on the day (a pending one and a
 *     processed one the day before must not count);
 *   - registrations backdated to the day: 2 customers, store
 *     A's owner, one plain staff, the rider account + profile,
 *     store A itself.
 * The rider keeps 80% of the delivery fee, so rider fees are
 * 40 + 24 and delivery margin is 10 + 6.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const CODE = '123456';
const HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';

interface OverviewBody {
  from: string;
  to: string;
  timezone: string;
  ordersByStatus: Array<{ status: string; count: number }>;
  totalOrders: number;
  cancellationRatePct: string;
  deliveredOrders: number;
  gmv: string;
  averageOrderValue: string;
  commissionEarned: string;
  deliveryMargin: string;
  refundsProcessed: { count: number; amount: string };
  newUsersByRole: Array<{ role: string; count: number }>;
  newUsersTotal: number;
  newStores: number;
  newRiders: number;
}

interface SalesBody {
  storeId: string;
  daily: Array<{
    date: string;
    ordersPlaced: number;
    deliveredOrders: number;
    revenue: string;
  }>;
  totals: { ordersPlaced: number; deliveredOrders: number; revenue: string };
  topProducts: Array<{
    variantId: string;
    productNameEn: string;
    orders: number;
    quantity: string;
    revenue: string;
  }>;
}

interface RidersBody {
  summary: {
    deliveries: number;
    earnings: string;
    activeRiders: number;
    codOutstanding: string;
    ridersWithCodOutstanding: number;
  };
  riders: Array<{
    riderId: string;
    deliveries: number;
    earnings: string;
    codOutstanding: string;
  }>;
  ridersTotal: number;
  truncated: boolean;
}

describeDb('reports (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let owner: pg.Pool;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;

  const token = `rep${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  // 04:15 UTC is mid-morning in Kathmandu under the pre-1986
  // +5:30 offset, so seeded rows fall inside the day.
  const dayOffset = Math.floor(Math.random() * 10_000);
  const reportDay = new Date(Date.UTC(1940, 0, 1 + dayOffset)).toISOString().slice(0, 10);
  const dayBefore = new Date(Date.parse(`${reportDay}T00:00:00.000Z`) - 86_400_000)
    .toISOString()
    .slice(0, 10);
  const dayAfter = new Date(Date.parse(`${reportDay}T00:00:00.000Z`) + 86_400_000)
    .toISOString()
    .slice(0, 10);
  const inRange = `${reportDay}T04:15:00.000Z`;
  const beforeRange = new Date(Date.parse(inRange) - 86_400_000).toISOString();

  let adminToken = '';
  let ownerAToken = '';
  let ownerBToken = '';
  let staffToken = '';
  let managerToken = '';
  let customerToken = '';
  let riderToken = '';
  let storeA = '';
  let storeB = '';
  let riderId = '';
  let tomatoVariant = '';
  let potatoVariant = '';

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.116.${(ipCounter % 250) + 1}`;
  }

  function call(path: string, auth?: string) {
    const req = request(app.getHttpServer()).get(path).set('X-Forwarded-For', nextIp());
    if (auth) req.set('Authorization', `Bearer ${auth}`);
    return req;
  }

  async function makeUser(role: string): Promise<{ id: string; token: string }> {
    const id = await insertUser(helper, { role, phone: uniquePhone() });
    createdUsers.push(id);
    const signed = await tokens.sign({
      userId: id,
      role: role as never,
      sessionId: randomUUID(),
    });
    return { id, token: signed.token };
  }

  async function makeStore(
    ownerId: string,
    label: string,
    commissionRate: number,
    fee: number,
  ): Promise<string> {
    const stores = await helper.query<{ id: string }>(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text,
                           location, status, is_open, min_order_amount,
                           max_delivery_distance_m, commission_rate)
       VALUES ($1, $2, 'तरकारी पसल', $3, $4, 'Main Road, Kathmandu',
               ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography,
               'approved', true, 0, 5000, $5)
       RETURNING id`,
      [
        ownerId,
        `Report Store ${label} ${token}`,
        `${token}-${label}`,
        uniquePhone(),
        commissionRate,
      ],
    );
    await helper.query(
      `INSERT INTO delivery_fee_tiers (store_id, up_to_distance_m, fee) VALUES ($1, 6000, $2)`,
      [stores[0].id, fee],
    );
    return stores[0].id;
  }

  async function makeVariant(storeId: string, name: string, price: number): Promise<string> {
    const products = await helper.query<{ id: string }>(
      `INSERT INTO products (store_id, name_en, name_ne, base_unit, is_active)
       VALUES ($1, $2, 'तरकारी', 'kg', true) RETURNING id`,
      [storeId, `${name} ${token}`],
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
    return variants[0].id;
  }

  /** A COD order with the given variant quantities, still pending. */
  async function seedOrder(
    storeId: string,
    customerId: string,
    items: Array<[string, number]>,
  ): Promise<string> {
    return helper.tx(customerId, async (client) => {
      const orders = await client.query<{ id: string }>(
        `INSERT INTO orders (store_id, customer_id, recipient_name, recipient_phone,
                             delivery_address_text, delivery_location, payment_method,
                             payment_status)
         VALUES ($1, $2, 'Test User', $3, 'Main Road, Kathmandu',
                 ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography,
                 'cod', 'pending')
         RETURNING id`,
        [storeId, customerId, uniquePhone()],
      );
      for (const [variantId, quantity] of items) {
        await client.query(
          'INSERT INTO order_items (order_id, variant_id, quantity) VALUES ($1, $2, $3)',
          [orders.rows[0].id, variantId, quantity],
        );
      }
      return orders.rows[0].id;
    });
  }

  /** Walks a pending order to delivered; the DB snapshots the money. */
  async function deliver(orderId: string): Promise<void> {
    await helper.query('UPDATE order_items SET quantity_fulfilled = quantity WHERE order_id = $1', [
      orderId,
    ]);
    for (const status of ['accepted', 'preparing', 'ready_for_pickup']) {
      await helper.query('UPDATE orders SET status = $2::order_status WHERE id = $1', [
        orderId,
        status,
      ]);
    }
    await helper.query(`UPDATE orders SET status = 'rider_assigned', rider_id = $2 WHERE id = $1`, [
      orderId,
      riderId,
    ]);
    await helper.query(`UPDATE orders SET status = 'picked_up' WHERE id = $1`, [orderId]);
    await helper.query(`UPDATE orders SET status = 'delivered' WHERE id = $1`, [orderId]);
  }

  beforeAll(async () => {
    helper = openTestDb();
    owner = new pg.Pool({ connectionString: testOwnerDatabaseUrl, max: 1 });
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-reports-e2e-'));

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

    const admin = await makeUser('admin');
    const ownerA = await makeUser('store_owner');
    const ownerB = await makeUser('store_owner');
    const staff = await makeUser('store_staff');
    const manager = await makeUser('store_staff');
    const customer1 = await makeUser('customer');
    const customer2 = await makeUser('customer');
    const riderUser = await makeUser('rider');
    adminToken = admin.token;
    ownerAToken = ownerA.token;
    ownerBToken = ownerB.token;
    staffToken = staff.token;
    managerToken = manager.token;
    customerToken = customer1.token;
    riderToken = riderUser.token;

    storeA = await makeStore(ownerA.id, 'a', 10, 50);
    storeB = await makeStore(ownerB.id, 'b', 20, 30);
    await helper.query(
      `INSERT INTO store_staff (store_id, user_id, role) VALUES ($1, $2, 'staff'), ($1, $3, 'manager')`,
      [storeA, staff.id, manager.id],
    );
    tomatoVariant = await makeVariant(storeA, 'Tomato', 100);
    potatoVariant = await makeVariant(storeA, 'Potato', 40);
    const tomatoBVariant = await makeVariant(storeB, 'Tomato', 100);

    const riders = await helper.query<{ id: string }>(
      `INSERT INTO riders (user_id, address_text, home_location,
                           citizenship_no_enc, citizenship_no_hash,
                           license_no_enc, license_no_hash, license_expiry,
                           vehicle_type, vehicle_number, kyc_status, status,
                           rider_commission_rate, per_delivery_bonus)
       VALUES ($1, 'Kathmandu', ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography,
               $2, $3, $4, $5, '2030-01-15', 'motorcycle', $6, 'approved',
               'offline', 80, 0)
       RETURNING id`,
      [
        riderUser.id,
        randomBytes(16),
        randomBytes(32),
        randomBytes(16),
        randomBytes(32),
        `REP${token.slice(3, 11).toUpperCase()}`,
      ],
    );
    riderId = riders[0].id;

    // --- the seeded orders -------------------------------------------
    const order1 = await seedOrder(storeA, customer1.id, [
      [tomatoVariant, 2],
      [potatoVariant, 1],
    ]);
    await deliver(order1);
    const order2 = await seedOrder(storeB, customer2.id, [[tomatoBVariant, 1]]);
    await deliver(order2);
    const cancelled = await seedOrder(storeA, customer1.id, [[tomatoVariant, 1]]);
    await helper.query(
      `UPDATE orders SET status = 'cancelled', cancellation_reason = 'changed mind'
        WHERE id = $1`,
      [cancelled],
    );
    const rejected = await seedOrder(storeA, customer1.id, [[tomatoVariant, 1]]);
    await helper.query(
      `UPDATE orders SET status = 'rejected', cancellation_reason = 'out of stock'
        WHERE id = $1`,
      [rejected],
    );
    const pending = await seedOrder(storeA, customer1.id, [[potatoVariant, 1]]);
    const order6 = await seedOrder(storeA, customer1.id, [[tomatoVariant, 1]]);
    await deliver(order6);

    // --- refunds: one processed on the day counts ---------------------
    // `created_at` is immutable (0008 guard), so it is seeded at
    // insert; `processed_at` rides the pending -> processed update.
    const refundDay = await helper.query<{ id: string }>(
      `INSERT INTO refunds (order_id, amount, reason, created_at)
       VALUES ($1, 25, 'weight adjustment', $2::timestamptz) RETURNING id`,
      [order1, inRange],
    );
    await helper.query(
      `UPDATE refunds SET status = 'processed', processed_by = $2,
              processed_at = $3::timestamptz WHERE id = $1`,
      [refundDay[0].id, admin.id, inRange],
    );
    await helper.query(
      `INSERT INTO refunds (order_id, amount, reason, created_at)
       VALUES ($1, 10, 'weight adjustment', $2::timestamptz)`,
      [order2, inRange],
    );
    const refundBefore = await helper.query<{ id: string }>(
      `INSERT INTO refunds (order_id, amount, reason, created_at)
       VALUES ($1, 5, 'weight adjustment', $2::timestamptz) RETURNING id`,
      [order6, beforeRange],
    );
    await helper.query(
      `UPDATE refunds SET status = 'processed', processed_by = $2,
              processed_at = $3::timestamptz WHERE id = $1`,
      [refundBefore[0].id, admin.id, beforeRange],
    );

    // --- backdate the fixture onto the isolated day (owner role) ------
    await owner.query(
      `UPDATE orders SET placed_at = $2::timestamptz, created_at = $2::timestamptz,
              delivered_at = CASE WHEN status = 'delivered' THEN $2::timestamptz END,
              cancelled_at = CASE WHEN status IN ('cancelled', 'rejected')
                                  THEN $2::timestamptz END
        WHERE id = ANY($1::uuid[])`,
      [[order1, order2, cancelled, rejected, pending], inRange],
    );
    await owner.query(
      `UPDATE orders SET placed_at = $2::timestamptz, created_at = $2::timestamptz,
              delivered_at = $2::timestamptz
        WHERE id = $1`,
      [order6, beforeRange],
    );
    await owner.query(`UPDATE users SET created_at = $2::timestamptz WHERE id = ANY($1::uuid[])`, [
      [ownerA.id, staff.id, customer1.id, customer2.id, riderUser.id],
      inRange,
    ]);
    await owner.query(`UPDATE stores SET created_at = $2::timestamptz WHERE id = $1`, [
      storeA,
      inRange,
    ]);
    await owner.query(`UPDATE riders SET created_at = $2::timestamptz WHERE id = $1`, [
      riderId,
      inRange,
    ]);
  });

  afterAll(async () => {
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

  it('overview reconciles the seeded day to the paisa', async () => {
    const res = await call(
      `${BASE}/admin/reports/overview?from=${reportDay}&to=${reportDay}`,
      adminToken,
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const body = res.body as OverviewBody;
    expect(body.from).toBe(reportDay);
    expect(body.to).toBe(reportDay);
    expect(body.timezone).toBe('Asia/Kathmandu');
    expect(body.ordersByStatus).toEqual([
      { status: 'pending', count: 1 },
      { status: 'accepted', count: 0 },
      { status: 'rejected', count: 1 },
      { status: 'preparing', count: 0 },
      { status: 'ready_for_pickup', count: 0 },
      { status: 'rider_assigned', count: 0 },
      { status: 'picked_up', count: 0 },
      { status: 'delivered', count: 2 },
      { status: 'cancelled', count: 1 },
    ]);
    expect(body.totalOrders).toBe(5);
    expect(body.cancellationRatePct).toBe('40.00');
    expect(body.deliveredOrders).toBe(2);
    // GMV is settlement gross: 240 + 100, delivery fees excluded.
    expect(body.gmv).toBe('340.00');
    expect(body.averageOrderValue).toBe('170.00');
    expect(body.commissionEarned).toBe('44.00'); // 24 + 20
    expect(body.deliveryMargin).toBe('16.00'); // (50-40) + (30-24)
    expect(body.refundsProcessed).toEqual({ count: 1, amount: '25.00' });
    expect(body.newUsersByRole).toEqual([
      { role: 'admin', count: 0 },
      { role: 'store_owner', count: 1 },
      { role: 'store_staff', count: 1 },
      { role: 'customer', count: 2 },
      { role: 'rider', count: 1 },
    ]);
    expect(body.newUsersTotal).toBe(5);
    expect(body.newStores).toBe(1);
    expect(body.newRiders).toBe(1);
  });

  it('store sales zero-fills days and totals the range', async () => {
    const res = await call(
      `${BASE}/stores/${storeA}/reports/sales?from=${dayBefore}&to=${dayAfter}`,
      staffToken,
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const body = res.body as SalesBody;
    expect(body.storeId).toBe(storeA);
    expect(body.daily).toEqual([
      { date: dayBefore, ordersPlaced: 1, deliveredOrders: 1, revenue: '100.00' },
      { date: reportDay, ordersPlaced: 4, deliveredOrders: 1, revenue: '240.00' },
      { date: dayAfter, ordersPlaced: 0, deliveredOrders: 0, revenue: '0.00' },
    ]);
    expect(body.totals).toEqual({ ordersPlaced: 5, deliveredOrders: 2, revenue: '340.00' });
    expect(body.topProducts).toHaveLength(2);
    expect(body.topProducts[0]).toMatchObject({
      variantId: tomatoVariant,
      orders: 2,
      quantity: '3.000',
      revenue: '300.00',
    });
    expect(body.topProducts[1]).toMatchObject({
      variantId: potatoVariant,
      orders: 1,
      quantity: '1.000',
      revenue: '40.00',
    });
  });

  it('riders report: range deliveries/earnings, current COD outstanding', async () => {
    const res = await call(
      `${BASE}/admin/reports/riders?from=${reportDay}&to=${reportDay}`,
      adminToken,
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const body = res.body as RidersBody;
    expect(body.summary.deliveries).toBe(2);
    expect(body.summary.earnings).toBe('64.00'); // 40 + 24
    expect(body.summary.activeRiders).toBe(1);
    // Current COD held across every rider: at least our rider's.
    expect(Number(body.summary.codOutstanding)).toBeGreaterThanOrEqual(570);
    const row = body.riders.find((rider) => rider.riderId === riderId);
    expect(row).toEqual({
      riderId,
      deliveries: 2,
      earnings: '64.00',
      // 290 + 130 on the day, plus 150 from the day before: COD
      // outstanding is current, not range-bound.
      codOutstanding: '570.00',
    });
  });

  it('access: admin-only overview/riders, staff sales, cross-store 404', async () => {
    const overview = `${BASE}/admin/reports/overview?from=${reportDay}&to=${reportDay}`;
    expect((await call(overview)).status).toBe(401);
    expect((await call(overview, customerToken)).status).toBe(403);
    expect((await call(overview, ownerAToken)).status).toBe(403);
    expect((await call(`${BASE}/admin/reports/riders`, customerToken)).status).toBe(403);
    expect((await call(`${BASE}/admin/reports/riders`, riderToken)).status).toBe(403);

    const sales = `${BASE}/stores/${storeA}/reports/sales?from=${reportDay}&to=${reportDay}`;
    expect((await call(sales)).status).toBe(401);
    expect((await call(sales, staffToken)).status).toBe(200); // plain staff allowed
    expect((await call(sales, managerToken)).status).toBe(200);
    expect((await call(sales, ownerAToken)).status).toBe(200);
    expect((await call(sales, adminToken)).status).toBe(200);
    expect((await call(sales, ownerBToken)).status).toBe(404); // cross-store
    expect((await call(sales, customerToken)).status).toBe(403);
    expect((await call(sales, riderToken)).status).toBe(403);

    const dummy = '00000000-0000-4000-8000-000000000001';
    expect((await call(`${BASE}/stores/${dummy}/reports/sales`, adminToken)).status).toBe(404);
    expect((await call(`${BASE}/stores/${dummy}/reports/sales`, ownerAToken)).status).toBe(404);
    expect((await call(`${BASE}/stores/${storeB}/reports/sales`, staffToken)).status).toBe(404);
  });

  it('range validation: inverted, over-long, malformed, unknown, lone future', async () => {
    const invalid = [
      `${BASE}/admin/reports/overview?from=${dayAfter}&to=${reportDay}`,
      `${BASE}/admin/reports/overview?from=2024-01-01&to=2025-01-01`,
      `${BASE}/admin/reports/overview?from=14-12-2026`,
      `${BASE}/admin/reports/overview?from=2026-02-30&to=2026-03-01`,
      `${BASE}/admin/reports/overview?storeId=${storeA}`,
      `${BASE}/admin/reports/overview?from=2999-01-01`,
      `${BASE}/admin/reports/riders?to=not-a-date`,
      `${BASE}/stores/${storeA}/reports/sales?from=${dayAfter}&to=${reportDay}`,
    ];
    for (const path of invalid) {
      const auth = path.includes('/stores/') ? staffToken : adminToken;
      const res = await call(path, auth);
      expect(res.status, `${path} -> ${JSON.stringify(res.body)}`).toBe(422);
      expect(res.body.code).toBe('VALIDATION_ERROR');
    }
    // The bare route resolves the default 30-day range.
    const bare = await call(`${BASE}/admin/reports/overview`, adminToken);
    expect(bare.status, JSON.stringify(bare.body)).toBe(200);
  });
});
