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
 * T4.01 acceptance over real HTTP against real PostgreSQL:
 *
 *   - seeded-like fixtures around one customer point: serviceable at
 *     ~1 km (zone-priced), closed-but-serviceable nearer yet listed
 *     after the open store, tier-less `no_fee_tier`, beyond-radius
 *     `out_of_range` inside the 10 km discovery window, beyond-window
 *     absent, suspended/pending absent;
 *   - point-less listing by rating with quote fields null;
 *   - query substring (wildcards literal) and category subtree
 *     filter (active products only);
 *   - keyset pagination walk, exact-once, cross-ordering cursor 422;
 *   - slug detail (hours grid, tiers, zone summary, no commission)
 *     with pending/suspended/missing the same 404;
 *   - route precedence: `/stores/mine` and `/stores/:id` still reach
 *     the console handlers (401 anonymous, 200 owner), and no public
 *     cache header rides those authenticated answers.
 *
 * Fixtures carry a unique token in name/slug and every list call
 * filters by it, so the suite is exact on a shared test database.
 * Skips cleanly without `etarkari_test`, like every DB suite.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const CODE = '123456';
/** Customer point: Kathmandu. Fixture stores sit due north of it. */
const POINT_LAT = 28.687;
const POINT_LNG = 80.589;
/** ~1 km of latitude. */
const KM = 0.009;

interface ListItem {
  id: string;
  slug: string;
  nameEn: string;
  ratingAvg: string;
  ratingCount: number;
  distanceM: number | null;
  serviceable: boolean | null;
  reason: string | null;
  fee: string | null;
  feeSource: string | null;
  minOrderAmount: string;
  freeDeliveryAbove: string | null;
  openNow: boolean;
  isOpen: boolean;
  [key: string]: unknown;
}

interface ListBody {
  items: ListItem[];
  nextCursor: string | null;
}

