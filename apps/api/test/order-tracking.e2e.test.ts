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
 * T6.07 customer live tracking acceptance, real PostgreSQL:
 *
 *   - pending/preparing/ready: no rider, no pin, ETA range from
 *     prep + distance, timeline stamps filling in;
 *   - rider_assigned/picked_up: first name/vehicle/rating and
 *     the live pin, fresh then stale (flagged, ETA null), and
 *     never the phone, surname or plate anywhere in the body;
 *   - delivered/cancelled: rider and ETA leave the shape;
 *   - a drop returns to ready with the rider and the assignment
 *     stamp cleared;
 *   - polling per ADR 0022: weak ETag, `private, no-cache`, 304
 *     on a match, a new tag after a rider ping, and ownership
 *     judged before the tag (foreign/malformed/missing are the
 *     one 404, wrong role 403).
 *
 * Fixtures sit in Biratnagar, away from the Kathmandu dispatch,
 * Pokhara pull, Butwal delivery and Kathmandu suites, so the
 * only riders inside the 5 km dispatch radius are this file's.
 * The delivery pin is ~2 km north of the store and
 * `avg_prep_minutes` is 20, which pins the ETA ranges asserted
 * below. Skips cleanly without `etarkari_test`.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
// Biratnagar; 0.001° of latitude is roughly 111 m.
const STORE_PIN = { latitude: 26.4525, longitude: 87.2718 };
const CUSTOMER_PIN = { latitude: STORE_PIN.latitude + 2000 / 111_000, longitude: 87.2718 };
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
  phone: string;
  vehicleNumber: string;
}

