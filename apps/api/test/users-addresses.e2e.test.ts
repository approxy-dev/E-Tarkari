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
 * The spec's T2.15 acceptance list, over real HTTP against a real database:
 *
 *   - profile get/patch, language persists, email change clears
 *     verification, duplicate email is 409;
 *   - address CRUD, default promotion, cross-user 404, out-of-Nepal 422;
 *   - default switching and the 10-address limit under concurrency;
 *   - delete-account flow: tokens revoked, addresses scrubbed, device
 *     tokens gone, a delivered order untouched, same phone signs up again;
 *   - an active order blocks deletion; a rider cannot self-delete
 *     (403) — they request deletion, an admin approves into
 *     temporary-deleted (login blocked, restorable), and permanent
 *     delete from trash scrubs KYC identity and documents once
 *     payout/COD blockers clear;
 *   - admin suspend makes the next request 401, reactivation lets a fresh
 *     login work, and admin/self/pending targets are refused.
 *
 * Orders are inserted through the owner connection (the app role must not
 * be able to fabricate order history), with the minimal store/rider
 * fixtures the foreign keys require. The suite skips cleanly without
 * `etarkari_test`, like every other DB-dependent suite.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const CODE = '123456';
const BASE = '/api/v1';

interface AuthBody {
  accessToken: string;
  refreshToken: string;
  user: { id: string; role: string };
}

interface AddressBody {
  id: string;
  label: string | null;
  recipientPhone: string | null;
  addressText: string;
  latitude: number;
  longitude: number;
  isDefault: boolean;
}

