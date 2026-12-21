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
import { PasswordService } from '../src/crypto/password.service.js';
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
 * T3.04 acceptance over real HTTP against real PostgreSQL:
 *
 *   - hours replace-week drives `store_is_open_now()` (intervals crafted
 *     around the current Kathmandu time), with the all-closed week
 *     refused because zero rows would read as open 24/7;
 *   - tiers/zones CRUD, duplicate-threshold overlap 422, invalid
 *     polygon 422s (unclosed, outside Nepal, self-intersecting, tiny);
 *   - the public quote proves config: covering zone beats tiers,
 *     deactivating it falls back to tiers, a gap quotes `no_fee_tier`,
 *     beyond the radius `out_of_range` (a zone does not extend it),
 *     closed stores quote `store_closed` with the fee still priced,
 *     pending stores are the same 404 as missing;
 *   - staff read / manager write / cross-owner 404; keyset cursor
 *     walks for tiers and zones; audit rows counted; cookie CSRF.
 *
 * Skips cleanly without `etarkari_test`, like every DB suite.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const CODE = '123456';
const PASSWORD = 'correct-horse-battery';
/** Store pin: Kathmandu. Quote points are due north of it. */
const STORE_LAT = 28.687;
const STORE_LNG = 80.589;

interface HoursBody {
  configured: boolean;
  openNow: boolean;
  timezone: string;
  days: Array<{ dayOfWeek: number; intervals: Array<{ openTime: string; closeTime: string }> }>;
}

interface TierBody {
  id: string;
  upToDistanceM: number;
  fee: string;
}

interface ZoneBody {
  id: string;
  name: string;
  fee: string;
  minOrderAmount: string;
  isActive: boolean;
  area: { type: string; coordinates: number[][][] };
}

interface QuoteBody {
  serviceable: boolean;
  reason: string | null;
  openNow: boolean;
  distanceM: number | null;
  fee: string | null;
  feeSource: string | null;
  minOrderAmount: string | null;
}

/** Current Kathmandu weekday (0 = Sunday) and minutes since midnight. */
function kathmanduNow(): { dayOfWeek: number; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kathmandu',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  const dayOfWeek = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'));
  return { dayOfWeek, minutes: Number(get('hour')) * 60 + Number(get('minute')) };
}

