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
 * T7.09 acceptance over real HTTP against real PostgreSQL:
 *
 *   - `GET /app/support` is public, publishes only the
 *     `support_phone` setting, and reflects an admin settings
 *     PATCH flip and restore immediately (discovery cache
 *     header on the wire);
 *   - reporting an issue on the caller's own order (any
 *     status, cancelled included) answers 201 with a reference
 *     id, writes exactly one `order.report_issue` audit row
 *     carrying the description, notifies every live admin
 *     in-app only (category label in each admin's language,
 *     the description nowhere in the notification), and the
 *     admin queue count moves by one;
 *   - the admin reads the description through audit browsing;
 *     the store trail does not contain the report (entity
 *     `support` is outside the store scope);
 *   - a same-day repeat of order + category replays the
 *     original (200, `deduplicated: true`, nothing new
 *     written); a different category is a new report;
 *   - another customer's order, a missing id and a malformed
 *     id are the one 404; an invalid category / empty /
 *     overlong description is 422; non-customers are 403 and
 *     anonymous 401;
 *   - the strict per-user bucket (10/hour) refuses the
 *     eleventh report, deduplicated replays included.
 *
 * Global state is bracketed, not assumed: the support phone is
 * snapshotted and restored in-test and in `afterAll` (the
 * admin-settings precedent), and the queue delta brackets the
 * report as tightly as possible (the serial e2e gate is where
 * exact deltas are authoritative). Notifications go to every
 * live admin in the shared database; assertions scope to this
 * run's admins and order. Skips cleanly without
 * `etarkari_test`, like every DB suite.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const CODE = '123456';

interface ReportBody {
  referenceId: string;
  orderId: string;
  category: string;
  deduplicated: boolean;
  reportedAt: string;
}