describeDb('users and addresses (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let ownerPool: pg.Pool;
  let tokens: TokenService;
  const createdUsers: string[] = [];
  const phones: string[] = [];
  const savedEnv = { ...process.env };

  function http() {
    return request(app.getHttpServer());
  }

  function bearer(token: string) {
    return { Authorization: `Bearer ${token}` };
  }

  async function signup(
    role: 'customer' | 'rider' = 'customer',
  ): Promise<AuthBody & { phone: string }> {
    const phone = uniquePhone();
    phones.push(phone);
    const requested = await http()
      .post(`${BASE}/auth/otp/request`)
      .send({ identifier: `user${phone.replace(/\D/g, '')}@example.com`, purpose: 'signup' });
    expect(requested.status).toBe(200);
    const verified = await http()
      .post(`${BASE}/auth/otp/verify`)
      .send({
        phone,
        email: `user${phone.replace(/\D/g, '')}@example.com`,
        channel: 'email',
        purpose: 'signup',
        code: CODE,
        fullName: `Test ${role}`,
        role,
      });
    expect(verified.status).toBe(200);
    const body = verified.body as AuthBody;
    createdUsers.push(body.user.id);
    return { ...body, phone };
  }

  async function login(phone: string): Promise<AuthBody> {
    const requested = await http()
      .post(`${BASE}/auth/otp/request`)
      .send({ phone, purpose: 'login' });
    expect(requested.status).toBe(200);
    const verified = await http()
      .post(`${BASE}/auth/otp/verify`)
      .send({ phone, purpose: 'login', code: CODE });
    expect(verified.status).toBe(200);
    return verified.body as AuthBody;
  }

  /** An admin account plus a minted access token (console login is T2.13's suite). */
  async function makeAdmin(): Promise<{ id: string; token: string }> {
    const id = await insertUser(helper, { role: 'admin' });
    createdUsers.push(id);
    const { token } = await tokens.sign({ userId: id, role: 'admin', sessionId: randomUUID() });
    return { id, token };
  }

  async function createAddress(token: string, overrides: Record<string, unknown> = {}) {
    return http()
      .post(`${BASE}/me/addresses`)
      .set(bearer(token))
      .send({
        addressText: 'Main Road, Kathmandu',
        latitude: 28.687,
        longitude: 80.589,
        ...overrides,
      });
  }

  /**
   * Minimal order fixture through the owner connection: a store (with its
   * owner) and, for a delivered order, a rider row — the foreign keys and
   * the delivered-state checks require all three.
   */
  async function insertOrder(customerId: string, status: 'pending' | 'delivered'): Promise<string> {
    const suffix = randomUUID().slice(0, 8);
    const ownerId = await insertUser(helper, { role: 'store_owner' });
    createdUsers.push(ownerId);
    const store = await ownerPool.query<{ id: string }>(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text, location,
                           status, is_open)
       VALUES ($1, 'Fixture Store', 'Fixture Store', $2, '+9779800000002', 'Main Road',
               ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography, 'approved', true)
       RETURNING id`,
      [ownerId, `fixture-store-${suffix}`],
    );
    const storeId = store.rows[0]?.id as string;
    // The order-insert trigger prices delivery through the tiers and
    // refuses a store with none; a zero-fee tier at the store's own pin
    // keeps the fixture order at total 0.
    await ownerPool.query(
      'INSERT INTO delivery_fee_tiers (store_id, up_to_distance_m, fee) VALUES ($1, 5000, 0)',
      [storeId],
    );
    // An order with no items fails the deferred money validation at
    // commit, so the fixture needs one stocked variant to sell.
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
    const variantId = variant.rows[0]?.id as string;
    await ownerPool.query(
      `INSERT INTO inventory_movements (product_id, reason, qty_change)
       VALUES ($1, 'restock', 100)`,
      [productId],
    );

    let riderId: string | null = null;
    if (status === 'delivered') {
      const riderUserId = await insertUser(helper, { role: 'rider' });
      createdUsers.push(riderUserId);
      const rider = await ownerPool.query<{ id: string }>(
        `INSERT INTO riders (user_id, address_text, home_location,
                             citizenship_no_enc, citizenship_no_hash,
                             license_no_enc, license_no_hash, license_expiry,
                             vehicle_type, vehicle_number, kyc_status)
         VALUES ($1, 'Kathmandu', ST_SetSRID(ST_MakePoint(80.59, 28.69), 4326)::geography,
                 $2, $3, $4, $5, current_date + 365, 'motorcycle', $6, 'approved')
         RETURNING id`,
        [
          riderUserId,
          Buffer.from(`enc-${suffix}`),
          Buffer.from(`cit-${suffix}`),
          Buffer.from(`enc2-${suffix}`),
          Buffer.from(`lic-${suffix}`),
          `FIX-${suffix}`,
        ],
      );
      riderId = rider.rows[0]?.id as string;
    }

    // Orders must start pending (insert trigger), carry at least one item
    // (deferred money validation at commit), and walk the state machine;
    // a delivered fixture is walked there step by step, exactly as the
    // real flow would, rather than inserted in its final state.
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
        [storeId, customerId],
      );
      orderId = order.rows[0]?.id as string;
      await client.query(
        'INSERT INTO order_items (order_id, variant_id, quantity) VALUES ($1, $2, 1)',
        [orderId, variantId],
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
    if (status === 'delivered') {
      for (const step of ['accepted', 'preparing'] as const) {
        await ownerPool.query('UPDATE orders SET status = $2 WHERE id = $1', [orderId, step]);
      }
      await ownerPool.query(
        'UPDATE order_items SET quantity_fulfilled = quantity WHERE order_id = $1',
        [orderId],
      );
      await ownerPool.query("UPDATE orders SET status = 'ready_for_pickup' WHERE id = $1", [
        orderId,
      ]);
      await ownerPool.query(
        "UPDATE orders SET rider_id = $2, status = 'rider_assigned' WHERE id = $1",
        [orderId, riderId],
      );
      for (const step of ['picked_up', 'delivered'] as const) {
        await ownerPool.query('UPDATE orders SET status = $2 WHERE id = $1', [orderId, step]);
      }
    }
    return orderId;
  }

  beforeAll(async () => {
    helper = openTestDb();
    ownerPool = new pg.Pool({ connectionString: testOwnerDatabaseUrl, max: 1 });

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
      await helper
        .query(
          'UPDATE addresses SET deleted_at = now(), is_default = false WHERE user_id = $1 AND deleted_at IS NULL',
          [id],
        )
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

  it('gets and patches the profile; language and email rules persist', async () => {
    const customer = await signup();

    const profile = await http().get(`${BASE}/me`).set(bearer(customer.accessToken));
    expect(profile.status).toBe(200);
    expect(profile.body).toEqual({
      id: customer.user.id,
      role: 'customer',
      fullName: 'Test customer',
      phone: customer.phone,
      email: null,
      preferredLanguage: 'ne',
      status: 'active',
      phoneVerified: true,
    });

    const patched = await http()
      .patch(`${BASE}/me`)
      .set(bearer(customer.accessToken))
      .send({ fullName: 'Renamed Customer', preferredLanguage: 'en', email: 'Person@Example.COM' });
    expect(patched.status).toBe(200);
    expect(patched.body).toMatchObject({
      fullName: 'Renamed Customer',
      preferredLanguage: 'en',
      email: 'person@example.com',
    });

    // Language persists across requests.
    const reread = await http().get(`${BASE}/me`).set(bearer(customer.accessToken));
    expect(reread.body.preferredLanguage).toBe('en');

    // Pretend the mailbox was verified, then: same email in another case
    // keeps verification, a new email clears it.
    await helper.query('UPDATE users SET email_verified_at = now() WHERE id = $1', [
      customer.user.id,
    ]);
    const sameEmail = await http()
      .patch(`${BASE}/me`)
      .set(bearer(customer.accessToken))
      .send({ email: 'PERSON@example.com' });
    expect(sameEmail.status).toBe(200);
    let rows = await helper.query<{ email_verified_at: Date | null }>(
      'SELECT email_verified_at FROM users WHERE id = $1',
      [customer.user.id],
    );
    expect(rows[0]?.email_verified_at).not.toBeNull();

    const newEmail = await http()
      .patch(`${BASE}/me`)
      .set(bearer(customer.accessToken))
      .send({ email: 'other@example.com' });
    expect(newEmail.status).toBe(200);
    rows = await helper.query<{ email_verified_at: Date | null }>(
      'SELECT email_verified_at FROM users WHERE id = $1',
      [customer.user.id],
    );
    expect(rows[0]?.email_verified_at).toBeNull();

    // Duplicate live email, and the empty patch.
    const other = await signup();
    const duplicate = await http()
      .patch(`${BASE}/me`)
      .set(bearer(other.accessToken))
      .send({ email: 'OTHER@example.com' });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.code).toBe('EMAIL_TAKEN');

    const empty = await http().patch(`${BASE}/me`).set(bearer(customer.accessToken)).send({});
    expect(empty.status).toBe(422);

    const anonymous = await http().get(`${BASE}/me`);
    expect(anonymous.status).toBe(401);
  });

  it('runs address CRUD with default promotion and cross-user 404', async () => {
    const customer = await signup();
    const stranger = await signup();

    const first = await createAddress(customer.accessToken, {
      label: 'Home',
      recipientPhone: '09812345678',
      wardNo: 1,
    });
    expect(first.status).toBe(201);
    const firstBody = first.body as AddressBody;
    // First address is the default automatically; phone normalized; pin
    // round-trips through the geography column.
    expect(firstBody.isDefault).toBe(true);
    expect(firstBody.recipientPhone).toBe('+9779812345678');
    expect(firstBody.latitude).toBeCloseTo(28.687, 6);
    expect(firstBody.longitude).toBeCloseTo(80.589, 6);

    const second = await createAddress(customer.accessToken, {
      label: 'Work',
      addressText: 'Baneshwor Road',
      latitude: 28.7,
      longitude: 80.6,
    });
    expect(second.status).toBe(201);
    const secondBody = second.body as AddressBody;
    expect(secondBody.isDefault).toBe(false);

    const list = await http().get(`${BASE}/me/addresses`).set(bearer(customer.accessToken));
    expect(list.status).toBe(200);
    expect((list.body as AddressBody[]).map((a) => a.id)).toEqual([firstBody.id, secondBody.id]);

    // Cross-user access is the same 404 as a missing address.
    for (const attempt of [
      http().get(`${BASE}/me/addresses/${firstBody.id}`).set(bearer(stranger.accessToken)),
      http()
        .patch(`${BASE}/me/addresses/${firstBody.id}`)
        .set(bearer(stranger.accessToken))
        .send({ label: 'Stolen' }),
      http().delete(`${BASE}/me/addresses/${firstBody.id}`).set(bearer(stranger.accessToken)),
      http().get(`${BASE}/me/addresses/${randomUUID()}`).set(bearer(customer.accessToken)),
      http().get(`${BASE}/me/addresses/not-a-uuid`).set(bearer(customer.accessToken)),
    ]) {
      const response = await attempt;
      expect(response.status).toBe(404);
      expect(response.body.code).toBe('NOT_FOUND');
    }

    // Out-of-Nepal pin, and a lone coordinate on PATCH.
    const outside = await createAddress(customer.accessToken, {
      latitude: 51.5,
      longitude: 80.589,
    });
    expect(outside.status).toBe(422);
    expect(outside.body.code).toBe('VALIDATION_ERROR');
    const loneCoordinate = await http()
      .patch(`${BASE}/me/addresses/${secondBody.id}`)
      .set(bearer(customer.accessToken))
      .send({ latitude: 28.71 });
    expect(loneCoordinate.status).toBe(422);

    // Make the second the default, then delete it: the first is promoted back.
    const switched = await http()
      .patch(`${BASE}/me/addresses/${secondBody.id}`)
      .set(bearer(customer.accessToken))
      .send({ isDefault: true, landmark: 'Near the bridge' });
    expect(switched.status).toBe(200);
    expect(switched.body.isDefault).toBe(true);

    const deleted = await http()
      .delete(`${BASE}/me/addresses/${secondBody.id}`)
      .set(bearer(customer.accessToken));
    expect(deleted.status).toBe(204);

    const afterDelete = await http().get(`${BASE}/me/addresses`).set(bearer(customer.accessToken));
    expect(afterDelete.body).toHaveLength(1);
    expect(afterDelete.body[0]).toMatchObject({ id: firstBody.id, isDefault: true });

    // The only address cannot stop being the default.
    const unsetSole = await http()
      .patch(`${BASE}/me/addresses/${firstBody.id}`)
      .set(bearer(customer.accessToken))
      .send({ isDefault: false });
    expect(unsetSole.status).toBe(422);

    // A rider has no address book and cannot self-delete: only a
    // deletion request an admin decides (0035).
    const rider = await signup('rider');
    const riderList = await http().get(`${BASE}/me/addresses`).set(bearer(rider.accessToken));
    expect(riderList.status).toBe(403);
    const riderDelete = await http().delete(`${BASE}/me`).set(bearer(rider.accessToken));
    expect(riderDelete.status).toBe(403);
    const stillThere = await http().get(`${BASE}/me`).set(bearer(rider.accessToken));
    expect(stillThere.status).toBe(200);
  });

  it('keeps exactly one default under parallel make-default calls', async () => {
    const customer = await signup();
    const ids: string[] = [];
    for (const label of ['One', 'Two', 'Three']) {
      const created = await createAddress(customer.accessToken, { label });
      expect(created.status).toBe(201);
      ids.push((created.body as AddressBody).id);
    }

    const [a, b] = await Promise.all([
      http()
        .patch(`${BASE}/me/addresses/${ids[1]}`)
        .set(bearer(customer.accessToken))
        .send({ isDefault: true }),
      http()
        .patch(`${BASE}/me/addresses/${ids[2]}`)
        .set(bearer(customer.accessToken))
        .send({ isDefault: true }),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);

    const rows = await helper.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM addresses
        WHERE user_id = $1 AND is_default AND deleted_at IS NULL`,
      [customer.user.id],
    );
    expect(Number(rows[0]?.count)).toBe(1);

    const list = await http().get(`${BASE}/me/addresses`).set(bearer(customer.accessToken));
    expect((list.body as AddressBody[]).filter((x) => x.isDefault)).toHaveLength(1);
    expect([ids[1], ids[2]]).toContain((list.body as AddressBody[])[0]?.id);
  });

  it('enforces the 10-address limit under parallel creates', async () => {
    const customer = await signup();
    // Nine existing addresses straight in the database; the race is for
    // the tenth slot.
    for (let i = 0; i < 9; i++) {
      await helper.query(
        `INSERT INTO addresses (user_id, address_text, location, is_default)
         VALUES ($1, $2, ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography, $3)`,
        [customer.user.id, `Seeded ${i}`, i === 0],
      );
    }

    const [a, b] = await Promise.all([
      createAddress(customer.accessToken, { label: 'Tenth A' }),
      createAddress(customer.accessToken, { label: 'Tenth B' }),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    const refused = a.status === 409 ? a : b;
    expect(refused.body.code).toBe('ADDRESS_LIMIT_REACHED');

    const rows = await helper.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM addresses
        WHERE user_id = $1 AND deleted_at IS NULL`,
      [customer.user.id],
    );
    expect(Number(rows[0]?.count)).toBe(10);
  });

  it('deletes the account: tokens revoked, data scrubbed, order untouched, phone reusable', async () => {
    const customer = await signup();
    const address = await createAddress(customer.accessToken, {
      label: 'Home',
      recipientName: 'Test Customer',
      recipientPhone: '09812345678',
      landmark: 'Blue gate',
    });
    expect(address.status).toBe(201);
    await helper.query(
      `INSERT INTO device_tokens (user_id, push_token, platform) VALUES ($1, $2, 'android')`,
      [customer.user.id, `push-${randomUUID()}`],
    );
    const orderId = await insertOrder(customer.user.id, 'delivered');

    const deleted = await http().delete(`${BASE}/me`).set(bearer(customer.accessToken));
    expect(deleted.status).toBe(204);

    // Access and refresh tokens are both dead on the next call.
    const profileAfter = await http().get(`${BASE}/me`).set(bearer(customer.accessToken));
    expect(profileAfter.status).toBe(401);
    const refreshAfter = await http()
      .post(`${BASE}/auth/refresh`)
      .send({ refreshToken: customer.refreshToken });
    expect(refreshAfter.status).toBe(401);

    const users = await helper.query<{
      status: string;
      full_name: string;
      email: string | null;
      password_hash: string | null;
      deleted_at: Date | null;
    }>('SELECT status, full_name, email, password_hash, deleted_at FROM users WHERE id = $1', [
      customer.user.id,
    ]);
    expect(users[0]).toMatchObject({
      status: 'deleted',
      full_name: 'Deleted user',
      email: null,
      password_hash: null,
    });
    expect(users[0]?.deleted_at).not.toBeNull();

    const addresses = await helper.query<{
      address_text: string;
      recipient_name: string | null;
      recipient_phone: string | null;
      landmark: string | null;
      is_default: boolean;
      deleted_at: Date | null;
      lng: number;
      lat: number;
    }>(
      `SELECT address_text, recipient_name, recipient_phone, landmark, is_default, deleted_at,
              ST_X(location::geometry) AS lng, ST_Y(location::geometry) AS lat
         FROM addresses WHERE user_id = $1`,
      [customer.user.id],
    );
    expect(addresses).toHaveLength(1);
    expect(addresses[0]).toMatchObject({
      address_text: 'Deleted address',
      recipient_name: null,
      recipient_phone: null,
      landmark: null,
      is_default: false,
      lng: 0,
      lat: 0,
    });
    expect(addresses[0]?.deleted_at).not.toBeNull();

    const devices = await helper.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM device_tokens WHERE user_id = $1',
      [customer.user.id],
    );
    expect(Number(devices[0]?.count)).toBe(0);

    // The delivered order and its snapshot are untouched.
    const orders = await helper.query<{ status: string; delivery_address_text: string }>(
      'SELECT status, delivery_address_text FROM orders WHERE id = $1',
      [orderId],
    );
    expect(orders[0]).toEqual({ status: 'delivered', delivery_address_text: 'Snapshot Address' });

    const audits = await helper.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM audit_logs
        WHERE actor_user_id = $1 AND action = 'user.delete_account'`,
      [customer.user.id],
    );
    expect(Number(audits[0]?.count)).toBe(1);

    // The same phone registers a fresh account.
    const requested = await http()
      .post(`${BASE}/auth/otp/request`)
      .send({
        identifier: `returning${customer.phone.replace(/\D/g, '')}@example.com`,
        purpose: 'signup',
      });
    expect(requested.status).toBe(200);
    const verified = await http()
      .post(`${BASE}/auth/otp/verify`)
      .send({
        phone: customer.phone,
        email: `returning${customer.phone.replace(/\D/g, '')}@example.com`,
        channel: 'email',
        purpose: 'signup',
        code: CODE,
        fullName: 'Returning Customer',
        role: 'customer',
      });
    expect(verified.status).toBe(200);
    expect(verified.body.user.id).not.toBe(customer.user.id);
    createdUsers.push(verified.body.user.id as string);
  });

  it('blocks account deletion while an order is active', async () => {
    const customer = await signup();
    await insertOrder(customer.user.id, 'pending');

    const refused = await http().delete(`${BASE}/me`).set(bearer(customer.accessToken));
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('ACCOUNT_HAS_ACTIVE_ORDERS');

    const profile = await http().get(`${BASE}/me`).set(bearer(customer.accessToken));
    expect(profile.status).toBe(200);
    expect(profile.body.status).toBe('active');
  });

  it('rider two-stage deletion: request, approve to trash, restore, permanent scrub', async () => {
    const admin = await makeAdmin();
    const rider = await signup('rider');
    const suffix = randomUUID().slice(0, 8);
    const riderRow = await ownerPool.query<{ id: string }>(
      `INSERT INTO riders (user_id, address_text, home_location,
                           citizenship_no_enc, citizenship_no_hash,
                           license_no_enc, license_no_hash, license_expiry,
                           vehicle_type, vehicle_number, kyc_status)
       VALUES ($1, 'Kathmandu', ST_SetSRID(ST_MakePoint(80.59, 28.69), 4326)::geography,
               $2, $3, $4, $5, current_date + 365, 'motorcycle', $6, 'approved')
       RETURNING id`,
      [
        rider.user.id,
        Buffer.from(`enc-${suffix}`),
        Buffer.from(`cit-${suffix}`),
        Buffer.from(`enc2-${suffix}`),
        Buffer.from(`lic-${suffix}`),
        `DEL-${suffix}`,
      ],
    );
    const riderId = riderRow.rows[0]?.id as string;
    await ownerPool.query(
      `INSERT INTO rider_documents (rider_id, doc_type, file_key, status)
       VALUES ($1, 'nid_front', $2, 'approved'), ($1, 'license', $3, 'approved')`,
      [riderId, `kyc/${suffix}/nid`, `kyc/${suffix}/license`],
    );
    await helper.query(
      `INSERT INTO device_tokens (user_id, push_token, platform) VALUES ($1, $2, 'android')`,
      [rider.user.id, `push-${randomUUID()}`],
    );
    // An approved earning + an open payout against it: money that
    // blocks permanent delete, not approval/temporary delete.
    const earningCustomerId = await insertUser(helper, { role: 'customer' });
    createdUsers.push(earningCustomerId);
    const earningOrderId = await insertOrder(earningCustomerId, 'pending');
    const earning = await ownerPool.query<{ id: string }>(
      `INSERT INTO rider_earnings (rider_id, order_id, base_fee, status)
       VALUES ($1, $2, 200, 'approved') RETURNING id`,
      [riderId, earningOrderId],
    );
    const payout = await ownerPool.query<{ id: string }>(
      `INSERT INTO rider_payouts (rider_id, amount, method, status)
       VALUES ($1, 100, 'cash', 'requested') RETURNING id`,
      [riderId],
    );

    // No self-delete, ever — even with nothing open the answer is 403.
    const selfDelete = await http().delete(`${BASE}/me`).set(bearer(rider.accessToken));
    expect(selfDelete.status).toBe(403);

    // Ask (idempotently): the repeat returns the same pending request.
    const asked = await http()
      .post(`${BASE}/me/deletion-request`)
      .set(bearer(rider.accessToken))
      .send({ reason: 'Leaving the platform' });
    expect(asked.status).toBe(201);
    expect(asked.body).toMatchObject({ status: 'pending', reason: 'Leaving the platform' });
    const askedAgain = await http()
      .post(`${BASE}/me/deletion-request`)
      .set(bearer(rider.accessToken))
      .send({ reason: 'Second ask' });
    expect(askedAgain.status).toBe(201);
    expect(askedAgain.body.id).toBe(asked.body.id);
    expect(askedAgain.body.reason).toBe('Leaving the platform');
    const mine = await http().get(`${BASE}/me/deletion-request`).set(bearer(rider.accessToken));
    expect(mine.body.request).toMatchObject({ id: asked.body.id, status: 'pending' });

    // Admin queue: approval is not blocked by the open payout
    // (stage 2 blocker), permanent blockers name it.
    const queue = await http()
      .get(`${BASE}/admin/rider-deletion-requests?status=pending`)
      .set(bearer(admin.token));
    expect(queue.status).toBe(200);
    const queued = (queue.body.items as Array<Record<string, unknown>>).find(
      (item) => item.id === asked.body.id,
    );
    expect(queued).toMatchObject({ riderUserId: rider.user.id, blockers: [] });
    expect(queued?.permanentBlockers).toContain('open_payout');
    expect(JSON.stringify(queued)).not.toContain(rider.phone.slice(4));

    // Permanent delete before trash is refused; approve is stage 1.
    const tooEarly = await http()
      .post(`${BASE}/admin/users/${rider.user.id}/permanent-delete`)
      .set(bearer(admin.token))
      .send({ reason: 'Skip trash' });
    expect(tooEarly.status).toBe(409);
    expect(tooEarly.body.code).toBe('ACCOUNT_STATUS_CONFLICT');

    const approved = await http()
      .post(`${BASE}/admin/rider-deletion-requests/${asked.body.id}/approve`)
      .set(bearer(admin.token))
      .send({});
    expect(approved.status).toBe(200);
    expect(approved.body).toMatchObject({ status: 'approved', riderUserId: rider.user.id });
    expect(approved.body.temporaryDeletedAt).toBeTruthy();

    // Trashed: sessions dead, refresh dead, in the trash section
    // with the payout blocker, permanent still refused.
    const profileAfter = await http().get(`${BASE}/me`).set(bearer(rider.accessToken));
    expect(profileAfter.status).toBe(401);
    const refreshAfter = await http()
      .post(`${BASE}/auth/refresh`)
      .send({ refreshToken: rider.refreshToken });
    expect(refreshAfter.status).toBe(401);
    const trash = await http()
      .get(`${BASE}/admin/temporary-deleted-riders`)
      .set(bearer(admin.token));
    const trashed = (trash.body.items as Array<Record<string, unknown>>).find(
      (item) => item.id === rider.user.id,
    );
    expect(trashed).toBeTruthy();
    expect(trashed?.blockers).toContain('open_payout');
    const permanentBlocked = await http()
      .post(`${BASE}/admin/users/${rider.user.id}/permanent-delete`)
      .set(bearer(admin.token))
      .send({ reason: 'Erase now' });
    expect(permanentBlocked.status).toBe(409);
    expect(permanentBlocked.body.code).toBe('ACCOUNT_ANONYMISATION_BLOCKED');
    expect(permanentBlocked.body.params.blockers).toContain('open_payout');

    // Restore: fresh login works, rider offline, request approved.
    const restored = await http()
      .post(`${BASE}/admin/users/${rider.user.id}/restore-temporary-delete`)
      .set(bearer(admin.token))
      .send({ reason: 'Rider changed their mind' });
    expect(restored.status).toBe(200);
    expect(restored.body).toEqual({ id: rider.user.id, role: 'rider', status: 'active' });
    const fresh = await login(rider.phone);
    const profile = await http().get(`${BASE}/me`).set(bearer(fresh.accessToken));
    expect(profile.status).toBe(200);
    expect(profile.body.status).toBe('active');

    // Stage 1 again directly, settle the payout, then permanent.
    const trashedAgain = await http()
      .post(`${BASE}/admin/users/${rider.user.id}/temporary-delete`)
      .set(bearer(admin.token))
      .send({ reason: 'Leaving for good' });
    expect(trashedAgain.status).toBe(200);
    expect(trashedAgain.body).toMatchObject({ status: 'suspended', role: 'rider' });
    await ownerPool.query('DELETE FROM rider_payouts WHERE id = $1', [payout.rows[0]?.id]);
    await ownerPool.query(`UPDATE rider_earnings SET status = 'paid' WHERE id = $1`, [
      earning.rows[0]?.id,
    ]);
    const permanent = await http()
      .post(`${BASE}/admin/users/${rider.user.id}/permanent-delete`)
      .set(bearer(admin.token))
      .send({ reason: 'Erasure complete' });
    expect(permanent.status).toBe(200);
    expect(permanent.body).toEqual({ id: rider.user.id, role: 'rider', status: 'deleted' });

    const scrubbed = await ownerPool.query<{
      kyc_status: string;
      status: string;
      vehicle_number: string;
      address_text: string;
      citizenship_no_hash: Buffer;
      docs: number;
      devices: number;
    }>(
      `SELECT r.kyc_status, r.status, r.vehicle_number, r.address_text,
              r.citizenship_no_hash,
              (SELECT count(*)::int FROM rider_documents WHERE rider_id = r.id) AS docs,
              (SELECT count(*)::int FROM device_tokens WHERE user_id = $2) AS devices
         FROM riders r WHERE r.id = $1`,
      [riderId, rider.user.id],
    );
    expect(scrubbed.rows[0]?.kyc_status).toBe('expired');
    expect(scrubbed.rows[0]?.status).toBe('offline');
    expect(scrubbed.rows[0]?.vehicle_number).toMatch(/^DELETED-/);
    expect(scrubbed.rows[0]?.address_text).toBe('Deleted address');
    expect(scrubbed.rows[0]?.citizenship_no_hash.equals(Buffer.from(`cit-${suffix}`))).toBe(false);
    expect(scrubbed.rows[0]?.docs).toBe(0);
    expect(scrubbed.rows[0]?.devices).toBe(0);

    const audits = await helper.query<{ action: string }>(
      `SELECT action FROM audit_logs
        WHERE entity_id = $1
          AND action IN ('rider.temporary_delete', 'rider.restore_temporary_delete',
                         'rider.permanent_delete', 'user.anonymise')
        ORDER BY created_at, id`,
      [rider.user.id],
    );
    expect(audits.map((row) => row.action)).toEqual([
      'rider.temporary_delete',
      'rider.restore_temporary_delete',
      'rider.temporary_delete',
      'user.anonymise',
      'rider.permanent_delete',
    ]);
  });

  it('admin suspend kills the next request; reactivation allows a fresh login', async () => {
    const admin = await makeAdmin();
    const customer = await signup();

    const suspended = await http()
      .patch(`${BASE}/admin/users/${customer.user.id}/status`)
      .set(bearer(admin.token))
      .send({ status: 'suspended', reason: 'Repeated abuse reports' });
    expect(suspended.status).toBe(200);
    expect(suspended.body).toEqual({ id: customer.user.id, role: 'customer', status: 'suspended' });

    const nextRequest = await http().get(`${BASE}/me`).set(bearer(customer.accessToken));
    expect(nextRequest.status).toBe(401);
    const refresh = await http()
      .post(`${BASE}/auth/refresh`)
      .send({ refreshToken: customer.refreshToken });
    expect(refresh.status).toBe(401);

    const audits = await helper.query<{ actor_user_id: string; new_data: { reason?: string } }>(
      `SELECT actor_user_id, new_data FROM audit_logs
        WHERE entity_id = $1 AND action = 'user.status_change'`,
      [customer.user.id],
    );
    expect(audits).toHaveLength(1);
    expect(audits[0]?.actor_user_id).toBe(admin.id);
    expect(audits[0]?.new_data.reason).toBe('Repeated abuse reports');

    const reactivated = await http()
      .patch(`${BASE}/admin/users/${customer.user.id}/status`)
      .set(bearer(admin.token))
      .send({ status: 'active', reason: 'Appeal accepted' });
    expect(reactivated.status).toBe(200);

    // The pre-suspension access token stays dead; a fresh login works.
    const oldToken = await http().get(`${BASE}/me`).set(bearer(customer.accessToken));
    expect(oldToken.status).toBe(401);
    const fresh = await login(customer.phone);
    const profile = await http().get(`${BASE}/me`).set(bearer(fresh.accessToken));
    expect(profile.status).toBe(200);
    expect(profile.body.status).toBe('active');
  });

  it('refuses admin self-target, suspending an admin, missing and pending targets', async () => {
    const admin = await makeAdmin();
    const otherAdmin = await makeAdmin();
    const pendingId = await insertUser(helper, { status: 'pending_verification' });
    createdUsers.push(pendingId);

    const self = await http()
      .patch(`${BASE}/admin/users/${admin.id}/status`)
      .set(bearer(admin.token))
      .send({ status: 'suspended', reason: 'self' });
    expect(self.status).toBe(403);

    const suspendAdmin = await http()
      .patch(`${BASE}/admin/users/${otherAdmin.id}/status`)
      .set(bearer(admin.token))
      .send({ status: 'suspended', reason: 'lockout attempt' });
    expect(suspendAdmin.status).toBe(403);

    const missing = await http()
      .patch(`${BASE}/admin/users/${randomUUID()}/status`)
      .set(bearer(admin.token))
      .send({ status: 'suspended', reason: 'ghost' });
    expect(missing.status).toBe(404);

    const pending = await http()
      .patch(`${BASE}/admin/users/${pendingId}/status`)
      .set(bearer(admin.token))
      .send({ status: 'active', reason: 'skip verification' });
    expect(pending.status).toBe(409);
    expect(pending.body.code).toBe('ACCOUNT_STATUS_CONFLICT');

    // A customer cannot use the admin endpoint at all.
    const customer = await signup();
    const forbidden = await http()
      .patch(`${BASE}/admin/users/${pendingId}/status`)
      .set(bearer(customer.accessToken))
      .send({ status: 'suspended', reason: 'not an admin' });
    expect(forbidden.status).toBe(403);

    // Cookie-authenticated admin without the CSRF header is refused;
    // with the double-submit header the same call succeeds.
    const cookieOnly = await http()
      .patch(`${BASE}/admin/users/${customer.user.id}/status`)
      .set('Cookie', `et_at=${admin.token}`)
      .send({ status: 'suspended', reason: 'csrf probe' });
    expect(cookieOnly.status).toBe(403);
    expect(cookieOnly.body.code).toBe('CSRF_INVALID');

    const withCsrf = await http()
      .patch(`${BASE}/admin/users/${customer.user.id}/status`)
      .set('Cookie', `et_at=${admin.token}; et_csrf=csrf-value-123`)
      .set('X-CSRF-Token', 'csrf-value-123')
      .send({ status: 'suspended', reason: 'csrf ok' });
    expect(withCsrf.status).toBe(200);
  });
});
