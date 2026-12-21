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
 * T3.03 acceptance over real HTTP against real PostgreSQL:
 *
 *   - owner creates a pending, closed store (derived slug, platform
 *     commission) that cannot open until approved;
 *   - duplicate explicit slug is SLUG_TAKEN, derived slugs suffix;
 *   - cross-owner probes are 404, staff are read-only (403 on PATCH)
 *     and cannot manage staff;
 *   - staff provisioning creates a passwordless account whose first
 *     login is the reset_password OTP flow, after which the staff
 *     member sees only their store;
 *   - soft-delete is blocked by an open order and succeeds without;
 *   - admin patches commission (trigger-audited, not duplicated);
 *   - logo attach rejects another user's fileKey;
 *   - cookie-authenticated mutations require the CSRF header.
 *
 * Skips cleanly without `etarkari_test`, like every DB suite.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const CODE = '123456';
const PASSWORD = 'correct-horse-battery';
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(100, 3),
]);

interface StoreBody {
  id: string;
  slug: string;
  status: string;
  isOpen: boolean;
  commissionRate: string;
  myRole: string;
  logoFileKey: string | null;
  logoUrl: string | null;
  [key: string]: unknown;
}

describeDb('stores (e2e)', () => {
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
    return `198.51.101.${(ipCounter % 250) + 1}`;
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
    options: { phone?: string; withPassword?: boolean } = {},
  ): Promise<{ id: string; phone: string; token: string }> {
    const phone = options.phone ?? freshPhone();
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

  function storeBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    const suffix = randomUUID().slice(0, 8);
    return {
      nameEn: `Tarkari Pasal ${suffix}`,
      nameNe: 'तरकारी पसल',
      phone: freshPhone(),
      addressText: 'Main Road, Kathmandu',
      district: 'Kathmandu',
      latitude: 28.687,
      longitude: 80.589,
      ...overrides,
    };
  }

  async function createStore(
    token: string,
    overrides: Record<string, unknown> = {},
  ): Promise<StoreBody> {
    const res = await call('post', `${BASE}/stores`, token).send(storeBody(overrides));
    expect(res.status).toBe(201);
    return res.body as StoreBody;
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
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-stores-e2e-'));

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = CODE;
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-at-least-32-bytes-long';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-at-least-32-bytes-long';
    process.env.HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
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
    await ownerPool.end();
    await helper.close();
    await rm(storageDir, { recursive: true, force: true });
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) delete process.env[key];
    }
    Object.assign(process.env, savedEnv);
  });

  it('creates a pending closed store that cannot open; slug derived, commission copied', async () => {
    const owner = await makeUser('store_owner');
    const suffix = randomUUID().slice(0, 8);
    const store = await createStore(owner.token, { nameEn: `Fresh Pasal ${suffix}` });
    expect(store.status).toBe('pending');
    expect(store.isOpen).toBe(false);
    expect(store.slug).toBe(`fresh-pasal-${suffix}`);
    expect(store.myRole).toBe('owner');
    const setting = await helper.query<{ rate: string }>(
      `SELECT setting_num('default_store_commission_pct', 10)::text AS rate`,
    );
    expect(Number(store.commissionRate)).toBe(Number(setting[0]?.rate));

    const open = await call('post', `${BASE}/stores/${store.id}/open`, owner.token).send({});
    expect(open.status).toBe(409);
    expect(open.body.code).toBe('STORE_NOT_APPROVED');

    const mine = await call('get', `${BASE}/stores/mine`, owner.token);
    expect(mine.status, JSON.stringify(mine.body)).toBe(200);
    expect((mine.body as StoreBody[]).map((s) => s.id)).toContain(store.id);

    // The DB trigger audited the insert; the API wrote no duplicate.
    expect(await auditCount(store.id, 'stores.insert')).toBe(1);
    expect(await auditCount(store.id, 'store.create')).toBe(0);
  });

  it('duplicate explicit slug is SLUG_TAKEN; derived slugs suffix instead', async () => {
    const owner = await makeUser('store_owner');
    const other = await makeUser('store_owner');
    const slug = `dup-pasal-${randomUUID().slice(0, 8)}`;
    await createStore(owner.token, { slug });

    const dup = await call('post', `${BASE}/stores`, other.token).send(storeBody({ slug }));
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('SLUG_TAKEN');

    const name = `Same Name ${randomUUID().slice(0, 8)}`;
    const first = await createStore(owner.token, { nameEn: name });
    const second = await createStore(other.token, { nameEn: name });
    expect(second.slug).toBe(`${first.slug}-2`);
  });

  it('cross-owner probes are 404 on every verb; customers are 403', async () => {
    const owner = await makeUser('store_owner');
    const stranger = await makeUser('store_owner');
    const customer = await makeUser('customer');
    const store = await createStore(owner.token);

    for (const [method, path, body] of [
      ['get', `${BASE}/stores/${store.id}`, undefined],
      ['patch', `${BASE}/stores/${store.id}`, { nameEn: 'Hijacked' }],
      ['post', `${BASE}/stores/${store.id}/open`, {}],
      ['post', `${BASE}/stores/${store.id}/close`, {}],
      ['delete', `${BASE}/stores/${store.id}`, undefined],
      ['get', `${BASE}/stores/${store.id}/staff`, undefined],
    ] as const) {
      const res = await call(method, path, stranger.token).send(body ?? {});
      expect(res.status, `${method} ${path}`).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    }
    const asCustomer = await call('get', `${BASE}/stores/${store.id}`, customer.token);
    expect(asCustomer.status).toBe(403);
  });

  it('owner patches profile (API-audited); commission is admin-only (trigger-audited)', async () => {
    const owner = await makeUser('store_owner');
    const admin = await makeUser('admin');
    const store = await createStore(owner.token);

    const patched = await call('patch', `${BASE}/stores/${store.id}`, owner.token).send({
      nameEn: 'Renamed Pasal',
      minOrderAmount: '250.00',
    });
    expect(patched.status).toBe(200);
    expect(patched.body.nameEn).toBe('Renamed Pasal');
    expect(patched.body.minOrderAmount).toBe('250.00');
    // min_order_amount is trigger-watched: trigger row only.
    expect(await auditCount(store.id, 'stores.update')).toBe(1);
    expect(await auditCount(store.id, 'store.update')).toBe(0);

    const profileOnly = await call('patch', `${BASE}/stores/${store.id}`, owner.token).send({
      descriptionEn: 'Farm fresh daily',
    });
    expect(profileOnly.status).toBe(200);
    expect(await auditCount(store.id, 'store.update')).toBe(1);
    expect(await auditCount(store.id, 'stores.update')).toBe(1);

    const ownerCommission = await call('patch', `${BASE}/stores/${store.id}`, owner.token).send({
      commissionRate: '1.00',
    });
    expect(ownerCommission.status).toBe(403);

    const adminCommission = await call('patch', `${BASE}/stores/${store.id}`, admin.token).send({
      commissionRate: '7.50',
    });
    expect(adminCommission.status).toBe(200);
    expect(adminCommission.body.commissionRate).toBe('7.50');
    expect(adminCommission.body.myRole).toBe('admin');
    expect(await auditCount(store.id, 'stores.update')).toBe(2);
    expect(await auditCount(store.id, 'store.update')).toBe(1);
  });

  it('logo attach: own confirmed upload works, another user’s fileKey is 422', async () => {
    const owner = await makeUser('store_owner');
    const other = await makeUser('store_owner');

    async function confirmedLogo(token: string): Promise<string> {
      const grant = await call('post', `${BASE}/me/uploads`, token).send({
        purpose: 'store_logo',
        contentType: 'image/png',
        sizeBytes: PNG.length,
      });
      expect(grant.status).toBe(201);
      const put = await call('put', grant.body.uploadUrl as string, token)
        .set('Content-Type', 'image/png')
        .send(PNG);
      expect(put.status).toBe(200);
      const confirm = await call(
        'post',
        `${BASE}/me/uploads/${grant.body.uploadId as string}/confirm`,
        token,
      ).send({});
      expect(confirm.status).toBe(200);
      return grant.body.fileKey as string;
    }

    // Logo minting is purpose-gated on owning/staffing a store, so the
    // first store comes first; create-with-logo is exercised on the
    // second store below.
    await createStore(owner.token);
    await createStore(other.token);
    const ownKey = await confirmedLogo(owner.token);
    const store = await createStore(owner.token, { logoFileKey: ownKey });
    expect(store.logoFileKey).toBe(ownKey);
    expect(store.logoUrl).toBe(`${BASE}/uploads/${ownKey}`);

    const foreignKey = await confirmedLogo(other.token);
    const rejected = await call('patch', `${BASE}/stores/${store.id}`, owner.token).send({
      logoFileKey: foreignKey,
    });
    expect(rejected.status).toBe(422);
    expect(rejected.body.code).toBe('VALIDATION_ERROR');
    expect(rejected.body.params.fields).toEqual([
      { field: 'logoFileKey', rule: 'not_owned_confirmed_upload' },
    ]);

    const cleared = await call('patch', `${BASE}/stores/${store.id}`, owner.token).send({
      logoFileKey: null,
    });
    expect(cleared.status).toBe(200);
    expect(cleared.body.logoFileKey).toBeNull();
    expect(cleared.body.logoUrl).toBeNull();
  });

  it('staff provisioning: OTP first login, sees only their store, read-only, no staff management', async () => {
    const owner = await makeUser('store_owner');
    const otherOwner = await makeUser('store_owner');
    const store = await createStore(owner.token);
    const otherStore = await createStore(otherOwner.token);

    const staffPhone = freshPhone();
    const added = await call('post', `${BASE}/stores/${store.id}/staff`, owner.token).send({
      phone: staffPhone,
      fullName: 'Manager Person',
      role: 'manager',
    });
    expect(added.status).toBe(201);
    expect(added.body.userCreated).toBe(true);
    expect(added.body.role).toBe('manager');
    const staffId = added.body.userId as string;
    createdUsers.push(staffId);

    const account = await helper.query<{ password_hash: string | null; status: string }>(
      'SELECT password_hash, status FROM users WHERE id = $1',
      [staffId],
    );
    expect(account[0]?.password_hash).toBeNull();
    expect(account[0]?.status).toBe('active');
    expect(await auditCount(store.id, 'store.staff_add')).toBe(1);

    const duplicate = await call('post', `${BASE}/stores/${store.id}/staff`, owner.token).send({
      phone: staffPhone,
      fullName: 'Manager Person',
      role: 'staff',
    });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.code).toBe('STORE_STAFF_EXISTS');

    const customer = await makeUser('customer');
    const mismatch = await call('post', `${BASE}/stores/${store.id}/staff`, owner.token).send({
      phone: customer.phone,
      fullName: 'Customer',
      role: 'staff',
    });
    expect(mismatch.status).toBe(409);
    expect(mismatch.body.code).toBe('ROLE_MISMATCH');

    // First login via the existing reset_password OTP flow.
    const otp = await call('post', `${BASE}/auth/otp/request`).send({
      phone: staffPhone,
      purpose: 'reset_password',
    });
    expect(otp.status).toBe(200);
    const reset = await call('post', `${BASE}/auth/console/password/reset`).send({
      phone: staffPhone,
      code: CODE,
      newPassword: PASSWORD,
    });
    expect(reset.status).toBe(204);
    const login = await call('post', `${BASE}/auth/console/login`).send({
      identifier: staffPhone,
      password: PASSWORD,
    });
    expect(login.status).toBe(200);
    expect(login.body.user.role).toBe('store_staff');
    const setCookie = (login.headers['set-cookie'] as string[] | undefined) ?? [];
    const cookies = new Map(
      setCookie.map((line) => {
        const pair = line.split(';')[0] as string;
        const eq = pair.indexOf('=');
        return [pair.slice(0, eq), decodeURIComponent(pair.slice(eq + 1))] as const;
      }),
    );
    const cookieHeader = [...cookies.entries()].map(([n, v]) => `${n}=${v}`).join('; ');

    const mine = await call('get', `${BASE}/stores/mine`).set('Cookie', cookieHeader);
    expect(mine.status, JSON.stringify(mine.body)).toBe(200);
    expect((mine.body as StoreBody[]).map((s) => s.id)).toEqual([store.id]);
    expect((mine.body as StoreBody[])[0]?.myRole).toBe('manager');

    const foreign = await call('get', `${BASE}/stores/${otherStore.id}`).set(
      'Cookie',
      cookieHeader,
    );
    expect(foreign.status).toBe(404);

    const patch = await call('patch', `${BASE}/stores/${store.id}`)
      .set('Cookie', cookieHeader)
      .set('X-CSRF-Token', cookies.get('et_csrf') as string)
      .send({ nameEn: 'Staff Rename' });
    expect(patch.status).toBe(403);

    const manage = await call('post', `${BASE}/stores/${store.id}/staff`)
      .set('Cookie', cookieHeader)
      .set('X-CSRF-Token', cookies.get('et_csrf') as string)
      .send({ phone: freshPhone(), fullName: 'Nope', role: 'staff' });
    expect(manage.status).toBe(403);

    // A manager may view the staff list; plain staff may not.
    const list = await call('get', `${BASE}/stores/${store.id}/staff`).set('Cookie', cookieHeader);
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);

    const plain = await call('post', `${BASE}/stores/${store.id}/staff`, owner.token).send({
      phone: freshPhone(),
      fullName: 'Plain Staff',
      role: 'staff',
    });
    expect(plain.status).toBe(201);
    createdUsers.push(plain.body.userId as string);
    const { token: plainToken } = await tokens.sign({
      userId: plain.body.userId as string,
      role: 'store_staff',
      sessionId: randomUUID(),
    });
    const plainList = await call('get', `${BASE}/stores/${store.id}/staff`, plainToken);
    expect(plainList.status).toBe(403);
    const plainMine = await call('get', `${BASE}/stores/mine`, plainToken);
    expect((plainMine.body as StoreBody[])[0]?.myRole).toBe('staff');

    // Reuse across stores: the other owner adds the same manager.
    const reused = await call(
      'post',
      `${BASE}/stores/${otherStore.id}/staff`,
      otherOwner.token,
    ).send({ phone: staffPhone, fullName: 'Ignored Name', role: 'staff' });
    expect(reused.status).toBe(201);
    expect(reused.body.userCreated).toBe(false);
    expect(reused.body.userId).toBe(staffId);
    expect(reused.body.fullName).toBe('Manager Person');

    // Role change + removal by the owner.
    const demoted = await call(
      'patch',
      `${BASE}/stores/${store.id}/staff/${staffId}`,
      owner.token,
    ).send({ role: 'staff' });
    expect(demoted.status).toBe(200);
    expect(demoted.body.role).toBe('staff');
    const removed = await call(
      'delete',
      `${BASE}/stores/${store.id}/staff/${staffId}`,
      owner.token,
    ).send({});
    expect(removed.status).toBe(204);
    expect(await auditCount(store.id, 'store.staff_remove')).toBe(1);
    const afterRemoval = await call('get', `${BASE}/stores/${store.id}`).set(
      'Cookie',
      cookieHeader,
    );
    expect(afterRemoval.status).toBe(404);
  });

  it('soft-delete blocked by an open order, succeeds after it terminates, slug freed', async () => {
    const owner = await makeUser('store_owner');
    const customer = await makeUser('customer');
    const slug = `delete-pasal-${randomUUID().slice(0, 8)}`;
    const store = await createStore(owner.token, { slug });

    // Approve out-of-band (admin approval is T3.10) and open via the API.
    await ownerPool.query(`UPDATE stores SET status = 'approved' WHERE id = $1`, [store.id]);
    const opened = await call('post', `${BASE}/stores/${store.id}/open`, owner.token).send({});
    expect(opened.status).toBe(200);
    expect(opened.body.isOpen).toBe(true);

    // Minimal open-order fixture, as in users-addresses.e2e.
    await ownerPool.query(
      'INSERT INTO delivery_fee_tiers (store_id, up_to_distance_m, fee) VALUES ($1, 5000, 0)',
      [store.id],
    );
    const product = await ownerPool.query<{ id: string }>(
      `INSERT INTO products (store_id, name_en, name_ne, base_unit)
       VALUES ($1, 'Fixture Tomato', 'Fixture Tomato', 'kg') RETURNING id`,
      [store.id],
    );
    const variant = await ownerPool.query<{ id: string }>(
      `INSERT INTO product_variants (product_id, name_en, name_ne, unit, base_qty, price)
       VALUES ($1, 'Per kg', 'Per kg', 'kg', 1, 100) RETURNING id`,
      [product.rows[0]?.id],
    );
    await ownerPool.query(
      `INSERT INTO inventory_movements (product_id, reason, qty_change) VALUES ($1, 'restock', 100)`,
      [product.rows[0]?.id],
    );
    const client = await ownerPool.connect();
    let orderId: string;
    try {
      await client.query('BEGIN');
      const order = await client.query<{ id: string }>(
        `INSERT INTO orders (store_id, customer_id, status, recipient_name, recipient_phone,
                             delivery_address_text, delivery_location)
         VALUES ($1, $2, 'pending', 'Fixture', '+9779812345678', 'Snapshot',
                 ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography)
         RETURNING id`,
        [store.id, customer.id],
      );
      orderId = order.rows[0]?.id as string;
      await client.query(
        'INSERT INTO order_items (order_id, variant_id, quantity) VALUES ($1, $2, 1)',
        [orderId, variant.rows[0]?.id],
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }

    const blocked = await call('delete', `${BASE}/stores/${store.id}`, owner.token).send({});
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('STORE_HAS_OPEN_ORDERS');

    await ownerPool.query(
      `UPDATE orders SET status = 'cancelled', cancellation_reason = 'fixture' WHERE id = $1`,
      [orderId],
    );
    const deleted = await call('delete', `${BASE}/stores/${store.id}`, owner.token).send({});
    expect(deleted.status).toBe(204);
    const gone = await call('get', `${BASE}/stores/${store.id}`, owner.token);
    expect(gone.status).toBe(404);

    // The partial unique index freed the slug.
    const recreated = await createStore(owner.token, { slug });
    expect(recreated.slug).toBe(slug);
  });

  it('cookie-authenticated create requires the CSRF header', async () => {
    const owner = await makeUser('store_owner', { withPassword: true });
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

    const noCsrf = await call('post', `${BASE}/stores`)
      .set('Cookie', cookieHeader)
      .send(storeBody());
    expect(noCsrf.status).toBe(403);
    expect(noCsrf.body.code).toBe('CSRF_INVALID');

    const withCsrf = await call('post', `${BASE}/stores`)
      .set('Cookie', cookieHeader)
      .set('X-CSRF-Token', cookies.get('et_csrf') as string)
      .send(storeBody());
    expect(withCsrf.status).toBe(201);
  });
});