describeDb('support basics (e2e)', () => {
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

  let adminEn: { id: string; token: string };
  let adminNe: { id: string; token: string };
  let customer: { id: string; token: string };
  let otherCustomer: { id: string; token: string };
  let owner: { id: string; token: string };
  let storeId: string;
  let variantId: string;
  let orderId: string;
  let orderNumber: string;
  let supportPhoneSnapshot: unknown;

  function call(method: 'get' | 'post' | 'patch', path: string, token?: string) {
    ipCounter += 1;
    const req = request(app.getHttpServer())
      [method](path)
      .set('X-Forwarded-For', `198.51.106.${(ipCounter % 250) + 1}`);
    if (token) req.set('Authorization', `Bearer ${token}`);
    return req;
  }

  async function makeUser(
    role: 'admin' | 'store_owner' | 'customer',
    language?: 'en' | 'ne',
  ): Promise<{ id: string; token: string }> {
    const phone = uniquePhone();
    phones.push(phone);
    const id = await insertUser(helper, { role, phone });
    createdUsers.push(id);
    if (language) {
      await helper.query('UPDATE users SET preferred_language = $2 WHERE id = $1', [id, language]);
    }
    const { token } = await tokens.sign({ userId: id, role, sessionId: randomUUID() });
    return { id, token };
  }

  /** One pending order with an item, for `customerId` (owner-connection fixture). */
  async function makeOrder(customerId: string): Promise<{ id: string; orderNumber: string }> {
    const client = await ownerPool.connect();
    try {
      await client.query('BEGIN');
      const order = await client.query<{ id: string; order_number: string }>(
        `INSERT INTO orders (store_id, customer_id, status,
                             recipient_name, recipient_phone, delivery_address_text,
                             delivery_location)
         VALUES ($1, $2, 'pending', 'Support Fixture', '+9779812345678', 'Snapshot Address',
                 ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography)
         RETURNING id, order_number::text AS order_number`,
        [storeId, customerId],
      );
      const id = order.rows[0]?.id as string;
      await client.query(
        'INSERT INTO order_items (order_id, variant_id, quantity) VALUES ($1, $2, 1)',
        [id, variantId],
      );
      await client.query('COMMIT');
      return { id, orderNumber: order.rows[0]?.order_number as string };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  function report(token: string, id: string, body: Record<string, unknown>) {
    return call('post', `${BASE}/me/orders/${id}/report-issue`, token).send(body);
  }

  async function supportIssuesQueue(): Promise<number> {
    const res = await call('get', `${BASE}/admin/queues`, adminEn.token);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body.queues.supportIssues.count as number;
  }

  async function auditRows(id: string): Promise<Array<Record<string, unknown>>> {
    return helper.query(
      `SELECT id::text AS id, actor_user_id, action, entity_type, entity_id, new_data
         FROM audit_logs
        WHERE action = 'order.report_issue' AND entity_id = $1
        ORDER BY created_at, id`,
      [id],
    );
  }

  async function adminNotifications(
    adminId: string,
    id: string,
  ): Promise<Array<Record<string, unknown>>> {
    return helper.query(
      `SELECT channel, title, body, template_key, params, data, status
         FROM notifications
        WHERE user_id = $1 AND template_key = 'orderIssueReported'
          AND data ->> 'orderId' = $2
        ORDER BY created_at, id`,
      [adminId, id],
    );
  }

  beforeAll(async () => {
    helper = openTestDb();
    ownerPool = new pg.Pool({ connectionString: testOwnerDatabaseUrl, max: 1 });
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-support-e2e-'));

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = CODE;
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

    adminEn = await makeUser('admin', 'en');
    adminNe = await makeUser('admin', 'ne');
    customer = await makeUser('customer');
    otherCustomer = await makeUser('customer');
    owner = await makeUser('store_owner');

    const setting = await helper.query<{ value: unknown }>(
      `SELECT value FROM platform_settings WHERE key = 'support_phone'`,
    );
    supportPhoneSnapshot = setting[0]?.value ?? '';

    const store = await ownerPool.query<{ id: string }>(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text,
                           location, status, is_open)
       VALUES ($1, $2, $2, $3, '+9779800000009', 'Main Road',
               ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography,
               'approved', true)
       RETURNING id`,
      [owner.id, `Support Store ${run}`, `support-store-${run}`],
    );
    storeId = store.rows[0]?.id as string;
    await ownerPool.query(
      'INSERT INTO delivery_fee_tiers (store_id, up_to_distance_m, fee) VALUES ($1, 5000, 0)',
      [storeId],
    );
    const product = await ownerPool.query<{ id: string }>(
      `INSERT INTO products (store_id, name_en, name_ne, base_unit, is_active)
       VALUES ($1, $2, 'तरकारी', 'kg', true) RETURNING id`,
      [storeId, `Support Tomato ${run}`],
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

    const order = await makeOrder(customer.id);
    orderId = order.id;
    orderNumber = order.orderNumber;
  });

  afterAll(async () => {
    // Restore the support phone whatever happened above: it is
    // global state other suites read.
    await helper
      ?.query(
        `INSERT INTO platform_settings (key, value) VALUES ('support_phone', $1::jsonb)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = NULL`,
        [JSON.stringify(supportPhoneSnapshot ?? '')],
      )
      .catch(() => undefined);
    await ownerPool
      ?.query(`UPDATE stores SET is_open = false WHERE id = $1`, [storeId])
      .catch(() => undefined);
    await app?.close();
    if (helper !== undefined) await releaseUsers(helper, createdUsers);
    await ownerPool?.end();
    await helper?.close();
    if (storageDir) await rm(storageDir, { recursive: true, force: true });
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) delete process.env[key];
    }
    Object.assign(process.env, savedEnv);
  });

  it('GET /app/support is public and reflects the support_phone flip and restore', async () => {
    const flipped = '+9779812345678';
    try {
      const patch = await call('patch', `${BASE}/admin/settings`, adminEn.token).send({
        support_phone: '9812345678',
      });
      expect(patch.status, JSON.stringify(patch.body)).toBe(200);

      const res = await call('get', `${BASE}/app/support`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toEqual({ supportPhone: flipped });
      expect(String(res.headers['cache-control'] ?? '')).toContain('public, max-age=30');
    } finally {
      await helper.query(
        `INSERT INTO platform_settings (key, value) VALUES ('support_phone', $1::jsonb)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = NULL`,
        [JSON.stringify(supportPhoneSnapshot ?? '')],
      );
    }
    const restored = await call('get', `${BASE}/app/support`);
    expect(restored.status).toBe(200);
    expect(restored.body).toEqual({
      supportPhone: typeof supportPhoneSnapshot === 'string' ? supportPhoneSnapshot : '',
    });
  });

  it('reports an issue: 201, audit row with description, admins notified in-app, queue +1', async () => {
    const description = `Spinach bunch missing from the bag (${run})`;
    const queueBefore = await supportIssuesQueue();

    const res = await report(customer.token, orderId, {
      category: 'missing_items',
      description,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const body = res.body as ReportBody;
    expect(body.orderId).toBe(orderId);
    expect(body.category).toBe('missing_items');
    expect(body.deduplicated).toBe(false);
    expect(body.referenceId).toMatch(/^\d+$/);
    expect(Number.isNaN(Date.parse(body.reportedAt))).toBe(false);

    // The audit row is the record: reference id, description,
    // entity `support` (outside the store trail).
    const rows = await auditRows(orderId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe(body.referenceId);
    expect(rows[0]?.actor_user_id).toBe(customer.id);
    expect(rows[0]?.entity_type).toBe('support');
    const data = rows[0]?.new_data as Record<string, unknown>;
    expect(data.category).toBe('missing_items');
    expect(data.description).toBe(description);
    expect(data.orderNumber).toBe(orderNumber);
    expect(data.orderStatus).toBe('pending');

    // Every live admin, in-app only, label in their language,
    // description nowhere in the notification.
    const en = await adminNotifications(adminEn.id, orderId);
    expect(en).toHaveLength(1);
    expect(en[0]?.channel).toBe('in_app');
    expect(en[0]?.status).toBe('sent');
    expect(en[0]?.body).toContain(orderNumber);
    expect(en[0]?.body).toContain('Missing items');
    expect(JSON.stringify(en[0])).not.toContain(description);
    expect(en[0]?.params).toEqual({ orderNumber, category: 'Missing items' });

    const ne = await adminNotifications(adminNe.id, orderId);
    expect(ne).toHaveLength(1);
    expect(ne[0]?.channel).toBe('in_app');
    expect(ne[0]?.body).toContain('सामान छुटेको');
    expect(JSON.stringify(ne[0])).not.toContain(description);

    // The roadmap acceptance: the issue appears in queue counts.
    expect(await supportIssuesQueue()).toBe(queueBefore + 1);

    // The admin reads the words through audit browsing…
    const trail = await call(
      'get',
      `${BASE}/admin/audit?action=order.report_issue&entityId=${orderId}`,
      adminEn.token,
    );
    expect(trail.status, JSON.stringify(trail.body)).toBe(200);
    expect(trail.body.items).toHaveLength(1);
    expect(trail.body.items[0].id).toBe(body.referenceId);
    expect(trail.body.items[0].newData.description).toBe(description);

    // …and the store trail does not contain it.
    const storeTrail = await call(
      'get',
      `${BASE}/stores/${storeId}/audit?entityType=support`,
      owner.token,
    );
    expect(storeTrail.status, JSON.stringify(storeTrail.body)).toBe(200);
    expect(storeTrail.body.items).toEqual([]);
  });

  it('deduplicates a same-day repeat; a different category is a new report', async () => {
    const before = await auditRows(orderId);
    const queueBefore = await supportIssuesQueue();

    const repeat = await report(customer.token, orderId, {
      category: 'missing_items',
      description: 'Adding detail the same day',
    });
    expect(repeat.status, JSON.stringify(repeat.body)).toBe(200);
    expect(repeat.body.deduplicated).toBe(true);
    expect(repeat.body.referenceId).toBe(before[0]?.id);
    expect(repeat.body.reportedAt).toBeDefined();

    // Nothing new: no audit row, no second notification, no
    // queue movement — and the repeat's words were discarded.
    expect(await auditRows(orderId)).toHaveLength(before.length);
    expect(await adminNotifications(adminEn.id, orderId)).toHaveLength(1);
    expect(await supportIssuesQueue()).toBe(queueBefore);
    const stored = JSON.stringify((await auditRows(orderId))[0]?.new_data);
    expect(stored).not.toContain('Adding detail');

    const other = await report(customer.token, orderId, {
      category: 'late_delivery',
      description: 'Also two hours late',
    });
    expect(other.status, JSON.stringify(other.body)).toBe(201);
    expect(other.body.deduplicated).toBe(false);
    expect(other.body.referenceId).not.toBe(before[0]?.id);
    expect(await auditRows(orderId)).toHaveLength(before.length + 1);
    expect(await adminNotifications(adminEn.id, orderId)).toHaveLength(2);
  });

  it('allows a report on a cancelled order', async () => {
    const order = await makeOrder(customer.id);
    await ownerPool.query(
      `UPDATE orders SET status = 'cancelled', cancellation_reason = 'support fixture'
        WHERE id = $1`,
      [order.id],
    );
    const res = await report(customer.token, order.id, {
      category: 'payment',
      description: 'COD was taken but the order shows cancelled',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const rows = await auditRows(order.id);
    expect(rows).toHaveLength(1);
    expect((rows[0]?.new_data as Record<string, unknown>).orderStatus).toBe('cancelled');
  });

  it('foreign, missing and malformed orders are the one 404', async () => {
    const foreign = await report(otherCustomer.token, orderId, {
      category: 'other',
      description: 'Not my order',
    });
    expect(foreign.status).toBe(404);
    expect(foreign.body.code).toBe('NOT_FOUND');

    const missing = await report(customer.token, randomUUID(), {
      category: 'other',
      description: 'No such order',
    });
    expect(missing.status).toBe(404);

    const malformed = await report(customer.token, 'not-an-id', {
      category: 'other',
      description: 'Malformed id',
    });
    expect(malformed.status).toBe(404);
    expect(malformed.body.code).toBe('NOT_FOUND');
  });

  it('invalid category and description shapes are 422; non-customers 403, anonymous 401', async () => {
    const badCategory = await report(customer.token, orderId, {
      category: 'refund',
      description: 'Wrong vocabulary',
    });
    expect(badCategory.status).toBe(422);
    expect(badCategory.body.code).toBe('VALIDATION_ERROR');

    const empty = await report(customer.token, orderId, {
      category: 'other',
      description: '   ',
    });
    expect(empty.status).toBe(422);

    const overlong = await report(customer.token, orderId, {
      category: 'other',
      description: 'x'.repeat(1001),
    });
    expect(overlong.status).toBe(422);

    for (const token of [owner.token, adminEn.token]) {
      const res = await report(token, orderId, {
        category: 'other',
        description: 'Not a customer',
      });
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
    }

    const anon = await call('post', `${BASE}/me/orders/${orderId}/report-issue`).send({
      category: 'other',
      description: 'Anonymous',
    });
    expect(anon.status).toBe(401);
  });

  it('the strict per-user bucket refuses the eleventh report in an hour', async () => {
    const rateCustomer = await makeUser('customer');
    const order = await makeOrder(rateCustomer.id);
    for (let attempt = 1; attempt <= 10; attempt += 1) {
      const res = await report(rateCustomer.token, order.id, {
        category: 'quality',
        description: 'Wilted greens',
      });
      // First files, the rest replay — all spend budget.
      expect(res.status, `attempt ${attempt}`).toBe(attempt === 1 ? 201 : 200);
    }
    const eleventh = await report(rateCustomer.token, order.id, {
      category: 'quality',
      description: 'Wilted greens',
    });
    expect(eleventh.status).toBe(429);
    expect(eleventh.body.code).toBe('RATE_LIMITED');
    // The flood still produced exactly one report.
    expect(await auditRows(order.id)).toHaveLength(1);
  });
});
