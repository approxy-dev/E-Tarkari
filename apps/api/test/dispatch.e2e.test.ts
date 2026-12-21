import 'reflect-metadata';
import { randomBytes, randomUUID } from 'node:crypto';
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
import { DbService } from '../src/db/db.service.js';
import { API_GLOBAL_PREFIX, GLOBAL_PREFIX_EXEMPT_ROUTES } from '../src/http/routing.js';
import { MaintenanceJobs } from '../src/modules/jobs/maintenance-jobs.js';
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
 * T6.04 dispatch acceptance, real PostgreSQL:
 *
 *   - a ready order offers to the nearest online KYC riders
 *     within `dispatch_radius_m`, not to offline/pending/busy/
 *     far/stale-pin riders; the offer payload carries store,
 *     distance and fee estimate, never the customer;
 *   - two riders accepting concurrently: one wins, the loser
 *     gets 409 `ASSIGNMENT_NOT_AVAILABLE`, the order is
 *     assigned once and the winner is busy;
 *   - rejecting re-dispatches to the next rider (the round is
 *     capped at five open offers), and rejecting everyone
 *     leaves the order ready with no loop;
 *   - an expired offer cannot be accepted; the expiry job
 *     flips it, re-offers to the next riders, and a rerun is a
 *     no-op for that order;
 *   - admin manual assign works for an online KYC rider and
 *     refuses pending (`KYC_REQUIRED`), offline
 *     (`RIDER_OFFLINE`) and busy (`RIDER_BUSY`) riders.
 *
 * Fixtures sit in Kathmandu, away from the Kathmandu pin the
 * other suites leave online riders on, so dispatch candidates
 * are only this file's riders. Skips cleanly without
 * `etarkari_test`.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
// Kathmandu; 0.001° of latitude is roughly 111 m.
const STORE_PIN = { latitude: 27.7172, longitude: 85.324 };
const north = (metres: number) => STORE_PIN.latitude + metres / 111_000;

function digits(length: number): string {
  let out = '';
  while (out.length < length) out += String(Math.floor(Math.random() * 1e9));
  return out.slice(0, length);
}

interface RiderFixture {
  userId: string;
  token: string;
  riderId: string;
}

