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
 * Phase 7 exit smoke (roadmap §9), as a permanent e2e test rather
 * than a one-off script, so the exit criteria stay proven:
 *
 *   admin queues + reports baseline → customer COD order →
 *   store notified in-app (English) → store accepts → customer
 *   notified (Nepali), inbox unread count exact, mark read →
 *   admin flips `support_phone`, visible on `GET /app/support`
 *   and `GET /app/config`, restored → banner created and live
 *   on the public carousel → audit browsing finds the settings
 *   and banner rows, the owner's store trail is scoped → the
 *   order is walked to delivery by a seeded approved rider →
 *   reports overview (exact deltas) and store sales (exact)
 *   include it → customer reports an issue → admin notified,
 *   `supportIssues` queue +1 → admin user search finds the
 *   customer masked.
 *
 * Everything goes through the public HTTP surface; only the
 * store/product/stock fixture, the admin/owner accounts and the
 * approved rider row are seeded (console roles have no OTP
 * signup, and rider onboarding/KYC is the phase 6 smoke's story
 * — the phase 4/5 pattern). The customer arrives through OTP.
 * Money is exact: 2 kg at 120 = 240.00 goods + 60.00 fee =
 * 300.00; store commission 12% = 28.80; rider at 80% of the
 * fee = 48.00, so delivery margin is 12.00 and GMV moves by
 * the 240.00 gross. Fixtures sit in Nepalgunj, away from the
 * other rider suites, so dispatch candidates are only this
 * file's rider. Global state (settings, banner, queue/report
 * aggregates) is snapshot-and-restored or asserted as exact
 * deltas; the serial e2e gate is authoritative for those, as
 * with the T7.02/T7.04 precedents. Skips cleanly without
 * `etarkari_test`.
 */

const toDevanagariDigits = (value: string): string =>
  value.replace(/[0-9]/g, (digit) => '०१२३४५६७८९'[Number(digit)] ?? digit);

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
// Nepalgunj; 0.001° of latitude is roughly 111 m.
const STORE_PIN = { latitude: 28.05, longitude: 81.6167 };
const north = (metres: number) => STORE_PIN.latitude + metres / 111_000;
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(100, 7),
]);

/** Money string to paisa, for exact delta arithmetic. */
function paisa(value: string): bigint {
  const negative = value.startsWith('-');
  const [whole, fraction = ''] = value.replace('-', '').split('.');
  const amount = BigInt(whole) * 100n + BigInt((fraction + '00').slice(0, 2));
  return negative ? -amount : amount;
}

/** Today's Kathmandu calendar date, `YYYY-MM-DD`. */
function kathmanduToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kathmandu',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

interface QueueBody {
  count: number;
  oldestAt: string | null;
}
interface QueuesBody {
  generatedAt: string;
  queues: Record<string, QueueBody> & {
    refunds: QueueBody & { staleCount: number };
    staleReadyOrders: QueueBody & { thresholdMinutes: number };
    supportIssues: QueueBody;
  };
}
interface NotificationBody {
  id: string;
  templateKey: string;
  title: string;
  body: string;
  params: Record<string, string>;
  readAt: string | null;
}
interface OverviewBody {
  ordersByStatus: Array<{ status: string; count: number }>;
  totalOrders: number;
  deliveredOrders: number;
  gmv: string;
  commissionEarned: string;
  deliveryMargin: string;
}

