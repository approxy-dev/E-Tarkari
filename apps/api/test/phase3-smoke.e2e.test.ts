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
 * Phase 3 exit smoke (roadmap §5), as a permanent e2e test rather
 * than a one-off script, so the exit criteria stay proven:
 *
 *   owner registers a store → it is pending (cannot open, no shelf,
 *   no quote) → admin finds it in the approval queue and approves →
 *   owner adds category-priced product + variant, records a batch
 *   and restocks → owner sets hours + a delivery tier and opens →
 *   the public catalog shows the product in stock with its price,
 *   and `delivery_quote` answers serviceable at the store pin.
 *
 * Every step goes through the public HTTP surface; no row is
 * inserted or flipped behind the API's back. Skips cleanly without
 * `etarkari_test`, like every DB suite.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const STORE_LAT = 28.687;
const STORE_LNG = 80.589;

/** Current Kathmandu minutes since midnight. */
function kathmanduMinutes(): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kathmandu',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '0';
  return Number(get('hour')) * 60 + Number(get('minute'));
}

function hhmm(minutes: number): string {
  const clamped = Math.max(0, Math.min(1439, minutes));
  return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`;
}

describeDb('phase 3 exit smoke (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const phones: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.104.${(ipCounter % 250) + 1}`;
  }

  function freshPhone(): string {
    const phone = uniquePhone();
    phones.push(phone);
    return phone;
  }

  function call(method: 'get' | 'post' | 'patch' | 'delete' | 'put', path: string, token?: string) {
    const req = request(app.getHttpServer())[method](path).set('X-Forwarded-For', nextIp());
    if (token) req.set('Authorization', `Bearer ${token}`);
    return req;
  }

  async function makeUser(
    role: 'admin' | 'store_owner',
  ): Promise<{ id: string; phone: string; token: string }> {
    const phone = freshPhone();
    const id = await insertUser(helper, { role, phone });
    createdUsers.push(id);
    const { token } = await tokens.sign({ userId: id, role, sessionId: randomUUID() });
    return { id, phone, token };
  }

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-phase3-smoke-'));

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = '123456';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-at-least-32-bytes-long';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-at-least-32-bytes-long';
    process.env.HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 19).toString('base64');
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
  });

  afterAll(async () => {
    await app?.close();
    for (const phone of phones) {
      await helper.query('DELETE FROM otp_codes WHERE phone = $1', [phone]).catch(() => undefined);
    }
    await releaseUsers(helper, createdUsers);
    await helper.close();
    await rm(storageDir, { recursive: true, force: true });
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) delete process.env[key];
    }
    Object.assign(process.env, savedEnv);
  });

  it('owner registers → admin approves → catalog in stock → quote serviceable', async () => {
    const admin = await makeUser('admin');
    const owner = await makeUser('store_owner');
    const suffix = randomUUID().slice(0, 8);

    // 1. Owner registers: pending, closed, cannot open or be quoted.
    const created = await call('post', `${BASE}/stores`, owner.token).send({
      nameEn: `Smoke Pasal ${suffix}`,
      nameNe: 'धुवाँ पसल',
      phone: freshPhone(),
      addressText: 'Main Road, Kathmandu',
      latitude: STORE_LAT,
      longitude: STORE_LNG,
      minOrderAmount: '100',
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const storeId = created.body.id as string;
    expect(created.body.status).toBe('pending');
    expect(created.body.isOpen).toBe(false);
    expect(
      (await call('post', `${BASE}/stores/${storeId}/open`, owner.token).send({})).status,
    ).toBe(409);
    expect(
      (
        await call(
          'get',
          `${BASE}/stores/${storeId}/delivery-quote?latitude=${STORE_LAT}&longitude=${STORE_LNG}`,
        )
      ).status,
    ).toBe(404);

    // 2. Admin finds it in the pending queue and approves.
    // Walk the queue: pending stores accumulate across runs and the
    // newest application is at the end of the oldest-first queue.
    let queued: { id: string } | undefined;
    let cursor: string | null = null;
    for (let page = 0; page < 200 && queued === undefined; page++) {
      const query = `status=pending&limit=100${cursor === null ? '' : `&cursor=${cursor}`}`;
      const res = await call('get', `${BASE}/admin/stores?${query}`, admin.token);
      expect(res.status).toBe(200);
      queued = (res.body.items as Array<{ id: string }>).find((s) => s.id === storeId);
      cursor = res.body.nextCursor as string | null;
      if (cursor === null) break;
    }
    expect(queued, 'new store must be in the approval queue').toBeDefined();

    const approved = await call(
      'post',
      `${BASE}/admin/stores/${storeId}/approve`,
      admin.token,
    ).send({ reason: 'Phase 3 smoke' });
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body.status).toBe('approved');
    expect(approved.body.approvedBy).toBe(admin.id);
    expect(approved.body.isOpen).toBe(false);

    // 3. Catalog: admin category, owner product + variant.
    const category = await call('post', `${BASE}/admin/categories`, admin.token).send({
      nameEn: `Smoke Veg ${suffix}`,
      nameNe: 'तरकारी समूह',
    });
    expect(category.status, JSON.stringify(category.body)).toBe(201);

    const product = await call('post', `${BASE}/stores/${storeId}/products`, owner.token).send({
      nameEn: `Smoke Tomato ${suffix}`,
      nameNe: 'गोलभेडा',
      categoryId: category.body.id,
      baseUnit: 'kg',
    });
    expect(product.status, JSON.stringify(product.body)).toBe(201);
    const productId = product.body.id as string;

    const variant = await call(
      'post',
      `${BASE}/stores/${storeId}/products/${productId}/variants`,
      owner.token,
    ).send({
      nameEn: 'Per kg',
      nameNe: 'प्रति केजी',
      unit: 'kg',
      baseQty: '1.000',
      price: '100.00',
      allowFractional: true,
      minOrderQty: '0.250',
      qtyStep: '0.250',
      maxOrderQty: '10.000',
    });
    expect(variant.status, JSON.stringify(variant.body)).toBe(201);

    // Public shelf before restock: visible, priced, out of stock.
    const shelfBefore = await call('get', `${BASE}/stores/${storeId}/products/${productId}`);
    expect(shelfBefore.status).toBe(200);
    expect(shelfBefore.body.inStock).toBe(false);

    // 4. Receiving: a batch record plus the restock movement.
    const expiry = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const batch = await call(
      'post',
      `${BASE}/stores/${storeId}/products/${productId}/batches`,
      owner.token,
    ).send({ quantity: '25', expiryDate: expiry });
    expect(batch.status, JSON.stringify(batch.body)).toBe(201);

    const restock = await call(
      'post',
      `${BASE}/stores/${storeId}/inventory/movements`,
      owner.token,
    ).send({ productId, reason: 'restock', quantity: '25', note: 'Phase 3 smoke' });
    expect(restock.status, JSON.stringify(restock.body)).toBe(201);

    // 5. Operations config: hours covering now, a delivery tier, open.
    const minutes = kathmanduMinutes();
    // Hours never cross midnight; in the day's last minute no window
    // contains now, so the serviceable assertion below is relaxed to
    // "priced, store_closed" for that one minute (store-config e2e
    // pattern).
    const covering =
      minutes < 1439
        ? { openTime: hhmm(minutes - 30), closeTime: hhmm(minutes + 30) }
        : { openTime: '00:00', closeTime: '23:59' };
    const hours = await call('put', `${BASE}/stores/${storeId}/hours`, owner.token).send({
      days: [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ dayOfWeek, intervals: [covering] })),
    });
    expect(hours.status, JSON.stringify(hours.body)).toBe(200);

    const tier = await call('post', `${BASE}/stores/${storeId}/delivery-tiers`, owner.token).send({
      upToDistanceM: 5000,
      fee: '30',
    });
    expect(tier.status, JSON.stringify(tier.body)).toBe(201);

    const opened = await call('post', `${BASE}/stores/${storeId}/open`, owner.token).send({});
    expect(opened.status).toBe(200);
    expect(opened.body.isOpen).toBe(true);

    // 6. Public catalog shows it in stock, priced from the variant.
    const shelf = await call('get', `${BASE}/stores/${storeId}/products`);
    expect(shelf.status).toBe(200);
    const listed = (shelf.body.items as Array<Record<string, unknown>>).find(
      (p) => p.id === productId,
    );
    expect(listed).toBeDefined();
    expect(listed?.inStock).toBe(true);
    expect(listed?.minVariantPrice).toBe('100.00');

    const detail = await call('get', `${BASE}/stores/${storeId}/products/${productId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.inStock).toBe(true);
    expect((detail.body.variants as Array<{ id: string }>).map((v) => v.id)).toContain(
      variant.body.id,
    );

    // 7. Delivery quote at the store pin: serviceable, tier-priced.
    const quote = await call(
      'get',
      `${BASE}/stores/${storeId}/delivery-quote?latitude=${STORE_LAT}&longitude=${STORE_LNG}`,
    );
    expect(quote.status, JSON.stringify(quote.body)).toBe(200);
    expect(quote.body.fee).toBe('30.00');
    expect(quote.body.feeSource).toBe('tier');
    expect(quote.body.distanceM).toBe(0);
    if (minutes < 1439) {
      expect(quote.body.openNow).toBe(true);
      expect(quote.body.serviceable).toBe(true);
      expect(quote.body.reason).toBeNull();
    } else {
      expect(quote.body.reason).toBe('store_closed');
    }
  });
});
