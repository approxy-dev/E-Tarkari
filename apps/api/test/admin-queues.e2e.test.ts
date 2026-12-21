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
 * T7.04 acceptance over real HTTP against real PostgreSQL:
 *
 *   - seed exactly one waiting item per queue (ten queues,
 *     the refund aged past the 48h stale horizon) and the
 *     summary counts each increment by exactly one over the
 *     baseline read taken immediately before seeding, with a
 *     sane `oldestAt` (present, not after the seeded item);
 *   - each count's underlying list, under its queue filter,
 *     contains the seeded item (scoped filters where the list
 *     has them) and its oldest-first head agrees with the
 *     summary's `oldestAt`;
 *   - the T7.04 filter harmonisation: offers `status` alias +
 *     `order=oldest`, the global admin returns list;
 *   - approving the pending store decrements `stores` by one;
 *   - non-admin 403 on both new routes, anonymous 401.
 *
 * Global counts are shared state: the serial e2e gate is where
 * exact deltas are authoritative (the admin-settings precedent
 * for global flips); the baseline/after reads bracket the
 * seeding inserts as tightly as possible, and every seeded
 * item is resolved or deleted in `afterAll` so no queue is
 * left holding this run's fixtures. Fixtures are
 * owner-connection SQL where the app role must not fabricate
 * history (the admin-users pattern). Skips cleanly without
 * `etarkari_test`.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const CODE = '123456';

interface QueueBody {
  count: number;
  oldestAt: string | null;
}
interface QueuesBody {
  generatedAt: string;
  queues: {
    stores: QueueBody;
    offers: QueueBody;
    riderKyc: QueueBody;
    refunds: QueueBody & { staleCount: number };
    returns: QueueBody;
    riderPayouts: QueueBody;
    settlements: QueueBody;
    failedDeliveries: QueueBody;
    staleReadyOrders: QueueBody & { thresholdMinutes: number };
    supportIssues: QueueBody;
  };
}

const QUEUE_NAMES = [
  'stores',
  'offers',
  'riderKyc',
  'refunds',
  'returns',
  'riderPayouts',
  'settlements',
  'failedDeliveries',
  'staleReadyOrders',
  'supportIssues',
] as const;