describeDb('phase 7 exit smoke (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const phones: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;
  let keyCounter = 0;
  let riderRowId = '';
  let bannerId = '';
  let supportPhoneBefore = '';
  let settingsFlipped = false;

  const token = `phase7${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  const ids: Record<string, string> = {};
  const auth: Record<string, string> = {};

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.170.${(ipCounter % 250) + 1}`;
  }

  function call(
    method: 'get' | 'post' | 'patch' | 'put' | 'delete',
    path: string,
    bearer?: string,
  ) {
    const req = request(app.getHttpServer())[method](path).set('X-Forwarded-For', nextIp());
    if (bearer) req.set('Authorization', `Bearer ${bearer}`);
    return req;
  }

  async function makeSeededUser(role: 'admin' | 'store_owner' | 'rider', language: 'en' | 'ne') {
    const phone = uniquePhone();
    phones.push(phone);
    const id = await insertUser(helper, { role, phone });
    createdUsers.push(id);
    await helper.query('UPDATE users SET preferred_language = $2 WHERE id = $1', [id, language]);
    const signed = await tokens.sign({ userId: id, role, sessionId: randomUUID() });
    return { id, phone, token: signed.token };
  }

  async function queues(): Promise<QueuesBody> {
    const res = await call('get', `${BASE}/admin/queues`, auth.admin);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as QueuesBody;
  }

  async function overview(today: string): Promise<OverviewBody> {
    const res = await call(
      'get',
      `${BASE}/admin/reports/overview?from=${today}&to=${today}`,
      auth.admin,
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as OverviewBody;
  }

  async function inbox(bearer: string): Promise<NotificationBody[]> {
    const res = await call('get', `${BASE}/me/notifications?limit=100`, bearer);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body.items as NotificationBody[];
  }

  async function unreadCount(bearer: string): Promise<number> {
    const res = await call('get', `${BASE}/me/notifications/unread-count`, bearer);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body.unreadCount as number;
  }

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-phase7-smoke-'));

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = '123456';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-at-least-32-bytes-long';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-at-least-32-bytes-long';
    process.env.HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 37).toString('base64');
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

    const admin = await makeSeededUser('admin', 'en');
    ids.admin = admin.id;
    auth.admin = admin.token;
    const owner = await makeSeededUser('store_owner', 'en');
    ids.owner = owner.id;
    auth.owner = owner.token;

    // The seeded approved rider (80% of fee, no bonus); going
    // online still goes through the public API in the test.
    const rider = await makeSeededUser('rider', 'en');
    ids.rider = rider.id;
    auth.rider = rider.token;
    const riders = await helper.query<{ id: string }>(
      `INSERT INTO riders (user_id, address_text, home_location,
                           citizenship_no_enc, citizenship_no_hash,
                           license_no_enc, license_no_hash, license_expiry,
                           vehicle_type, vehicle_number, kyc_status, status,
                           rider_commission_rate, per_delivery_bonus)
       VALUES ($1, 'Nepalgunj', ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography,
               $4, $5, $6, $7, '2030-01-15', 'motorcycle', $8, 'approved',
               'offline', 80, 0)
       RETURNING id`,
      [
        rider.id,
        STORE_PIN.longitude,
        north(100),
        Buffer.from(`enc-${token}`),
        Buffer.from(`cit-${token}`),
        Buffer.from(`enc2-${token}`),
        Buffer.from(`lic-${token}`),
        `P7-${token.slice(6)}`,
      ],
    );
    riderRowId = riders[0].id;

    // The seeded-like store: approved, open, 12% commission,
    // tier-priced delivery, stocked produce.
    const stores = await helper.query<{ id: string }>(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text,
                           location, status, is_open, min_order_amount,
                           max_delivery_distance_m, avg_prep_minutes, commission_rate)
       VALUES ($1, $2, 'नेपालगन्ज ताजा तरकारी', $3, $4, 'Main Road, Nepalgunj',
               ST_SetSRID(ST_MakePoint($5, $6), 4326)::geography,
               'approved', true, 200, 5000, 15, 12)
       RETURNING id`,
      [
        ids.owner,
        `Phase7 Fresh ${token}`,
        `${token}-store`,
        uniquePhone(),
        STORE_PIN.longitude,
        STORE_PIN.latitude,
      ],
    );
    ids.store = stores[0].id;
    await helper.query(
      'INSERT INTO delivery_fee_tiers (store_id, up_to_distance_m, fee) VALUES ($1, 3000, 60)',
      [ids.store],
    );
    const products = await helper.query<{ id: string }>(
      `INSERT INTO products (store_id, name_en, name_ne, base_unit, is_active)
       VALUES ($1, $2, 'गोलभेडा', 'kg', true) RETURNING id`,
      [ids.store, `Tomato ${token}`],
    );
    ids.product = products[0].id;
    await helper.query(
      `INSERT INTO inventory_movements (product_id, reason, qty_change)
       VALUES ($1, 'restock', 50)`,
      [ids.product],
    );
    const variants = await helper.query<{ id: string }>(
      `INSERT INTO product_variants (product_id, name_en, name_ne, unit, base_qty, price,
                                     allow_fractional, qty_step, min_order_qty, is_active)
       VALUES ($1, 'Per kg', 'प्रति केजी', 'kg', 1, 120, true, 0.25, 0.5, true)
       RETURNING id`,
      [ids.product],
    );
    ids.tomatoKg = variants[0].id;

    // Snapshot the one global setting the smoke flips.
    const settings = await helper.query<{ value: unknown }>(
      `SELECT value FROM platform_settings WHERE key = 'support_phone'`,
    );
    supportPhoneBefore = typeof settings[0]?.value === 'string' ? settings[0].value : '';
  });

  afterAll(async () => {
    // Global state first, while the app can still answer:
    // restore the setting and remove the banner even when an
    // assertion failed mid-flip.
    if (app && settingsFlipped) {
      await call('patch', `${BASE}/admin/settings`, auth.admin)
        .send({ support_phone: supportPhoneBefore })
        .catch(() => undefined);
    }
    if (app && bannerId) {
      await call('delete', `${BASE}/admin/banners/${bannerId}`, auth.admin).catch(() => undefined);
    }
    await app?.close();
    if (helper !== undefined) {
      if (riderRowId) {
        await helper
          .query(
            `UPDATE rider_assignments SET status = 'cancelled', responded_at = now()
              WHERE rider_id = $1 AND status = 'offered'`,
            [riderRowId],
          )
          .catch(() => undefined);
        await helper
          .query(`UPDATE riders SET status = 'offline' WHERE id = $1`, [riderRowId])
          .catch(() => undefined);
      }
      for (const phone of phones) {
        await helper
          .query('DELETE FROM otp_codes WHERE phone = $1', [phone])
          .catch(() => undefined);
      }
      for (const id of createdUsers) {
        await helper
          .query('DELETE FROM refresh_tokens WHERE user_id = $1', [id])
          .catch(() => undefined);
      }
      await releaseUsers(helper, createdUsers);
      await helper.close();
    }
    if (storageDir) await rm(storageDir, { recursive: true, force: true });
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) delete process.env[key];
    }
    Object.assign(process.env, savedEnv);
  });

  it('queues → order → notifications → settings → banner → audit → delivery → reports → issue → users', async () => {
    const today = kathmanduToday();

    // 1. Admin queues baseline: all ten queues, counts and
    //    oldest-wait instants only; the reports baseline is
    //    captured in the same breath for exact deltas later.
    const queuesBefore = await queues();
    expect(Object.keys(queuesBefore.queues).sort()).toEqual(
      [
        'failedDeliveries',
        'offers',
        'refunds',
        'returns',
        'riderKyc',
        'riderPayouts',
        'settlements',
        'staleReadyOrders',
        'stores',
        'supportIssues',
      ].sort(),
    );
    for (const queue of Object.values(queuesBefore.queues)) {
      expect(Number.isInteger(queue.count)).toBe(true);
      expect(queue.count).toBeGreaterThanOrEqual(0);
      if (queue.count === 0) expect(queue.oldestAt).toBeNull();
      else expect(Number.isNaN(Date.parse(queue.oldestAt as string))).toBe(false);
    }
    expect(queuesBefore.queues.refunds.staleCount).toBeGreaterThanOrEqual(0);
    expect(queuesBefore.queues.staleReadyOrders.thresholdMinutes).toBeGreaterThanOrEqual(5);
    expect(queuesBefore.queues.staleReadyOrders.thresholdMinutes).toBeLessThanOrEqual(240);
    const overviewBefore = await overview(today);
    expect(await unreadCount(auth.admin)).toBe(0);
    expect(await unreadCount(auth.owner)).toBe(0);

    // The rider comes online through the public API.
    const online = await call('post', `${BASE}/me/rider/online`, auth.rider).send({
      latitude: north(100),
      longitude: STORE_PIN.longitude,
    });
    expect(online.status, JSON.stringify(online.body)).toBe(200);
    expect(online.body).toMatchObject({ status: 'online' });

    // 2. Customer OTP signup (Nepali by default) and a COD
    //    order: 2 kg at 120 + 60 fee = 300.00.
    const customerPhone = uniquePhone();
    phones.push(customerPhone);
    const customerName = `Phase7 Smoke ${token}`;
    const customerEmail = `user${customerPhone.replace(/\D/g, '')}@example.com`;
    const requested = await call('post', `${BASE}/auth/otp/request`).send({
      identifier: customerEmail,
      purpose: 'signup',
    });
    expect(requested.status, JSON.stringify(requested.body)).toBe(200);
    const verified = await call('post', `${BASE}/auth/otp/verify`).send({
      identifier: customerEmail,
      phone: customerPhone,
      purpose: 'signup',
      code: '123456',
      fullName: customerName,
      role: 'customer',
    });
    expect(verified.status, JSON.stringify(verified.body)).toBe(200);
    const customerId = verified.body.user.id as string;
    const customerToken = verified.body.accessToken as string;
    createdUsers.push(customerId);

    const address = await call('post', `${BASE}/me/addresses`, customerToken).send({
      label: 'Home',
      recipientName: customerName,
      recipientPhone: customerPhone,
      addressText: 'Main Road, Nepalgunj',
      latitude: north(1000),
      longitude: STORE_PIN.longitude,
    });
    expect(address.status, JSON.stringify(address.body)).toBe(201);

    keyCounter += 1;
    const placed = await call('post', `${BASE}/me/orders`, customerToken)
      .set('Idempotency-Key', `${token}-key-${keyCounter}`)
      .send({
        storeId: ids.store,
        items: [{ variantId: ids.tomatoKg, quantity: '2' }],
        addressId: address.body.id,
        paymentMethod: 'cod',
      });
    expect(placed.status, JSON.stringify(placed.body)).toBe(201);
    expect(placed.body).toMatchObject({
      status: 'pending',
      paymentMethod: 'cod',
      subtotal: '240.00',
      deliveryFee: '60.00',
      total: '300.00',
    });
    const orderId = placed.body.id as string;
    const orderNumber = placed.body.orderNumber as string;
    const deliveryCode = placed.body.deliveryCode as string;
    expect(deliveryCode).toMatch(/^\d{4}$/);

    // The store is notified in-app, in the owner's English;
    // the customer in Nepali. Exactly one unread each.
    expect(await unreadCount(auth.owner)).toBe(1);
    const ownerInbox = await inbox(auth.owner);
    expect(ownerInbox).toHaveLength(1);
    expect(ownerInbox[0]).toMatchObject({
      templateKey: 'storeNewOrder',
      title: 'New order',
      body: `Order ${orderNumber} for Rs 300.00 is waiting for acceptance.`,
      params: { orderNumber, amount: '300.00' },
      readAt: null,
    });
    expect(await unreadCount(customerToken)).toBe(1);
    const customerInbox = await inbox(customerToken);
    expect(customerInbox).toHaveLength(1);
    expect(customerInbox[0]).toMatchObject({
      templateKey: 'orderPlaced',
      title: 'अर्डर प्राप्त भयो',
      params: { orderNumber, storeName: 'नेपालगन्ज ताजा तरकारी' },
      readAt: null,
    });
    expect(customerInbox[0]?.body).toContain(toDevanagariDigits(orderNumber));

    // 3. The store accepts; the customer is notified again,
    //    the unread badge moves to exactly two, and marking
    //    the acceptance read brings it back to one.
    const storeOrder = `${BASE}/stores/${ids.store}/orders/${orderId}`;
    const accepted = await call('post', `${storeOrder}/accept`, auth.owner).send({});
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    expect(accepted.body.status).toBe('accepted');

    expect(await unreadCount(customerToken)).toBe(2);
    const afterAccept = await inbox(customerToken);
    expect(afterAccept).toHaveLength(2);
    expect(afterAccept[0]).toMatchObject({
      templateKey: 'orderAccepted',
      title: 'अर्डर स्वीकृत भयो',
      params: { orderNumber, storeName: 'नेपालगन्ज ताजा तरकारी' },
      readAt: null,
    });
    const marked = await call(
      'post',
      `${BASE}/me/notifications/${afterAccept[0]?.id}/read`,
      customerToken,
    );
    expect(marked.status, JSON.stringify(marked.body)).toBe(200);
    expect(marked.body.readAt).toBeTypeOf('string');
    expect(await unreadCount(customerToken)).toBe(1);
    const unreadOnly = await call('get', `${BASE}/me/notifications?unread=true`, customerToken);
    expect(unreadOnly.body.items.map((item: NotificationBody) => item.templateKey)).toEqual([
      'orderPlaced',
    ]);

    // 4. Admin flips support_phone; the public support and
    //    config surfaces show it immediately, then it is
    //    restored and both show the snapshot again.
    const flipped = supportPhoneBefore === '+9779812345678' ? '+9779898765432' : '+9779812345678';
    try {
      const patch = await call('patch', `${BASE}/admin/settings`, auth.admin).send({
        support_phone: flipped,
      });
      settingsFlipped = true;
      expect(patch.status, JSON.stringify(patch.body)).toBe(200);
      const entry = (
        patch.body.settings as Array<{ key: string; value: unknown; updatedBy: string }>
      ).find((setting) => setting.key === 'support_phone');
      expect(entry).toMatchObject({ value: flipped, updatedBy: ids.admin });

      const support = await call('get', `${BASE}/app/support`);
      expect(support.status, JSON.stringify(support.body)).toBe(200);
      expect(support.body).toEqual({ supportPhone: flipped });
      const config = await call('get', `${BASE}/app/config`);
      expect(config.status, JSON.stringify(config.body)).toBe(200);
      expect(config.body.supportPhone).toBe(flipped);
    } finally {
      const restore = await call('patch', `${BASE}/admin/settings`, auth.admin).send({
        support_phone: supportPhoneBefore,
      });
      expect(restore.status, JSON.stringify(restore.body)).toBe(200);
      settingsFlipped = false;
    }
    expect((await call('get', `${BASE}/app/support`)).body).toEqual({
      supportPhone: supportPhoneBefore,
    });
    expect((await call('get', `${BASE}/app/config`)).body.supportPhone).toBe(supportPhoneBefore);

    // 5. Banner: admin uploads the creative, creates a live
    //    banner linked to the store, and the public carousel
    //    carries it.
    const grant = await call('post', `${BASE}/me/uploads`, auth.admin).send({
      purpose: 'banner_image',
      contentType: 'image/png',
      sizeBytes: PNG.length,
    });
    expect(grant.status, JSON.stringify(grant.body)).toBe(201);
    const put = await call('put', grant.body.uploadUrl as string, auth.admin)
      .set('Content-Type', 'image/png')
      .send(PNG);
    expect(put.status).toBe(200);
    const confirm = await call(
      'post',
      `${BASE}/me/uploads/${grant.body.uploadId as string}/confirm`,
      auth.admin,
    ).send({});
    expect(confirm.status, JSON.stringify(confirm.body)).toBe(200);

    const bannerTitle = `Phase7 Banner ${token}`;
    const banner = await call('post', `${BASE}/admin/banners`, auth.admin).send({
      titleEn: bannerTitle,
      titleNe: 'ताजा तरकारी अफर',
      imageUploadId: grant.body.uploadId as string,
      linkType: 'store',
      linkTarget: ids.store,
      sortOrder: 97000,
    });
    expect(banner.status, JSON.stringify(banner.body)).toBe(201);
    expect(banner.body).toMatchObject({
      titleEn: bannerTitle,
      linkType: 'store',
      linkTarget: ids.store,
      isActive: true,
      state: 'live',
      createdBy: ids.admin,
    });
    bannerId = banner.body.id as string;

    const carousel = await call('get', `${BASE}/banners`);
    expect(carousel.status, JSON.stringify(carousel.body)).toBe(200);
    const publicBanner = (carousel.body as Array<Record<string, unknown>>).find(
      (entry) => entry.id === bannerId,
    );
    expect(publicBanner).toMatchObject({
      titleEn: bannerTitle,
      titleNe: 'ताजा तरकारी अफर',
      linkType: 'store',
      linkTarget: ids.store,
      sortOrder: 97000,
    });
    expect(publicBanner).not.toHaveProperty('isActive');
    expect(publicBanner).not.toHaveProperty('createdBy');

    // 6. Audit browsing: the settings decision rows and the
    //    banner create are findable by filter; the owner's
    //    store trail carries the order, never platform rows.
    const settingsAudit = await call(
      'get',
      `${BASE}/admin/audit?action=settings.update&actorId=${ids.admin}&entityType=settings&limit=10`,
      auth.admin,
    );
    expect(settingsAudit.status, JSON.stringify(settingsAudit.body)).toBe(200);
    expect(settingsAudit.body.items.length).toBeGreaterThanOrEqual(2);
    expect(settingsAudit.body.items[0].actor).toMatchObject({ id: ids.admin, role: 'admin' });
    expect(settingsAudit.body.items[0].newData).toHaveProperty('support_phone');
    // The published number is masked in the decision payload.
    expect(JSON.stringify(settingsAudit.body)).not.toContain(flipped);

    const bannerAudit = await call(
      'get',
      `${BASE}/admin/audit?entityType=banner&entityId=${bannerId}&action=banner.create`,
      auth.admin,
    );
    expect(bannerAudit.status, JSON.stringify(bannerAudit.body)).toBe(200);
    expect(bannerAudit.body.items).toHaveLength(1);
    expect(bannerAudit.body.items[0].actor).toMatchObject({ id: ids.admin, role: 'admin' });

    const ownerTrail = await call('get', `${BASE}/stores/${ids.store}/audit?limit=100`, auth.owner);
    expect(ownerTrail.status, JSON.stringify(ownerTrail.body)).toBe(200);
    const ownerEntityIds = (ownerTrail.body.items as Array<{ entityId: string | null }>).map(
      (entry) => entry.entityId,
    );
    expect(ownerEntityIds).toContain(orderId);
    expect(ownerEntityIds).not.toContain(bannerId);
    const ownerSettings = await call(
      'get',
      `${BASE}/stores/${ids.store}/audit?entityType=settings`,
      auth.owner,
    );
    expect(ownerSettings.body.items).toEqual([]);
    const crossStore = await call('get', `${BASE}/stores/${randomUUID()}/audit`, auth.owner);
    expect(crossStore.status).toBe(404);

    // Banner cleanup: deleted, gone from the carousel.
    const deletedBanner = await call('delete', `${BASE}/admin/banners/${bannerId}`, auth.admin);
    expect(deletedBanner.status, JSON.stringify(deletedBanner.body)).toBe(200);
    bannerId = '';
    const carouselAfter = await call('get', `${BASE}/banners`);
    expect((carouselAfter.body as Array<{ id: string }>).map((entry) => entry.id)).not.toContain(
      banner.body.id,
    );

    // 7. Delivery walk: preparing, weigh, ready, dispatch
    //    offer, accept, pickup, code verify, delivered.
    const preparing = await call('post', `${storeOrder}/preparing`, auth.owner).send({});
    expect(preparing.status, JSON.stringify(preparing.body)).toBe(200);
    const item = (preparing.body.items as Array<{ id: string; variantId: string }>).find(
      (entry) => entry.variantId === ids.tomatoKg,
    );
    const weighed = await call('patch', `${storeOrder}/items/${item?.id}`, auth.owner).send({
      quantityFulfilled: '2',
    });
    expect(weighed.status, JSON.stringify(weighed.body)).toBe(200);
    const ready = await call('post', `${storeOrder}/ready`, auth.owner).send({});
    expect(ready.status, JSON.stringify(ready.body)).toBe(200);
    expect(ready.body).toMatchObject({ status: 'ready_for_pickup', total: '300.00' });

    const offers = await call('get', `${BASE}/me/rider/assignments`, auth.rider);
    expect(offers.status, JSON.stringify(offers.body)).toBe(200);
    const offer = (offers.body.items as Array<Record<string, unknown>>).find(
      (entry) => entry.orderId === orderId,
    );
    expect(offer, `offer for ${orderId}`).toBeDefined();
    expect(offer).toMatchObject({ status: 'offered', riderFeeEstimate: '48.00' });
    const riderAccepted = await call(
      'post',
      `${BASE}/me/rider/assignments/${offer?.id}/accept`,
      auth.rider,
    ).send({});
    expect(riderAccepted.status, JSON.stringify(riderAccepted.body)).toBe(200);
    expect(riderAccepted.body.orderStatus).toBe('rider_assigned');

    const picked = await call(
      'post',
      `${BASE}/me/rider/orders/${orderId}/picked-up`,
      auth.rider,
    ).send({});
    expect(picked.status, JSON.stringify(picked.body)).toBe(200);
    const codeVerified = await call(
      'post',
      `${BASE}/me/rider/orders/${orderId}/verify-code`,
      auth.rider,
    ).send({ code: deliveryCode });
    expect(codeVerified.status, JSON.stringify(codeVerified.body)).toBe(200);
    const delivered = await call(
      'post',
      `${BASE}/me/rider/orders/${orderId}/delivered`,
      auth.rider,
    ).send({});
    expect(delivered.status, JSON.stringify(delivered.body)).toBe(200);
    expect(delivered.body).toMatchObject({
      status: 'delivered',
      paymentStatus: 'paid',
      codCollectedAmount: '300.00',
      riderFee: '48.00',
    });

    const deliveredInbox = await inbox(customerToken);
    expect(deliveredInbox.find((entry) => entry.templateKey === 'orderDelivered')).toMatchObject({
      title: 'डेलिभर भयो',
      params: { orderNumber },
    });

    // 8. Reports: the overview moves by exactly this order
    //    (placed cohort + delivered cohort + GMV/commission/
    //    margin), and the store's own sales day is exact.
    const overviewAfter = await overview(today);
    expect(overviewAfter.totalOrders).toBe(overviewBefore.totalOrders + 1);
    expect(overviewAfter.deliveredOrders).toBe(overviewBefore.deliveredOrders + 1);
    const statusCount = (body: OverviewBody, status: string) =>
      body.ordersByStatus.find((entry) => entry.status === status)?.count ?? 0;
    expect(statusCount(overviewAfter, 'delivered')).toBe(
      statusCount(overviewBefore, 'delivered') + 1,
    );
    expect(paisa(overviewAfter.gmv) - paisa(overviewBefore.gmv)).toBe(24000n);
    expect(paisa(overviewAfter.commissionEarned) - paisa(overviewBefore.commissionEarned)).toBe(
      2880n,
    );
    expect(paisa(overviewAfter.deliveryMargin) - paisa(overviewBefore.deliveryMargin)).toBe(1200n);

    const sales = await call(
      'get',
      `${BASE}/stores/${ids.store}/reports/sales?from=${today}&to=${today}`,
      auth.owner,
    );
    expect(sales.status, JSON.stringify(sales.body)).toBe(200);
    expect(sales.body.daily).toEqual([
      { date: today, ordersPlaced: 1, deliveredOrders: 1, revenue: '240.00' },
    ]);
    expect(sales.body.totals).toEqual({ ordersPlaced: 1, deliveredOrders: 1, revenue: '240.00' });
    expect(sales.body.topProducts).toHaveLength(1);
    expect(sales.body.topProducts[0]).toMatchObject({
      variantId: ids.tomatoKg,
      productNameEn: `Tomato ${token}`,
      orders: 1,
      quantity: '2.000',
      revenue: '240.00',
    });

    // 9. The customer reports an issue on the delivered order:
    //    the admin is notified in-app, the queue moves by one,
    //    and the words stay off the store trail.
    const description = `One tomato was bruised (${token})`;
    const report = await call(
      'post',
      `${BASE}/me/orders/${orderId}/report-issue`,
      customerToken,
    ).send({ category: 'quality', description });
    expect(report.status, JSON.stringify(report.body)).toBe(201);
    expect(report.body).toMatchObject({ orderId, category: 'quality', deduplicated: false });
    expect(report.body.referenceId).toMatch(/^\d+$/);

    expect(await unreadCount(auth.admin)).toBe(1);
    const adminInbox = await inbox(auth.admin);
    expect(adminInbox).toHaveLength(1);
    expect(adminInbox[0]).toMatchObject({
      templateKey: 'orderIssueReported',
      params: { orderNumber, category: 'Quality problem' },
      readAt: null,
    });
    expect(adminInbox[0]?.body).toContain(orderNumber);
    expect(JSON.stringify(adminInbox)).not.toContain(description);

    const queuesAfter = await queues();
    expect(queuesAfter.queues.supportIssues.count).toBe(
      queuesBefore.queues.supportIssues.count + 1,
    );
    expect(queuesAfter.queues.supportIssues.oldestAt).not.toBeNull();

    const issueAudit = await call(
      'get',
      `${BASE}/admin/audit?action=order.report_issue&entityId=${orderId}`,
      auth.admin,
    );
    expect(issueAudit.body.items).toHaveLength(1);
    expect(issueAudit.body.items[0].id).toBe(report.body.referenceId);
    expect(issueAudit.body.items[0].newData.description).toBe(description);
    const storeSupportTrail = await call(
      'get',
      `${BASE}/stores/${ids.store}/audit?entityType=support`,
      auth.owner,
    );
    expect(storeSupportTrail.body.items).toEqual([]);

    // 10. Admin user search finds the customer by name and by
    //     phone suffix; the answer is masked last-4 only.
    const byName = await call(
      'get',
      `${BASE}/admin/users?query=${encodeURIComponent(customerName)}`,
      auth.admin,
    );
    expect(byName.status, JSON.stringify(byName.body)).toBe(200);
    expect(byName.body.items.map((entry: { id: string }) => entry.id)).toEqual([customerId]);
    expect(byName.body.items[0]).toMatchObject({
      role: 'customer',
      phoneMasked: `+977******${customerPhone.slice(-4)}`,
    });
    expect(JSON.stringify(byName.body)).not.toContain(customerPhone.slice(4));
    expect(byName.body.items[0]).not.toHaveProperty('email');

    const bySuffix = await call(
      'get',
      `${BASE}/admin/users?query=${customerPhone.slice(-4)}`,
      auth.admin,
    );
    expect(bySuffix.status, JSON.stringify(bySuffix.body)).toBe(200);
    const found = (bySuffix.body.items as Array<Record<string, unknown>>).find(
      (entry) => entry.id === customerId,
    );
    expect(found).toMatchObject({ phoneMasked: `+977******${customerPhone.slice(-4)}` });
    expect(JSON.stringify(bySuffix.body)).not.toContain(customerPhone.slice(4));
  });
});
