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
 * T6.05 rider pull listing acceptance, real PostgreSQL:
 *
 *   - ready, unassigned orders within the radius are listed
 *     nearest first with the snapshot fee formula and no
 *     customer facts; non-ready, far and already-offered-to-me
 *     orders are excluded; the radius defaults to the dispatch
 *     setting and is bounds-checked;
 *   - claiming assigns atomically (rider busy, other offers
 *     cancelled, one `assignment.accept` audit with
 *     `via: 'rider_claim'`), a retry is idempotent, and taken /
 *     non-ready claims answer `ASSIGNMENT_NOT_AVAILABLE`;
 *   - two riders claiming concurrently: one 201, one 409;
 *   - offline / pending / busy / stale-pin riders get the
 *     distinct gate errors on both list and claim;
 *   - a previously rejected order is claimable via pull, and
 *     claiming an order you hold an open offer on accepts it.
 *
 * Fixtures sit in Pokhara, away from the Kathmandu dispatch
 * suite and the Kathmandu pin other suites leave riders on, so
 * candidates are only this file's riders. Riders are kept
 * offline while an order becomes ready when the scenario needs
 * no push offers, then brought online to pull. Skips cleanly
 * without `etarkari_test`.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
// Pokhara; 0.001° of latitude is roughly 111 m.
const STORE_PIN = { latitude: 28.2096, longitude: 83.9856 };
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

interface StoreFixture {
  storeId: string;
  variantId: string;
}

