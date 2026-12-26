import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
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
  openTestDb,
  releaseUsers,
  testDatabaseUrl,
  testOwnerDatabaseUrl,
  uniquePhone,
  type TestDb,
} from './db-test-helper.js';

/**
 * T7.01 acceptance, over real HTTP against a real database:
 *
 *   - list filter + phone-suffix/name/email search, masked answers,
 *     keyset walk, short-suffix refusal;
 *   - detail linkage + order counts, no credential material;
 *   - suspend an owner with a reason → console login refused,
 *     audit row written, reactivation restores login while the
 *     pre-suspension token stays dead;
 *   - anonymise a rider: blocked by an active delivery, then by
 *     unpaid earnings + COD held, succeeds when clear, login
 *     impossible after, financial rows retained;
 *   - anonymise an owner: blocked by open store orders, then by
 *     an unsettled delivered order, succeeds when settled —
 *     store closed, MFA/recovery material gone;
 *   - anonymise a customer through the admin path: wallet
 *     balance and a pending payment block, then clear;
 *   - non-admin 403 on every operation.
 *
 * Fixtures are owner-connection SQL where the app role must not
 * fabricate history (stores, riders, orders walked through the
 * state machine), the users-addresses pattern. Skips cleanly
 * without `etarkari_test`.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const CODE = '123456';
const BASE = '/api/v1';
const PASSWORD = 'correct horse battery staple';

describeDb('admin user management (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let ownerPool: pg.Pool;
  let tokens: TokenService;
  let passwordHash: string;
  const createdUsers: string[] = [];
  const phones: string[] = [];
  const savedEnv = { ...process.env };
  const run = randomUUID().slice(0, 8);

  function http() {
    return request(app.getHttpServer());
  }
  function bearer(token: string) {
    return { Authorization: `Bearer ${token}` };
  }

  async function makeUser(
    role: string,
    options: { phone?: string; email?: string; fullName?: string; status?: string } = {},
  ): Promise<{ id: string; phone: string; token: string }> {
    const phone = options.phone ?? uniquePhone();
    phones.push(phone);
    const rows = await helper.query<{ id: string }>(
      `INSERT INTO users (phone, full_name, role, status, email, phone_verified_at)
       VALUES ($1, $2, $3, $4, $5, now()) RETURNING id`,
      [
        phone,
        options.fullName ?? `Admin Users ${run}`,
        role,
        options.status ?? 'active',
        options.email ?? null,
      ],
    );
    const id = rows[0]?.id as string;
    createdUsers.push(id);
    const { token } = await tokens.sign({
      userId: id,
      role: role as 'admin',
      sessionId: randomUUID(),
    });
    return { id, phone, token };
  }

  let admin: { id: string; phone: string; token: string };

  /** Approved open store with one stocked variant (the order fixture). */
  async function makeStore(ownerId: string): Promise<{ storeId: string; variantId: string }> {
    const suffix = randomUUID().slice(0, 8);
    const store = await ownerPool.query<{ id: string }>(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, email, address_text,
                           location, status, is_open)
       VALUES ($1, $2, $2, $3, '+9779800000002', $4, 'Main Road',
               ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography, 'approved', true)
       RETURNING id`,
      [
        ownerId,
        `Admin Users Store ${suffix}`,
        `admin-users-store-${suffix}`,
        `store-${suffix}@example.com`,
      ],
    );
    const storeId = store.rows[0]?.id as string;
    await ownerPool.query(
      'INSERT INTO delivery_fee_tiers (store_id, up_to_distance_m, fee) VALUES ($1, 5000, 0)',
      [storeId],
    );
    const product = await ownerPool.query<{ id: string }>(
      `INSERT INTO products (store_id, name_en, name_ne, base_unit)
       VALUES ($1, 'Fixture Tomato', 'Fixture Tomato', 'kg') RETURNING id`,
      [storeId],
    );
    const productId = product.rows[0]?.id as string;
    const variant = await ownerPool.query<{ id: string }>(
      `INSERT INTO product_variants (product_id, name_en, name_ne, unit, base_qty, price)
       VALUES ($1, 'Per kg', 'Per kg', 'kg', 1, 100) RETURNING id`,
      [productId],
    );
    await ownerPool.query(
      `INSERT INTO inventory_movements (product_id, reason, qty_change)
       VALUES ($1, 'restock', 100)`,
      [productId],
    );
    return { storeId, variantId: variant.rows[0]?.id as string };
  }

  async function makeRider(userId: string): Promise<string> {
    const suffix = randomUUID().slice(0, 8);
    const rider = await ownerPool.query<{ id: string }>(
      `INSERT INTO riders (user_id, address_text, home_location,
                           citizenship_no_enc, citizenship_no_hash,
                           license_no_enc, license_no_hash, license_expiry,
                           vehicle_type, vehicle_number, kyc_status)
       VALUES ($1, 'Kathmandu', ST_SetSRID(ST_MakePoint(80.59, 28.69), 4326)::geography,
               $2, $3, $4, $5, current_date + 365, 'motorcycle', $6, 'approved')
       RETURNING id`,
      [
        userId,
        Buffer.from(`enc-${suffix}`),
        Buffer.from(`cit-${suffix}`),
        Buffer.from(`enc2-${suffix}`),
        Buffer.from(`lic-${suffix}`),
        `AU-${suffix}`,
      ],
    );
    return rider.rows[0]?.id as string;
  }

  /**
   * One order, inserted pending with an item (deferred money
   * validation) and walked to the requested state.
   */
  async function makeOrder(input: {
    storeId: string;
    variantId: string;
    customerId: string;
    riderId?: string;
    walkTo: 'pending' | 'rider_assigned' | 'delivered' | 'cancelled';
  }): Promise<string> {
    const client = await ownerPool.connect();
    let orderId: string;
    try {
      await client.query('BEGIN');
      const order = await client.query<{ id: string }>(
        `INSERT INTO orders (store_id, customer_id, status,
                             recipient_name, recipient_phone, delivery_address_text,
                             delivery_location)
         VALUES ($1, $2, 'pending', 'Fixture Recipient', '+9779812345678', 'Snapshot Address',
                 ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography)
         RETURNING id`,
        [input.storeId, input.customerId],
      );
      orderId = order.rows[0]?.id as string;
      await client.query(
        'INSERT INTO order_items (order_id, variant_id, quantity) VALUES ($1, $2, 1)',
        [orderId, input.variantId],
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
    if (input.walkTo === 'pending') return orderId;
    if (input.walkTo === 'cancelled') {
      await ownerPool.query(
        `UPDATE orders SET status = 'cancelled', cancellation_reason = 'fixture'
          WHERE id = $1`,
        [orderId],
      );
      return orderId;
    }
    for (const step of ['accepted', 'preparing'] as const) {
      await ownerPool.query('UPDATE orders SET status = $2 WHERE id = $1', [orderId, step]);
    }
    await ownerPool.query(
      'UPDATE order_items SET quantity_fulfilled = quantity WHERE order_id = $1',
      [orderId],
    );
    await ownerPool.query("UPDATE orders SET status = 'ready_for_pickup' WHERE id = $1", [orderId]);
    await ownerPool.query(
      "UPDATE orders SET rider_id = $2, status = 'rider_assigned' WHERE id = $1",
      [orderId, input.riderId],
    );
    if (input.walkTo === 'delivered') {
      for (const step of ['picked_up', 'delivered'] as const) {
        await ownerPool.query('UPDATE orders SET status = $2 WHERE id = $1', [orderId, step]);
      }
    }
    return orderId;
  }

  async function anonymise(token: string, id: string) {
    return http()
      .post(`${BASE}/admin/users/${id}/anonymise`)
      .set(bearer(token))
      .send({ reason: `Erasure request ${run}` });
  }

  beforeAll(async () => {
    helper = openTestDb();
    ownerPool = new pg.Pool({ connectionString: testOwnerDatabaseUrl, max: 1 });
    passwordHash = await new PasswordService().hash(PASSWORD);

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

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.setGlobalPrefix(API_GLOBAL_PREFIX, { exclude: [...GLOBAL_PREFIX_EXEMPT_ROUTES] });
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    tokens = app.get(TokenService);
    admin = await makeUser('admin');
  });

  afterAll(async () => {
    await app?.close();
    for (const phone of phones) {
      await helper.query('DELETE FROM otp_codes WHERE phone = $1', [phone]).catch(() => undefined);
    }
    for (const id of createdUsers) {
      await helper
        .query('DELETE FROM refresh_tokens WHERE user_id = $1', [id])
        .catch(() => undefined);
      await helper
        .query('DELETE FROM device_tokens WHERE user_id = $1', [id])
        .catch(() => undefined);
    }
    await releaseUsers(helper, createdUsers);
    await ownerPool.end();
    await helper.close();
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) delete process.env[key];
    }
    Object.assign(process.env, savedEnv);
  });

  it('lists with role/status filters and masked phone-suffix, name and email search', async () => {
    const marker = `Zz${run}`;
    const suffix = String(Math.floor(Math.random() * 9000) + 1000);
    const riderUser = await makeUser('rider', {
      phone: `+97798${String(Math.floor(Math.random() * 1e4)).padStart(4, '0')}${suffix}`,
      fullName: `${marker} Rider`,
      email: `${marker.toLowerCase()}-rider@example.com`,
    });
    const customer = await makeUser('customer', {
      fullName: `${marker} Customer`,
      status: 'suspended',
    });
    await makeUser('customer', { fullName: `${marker} Second` });
    await makeUser('customer', { fullName: `${marker} Third` });

    // Phone suffix finds the rider; the answer is masked last-4.
    const bySuffix = await http()
      .get(`${BASE}/admin/users?query=${suffix}`)
      .set(bearer(admin.token));
    expect(bySuffix.status).toBe(200);
    const found = (bySuffix.body.items as Array<Record<string, unknown>>).find(
      (item) => item.id === riderUser.id,
    );
    expect(found).toMatchObject({ role: 'rider', phoneMasked: `+977******${suffix}` });
    expect(JSON.stringify(bySuffix.body)).not.toContain(riderUser.phone.slice(4));
    expect(found).not.toHaveProperty('email');

    // Name and email substring search.
    const byName = await http()
      .get(`${BASE}/admin/users?query=${encodeURIComponent(`${marker} Rider`)}`)
      .set(bearer(admin.token));
    expect(byName.body.items.map((item: { id: string }) => item.id)).toEqual([riderUser.id]);
    const byEmail = await http()
      .get(`${BASE}/admin/users?query=${encodeURIComponent(`${marker.toLowerCase()}-rider@`)}`)
      .set(bearer(admin.token));
    expect(byEmail.body.items.map((item: { id: string }) => item.id)).toEqual([riderUser.id]);

    // Role + status filters compose with search.
    const filtered = await http()
      .get(`${BASE}/admin/users?query=${marker}&role=customer&status=suspended`)
      .set(bearer(admin.token));
    expect(filtered.body.items.map((item: { id: string }) => item.id)).toEqual([customer.id]);

    // Keyset walk over the marker set: limit 2, then the cursor.
    const page1 = await http()
      .get(`${BASE}/admin/users?query=${marker}&limit=2`)
      .set(bearer(admin.token));
    expect(page1.body.items).toHaveLength(2);
    expect(page1.body.nextCursor).toBeTruthy();
    const page2 = await http()
      .get(`${BASE}/admin/users?query=${marker}&limit=2&cursor=${page1.body.nextCursor}`)
      .set(bearer(admin.token));
    const walked = [...page1.body.items, ...page2.body.items].map(
      (item: { id: string }) => item.id,
    );
    expect(new Set(walked).size).toBe(walked.length);
    expect(walked).toContain(riderUser.id);
    expect(walked).toContain(customer.id);

    // A three-digit suffix is refused, not reinterpreted.
    const tooShort = await http().get(`${BASE}/admin/users?query=123`).set(bearer(admin.token));
    expect(tooShort.status).toBe(422);
    expect(tooShort.body.code).toBe('VALIDATION_ERROR');
  });

  it('detail carries linkage summaries and order counts, never secrets', async () => {
    const owner = await makeUser('store_owner', { email: `owner-${run}@example.com` });
    const { storeId, variantId } = await makeStore(owner.id);
    const staff = await makeUser('store_staff');
    await ownerPool.query(
      `INSERT INTO store_staff (store_id, user_id, role) VALUES ($1, $2, 'manager')`,
      [storeId, staff.id],
    );
    const customer = await makeUser('customer');
    const riderUser = await makeUser('rider');
    const riderId = await makeRider(riderUser.id);
    await makeOrder({ storeId, variantId, customerId: customer.id, riderId, walkTo: 'delivered' });
    await makeOrder({ storeId, variantId, customerId: customer.id, walkTo: 'pending' });

    const detail = await http().get(`${BASE}/admin/users/${owner.id}`).set(bearer(admin.token));
    expect(detail.status).toBe(200);
    expect(detail.body.email).toBe(`owner-${run}@example.com`);
    expect(detail.body.phoneMasked).toBe(`+977******${owner.phone.slice(-4)}`);
    expect(detail.body.walletBalance).toBe('0.00');
    expect(detail.body.stores).toHaveLength(1);
    expect(detail.body.stores[0]).toMatchObject({ id: storeId, status: 'approved', isOpen: true });
    expect(detail.body.orderCounts.asStore).toEqual({ total: 2, open: 1, delivered: 1 });
    expect(detail.body.rider).toBeNull();
    expect(JSON.stringify(detail.body)).not.toContain(owner.phone.slice(4));
    expect(JSON.stringify(detail.body)).not.toMatch(/password|mfa|totp|secret|hash/i);

    const staffDetail = await http()
      .get(`${BASE}/admin/users/${staff.id}`)
      .set(bearer(admin.token));
    expect(staffDetail.body.staffOf).toEqual([
      expect.objectContaining({ storeId, role: 'manager' }),
    ]);

    const riderDetail = await http()
      .get(`${BASE}/admin/users/${riderUser.id}`)
      .set(bearer(admin.token));
    expect(riderDetail.body.rider).toMatchObject({
      id: riderId,
      kycStatus: 'approved',
      totalDeliveries: 1,
    });
    expect(riderDetail.body.orderCounts.asRider).toEqual({ total: 1, open: 0, delivered: 1 });
    expect(JSON.stringify(riderDetail.body)).not.toMatch(/citizenship|license|vehicleNumber/i);

    const missing = await http()
      .get(`${BASE}/admin/users/00000000-0000-4000-8000-000000000001`)
      .set(bearer(admin.token));
    expect(missing.status).toBe(404);
  });

  it('suspends an owner with a reason: console login refused, audit written', async () => {
    const owner = await makeUser('store_owner');
    await helper.query('UPDATE users SET password_hash = $2 WHERE id = $1', [
      owner.id,
      passwordHash,
    ]);

    const login = () =>
      http()
        .post(`${BASE}/auth/console/login`)
        .send({ identifier: owner.phone, password: PASSWORD });
    const first = await login();
    expect(first.status).toBe(200);
    const cookies = (first.headers['set-cookie'] as string[]).map((line) => line.split(';')[0]);
    const access = cookies.find((line) => line.startsWith('et_at='))?.slice('et_at='.length);
    expect(access).toBeTruthy();

    const suspended = await http()
      .patch(`${BASE}/admin/users/${owner.id}/status`)
      .set(bearer(admin.token))
      .send({ status: 'suspended', reason: `Fraud review ${run}` });
    expect(suspended.status).toBe(200);
    expect(suspended.body).toEqual({ id: owner.id, role: 'store_owner', status: 'suspended' });

    // The live session dies and a fresh console login is refused
    // by name, after the correct password.
    const me = await http()
      .get(`${BASE}/me`)
      .set(bearer(access as string));
    expect(me.status).toBe(401);
    const refused = await login();
    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe('ACCOUNT_SUSPENDED');

    const audit = await helper.query<{ new_data: Record<string, unknown> }>(
      `SELECT new_data FROM audit_logs
        WHERE action = 'user.status_change' AND entity_id = $1 AND actor_user_id = $2
        ORDER BY id DESC LIMIT 1`,
      [owner.id, admin.id],
    );
    expect(audit[0]?.new_data).toMatchObject({
      reason: `Fraud review ${run}`,
      previousStatus: 'active',
      status: 'suspended',
    });

    // Reactivation restores login; the pre-suspension token stays dead.
    const reactivated = await http()
      .patch(`${BASE}/admin/users/${owner.id}/status`)
      .set(bearer(admin.token))
      .send({ status: 'active', reason: 'Appeal accepted' });
    expect(reactivated.status).toBe(200);
    expect((await login()).status).toBe(200);
    const stale = await http()
      .get(`${BASE}/me`)
      .set(bearer(access as string));
    expect(stale.status).toBe(401);
  });

  it('two-stage rider deletion: working cannot trash, COD blocks permanent only', async () => {
    const owner = await makeUser('store_owner');
    const { storeId, variantId } = await makeStore(owner.id);
    const customer = await makeUser('customer');
    const riderUser = await makeUser('rider', { email: `rider-anon-${run}@example.com` });
    const riderId = await makeRider(riderUser.id);
    const orderId = await makeOrder({
      storeId,
      variantId,
      customerId: customer.id,
      riderId,
      walkTo: 'rider_assigned',
    });

    // Working rider: cannot even move to temporary delete, and
    // there is no one-step anonymise/permanent path.
    const blockedActive = await http()
      .post(`${BASE}/admin/users/${riderUser.id}/temporary-delete`)
      .set(bearer(admin.token))
      .send({ reason: 'Delete rider' });
    expect(blockedActive.status).toBe(409);
    expect(blockedActive.body.code).toBe('ACCOUNT_ANONYMISATION_BLOCKED');
    expect(blockedActive.body.params.blockers).toContain('active_delivery');
    const oneStep = await anonymise(admin.token, riderUser.id);
    expect(oneStep.status).toBe(409);
    expect(oneStep.body.code).toBe('ACCOUNT_STATUS_CONFLICT');

    // Deliver it: the earning is unpaid and the COD cash is held.
    // Stage 1 now succeeds (money blocks permanent only)…
    for (const step of ['picked_up', 'delivered'] as const) {
      await ownerPool.query('UPDATE orders SET status = $2 WHERE id = $1', [orderId, step]);
    }
    // Delivery leaves the rider online/busy in the fixture; the
    // working gate is about availability, so go offline first.
    await ownerPool.query(`UPDATE riders SET status = 'offline' WHERE id = $1`, [riderId]);
    const trashed = await http()
      .post(`${BASE}/admin/users/${riderUser.id}/temporary-delete`)
      .set(bearer(admin.token))
      .send({ reason: 'Delete rider' });
    expect(trashed.status).toBe(200);
    expect(trashed.body).toMatchObject({ id: riderUser.id, role: 'rider', status: 'suspended' });

    // …but permanent delete names the money blockers.
    const blockedMoney = await http()
      .post(`${BASE}/admin/users/${riderUser.id}/permanent-delete`)
      .set(bearer(admin.token))
      .send({ reason: 'Erase rider' });
    expect(blockedMoney.status).toBe(409);
    expect(blockedMoney.body.code).toBe('ACCOUNT_ANONYMISATION_BLOCKED');
    expect(blockedMoney.body.params.blockers).toContain('unpaid_earnings');
    expect(blockedMoney.body.params.blockers).toContain('cod_outstanding');

    // Settle both: earning paid, COD remitted as a paid negative payout.
    await ownerPool.query(`UPDATE rider_earnings SET status = 'paid' WHERE rider_id = $1`, [
      riderId,
    ]);
    const balance = await ownerPool.query<{ cod_outstanding: string }>(
      'SELECT cod_outstanding::text FROM v_rider_balance WHERE rider_id = $1',
      [riderId],
    );
    const cod = balance.rows[0]?.cod_outstanding as string;
    expect(Number(cod)).toBeGreaterThan(0);
    const remittance = await ownerPool.query<{ id: string }>(
      `INSERT INTO rider_payouts (rider_id, amount, method, status)
       VALUES ($1, $2, 'cash', 'requested') RETURNING id`,
      [riderId, `-${cod}`],
    );
    await ownerPool.query(`UPDATE rider_payouts SET status = 'paid' WHERE id = $1`, [
      remittance.rows[0]?.id,
    ]);

    const done = await http()
      .post(`${BASE}/admin/users/${riderUser.id}/permanent-delete`)
      .set(bearer(admin.token))
      .send({ reason: 'Erase rider' });
    expect(done.status).toBe(200);
    expect(done.body).toEqual({ id: riderUser.id, role: 'rider', status: 'deleted' });

    // Identity scrubbed, financial history retained.
    const user = await helper.query<{
      full_name: string;
      phone: string;
      email: string | null;
      status: string;
    }>('SELECT full_name, phone, email, status FROM users WHERE id = $1', [riderUser.id]);
    expect(user[0]).toEqual({
      full_name: 'Deleted user',
      phone: '+9770000000000',
      email: null,
      status: 'deleted',
    });
    const rider = await ownerPool.query<{
      kyc_status: string;
      status: string;
      vehicle_number: string;
      total_deliveries: number;
    }>('SELECT kyc_status, status, vehicle_number, total_deliveries FROM riders WHERE id = $1', [
      riderId,
    ]);
    expect(rider.rows[0]?.kyc_status).toBe('expired');
    expect(rider.rows[0]?.status).toBe('offline');
    expect(rider.rows[0]?.vehicle_number).toMatch(/^DELETED-/);
    expect(rider.rows[0]?.total_deliveries).toBe(1);
    const financial = await ownerPool.query<{ earnings: number; payouts: number; orders: number }>(
      `SELECT (SELECT count(*)::int FROM rider_earnings WHERE rider_id = $1) AS earnings,
              (SELECT count(*)::int FROM rider_payouts WHERE rider_id = $1) AS payouts,
              (SELECT count(*)::int FROM orders WHERE id = $2) AS orders`,
      [riderId, orderId],
    );
    expect(financial.rows[0]).toEqual({ earnings: 1, payouts: 1, orders: 1 });

    // Gone from admin surfaces; OTP login with the old number fails.
    const detail = await http().get(`${BASE}/admin/users/${riderUser.id}`).set(bearer(admin.token));
    expect(detail.status).toBe(404);
    await http()
      .post(`${BASE}/auth/otp/request`)
      .send({ phone: riderUser.phone, purpose: 'login' });
    const loginAttempt = await http()
      .post(`${BASE}/auth/otp/verify`)
      .send({ phone: riderUser.phone, purpose: 'login', code: CODE });
    expect(loginAttempt.status).toBe(401);

    const audit = await helper.query<{ new_data: Record<string, unknown> }>(
      `SELECT new_data FROM audit_logs
        WHERE action = 'user.anonymise' AND entity_id = $1 AND actor_user_id = $2`,
      [riderUser.id, admin.id],
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]?.new_data).toMatchObject({ role: 'rider', riderScrubbed: true });
    expect(JSON.stringify(audit[0]?.new_data)).not.toContain(riderUser.phone.slice(4));
  });

  it('anonymises an owner only when store orders and settlement are clear', async () => {
    const owner = await makeUser('store_owner', { email: `owner-anon-${run}@example.com` });
    await helper.query('UPDATE users SET password_hash = $2 WHERE id = $1', [
      owner.id,
      passwordHash,
    ]);
    await ownerPool.query(
      `INSERT INTO user_mfa (user_id, secret_enc, enabled_at)
       VALUES ($1, decode(repeat('ab', 40), 'hex'), now())`,
      [owner.id],
    );
    await ownerPool.query(`INSERT INTO user_recovery_codes (user_id, code_hash) VALUES ($1, $2)`, [
      owner.id,
      `anon-recovery-${run}`,
    ]);
    const { storeId, variantId } = await makeStore(owner.id);
    const customer = await makeUser('customer');
    const riderUser = await makeUser('rider');
    const riderId = await makeRider(riderUser.id);

    const openOrder = await makeOrder({
      storeId,
      variantId,
      customerId: customer.id,
      walkTo: 'pending',
    });
    const blockedOpen = await anonymise(admin.token, owner.id);
    expect(blockedOpen.status).toBe(409);
    expect(blockedOpen.body.params.blockers).toContain('open_store_orders');

    await ownerPool.query(
      `UPDATE orders SET status = 'cancelled', cancellation_reason = 'fixture' WHERE id = $1`,
      [openOrder],
    );
    const delivered = await makeOrder({
      storeId,
      variantId,
      customerId: customer.id,
      riderId,
      walkTo: 'delivered',
    });
    const blockedSettlement = await anonymise(admin.token, owner.id);
    expect(blockedSettlement.status).toBe(409);
    expect(blockedSettlement.body.params.blockers).toContain('unsettled_settlement');

    // Settle the delivered order into a paid batch.
    const snapshot = await ownerPool.query<{
      store_gross_amount: string;
      commission_amount: string;
      store_net_amount: string;
    }>(
      'SELECT store_gross_amount::text, commission_amount::text, store_net_amount::text FROM orders WHERE id = $1',
      [delivered],
    );
    const snap = snapshot.rows[0] as NonNullable<(typeof snapshot.rows)[0]>;
    const payout = await ownerPool.query<{ id: string }>(
      `INSERT INTO store_payouts (store_id, gross_amount, commission_amount, net_amount, status)
       VALUES ($1, $2, $3, $4, 'pending') RETURNING id`,
      [storeId, snap.store_gross_amount, snap.commission_amount, snap.store_net_amount],
    );
    await ownerPool.query(
      `INSERT INTO store_payout_items (payout_id, order_id, gross_amount, commission_amount, net_amount)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        payout.rows[0]?.id,
        delivered,
        snap.store_gross_amount,
        snap.commission_amount,
        snap.store_net_amount,
      ],
    );
    await ownerPool.query(`UPDATE store_payouts SET status = 'paid' WHERE id = $1`, [
      payout.rows[0]?.id,
    ]);

    const done = await anonymise(admin.token, owner.id);
    expect(done.status).toBe(200);
    expect(done.body).toEqual({ id: owner.id, role: 'store_owner', status: 'deleted' });

    const store = await ownerPool.query<{ status: string; is_open: boolean; phone: string }>(
      'SELECT status, is_open, phone FROM stores WHERE id = $1',
      [storeId],
    );
    expect(store.rows[0]).toEqual({ status: 'closed', is_open: false, phone: '+9770000000000' });
    const credentials = await ownerPool.query<{ mfa: number; codes: number; payouts: number }>(
      `SELECT (SELECT count(*)::int FROM user_mfa WHERE user_id = $1) AS mfa,
              (SELECT count(*)::int FROM user_recovery_codes
                WHERE user_id = $1 AND used_at IS NULL) AS codes,
              (SELECT count(*)::int FROM store_payouts WHERE store_id = $2) AS payouts`,
      [owner.id, storeId],
    );
    expect(credentials.rows[0]).toEqual({ mfa: 0, codes: 0, payouts: 1 });

    // Console login with the old identifier is impossible.
    const loginAttempt = await http()
      .post(`${BASE}/auth/console/login`)
      .send({ identifier: owner.phone, password: PASSWORD });
    expect(loginAttempt.status).toBe(401);
  });

  it('anonymises a customer through the admin path once wallet and payments clear', async () => {
    const customer = await makeUser('customer');
    await ownerPool.query(
      `INSERT INTO wallet_transactions (user_id, amount, reason) VALUES ($1, 50, 'topup')`,
      [customer.id],
    );
    const payment = await ownerPool.query<{ id: string }>(
      `INSERT INTO payments (user_id, purpose, method, amount, status, idempotency_key)
       VALUES ($1, 'wallet_topup', 'esewa', 10, 'pending', $2) RETURNING id`,
      [customer.id, `anon-topup-${run}`],
    );

    const blocked = await anonymise(admin.token, customer.id);
    expect(blocked.status).toBe(409);
    expect(blocked.body.params.blockers).toContain('wallet_balance');
    expect(blocked.body.params.blockers).toContain('pending_payment');

    await ownerPool.query(
      `INSERT INTO wallet_transactions (user_id, amount, reason) VALUES ($1, -50, 'adjustment')`,
      [customer.id],
    );
    await ownerPool.query(`UPDATE payments SET status = 'failed' WHERE id = $1`, [
      payment.rows[0]?.id,
    ]);

    const done = await anonymise(admin.token, customer.id);
    expect(done.status).toBe(200);
    expect(done.body).toEqual({ id: customer.id, role: 'customer', status: 'deleted' });
    const ledger = await ownerPool.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM wallet_transactions WHERE user_id = $1',
      [customer.id],
    );
    expect(ledger.rows[0]?.n).toBe(2);
  });

  it('refuses non-admins and self/other-admin anonymisation', async () => {
    const customer = await makeUser('customer');
    const otherAdmin = await makeUser('admin');

    for (const attempt of [
      http().get(`${BASE}/admin/users`).set(bearer(customer.token)),
      http().get(`${BASE}/admin/users/${customer.id}`).set(bearer(customer.token)),
      anonymise(customer.token, customer.id),
      http()
        .patch(`${BASE}/admin/users/${customer.id}/status`)
        .set(bearer(customer.token))
        .send({ status: 'suspended', reason: 'x' }),
    ]) {
      const res = await attempt;
      expect(res.status).toBe(403);
    }
    const anonymous = await http().get(`${BASE}/admin/users`);
    expect(anonymous.status).toBe(401);

    expect((await anonymise(admin.token, admin.id)).status).toBe(403);
    expect((await anonymise(admin.token, otherAdmin.id)).status).toBe(403);
    const missing = await anonymise(admin.token, '00000000-0000-4000-8000-000000000001');
    expect(missing.status).toBe(404);
    const noReason = await http()
      .post(`${BASE}/admin/users/${customer.id}/anonymise`)
      .set(bearer(admin.token))
      .send({});
    expect(noReason.status).toBe(422);
  });
});
