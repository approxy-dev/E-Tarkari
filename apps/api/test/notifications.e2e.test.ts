import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { toDevanagariDigits } from '@etarkari/shared/i18n';
import { AppModule } from '../src/app.module.js';
import { TokenService } from '../src/auth/token.service.js';
import { NotificationService } from '../src/common/notifications/notification.service.js';
import { DbService } from '../src/db/db.service.js';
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
 * T7.06 acceptance over real HTTP against real PostgreSQL:
 *
 *   - KYC approval notifies the rider in their preferred
 *     language (Nepali), in-app sent + push pending;
 *   - placing an order creates exactly one customer set and one
 *     store set (owner + manager + plain staff, each in their
 *     language), and an idempotent replay creates none;
 *   - the walk accept → preparing → weigh (total adjusted) →
 *     ready notifies the customer each step, ready queues the
 *     rider's assignment offer on in-app + push + SMS;
 *   - accept / picked-up / delivered notify the customer with
 *     the rider's first name only;
 *   - a processed refund notifies the customer;
 *   - a rolled-back transaction leaves no notification, and a
 *     replayed enqueue dedupes to nothing.
 *
 * Fixtures sit far west (28.9, 82.5) so no other suite's online
 * rider is a dispatch candidate. Skips cleanly without
 * `etarkari_test`.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const STORE_PIN = { latitude: 28.9, longitude: 82.5 };
const north = (metres: number) => STORE_PIN.latitude + metres / 111_000;

interface NotificationRow {
  user_id: string;
  type: string;
  title: string;
  body: string;
  template_key: string;
  params: Record<string, string>;
  channel: string;
  data: Record<string, string>;
  dedupe_key: string;
  status: string;
  attempts: number;
  sent_at: Date | null;
}

