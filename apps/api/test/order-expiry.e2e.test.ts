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
import { MaintenanceJobs } from '../src/modules/jobs/maintenance-jobs.js';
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
 * T4.10 acceptance over real HTTP against real PostgreSQL:
 *
 *   - a stale pending order (wallet + coupon) auto-cancels once
 *     with reason `store_timeout`, `cancelled_by` null, history
 *     actor null, audit `order.auto_cancel` actor null, and the
 *     DB effects release stock + coupon and queue the refund;
 *     a second run changes nothing (idempotent);
 *   - a fresh pending order is untouched;
 *   - scheduled orders expire at their scheduled deadline (a
 *     timeout before the scheduled time, capped at a day of
 *     waiting), not 30 minutes after placement;
 *   - the accept race is decided by the row lock: exactly one of
 *     accept / auto-cancel wins, and an accepted order is never
 *     expired afterwards;
 *   - the setting is honoured when tuned and falls back to the
 *     seeded 30 when malformed;
 *   - customer order detail polling: weak ETag, `If-None-Match`
 *     304 with no body, a changed order answers 200 with a new
 *     tag, and a foreign customer's tag is still the 404.
 *
 * Orders are placed through the real placement endpoint and aged
 * by backdating `placed_at`; the job runs through the app's own
 * MaintenanceJobs. Skips cleanly without `etarkari_test`.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';