describeDb('admin approval queues (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let ownerPool: pg.Pool;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const phones: string[] = [];
  const savedEnv = { ...process.env };
  const run = randomUUID().slice(0, 8);
  let ipCounter = 0;

  let admin: { id: string; token: string };
  let customer: { id: string; token: string };
  let ownerId: string;
  let storeId: string;
  let variantId: string;
  const seeded: Record<string, string> = {};
  const orderIds: string[] = [];

  function call(method: 'get' | 'post', path: string, token?: string) {
    ipCounter += 1;
    const req = request(app.getHttpServer())
      [method](path)
      .set('X-Forwarded-For', `198.51.105.${(ipCounter % 250) + 1}`);
    if (token) req.set('Authorization', `Bearer ${token}`);
    return req;
  }

  async function makeUser(role: string): Promise<{ id: string; token: string }> {
    const phone = uniquePhone();
    phones.push(phone);
    const id = await insertUser(helper, { role, phone });
    createdUsers.push(id);
    const { token } = await tokens.sign({
      userId: id,
      role: role as 'admin',
      sessionId: randomUUID(),
    });
    return { id, token };
  }

  async function queues(): Promise<QueuesBody> {
    const res = await call('get', `${BASE}/admin/queues`, admin.token);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as QueuesBody;
  }

  /** One order with an item, walked to `walkTo` by SQL. */
  async function makeOrder(walkTo: 'pending' | 'ready' | 'picked_up', riderId?: string) {
    const client = await ownerPool.connect();
    let orderId: string;
    try {
      await client.query('BEGIN');
      const order = await client.query<{ id: string }>(
        `INSERT INTO orders (store_id, customer_id, status,
                             recipient_name, recipient_phone, delivery_address_text,
                             delivery_location)
         VALUES ($1, $2, 'pending', 'Queue Fixture', '+9779812345678', 'Snapshot Address',
                 ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography)
         RETURNING id`,
        [storeId, customer.id],
      );
      orderId = order.rows[0]?.id as string;
      await client.query(
        'INSERT INTO order_items (order_id, variant_id, quantity) VALUES ($1, $2, 1)',
        [orderId, variantId],
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
    orderIds.push(orderId);
    if (walkTo === 'pending') return orderId;
    for (const step of ['accepted', 'preparing']) {
      await ownerPool.query('UPDATE orders SET status = $2 WHERE id = $1', [orderId, step]);
    }
    await ownerPool.query(
      'UPDATE order_items SET quantity_fulfilled = quantity WHERE order_id = $1',
      [orderId],
    );
    await ownerPool.query("UPDATE orders SET status = 'ready_for_pickup' WHERE id = $1", [orderId]);
    if (walkTo === 'ready') return orderId;
    await ownerPool.query(
      "UPDATE orders SET rider_id = $2, status = 'rider_assigned' WHERE id = $1",
      [orderId, riderId],
    );
    await ownerPool.query("UPDATE orders SET status = 'picked_up' WHERE id = $1", [orderId]);
    return orderId;
  }

  async function makeRider(userId: string, kycStatus: 'pending' | 'approved'): Promise<string> {
    const suffix = randomUUID().slice(0, 8);
    const rider = await ownerPool.query<{ id: string }>(
      `INSERT INTO riders (user_id, address_text, home_location,
                           citizenship_no_enc, citizenship_no_hash,
                           license_no_enc, license_no_hash, license_expiry,
                           vehicle_type, vehicle_number, kyc_status)
       VALUES ($1, 'Kathmandu', ST_SetSRID(ST_MakePoint(80.59, 28.69), 4326)::geography,
               $2, $3, $4, $5, current_date + 365, 'motorcycle', $6, $7)
       RETURNING id`,
      [
        userId,
        Buffer.from(`enc-${suffix}`),
        Buffer.from(`cit-${suffix}`),
        Buffer.from(`enc2-${suffix}`),
        Buffer.from(`lic-${suffix}`),
        `Q-${suffix}`,
        kycStatus,
      ],
    );
    return rider.rows[0]?.id as string;
  }

  beforeAll(async () => {
    helper = openTestDb();
    ownerPool = new pg.Pool({ connectionString: testOwnerDatabaseUrl, max: 1 });
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-queues-e2e-'));

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = CODE;
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-at-least-32-bytes-long-value';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-at-least-32-bytes-long-value';
    process.env.HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 11).toString('base64');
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

    admin = await makeUser('admin');
    customer = await makeUser('customer');
    const owner = await makeUser('store_owner');
    ownerId = owner.id;

    // The approved fixture store orders/offers/settlements hang off.
    const store = await ownerPool.query<{ id: string }>(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text,
                           location, status, is_open)
       VALUES ($1, $2, $2, $3, '+9779800000003', 'Main Road',
               ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography,
               'approved', true)
       RETURNING id`,
      [ownerId, `Queues Store ${run}`, `queues-store-${run}`],
    );
    storeId = store.rows[0]?.id as string;
    await ownerPool.query(
      'INSERT INTO delivery_fee_tiers (store_id, up_to_distance_m, fee) VALUES ($1, 5000, 0)',
      [storeId],
    );
    const product = await ownerPool.query<{ id: string }>(
      `INSERT INTO products (store_id, name_en, name_ne, base_unit, is_active)
       VALUES ($1, $2, 'तरकारी', 'kg', true) RETURNING id`,
      [storeId, `Queues Tomato ${run}`],
    );
    const variant = await ownerPool.query<{ id: string }>(
      `INSERT INTO product_variants (product_id, name_en, name_ne, unit, base_qty, price)
       VALUES ($1, 'Per kg', 'Per kg', 'kg', 1, 100) RETURNING id`,
      [product.rows[0]?.id],
    );
    variantId = variant.rows[0]?.id as string;
    await ownerPool.query(
      `INSERT INTO inventory_movements (product_id, reason, qty_change)
       VALUES ($1, 'restock', 100)`,
      [product.rows[0]?.id],
    );
  });

  afterAll(async () => {
    // Resolve/delete every seeded queue item: no queue keeps
    // this run's fixtures for the next suite.
    const cleanup: Array<[string, unknown[]]> = [
      [`UPDATE stores SET is_open = false WHERE id = $1`, [storeId]],
      [`DELETE FROM offers WHERE id = $1`, [seeded.offer]],
      [`UPDATE riders SET kyc_status = 'expired' WHERE id = $1`, [seeded.riderKyc]],
      [
        `UPDATE refunds SET status = 'failed', processed_by = $2, processed_at = now()
          WHERE id = $1 AND status = 'pending'`,
        [seeded.refund, admin.id],
      ],
      [
        `UPDATE return_requests
            SET status = 'rejected', reviewed_by = $2, reviewed_at = now(),
                review_note = 'queue fixture cleanup'
          WHERE id = $1 AND status = 'requested'`,
        [seeded.return, admin.id],
      ],
      [`DELETE FROM rider_payouts WHERE id = $1`, [seeded.payout]],
      [`DELETE FROM rider_earnings WHERE id = $1`, [seeded.earning]],
      [`DELETE FROM store_payouts WHERE id = $1`, [seeded.settlement]],
      [
        `UPDATE orders SET status = 'cancelled', cancellation_reason = 'queue_fixture_cleanup'
          WHERE id = ANY($1::uuid[])
            AND status IN ('pending', 'ready_for_pickup', 'picked_up')`,
        [orderIds],
      ],
    ];
    for (const [sql, params] of cleanup) {
      if (params.some((param) => param === undefined)) continue;
      await ownerPool.query(sql, params).catch(() => undefined);
    }
    await app?.close();
    for (const phone of phones) {
      await helper.query('DELETE FROM otp_codes WHERE phone = $1', [phone]).catch(() => undefined);
    }
    await releaseUsers(helper, createdUsers);
    await ownerPool.end();
    await helper.close();
    await rm(storageDir, { recursive: true, force: true });
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) delete process.env[key];
    }
    Object.assign(process.env, savedEnv);
  });

  it('counts one seeded item per queue, exactly, with sane oldest waits', async () => {
    const baseline = await queues();
    const seededAt = Date.now();

    // stores: a pending application.
    const pendingStore = await ownerPool.query<{ id: string }>(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text, location)
       VALUES ($1, $2, $2, $3, '+9779800000004', 'Side Road',
               ST_SetSRID(ST_MakePoint(80.59, 28.688), 4326)::geography)
       RETURNING id`,
      [ownerId, `Queues Pending ${run}`, `queues-pending-${run}`],
    );
    seeded.store = pendingStore.rows[0]?.id as string;

    // offers: pending approval on the fixture store. Inert for
    // shoppers (pending never applies), so parallel suites'
    // totals cannot move.
    const offer = await ownerPool.query<{ id: string }>(
      `INSERT INTO offers (scope, store_id, created_by, title_en, title_ne,
                           discount_type, discount_value, starts_at, ends_at, approval)
       VALUES ('store', $1, $2, $3, $3, 'percentage', 5,
               now() - interval '1 hour', now() + interval '1 day', 'pending')
       RETURNING id`,
      [storeId, ownerId, `Queues Offer ${run}`],
    );
    seeded.offer = offer.rows[0]?.id as string;

    // riderKyc: a pending rider; a second, approved rider
    // carries the payout and the failed delivery.
    const kycUser = await makeUser('rider');
    seeded.riderKyc = await makeRider(kycUser.id, 'pending');
    const riderUser = await makeUser('rider');
    const riderId = await makeRider(riderUser.id, 'approved');
    seeded.rider = riderId;

    // refunds + returns against one pending order; the refund
    // is aged past the 48h stale horizon.
    const moneyOrder = await makeOrder('pending');
    const refund = await ownerPool.query<{ id: string }>(
      `INSERT INTO refunds (order_id, amount, reason, created_at)
       VALUES ($1, 10, 'queue fixture', now() - interval '49 hours') RETURNING id`,
      [moneyOrder],
    );
    seeded.refund = refund.rows[0]?.id as string;
    const ret = await ownerPool.query<{ id: string }>(
      `INSERT INTO return_requests (order_id, customer_id, reason, resolution)
       VALUES ($1, $2, 'damaged', 'refund') RETURNING id`,
      [moneyOrder, customer.id],
    );
    seeded.return = ret.rows[0]?.id as string;

    // riderPayouts + settlements: the money process queues.
    // The payout guard judges the available balance, so the
    // rider first earns it (approved, unpaid).
    const earning = await ownerPool.query<{ id: string }>(
      `INSERT INTO rider_earnings (rider_id, order_id, base_fee, status)
       VALUES ($1, $2, 100, 'approved') RETURNING id`,
      [riderId, moneyOrder],
    );
    seeded.earning = earning.rows[0]?.id as string;
    const payout = await ownerPool.query<{ id: string }>(
      `INSERT INTO rider_payouts (rider_id, amount, method, status)
       VALUES ($1, 100, 'cash', 'requested') RETURNING id`,
      [riderId],
    );
    seeded.payout = payout.rows[0]?.id as string;
    const settlement = await ownerPool.query<{ id: string }>(
      `INSERT INTO store_payouts (store_id, gross_amount, commission_amount, net_amount, status)
       VALUES ($1, 100, 10, 90, 'pending') RETURNING id`,
      [storeId],
    );
    seeded.settlement = settlement.rows[0]?.id as string;

    // failedDeliveries: picked up, report stamped, unconfirmed.
    const failedOrder = await makeOrder('picked_up', riderId);
    seeded.failedOrder = failedOrder;
    await ownerPool.query(
      `UPDATE orders
          SET delivery_failure_reported_at = now(),
              delivery_failure_reported_by = $2,
              delivery_failure_reason = 'customer unreachable'
        WHERE id = $1`,
      [failedOrder, riderUser.id],
    );

    // staleReadyOrders: ready five hours ago — past every
    // threshold the setting allows (max 240 minutes), no rider.
    const staleOrder = await makeOrder('ready');
    seeded.staleOrder = staleOrder;
    await ownerPool.query(`UPDATE orders SET ready_at = now() - interval '5 hours' WHERE id = $1`, [
      staleOrder,
    ]);

    // supportIssues (T7.09): one report filed today — the audit
    // row is the record the queue counts. Append-only, so it
    // cannot be cleaned up; the queue is today's intake, so it
    // ages out of the count at Kathmandu midnight by itself.
    await ownerPool.query(
      `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, new_data)
       VALUES ($1, 'order.report_issue', 'support', $2, $3::jsonb)`,
      [
        customer.id,
        moneyOrder,
        JSON.stringify({ orderId: moneyOrder, category: 'other', description: 'queue fixture' }),
      ],
    );

    const after = await queues();
    expect(Date.parse(after.generatedAt)).toBeGreaterThanOrEqual(Date.parse(baseline.generatedAt));
    for (const name of QUEUE_NAMES) {
      expect(after.queues[name].count, name).toBe(baseline.queues[name].count + 1);
      const oldestAt = after.queues[name].oldestAt;
      expect(oldestAt, name).not.toBeNull();
      // The oldest wait cannot start after our item queued
      // (the refund/stale items queued in the past, the rest
      // just now) — a future oldestAt would be nonsense.
      expect(Date.parse(oldestAt as string), name).toBeLessThanOrEqual(seededAt + 60_000);
    }
    expect(after.queues.refunds.staleCount).toBe(baseline.queues.refunds.staleCount + 1);
    expect(after.queues.staleReadyOrders.thresholdMinutes).toBeGreaterThanOrEqual(5);
    expect(after.queues.staleReadyOrders.thresholdMinutes).toBeLessThanOrEqual(240);
    // No PII or ids ride along: the shape is counts/times only.
    expect(JSON.stringify(after)).not.toContain(seeded.store);
    expect(JSON.stringify(after)).not.toContain(customer.id);
  });

  it('agrees with the underlying lists under their queue filters', async () => {
    const summary = await queues();

    // Scoped lists: the seeded item is the scoped queue.
    const offers = await call(
      'get',
      `${BASE}/admin/offers?status=pending&storeId=${storeId}&order=oldest`,
      admin.token,
    );
    expect(offers.status, JSON.stringify(offers.body)).toBe(200);
    expect(offers.body.items.map((item: { id: string }) => item.id)).toContain(seeded.offer);

    const returns = await call(
      'get',
      `${BASE}/admin/returns?status=requested&storeId=${storeId}`,
      admin.token,
    );
    expect(returns.status, JSON.stringify(returns.body)).toBe(200);
    expect(returns.body.items.map((item: { id: string }) => item.id)).toContain(seeded.return);

    const payouts = await call(
      'get',
      `${BASE}/admin/rider-payouts?status=requested&riderId=${seeded.rider}`,
      admin.token,
    );
    expect(payouts.status).toBe(200);
    expect(payouts.body.items.map((item: { id: string }) => item.id)).toContain(seeded.payout);

    const settlements = await call(
      'get',
      `${BASE}/admin/settlements?status=pending&storeId=${storeId}`,
      admin.token,
    );
    expect(settlements.status).toBe(200);
    expect(settlements.body.items.map((item: { id: string }) => item.id)).toContain(
      seeded.settlement,
    );

    // Unscoped oldest-first lists: the head's queue-entry
    // instant is the summary's oldestAt for that queue.
    const heads: Array<[string, string, string | null]> = [
      ['stores', `${BASE}/admin/stores?status=pending&limit=1`, summary.queues.stores.oldestAt],
      [
        'offers',
        `${BASE}/admin/offers?approval=pending&order=oldest&limit=1`,
        summary.queues.offers.oldestAt,
      ],
      [
        'riderKyc',
        `${BASE}/admin/riders?kycStatus=pending&limit=1`,
        summary.queues.riderKyc.oldestAt,
      ],
      ['refunds', `${BASE}/admin/refunds?status=pending&limit=1`, summary.queues.refunds.oldestAt],
      [
        'returns',
        `${BASE}/admin/returns?status=requested&limit=1`,
        summary.queues.returns.oldestAt,
      ],
    ];
    for (const [name, path, oldestAt] of heads) {
      const res = await call('get', path, admin.token);
      expect(res.status, name).toBe(200);
      expect(res.body.items.length, name).toBeGreaterThan(0);
      expect(res.body.items[0].createdAt, name).toBe(oldestAt);
    }
    const payoutHead = await call(
      'get',
      `${BASE}/admin/rider-payouts?status=requested&limit=1`,
      admin.token,
    );
    expect(payoutHead.body.items[0].requestedAt).toBe(summary.queues.riderPayouts.oldestAt);
    const settlementHead = await call(
      'get',
      `${BASE}/admin/settlements?status=pending&limit=1`,
      admin.token,
    );
    expect(settlementHead.body.items[0].createdAt).toBe(summary.queues.settlements.oldestAt);
  });

  it('refuses a status/approval disagreement on the offers list', async () => {
    const res = await call(
      'get',
      `${BASE}/admin/offers?approval=pending&status=approved`,
      admin.token,
    );
    expect(res.status).toBe(422);
  });

  it('decrements when a queued item is resolved', async () => {
    const before = await queues();
    const approve = await call(
      'post',
      `${BASE}/admin/stores/${seeded.store}/approve`,
      admin.token,
    ).send({});
    expect(approve.status, JSON.stringify(approve.body)).toBe(200);
    const after = await queues();
    expect(after.queues.stores.count).toBe(before.queues.stores.count - 1);
  });

  it('is admin-only on both new routes', async () => {
    for (const path of [`${BASE}/admin/queues`, `${BASE}/admin/returns`]) {
      const asCustomer = await call('get', path, customer.token);
      expect(asCustomer.status, path).toBe(403);
      const anonymous = await call('get', path);
      expect(anonymous.status, path).toBe(401);
    }
  });
});
