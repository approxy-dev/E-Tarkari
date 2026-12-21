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
import { base32Decode, totpCodeForStep, totpStep } from '../src/auth/totp.js';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter.js';
import { PasswordService } from '../src/crypto/password.service.js';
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
 * T3.10 acceptance over real HTTP against real PostgreSQL:
 *
 *   - the approval queue lists pending stores oldest-first with
 *     owner/counts, keyset-paginated; non-admins get 403 everywhere;
 *   - a pending store cannot open, quote or show a shelf; admin
 *     approve stamps approvedBy/approvedAt, leaves it closed, and
 *     re-approve is 409 STORE_STATUS_CONFLICT;
 *   - suspend requires a reason, forces is_open=false, and the store
 *     vanishes from quote + shelf (404); reinstate via approve;
 *   - close rejects a pending application and shuts live stores;
 *     approve reopens; illegal transitions are 409;
 *   - commission edits are trigger-audited only (no API row), a
 *     same-value edit writes no audit row at all;
 *   - audit pairing counted exactly: one API decision row
 *     (store.approve/suspend/close, reason carrier) plus one trigger
 *     snapshot (stores.update) per transition;
 *   - cookie-authenticated decisions require the CSRF header;
 *   - soft-deleted stores are gone from admin surfaces.
 *
 * Skips cleanly without `etarkari_test`, like every DB suite.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const CODE = '123456';
const PASSWORD = 'correct-horse-battery';
const STORE_LAT = 28.687;
const STORE_LNG = 80.589;

interface AdminStoreBody {
  id: string;
  status: string;
  isOpen: boolean;
  approvedBy: string | null;
  approvedAt: string | null;
  commissionRate: string;
  myRole: string;
  owner: { id: string; fullName: string; phone: string; status: string };
  productCount: number;
  staffCount: number;
  [key: string]: unknown;
}

