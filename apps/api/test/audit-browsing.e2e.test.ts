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
 * T7.05 acceptance over real HTTP against real PostgreSQL:
 *
 *   - perform real actions (settings PATCH, banner create,
 *     store approve) and find their audit rows through the
 *     admin list's entity/action/actor/date filters — the API
 *     decision rows and the DB-trigger snapshots alike;
 *   - keyset pagination walks a filtered set exactly once,
 *     newest first;
 *   - the owner (and a manager) reads their own store's trail
 *     and only their own store's entities; plain staff 403,
 *     cross-store 404, admin allowed, missing store 404;
 *   - a planted row carrying secret/PII keys is redacted on
 *     read, the planted values nowhere in the body;
 *   - non-admin admin-audit 403, anonymous 401, unknown
 *     action/entity type and garbage cursor 422.
 *
 * Settings are global state: the support-phone flip is
 * restored in the same test and again in `afterAll` (the
 * admin-settings precedent). The banner is created inactive
 * and deleted afterwards. Planted audit rows stay — the
 * trail is append-only evidence, and every filter here is
 * scoped to this run's fresh actors/entities so they cannot
 * disturb another suite. Skips cleanly without
 * `etarkari_test`.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const CODE = '123456';
const RUN = randomUUID().slice(0, 8);
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(100, 3),
]);

interface AuditEntryBody {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  actor: {
    id: string;
    role: string;
    fullName: string;
    phoneMasked: string;
  } | null;
  oldData: Record<string, unknown> | null;
  newData: Record<string, unknown> | null;
  createdAt: string;
}
interface AuditPageBody {
  items: AuditEntryBody[];
  nextCursor: string | null;
}

