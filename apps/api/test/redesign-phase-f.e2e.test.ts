import 'reflect-metadata';
import { randomBytes, randomUUID } from 'node:crypto';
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
 * Redesign Phase F acceptance, real PostgreSQL (0025–0030):
 * registration draft/submit/duplicate/reject/resubmit/approve,
 * package reserve/confirm-take/race/expiry/cap, COD ledger +
 * deposit reconciliation + overdue auto-offline, commission
 * breakdown snapshot immutability, Rider Admin masking/audited
 * reveal, and the public home feed + synonym suggestions.
 * Fixtures sit in Thamel, Kathmandu. Skips without etarkari_test.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const THAMEL = { latitude: 27.7154, longitude: 85.3123 };
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64',
);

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

describeDb('redesign phase F (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let ownerPool: pg.Pool;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;
  let keyCounter = 0;
  const token = `rf${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  let storeId: string;
  let variantId: string;
  let admin: { id: string; token: string };
  let owner: { id: string; token: string };
  let customer: { id: string; token: string; addressId: string };
  let riderA: RiderFixture;
  let riderB: RiderFixture;

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.122.${(ipCounter % 250) + 1}`;
  }

  function call(method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, auth?: string) {
    const req = request(app.getHttpServer())[method](path).set('X-Forwarded-For', nextIp());
    if (auth) req.set('Authorization', `Bearer ${auth}`);
    return req;
  }

  async function makeUser(role: 'admin' | 'store_owner' | 'customer' | 'rider') {
    const id = await insertUser(helper, { role, phone: uniquePhone() });
    createdUsers.push(id);
    const signed = await tokens.sign({ userId: id, role, sessionId: randomUUID() });
    return { id, token: signed.token };
  }

  async function makeRider(): Promise<RiderFixture> {
    const user = await makeUser('rider');
    const rows = await helper.query<{ id: string }>(
      `INSERT INTO riders (user_id, address_text, home_location,
                           citizenship_no_enc, citizenship_no_hash,
                           license_no_enc, license_no_hash, license_expiry,
                           vehicle_type, vehicle_number, kyc_status, status,
                           rider_commission_rate, per_delivery_bonus)
       VALUES ($1, 'Thamel, Kathmandu', ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography,
               $4, $5, $6, $7, '2030-01-15', 'motorcycle', $8, 'approved', 'offline', 85, 15)
       RETURNING id`,
      [
        user.id,
        THAMEL.longitude,
        THAMEL.latitude,
        randomBytes(16),
        randomBytes(32),
        randomBytes(16),
        randomBytes(32),
        `BA${digits(8)}`,
      ],
    );
    return { userId: user.id, token: user.token, riderId: rows[0].id };
  }

  async function setRider(rider: RiderFixture, status: 'online' | 'offline' | 'busy') {
    await helper.query(
      `UPDATE riders SET status = $2,
              current_location = ST_SetSRID(ST_MakePoint($3, $4), 4326)::geography,
              location_updated_at = now()
        WHERE id = $1`,
      [rider.riderId, status, THAMEL.longitude, THAMEL.latitude],
    );
  }

  async function upload(auth: string): Promise<string> {
    const grant = await call('post', `${BASE}/me/uploads`, auth).send({
      purpose: 'rider_document',
      contentType: 'image/png',
      sizeBytes: PNG.length,
    });
    expect(grant.status, JSON.stringify(grant.body)).toBe(201);
    const put = await call('put', grant.body.uploadUrl as string, auth)
      .set('Content-Type', 'image/png')
      .send(PNG);
    expect(put.status).toBe(200);
    const confirm = await call(
      'post',
      `${BASE}/me/uploads/${grant.body.uploadId}/confirm`,
      auth,
    ).send({});
    expect(confirm.status, JSON.stringify(confirm.body)).toBe(200);
    return grant.body.uploadId as string;
  }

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
    const weighed = await call(
      'patch',
      `${BASE}/stores/${storeId}/orders/${orderId}/items/${items[0].id}`,
      owner.token,
    ).send({ quantityFulfilled: '1' });
    expect(weighed.status, JSON.stringify(weighed.body)).toBe(200);
    const ready = await call(
      'post',
      `${BASE}/stores/${storeId}/orders/${orderId}/ready`,
      owner.token,
    ).send({});
    expect(ready.status, JSON.stringify(ready.body)).toBe(200);
    return orderId;
  }

  beforeAll(async () => {
    helper = openTestDb();
    ownerPool = new pg.Pool({ connectionString: testOwnerDatabaseUrl, max: 2 });
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-redesign-e2e-'));
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = '123456';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-at-least-32-bytes-long';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-at-least-32-bytes-long';
    process.env.HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 23).toString('base64');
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
    (app as unknown as { set: (k: string, v: unknown) => void }).set('trust proxy', 1);
    app.setGlobalPrefix(API_GLOBAL_PREFIX, { exclude: [...GLOBAL_PREFIX_EXEMPT_ROUTES] });
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    tokens = app.get(TokenService);

    admin = await makeUser('admin');
    owner = await makeUser('store_owner');
    const customerUser = await makeUser('customer');
    const addresses = await helper.query<{ id: string }>(
      `INSERT INTO addresses (user_id, label, recipient_name, recipient_phone, address_text, location)
       VALUES ($1, 'Home', 'Thamel Customer', $2, 'Thamel Marg, Kathmandu',
               ST_SetSRID(ST_MakePoint($3, $4), 4326)::geography)
       RETURNING id`,
      [customerUser.id, uniquePhone(), THAMEL.longitude, THAMEL.latitude],
    );
    customer = { ...customerUser, addressId: addresses[0].id };

    const stores = await helper.query<{ id: string }>(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text,
                           location, status, is_open, min_order_amount, max_delivery_distance_m)
       VALUES ($1, 'Redesign Store Thamel', 'रिडिजाइन पसल', $2, $3, 'Thamel Marg, Kathmandu',
               ST_SetSRID(ST_MakePoint($4, $5), 4326)::geography, 'approved', true, 0, 5000)
       RETURNING id`,
      [owner.id, `${token}-store`, uniquePhone(), THAMEL.longitude, THAMEL.latitude],
    );
    storeId = stores[0].id;
    await helper.query(
      `INSERT INTO delivery_fee_tiers (store_id, up_to_distance_m, fee) VALUES ($1, 3000, 50)`,
      [storeId],
    );
    const products = await helper.query<{ id: string }>(
      `INSERT INTO products (store_id, name_en, name_ne, base_unit, is_active)
       VALUES ($1, $2, 'गोलभेडा', 'kg', true) RETURNING id`,
      [storeId, `Redesign Tomato ${token}`],
    );
    await helper.query(
      `INSERT INTO inventory_movements (product_id, reason, qty_change) VALUES ($1, 'restock', 1000)`,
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
    riderA = await makeRider();
    riderB = await makeRider();
    // Wall-clock independence: the 21:00 COD deadline would make
    // riderA overdue mid-suite when CI runs in the evening (and a
    // 23:00 deadline still flaked in the 23:00 hour, Phase G).
    // 24 = end of day: hour >= 24 is never true same-day. The
    // overdue scenario below moves the deadline explicitly.
    await ownerPool.query(
      `UPDATE platform_settings SET value = '24' WHERE key = 'cod_deposit_deadline_hour'`,
    );
  });

  afterAll(async () => {
    // Fixture riders sit in Thamel, inside the dispatch suite's
    // radius: never leave them online for other suites.
    await helper
      ?.query(
        `UPDATE riders SET status = 'offline'
          WHERE user_id = ANY($1::uuid[]) AND status <> 'busy'`,
        [createdUsers],
      )
      .catch(() => undefined);
    await ownerPool
      ?.query(`UPDATE platform_settings SET value = '21' WHERE key = 'cod_deposit_deadline_hour'`)
      .catch(() => undefined);
    await app?.close();
    await releaseUsers(helper, createdUsers).catch(() => undefined);
    await helper?.close();
    await ownerPool?.end();
    await rm(storageDir, { recursive: true, force: true }).catch(() => undefined);
    process.env = savedEnv;
  });

  const citizenship = `12-34-56-${digits(5)}`;
  const license = `LIC${digits(8)}`;
  const vehicle = `BA 9 PA ${digits(4)}`;
  let registrant: { id: string; token: string };
  let registrantRiderId: string;

  it('registration: draft, incomplete submit, documents, submit, duplicates', async () => {
    registrant = await makeUser('rider');
    const none = await call('get', `${BASE}/me/rider/registration`, registrant.token);
    expect(none.status).toBe(404);

    const draft = await call('put', `${BASE}/me/rider/registration/draft`, registrant.token).send({
      fullName: 'Sita Sharma',
      addressText: 'Thamel, Kathmandu',
      latitude: THAMEL.latitude,
      longitude: THAMEL.longitude,
      citizenshipNumber: citizenship,
      licenseNumber: license,
      licenseExpiry: '2031-01-15',
      vehicleType: 'motorcycle',
      vehicleNumber: vehicle,
      consentVersion: 'rider-terms-v1',
      currentStep: 2,
    });
    expect(draft.status, JSON.stringify(draft.body)).toBe(200);
    expect(draft.body.status).toBe('draft');
    expect(draft.body.citizenshipNumberMasked).toMatch(/^\*\*\*\*\d{4}$/);
    expect(JSON.stringify(draft.body)).not.toContain(citizenship.replaceAll('-', ''));

    const incomplete = await call(
      'post',
      `${BASE}/me/rider/registration/submit`,
      registrant.token,
    ).send({});
    expect(incomplete.status).toBe(422);
    expect(incomplete.body.code).toBe('REGISTRATION_INCOMPLETE');
    expect(incomplete.body.params.missing).toContain('documents.nid_front');

    for (const docType of ['nid_front', 'nid_back', 'license', 'selfie', 'vehicle_photo']) {
      const uploadId = await upload(registrant.token);
      const attached = await call(
        'put',
        `${BASE}/me/rider/registration/documents/${docType}`,
        registrant.token,
      ).send({ uploadId });
      expect(attached.status, `${docType}: ${JSON.stringify(attached.body)}`).toBe(200);
    }

    const submitted = await call(
      'post',
      `${BASE}/me/rider/registration/submit`,
      registrant.token,
    ).send({});
    expect(submitted.status, JSON.stringify(submitted.body)).toBe(200);
    expect(submitted.body.status).toBe('submitted');
    expect(submitted.body.reviewSlaDueAt).toBeTruthy();
    expect(submitted.body.missingDocuments).toEqual([]);

    const riders = await helper.query<{ id: string; kyc_status: string }>(
      'SELECT id, kyc_status FROM riders WHERE user_id = $1',
      [registrant.id],
    );
    expect(riders[0].kyc_status).toBe('pending');
    registrantRiderId = riders[0].id;

    // Duplicate citizenship / vehicle from a second registrant.
    const other = await makeUser('rider');
    const dupCitizenship = await call(
      'put',
      `${BASE}/me/rider/registration/draft`,
      other.token,
    ).send({
      citizenshipNumber: citizenship,
    });
    expect(dupCitizenship.status).toBe(409);
    expect(dupCitizenship.body.code).toBe('CITIZENSHIP_TAKEN');

    const dupVehicle = await call('put', `${BASE}/me/rider/registration/draft`, other.token).send({
      citizenshipNumber: `99-88-77-${digits(5)}`,
      licenseNumber: `LIC${digits(8)}`,
      vehicleNumber: vehicle,
    });
    expect(dupVehicle.status).toBe(409);
    expect(dupVehicle.body.code).toBe('VEHICLE_NUMBER_TAKEN');
  });

  it('KYC reject with reason code syncs draft; resubmit; approve', async () => {
    const rejected = await call(
      'post',
      `${BASE}/admin/riders/${registrantRiderId}/kyc/reject`,
      admin.token,
    ).send({ reason: 'License photo is unreadable', reasonCode: 'document_unreadable' });
    expect(rejected.status, JSON.stringify(rejected.body)).toBe(200);

    const state = await call('get', `${BASE}/me/rider/registration`, registrant.token);
    expect(state.body.status).toBe('rejected');
    expect(state.body.rejectionReasonCode).toBe('document_unreadable');

    const resubmitted = await call(
      'post',
      `${BASE}/me/rider/registration/resubmit`,
      registrant.token,
    ).send({});
    expect(resubmitted.status, JSON.stringify(resubmitted.body)).toBe(200);
    expect(resubmitted.body.status).toBe('submitted');
    expect(resubmitted.body.resubmitCount).toBe(1);

    const approved = await call(
      'post',
      `${BASE}/admin/riders/${registrantRiderId}/kyc/approve`,
      admin.token,
    ).send({});
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    const after = await call('get', `${BASE}/me/rider/registration`, registrant.token);
    expect(after.body.status).toBe('approved');
  });

  it('packages: list breakdown, reserve hides from others, confirm-take assigns', async () => {
    await setRider(riderA, 'offline');
    await setRider(riderB, 'offline');
    const orderId = await readyOrder();
    await setRider(riderA, 'online');
    await setRider(riderB, 'online');

    const list = await call('get', `${BASE}/me/rider/packages/available`, riderA.token);
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    const pkg = list.body.items.find((i: { orderId: string }) => i.orderId === orderId);
    expect(pkg).toBeTruthy();
    expect(pkg.earning).toMatchObject({
      deliveryFee: '50.00',
      commissionPct: '85.00',
      commissionAmount: '42.50',
      bonusAmount: '15.00',
      totalAmount: '57.50',
    });
    expect(pkg.mapDeepLink).toContain('google.com/maps');
    expect(pkg.dropAreaText).toBe('Thamel Marg');

    const reserved = await call(
      'post',
      `${BASE}/me/rider/packages/${orderId}/reserve`,
      riderA.token,
    ).send({});
    expect(reserved.status, JSON.stringify(reserved.body)).toBe(201);
    expect(reserved.body.status).toBe('reserved');
    expect(reserved.body.secondsRemaining).toBeGreaterThan(800);

    const listB = await call('get', `${BASE}/me/rider/packages/available`, riderB.token);
    expect(listB.body.items.some((i: { orderId: string }) => i.orderId === orderId)).toBe(false);
    const reserveB = await call(
      'post',
      `${BASE}/me/rider/packages/${orderId}/reserve`,
      riderB.token,
    ).send({});
    expect(reserveB.status).toBe(409);
    const claimB = await call(
      'post',
      `${BASE}/me/rider/available-orders/${orderId}/claim`,
      riderB.token,
    ).send({});
    expect(claimB.status).toBe(409);

    const confirmed = await call(
      'post',
      `${BASE}/me/rider/packages/${orderId}/confirm`,
      riderA.token,
    ).send({});
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
    expect(confirmed.body.status).toBe('confirmed');
    expect(confirmed.body.assignmentId).toBeTruthy();
    const orders = await helper.query<{ status: string; rider_id: string }>(
      'SELECT status, rider_id FROM orders WHERE id = $1',
      [orderId],
    );
    expect(orders[0]).toMatchObject({ status: 'rider_assigned', rider_id: riderA.riderId });

    // Walk to delivered in SQL: triggers create earning + COD payment.
    await ownerPool.query(`UPDATE orders SET status = 'picked_up' WHERE id = $1`, [orderId]);
    await ownerPool.query(
      `UPDATE orders SET status = 'delivered', delivered_at = now(), delivery_verified_at = now() WHERE id = $1`,
      [orderId],
    );
    await setRider(riderA, 'online');
    (globalThis as Record<string, unknown>).__rfDeliveredOrder = orderId;
  });

  it('packages: concurrent reserve race has one winner; expiry frees the package', async () => {
    await setRider(riderA, 'offline');
    await setRider(riderB, 'offline');
    const orderId = await readyOrder();
    await setRider(riderA, 'online');
    await setRider(riderB, 'online');

    const [a, b] = await Promise.all([
      call('post', `${BASE}/me/rider/packages/${orderId}/reserve`, riderA.token).send({}),
      call('post', `${BASE}/me/rider/packages/${orderId}/reserve`, riderB.token).send({}),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    const winner = a.status === 201 ? riderA : riderB;
    const loser = a.status === 201 ? riderB : riderA;

    await ownerPool.query(
      `UPDATE package_reservations
          SET reserved_at = now() - interval '16 minutes',
              expires_at = now() - interval '1 minute'
        WHERE order_id = $1 AND status = 'reserved'`,
      [orderId],
    );
    const expiredConfirm = await call(
      'post',
      `${BASE}/me/rider/packages/${orderId}/confirm`,
      winner.token,
    ).send({});
    expect(expiredConfirm.status).toBe(409);
    expect(expiredConfirm.body.code).toBe('PACKAGE_RESERVATION_EXPIRED');

    const reserveLoser = await call(
      'post',
      `${BASE}/me/rider/packages/${orderId}/reserve`,
      loser.token,
    ).send({});
    expect(reserveLoser.status, JSON.stringify(reserveLoser.body)).toBe(201);
    const release = await call(
      'delete',
      `${BASE}/me/rider/packages/${orderId}/reservation`,
      loser.token,
    );
    expect(release.status).toBe(200);
    expect(release.body.status).toBe('released');
  });

  it('packages: max active packages cap refuses a third hold', async () => {
    await setRider(riderA, 'offline');
    await setRider(riderB, 'offline');
    const ids = [await readyOrder(), await readyOrder(), await readyOrder()];
    await setRider(riderA, 'online');
    const first = await call(
      'post',
      `${BASE}/me/rider/packages/${ids[0]}/reserve`,
      riderA.token,
    ).send({});
    const second = await call(
      'post',
      `${BASE}/me/rider/packages/${ids[1]}/reserve`,
      riderA.token,
    ).send({});
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    const third = await call(
      'post',
      `${BASE}/me/rider/packages/${ids[2]}/reserve`,
      riderA.token,
    ).send({});
    expect(third.status).toBe(409);
    expect(third.body.code).toBe('PACKAGE_LIMIT_REACHED');
    await call('delete', `${BASE}/me/rider/packages/${ids[0]}/reservation`, riderA.token);
    await call('delete', `${BASE}/me/rider/packages/${ids[1]}/reservation`, riderA.token);
  });

  it('COD ledger, deposit reconciliation, overdue auto-offline', async () => {
    const ledger = await call('get', `${BASE}/me/rider/cod-ledger`, riderA.token);
    expect(ledger.status, JSON.stringify(ledger.body)).toBe(200);
    expect(ledger.body.codHeld).toBe('150.00');
    expect(ledger.body.depositDeadlineHour).toBe(24);
    expect(ledger.body.days.length).toBeGreaterThan(0);

    const deposit = await call('post', `${BASE}/me/rider/cod-deposits`, riderA.token).send({
      amount: '100.00',
      method: 'esewa',
      reference: 'ESEWA-TEST-1',
      idempotencyKey: `${token}-dep-1`,
    });
    expect(deposit.status, JSON.stringify(deposit.body)).toBe(201);
    const replay = await call('post', `${BASE}/me/rider/cod-deposits`, riderA.token).send({
      amount: '100.00',
      method: 'esewa',
      reference: 'ESEWA-TEST-1',
      idempotencyKey: `${token}-dep-1`,
    });
    expect(replay.body.id).toBe(deposit.body.id);

    const over = await call('post', `${BASE}/me/rider/cod-deposits`, riderA.token).send({
      amount: '100.00',
      method: 'cash',
      idempotencyKey: `${token}-dep-2`,
    });
    expect(over.status).toBe(422);

    const confirmed = await call(
      'post',
      `${BASE}/admin/rider-admin/cod-deposits/${deposit.body.id}/confirm`,
      admin.token,
    ).send({});
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
    expect(confirmed.body.status).toBe('confirmed');
    const again = await call(
      'post',
      `${BASE}/admin/rider-admin/cod-deposits/${deposit.body.id}/confirm`,
      admin.token,
    ).send({});
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('COD_DEPOSIT_STATUS_CONFLICT');

    const after = await call('get', `${BASE}/me/rider/cod-ledger`, riderA.token);
    expect(after.body.codHeld).toBe('50.00');
    expect(after.body.codDeposited).toBe('100.00');

    // Move the deadline to midnight: today's held cash is overdue
    // at any wall-clock time (payments themselves are immutable).
    await ownerPool.query(
      `UPDATE platform_settings SET value = '0' WHERE key = 'cod_deposit_deadline_hour'`,
    );
    const overdueLedger = await call('get', `${BASE}/me/rider/cod-ledger`, riderA.token);
    expect(overdueLedger.body.overdue).toBe(true);

    await setRider(riderA, 'online');
    const goOnline = await call('post', `${BASE}/me/rider/online`, riderA.token).send({
      latitude: THAMEL.latitude,
      longitude: THAMEL.longitude,
    });
    expect(goOnline.status).toBe(403);
    expect(goOnline.body.code).toBe('COD_OVERDUE');
    const rows = await helper.query<{ status: string }>('SELECT status FROM riders WHERE id = $1', [
      riderA.riderId,
    ]);
    expect(rows[0].status).toBe('offline');

    const packages = await call('get', `${BASE}/me/rider/packages/available`, riderA.token);
    expect([403, 409]).toContain(packages.status);

    // Deposit the rest; rider can go online again.
    const rest = await call('post', `${BASE}/me/rider/cod-deposits`, riderA.token).send({
      amount: '50.00',
      method: 'cash',
      idempotencyKey: `${token}-dep-3`,
    });
    expect(rest.status).toBe(201);
    const confirmRest = await call(
      'post',
      `${BASE}/admin/rider-admin/cod-deposits/${rest.body.id}/confirm`,
      admin.token,
    ).send({});
    expect(confirmRest.status).toBe(200);
    await ownerPool.query(
      `UPDATE platform_settings SET value = '24' WHERE key = 'cod_deposit_deadline_hour'`,
    );
    const online = await call('post', `${BASE}/me/rider/online`, riderA.token).send({
      latitude: THAMEL.latitude,
      longitude: THAMEL.longitude,
    });
    expect(online.status, JSON.stringify(online.body)).toBe(200);
  });

  it('commission breakdown snapshot is immutable after rate change', async () => {
    const earnings = await call('get', `${BASE}/me/rider/earnings`, riderA.token);
    expect(earnings.status).toBe(200);
    const earning = earnings.body.items[0];
    expect(earning.breakdown).toMatchObject({
      deliveryFee: '50.00',
      commissionPct: '85.00',
      commissionAmount: '42.50',
      bonusAmount: '15.00',
      totalAmount: '57.50',
    });

    const patch = await call(
      'patch',
      `${BASE}/admin/riders/${riderA.riderId}/commission`,
      admin.token,
    ).send({ riderCommissionRate: '50', perDeliveryBonus: '0' });
    expect(patch.status, JSON.stringify(patch.body)).toBe(200);

    const after = await call('get', `${BASE}/me/rider/earnings`, riderA.token);
    expect(after.body.items[0].breakdown.commissionPct).toBe('85.00');
    expect(after.body.items[0].breakdown.totalAmount).toBe('57.50');

    await expect(
      ownerPool.query(`UPDATE rider_earnings SET commission_amount = 1 WHERE id = $1`, [
        earning.id,
      ]),
    ).rejects.toThrow();
  });

  it('Rider Admin: masked list/detail, audited reveal, non-admin refused', async () => {
    const list = await call('get', `${BASE}/admin/rider-admin/riders?q=Sita`, admin.token);
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    const row = list.body.items.find((i: { riderId: string }) => i.riderId === registrantRiderId);
    expect(row).toBeTruthy();
    expect(row.citizenshipNumberMasked).toMatch(/^\*\*\*\d{3}$/);
    expect(JSON.stringify(list.body)).not.toContain(citizenship.replaceAll('-', ''));
    expect(list.body.summary).toBeTruthy();
    expect(Array.isArray(list.body.zones)).toBe(true);

    const detail = await call(
      'get',
      `${BASE}/admin/rider-admin/riders/${registrantRiderId}`,
      admin.token,
    );
    expect(detail.status).toBe(200);
    expect(detail.body).toHaveProperty('locationAgeSeconds');
    expect(detail.body).toHaveProperty('codHeld');
    expect(detail.body).toHaveProperty('earningsTotal');

    const reveal = await call(
      'post',
      `${BASE}/admin/rider-admin/riders/${registrantRiderId}/reveal-identity`,
      admin.token,
    ).send({ field: 'citizenshipNumber', reason: 'KYC verification' });
    expect(reveal.status, JSON.stringify(reveal.body)).toBe(200);
    expect(reveal.body.value).toBe(citizenship.replaceAll('-', ''));

    const audits = await helper.query<{ action: string; new_data: Record<string, unknown> }>(
      `SELECT action, new_data FROM audit_logs
        WHERE entity_type = 'rider' AND entity_id = $1 AND action = 'rider.identity_reveal'`,
      [registrantRiderId],
    );
    expect(audits).toHaveLength(1);
    expect(JSON.stringify(audits[0].new_data)).not.toContain(citizenship.replaceAll('-', ''));

    const asRider = await call('get', `${BASE}/admin/rider-admin/riders`, riderA.token);
    expect(asRider.status).toBe(403);
    const revealAsCustomer = await call(
      'post',
      `${BASE}/admin/rider-admin/riders/${registrantRiderId}/reveal-identity`,
      customer.token,
    ).send({ field: 'licenseNumber' });
    expect(revealAsCustomer.status).toBe(403);
    const customerRegistration = await call('get', `${BASE}/me/rider/registration`, customer.token);
    expect(customerRegistration.status).toBe(403);
  });

  it('home feed and synonym search suggestions are public', async () => {
    const feed = await call(
      'get',
      `${BASE}/home/feed?latitude=${THAMEL.latitude}&longitude=${THAMEL.longitude}&district=Kathmandu`,
    );
    expect(feed.status, JSON.stringify(feed.body)).toBe(200);
    expect(Array.isArray(feed.body.banners)).toBe(true);
    expect(Array.isArray(feed.body.flashDeals)).toBe(true);
    expect(feed.body.categories.length).toBeGreaterThan(0);
    expect(feed.body.nearbyStores.some((s: { id: string }) => s.id === storeId)).toBe(true);
    expect(feed.body.justForYou.length).toBeGreaterThan(0);

    const suggestions = await call('get', `${BASE}/home/search-suggestions?q=golbheda`);
    expect(suggestions.status).toBe(200);
    expect(suggestions.body.expandedTerms).toContain('tomato');
    expect(
      suggestions.body.suggestions.some((i: { nameEn: string }) => /tomato/i.test(i.nameEn)),
    ).toBe(true);
  });

  it('commission rules admin CRUD validates and audits', async () => {
    const list = await call('get', `${BASE}/admin/rider-admin/commission-rules`, admin.token);
    expect(list.status).toBe(200);
    const def = list.body.items.find((r: { isDefault: boolean }) => r.isDefault);
    expect(def.commissionPct).toBe('85.00');
    expect(def.perDeliveryBonus).toBe('15.00');

    const created = await call(
      'post',
      `${BASE}/admin/rider-admin/commission-rules`,
      admin.token,
    ).send({
      nameEn: 'Thamel test tier',
      nameNe: 'ठमेल परीक्षण',
      zoneName: 'Thamel',
      commissionPct: '90',
      perDeliveryBonus: '20',
      priority: 99,
      isActive: false,
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);

    const bad = await call('post', `${BASE}/admin/rider-admin/commission-rules`, admin.token).send({
      nameEn: 'Bad',
      nameNe: 'खराब',
      commissionPct: '150',
      perDeliveryBonus: '0',
    });
    expect(bad.status).toBe(422);
  });
});