describeDb('rider available orders (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const riderIds: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;
  let keyCounter = 0;
  const token = `pull${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  let nearStore: StoreFixture;
  let farStore: StoreFixture;
  let owner: { id: string; token: string };
  let customer: { id: string; token: string; addressId: string; phone: string };

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.121.${(ipCounter % 250) + 1}`;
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
       VALUES ($1, 'Pokhara', ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography,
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
        `PUL${digits(8)}`,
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

  async function placeOrder(store: StoreFixture): Promise<string> {
    keyCounter += 1;
    const placed = await call('post', `${BASE}/me/orders`, customer.token)
      .set('Idempotency-Key', `${token}-key-${keyCounter}`)
      .send({
        storeId: store.storeId,
        items: [{ variantId: store.variantId, quantity: '1' }],
        addressId: customer.addressId,
        paymentMethod: 'cod',
      });
    expect(placed.status, JSON.stringify(placed.body)).toBe(201);
    return placed.body.id as string;
  }

  /** Places a COD order and walks it to ready; dispatch fires on ready. */
  async function readyOrder(store: StoreFixture): Promise<string> {
    const orderId = await placeOrder(store);
    for (const action of ['accept', 'preparing']) {
      const res = await call(
        'post',
        `${BASE}/stores/${store.storeId}/orders/${orderId}/${action}`,
        owner.token,
      ).send({});
      expect(res.status, `${action}: ${JSON.stringify(res.body)}`).toBe(200);
    }
    const items = await helper.query<{ id: string }>(
      'SELECT id FROM order_items WHERE order_id = $1',
      [orderId],
    );
    const weighed = await request(app.getHttpServer())
      .patch(`${BASE}/stores/${store.storeId}/orders/${orderId}/items/${items[0].id}`)
      .set('X-Forwarded-For', nextIp())
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ quantityFulfilled: '1' });
    expect(weighed.status, JSON.stringify(weighed.body)).toBe(200);
    const ready = await call(
      'post',
      `${BASE}/stores/${store.storeId}/orders/${orderId}/ready`,
      owner.token,
    ).send({});
    expect(ready.status, JSON.stringify(ready.body)).toBe(200);
    expect(ready.body.status).toBe('ready_for_pickup');
    return orderId;
  }

  async function assignmentsOf(orderId: string) {
    return helper.query<{ id: string; rider_id: string; status: string }>(
      `SELECT id, rider_id, status FROM rider_assignments
        WHERE order_id = $1 ORDER BY offered_at, id`,
      [orderId],
    );
  }

  async function claimAudits(orderId: string) {
    return helper.query<{ actor_user_id: string | null; new_data: { via?: string } }>(
      `SELECT actor_user_id, new_data FROM audit_logs
        WHERE entity_type = 'assignment' AND action = 'assignment.accept'
          AND new_data->>'orderId' = $1
        ORDER BY id`,
      [orderId],
    );
  }

  function listedIds(body: { items: Array<{ orderId: string }> }): string[] {
    return body.items.map((item) => item.orderId);
  }

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-available-orders-e2e-'));

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = '123456';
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
    const customerUser = await makeUser('customer');
    const phone = uniquePhone();
    const addresses = await helper.query<{ id: string }>(
      `INSERT INTO addresses (user_id, label, recipient_name, recipient_phone,
                              address_text, location)
       VALUES ($1, 'Home', 'Pull Customer', $2, 'Lakeside, Pokhara',
               ST_SetSRID(ST_MakePoint($3, $4), 4326)::geography)
       RETURNING id`,
      [customerUser.id, phone, STORE_PIN.longitude, STORE_PIN.latitude],
    );
    customer = { ...customerUser, addressId: addresses[0].id, phone };

    async function makeStore(label: string, metresNorth: number): Promise<StoreFixture> {
      const stores = await helper.query<{ id: string }>(
        `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text,
                             location, status, is_open, min_order_amount,
                             max_delivery_distance_m)
         VALUES ($1, $2, 'पुल पसल', $3, $4, 'Lakeside, Pokhara',
                 ST_SetSRID(ST_MakePoint($5, $6), 4326)::geography,
                 'approved', true, 0, 5000)
         RETURNING id`,
        [
          owner.id,
          `Pull Store ${label}`,
          `${token}-${label}`,
          uniquePhone(),
          STORE_PIN.longitude,
          north(metresNorth),
        ],
      );
      const storeId = stores[0].id;
      await helper.query(
        `INSERT INTO delivery_fee_tiers (store_id, up_to_distance_m, fee) VALUES ($1, 3000, 50)`,
        [storeId],
      );
      const products = await helper.query<{ id: string }>(
        `INSERT INTO products (store_id, name_en, name_ne, base_unit, is_active)
         VALUES ($1, $2, 'तरकारी', 'kg', true) RETURNING id`,
        [storeId, `Pull Tomato ${label} ${token}`],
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
      return { storeId, variantId: variants[0].id };
    }

    nearStore = await makeStore('near', 0);
    farStore = await makeStore('far', 2000);
  });

  afterAll(async () => {
    await app?.close();
    if (helper !== undefined) {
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

  it('lists ready orders nearest first; non-ready, far and offered-to-me excluded', async () => {
    const rider = await makeRider();
    await allRidersOffline();
    // Offline while both become ready, so push offers nobody and
    // the pull listing is the only surface.
    const nearOrder = await readyOrder(nearStore);
    const farOrder = await readyOrder(farStore);
    const pendingOrder = await placeOrder(nearStore);
    await configureRider(rider, { metresNorth: 100, commissionRate: '80', bonus: '5' });

    const list = await call('get', `${BASE}/me/rider/available-orders`, rider.token);
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    expect(list.body.radiusM).toBe(5000);
    const ids = listedIds(list.body);
    expect(ids).toContain(nearOrder);
    expect(ids).toContain(farOrder);
    expect(ids.indexOf(nearOrder)).toBeLessThan(ids.indexOf(farOrder));
    expect(ids).not.toContain(pendingOrder);

    const item = list.body.items.find((entry: { orderId: string }) => entry.orderId === nearOrder);
    expect(item).toMatchObject({
      store: { id: nearStore.storeId, nameEn: 'Pull Store near' },
      // 50 fee at 80% + 5 bonus, the delivery-snapshot formula.
      riderFeeEstimate: '45.00',
      orderTotal: '150.00',
      paymentMethod: 'cod',
      itemCount: 1,
    });
    expect(item.pickupDistanceM).toBeGreaterThan(50);
    expect(item.pickupDistanceM).toBeLessThan(200);
    expect(item.readyAgeSeconds).toBeGreaterThanOrEqual(0);
    expect(JSON.stringify(list.body)).not.toContain(customer.phone);
    expect(JSON.stringify(list.body)).not.toContain('Pull Customer');
    expect(item).not.toHaveProperty('customerPhone');

    // The fee estimate is the snapshot formula, judged in SQL.
    const formula = await helper.query<{ estimate: string }>(
      `SELECT (round(o.delivery_fee * r.rider_commission_rate / 100, 2)
                + r.per_delivery_bonus)::text AS estimate
         FROM orders o, riders r WHERE o.id = $1 AND r.id = $2`,
      [nearOrder, rider.riderId],
    );
    expect(item.riderFeeEstimate).toBe(formula[0].estimate);

    // A tighter radius drops the far store's order; an invalid
    // radius is a validation refusal, not a silent default.
    const tight = await call('get', `${BASE}/me/rider/available-orders?radiusM=1000`, rider.token);
    expect(tight.body.radiusM).toBe(1000);
    expect(listedIds(tight.body)).toContain(nearOrder);
    expect(listedIds(tight.body)).not.toContain(farOrder);
    for (const bad of ['50', '50001', 'nearby', '100.5']) {
      const res = await call(
        'get',
        `${BASE}/me/rider/available-orders?radiusM=${bad}`,
        rider.token,
      );
      expect(res.status, bad).toBe(422);
    }

    // Already offered to me: on the assignments list, not here.
    const offered = await makeRider();
    await allRidersOffline();
    await configureRider(offered, { metresNorth: 100 });
    const offeredOrder = await readyOrder(nearStore);
    expect(
      (await assignmentsOf(offeredOrder)).some(
        (row) => row.rider_id === offered.riderId && row.status === 'offered',
      ),
    ).toBe(true);
    const offeredList = await call('get', `${BASE}/me/rider/available-orders`, offered.token);
    expect(listedIds(offeredList.body)).not.toContain(offeredOrder);
    const offers = await call('get', `${BASE}/me/rider/assignments`, offered.token);
    expect(
      offers.body.items.some((entry: { orderId: string }) => entry.orderId === offeredOrder),
    ).toBe(true);
  });

  it('claim assigns atomically, cancels other offers, audits rider_claim', async () => {
    const holder = await makeRider();
    const claimer = await makeRider();
    const bystander = await makeRider();
    await allRidersOffline();
    await configureRider(holder, { metresNorth: 100 });
    const orderId = await readyOrder(nearStore);
    expect(await assignmentsOf(orderId)).toHaveLength(1);
    await configureRider(claimer, { metresNorth: 200 });
    await configureRider(bystander, { metresNorth: 300 });

    const claimed = await call(
      'post',
      `${BASE}/me/rider/available-orders/${orderId}/claim`,
      claimer.token,
    ).send({});
    expect(claimed.status, JSON.stringify(claimed.body)).toBe(201);
    expect(claimed.body).toMatchObject({
      orderId,
      riderId: claimer.riderId,
      status: 'accepted',
      orderStatus: 'rider_assigned',
    });

    const orders = await helper.query<{ status: string; rider_id: string }>(
      'SELECT status, rider_id FROM orders WHERE id = $1',
      [orderId],
    );
    expect(orders[0]).toEqual({ status: 'rider_assigned', rider_id: claimer.riderId });
    const riders = await helper.query<{ id: string; status: string }>(
      'SELECT id, status FROM riders WHERE id = ANY($1::uuid[])',
      [[claimer.riderId, holder.riderId]],
    );
    expect(riders.find((row) => row.id === claimer.riderId)?.status).toBe('busy');
    const assignments = await assignmentsOf(orderId);
    expect(assignments.filter((row) => row.status === 'accepted')).toHaveLength(1);
    expect(assignments.find((row) => row.rider_id === holder.riderId)?.status).toBe('cancelled');
    const audits = await claimAudits(orderId);
    expect(audits).toHaveLength(1);
    expect(audits[0].actor_user_id).toBe(claimer.userId);
    expect(audits[0].new_data.via).toBe('rider_claim');

    // Assigned orders leave the listing; a taken claim and a
    // non-ready claim are the one 409; a missing order is 404.
    const bystanderList = await call('get', `${BASE}/me/rider/available-orders`, bystander.token);
    expect(listedIds(bystanderList.body)).not.toContain(orderId);
    const taken = await call(
      'post',
      `${BASE}/me/rider/available-orders/${orderId}/claim`,
      bystander.token,
    ).send({});
    expect(taken.status).toBe(409);
    expect(taken.body.code).toBe('ASSIGNMENT_NOT_AVAILABLE');
    const pendingOrder = await placeOrder(nearStore);
    const nonReady = await call(
      'post',
      `${BASE}/me/rider/available-orders/${pendingOrder}/claim`,
      bystander.token,
    ).send({});
    expect(nonReady.status).toBe(409);
    expect(nonReady.body.code).toBe('ASSIGNMENT_NOT_AVAILABLE');
    const missing = await call(
      'post',
      `${BASE}/me/rider/available-orders/${randomUUID()}/claim`,
      bystander.token,
    ).send({});
    expect(missing.status).toBe(404);

    // The winner's retry is idempotent; a second claim while
    // busy is RIDER_BUSY.
    const retry = await call(
      'post',
      `${BASE}/me/rider/available-orders/${orderId}/claim`,
      claimer.token,
    ).send({});
    expect(retry.status).toBe(201);
    expect(retry.body.id).toBe(claimed.body.id);
    expect(await claimAudits(orderId)).toHaveLength(1);
    await allRidersOffline();
    await configureRider(claimer, { status: 'busy', metresNorth: 200 });
    const secondOrder = await readyOrder(nearStore);
    const busyClaim = await call(
      'post',
      `${BASE}/me/rider/available-orders/${secondOrder}/claim`,
      claimer.token,
    ).send({});
    expect(busyClaim.status).toBe(409);
    expect(busyClaim.body.code).toBe('RIDER_BUSY');
  });

  it('two riders claim concurrently: one wins, loser ASSIGNMENT_NOT_AVAILABLE', async () => {
    const first = await makeRider();
    const second = await makeRider();
    await allRidersOffline();
    const orderId = await readyOrder(nearStore);
    await configureRider(first, { metresNorth: 100 });
    await configureRider(second, { metresNorth: 200 });

    const [a, b] = await Promise.all([
      call('post', `${BASE}/me/rider/available-orders/${orderId}/claim`, first.token).send({}),
      call('post', `${BASE}/me/rider/available-orders/${orderId}/claim`, second.token).send({}),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    const loser = a.status === 409 ? a : b;
    expect(loser.body.code).toBe('ASSIGNMENT_NOT_AVAILABLE');
    const assignments = await assignmentsOf(orderId);
    expect(assignments.filter((row) => row.status === 'accepted')).toHaveLength(1);
    expect(await claimAudits(orderId)).toHaveLength(1);
  });

  it('offline, pending, busy and stale-pin riders get distinct gate errors', async () => {
    const offline = await makeRider();
    const pending = await makeRider();
    const busy = await makeRider();
    const stale = await makeRider();
    await allRidersOffline();
    const orderId = await readyOrder(nearStore);
    await configureRider(offline, { status: 'offline', metresNorth: 100 });
    await configureRider(pending, { status: 'offline', kycStatus: 'pending', metresNorth: 100 });
    await configureRider(busy, { status: 'busy', metresNorth: 100 });
    await configureRider(stale, { metresNorth: 100, locationAgeMinutes: 10 });

    const cases: Array<[RiderFixture, number, string]> = [
      [offline, 409, 'RIDER_OFFLINE'],
      [pending, 403, 'KYC_REQUIRED'],
      [busy, 409, 'RIDER_BUSY'],
      [stale, 422, 'LOCATION_REQUIRED'],
    ];
    for (const [rider, status, code] of cases) {
      const list = await call('get', `${BASE}/me/rider/available-orders`, rider.token);
      expect(list.status, code).toBe(status);
      expect(list.body.code).toBe(code);
      const claim = await call(
        'post',
        `${BASE}/me/rider/available-orders/${orderId}/claim`,
        rider.token,
      ).send({});
      expect(claim.status, code).toBe(status);
      expect(claim.body.code).toBe(code);
    }
    expect(await assignmentsOf(orderId)).toHaveLength(0);

    // Not onboarded is 404 on both; a customer is 403.
    const notOnboarded = await makeUser('rider');
    expect(
      (await call('get', `${BASE}/me/rider/available-orders`, notOnboarded.token)).status,
    ).toBe(404);
    expect(
      (
        await call(
          'post',
          `${BASE}/me/rider/available-orders/${orderId}/claim`,
          notOnboarded.token,
        ).send({})
      ).status,
    ).toBe(404);
    expect((await call('get', `${BASE}/me/rider/available-orders`, customer.token)).status).toBe(
      403,
    );
    expect((await call('get', `${BASE}/me/rider/available-orders`)).status).toBe(401);
  });

  it('a rejected order is claimable via pull; claiming an open offer accepts it', async () => {
    const rejecter = await makeRider();
    await allRidersOffline();
    await configureRider(rejecter, { metresNorth: 100 });
    const rejectedOrder = await readyOrder(nearStore);
    const offer = (await assignmentsOf(rejectedOrder)).find(
      (row) => row.rider_id === rejecter.riderId,
    );
    expect(offer?.status).toBe('offered');
    const rejected = await call(
      'post',
      `${BASE}/me/rider/assignments/${offer?.id}/reject`,
      rejecter.token,
    ).send({});
    expect(rejected.status).toBe(200);

    // Push never re-asks, but pull is the rider changing their mind.
    const list = await call('get', `${BASE}/me/rider/available-orders`, rejecter.token);
    expect(listedIds(list.body)).toContain(rejectedOrder);
    const reclaimed = await call(
      'post',
      `${BASE}/me/rider/available-orders/${rejectedOrder}/claim`,
      rejecter.token,
    ).send({});
    expect(reclaimed.status, JSON.stringify(reclaimed.body)).toBe(201);
    expect(reclaimed.body.status).toBe('accepted');
    expect(reclaimed.body.id).not.toBe(offer?.id);

    const offered = await makeRider();
    await allRidersOffline();
    await configureRider(offered, { metresNorth: 100 });
    const offeredOrder = await readyOrder(nearStore);
    const openOffer = (await assignmentsOf(offeredOrder)).find(
      (row) => row.rider_id === offered.riderId,
    );
    expect(openOffer?.status).toBe('offered');
    const claimed = await call(
      'post',
      `${BASE}/me/rider/available-orders/${offeredOrder}/claim`,
      offered.token,
    ).send({});
    expect(claimed.status, JSON.stringify(claimed.body)).toBe(201);
    expect(claimed.body.id).toBe(openOffer?.id);
    expect(claimed.body.status).toBe('accepted');
    const audits = await claimAudits(offeredOrder);
    expect(audits).toHaveLength(1);
    expect(audits[0].new_data.via).toBe('rider_claim');
  });
});