describeDb('notification core (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;

  const run = randomUUID().slice(0, 8);
  const ids: Record<string, string> = {};
  const auth: Record<string, string> = {};
  let orderId = '';
  let orderNumber = '';
  let deliveryCode = '';

  function call(method: 'get' | 'post' | 'patch', path: string, bearer?: string) {
    ipCounter += 1;
    const req = request(app.getHttpServer())
      [method](path)
      .set('X-Forwarded-For', `198.51.107.${(ipCounter % 250) + 1}`);
    if (bearer) req.set('Authorization', `Bearer ${bearer}`);
    return req;
  }

  async function makeUser(
    role: 'admin' | 'store_owner' | 'store_staff' | 'customer' | 'rider',
    fullName: string,
    language: 'en' | 'ne',
  ): Promise<{ id: string; token: string }> {
    const id = await insertUser(helper, { role, phone: uniquePhone() });
    createdUsers.push(id);
    await helper.query(`UPDATE users SET full_name = $2, preferred_language = $3 WHERE id = $1`, [
      id,
      fullName,
      language,
    ]);
    const signed = await tokens.sign({ userId: id, role, sessionId: randomUUID() });
    return { id, token: signed.token };
  }

  async function notificationsFor(userId: string): Promise<NotificationRow[]> {
    return helper.query<NotificationRow>(
      `SELECT user_id, type, title, body, template_key, params, channel, data,
              dedupe_key, status, attempts, sent_at
         FROM notifications
        WHERE user_id = $1
        ORDER BY created_at, template_key, channel`,
      [userId],
    );
  }

  function byTemplate(rows: NotificationRow[], templateKey: string): NotificationRow[] {
    return rows.filter((row) => row.template_key === templateKey);
  }

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-notifications-'));

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = '123456';
    process.env.JWT_ACCESS_SECRET = 'test-jwt-access-secret-at-least-32-bytes';
    process.env.JWT_REFRESH_SECRET = 'test-jwt-refresh-secret-at-least-32-bytes';
    process.env.HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 41).toString('base64');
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

    const admin = await makeUser('admin', 'Notify Admin', 'en');
    auth.admin = admin.token;
    const owner = await makeUser('store_owner', 'Notify Owner', 'en');
    ids.owner = owner.id;
    auth.owner = owner.token;
    const manager = await makeUser('store_staff', 'Notify Manager', 'en');
    ids.manager = manager.id;
    const staff = await makeUser('store_staff', 'Notify Staff', 'ne');
    ids.staff = staff.id;
    const customer = await makeUser('customer', 'Notify Customer', 'ne');
    ids.customer = customer.id;
    auth.customer = customer.token;
    const rider = await makeUser('rider', 'Sita Sharma', 'ne');
    ids.riderUser = rider.id;
    auth.rider = rider.token;

    const stores = await helper.query<{ id: string }>(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text,
                           location, status, is_open, min_order_amount,
                           max_delivery_distance_m, avg_prep_minutes, commission_rate)
       VALUES ($1, $2, 'सूचना ताजा पसल', $3, $4, 'Main Road',
               ST_SetSRID(ST_MakePoint($5, $6), 4326)::geography,
               'approved', true, 0, 5000, 15, 10)
       RETURNING id`,
      [
        ids.owner,
        `Notify Fresh ${run}`,
        `notify-${run}-store`,
        uniquePhone(),
        STORE_PIN.longitude,
        STORE_PIN.latitude,
      ],
    );
    ids.store = stores[0]!.id;
    await helper.query(
      `INSERT INTO store_staff (store_id, user_id, role) VALUES ($1, $2, 'manager'), ($1, $3, 'staff')`,
      [ids.store, ids.manager, ids.staff],
    );
    await helper.query(
      'INSERT INTO delivery_fee_tiers (store_id, up_to_distance_m, fee) VALUES ($1, 3000, 50)',
      [ids.store],
    );
    const products = await helper.query<{ id: string }>(
      `INSERT INTO products (store_id, name_en, name_ne, base_unit, is_active)
       VALUES ($1, $2, 'गोलभेडा', 'kg', true) RETURNING id`,
      [ids.store, `Notify Tomato ${run}`],
    );
    await helper.query(
      `INSERT INTO inventory_movements (product_id, reason, qty_change)
       VALUES ($1, 'restock', 50)`,
      [products[0]!.id],
    );
    const variants = await helper.query<{ id: string }>(
      `INSERT INTO product_variants (product_id, name_en, name_ne, unit, base_qty, price,
                                     allow_fractional, qty_step, min_order_qty, is_active)
       VALUES ($1, 'Per kg', 'प्रति केजी', 'kg', 1, 100, true, 0.25, 0.5, true)
       RETURNING id`,
      [products[0]!.id],
    );
    ids.variant = variants[0]!.id;

    // The rider: KYC pending with both required documents attached.
    const riders = await helper.query<{ id: string }>(
      `INSERT INTO riders (user_id, address_text, home_location,
                           citizenship_no_enc, citizenship_no_hash,
                           license_no_enc, license_no_hash, license_expiry,
                           vehicle_type, vehicle_number, kyc_status, status)
       VALUES ($1, 'Main Road', ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography,
               $4, $5, $6, $7, current_date + 365,
               'motorcycle', $8, 'pending', 'offline')
       RETURNING id`,
      [
        ids.riderUser,
        STORE_PIN.longitude,
        STORE_PIN.latitude,
        Buffer.from(`enc-${run}`),
        Buffer.from(`cit-${run}`),
        Buffer.from(`enc2-${run}`),
        Buffer.from(`lic-${run}`),
        `NTF${run.toUpperCase()}`,
      ],
    );
    ids.rider = riders[0]!.id;
    await helper.query(
      `INSERT INTO rider_documents (rider_id, doc_type, file_key, status)
       VALUES ($1, 'nid_front', $2, 'pending'), ($1, 'license', $3, 'pending')`,
      [ids.rider, `rider_document/notify-${run}-nid.png`, `rider_document/notify-${run}-lic.png`],
    );

    const addresses = await helper.query<{ id: string }>(
      `INSERT INTO addresses (user_id, label, recipient_name, recipient_phone,
                              address_text, location, is_default)
       VALUES ($1, 'Home', 'Notify Customer', $2, 'Main Road',
               ST_SetSRID(ST_MakePoint($3, $4), 4326)::geography, true)
       RETURNING id`,
      [ids.customer, uniquePhone(), STORE_PIN.longitude, north(500)],
    );
    ids.address = addresses[0]!.id;
  });

  afterAll(async () => {
    await app?.close();
    if (helper !== undefined) {
      await helper
        .query(`UPDATE riders SET status = 'offline' WHERE id = $1`, [ids.rider])
        .catch(() => undefined);
      await releaseUsers(helper, createdUsers);
      await helper.close();
    }
    if (storageDir) await rm(storageDir, { recursive: true, force: true });
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) delete process.env[key];
    }
    Object.assign(process.env, savedEnv);
  });

  it('KYC approval notifies the rider in Nepali (preferred language)', async () => {
    const approved = await call(
      'post',
      `${BASE}/admin/riders/${ids.rider}/kyc/approve`,
      auth.admin,
    ).send({});
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);

    const rows = byTemplate(await notificationsFor(ids.riderUser!), 'kycApproved');
    expect(rows.map((row) => row.channel).sort()).toEqual(['in_app', 'push']);
    const inApp = rows.find((row) => row.channel === 'in_app')!;
    expect(inApp.title).toBe('KYC स्वीकृत भयो');
    expect(inApp.body).toContain('अनलाइन');
    expect(inApp.status).toBe('sent');
    expect(inApp.sent_at).not.toBeNull();
    const push = rows.find((row) => row.channel === 'push')!;
    expect(push.status).toBe('pending');
    expect(push.attempts).toBe(0);
    expect(push.dedupe_key).toContain(`rider.kyc_approved:${ids.rider}:`);
    expect(push.dedupe_key.endsWith(`:${ids.riderUser}:push`)).toBe(true);
  });

  it('placement creates exactly one customer + one store set; replay creates none', async () => {
    // Rider online near the store before the walk reaches ready.
    const online = await call('post', `${BASE}/me/rider/online`, auth.rider).send({
      latitude: north(100),
      longitude: STORE_PIN.longitude,
    });
    expect(online.status, JSON.stringify(online.body)).toBe(200);

    const key = `notify-${run}-order-1`;
    const placed = await call('post', `${BASE}/me/orders`, auth.customer)
      .set('Idempotency-Key', key)
      .send({
        storeId: ids.store,
        items: [{ variantId: ids.variant, quantity: '2' }],
        addressId: ids.address,
        paymentMethod: 'cod',
      });
    expect(placed.status, JSON.stringify(placed.body)).toBe(201);
    orderId = placed.body.id as string;
    orderNumber = placed.body.orderNumber as string;
    deliveryCode = placed.body.deliveryCode as string;
    expect(placed.body.total).toBe('250.00');

    const replay = await call('post', `${BASE}/me/orders`, auth.customer)
      .set('Idempotency-Key', key)
      .send({
        storeId: ids.store,
        items: [{ variantId: ids.variant, quantity: '2' }],
        addressId: ids.address,
        paymentMethod: 'cod',
      });
    expect(replay.status, JSON.stringify(replay.body)).toBe(200);
    expect(replay.body.id).toBe(orderId);

    const customerRows = byTemplate(await notificationsFor(ids.customer!), 'orderPlaced');
    expect(customerRows.map((row) => row.channel).sort()).toEqual(['in_app', 'push']);
    const customerInApp = customerRows.find((row) => row.channel === 'in_app')!;
    expect(customerInApp.title).toBe('अर्डर प्राप्त भयो');
    expect(customerInApp.body).toBe(
      `सूचना ताजा पसल ले अर्डर ${toDevanagariDigits(orderNumber)} प्राप्त गर्‍यो।`,
    );
    expect(customerInApp.params).toEqual({
      orderNumber,
      storeName: 'सूचना ताजा पसल',
    });
    expect(customerInApp.dedupe_key).toBe(`order.placed:${orderId}:${ids.customer}:in_app`);
    expect(JSON.stringify(customerRows)).not.toContain(deliveryCode);

    // Owner + manager + plain staff: the whole bench, each in
    // their own language, exactly one set despite the replay.
    for (const [userId, title] of [
      [ids.owner, 'New order'],
      [ids.manager, 'New order'],
      [ids.staff, 'नयाँ अर्डर'],
    ] as const) {
      const rows = byTemplate(await notificationsFor(userId!), 'storeNewOrder');
      expect(rows.map((row) => row.channel).sort(), userId).toEqual(['in_app', 'push']);
      expect(rows[0]!.title).toBe(title);
      expect(rows[0]!.params).toEqual({ orderNumber, amount: '250.00' });
    }
  });

  it('the walk notifies each step; ready queues the rider offer on push + SMS', async () => {
    const storeOrder = `${BASE}/stores/${ids.store}/orders/${orderId}`;
    expect((await call('post', `${storeOrder}/accept`, auth.owner).send({})).status).toBe(200);
    const preparing = await call('post', `${storeOrder}/preparing`, auth.owner).send({});
    expect(preparing.status, JSON.stringify(preparing.body)).toBe(200);
    const item = (preparing.body.items as Array<{ id: string }>)[0]!;
    const weighed = await call('patch', `${storeOrder}/items/${item.id}`, auth.owner).send({
      quantityFulfilled: '1.5',
    });
    expect(weighed.status, JSON.stringify(weighed.body)).toBe(200);
    const ready = await call('post', `${storeOrder}/ready`, auth.owner).send({});
    expect(ready.status, JSON.stringify(ready.body)).toBe(200);
    expect(ready.body.total).toBe('200.00');

    const customerRows = await notificationsFor(ids.customer!);
    const accepted = byTemplate(customerRows, 'orderAccepted');
    expect(accepted.map((row) => row.channel).sort()).toEqual(['in_app', 'push']);
    expect(accepted[0]!.title).toBe('अर्डर स्वीकृत भयो');
    // Preparing is in-app only by policy.
    const preparingRows = byTemplate(customerRows, 'orderPreparing');
    expect(preparingRows.map((row) => row.channel)).toEqual(['in_app']);
    const readyRows = byTemplate(customerRows, 'orderReady');
    expect(readyRows.map((row) => row.channel).sort()).toEqual(['in_app', 'push']);
    // The weighed total, once, with the amount actually payable.
    const adjusted = byTemplate(customerRows, 'orderWeightAdjusted');
    expect(adjusted.map((row) => row.channel).sort()).toEqual(['in_app', 'push']);
    expect(adjusted[0]!.params).toEqual({ orderNumber, amount: '200.00' });
    expect(adjusted[0]!.body).toContain('रु २००.००');

    const offers = byTemplate(await notificationsFor(ids.riderUser!), 'offerAvailable');
    expect(offers.map((row) => row.channel).sort()).toEqual(['in_app', 'push', 'sms']);
    for (const row of offers) {
      expect(row.title).toBe('नयाँ डेलिभरी उपलब्ध');
      expect(row.params.distance).toMatch(/^\d+ m$|^\d+\.\d km$/);
      expect(row.data.orderId).toBe(orderId);
      expect(row.data.assignmentId).toBeTruthy();
    }
    expect(offers.find((row) => row.channel === 'sms')!.status).toBe('pending');
    expect(offers.find((row) => row.channel === 'in_app')!.status).toBe('sent');
  });

  it('accept, pickup and delivery notify the customer; refund processed too', async () => {
    const assignments = await call('get', `${BASE}/me/rider/assignments`, auth.rider);
    expect(assignments.status, JSON.stringify(assignments.body)).toBe(200);
    const offer = (assignments.body.items as Array<Record<string, unknown>>).find(
      (entry) => entry.orderId === orderId,
    );
    expect(offer).toBeDefined();
    const accepted = await call(
      'post',
      `${BASE}/me/rider/assignments/${offer!.id}/accept`,
      auth.rider,
    ).send({});
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);

    let customerRows = await notificationsFor(ids.customer!);
    const assigned = byTemplate(customerRows, 'riderAssigned');
    expect(assigned.map((row) => row.channel).sort()).toEqual(['in_app', 'push']);
    // First name only, never the full name.
    expect(assigned[0]!.body).toBe(`Sita अर्डर ${toDevanagariDigits(orderNumber)} लिन आउँदै हुनुहुन्छ।`);
    expect(JSON.stringify(assigned)).not.toContain('Sharma');

    const picked = await call(
      'post',
      `${BASE}/me/rider/orders/${orderId}/picked-up`,
      auth.rider,
    ).send({});
    expect(picked.status, JSON.stringify(picked.body)).toBe(200);
    const verified = await call(
      'post',
      `${BASE}/me/rider/orders/${orderId}/verify-code`,
      auth.rider,
    ).send({ code: deliveryCode });
    expect(verified.status, JSON.stringify(verified.body)).toBe(200);
    const delivered = await call(
      'post',
      `${BASE}/me/rider/orders/${orderId}/delivered`,
      auth.rider,
    ).send({});
    expect(delivered.status, JSON.stringify(delivered.body)).toBe(200);

    customerRows = await notificationsFor(ids.customer!);
    expect(byTemplate(customerRows, 'orderPickedUp')).toHaveLength(2);
    const deliveredRows = byTemplate(customerRows, 'orderDelivered');
    expect(deliveredRows.map((row) => row.channel).sort()).toEqual(['in_app', 'push']);
    expect(deliveredRows[0]!.title).toBe('डेलिभर भयो');

    // A pending refund against the delivered COD payment,
    // processed by the admin: the customer is told the amount.
    const payments = await helper.query<{ id: string }>(
      `SELECT id FROM payments WHERE order_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [orderId],
    );
    expect(payments).toHaveLength(1);
    const refunds = await helper.query<{ id: string }>(
      `INSERT INTO refunds (order_id, payment_id, amount, reason)
       VALUES ($1, $2, '20.00', 'notify e2e') RETURNING id`,
      [orderId, payments[0]!.id],
    );
    const processed = await call(
      'post',
      `${BASE}/admin/refunds/${refunds[0]!.id}/process`,
      auth.admin,
    ).send({});
    expect(processed.status, JSON.stringify(processed.body)).toBe(200);

    const refundRows = byTemplate(await notificationsFor(ids.customer!), 'refundProcessed');
    expect(refundRows.map((row) => row.channel).sort()).toEqual(['in_app', 'push']);
    expect(refundRows[0]!.params).toEqual({ orderNumber, amount: '20.00' });
    expect(refundRows[0]!.body).toBe(
      `अर्डर ${toDevanagariDigits(orderNumber)} का लागि रु २०.०० फिर्ता गरियो।`,
    );
  });

  it('a rolled-back transaction leaves no notification; replayed enqueue dedupes', async () => {
    const db = app.get(DbService);
    const notifications = app.get(NotificationService);
    const dedupeKey = `test.rollback:${run}`;

    await expect(
      db.withTx(ids.customer!, async (client) => {
        await notifications.enqueue(client, {
          userId: ids.customer!,
          templateKey: 'orderDelivered',
          params: { orderNumber },
          dedupeKey,
        });
        throw new Error('roll it back');
      }),
    ).rejects.toThrow('roll it back');
    const afterRollback = await helper.query(
      `SELECT id FROM notifications WHERE dedupe_key LIKE $1`,
      [`${dedupeKey}:%`],
    );
    expect(afterRollback).toHaveLength(0);

    const first = await db.withTx(ids.customer!, (client) =>
      notifications.enqueue(client, {
        userId: ids.customer!,
        templateKey: 'orderDelivered',
        params: { orderNumber },
        dedupeKey,
      }),
    );
    expect(first).toBe(2);
    const second = await db.withTx(ids.customer!, (client) =>
      notifications.enqueue(client, {
        userId: ids.customer!,
        templateKey: 'orderDelivered',
        params: { orderNumber },
        dedupeKey,
      }),
    );
    expect(second).toBe(0);
    const rows = await helper.query(`SELECT id FROM notifications WHERE dedupe_key LIKE $1`, [
      `${dedupeKey}:%`,
    ]);
    expect(rows).toHaveLength(2);
  });
});