describeDb('store discovery (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const phones: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;

  const token = `disc${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  const ids: Record<string, string> = {};
  let ownerToken = '';
  let customerToken = '';
  let parentCategoryId = '';
  let childCategoryId = '';

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.103.${(ipCounter % 250) + 1}`;
  }

  function call(path: string, auth?: string) {
    const req = request(app.getHttpServer()).get(path).set('X-Forwarded-For', nextIp());
    if (auth) req.set('Authorization', `Bearer ${auth}`);
    return req;
  }

  function listQuery(extra: Record<string, string> = {}): string {
    const params = new URLSearchParams({ query: token, ...extra });
    return `${BASE}/stores?${params.toString()}`;
  }

  function nearQuery(extra: Record<string, string> = {}): string {
    return listQuery({
      latitude: String(POINT_LAT),
      longitude: String(POINT_LNG),
      ...extra,
    });
  }

  async function insertStore(
    key: string,
    options: {
      latOffsetKm: number;
      status?: string;
      isOpen?: boolean;
      ratingAvg?: string;
      ratingCount?: number;
      tiers?: Array<[number, string]>;
    },
  ): Promise<string> {
    const rows = await helper.query<{ id: string }>(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text,
                           district, municipality, ward_no, location, status, is_open,
                           min_order_amount, free_delivery_above, max_delivery_distance_m,
                           rating_avg, rating_count)
       VALUES ($1, $2, 'तरकारी पसल', $3, $4, 'Main Road, Kathmandu',
               'Kathmandu', 'Kathmandu', 1,
               ST_SetSRID(ST_MakePoint($6, $5), 4326)::geography, $7, $8,
               200, 1000, 5000, $9, $10)
       RETURNING id`,
      [
        ids.owner,
        `Discovery ${token} ${key}`,
        `${token}-${key}`,
        uniquePhone(),
        POINT_LAT + options.latOffsetKm * KM,
        POINT_LNG,
        options.status ?? 'approved',
        options.isOpen ?? true,
        options.ratingAvg ?? '0',
        options.ratingCount ?? 0,
      ],
    );
    const id = rows[0].id;
    ids[key] = id;
    for (const [upTo, fee] of options.tiers ?? []) {
      await helper.query(
        'INSERT INTO delivery_fee_tiers (store_id, up_to_distance_m, fee) VALUES ($1, $2, $3)',
        [id, upTo, fee],
      );
    }
    return id;
  }

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-discovery-e2e-'));

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = CODE;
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
    process.env.STORAGE_PROVIDER = 'local';
    process.env.STORAGE_LOCAL_DIR = storageDir;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    (app as unknown as { set: (key: string, value: unknown) => void }).set('trust proxy', 1);
    app.setGlobalPrefix(API_GLOBAL_PREFIX, { exclude: [...GLOBAL_PREFIX_EXEMPT_ROUTES] });
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    tokens = app.get(TokenService);

    const ownerPhone = uniquePhone();
    phones.push(ownerPhone);
    ids.owner = await insertUser(helper, { role: 'store_owner', phone: ownerPhone });
    createdUsers.push(ids.owner);
    ownerToken = (
      await tokens.sign({ userId: ids.owner, role: 'store_owner', sessionId: randomUUID() })
    ).token;
    const customerPhone = uniquePhone();
    phones.push(customerPhone);
    const customerId = await insertUser(helper, { role: 'customer', phone: customerPhone });
    createdUsers.push(customerId);
    customerToken = (
      await tokens.sign({ userId: customerId, role: 'customer', sessionId: randomUUID() })
    ).token;

    // Open + priced at ~1 km, zone covering the customer point.
    const open = await insertStore('open', {
      latOffsetKm: 1,
      ratingAvg: '4.50',
      ratingCount: 12,
      tiers: [
        [2000, '30'],
        [5000, '60'],
      ],
    });
    const half = 0.01;
    await helper.query(
      `INSERT INTO delivery_zones (store_id, name, area, fee, min_order_amount)
       VALUES ($1, 'Central', ST_SetSRID(ST_GeomFromText($2), 4326)::geography, 45, 500)`,
      [
        open,
        `POLYGON((${POINT_LNG - half} ${POINT_LAT - half}, ${POINT_LNG + half} ${POINT_LAT - half}, ` +
          `${POINT_LNG + half} ${POINT_LAT + half}, ${POINT_LNG - half} ${POINT_LAT + half}, ` +
          `${POINT_LNG - half} ${POINT_LAT - half}))`,
      ],
    );
    // No hours rows on the open store: approved + switched on reads
    // as open around the clock, so the list verdict is time-proof.
    // Closed but priced, nearer than the open store.
    await insertStore('closed', {
      latOffsetKm: 0.5,
      isOpen: false,
      ratingAvg: '4.90',
      ratingCount: 5,
      tiers: [[5000, '25']],
    });
    // Open, in radius, no tiers and no zones. Hours live here so the
    // detail grid is proven without making the open store time-bound.
    const notier = await insertStore('notier', {
      latOffsetKm: 2,
      ratingAvg: '4.50',
      ratingCount: 30,
    });
    await helper.query(
      `INSERT INTO store_hours (store_id, day_of_week, open_time, close_time)
       VALUES ($1, 1, '07:00', '21:00')`,
      [notier],
    );
    // Open, ~7 km: beyond its 5 km radius, inside the discovery window.
    await insertStore('outrange', {
      latOffsetKm: 7,
      ratingAvg: '3.00',
      ratingCount: 3,
      tiers: [[5000, '60']],
    });
    // ~20 km: beyond the window for a 5 km-radius store.
    await insertStore('far', {
      latOffsetKm: 20,
      ratingAvg: '5.00',
      ratingCount: 1,
      tiers: [[5000, '60']],
    });
    await insertStore('suspended', {
      latOffsetKm: 0,
      status: 'suspended',
      isOpen: false,
      tiers: [[5000, '10']],
    });
    await insertStore('pending', {
      latOffsetKm: 0,
      status: 'pending',
      isOpen: false,
      tiers: [[5000, '10']],
    });

    // Category subtree: parent -> child; active product in the child
    // for the open store, inactive-only for the closed store.
    const parent = await helper.query<{ id: string }>(
      `INSERT INTO categories (name_en, name_ne, slug) VALUES ($1, 'तरकारी', $2) RETURNING id`,
      [`Discovery ${token} parent`, `${token}-parent`],
    );
    parentCategoryId = parent[0].id;
    const child = await helper.query<{ id: string }>(
      `INSERT INTO categories (parent_id, name_en, name_ne, slug)
       VALUES ($1, $2, 'पात', $3) RETURNING id`,
      [parentCategoryId, `Discovery ${token} child`, `${token}-child`],
    );
    childCategoryId = child[0].id;
    await helper.query(
      `INSERT INTO products (store_id, category_id, name_en, name_ne, base_unit, is_active)
       VALUES ($1, $2, $3, 'पालुङ्गो', 'bunch', true), ($4, $2, $5, 'काउली', 'piece', false)`,
      [ids.open, childCategoryId, `Spinach ${token}`, ids.closed, `Cauliflower ${token}`],
    );
  });

  afterAll(async () => {
    await app?.close();
    if (helper !== undefined) {
      for (const phone of phones) {
        await helper
          .query('DELETE FROM otp_codes WHERE phone = $1', [phone])
          .catch(() => undefined);
      }
      await releaseUsers(helper, createdUsers);
      await helper.close();
      await rm(storageDir, { recursive: true, force: true });
    }
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) delete process.env[key];
    }
    Object.assign(process.env, savedEnv);
  });

  it('quotes and orders by bucket then distance; non-approved and beyond-window absent', async () => {
    const res = await call(nearQuery());
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.headers['cache-control']).toContain('public, max-age=30');
    expect(res.headers['ratelimit-limit']).toBeDefined();
    const body = res.body as ListBody;
    expect(body.items.map((item) => item.slug)).toEqual([
      `${token}-open`,
      `${token}-closed`,
      `${token}-notier`,
      `${token}-outrange`,
    ]);
    const [open, closed, notier, outrange] = body.items as [ListItem, ListItem, ListItem, ListItem];
    // ~1 km, zone-priced: zone fee and raised minimum win over tiers.
    expect(open.distanceM).toBeGreaterThan(900);
    expect(open.distanceM).toBeLessThan(1100);
    expect(open).toMatchObject({
      serviceable: true,
      reason: null,
      fee: '45.00',
      feeSource: 'zone',
      minOrderAmount: '500.00',
      freeDeliveryAbove: '1000.00',
      openNow: true,
      isOpen: true,
      ratingAvg: '4.50',
      ratingCount: 12,
    });
    expect(open).not.toHaveProperty('commissionRate');
    expect(open).not.toHaveProperty('ownerId');
    // Nearer, but closed: after the open store, fee still priced.
    expect(closed.distanceM as number).toBeLessThan(open.distanceM as number);
    expect(closed).toMatchObject({
      serviceable: false,
      reason: 'store_closed',
      fee: '25.00',
      feeSource: 'tier',
      openNow: false,
      isOpen: false,
    });
    // openNow is not asserted: this store carries the hours fixture,
    // so it depends on the clock — and `no_fee_tier` must win either
    // way (config reasons beat store_closed).
    expect(notier).toMatchObject({
      serviceable: false,
      reason: 'no_fee_tier',
      fee: null,
      feeSource: null,
      minOrderAmount: '200.00',
    });
    expect(outrange).toMatchObject({
      serviceable: false,
      reason: 'out_of_range',
      fee: null,
      openNow: true,
    });
    expect(outrange.distanceM).toBeGreaterThan(6000);
  });

  it('point-less list orders by rating and leaves quote fields null', async () => {
    const res = await call(listQuery());
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const body = res.body as ListBody;
    // far (5.00) is listed point-less; 4.50 tie breaks on count.
    expect(body.items.map((item) => item.slug)).toEqual([
      `${token}-far`,
      `${token}-closed`,
      `${token}-notier`,
      `${token}-open`,
      `${token}-outrange`,
    ]);
    for (const item of body.items) {
      expect(item.distanceM).toBeNull();
      expect(item.serviceable).toBeNull();
      expect(item.reason).toBeNull();
      expect(item.fee).toBeNull();
      expect(item.minOrderAmount).toBe('200.00');
    }
  });

  it('query wildcards are literal and category filters roll up the subtree', async () => {
    const wildcard = await call(listQuery({ query: `${token}%` }));
    expect(wildcard.status).toBe(200);
    expect((wildcard.body as ListBody).items).toEqual([]);

    const byParent = await call(nearQuery({ categoryId: parentCategoryId }));
    expect((byParent.body as ListBody).items.map((item) => item.slug)).toEqual([`${token}-open`]);
    const byChild = await call(nearQuery({ categoryId: childCategoryId }));
    expect((byChild.body as ListBody).items.map((item) => item.slug)).toEqual([`${token}-open`]);
    const unknown = await call(nearQuery({ categoryId: randomUUID() }));
    expect((unknown.body as ListBody).items).toEqual([]);
  });

  it('keyset walk is exact-once and cursors do not cross orderings', async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    let geoCursor = '';
    do {
      const res = await call(nearQuery({ limit: '2', ...(cursor ? { cursor } : {}) }));
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const body = res.body as ListBody;
      seen.push(...body.items.map((item) => item.slug));
      cursor = body.nextCursor;
      if (geoCursor === '' && cursor !== null) geoCursor = cursor;
    } while (cursor !== null);
    expect(seen).toEqual([
      `${token}-open`,
      `${token}-closed`,
      `${token}-notier`,
      `${token}-outrange`,
    ]);

    const crossed = await call(listQuery({ cursor: geoCursor }));
    expect(crossed.status).toBe(422);
    const garbage = await call(nearQuery({ cursor: 'not-a-cursor!!' }));
    expect(garbage.status).toBe(422);
  });

  it('validates the point pair and Nepal bounds', async () => {
    const half = await call(listQuery({ latitude: String(POINT_LAT) }));
    expect(half.status).toBe(422);
    const outside = await call(listQuery({ latitude: '10', longitude: String(POINT_LNG) }));
    expect(outside.status).toBe(422);
    const unknownParam = await call(`${listQuery()}&bogus=1`);
    expect(unknownParam.status).toBe(422);
  });

  it('slug detail carries hours, tiers and zone summary without commission', async () => {
    const res = await call(`${BASE}/stores/${token}-open`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.headers['cache-control']).toContain('public, max-age=30');
    const body = res.body as Record<string, unknown>;
    expect(body).toMatchObject({
      slug: `${token}-open`,
      maxDeliveryDistanceM: 5000,
      minOrderAmount: '200.00',
      timezone: 'Asia/Kathmandu',
    });
    expect(body).not.toHaveProperty('commissionRate');
    expect(body).not.toHaveProperty('ownerId');
    const hours = body.hours as { configured: boolean; days: Array<{ intervals: unknown[] }> };
    expect(hours.configured).toBe(false);
    expect(hours.days).toHaveLength(7);
    expect(hours.days.every((day) => day.intervals.length === 0)).toBe(true);

    const notier = await call(`${BASE}/stores/${token}-notier`);
    expect(notier.status).toBe(200);
    const notierHours = notier.body.hours as {
      configured: boolean;
      days: Array<{ intervals: unknown[] }>;
    };
    expect(notierHours.configured).toBe(true);
    expect(notierHours.days[1]?.intervals).toEqual([{ openTime: '07:00', closeTime: '21:00' }]);
    expect(notier.body.deliveryTiers).toEqual([]);
    expect(body.deliveryTiers).toEqual([
      { upToDistanceM: 2000, fee: '30.00' },
      { upToDistanceM: 5000, fee: '60.00' },
    ]);
    expect(body.deliveryZones).toEqual([
      expect.objectContaining({ name: 'Central', fee: '45.00', minOrderAmount: '500.00' }),
    ]);
    expect(body.latitude as number).toBeCloseTo(POINT_LAT + KM, 5);
    expect(body.longitude as number).toBeCloseTo(POINT_LNG, 5);
  });

  it('pending, suspended and missing slugs are the same 404', async () => {
    for (const slug of [`${token}-pending`, `${token}-suspended`, `${token}-missing`]) {
      const res = await call(`${BASE}/stores/${slug}`);
      expect(res.status, slug).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    }
  });

  it('by-id read resolves an approved store to its slug profile (T8.04)', async () => {
    const res = await call(`${BASE}/stores/by-id/${ids.open}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.headers['cache-control']).toContain('public, max-age=30');
    expect(res.body).toMatchObject({ id: ids.open, slug: `${token}-open` });
    expect(res.body).not.toHaveProperty('commissionRate');
    expect(res.body).not.toHaveProperty('ownerId');

    // Non-approved, missing and malformed ids are the same 404 as
    // by slug — the by-id read is not an oracle for pending stores.
    for (const id of [ids.pending, ids.suspended, randomUUID(), 'not-a-uuid']) {
      const missing = await call(`${BASE}/stores/by-id/${id}`);
      expect(missing.status, id).toBe(404);
      expect(missing.body.code).toBe('NOT_FOUND');
    }
  });

  it('console segments fall through: mine and :id keep their audiences', async () => {
    const mineAnon = await call(`${BASE}/stores/mine`);
    expect(mineAnon.status).toBe(401);
    const mine = await call(`${BASE}/stores/mine`, ownerToken);
    expect(mine.status, JSON.stringify(mine.body)).toBe(200);
    expect(mine.headers['cache-control'] ?? '').not.toContain('public');
    const mineSlugs = (mine.body as Array<{ slug: string }>).map((store) => store.slug);
    expect(mineSlugs).toContain(`${token}-open`);

    const byIdAnon = await call(`${BASE}/stores/${ids.open}`);
    expect(byIdAnon.status).toBe(401);
    const byIdCustomer = await call(`${BASE}/stores/${ids.open}`, customerToken);
    expect(byIdCustomer.status).toBe(403);
    const byId = await call(`${BASE}/stores/${ids.open}`, ownerToken);
    expect(byId.status, JSON.stringify(byId.body)).toBe(200);
    expect(byId.body.slug).toBe(`${token}-open`);
    expect(byId.body.commissionRate).toBeDefined();
    expect(byId.headers['cache-control'] ?? '').not.toContain('public');
  });
});