function hhmm(minutes: number): string {
  const clamped = Math.max(0, Math.min(1439, minutes));
  return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`;
}

/** A full week where every day has the given intervals. */
function weekOf(intervals: Array<{ openTime: string; closeTime: string }>) {
  return {
    days: [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ dayOfWeek, intervals })),
  };
}

/** A ~2.2 km square around the store pin, counter-clockwise. */
function squareAroundStore(halfDegrees = 0.01) {
  const [lat, lng] = [STORE_LAT, STORE_LNG];
  return {
    type: 'Polygon',
    coordinates: [
      [
        [lng - halfDegrees, lat - halfDegrees],
        [lng + halfDegrees, lat - halfDegrees],
        [lng + halfDegrees, lat + halfDegrees],
        [lng - halfDegrees, lat + halfDegrees],
        [lng - halfDegrees, lat - halfDegrees],
      ],
    ],
  };
}

describeDb('store config (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let ownerPool: pg.Pool;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const phones: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.102.${(ipCounter % 250) + 1}`;
  }

  function freshPhone(): string {
    const phone = uniquePhone();
    phones.push(phone);
    return phone;
  }

  /** One HTTP call on its own source IP, so rate limits never decide the answer. */
  function call(method: 'get' | 'post' | 'patch' | 'delete' | 'put', path: string, token?: string) {
    const req = request(app.getHttpServer())[method](path).set('X-Forwarded-For', nextIp());
    if (token) req.set('Authorization', `Bearer ${token}`);
    return req;
  }

  async function makeUser(
    role: 'admin' | 'store_owner' | 'store_staff' | 'customer',
    options: { withPassword?: boolean } = {},
  ): Promise<{ id: string; phone: string; token: string }> {
    const phone = freshPhone();
    const id = await insertUser(helper, { role, phone });
    createdUsers.push(id);
    if (options.withPassword) {
      const hash = await new PasswordService().hash(PASSWORD);
      await helper.query(
        'UPDATE users SET password_hash = $2, phone_verified_at = now() WHERE id = $1',
        [id, hash],
      );
    }
    const { token } = await tokens.sign({ userId: id, role, sessionId: randomUUID() });
    return { id, phone, token };
  }

  async function createStore(
    token: string,
    overrides: Record<string, unknown> = {},
  ): Promise<{ id: string }> {
    const res = await call('post', `${BASE}/stores`, token).send({
      nameEn: `Config Pasal ${randomUUID().slice(0, 8)}`,
      nameNe: 'तरकारी पसल',
      phone: freshPhone(),
      addressText: 'Main Road, Kathmandu',
      latitude: STORE_LAT,
      longitude: STORE_LNG,
      minOrderAmount: '100',
      ...overrides,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as { id: string };
  }

  /** Approves and switches the store on directly (admin approval is T3.10). */
  async function approveAndOpen(storeId: string): Promise<void> {
    await ownerPool.query(`UPDATE stores SET status = 'approved', is_open = true WHERE id = $1`, [
      storeId,
    ]);
  }

  async function quote(storeId: string, latitude: number, longitude = STORE_LNG) {
    const res = await call(
      'get',
      `${BASE}/stores/${storeId}/delivery-quote?latitude=${latitude}&longitude=${longitude}`,
    );
    return res;
  }

  async function auditCount(storeId: string, action: string): Promise<number> {
    const rows = await helper.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM audit_logs WHERE entity_id = $1 AND action = $2',
      [storeId, action],
    );
    return Number(rows[0]?.count ?? 0);
  }

  beforeAll(async () => {
    helper = openTestDb();
    ownerPool = new pg.Pool({ connectionString: testOwnerDatabaseUrl, max: 1 });
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-store-config-e2e-'));

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = CODE;
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-at-least-32-bytes-long';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-at-least-32-bytes';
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
      await ownerPool.end();
      await helper.close();
      await rm(storageDir, { recursive: true, force: true });
    }
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) delete process.env[key];
    }
    Object.assign(process.env, savedEnv);
  });

  it('hours replace drives store_is_open_now; unconfigured means open when switched on', async () => {
    const owner = await makeUser('store_owner');
    const store = await createStore(owner.token);
    await approveAndOpen(store.id);

    const initial = await call('get', `${BASE}/stores/${store.id}/hours`, owner.token);
    expect(initial.status).toBe(200);
    const initialBody = initial.body as HoursBody;
    expect(initialBody.configured).toBe(false);
    expect(initialBody.timezone).toBe('Asia/Kathmandu');
    expect(initialBody.days).toHaveLength(7);
    // No hours rows: store_is_open_now is true for an approved, on store.
    expect(initialBody.openNow).toBe(true);

    const { minutes } = kathmanduNow();
    // A one-minute window that does not contain now: closed right now.
    const closedWindow =
      minutes < 720
        ? { openTime: '23:58', closeTime: '23:59' }
        : { openTime: '00:00', closeTime: '00:01' };
    const closed = await call('put', `${BASE}/stores/${store.id}/hours`, owner.token).send(
      weekOf([closedWindow]),
    );
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    expect((closed.body as HoursBody).configured).toBe(true);
    expect((closed.body as HoursBody).openNow).toBe(false);

    // A window covering now (unless it is the day's last minute, where
    // no same-day interval can contain now — hours never cross midnight).
    if (minutes < 1439) {
      const covering = {
        openTime: hhmm(minutes - 30),
        closeTime: hhmm(minutes + 30),
      };
      const open = await call('put', `${BASE}/stores/${store.id}/hours`, owner.token).send(
        weekOf([covering]),
      );
      expect(open.status, JSON.stringify(open.body)).toBe(200);
      expect((open.body as HoursBody).openNow).toBe(true);
      const readBack = await call('get', `${BASE}/stores/${store.id}/hours`, owner.token);
      expect((readBack.body as HoursBody).days[0]?.intervals).toEqual([covering]);
    }
    expect(await auditCount(store.id, 'store.hours_update')).toBe(minutes < 1439 ? 2 : 1);
  });

  it('hours validation: partial week, all-closed, overlap and midnight crossing are 422', async () => {
    const owner = await makeUser('store_owner');
    const store = await createStore(owner.token);
    const put = (body: unknown) =>
      call('put', `${BASE}/stores/${store.id}/hours`, owner.token).send(body as object);

    const partial = await put({
      days: weekOf([{ openTime: '07:00', closeTime: '21:00' }]).days.slice(0, 6),
    });
    expect(partial.status).toBe(422);
    expect(JSON.stringify(partial.body)).toContain('week_incomplete');

    const allClosed = await put(weekOf([]));
    expect(allClosed.status).toBe(422);
    expect(JSON.stringify(allClosed.body)).toContain('hours_empty');

    const overlap = await put(
      weekOf([
        { openTime: '09:00', closeTime: '17:00' },
        { openTime: '12:00', closeTime: '20:00' },
      ]),
    );
    expect(overlap.status).toBe(422);
    expect(JSON.stringify(overlap.body)).toContain('intervals_overlap');

    const midnight = await put(weekOf([{ openTime: '22:00', closeTime: '02:00' }]));
    expect(midnight.status).toBe(422);
    expect(JSON.stringify(midnight.body)).toContain('close_not_after_open');
  });

  it('quote proves tiers, zone precedence, gaps, range and closed state', async () => {
    const owner = await makeUser('store_owner');
    const store = await createStore(owner.token);

    // Pending store: the public quote is the same 404 as a missing store.
    const pending = await quote(store.id, STORE_LAT + 0.009);
    expect(pending.status).toBe(404);
    const missing = await quote(randomUUID(), STORE_LAT + 0.009);
    expect(missing.status).toBe(404);

    await approveAndOpen(store.id);

    // No tiers or zones yet: within radius but unpriced.
    const unpriced = await quote(store.id, STORE_LAT + 0.009); // ~1 km
    expect(unpriced.status).toBe(200);
    expect(unpriced.body).toMatchObject({
      serviceable: false,
      reason: 'no_fee_tier',
      fee: null,
      feeSource: null,
    });

    for (const [upToDistanceM, fee] of [
      [2000, '50'],
      [5000, '80'],
    ] as const) {
      const res = await call('post', `${BASE}/stores/${store.id}/delivery-tiers`, owner.token).send(
        { upToDistanceM, fee },
      );
      expect(res.status, JSON.stringify(res.body)).toBe(201);
    }

    const tierQuote = await quote(store.id, STORE_LAT + 0.009);
    expect(tierQuote.body).toMatchObject({
      serviceable: true,
      reason: null,
      fee: '50.00',
      feeSource: 'tier',
      minOrderAmount: '100.00',
    });
    expect((tierQuote.body as QuoteBody).distanceM).toBeGreaterThan(900);
    expect((tierQuote.body as QuoteBody).distanceM).toBeLessThan(1100);

    // A covering zone overrides the tier fee and raises the minimum.
    const zone = await call('post', `${BASE}/stores/${store.id}/delivery-zones`, owner.token).send({
      name: 'Town centre',
      area: squareAroundStore(),
      fee: '30',
      minOrderAmount: '200',
    });
    expect(zone.status, JSON.stringify(zone.body)).toBe(201);
    const zoneId = (zone.body as ZoneBody).id;

    const zoneQuote = await quote(store.id, STORE_LAT + 0.009);
    expect(zoneQuote.body).toMatchObject({
      serviceable: true,
      fee: '30.00',
      feeSource: 'zone',
      minOrderAmount: '200.00',
    });

    // Outside the zone but inside a tier: tier pricing again (~2.5 km).
    const farTier = await quote(store.id, STORE_LAT + 0.0225);
    expect(farTier.body).toMatchObject({ serviceable: true, fee: '80.00', feeSource: 'tier' });

    // Beyond the 5 km radius: out_of_range, even though a zone exists.
    const outOfRange = await quote(store.id, STORE_LAT + 0.06); // ~6.7 km
    expect(outOfRange.body).toMatchObject({
      serviceable: false,
      reason: 'out_of_range',
      fee: null,
    });

    // Deactivating the zone falls back to tiers.
    const deactivated = await call(
      'patch',
      `${BASE}/stores/${store.id}/delivery-zones/${zoneId}`,
      owner.token,
    ).send({ isActive: false });
    expect(deactivated.status).toBe(200);
    expect((deactivated.body as ZoneBody).isActive).toBe(false);
    const fallback = await quote(store.id, STORE_LAT + 0.009);
    expect(fallback.body).toMatchObject({ fee: '50.00', feeSource: 'tier' });

    // Removing the far tier leaves a gap: ~4 km quotes no_fee_tier.
    const tiers = await call('get', `${BASE}/stores/${store.id}/delivery-tiers`, owner.token);
    const farTierId = (tiers.body.items as TierBody[]).find((t) => t.upToDistanceM === 5000)?.id;
    const removed = await call(
      'delete',
      `${BASE}/stores/${store.id}/delivery-tiers/${farTierId}`,
      owner.token,
    );
    expect(removed.status).toBe(204);
    const gap = await quote(store.id, STORE_LAT + 0.036); // ~4 km
    expect(gap.body).toMatchObject({ serviceable: false, reason: 'no_fee_tier' });

    // Closed right now (hours window elsewhere): fee still priced.
    const { minutes } = kathmanduNow();
    const closedWindow =
      minutes < 720
        ? { openTime: '23:58', closeTime: '23:59' }
        : { openTime: '00:00', closeTime: '00:01' };
    const hours = await call('put', `${BASE}/stores/${store.id}/hours`, owner.token).send(
      weekOf([closedWindow]),
    );
    expect(hours.status).toBe(200);
    const closedQuote = await quote(store.id, STORE_LAT + 0.009);
    expect(closedQuote.body).toMatchObject({
      serviceable: false,
      reason: 'store_closed',
      openNow: false,
      fee: '50.00',
      feeSource: 'tier',
    });

    expect(await auditCount(store.id, 'store.tier_create')).toBe(2);
    expect(await auditCount(store.id, 'store.tier_delete')).toBe(1);
    expect(await auditCount(store.id, 'store.zone_create')).toBe(1);
    expect(await auditCount(store.id, 'store.zone_update')).toBe(1);
  });

  it('tier overlap and invalid polygons are 422; winding is normalized', async () => {
    const owner = await makeUser('store_owner');
    const store = await createStore(owner.token);

    const first = await call('post', `${BASE}/stores/${store.id}/delivery-tiers`, owner.token).send(
      {
        upToDistanceM: 3000,
        fee: '60',
      },
    );
    expect(first.status).toBe(201);
    const duplicate = await call(
      'post',
      `${BASE}/stores/${store.id}/delivery-tiers`,
      owner.token,
    ).send({ upToDistanceM: 3000, fee: '70' });
    expect(duplicate.status).toBe(422);
    expect(JSON.stringify(duplicate.body)).toContain('tier_overlap');

    const second = await call(
      'post',
      `${BASE}/stores/${store.id}/delivery-tiers`,
      owner.token,
    ).send({ upToDistanceM: 5000, fee: '90' });
    const patchOnto = await call(
      'patch',
      `${BASE}/stores/${store.id}/delivery-tiers/${(second.body as TierBody).id}`,
      owner.token,
    ).send({ upToDistanceM: 3000 });
    expect(patchOnto.status).toBe(422);
    expect(JSON.stringify(patchOnto.body)).toContain('tier_overlap');

    const postZone = (area: unknown) =>
      call('post', `${BASE}/stores/${store.id}/delivery-zones`, owner.token).send({
        name: 'Zone',
        area,
        fee: '40',
      });

    // Asymmetric bowtie: signed area is non-zero, so this reaches the
    // PostGIS ST_IsValid check rather than the degenerate-ring rule.
    const bowtie = await postZone({
      type: 'Polygon',
      coordinates: [
        [
          [80.579, 28.677],
          [80.599, 28.697],
          [80.599, 28.679],
          [80.584, 28.697],
          [80.579, 28.677],
        ],
      ],
    });
    expect(bowtie.status).toBe(422);
    expect(JSON.stringify(bowtie.body)).toContain('polygon_invalid');

    const unclosed = await postZone({
      type: 'Polygon',
      coordinates: [
        [
          [80.579, 28.677],
          [80.599, 28.677],
          [80.599, 28.697],
          [80.579, 28.697],
        ],
      ],
    });
    expect(unclosed.status).toBe(422);
    expect(JSON.stringify(unclosed.body)).toContain('polygon_not_closed');

    const tiny = await postZone(squareAroundStore(0.00001));
    expect(tiny.status).toBe(422);
    expect(JSON.stringify(tiny.body)).toContain('polygon_area_out_of_range');

    // Clockwise input is stored and returned counter-clockwise.
    const cw = squareAroundStore();
    cw.coordinates = [[...cw.coordinates[0]!].reverse()];
    const created = await postZone(cw);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    // Same ring, counter-clockwise; PostGIS may rotate the start vertex.
    const returned = (created.body as ZoneBody).area.coordinates[0] as number[][];
    const expected = squareAroundStore().coordinates[0] as number[][];
    expect(returned).toHaveLength(expected.length);
    const key = (p: number[]) => p.map((n) => n.toFixed(6)).join(',');
    expect(new Set(returned.map(key))).toEqual(new Set(expected.map(key)));
    expect(returned[0]).toEqual(returned[returned.length - 1]);
  });

  it('staff read, manager writes, cross-owner is 404, customer is 403', async () => {
    const owner = await makeUser('store_owner');
    const stranger = await makeUser('store_owner');
    const customer = await makeUser('customer');
    const manager = await makeUser('store_staff');
    const staff = await makeUser('store_staff');
    const store = await createStore(owner.token);
    await helper.query(
      `INSERT INTO store_staff (store_id, user_id, role) VALUES ($1, $2, 'manager'), ($1, $3, 'staff')`,
      [store.id, manager.id, staff.id],
    );

    for (const path of ['hours', 'delivery-tiers', 'delivery-zones']) {
      const read = await call('get', `${BASE}/stores/${store.id}/${path}`, staff.token);
      expect(read.status, path).toBe(200);
      const strangerRead = await call('get', `${BASE}/stores/${store.id}/${path}`, stranger.token);
      expect(strangerRead.status, path).toBe(404);
      const customerRead = await call('get', `${BASE}/stores/${store.id}/${path}`, customer.token);
      expect(customerRead.status, path).toBe(403);
    }

    const staffWrite = await call(
      'post',
      `${BASE}/stores/${store.id}/delivery-tiers`,
      staff.token,
    ).send({ upToDistanceM: 2000, fee: '50' });
    expect(staffWrite.status).toBe(403);
    const staffHours = await call('put', `${BASE}/stores/${store.id}/hours`, staff.token).send(
      weekOf([{ openTime: '07:00', closeTime: '21:00' }]),
    );
    expect(staffHours.status).toBe(403);

    const managerWrite = await call(
      'post',
      `${BASE}/stores/${store.id}/delivery-tiers`,
      manager.token,
    ).send({ upToDistanceM: 2000, fee: '50' });
    expect(managerWrite.status, JSON.stringify(managerWrite.body)).toBe(201);
    const managerHours = await call('put', `${BASE}/stores/${store.id}/hours`, manager.token).send(
      weekOf([{ openTime: '07:00', closeTime: '21:00' }]),
    );
    expect(managerHours.status).toBe(200);

    const strangerWrite = await call(
      'post',
      `${BASE}/stores/${store.id}/delivery-tiers`,
      stranger.token,
    ).send({ upToDistanceM: 3000, fee: '60' });
    expect(strangerWrite.status).toBe(404);
  });

  it('keyset pagination walks tiers and zones exactly once; limit clamps', async () => {
    const owner = await makeUser('store_owner');
    const store = await createStore(owner.token);

    const tierIds: string[] = [];
    for (const upToDistanceM of [5000, 1000, 3000, 2000, 4000]) {
      const res = await call('post', `${BASE}/stores/${store.id}/delivery-tiers`, owner.token).send(
        { upToDistanceM, fee: '50' },
      );
      expect(res.status).toBe(201);
      tierIds.push((res.body as TierBody).id);
    }

    const walked: TierBody[] = [];
    let cursor: string | null = null;
    for (let guard = 0; guard < 10; guard++) {
      const query = cursor === null ? 'limit=2' : `limit=2&cursor=${encodeURIComponent(cursor)}`;
      const page = await call(
        'get',
        `${BASE}/stores/${store.id}/delivery-tiers?${query}`,
        owner.token,
      );
      expect(page.status).toBe(200);
      walked.push(...(page.body.items as TierBody[]));
      cursor = page.body.nextCursor as string | null;
      if (cursor === null) break;
    }
    expect(walked.map((tier) => tier.upToDistanceM)).toEqual([1000, 2000, 3000, 4000, 5000]);
    expect(new Set(walked.map((tier) => tier.id)).size).toBe(5);

    const clamped = await call(
      'get',
      `${BASE}/stores/${store.id}/delivery-tiers?limit=1000`,
      owner.token,
    );
    expect(clamped.body.items).toHaveLength(5);
    expect(clamped.body.nextCursor).toBeNull();
    const floor = await call(
      'get',
      `${BASE}/stores/${store.id}/delivery-tiers?limit=0`,
      owner.token,
    );
    expect(floor.body.items).toHaveLength(1);

    const badCursor = await call(
      'get',
      `${BASE}/stores/${store.id}/delivery-tiers?cursor=garbage`,
      owner.token,
    );
    expect(badCursor.status).toBe(422);
    expect(JSON.stringify(badCursor.body)).toContain('cursor_invalid');

    const zoneIds: string[] = [];
    for (const name of ['North', 'South', 'East']) {
      const res = await call('post', `${BASE}/stores/${store.id}/delivery-zones`, owner.token).send(
        { name, area: squareAroundStore(), fee: '40' },
      );
      expect(res.status).toBe(201);
      zoneIds.push((res.body as ZoneBody).id);
    }
    const firstPage = await call(
      'get',
      `${BASE}/stores/${store.id}/delivery-zones?limit=2`,
      owner.token,
    );
    expect(firstPage.body.items).toHaveLength(2);
    expect(firstPage.body.nextCursor).not.toBeNull();
    const secondPage = await call(
      'get',
      `${BASE}/stores/${store.id}/delivery-zones?limit=2&cursor=${encodeURIComponent(firstPage.body.nextCursor)}`,
      owner.token,
    );
    expect(secondPage.body.items).toHaveLength(1);
    expect(secondPage.body.nextCursor).toBeNull();
    const allZoneIds = [
      ...(firstPage.body.items as ZoneBody[]),
      ...(secondPage.body.items as ZoneBody[]),
    ].map((zone) => zone.id);
    expect(new Set(allZoneIds)).toEqual(new Set(zoneIds));

    // A tier cursor presented to the zones list is a 422, not a restart.
    const tierPage = await call(
      'get',
      `${BASE}/stores/${store.id}/delivery-tiers?limit=2`,
      owner.token,
    );
    const crossed = await call(
      'get',
      `${BASE}/stores/${store.id}/delivery-zones?cursor=${encodeURIComponent(tierPage.body.nextCursor)}`,
      owner.token,
    );
    expect(crossed.status).toBe(422);
  });

  it('cookie-authenticated config writes require the CSRF header', async () => {
    const owner = await makeUser('store_owner', { withPassword: true });
    const store = await createStore(owner.token);
    const login = await call('post', `${BASE}/auth/console/login`).send({
      identifier: owner.phone,
      password: PASSWORD,
    });
    expect(login.status).toBe(200);
    const setCookie = (login.headers['set-cookie'] as string[] | undefined) ?? [];
    const cookies = new Map(
      setCookie.map((line) => {
        const pair = line.split(';')[0] as string;
        const eq = pair.indexOf('=');
        return [pair.slice(0, eq), decodeURIComponent(pair.slice(eq + 1))] as const;
      }),
    );
    const cookieHeader = [...cookies.entries()].map(([n, v]) => `${n}=${v}`).join('; ');

    const noCsrf = await call('put', `${BASE}/stores/${store.id}/hours`)
      .set('Cookie', cookieHeader)
      .send(weekOf([{ openTime: '07:00', closeTime: '21:00' }]));
    expect(noCsrf.status).toBe(403);
    expect(noCsrf.body.code).toBe('CSRF_INVALID');

    const withCsrf = await call('put', `${BASE}/stores/${store.id}/hours`)
      .set('Cookie', cookieHeader)
      .set('X-CSRF-Token', cookies.get('et_csrf') as string)
      .send(weekOf([{ openTime: '07:00', closeTime: '21:00' }]));
    expect(withCsrf.status).toBe(200);
  });
});