describeDb('order expiry + detail ETag (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let jobs: MaintenanceJobs;
  let storageDir: string;
  const createdUsers: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;
  let keyCounter = 0;

  const token = `expiry${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  const ids: Record<string, string> = {};
  const auth: Record<string, string> = {};

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.111.${(ipCounter % 250) + 1}`;
  }

  function call(method: 'get' | 'post', path: string, bearer?: string) {
    const req = request(app.getHttpServer())[method](path).set('X-Forwarded-For', nextIp());
    if (bearer) req.set('Authorization', `Bearer ${bearer}`);
    return req;
  }

  async function makeUser(role: string): Promise<{ id: string; token: string }> {
    const id = await insertUser(helper, {
      role: role as 'admin' | 'store_owner' | 'customer',
      phone: uniquePhone(),
    });
    createdUsers.push(id);
    const signed = await tokens.sign({
      userId: id,
      role: role as 'admin' | 'store_owner' | 'customer',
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

  async function placeOk(
    customer: { token: string; addressId: string },
    overrides: Record<string, unknown> = {},
  ): Promise<{ id: string; total: string }> {
    keyCounter += 1;
    const res = await call('post', `${BASE}/me/orders`, customer.token)
      .set('Idempotency-Key', `${token}-key-${keyCounter}`)
      .send({
        storeId: ids.store,
        items: [{ variantId: ids.tomatoKg, quantity: '2' }],
        addressId: customer.addressId,
        paymentMethod: 'cod',
        ...overrides,
      });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as { id: string; total: string };
  }

  async function backdate(orderId: string, minutes: number): Promise<void> {
    await helper.query(
      `UPDATE orders SET placed_at = now() - make_interval(mins => $2) WHERE id = $1`,
      [orderId, minutes],
    );
  }

  async function orderRow(orderId: string) {
    const rows = await helper.query<{
      status: string;
      cancellation_reason: string | null;
      cancelled_by: string | null;
      cancelled_at: Date | null;
    }>('SELECT status, cancellation_reason, cancelled_by, cancelled_at FROM orders WHERE id = $1', [
      orderId,
    ]);
    return rows[0];
  }

  async function reserved(): Promise<number> {
    const rows = await helper.query<{ reserved_qty: string }>(
      'SELECT reserved_qty::text FROM inventory WHERE product_id = $1',
      [ids.tomato],
    );
    return Number(rows[0].reserved_qty);
  }

  async function autoCancelAudits(orderId: string) {
    return helper.query<{ actor_user_id: string | null; data: Record<string, unknown> }>(
      `SELECT actor_user_id, new_data AS data FROM audit_logs
        WHERE entity_type = 'order' AND entity_id = $1 AND action = 'order.auto_cancel'
        ORDER BY id`,
      [orderId],
    );
  }

  async function setTimeoutSetting(value: string): Promise<void> {
    await helper.query(
      `UPDATE platform_settings SET value = $1::jsonb WHERE key = 'order_accept_timeout_minutes'`,
      [value],
    );
  }

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-expiry-e2e-'));

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = '123456';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-at-least-32-bytes-long';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-at-least-32-bytes-long';
    process.env.HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 17).toString('base64');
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
    jobs = app.get(MaintenanceJobs);

    const admin = await makeUser('admin');
    ids.admin = admin.id;
    const owner = await makeUser('store_owner');
    ids.owner = owner.id;
    auth.owner = owner.token;

    const stores = await helper.query<{ id: string }>(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text,
                           location, status, is_open, min_order_amount,
                           max_delivery_distance_m)
       VALUES ($1, $2, 'तरकारी पसल', $3, $4, 'Main Road, Kathmandu',
               ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography,
               'approved', true, 200, 5000)
       RETURNING id`,
      [ids.owner, `Expiry ${token}`, `${token}-store`, uniquePhone()],
    );
    ids.store = stores[0].id;
    await helper.query(
      'INSERT INTO delivery_fee_tiers (store_id, up_to_distance_m, fee) VALUES ($1, 3000, 50)',
      [ids.store],
    );
    const products = await helper.query<{ id: string }>(
      `INSERT INTO products (store_id, name_en, name_ne, base_unit, is_active)
       VALUES ($1, $2, 'तरकारी', 'kg', true) RETURNING id`,
      [ids.store, `Tomato ${token}`],
    );
    ids.tomato = products[0].id;
    await helper.query(
      `INSERT INTO inventory_movements (product_id, reason, qty_change)
       VALUES ($1, 'restock', 1000)`,
      [ids.tomato],
    );
    const variants = await helper.query<{ id: string }>(
      `INSERT INTO product_variants (product_id, name_en, name_ne, unit, base_qty, price,
                                     allow_fractional, qty_step, min_order_qty, is_active)
       VALUES ($1, 'Per kg', 'प्रति केजी', 'kg', 1, 100, true, 0.25, 0.5, true)
       RETURNING id`,
      [ids.tomato],
    );
    ids.tomatoKg = variants[0].id;

    // The seeded default, whatever a previous suite left behind.
    await setTimeoutSetting('30');
  });

  afterAll(async () => {
    await setTimeoutSetting('30').catch(() => undefined);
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

  it('stale pending wallet+coupon order auto-cancels once, releasing everything', async () => {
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
      [ids.store, ids.owner, code],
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
    const reservedBefore = await reserved();
    const order = await placeOk(customer, { paymentMethod: 'wallet', offerCode: code });
    // 200 goods - 60 capped discount + 50 fee.
    expect(order.total).toBe('190.00');
    expect(await reserved()).toBeCloseTo(reservedBefore + 2, 3);

    await backdate(order.id, 31);
    const result = await jobs.expirePendingOrders(Date.now());
    expect(result.rowsAffected).toBeGreaterThanOrEqual(1);
    expect(result.detail).toContain('timeoutMinutes=30');

    const row = await orderRow(order.id);
    expect(row.status).toBe('cancelled');
    expect(row.cancellation_reason).toBe('store_timeout');
    expect(row.cancelled_by).toBeNull();
    expect(row.cancelled_at).not.toBeNull();

    // DB effects: stock back, coupon usage back, refund queued.
    expect(await reserved()).toBeCloseTo(reservedBefore, 3);
    const used = await helper.query<{ used_count: number }>(
      'SELECT used_count FROM offers WHERE id = $1',
      [offerId],
    );
    expect(used[0].used_count).toBe(0);
    const redemptions = await helper.query<{ released_at: Date | null }>(
      'SELECT released_at FROM offer_redemptions WHERE order_id = $1',
      [order.id],
    );
    expect(redemptions[0].released_at).not.toBeNull();
    const refunds = await helper.query<{ amount: string; status: string; reason: string }>(
      'SELECT amount::text, status, reason FROM refunds WHERE order_id = $1',
      [order.id],
    );
    expect(refunds).toEqual([{ amount: '190.00', status: 'pending', reason: 'order cancelled' }]);

    // History actor null; audit actor null, naming the refund.
    const history = await helper.query<{ to_status: string; changed_by: string | null }>(
      `SELECT to_status, changed_by FROM order_status_history
        WHERE order_id = $1 ORDER BY id`,
      [order.id],
    );
    expect(history.map((entry) => entry.to_status)).toEqual(['pending', 'cancelled']);
    expect(history[1].changed_by).toBeNull();
    const audits = await autoCancelAudits(order.id);
    expect(audits).toHaveLength(1);
    expect(audits[0].actor_user_id).toBeNull();
    expect(audits[0].data).toMatchObject({
      reason: 'store_timeout',
      timeoutMinutes: 30,
      paymentMethod: 'wallet',
      total: '190.00',
      queuedRefundAmount: '190.00',
    });

    // Idempotent: a second run cancels nothing of ours again —
    // no second audit, refund or stock movement.
    await jobs.expirePendingOrders(Date.now());
    expect(await autoCancelAudits(order.id)).toHaveLength(1);
    expect(
      await helper.query('SELECT id FROM refunds WHERE order_id = $1', [order.id]),
    ).toHaveLength(1);
    expect(await reserved()).toBeCloseTo(reservedBefore, 3);
    expect((await orderRow(order.id)).status).toBe('cancelled');
  });

  it('fresh pending orders are untouched', async () => {
    const customer = await makeCustomer();
    const order = await placeOk(customer);
    await backdate(order.id, 29);
    await jobs.expirePendingOrders(Date.now());
    expect((await orderRow(order.id)).status).toBe('pending');
    expect(await autoCancelAudits(order.id)).toHaveLength(0);
  });

  it('scheduled orders expire at the scheduled deadline, capped at a day', async () => {
    const customer = await makeCustomer();
    const scheduledFor = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const order = await placeOk(customer, { scheduledFor });
    // 31 minutes after placement an immediate order would be gone;
    // this one's deadline is a timeout before its scheduled time
    // (placed + 90m), so it survives.
    await backdate(order.id, 31);
    await jobs.expirePendingOrders(Date.now());
    expect((await orderRow(order.id)).status).toBe('pending');
    // Past placed + 90m the deadline has crossed. The scheduled
    // time moves with the backdate (29 minutes out, as it would
    // be 91 minutes after placing a two-hours-out order);
    // backdating placed_at alone would stretch the lead instead.
    await backdate(order.id, 91);
    await helper.query(
      `UPDATE orders SET scheduled_for = now() + interval '29 minutes' WHERE id = $1`,
      [order.id],
    );
    await jobs.expirePendingOrders(Date.now());
    const row = await orderRow(order.id);
    expect(row.status).toBe('cancelled');
    expect(row.cancellation_reason).toBe('store_timeout');

    // A far-future schedule does not wait a week for confirmation:
    // the cap is a day from placement.
    const far = await placeOk(customer, {
      scheduledFor: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString(),
    });
    await backdate(far.id, 23 * 60);
    await jobs.expirePendingOrders(Date.now());
    expect((await orderRow(far.id)).status).toBe('pending');
    await backdate(far.id, 25 * 60);
    await jobs.expirePendingOrders(Date.now());
    expect((await orderRow(far.id)).status).toBe('cancelled');
  });

  it('the accept race has exactly one winner; accepted orders never expire', async () => {
    const customer = await makeCustomer();
    const order = await placeOk(customer);
    await backdate(order.id, 31);
    const [accept] = await Promise.all([
      call('post', `${BASE}/stores/${ids.store}/orders/${order.id}/accept`, auth.owner).send({}),
      jobs.expirePendingOrders(Date.now()),
    ]);
    const row = await orderRow(order.id);
    if (row.status === 'accepted') {
      expect(accept.status).toBe(200);
      expect(await autoCancelAudits(order.id)).toHaveLength(0);
    } else {
      expect(row.status).toBe('cancelled');
      expect(row.cancellation_reason).toBe('store_timeout');
      expect(accept.status).toBe(409);
      expect(await autoCancelAudits(order.id)).toHaveLength(1);
    }

    // Deterministic half: accept first, then the job — untouched.
    const second = await placeOk(customer);
    await backdate(second.id, 31);
    const accepted = await call(
      'post',
      `${BASE}/stores/${ids.store}/orders/${second.id}/accept`,
      auth.owner,
    ).send({});
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    await jobs.expirePendingOrders(Date.now());
    expect((await orderRow(second.id)).status).toBe('accepted');
    expect(await autoCancelAudits(second.id)).toHaveLength(0);
  });

  it('a tuned setting is honoured; a malformed one falls back to 30', async () => {
    const customer = await makeCustomer();
    try {
      await setTimeoutSetting('5');
      const tuned = await placeOk(customer);
      await backdate(tuned.id, 6);
      const tunedRun = await jobs.expirePendingOrders(Date.now());
      expect(tunedRun.detail).toContain('timeoutMinutes=5');
      expect((await orderRow(tuned.id)).status).toBe('cancelled');

      // Zero must not mass-cancel: the seeded default applies.
      await setTimeoutSetting('0');
      const guarded = await placeOk(customer);
      await backdate(guarded.id, 6);
      const guardedRun = await jobs.expirePendingOrders(Date.now());
      expect(guardedRun.detail).toContain('timeoutMinutes=30');
      expect((await orderRow(guarded.id)).status).toBe('pending');
    } finally {
      await setTimeoutSetting('30');
    }
  });

  it('customer detail polls with ETag: 304 unchanged, 200 after accept, foreign 404', async () => {
    const customer = await makeCustomer();
    const order = await placeOk(customer);

    const first = await call('get', `${BASE}/me/orders/${order.id}`, customer.token);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.status).toBe('pending');
    const etag = first.headers.etag as string;
    expect(etag).toMatch(/^W\/"[0-9a-f]{32}"$/);
    expect(first.headers['cache-control']).toBe('private, no-cache');

    const unchanged = await call('get', `${BASE}/me/orders/${order.id}`, customer.token).set(
      'If-None-Match',
      etag,
    );
    expect(unchanged.status).toBe(304);
    expect(unchanged.text).toBe('');
    expect(unchanged.headers.etag).toBe(etag);

    // Ownership is judged before the tag: another customer holding
    // the exact tag still gets the one 404, never a 304.
    const foreign = await makeCustomer();
    const foreignPoll = await call('get', `${BASE}/me/orders/${order.id}`, foreign.token).set(
      'If-None-Match',
      etag,
    );
    expect(foreignPoll.status).toBe(404);

    const accepted = await call(
      'post',
      `${BASE}/stores/${ids.store}/orders/${order.id}/accept`,
      auth.owner,
    ).send({});
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);

    const changed = await call('get', `${BASE}/me/orders/${order.id}`, customer.token).set(
      'If-None-Match',
      etag,
    );
    expect(changed.status).toBe(200);
    expect(changed.body.status).toBe('accepted');
    const newEtag = changed.headers.etag as string;
    expect(newEtag).not.toBe(etag);

    const settled = await call('get', `${BASE}/me/orders/${order.id}`, customer.token).set(
      'If-None-Match',
      newEtag,
    );
    expect(settled.status).toBe(304);
  });
});