describeDb('order tracking (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const riderIds: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;
  let keyCounter = 0;
  const token = `trk${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  let storeId: string;
  let variantId: string;
  let owner: { id: string; token: string };
  let customer: { id: string; token: string; addressId: string };
  let stranger: { id: string; token: string };

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.132.${(ipCounter % 250) + 1}`;
  }

  function call(method: 'get' | 'post', path: string, auth?: string) {
    const req = request(app.getHttpServer())[method](path).set('X-Forwarded-For', nextIp());
    if (auth) req.set('Authorization', `Bearer ${auth}`);
    return req;
  }

  function tracking(orderId: string, auth: string = customer.token) {
    return call('get', `${BASE}/me/orders/${orderId}/tracking`, auth);
  }

  async function makeUser(
    role: 'store_owner' | 'customer' | 'rider',
  ): Promise<{ id: string; token: string; phone: string }> {
    const phone = uniquePhone();
    const id = await insertUser(helper, { role, phone });
    createdUsers.push(id);
    const signed = await tokens.sign({ userId: id, role, sessionId: randomUUID() });
    return { id, token: signed.token, phone };
  }

  async function makeRider(): Promise<RiderFixture> {
    const user = await makeUser('rider');
    await helper.query(`UPDATE users SET full_name = 'Sita Sharma' WHERE id = $1`, [user.id]);
    const vehicleNumber = `TRK${digits(8)}`;
    const rows = await helper.query<{ id: string }>(
      `INSERT INTO riders (user_id, address_text, home_location,
                           citizenship_no_enc, citizenship_no_hash,
                           license_no_enc, license_no_hash, license_expiry,
                           vehicle_type, vehicle_number, kyc_status, status,
                           rating_avg, rating_count)
       VALUES ($1, 'Biratnagar', ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography,
               $4, $5, $6, $7, '2030-01-15', 'motorcycle', $8, 'approved',
               'offline', 4.50, 12)
       RETURNING id`,
      [
        user.id,
        STORE_PIN.longitude,
        STORE_PIN.latitude,
        randomBytes(16),
        randomBytes(32),
        randomBytes(16),
        randomBytes(32),
        vehicleNumber,
      ],
    );
    riderIds.push(rows[0].id);
    return {
      userId: user.id,
      token: user.token,
      riderId: rows[0].id,
      phone: user.phone,
      vehicleNumber,
    };
  }

  async function allRidersOffline(): Promise<void> {
    await helper.query(`UPDATE riders SET status = 'offline' WHERE id = ANY($1::uuid[])`, [
      riderIds,
    ]);
  }

  async function configureRider(rider: RiderFixture, metresNorth: number): Promise<void> {
    await helper.query(
      `UPDATE riders
          SET status = 'online',
              current_location =
                ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography,
              location_updated_at = now()
        WHERE id = $1`,
      [rider.riderId, STORE_PIN.longitude, north(metresNorth)],
    );
  }

  async function placeOrder(): Promise<{ id: string; deliveryCode: string }> {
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
    return { id: placed.body.id as string, deliveryCode: placed.body.deliveryCode as string };
  }

  async function walkToReady(orderId: string): Promise<void> {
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
  }

  async function acceptOffer(rider: RiderFixture, orderId: string): Promise<void> {
    const offers = await call('get', `${BASE}/me/rider/assignments`, rider.token);
    expect(offers.status, JSON.stringify(offers.body)).toBe(200);
    const offer = offers.body.items.find((entry: { orderId: string }) => entry.orderId === orderId);
    expect(offer, `offer for ${orderId}`).toBeDefined();
    const accepted = await call(
      'post',
      `${BASE}/me/rider/assignments/${offer.id}/accept`,
      rider.token,
    ).send({});
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    expect(accepted.body.orderStatus).toBe('rider_assigned');
  }

  function expectNoRiderSecrets(body: unknown, rider: RiderFixture): void {
    const json = JSON.stringify(body);
    expect(json).not.toContain(rider.phone);
    expect(json).not.toContain(rider.vehicleNumber);
    expect(json).not.toContain('Sharma');
  }

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-tracking-e2e-'));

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
    stranger = await makeUser('customer');
    const addresses = await helper.query<{ id: string }>(
      `INSERT INTO addresses (user_id, label, recipient_name, recipient_phone,
                              address_text, location)
       VALUES ($1, 'Home', 'Tracking Customer', $2, 'Main Road, Biratnagar',
               ST_SetSRID(ST_MakePoint($3, $4), 4326)::geography)
       RETURNING id`,
      [customerUser.id, customerUser.phone, CUSTOMER_PIN.longitude, CUSTOMER_PIN.latitude],
    );
    customer = { ...customerUser, addressId: addresses[0].id };

    const stores = await helper.query<{ id: string }>(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text,
                           location, status, is_open, min_order_amount,
                           max_delivery_distance_m, avg_prep_minutes)
       VALUES ($1, 'Tracking Store', 'ट्र्याकिङ पसल', $2, $3, 'Traffic Chowk, Biratnagar',
               ST_SetSRID(ST_MakePoint($4, $5), 4326)::geography,
               'approved', true, 0, 5000, 20)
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
      [storeId, `Tracking Tomato ${token}`],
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

  it('pending to ready: no rider or pin, ETA range, stamps, ETag polling, ownership', async () => {
    const order = await placeOrder();

    const pending = await tracking(order.id);
    expect(pending.status, JSON.stringify(pending.body)).toBe(200);
    expect(pending.headers['cache-control']).toBe('private, no-cache');
    expect(pending.headers.etag).toMatch(/^W\/"/);
    expect(pending.body).toMatchObject({
      id: order.id,
      status: 'pending',
      isReplacement: false,
      scheduledFor: null,
      cancellationReason: null,
      rider: null,
      // 20 min prep + ~2 km at the default speed → 25–40.
      eta: { minMinutes: 25, maxMinutes: 40 },
      store: {
        id: storeId,
        nameEn: 'Tracking Store',
        latitude: STORE_PIN.latitude,
        longitude: STORE_PIN.longitude,
        avgPrepMinutes: 20,
      },
      delivery: { addressText: 'Main Road, Biratnagar' },
    });
    expect(pending.body.delivery.latitude).toBeCloseTo(CUSTOMER_PIN.latitude, 6);
    expect(pending.body.timeline.placedAt).not.toBeNull();
    expect(pending.body.timeline.acceptedAt).toBeNull();
    expect(pending.body.timeline.riderAssignedAt).toBeNull();

    // A matching poll is a bodyless 304; ownership precedes the tag.
    const etag = pending.headers.etag as string;
    const notModified = await tracking(order.id).set('If-None-Match', etag);
    expect(notModified.status).toBe(304);
    expect(notModified.text).toBe('');
    expect((await tracking(order.id, stranger.token).set('If-None-Match', etag)).status).toBe(404);
    expect((await tracking(order.id, stranger.token)).status).toBe(404);
    expect((await tracking('not-a-uuid')).status).toBe(404);
    expect((await tracking(randomUUID())).status).toBe(404);
    expect((await tracking(order.id, owner.token)).status).toBe(403);

    // Preparing: stamp lands, still no rider, ETA stays sane.
    for (const action of ['accept', 'preparing']) {
      const res = await call(
        'post',
        `${BASE}/stores/${storeId}/orders/${order.id}/${action}`,
        owner.token,
      ).send({});
      expect(res.status, `${action}: ${JSON.stringify(res.body)}`).toBe(200);
    }
    const preparing = await tracking(order.id);
    expect(preparing.body.status).toBe('preparing');
    expect(preparing.body.rider).toBeNull();
    expect(preparing.body.timeline.acceptedAt).not.toBeNull();
    expect(preparing.body.timeline.preparingAt).not.toBeNull();
    expect(preparing.body.eta.minMinutes).toBeGreaterThanOrEqual(15);
    expect(preparing.body.eta.maxMinutes).toBeGreaterThan(preparing.body.eta.minMinutes);
    expect(preparing.headers.etag).not.toBe(etag);

    // Ready with nobody online to take it: dispatch wait + travel.
    await allRidersOffline();
    const items = await helper.query<{ id: string }>(
      'SELECT id FROM order_items WHERE order_id = $1',
      [order.id],
    );
    const weighed = await request(app.getHttpServer())
      .patch(`${BASE}/stores/${storeId}/orders/${order.id}/items/${items[0].id}`)
      .set('X-Forwarded-For', nextIp())
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ quantityFulfilled: '1' });
    expect(weighed.status).toBe(200);
    const ready = await call(
      'post',
      `${BASE}/stores/${storeId}/orders/${order.id}/ready`,
      owner.token,
    ).send({});
    expect(ready.status, JSON.stringify(ready.body)).toBe(200);

    const readyTracking = await tracking(order.id);
    expect(readyTracking.body).toMatchObject({
      status: 'ready_for_pickup',
      rider: null,
      eta: { minMinutes: 15, maxMinutes: 30 },
    });
    expect(readyTracking.body.timeline.readyAt).not.toBeNull();
    expect(readyTracking.body.timeline.riderAssignedAt).toBeNull();
  });

  it('assigned and picked up: rider card and live pin, stale flag, delivered clears both', async () => {
    const rider = await makeRider();
    await allRidersOffline();
    await configureRider(rider, 1000);
    const order = await placeOrder();
    await walkToReady(order.id);
    await acceptOffer(rider, order.id);

    const assigned = await tracking(order.id);
    expect(assigned.status, JSON.stringify(assigned.body)).toBe(200);
    expect(assigned.body.status).toBe('rider_assigned');
    expect(assigned.body.rider).toMatchObject({
      firstName: 'Sita',
      vehicleType: 'motorcycle',
      ratingAvg: '4.50',
      ratingCount: 12,
      location: { longitude: STORE_PIN.longitude, stale: false },
    });
    expect(assigned.body.rider.location.latitude).toBeCloseTo(north(1000), 6);
    expect(assigned.body.rider.location.locationUpdatedAt).not.toBeNull();
    // 1 km to the store + pickup buffer + 2 km to the door, motorcycle.
    expect(assigned.body.eta).toEqual({ minMinutes: 10, maxMinutes: 25 });
    expect(assigned.body.timeline.riderAssignedAt).not.toBeNull();
    expectNoRiderSecrets(assigned.body, rider);

    // A rider ping moves the pin and the tag; the new tag 304s.
    const firstEtag = assigned.headers.etag as string;
    const ping = await call('post', `${BASE}/me/rider/location`, rider.token).send({
      latitude: north(500),
      longitude: STORE_PIN.longitude,
    });
    expect(ping.status, JSON.stringify(ping.body)).toBe(200);
    const moved = await tracking(order.id).set('If-None-Match', firstEtag);
    expect(moved.status).toBe(200);
    expect(moved.headers.etag).not.toBe(firstEtag);
    expect(moved.body.rider.location.latitude).toBeCloseTo(north(500), 6);
    const settled = await tracking(order.id).set('If-None-Match', moved.headers.etag as string);
    expect(settled.status).toBe(304);

    // Picked up: pin still live, ETA is rider-to-door.
    const picked = await call(
      'post',
      `${BASE}/me/rider/orders/${order.id}/picked-up`,
      rider.token,
    ).send({});
    expect(picked.status, JSON.stringify(picked.body)).toBe(200);
    const pickedTracking = await tracking(order.id);
    expect(pickedTracking.body.status).toBe('picked_up');
    expect(pickedTracking.body.rider.location.stale).toBe(false);
    expect(pickedTracking.body.eta).toEqual({ minMinutes: 0, maxMinutes: 15 });
    expect(pickedTracking.body.timeline.pickedUpAt).not.toBeNull();
    expectNoRiderSecrets(pickedTracking.body, rider);

    // An aged pin renders last-seen and flagged; the ETA stops.
    await helper.query(
      `UPDATE riders SET location_updated_at = now() - interval '10 minutes' WHERE id = $1`,
      [rider.riderId],
    );
    const stale = await tracking(order.id);
    expect(stale.body.rider.location.stale).toBe(true);
    expect(stale.body.rider.location.latitude).toBeCloseTo(north(500), 6);
    expect(stale.body.eta).toBeNull();
    await helper.query(`UPDATE riders SET location_updated_at = now() WHERE id = $1`, [
      rider.riderId,
    ]);
    const freshAgain = await tracking(order.id);
    expect(freshAgain.body.rider.location.stale).toBe(false);
    expect(freshAgain.body.eta).toEqual({ minMinutes: 0, maxMinutes: 15 });

    // Delivered: rider and ETA leave the shape entirely.
    const verified = await call(
      'post',
      `${BASE}/me/rider/orders/${order.id}/verify-code`,
      rider.token,
    ).send({ code: order.deliveryCode });
    expect(verified.status, JSON.stringify(verified.body)).toBe(200);
    const delivered = await call(
      'post',
      `${BASE}/me/rider/orders/${order.id}/delivered`,
      rider.token,
    ).send({});
    expect(delivered.status, JSON.stringify(delivered.body)).toBe(200);

    const deliveredTracking = await tracking(order.id);
    expect(deliveredTracking.body).toMatchObject({
      status: 'delivered',
      rider: null,
      eta: null,
    });
    expect(deliveredTracking.body.timeline.deliveredAt).not.toBeNull();
    expect(deliveredTracking.body.timeline.riderAssignedAt).not.toBeNull();
    expectNoRiderSecrets(deliveredTracking.body, rider);
    expect(JSON.stringify(deliveredTracking.body)).not.toContain(String(north(500)));
  });

  it('a drop clears the rider and the assignment stamp; cancelled answers its timeline', async () => {
    const rider = await makeRider();
    await allRidersOffline();
    await configureRider(rider, 1000);
    const order = await placeOrder();
    await walkToReady(order.id);
    await acceptOffer(rider, order.id);
    expect((await tracking(order.id)).body.rider).not.toBeNull();

    const dropped = await call(
      'post',
      `${BASE}/me/rider/orders/${order.id}/drop`,
      rider.token,
    ).send({ reason: 'bike broke' });
    expect(dropped.status, JSON.stringify(dropped.body)).toBe(200);

    const afterDrop = await tracking(order.id);
    expect(afterDrop.body).toMatchObject({
      status: 'ready_for_pickup',
      rider: null,
      eta: { minMinutes: 15, maxMinutes: 30 },
    });
    expect(afterDrop.body.timeline.riderAssignedAt).toBeNull();
    expectNoRiderSecrets(afterDrop.body, rider);

    const cancelledOrder = await placeOrder();
    const cancelled = await call(
      'post',
      `${BASE}/me/orders/${cancelledOrder.id}/cancel`,
      customer.token,
    ).send({ reason: 'Ordered by mistake' });
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);

    const cancelledTracking = await tracking(cancelledOrder.id);
    expect(cancelledTracking.body).toMatchObject({
      status: 'cancelled',
      cancellationReason: 'Ordered by mistake',
      rider: null,
      eta: null,
    });
    expect(cancelledTracking.body.timeline.cancelledAt).not.toBeNull();
    expect(cancelledTracking.body.timeline.placedAt).not.toBeNull();
  });
});