describeDb('admin stores (e2e)', () => {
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
    return `198.51.103.${(ipCounter % 250) + 1}`;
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

  async function createStore(ownerToken: string): Promise<AdminStoreBody> {
    const res = await call('post', `${BASE}/stores`, ownerToken).send({
      nameEn: `Admin Pasal ${randomUUID().slice(0, 8)}`,
      nameNe: 'तरकारी पसल',
      phone: freshPhone(),
      addressText: 'Main Road, Kathmandu',
      latitude: STORE_LAT,
      longitude: STORE_LNG,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as AdminStoreBody;
  }

  async function auditRows(
    storeId: string,
    action: string,
  ): Promise<Array<{ actor_user_id: string | null; entity_type: string; new_data: unknown }>> {
    return helper.query(
      `SELECT actor_user_id, entity_type, new_data FROM audit_logs
        WHERE entity_id = $1 AND action = $2 ORDER BY created_at ASC, id ASC`,
      [storeId, action],
    );
  }

  async function auditCount(storeId: string, action: string): Promise<number> {
    return (await auditRows(storeId, action)).length;
  }

  function quote(storeId: string) {
    return call(
      'get',
      `${BASE}/stores/${storeId}/delivery-quote?latitude=${STORE_LAT}&longitude=${STORE_LNG}`,
    );
  }

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-admin-stores-e2e-'));

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = CODE;
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-at-least-32-bytes-long';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-at-least-32-bytes-long';
    process.env.HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 13).toString('base64');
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

  it('queue lists pending oldest-first with owner/counts; non-admins get 403', async () => {
    const admin = await makeUser('admin');
    const owner = await makeUser('store_owner');
    const customer = await makeUser('customer');
    const first = await createStore(owner.token);
    const second = await createStore(owner.token);
    const third = await createStore(owner.token);
    const ours = [first.id, second.id, third.id];

    // Walk the whole pending queue: other suites' pending stores
    // interleave and accumulate across runs, and ours are the newest
    // (the end of an oldest-first queue), so no fixed page budget
    // can promise to reach them. Assert our relative order, that
    // every page is pending-only, and that no store repeats.
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 200; page++) {
      const query = `status=pending&limit=100${cursor === null ? '' : `&cursor=${cursor}`}`;
      const res = await call('get', `${BASE}/admin/stores?${query}`, admin.token);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const items = res.body.items as AdminStoreBody[];
      expect(items.length).toBeLessThanOrEqual(100);
      for (const item of items) {
        expect(item.status).toBe('pending');
        expect(seen).not.toContain(item.id);
        seen.push(item.id);
      }
      cursor = res.body.nextCursor as string | null;
      if (cursor === null || ours.every((id) => seen.includes(id))) break;
    }
    expect(seen.filter((id) => ours.includes(id))).toEqual(ours);

    // Small pages keyset correctly too: two pages of two, no repeats,
    // and the second page continues where the first stopped.
    const pageOne = await call('get', `${BASE}/admin/stores?status=pending&limit=2`, admin.token);
    expect(pageOne.status).toBe(200);
    const firstIds = (pageOne.body.items as AdminStoreBody[]).map((s) => s.id);
    expect(firstIds).toEqual(seen.slice(0, firstIds.length));
    if (pageOne.body.nextCursor !== null) {
      const pageTwo = await call(
        'get',
        `${BASE}/admin/stores?status=pending&limit=2&cursor=${pageOne.body.nextCursor as string}`,
        admin.token,
      );
      expect(pageTwo.status).toBe(200);
      const secondIds = (pageTwo.body.items as AdminStoreBody[]).map((s) => s.id);
      expect(secondIds).toEqual(seen.slice(firstIds.length, firstIds.length + secondIds.length));
    }

    const detail = await call('get', `${BASE}/admin/stores/${first.id}`, admin.token);
    expect(detail.status).toBe(200);
    const body = detail.body as AdminStoreBody;
    expect(body.myRole).toBe('admin');
    expect(body.approvedBy).toBeNull();
    expect(body.approvedAt).toBeNull();
    expect(body.owner.id).toBe(owner.id);
    expect(body.owner.phone).toBe(owner.phone);
    expect(body.owner.status).toBe('active');
    expect(body.productCount).toBe(0);
    expect(body.staffCount).toBe(0);

    // A bad status filter and a forged cursor are 422, not a silent page one.
    expect((await call('get', `${BASE}/admin/stores?status=bogus`, admin.token)).status).toBe(422);
    expect(
      (await call('get', `${BASE}/admin/stores?cursor=not-a-cursor`, admin.token)).status,
    ).toBe(422);
    expect((await call('get', `${BASE}/admin/stores/${randomUUID()}`, admin.token)).status).toBe(
      404,
    );

    for (const token of [owner.token, customer.token]) {
      expect((await call('get', `${BASE}/admin/stores`, token)).status).toBe(403);
      expect((await call('get', `${BASE}/admin/stores/${first.id}`, token)).status).toBe(403);
      expect(
        (await call('post', `${BASE}/admin/stores/${first.id}/approve`, token).send({})).status,
      ).toBe(403);
      expect(
        (
          await call('post', `${BASE}/admin/stores/${first.id}/suspend`, token).send({
            reason: 'nope',
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await call('post', `${BASE}/admin/stores/${first.id}/close`, token).send({
            reason: 'nope',
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await call('patch', `${BASE}/admin/stores/${first.id}/commission`, token).send({
            commissionRate: '1',
          })
        ).status,
      ).toBe(403);
    }
    expect((await call('get', `${BASE}/admin/stores`)).status).toBe(401);
  });

  it('approve stamps approver, stays closed, pairs audit rows; re-approve is 409', async () => {
    const admin = await makeUser('admin');
    const owner = await makeUser('store_owner');
    const store = await createStore(owner.token);

    // Pending: cannot open, quote or show a shelf.
    const open = await call('post', `${BASE}/stores/${store.id}/open`, owner.token).send({});
    expect(open.status).toBe(409);
    expect(open.body.code).toBe('STORE_NOT_APPROVED');
    expect((await quote(store.id)).status).toBe(404);
    expect((await call('get', `${BASE}/stores/${store.id}/products`)).status).toBe(404);

    const triggerBefore = await auditCount(store.id, 'stores.update');
    const approved = await call(
      'post',
      `${BASE}/admin/stores/${store.id}/approve`,
      admin.token,
    ).send({ reason: 'Registration verified' });
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    const body = approved.body as AdminStoreBody;
    expect(body.status).toBe('approved');
    expect(body.isOpen).toBe(false);
    expect(body.approvedBy).toBe(admin.id);
    expect(body.approvedAt).not.toBeNull();

    // One API decision row (reason carrier) + one trigger snapshot.
    const decisions = await auditRows(store.id, 'store.approve');
    expect(decisions).toHaveLength(1);
    expect(decisions[0]?.actor_user_id).toBe(admin.id);
    expect(decisions[0]?.entity_type).toBe('store');
    expect(decisions[0]?.new_data).toMatchObject({
      fromStatus: 'pending',
      toStatus: 'approved',
      reason: 'Registration verified',
    });
    expect(await auditCount(store.id, 'stores.update')).toBe(triggerBefore + 1);

    // Re-approve must not rewrite provenance.
    const again = await call('post', `${BASE}/admin/stores/${store.id}/approve`, admin.token).send(
      {},
    );
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('STORE_STATUS_CONFLICT');
    expect(again.body.params).toMatchObject({ fromStatus: 'approved', toStatus: 'approved' });
    expect(await auditCount(store.id, 'store.approve')).toBe(1);

    // The owner opens explicitly; the quote now answers (no tiers yet).
    const opened = await call('post', `${BASE}/stores/${store.id}/open`, owner.token).send({});
    expect(opened.status).toBe(200);
    expect(opened.body.isOpen).toBe(true);
    const quoted = await quote(store.id);
    expect(quoted.status).toBe(200);
    expect(quoted.body.serviceable).toBe(false);
    expect(quoted.body.reason).toBe('no_fee_tier');
  });

  it('suspend forces closed, hides quote and shelf; reinstate via approve', async () => {
    const admin = await makeUser('admin');
    const owner = await makeUser('store_owner');
    const store = await createStore(owner.token);
    await call('post', `${BASE}/admin/stores/${store.id}/approve`, admin.token).send({});
    await call('post', `${BASE}/stores/${store.id}/open`, owner.token).send({});

    const product = await call('post', `${BASE}/stores/${store.id}/products`, owner.token).send({
      nameEn: `Tomato ${randomUUID().slice(0, 8)}`,
      nameNe: 'गोलभेडा',
      baseUnit: 'kg',
    });
    expect(product.status, JSON.stringify(product.body)).toBe(201);
    expect((await call('get', `${BASE}/stores/${store.id}/products`)).status).toBe(200);
    expect((await quote(store.id)).status).toBe(200);

    // Reason is required.
    const noReason = await call(
      'post',
      `${BASE}/admin/stores/${store.id}/suspend`,
      admin.token,
    ).send({});
    expect(noReason.status).toBe(422);

    const triggerBefore = await auditCount(store.id, 'stores.update');
    const suspended = await call(
      'post',
      `${BASE}/admin/stores/${store.id}/suspend`,
      admin.token,
    ).send({ reason: 'Hygiene complaint under review' });
    expect(suspended.status, JSON.stringify(suspended.body)).toBe(200);
    expect(suspended.body.status).toBe('suspended');
    expect(suspended.body.isOpen).toBe(false);

    const decisions = await auditRows(store.id, 'store.suspend');
    expect(decisions).toHaveLength(1);
    expect(decisions[0]?.new_data).toMatchObject({
      fromStatus: 'approved',
      toStatus: 'suspended',
      reason: 'Hygiene complaint under review',
    });
    // One trigger row for the combined status+is_open flip, not two.
    expect(await auditCount(store.id, 'stores.update')).toBe(triggerBefore + 1);

    // Discovery surfaces treat suspended like missing.
    expect((await quote(store.id)).status).toBe(404);
    expect((await call('get', `${BASE}/stores/${store.id}/products`)).status).toBe(404);
    const reopen = await call('post', `${BASE}/stores/${store.id}/open`, owner.token).send({});
    expect(reopen.status).toBe(409);
    expect(reopen.body.code).toBe('STORE_NOT_APPROVED');

    const again = await call('post', `${BASE}/admin/stores/${store.id}/suspend`, admin.token).send({
      reason: 'again',
    });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('STORE_STATUS_CONFLICT');

    // Reinstate: approved again, still closed until the owner opens.
    const reinstated = await call(
      'post',
      `${BASE}/admin/stores/${store.id}/approve`,
      admin.token,
    ).send({ reason: 'Complaint resolved' });
    expect(reinstated.status).toBe(200);
    expect(reinstated.body.status).toBe('approved');
    expect(reinstated.body.isOpen).toBe(false);
    expect(reinstated.body.approvedBy).toBe(admin.id);
    expect((await call('get', `${BASE}/stores/${store.id}/products`)).status).toBe(200);
  });

  it('close rejects pending, shuts live stores, approve reopens', async () => {
    const admin = await makeUser('admin');
    const owner = await makeUser('store_owner');

    const rejected = await createStore(owner.token);
    const suspendPending = await call(
      'post',
      `${BASE}/admin/stores/${rejected.id}/suspend`,
      admin.token,
    ).send({ reason: 'not live yet' });
    expect(suspendPending.status).toBe(409);
    expect(suspendPending.body.code).toBe('STORE_STATUS_CONFLICT');

    const closed = await call(
      'post',
      `${BASE}/admin/stores/${rejected.id}/close`,
      admin.token,
    ).send({ reason: 'No registration number' });
    expect(closed.status).toBe(200);
    expect(closed.body.status).toBe('closed');
    expect(closed.body.isOpen).toBe(false);
    const decisions = await auditRows(rejected.id, 'store.close');
    expect(decisions).toHaveLength(1);
    expect(decisions[0]?.new_data).toMatchObject({
      fromStatus: 'pending',
      toStatus: 'closed',
      reason: 'No registration number',
    });

    const closeAgain = await call(
      'post',
      `${BASE}/admin/stores/${rejected.id}/close`,
      admin.token,
    ).send({ reason: 'again' });
    expect(closeAgain.status).toBe(409);
    const suspendClosed = await call(
      'post',
      `${BASE}/admin/stores/${rejected.id}/suspend`,
      admin.token,
    ).send({ reason: 'nope' });
    expect(suspendClosed.status).toBe(409);

    // Reopen is an admin approve; the store can then trade.
    const reopened = await call(
      'post',
      `${BASE}/admin/stores/${rejected.id}/approve`,
      admin.token,
    ).send({ reason: 'Registration supplied' });
    expect(reopened.status).toBe(200);
    expect(reopened.body.status).toBe('approved');

    // Closing a live, open store forces it shut.
    await call('post', `${BASE}/stores/${rejected.id}/open`, owner.token).send({});
    const shut = await call('post', `${BASE}/admin/stores/${rejected.id}/close`, admin.token).send({
      reason: 'Owner requested closure',
    });
    expect(shut.status).toBe(200);
    expect(shut.body.status).toBe('closed');
    expect(shut.body.isOpen).toBe(false);
    expect((await quote(rejected.id)).status).toBe(404);
    expect(await auditCount(rejected.id, 'store.close')).toBe(2);
  });

  it('commission edit is trigger-audited only; same value writes no row', async () => {
    const admin = await makeUser('admin');
    const owner = await makeUser('store_owner');
    const store = await createStore(owner.token);

    const triggerBefore = await auditCount(store.id, 'stores.update');
    const patched = await call(
      'patch',
      `${BASE}/admin/stores/${store.id}/commission`,
      admin.token,
    ).send({ commissionRate: '7.50' });
    expect(patched.status, JSON.stringify(patched.body)).toBe(200);
    expect(patched.body.commissionRate).toBe('7.50');
    expect(patched.body.status).toBe('pending'); // rate agreed pre-approval
    expect(await auditCount(store.id, 'stores.update')).toBe(triggerBefore + 1);
    for (const action of ['store.approve', 'store.suspend', 'store.close', 'store.update']) {
      expect(await auditCount(store.id, action)).toBe(0);
    }

    const same = await call(
      'patch',
      `${BASE}/admin/stores/${store.id}/commission`,
      admin.token,
    ).send({ commissionRate: '7.5' });
    expect(same.status).toBe(200);
    expect(same.body.commissionRate).toBe('7.50');
    expect(await auditCount(store.id, 'stores.update')).toBe(triggerBefore + 1);

    for (const commissionRate of ['100.01', '-1', 'abc', '7.555']) {
      const bad = await call(
        'patch',
        `${BASE}/admin/stores/${store.id}/commission`,
        admin.token,
      ).send({ commissionRate });
      expect(bad.status, commissionRate).toBe(422);
    }
    const edge = await call(
      'patch',
      `${BASE}/admin/stores/${store.id}/commission`,
      admin.token,
    ).send({ commissionRate: '100' });
    expect(edge.status).toBe(200);
    expect(edge.body.commissionRate).toBe('100.00');
  });

  it('soft-deleted stores are gone from admin surfaces', async () => {
    const admin = await makeUser('admin');
    const owner = await makeUser('store_owner');
    const store = await createStore(owner.token);
    const deleted = await call('delete', `${BASE}/stores/${store.id}`, owner.token);
    expect(deleted.status).toBe(204);

    expect((await call('get', `${BASE}/admin/stores/${store.id}`, admin.token)).status).toBe(404);
    expect(
      (await call('post', `${BASE}/admin/stores/${store.id}/approve`, admin.token).send({})).status,
    ).toBe(404);
    const list = await call('get', `${BASE}/admin/stores?status=pending&limit=100`, admin.token);
    expect((list.body.items as AdminStoreBody[]).map((s) => s.id)).not.toContain(store.id);
  });

  it('cookie-authenticated decisions require the CSRF header', async () => {
    const admin = await makeUser('admin', { withPassword: true });
    const owner = await makeUser('store_owner');
    const store = await createStore(owner.token);

    // An admin cookie session only exists after TOTP enrollment
    // (T2.13): password login answers an enroll token and no
    // cookies, enrollment confirm issues the session cookies.
    const login = await call('post', `${BASE}/auth/console/login`).send({
      identifier: admin.phone,
      password: PASSWORD,
    });
    expect(login.status, JSON.stringify(login.body)).toBe(200);
    expect(login.body.mfaEnrollmentRequired).toBe(true);
    const enrollToken = login.body.enrollToken as string;
    const started = await call('post', `${BASE}/auth/console/totp/enroll/start`).send({
      enrollToken,
    });
    expect(started.status, JSON.stringify(started.body)).toBe(200);
    const secret = base32Decode(started.body.secretBase32 as string) as Buffer;
    const confirmed = await call('post', `${BASE}/auth/console/totp/enroll/confirm`).send({
      code: totpCodeForStep(secret, totpStep(new Date())),
      enrollToken,
    });
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
    const setCookie = (confirmed.headers['set-cookie'] as string[] | undefined) ?? [];
    const cookies = new Map(
      setCookie.map((line) => {
        const pair = line.split(';')[0] as string;
        const eq = pair.indexOf('=');
        return [pair.slice(0, eq), decodeURIComponent(pair.slice(eq + 1))] as const;
      }),
    );
    const cookieHeader = [...cookies.entries()].map(([n, v]) => `${n}=${v}`).join('; ');

    const noCsrf = await call('post', `${BASE}/admin/stores/${store.id}/approve`)
      .set('Cookie', cookieHeader)
      .send({});
    expect(noCsrf.status).toBe(403);
    expect(noCsrf.body.code).toBe('CSRF_INVALID');

    const withCsrf = await call('post', `${BASE}/admin/stores/${store.id}/approve`)
      .set('Cookie', cookieHeader)
      .set('X-CSRF-Token', cookies.get('et_csrf') as string)
      .send({});
    expect(withCsrf.status).toBe(200);
    expect(withCsrf.body.status).toBe('approved');
  });
});