describeDb('audit browsing (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let ownerPool: pg.Pool;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const phones: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;

  let admin: { id: string; token: string };
  let customer: { id: string; token: string };
  let ownerA: { id: string; token: string };
  let ownerB: { id: string; token: string };
  let manager: { id: string; token: string };
  let plainStaff: { id: string; token: string };
  let storeA: string;
  let storeB: string;
  let productA: string;
  let productB: string;
  let bannerId: string | undefined;
  let supportPhoneBefore: string | undefined;

  function call(method: 'get' | 'post' | 'patch' | 'put' | 'delete', path: string, token?: string) {
    ipCounter += 1;
    const req = request(app.getHttpServer())
      [method](path)
      .set('X-Forwarded-For', `198.51.106.${(ipCounter % 250) + 1}`);
    if (token) req.set('Authorization', `Bearer ${token}`);
    return req;
  }

  async function makeUser(
    role: 'admin' | 'store_owner' | 'store_staff' | 'customer',
  ): Promise<{ id: string; token: string }> {
    const phone = uniquePhone();
    phones.push(phone);
    const id = await insertUser(helper, { role, phone });
    createdUsers.push(id);
    const { token } = await tokens.sign({
      userId: id,
      role,
      sessionId: randomUUID(),
    });
    return { id, token };
  }

  async function makeStore(ownerId: string, label: string): Promise<string> {
    const store = await ownerPool.query<{ id: string }>(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text,
                           location, status, is_open)
       VALUES ($1, $2, $2, $3, '+9779800000005', 'Main Road',
               ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography,
               'approved', false)
       RETURNING id`,
      [ownerId, `Audit ${label} ${RUN}`, `audit-${label}-${RUN}`],
    );
    return store.rows[0]?.id as string;
  }

  async function makeProduct(storeId: string, label: string): Promise<string> {
    const product = await ownerPool.query<{ id: string }>(
      `INSERT INTO products (store_id, name_en, name_ne, base_unit, is_active)
       VALUES ($1, $2, 'तरकारी', 'kg', false) RETURNING id`,
      [storeId, `Audit Tomato ${label} ${RUN}`],
    );
    return product.rows[0]?.id as string;
  }

  /** Plants one audit row as the owner role (the app role may insert too). */
  async function plantAudit(
    actorId: string | null,
    action: string,
    entityType: string,
    entityId: string | null,
    newData: Record<string, unknown>,
  ): Promise<string> {
    const rows = await ownerPool.query<{ id: string }>(
      `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, new_data)
       VALUES ($1, $2, $3, $4, $5::jsonb) RETURNING id::text AS id`,
      [actorId, action, entityType, entityId, JSON.stringify(newData)],
    );
    return rows.rows[0]?.id as string;
  }

  async function adminAudit(query: string): Promise<AuditPageBody> {
    const res = await call('get', `${BASE}/admin/audit?${query}`, admin.token);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as AuditPageBody;
  }

  beforeAll(async () => {
    helper = openTestDb();
    ownerPool = new pg.Pool({ connectionString: testOwnerDatabaseUrl, max: 1 });
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-audit-e2e-'));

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

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    (app as unknown as { set: (key: string, value: unknown) => void }).set('trust proxy', 1);
    app.setGlobalPrefix(API_GLOBAL_PREFIX, {
      exclude: [...GLOBAL_PREFIX_EXEMPT_ROUTES],
    });
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    tokens = app.get(TokenService);

    admin = await makeUser('admin');
    customer = await makeUser('customer');
    ownerA = await makeUser('store_owner');
    ownerB = await makeUser('store_owner');
    manager = await makeUser('store_staff');
    plainStaff = await makeUser('store_staff');

    storeA = await makeStore(ownerA.id, 'a');
    storeB = await makeStore(ownerB.id, 'b');
    productA = await makeProduct(storeA, 'a');
    productB = await makeProduct(storeB, 'b');
    await ownerPool.query(
      `INSERT INTO store_staff (store_id, user_id, role)
       VALUES ($1, $2, 'manager'), ($1, $3, 'staff')`,
      [storeA, manager.id, plainStaff.id],
    );
  });

  afterAll(async () => {
    // Restore the support phone whatever the flip test left.
    if (supportPhoneBefore !== undefined && admin) {
      await call('patch', `${BASE}/admin/settings`, admin.token)
        .send({ support_phone: supportPhoneBefore })
        .catch(() => undefined);
    }
    if (bannerId) {
      await ownerPool.query('DELETE FROM banners WHERE id = $1', [bannerId]).catch(() => undefined);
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

  it('finds a settings patch, a banner create and a store approve by filter', async () => {
    // Settings patch (restored in-test; support phone is the
    // one flip with no order-flow side effects).
    const settingsRes = await call('get', `${BASE}/admin/settings`, admin.token);
    expect(settingsRes.status, JSON.stringify(settingsRes.body)).toBe(200);
    const settings = (
      settingsRes.body as {
        settings: Array<{ key: string; value: unknown }>;
      }
    ).settings;
    supportPhoneBefore = String(
      settings.find((entry) => entry.key === 'support_phone')?.value ?? '',
    );
    const flipped = supportPhoneBefore === '+9779812345678' ? '' : '+9779812345678';
    try {
      const patch = await call('patch', `${BASE}/admin/settings`, admin.token).send({
        support_phone: flipped,
      });
      expect(patch.status, JSON.stringify(patch.body)).toBe(200);
    } finally {
      const restore = await call('patch', `${BASE}/admin/settings`, admin.token).send({
        support_phone: supportPhoneBefore,
      });
      expect(restore.status, JSON.stringify(restore.body)).toBe(200);
    }

    const settingsPage = await adminAudit(
      `action=settings.update&actorId=${admin.id}&entityType=settings`,
    );
    expect(settingsPage.items.length).toBeGreaterThanOrEqual(1);
    const settingsRow = settingsPage.items[0] as AuditEntryBody;
    expect(settingsRow.actor?.id).toBe(admin.id);
    expect(settingsRow.actor?.role).toBe('admin');
    expect(settingsRow.actor?.phoneMasked).toMatch(/^\*\*\*|\+977\*{6}\d{4}$/);
    expect(settingsRow.newData).toHaveProperty('support_phone');

    // Banner create (inactive, so the public carousel never sees it).
    const grant = await call('post', `${BASE}/me/uploads`, admin.token).send({
      purpose: 'banner_image',
      contentType: 'image/png',
      sizeBytes: PNG.length,
    });
    expect(grant.status, JSON.stringify(grant.body)).toBe(201);
    const put = await call('put', grant.body.uploadUrl as string, admin.token)
      .set('Content-Type', 'image/png')
      .send(PNG);
    expect(put.status).toBe(200);
    const confirm = await call(
      'post',
      `${BASE}/me/uploads/${grant.body.uploadId as string}/confirm`,
      admin.token,
    ).send({});
    expect(confirm.status, JSON.stringify(confirm.body)).toBe(200);
    const banner = await call('post', `${BASE}/admin/banners`, admin.token).send({
      titleEn: `Audit Banner ${RUN}`,
      titleNe: 'ताजा तरकारी',
      imageUploadId: grant.body.uploadId as string,
      isActive: false,
      sortOrder: 92000,
    });
    expect(banner.status, JSON.stringify(banner.body)).toBe(201);
    bannerId = banner.body.id as string;

    const bannerPage = await adminAudit(
      `entityType=banner&entityId=${bannerId}&action=banner.create`,
    );
    expect(bannerPage.items).toHaveLength(1);
    expect(bannerPage.items[0]?.actor?.id).toBe(admin.id);

    // Date window: a window around now contains it, a past
    // window does not.
    const now = Date.now();
    const inWindow = await adminAudit(
      `entityId=${bannerId}` +
        `&from=${new Date(now - 3600_000).toISOString()}` +
        `&to=${new Date(now + 3600_000).toISOString()}`,
    );
    expect(inWindow.items.map((entry) => entry.id)).toContain(bannerPage.items[0]?.id);
    const pastWindow = await adminAudit(
      `entityId=${bannerId}&to=${new Date(now - 3600_000).toISOString()}`,
    );
    expect(pastWindow.items).toHaveLength(0);

    // Store approve: the API decision row and the trigger
    // snapshot are both findable, under their own spellings.
    const pending = await ownerPool.query<{ id: string }>(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text, location)
       VALUES ($1, $2, $2, $3, '+9779800000006', 'Side Road',
               ST_SetSRID(ST_MakePoint(80.59, 28.688), 4326)::geography)
       RETURNING id`,
      [ownerA.id, `Audit Pending ${RUN}`, `audit-pending-${RUN}`],
    );
    const pendingId = pending.rows[0]?.id as string;
    const approve = await call(
      'post',
      `${BASE}/admin/stores/${pendingId}/approve`,
      admin.token,
    ).send({});
    expect(approve.status, JSON.stringify(approve.body)).toBe(200);

    const decision = await adminAudit(
      `entityType=store&entityId=${pendingId}&action=store.approve&actorId=${admin.id}`,
    );
    expect(decision.items).toHaveLength(1);
    expect(decision.items[0]?.newData).toMatchObject({ toStatus: 'approved' });

    const snapshot = await adminAudit(
      `entityType=stores&entityId=${pendingId}&action=stores.update`,
    );
    expect(snapshot.items.length).toBeGreaterThanOrEqual(1);
    expect(snapshot.items[0]?.newData).toMatchObject({ status: 'approved' });
    // The trigger payload carries no contact identifiers (0017).
    expect(snapshot.items[0]?.newData).not.toHaveProperty('phone');
  });

  it('paginates a filtered set exactly once, newest first', async () => {
    const planted: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      planted.push(
        await plantAudit(ownerA.id, 'store.update', 'store', storeA, {
          seq: i,
          run: RUN,
        }),
      );
    }
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 10; page += 1) {
      const query =
        `entityType=store&entityId=${storeA}&action=store.update&limit=2` +
        (cursor ? `&cursor=${encodeURIComponent(cursor)}` : '');
      const body = await adminAudit(query);
      seen.push(...body.items.map((entry) => entry.id));
      cursor = body.nextCursor;
      if (cursor === null) break;
    }
    expect(cursor).toBeNull();
    expect(seen).toEqual([...planted].reverse());
  });

  it('owner and manager see only their store’s entities; staff 403, cross-store 404', async () => {
    const ownProductRow = await plantAudit(ownerA.id, 'product.update', 'product', productA, {
      run: RUN,
    });
    const otherProductRow = await plantAudit(ownerB.id, 'product.update', 'product', productB, {
      run: RUN,
    });
    const platformRow = await plantAudit(admin.id, 'settings.update', 'settings', null, {
      run: RUN,
    });

    const ownerRes = await call('get', `${BASE}/stores/${storeA}/audit?limit=100`, ownerA.token);
    expect(ownerRes.status, JSON.stringify(ownerRes.body)).toBe(200);
    const ownerIds = (ownerRes.body as AuditPageBody).items.map((entry) => entry.id);
    expect(ownerIds).toContain(ownProductRow);
    expect(ownerIds).not.toContain(otherProductRow);
    expect(ownerIds).not.toContain(platformRow);

    const managerRes = await call('get', `${BASE}/stores/${storeA}/audit?limit=5`, manager.token);
    expect(managerRes.status, JSON.stringify(managerRes.body)).toBe(200);

    const staffRes = await call('get', `${BASE}/stores/${storeA}/audit`, plainStaff.token);
    expect(staffRes.status).toBe(403);

    const crossRes = await call('get', `${BASE}/stores/${storeB}/audit`, ownerA.token);
    expect(crossRes.status).toBe(404);

    const adminRes = await call('get', `${BASE}/stores/${storeA}/audit?limit=5`, admin.token);
    expect(adminRes.status, JSON.stringify(adminRes.body)).toBe(200);

    const missingRes = await call('get', `${BASE}/stores/${randomUUID()}/audit`, admin.token);
    expect(missingRes.status).toBe(404);

    const customerRes = await call('get', `${BASE}/stores/${storeA}/audit`, customer.token);
    expect(customerRes.status).toBe(403);
  });

  it('redacts planted secret and PII keys on read', async () => {
    const plantedId = await plantAudit(admin.id, 'store.update', 'store', storeA, {
      status: 'approved',
      password_hash: 'planted-password-hash',
      phone: '+9779811112222',
      nested: { refreshToken: 'planted-refresh-token', keep: 'yes' },
      citizenship_no_enc: 'planted-citizenship',
      account_ref: 'planted-account-ref',
    });
    const res = await call(
      'get',
      `${BASE}/admin/audit?entityType=store&entityId=${storeA}&action=store.update&limit=100`,
      admin.token,
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const raw = JSON.stringify(res.body);
    for (const secret of [
      'planted-password-hash',
      'planted-refresh-token',
      'planted-citizenship',
      'planted-account-ref',
      '+9779811112222',
    ]) {
      expect(raw).not.toContain(secret);
    }
    const entry = (res.body as AuditPageBody).items.find((item) => item.id === plantedId);
    expect(entry?.newData).toMatchObject({
      status: 'approved',
      password_hash: '[redacted]',
      phone: '[redacted]',
      nested: { refreshToken: '[redacted]', keep: 'yes' },
    });
  });

  it('refuses non-admins, anonymous callers and invalid filters', async () => {
    const ownerRes = await call('get', `${BASE}/admin/audit`, ownerA.token);
    expect(ownerRes.status).toBe(403);
    const customerRes = await call('get', `${BASE}/admin/audit`, customer.token);
    expect(customerRes.status).toBe(403);
    const anonRes = await call('get', `${BASE}/admin/audit`);
    expect(anonRes.status).toBe(401);

    for (const query of [
      'action=store.aproved',
      'entityType=warehouse',
      'entityId=not-a-uuid',
      'cursor=garbage!!',
      'from=2026-12-08T00:00:00Z&to=2026-12-01T00:00:00Z',
      'search=anything',
    ]) {
      const res = await call('get', `${BASE}/admin/audit?${query}`, admin.token);
      expect(res.status, query).toBe(422);
    }
  });
});