describeDb('dispatch (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const riderIds: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;
  let keyCounter = 0;
  const token = `dispatch${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  let storeId: string;
  let variantId: string;
  let owner: { id: string; token: string };
  let admin: { id: string; token: string };
  let customer: { id: string; token: string; addressId: string; phone: string };

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.120.${(ipCounter % 250) + 1}`;
  }

  function call(method: 'get' | 'post', path: string, auth?: string) {
    const req = request(app.getHttpServer())[method](path).set('X-Forwarded-For', nextIp());
    if (auth) req.set('Authorization', `Bearer ${auth}`);
    return req;
  }

  async function makeUser(role: string): Promise<{ id: string; token: string }> {
    const id = await insertUser(helper, {
      role: role as 'admin' | 'store_owner' | 'customer' | 'rider',
      phone: uniquePhone(),
    });
    createdUsers.push(id);
    const signed = await tokens.sign({
      userId: id,
      role: role as 'admin' | 'store_owner' | 'customer' | 'rider',
      sessionId: randomUUID(),
    });
    return { id, token: signed.token };
  }

  async function makeRider(): Promise<RiderFixture> {
    const user = await makeUser('rider');
    const rows = await helper.query<{ id: string }>(
      `INSERT INTO riders (user_id, address_text, home_location,
                           citizenship_no_enc, citizenship_no_hash,
                           license_no_enc, license_no_hash, license_expiry,
                           vehicle_type, vehicle_number, kyc_status, status)
       VALUES ($1, 'Kathmandu', ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography,
               $4, $5, $6, $7, '2030-01-15', 'motorcycle', $8, 'approved', 'offline')
       RETURNING id`,
      [
        user.id,
        STORE_PIN.longitude,
        STORE_PIN.latitude,
        randomBytes(16),
        randomBytes(32),
        randomBytes(16),
        randomBytes(32),
        `DSP${digits(8)}`,
      ],
    );
    riderIds.push(rows[0].id);
    return { userId: user.id, token: user.token, riderId: rows[0].id };
  }

  /** Every fixture rider offline, so a scenario's candidates are only its own. */
  async function allRidersOffline(): Promise<void> {
    await helper.query(`UPDATE riders SET status = 'offline' WHERE id = ANY($1::uuid[])`, [
      riderIds,
    ]);
  }

  async function configureRider(
    rider: RiderFixture,
    options: {
      status?: 'online' | 'offline' | 'busy';
      kycStatus?: 'approved' | 'pending';
      metresNorth?: number;
      locationAgeMinutes?: number;
      commissionRate?: string;
      bonus?: string;
    } = {},
  ): Promise<void> {
    await helper.query(
      `UPDATE riders
          SET status = $2, kyc_status = $3,
              current_location =
                ST_SetSRID(ST_MakePoint($4, $5), 4326)::geography,
              location_updated_at = now() - make_interval(mins => $6),
              rider_commission_rate = COALESCE($7::numeric, rider_commission_rate),
              per_delivery_bonus = COALESCE($8::numeric, per_delivery_bonus)
        WHERE id = $1`,
      [
        rider.riderId,
        options.status ?? 'online',
        options.kycStatus ?? 'approved',
        STORE_PIN.longitude,
        north(options.metresNorth ?? 100),
        options.locationAgeMinutes ?? 0,
        options.commissionRate ?? null,
        options.bonus ?? null,
      ],
    );
  }

  /** Places a COD order and walks it to ready; dispatch fires on ready. */
  async function readyOrder(): Promise<string> {
    keyCounter += 1;
    const placed = await call('post', `${BASE}/me/orders`, customer.token)
      .set('Idempotency-Key', `${token}-key-${keyCounter}`)
      .send({
        storeId,
        items: [{ variantId, quantity: '1' }],
        addressId: customer.addressId,
        paymentMethod: 'cod',
      });
    expect(placed.status, JSON.stringify(placed.body)).toBe(201);
    const orderId = placed.body.id as string;
    for (const action of ['accept', 'preparing']) {
      const res = await call(
        'post',
        `${BASE}/stores/${storeId}/orders/${orderId}/${action}`,
        owner.token,
      ).send({});
      expect(res.status, `${action}: ${JSON.stringify(res.body)}`).toBe(200);
    }
    const items = await helper.query<{ id: string }>(
      'SELECT id FROM order_items WHERE order_id = $1',
      [orderId],
    );
    const weighed = await request(app.getHttpServer())
      .patch(`${BASE}/stores/${storeId}/orders/${orderId}/items/${items[0].id}`)
      .set('X-Forwarded-For', nextIp())
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ quantityFulfilled: '1' });
    expect(weighed.status, JSON.stringify(weighed.body)).toBe(200);
    const ready = await call(
      'post',
      `${BASE}/stores/${storeId}/orders/${orderId}/ready`,
      owner.token,
    ).send({});
    expect(ready.status, JSON.stringify(ready.body)).toBe(200);
    expect(ready.body.status).toBe('ready_for_pickup');
    return orderId;
  }

  async function assignmentsOf(orderId: string) {
    return helper.query<{
      id: string;
      rider_id: string;
      status: string;
      ttl_seconds: number;
    }>(
      `SELECT id, rider_id, status,
              extract(epoch FROM (expires_at - offered_at))::int AS ttl_seconds
         FROM rider_assignments WHERE order_id = $1 ORDER BY offered_at, id`,
      [orderId],
    );
  }

  async function auditRows(action: string, entityIds: string[]) {
    return helper.query<{ actor_user_id: string | null; entity_id: string; new_data: unknown }>(
      `SELECT actor_user_id, entity_id, new_data FROM audit_logs
        WHERE entity_type = 'assignment' AND action = $1
          AND entity_id = ANY($2::uuid[])
        ORDER BY id`,
      [action, entityIds],
    );
  }

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-dispatch-e2e-'));

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = '123456';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-at-least-32-bytes-long';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-at-least-32-bytes';
    process.env.HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 17).toString('base64');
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

    owner = await makeUser('store_owner');
    admin = await makeUser('admin');
    const customerUser = await makeUser('customer');
    const phone = uniquePhone();
    const addresses = await helper.query<{ id: string }>(
      `INSERT INTO addresses (user_id, label, recipient_name, recipient_phone,
                              address_text, location)
       VALUES ($1, 'Home', 'Dispatch Customer', $2, 'Thamel, Kathmandu',
               ST_SetSRID(ST_MakePoint($3, $4), 4326)::geography)
       RETURNING id`,
      [customerUser.id, phone, STORE_PIN.longitude, STORE_PIN.latitude],
    );
    customer = { ...customerUser, addressId: addresses[0].id, phone };

    const stores = await helper.query<{ id: string }>(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text,
                           location, status, is_open, min_order_amount,
                           max_delivery_distance_m)
       VALUES ($1, 'Dispatch Store', 'डिस्प्याच पसल', $2, $3, 'Thamel, Kathmandu',
               ST_SetSRID(ST_MakePoint($4, $5), 4326)::geography,
               'approved', true, 0, 5000)
       RETURNING id`,
      [owner.id, `${token}-store`, uniquePhone(), STORE_PIN.longitude, STORE_PIN.latitude],
    );
    storeId = stores[0].id;
    await helper.query(
      `INSERT INTO delivery_fee_tiers (store_id, up_to_distance_m, fee) VALUES ($1, 3000, 50)`,
      [storeId],
    );
    const products = await helper.query<{ id: string }>(
      `INSERT INTO products (store_id, name_en, name_ne, base_unit, is_active)
       VALUES ($1, $2, 'तरकारी', 'kg', true) RETURNING id`,
      [storeId, `Dispatch Tomato ${token}`],
    );
    await helper.query(
      `INSERT INTO inventory_movements (product_id, reason, qty_change)
       VALUES ($1, 'restock', 1000)`,
      [products[0].id],
    );
    const variants = await helper.query<{ id: string }>(
      `INSERT INTO product_variants (product_id, name_en, name_ne, unit, base_qty, price,
                                     allow_fractional, qty_step, min_order_qty, is_active)
       VALUES ($1, 'Per kg', 'प्रति केजी', 'kg', 1, 100, true, 0.25, 0.5, true)
       RETURNING id`,
      [products[0].id],
    );
    variantId = variants[0].id;
  });

  afterAll(async () => {
    await app?.close();
    if (helper !== undefined) {
      // Leave no online rider or open offer behind for later suites.
      await helper.query(
        `UPDATE rider_assignments SET status = 'cancelled', responded_at = now()
          WHERE rider_id = ANY($1::uuid[]) AND status = 'offered'`,
        [riderIds],
      );
      await helper.query(`UPDATE riders SET status = 'offline' WHERE id = ANY($1::uuid[])`, [
        riderIds,
      ]);
      await releaseUsers(helper, createdUsers);
      await helper.close();
    }
    if (storageDir) await rm(storageDir, { recursive: true, force: true });
    process.env = savedEnv;
  });

  it('ready offers to nearest eligible riders only; payload has no customer', async () => {
    const near = await makeRider();
    const mid = await makeRider();
    const far = await makeRider();
    const offline = await makeRider();
    const pending = await makeRider();
    const busy = await makeRider();
    const stale = await makeRider();
    await allRidersOffline();
    await configureRider(near, { metresNorth: 100, commissionRate: '80', bonus: '5' });
    await configureRider(mid, { metresNorth: 500 });
    await configureRider(far, { metresNorth: 7000 });
    await configureRider(offline, { status: 'offline', metresNorth: 50 });
    await configureRider(pending, { status: 'offline', kycStatus: 'pending', metresNorth: 50 });
    await configureRider(busy, { status: 'busy', metresNorth: 50 });
    await configureRider(stale, { metresNorth: 50, locationAgeMinutes: 10 });

    const orderId = await readyOrder();
    const assignments = await assignmentsOf(orderId);
    expect(assignments.map((row) => row.rider_id).sort()).toEqual(
      [near.riderId, mid.riderId].sort(),
    );
    expect(assignments.every((row) => row.status === 'offered')).toBe(true);
    expect(assignments.every((row) => row.ttl_seconds === 30)).toBe(true);

    const offers = await auditRows(
      'assignment.offer',
      assignments.map((row) => row.id),
    );
    expect(offers).toHaveLength(2);
    expect(offers.every((row) => row.actor_user_id === owner.id)).toBe(true);

    // The rider's list: store, distance, fee estimate — no customer.
    const list = await call('get', `${BASE}/me/rider/assignments`, near.token);
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    const offer = list.body.items.find((item: { orderId: string }) => item.orderId === orderId);
    expect(offer).toMatchObject({
      status: 'offered',
      store: { id: storeId, nameEn: 'Dispatch Store' },
      // 50 fee at 80% + 5 bonus, the delivery-snapshot formula.
      riderFeeEstimate: '45.00',
      orderTotal: '150.00',
      paymentMethod: 'cod',
      itemCount: 1,
    });
    expect(offer.pickupDistanceM).toBeGreaterThan(50);
    expect(offer.pickupDistanceM).toBeLessThan(200);
    expect(JSON.stringify(list.body)).not.toContain(customer.phone);
    expect(JSON.stringify(list.body)).not.toContain('Dispatch Customer');
    expect(offer).not.toHaveProperty('customerPhone');

    // Non-rider and anonymous callers never see offers.
    expect((await call('get', `${BASE}/me/rider/assignments`, customer.token)).status).toBe(403);
    expect((await call('get', `${BASE}/me/rider/assignments`)).status).toBe(401);
    // The far rider was offered nothing.
    const farList = await call('get', `${BASE}/me/rider/assignments`, far.token);
    expect(farList.body.items.some((item: { orderId: string }) => item.orderId === orderId)).toBe(
      false,
    );
  });

  it('two riders accept concurrently: one wins, loser ASSIGNMENT_NOT_AVAILABLE', async () => {
    const first = await makeRider();
    const second = await makeRider();
    await allRidersOffline();
    await configureRider(first, { metresNorth: 100 });
    await configureRider(second, { metresNorth: 200 });

    const orderId = await readyOrder();
    const assignments = await assignmentsOf(orderId);
    expect(assignments).toHaveLength(2);
    const byRider = new Map(assignments.map((row) => [row.rider_id, row.id]));

    const [a, b] = await Promise.all([
      call(
        'post',
        `${BASE}/me/rider/assignments/${byRider.get(first.riderId)}/accept`,
        first.token,
      ).send({}),
      call(
        'post',
        `${BASE}/me/rider/assignments/${byRider.get(second.riderId)}/accept`,
        second.token,
      ).send({}),
    ]);
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([200, 409]);
    const loser = a.status === 409 ? a : b;
    expect(loser.body.code).toBe('ASSIGNMENT_NOT_AVAILABLE');
    const winner = a.status === 200 ? first : second;
    const winnerAssignment = byRider.get(winner.riderId) as string;
    expect((a.status === 200 ? a : b).body).toMatchObject({
      status: 'accepted',
      orderStatus: 'rider_assigned',
    });

    const orders = await helper.query<{ status: string; rider_id: string }>(
      'SELECT status, rider_id FROM orders WHERE id = $1',
      [orderId],
    );
    expect(orders[0]).toEqual({ status: 'rider_assigned', rider_id: winner.riderId });
    const riders = await helper.query<{ id: string; status: string }>(
      'SELECT id, status FROM riders WHERE id = ANY($1::uuid[])',
      [[first.riderId, second.riderId]],
    );
    expect(riders.find((row) => row.id === winner.riderId)?.status).toBe('busy');
    expect(riders.find((row) => row.id !== winner.riderId)?.status).toBe('online');
    const after = await assignmentsOf(orderId);
    expect(after.filter((row) => row.status === 'accepted')).toHaveLength(1);
    expect(after.filter((row) => row.status === 'cancelled')).toHaveLength(1);
    expect(
      await auditRows(
        'assignment.accept',
        after.map((row) => row.id),
      ),
    ).toHaveLength(1);

    // The winner retrying their accept is an idempotent success.
    const retry = await call(
      'post',
      `${BASE}/me/rider/assignments/${winnerAssignment}/accept`,
      winner.token,
    ).send({});
    expect(retry.status).toBe(200);
    expect(retry.body.status).toBe('accepted');
  });

  it('reject re-dispatches past the five-offer cap; rejecting all leaves it ready', async () => {
    const pool: RiderFixture[] = [];
    for (let i = 0; i < 6; i += 1) pool.push(await makeRider());
    await allRidersOffline();
    for (let i = 0; i < pool.length; i += 1) {
      await configureRider(pool[i], { metresNorth: 100 + i * 100 });
    }

    const orderId = await readyOrder();
    let assignments = await assignmentsOf(orderId);
    // Five open offers, nearest first; the sixth rider holds none.
    expect(assignments).toHaveLength(5);
    expect(assignments.map((row) => row.rider_id)).not.toContain(pool[5].riderId);

    const nearest = assignments.find((row) => row.rider_id === pool[0].riderId);
    const rejected = await call(
      'post',
      `${BASE}/me/rider/assignments/${nearest?.id}/reject`,
      pool[0].token,
    ).send({});
    expect(rejected.status, JSON.stringify(rejected.body)).toBe(200);
    expect(rejected.body.status).toBe('rejected');

    assignments = await assignmentsOf(orderId);
    expect(assignments).toHaveLength(6);
    expect(assignments.find((row) => row.rider_id === pool[5].riderId)?.status).toBe('offered');
    expect(
      await auditRows(
        'assignment.reject',
        assignments.map((row) => row.id),
      ),
    ).toHaveLength(1);

    // Everyone else rejects too: no re-ask, no loop, order stays ready.
    for (const rider of pool.slice(1)) {
      const open = (await assignmentsOf(orderId)).find(
        (row) => row.rider_id === rider.riderId && row.status === 'offered',
      );
      expect(open, rider.riderId).toBeDefined();
      const res = await call(
        'post',
        `${BASE}/me/rider/assignments/${open?.id}/reject`,
        rider.token,
      ).send({});
      expect(res.status).toBe(200);
    }
    assignments = await assignmentsOf(orderId);
    expect(assignments).toHaveLength(6);
    expect(assignments.every((row) => row.status === 'rejected')).toBe(true);
    const orders = await helper.query<{ status: string; rider_id: string | null }>(
      'SELECT status, rider_id FROM orders WHERE id = $1',
      [orderId],
    );
    expect(orders[0]).toEqual({ status: 'ready_for_pickup', rider_id: null });
  });

  it('expired offer cannot be accepted; expiry job flips and re-offers, rerun no-op', async () => {
    const first = await makeRider();
    const second = await makeRider();
    const third = await makeRider();
    const fourth = await makeRider();
    await allRidersOffline();
    await configureRider(first, { metresNorth: 100 });
    await configureRider(second, { metresNorth: 200 });
    await configureRider(third, { status: 'offline', metresNorth: 300 });
    await configureRider(fourth, { status: 'offline', metresNorth: 400 });

    const orderId = await readyOrder();
    let assignments = await assignmentsOf(orderId);
    expect(assignments.map((row) => row.rider_id).sort()).toEqual(
      [first.riderId, second.riderId].sort(),
    );
    const firstAssignment = assignments.find((row) => row.rider_id === first.riderId);

    // Let the offers lapse, then bring the next riders online.
    await helper.query(
      `UPDATE rider_assignments SET expires_at = now() - interval '1 second'
        WHERE order_id = $1 AND status = 'offered'`,
      [orderId],
    );
    await configureRider(third, { metresNorth: 300 });
    await configureRider(fourth, { metresNorth: 400 });

    const list = await call('get', `${BASE}/me/rider/assignments`, first.token);
    expect(list.body.items.some((item: { orderId: string }) => item.orderId === orderId)).toBe(
      false,
    );
    const accept = await call(
      'post',
      `${BASE}/me/rider/assignments/${firstAssignment?.id}/accept`,
      first.token,
    ).send({});
    expect(accept.status).toBe(409);
    expect(accept.body.code).toBe('ASSIGNMENT_NOT_AVAILABLE');
    expect(accept.body.params).toMatchObject({ reason: 'expired' });

    const jobs = new MaintenanceJobs(app.get(DbService), {
      onInventoryDrift: () => undefined,
    });
    await jobs.expireAssignments(Date.now());

    assignments = await assignmentsOf(orderId);
    const byRider = new Map(assignments.map((row) => [row.rider_id, row.status]));
    expect(byRider.get(first.riderId)).toBe('expired');
    expect(byRider.get(second.riderId)).toBe('expired');
    expect(byRider.get(third.riderId)).toBe('offered');
    expect(byRider.get(fourth.riderId)).toBe('offered');
    const expiredAudits = await auditRows(
      'assignment.expire',
      assignments.map((row) => row.id),
    );
    expect(expiredAudits).toHaveLength(2);
    expect(expiredAudits.every((row) => row.actor_user_id === null)).toBe(true);

    // Rerun: nothing for this order flips or is offered again.
    const before = await assignmentsOf(orderId);
    await jobs.expireAssignments(Date.now());
    const after = await assignmentsOf(orderId);
    expect(after).toEqual(before);
    expect(
      await auditRows(
        'assignment.expire',
        after.map((row) => row.id),
      ),
    ).toHaveLength(2);
  });

  it('admin manual assign: KYC/offline/busy refused, online assigned atomically', async () => {
    const pending = await makeRider();
    const offline = await makeRider();
    const busy = await makeRider();
    const online = await makeRider();
    await allRidersOffline();
    await configureRider(pending, { status: 'offline', kycStatus: 'pending' });
    await configureRider(offline, { status: 'offline' });
    await configureRider(busy, { status: 'busy' });
    await configureRider(online, { status: 'offline' });

    // Nobody eligible at ready: no offers, the fallback's moment.
    const orderId = await readyOrder();
    expect(await assignmentsOf(orderId)).toHaveLength(0);

    const assign = (auth: string, riderId: string) =>
      call('post', `${BASE}/admin/orders/${orderId}/assign`, auth).send({ riderId });

    expect((await assign(customer.token, online.riderId)).status).toBe(403);
    const pendingRes = await assign(admin.token, pending.riderId);
    expect(pendingRes.status).toBe(403);
    expect(pendingRes.body.code).toBe('KYC_REQUIRED');
    const offlineRes = await assign(admin.token, offline.riderId);
    expect(offlineRes.status).toBe(409);
    expect(offlineRes.body.code).toBe('RIDER_OFFLINE');
    const busyRes = await assign(admin.token, busy.riderId);
    expect(busyRes.status).toBe(409);
    expect(busyRes.body.code).toBe('RIDER_BUSY');
    expect(await assignmentsOf(orderId)).toHaveLength(0);

    await configureRider(online, { metresNorth: 100 });
    const assigned = await assign(admin.token, online.riderId);
    expect(assigned.status, JSON.stringify(assigned.body)).toBe(201);
    expect(assigned.body).toMatchObject({
      status: 'accepted',
      orderStatus: 'rider_assigned',
      riderId: online.riderId,
    });
    const orders = await helper.query<{ status: string; rider_id: string }>(
      'SELECT status, rider_id FROM orders WHERE id = $1',
      [orderId],
    );
    expect(orders[0]).toEqual({ status: 'rider_assigned', rider_id: online.riderId });
    const riders = await helper.query<{ status: string }>(
      'SELECT status FROM riders WHERE id = $1',
      [online.riderId],
    );
    expect(riders[0].status).toBe('busy');
    const audits = await auditRows('assignment.accept', [assigned.body.id as string]);
    expect(audits).toHaveLength(1);
    expect(audits[0].actor_user_id).toBe(admin.id);
    expect(audits[0].new_data).toMatchObject({ via: 'admin_manual' });

    // A decided order cannot be assigned again.
    const again = await assign(admin.token, online.riderId);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('INVALID_ORDER_STATE');
  });
});
