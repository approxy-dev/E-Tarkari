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
 * Phase 6 exit smoke (roadmap §8), as a permanent e2e test rather
 * than a one-off script, so the exit criteria stay proven:
 *
 *   rider OTP signup → onboard with documents → admin KYC
 *   approve (commission set) → online with a location pin →
 *   customer COD order → store accept/preparing/ready →
 *   dispatch offer to the rider → accept → customer tracking
 *   shows the rider → picked up (phone unmasked) → delivery
 *   code verified (captured at placement) → delivered →
 *   earning and COD outstanding exact → COD remittance →
 *   payout request → admin processes it paid → store
 *   settlement created and processed for that order → owner
 *   reads the paid settlement.
 *
 * Everything goes through the public HTTP surface; only the
 * store/product/stock fixture and the admin/owner accounts are
 * seeded (console roles have no OTP signup — the phase 4/5
 * pattern). Money is exact throughout: 2 kg at 120 = 240.00
 * goods, a 60.00 delivery fee, a 300.00 COD total; the rider
 * earns 75% of the fee + a 10.00 bonus = 55.00; the store
 * settles gross 240.00 less 12% commission (28.80) = 211.20,
 * the 5.00 delivery margin (60.00 fee − 55.00 rider fee)
 * staying with the platform. Fixtures sit in Dharan, away from
 * the other rider suites, so dispatch candidates are only this
 * file's rider; phone/identity/vehicle are unique per run.
 * Skips cleanly without `etarkari_test`.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
// Dharan; 0.001° of latitude is roughly 111 m.
const STORE_PIN = { latitude: 26.8124, longitude: 87.2839 };
const north = (metres: number) => STORE_PIN.latitude + metres / 111_000;
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(100, 6),
]);
const ACCOUNT_REF = '5551234567';

/** Unique-per-run digit string of the given length. */
function digits(length: number): string {
  let out = '';
  while (out.length < length) out += String(Math.floor(Math.random() * 1e9));
  return out.slice(0, length);
}

/** Today's Kathmandu calendar date, `YYYY-MM-DD`. */
function kathmanduToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kathmandu',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

describeDb('phase 6 exit smoke (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const phones: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;
  let keyCounter = 0;
  let riderRowId = '';

  const token = `phase6${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  const ids: Record<string, string> = {};
  const auth: Record<string, string> = {};
  const citizenship = `27${digits(9)}`;
  const license = `01${digits(8)}`;
  const vehicle = `SMK${digits(7)}`;

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.160.${(ipCounter % 250) + 1}`;
  }

  function nextKey(): string {
    keyCounter += 1;
    return `${token}-key-${keyCounter}`;
  }

  function call(method: 'get' | 'post' | 'patch' | 'put', path: string, bearer?: string) {
    const req = request(app.getHttpServer())[method](path).set('X-Forwarded-For', nextIp());
    if (bearer) req.set('Authorization', `Bearer ${bearer}`);
    return req;
  }

  async function makeSeededUser(role: 'admin' | 'store_owner') {
    const id = await insertUser(helper, { role, phone: uniquePhone() });
    createdUsers.push(id);
    const signed = await tokens.sign({ userId: id, role, sessionId: randomUUID() });
    return { id, token: signed.token };
  }

  /** Mobile OTP signup through the public auth surface. */
  async function otpSignup(role: 'customer' | 'rider', fullName: string) {
    const phone = uniquePhone();
    phones.push(phone);
    const requested = await call('post', `${BASE}/auth/otp/request`).send({
      identifier: `user${phone.replace(/\D/g, '')}@example.com`,
      purpose: 'signup',
    });
    expect(requested.status, JSON.stringify(requested.body)).toBe(200);
    const verified = await call('post', `${BASE}/auth/otp/verify`).send({
      phone,
      email: `user${phone.replace(/\D/g, '')}@example.com`,
      channel: 'email',
      purpose: 'signup',
      code: '123456',
      fullName,
      role,
    });
    expect(verified.status, JSON.stringify(verified.body)).toBe(200);
    expect(verified.body.user).toMatchObject({ role, status: 'active' });
    createdUsers.push(verified.body.user.id as string);
    return {
      id: verified.body.user.id as string,
      token: verified.body.accessToken as string,
      phone,
    };
  }

  /** Uploads + confirms one private rider document, then attaches it. */
  async function attachDocument(bearer: string, docType: string) {
    const grant = await call('post', `${BASE}/me/uploads`, bearer).send({
      purpose: 'rider_document',
      contentType: 'image/png',
      sizeBytes: PNG.length,
    });
    expect(grant.status, JSON.stringify(grant.body)).toBe(201);
    const put = await call('put', grant.body.uploadUrl as string, bearer)
      .set('Content-Type', 'image/png')
      .send(PNG);
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    const confirm = await call(
      'post',
      `${BASE}/me/uploads/${grant.body.uploadId}/confirm`,
      bearer,
    ).send({});
    expect(confirm.status, JSON.stringify(confirm.body)).toBe(200);
    expect(confirm.body.publicUrl).toBeNull();
    const attach = await call('put', `${BASE}/me/rider/documents/${docType}`, bearer).send({
      uploadId: grant.body.uploadId,
    });
    expect(attach.status, JSON.stringify(attach.body)).toBe(200);
    return attach.body;
  }

  async function riderBalance(bearer: string) {
    const res = await call('get', `${BASE}/me/rider/balance`, bearer);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body;
  }

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-phase6-smoke-'));

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = '123456';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-at-least-32-bytes-long';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-at-least-32-bytes-long';
    process.env.HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 31).toString('base64');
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

    const admin = await makeSeededUser('admin');
    auth.admin = admin.token;
    const owner = await makeSeededUser('store_owner');
    ids.owner = owner.id;
    auth.owner = owner.token;

    // The seeded-like store: approved, open, 12% commission,
    // tier-priced delivery, stocked produce.
    const stores = await helper.query<{ id: string }>(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text,
                           location, status, is_open, min_order_amount,
                           max_delivery_distance_m, avg_prep_minutes, commission_rate)
       VALUES ($1, $2, 'धरान ताजा तरकारी', $3, $4, 'Main Road, Dharan',
               ST_SetSRID(ST_MakePoint($5, $6), 4326)::geography,
               'approved', true, 200, 5000, 15, 12)
       RETURNING id`,
      [
        ids.owner,
        `Phase6 Fresh ${token}`,
        `${token}-store`,
        uniquePhone(),
        STORE_PIN.longitude,
        STORE_PIN.latitude,
      ],
    );
    ids.store = stores[0].id;
    await helper.query(
      'INSERT INTO delivery_fee_tiers (store_id, up_to_distance_m, fee) VALUES ($1, 3000, 60)',
      [ids.store],
    );
    const products = await helper.query<{ id: string }>(
      `INSERT INTO products (store_id, name_en, name_ne, base_unit, is_active)
       VALUES ($1, $2, 'गोलभेडा', 'kg', true) RETURNING id`,
      [ids.store, `Tomato ${token}`],
    );
    await helper.query(
      `INSERT INTO inventory_movements (product_id, reason, qty_change)
       VALUES ($1, 'restock', 50)`,
      [products[0].id],
    );
    const variants = await helper.query<{ id: string }>(
      `INSERT INTO product_variants (product_id, name_en, name_ne, unit, base_qty, price,
                                     allow_fractional, qty_step, min_order_qty, is_active)
       VALUES ($1, 'Per kg', 'प्रति केजी', 'kg', 1, 120, true, 0.25, 0.5, true)
       RETURNING id`,
      [products[0].id],
    );
    ids.tomatoKg = variants[0].id;
  });

  afterAll(async () => {
    await app?.close();
    if (helper !== undefined) {
      if (riderRowId) {
        await helper.query(
          `UPDATE rider_assignments SET status = 'cancelled', responded_at = now()
            WHERE rider_id = $1 AND status = 'offered'`,
          [riderRowId],
        );
        await helper.query(`UPDATE riders SET status = 'offline' WHERE id = $1`, [riderRowId]);
      }
      for (const phone of phones) {
        await helper
          .query('DELETE FROM otp_codes WHERE phone = $1', [phone])
          .catch(() => undefined);
      }
      for (const id of createdUsers) {
        await helper
          .query('DELETE FROM refresh_tokens WHERE user_id = $1', [id])
          .catch(() => undefined);
      }
      await releaseUsers(helper, createdUsers);
      await helper.close();
    }
    if (storageDir) await rm(storageDir, { recursive: true, force: true });
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) delete process.env[key];
    }
    Object.assign(process.env, savedEnv);
  });

  it('rider onboard → KYC → online → COD delivery → remit → payout → settlement', async () => {
    // 1. Rider OTP signup and onboarding with the two required
    //    documents; identity numbers answer masked only, and a
    //    pending rider cannot go online.
    const rider = await otpSignup('rider', 'Smoke Rider');
    const onboarded = await call('post', `${BASE}/me/rider`, rider.token).send({
      addressText: 'Dharan-9',
      latitude: north(100),
      longitude: STORE_PIN.longitude,
      citizenshipNumber: citizenship,
      licenseNumber: license,
      licenseExpiry: '2030-01-15',
      vehicleType: 'motorcycle',
      vehicleNumber: vehicle,
    });
    expect(onboarded.status, JSON.stringify(onboarded.body)).toBe(201);
    expect(onboarded.body).toMatchObject({
      kycStatus: 'pending',
      status: 'offline',
      vehicleNumber: vehicle,
      citizenshipNumberMasked: `****${citizenship.slice(-4)}`,
      licenseNumberMasked: `****${license.slice(-4)}`,
      documents: [],
    });
    expect(JSON.stringify(onboarded.body)).not.toContain(citizenship);
    expect(JSON.stringify(onboarded.body)).not.toContain(license);
    riderRowId = onboarded.body.id as string;

    await attachDocument(rider.token, 'nid_front');
    const withDocs = await attachDocument(rider.token, 'license');
    expect(
      (withDocs.documents as Array<{ docType: string; status: string }>).map((doc) => [
        doc.docType,
        doc.status,
      ]),
    ).toEqual([
      ['nid_front', 'pending'],
      ['license', 'pending'],
    ]);

    const earlyOnline = await call('post', `${BASE}/me/rider/online`, rider.token).send({
      latitude: north(100),
      longitude: STORE_PIN.longitude,
    });
    expect(earlyOnline.status, JSON.stringify(earlyOnline.body)).toBe(403);
    expect(earlyOnline.body.code).toBe('KYC_REQUIRED');

    // 2. Admin review: detail carries the documents with signed
    //    URLs and nothing missing; commission is set to the
    //    smoke's exact terms, then KYC approves.
    const detail = await call('get', `${BASE}/admin/riders/${riderRowId}`, auth.admin);
    expect(detail.status, JSON.stringify(detail.body)).toBe(200);
    expect(detail.body.missingRequiredDocuments).toEqual([]);
    expect(
      (detail.body.documents as Array<{ docType: string; signedUrl: string }>).map(
        (doc) => doc.docType,
      ),
    ).toEqual(['nid_front', 'license']);
    for (const doc of detail.body.documents as Array<{ signedUrl: string }>) {
      expect(doc.signedUrl).toContain('/uploads/signed/');
    }
    expect(JSON.stringify(detail.body)).not.toContain(citizenship);

    const commission = await call(
      'patch',
      `${BASE}/admin/riders/${riderRowId}/commission`,
      auth.admin,
    ).send({ riderCommissionRate: '75.00', perDeliveryBonus: '10.00' });
    expect(commission.status, JSON.stringify(commission.body)).toBe(200);
    expect(commission.body).toMatchObject({
      riderCommissionRate: '75.00',
      perDeliveryBonus: '10.00',
    });

    const approved = await call(
      'post',
      `${BASE}/admin/riders/${riderRowId}/kyc/approve`,
      auth.admin,
    ).send({});
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body).toMatchObject({ id: riderRowId, kycStatus: 'approved' });

    const profile = await call('get', `${BASE}/me/rider`, rider.token);
    expect(profile.status, JSON.stringify(profile.body)).toBe(200);
    expect(profile.body).toMatchObject({
      kycStatus: 'approved',
      status: 'offline',
      riderCommissionRate: '75.00',
      perDeliveryBonus: '10.00',
    });

    // 3. Online with a fresh pin 100 m from the store, then a
    //    location ping that moves it to 200 m.
    const online = await call('post', `${BASE}/me/rider/online`, rider.token).send({
      latitude: north(100),
      longitude: STORE_PIN.longitude,
    });
    expect(online.status, JSON.stringify(online.body)).toBe(200);
    expect(online.body).toMatchObject({ status: 'online' });
    expect(online.body.latitude).toBeCloseTo(north(100), 6);

    const ping = await call('post', `${BASE}/me/rider/location`, rider.token).send({
      latitude: north(200),
      longitude: STORE_PIN.longitude,
    });
    expect(ping.status, JSON.stringify(ping.body)).toBe(200);
    expect(ping.body.latitude).toBeCloseTo(north(200), 6);

    // 4. Customer OTP signup, address 1 km north, COD order:
    //    2 kg at 120 + 60 fee = 300.00, delivery code captured
    //    from the placement answer (its only appearance).
    const customer = await otpSignup('customer', 'Smoke Customer');
    const address = await call('post', `${BASE}/me/addresses`, customer.token).send({
      label: 'Home',
      recipientName: 'Smoke Customer',
      recipientPhone: customer.phone,
      addressText: 'Main Road, Dharan',
      latitude: north(1000),
      longitude: STORE_PIN.longitude,
    });
    expect(address.status, JSON.stringify(address.body)).toBe(201);

    const placed = await call('post', `${BASE}/me/orders`, customer.token)
      .set('Idempotency-Key', nextKey())
      .send({
        storeId: ids.store,
        items: [{ variantId: ids.tomatoKg, quantity: '2' }],
        addressId: address.body.id,
        paymentMethod: 'cod',
      });
    expect(placed.status, JSON.stringify(placed.body)).toBe(201);
    expect(placed.body).toMatchObject({
      status: 'pending',
      paymentMethod: 'cod',
      paymentStatus: 'pending',
      subtotal: '240.00',
      deliveryFee: '60.00',
      total: '300.00',
    });
    expect(placed.body.deliveryCode).toMatch(/^\d{4}$/);
    const orderId = placed.body.id as string;
    const deliveryCode = placed.body.deliveryCode as string;

    const pendingTracking = await call(
      'get',
      `${BASE}/me/orders/${orderId}/tracking`,
      customer.token,
    );
    expect(pendingTracking.status, JSON.stringify(pendingTracking.body)).toBe(200);
    expect(pendingTracking.body).toMatchObject({ status: 'pending', rider: null });

    // 5. The store accepts, prepares, weighs the full 2 kg and
    //    marks ready; dispatch offers the order synchronously.
    const storeOrder = `${BASE}/stores/${ids.store}/orders/${orderId}`;
    expect((await call('post', `${storeOrder}/accept`, auth.owner).send({})).status).toBe(200);
    const preparing = await call('post', `${storeOrder}/preparing`, auth.owner).send({});
    expect(preparing.status, JSON.stringify(preparing.body)).toBe(200);
    expect(preparing.body.status).toBe('preparing');
    const item = (preparing.body.items as Array<{ id: string; variantId: string }>).find(
      (entry) => entry.variantId === ids.tomatoKg,
    );
    const weighed = await call('patch', `${storeOrder}/items/${item?.id}`, auth.owner).send({
      quantityFulfilled: '2',
    });
    expect(weighed.status, JSON.stringify(weighed.body)).toBe(200);
    const ready = await call('post', `${storeOrder}/ready`, auth.owner).send({});
    expect(ready.status, JSON.stringify(ready.body)).toBe(200);
    expect(ready.body).toMatchObject({ status: 'ready_for_pickup', total: '300.00' });

    // 6. The offer reaches the rider with the exact fee estimate
    //    (75% of 60 + 10 bonus = 55.00) and no customer facts;
    //    accepting assigns the order.
    const offers = await call('get', `${BASE}/me/rider/assignments`, rider.token);
    expect(offers.status, JSON.stringify(offers.body)).toBe(200);
    const offer = (offers.body.items as Array<Record<string, unknown>>).find(
      (entry) => entry.orderId === orderId,
    );
    expect(offer, `offer for ${orderId}`).toBeDefined();
    expect(offer).toMatchObject({
      status: 'offered',
      store: { id: ids.store },
      riderFeeEstimate: '55.00',
      orderTotal: '300.00',
      paymentMethod: 'cod',
      itemCount: 1,
    });
    expect(JSON.stringify(offers.body)).not.toContain(customer.phone);
    expect(JSON.stringify(offers.body)).not.toContain('Smoke Customer');

    const accepted = await call(
      'post',
      `${BASE}/me/rider/assignments/${offer?.id}/accept`,
      rider.token,
    ).send({});
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    expect(accepted.body.orderStatus).toBe('rider_assigned');

    // 7. Customer tracking now shows the rider card and live
    //    pin — first name and vehicle type only, never the
    //    phone or plate.
    const assignedTracking = await call(
      'get',
      `${BASE}/me/orders/${orderId}/tracking`,
      customer.token,
    );
    expect(assignedTracking.status, JSON.stringify(assignedTracking.body)).toBe(200);
    expect(assignedTracking.body.status).toBe('rider_assigned');
    expect(assignedTracking.body.rider).toMatchObject({
      firstName: 'Smoke',
      vehicleType: 'motorcycle',
      location: { longitude: STORE_PIN.longitude, stale: false },
    });
    expect(assignedTracking.body.rider.location.latitude).toBeCloseTo(north(200), 6);
    expect(assignedTracking.body.eta).not.toBeNull();
    expect(assignedTracking.body.timeline.riderAssignedAt).not.toBeNull();
    expect(JSON.stringify(assignedTracking.body)).not.toContain(rider.phone);
    expect(JSON.stringify(assignedTracking.body)).not.toContain(vehicle);

    // 8. Current order masks the customer phone until pickup;
    //    pickup unmasks it, the captured code verifies, and
    //    delivery records the COD cash and the exact earning.
    const current = await call('get', `${BASE}/me/rider/orders/current`, rider.token);
    expect(current.status, JSON.stringify(current.body)).toBe(200);
    expect(current.body).toMatchObject({
      orderId,
      status: 'rider_assigned',
      paymentMethod: 'cod',
      orderTotal: '300.00',
      codAmountToCollect: '300.00',
      riderFeeEstimate: '55.00',
      deliveryVerifiedAt: null,
    });
    expect(current.body.dropOff.customerFirstName).toBe('Smoke');
    expect(current.body.dropOff.customerPhoneMasked).toBe(true);
    expect(JSON.stringify(current.body)).not.toContain(customer.phone);
    expect(current.body).not.toHaveProperty('deliveryCode');

    const picked = await call(
      'post',
      `${BASE}/me/rider/orders/${orderId}/picked-up`,
      rider.token,
    ).send({});
    expect(picked.status, JSON.stringify(picked.body)).toBe(200);
    expect(picked.body.status).toBe('picked_up');
    expect(picked.body.dropOff.customerPhone).toBe(customer.phone);
    expect(picked.body.dropOff.customerPhoneMasked).toBe(false);

    const pickedTracking = await call(
      'get',
      `${BASE}/me/orders/${orderId}/tracking`,
      customer.token,
    );
    expect(pickedTracking.body.status).toBe('picked_up');
    expect(pickedTracking.body.rider.location.stale).toBe(false);
    expect(pickedTracking.body.timeline.pickedUpAt).not.toBeNull();

    const verified = await call(
      'post',
      `${BASE}/me/rider/orders/${orderId}/verify-code`,
      rider.token,
    ).send({ code: deliveryCode });
    expect(verified.status, JSON.stringify(verified.body)).toBe(200);
    expect(verified.body.deliveryVerifiedAt).not.toBeNull();

    const delivered = await call(
      'post',
      `${BASE}/me/rider/orders/${orderId}/delivered`,
      rider.token,
    ).send({});
    expect(delivered.status, JSON.stringify(delivered.body)).toBe(200);
    expect(delivered.body).toMatchObject({
      status: 'delivered',
      paymentMethod: 'cod',
      paymentStatus: 'paid',
      orderTotal: '300.00',
      codCollectedAmount: '300.00',
      riderFee: '55.00',
      riderStatus: 'online',
    });

    const deliveredTracking = await call(
      'get',
      `${BASE}/me/orders/${orderId}/tracking`,
      customer.token,
    );
    expect(deliveredTracking.body).toMatchObject({ status: 'delivered', rider: null, eta: null });
    expect(deliveredTracking.body.timeline.deliveredAt).not.toBeNull();

    const orderDetail = await call('get', `${BASE}/me/orders/${orderId}`, customer.token);
    expect(orderDetail.status, JSON.stringify(orderDetail.body)).toBe(200);
    expect(orderDetail.body.paymentSummary).toMatchObject({
      method: 'cod',
      status: 'paid',
      total: '300.00',
      paidAmount: '300.00',
      amountDue: '0.00',
      paidByMethod: { cod: '300.00' },
    });

    // 9. Rider money: the 55.00 earning is unpaid and the
    //    300.00 COD cash is outstanding, so net payable is
    //    −245.00 and a payout is refused until the cash is
    //    remitted.
    const balance = await riderBalance(rider.token);
    expect(balance).toMatchObject({
      riderId: riderRowId,
      earningsUnpaid: '55.00',
      openPayoutAmount: '0.00',
      codCollected: '300.00',
      codRemitted: '0.00',
      codOutstanding: '300.00',
      netPayable: '-245.00',
      availableBalance: '-245.00',
      paidOutTotal: '0.00',
    });
    expect(balance.codToday).toMatchObject({ orders: 1, codCollected: '300.00' });

    const earnings = await call('get', `${BASE}/me/rider/earnings`, rider.token);
    expect(earnings.status, JSON.stringify(earnings.body)).toBe(200);
    expect(earnings.body.items).toHaveLength(1);
    expect(earnings.body.items[0]).toMatchObject({
      orderId,
      baseFee: '55.00',
      distanceBonus: '0.00',
      tipAmount: '0.00',
      adjustment: '0.00',
      totalAmount: '55.00',
      status: 'pending',
      payoutId: null,
    });

    const payoutKey = `${token}-payout`;
    const refused = await call('post', `${BASE}/me/rider/payouts`, rider.token).send({
      method: 'esewa',
      accountRef: ACCOUNT_REF,
      idempotencyKey: payoutKey,
    });
    expect(refused.status, JSON.stringify(refused.body)).toBe(422);
    expect(refused.body.code).toBe('PAYOUT_EXCEEDS_BALANCE');
    expect(refused.body.params).toMatchObject({
      reason: 'cod_cash_held',
      bundleAmount: '55.00',
      codOutstanding: '300.00',
    });

    // 10. Remittance zeroes the COD due; the payout then bundles
    //     exactly the one earning and an admin processes it paid.
    const remitted = await call(
      'post',
      `${BASE}/admin/riders/${riderRowId}/cod-remittance`,
      auth.admin,
    ).send({ amount: '300.00', reference: `${token}-remit` });
    expect(remitted.status, JSON.stringify(remitted.body)).toBe(201);
    expect(remitted.body).toMatchObject({
      type: 'cod_remittance',
      amount: '-300.00',
      method: 'cash',
      status: 'paid',
      rider: { id: riderRowId },
    });

    expect(await riderBalance(rider.token)).toMatchObject({
      earningsUnpaid: '55.00',
      codRemitted: '300.00',
      codOutstanding: '0.00',
      netPayable: '55.00',
      availableBalance: '55.00',
    });

    const payout = await call('post', `${BASE}/me/rider/payouts`, rider.token).send({
      method: 'esewa',
      accountRef: ACCOUNT_REF,
      idempotencyKey: payoutKey,
    });
    expect(payout.status, JSON.stringify(payout.body)).toBe(201);
    expect(payout.body).toMatchObject({
      type: 'payout',
      amount: '55.00',
      method: 'esewa',
      accountRefMasked: '****4567',
      status: 'requested',
      earningsCount: 1,
    });
    expect(JSON.stringify(payout.body)).not.toContain(ACCOUNT_REF);
    const payoutId = payout.body.id as string;

    const processedPayout = await call(
      'post',
      `${BASE}/admin/rider-payouts/${payoutId}/process`,
      auth.admin,
    ).send({ reference: `${token}-payout-txn` });
    expect(processedPayout.status, JSON.stringify(processedPayout.body)).toBe(200);
    expect(processedPayout.body).toMatchObject({
      status: 'paid',
      amount: '55.00',
      reference: `${token}-payout-txn`,
    });
    expect(processedPayout.body.processedAt).not.toBeNull();

    expect(await riderBalance(rider.token)).toMatchObject({
      earningsUnpaid: '0.00',
      codOutstanding: '0.00',
      netPayable: '0.00',
      availableBalance: '0.00',
      paidOutTotal: '55.00',
    });
    const paidEarnings = await call('get', `${BASE}/me/rider/earnings?status=paid`, rider.token);
    expect(paidEarnings.body.items).toHaveLength(1);
    expect(paidEarnings.body.items[0]).toMatchObject({ orderId, totalAmount: '55.00' });

    // 11. Store settlement for the same order: candidates carry
    //     the exact snapshot (gross 240.00, 12% commission
    //     28.80, net 211.20, margin 5.00); the batch creates
    //     pending, processes paid, and the owner reads it back.
    const today = kathmanduToday();
    const candidates = await call(
      'get',
      `${BASE}/admin/settlements/candidates?storeId=${ids.store}`,
      auth.admin,
    );
    expect(candidates.status, JSON.stringify(candidates.body)).toBe(200);
    expect(candidates.body.summary).toEqual({
      orderCount: 1,
      grossAmount: '240.00',
      commissionAmount: '28.80',
      storeNetAmount: '211.20',
      refundedAmount: '0.00',
      netAfterRefundsAmount: '211.20',
    });
    expect(candidates.body.items).toHaveLength(1);
    expect(candidates.body.items[0]).toMatchObject({
      orderId,
      paymentMethod: 'cod',
      grossAmount: '240.00',
      commissionAmount: '28.80',
      storeNetAmount: '211.20',
      customerTotal: '300.00',
      deliveryFee: '60.00',
      deliveryDiscount: '0.00',
      riderFee: '55.00',
      deliveryMargin: '5.00',
      refundedAmount: '0.00',
      pendingRefundAmount: '0.00',
      netAfterRefundsAmount: '211.20',
    });

    const settlement = await call('post', `${BASE}/admin/settlements`, auth.admin).send({
      storeId: ids.store,
      orderIds: [orderId],
      periodStart: today,
      periodEnd: today,
      idempotencyKey: `${token}-settlement`,
    });
    expect(settlement.status, JSON.stringify(settlement.body)).toBe(201);
    expect(settlement.body).toMatchObject({
      storeId: ids.store,
      periodStart: today,
      periodEnd: today,
      grossAmount: '240.00',
      commissionAmount: '28.80',
      refundAmount: '0.00',
      adjustment: '0.00',
      netAmount: '211.20',
      status: 'pending',
      ordersCount: 1,
      processedAt: null,
    });
    const settlementId = settlement.body.id as string;

    const processedSettlement = await call(
      'post',
      `${BASE}/admin/settlements/${settlementId}/process`,
      auth.admin,
    ).send({ reference: `${token}-settlement-txn` });
    expect(processedSettlement.status, JSON.stringify(processedSettlement.body)).toBe(200);
    expect(processedSettlement.body).toMatchObject({
      status: 'paid',
      netAmount: '211.20',
      reference: `${token}-settlement-txn`,
    });
    expect(processedSettlement.body.processedAt).not.toBeNull();

    const ownerList = await call('get', `${BASE}/stores/${ids.store}/settlements`, auth.owner);
    expect(ownerList.status, JSON.stringify(ownerList.body)).toBe(200);
    expect(ownerList.body.items.map((item: { id: string }) => item.id)).toContain(settlementId);
    const ownerDetail = await call(
      'get',
      `${BASE}/stores/${ids.store}/settlements/${settlementId}`,
      auth.owner,
    );
    expect(ownerDetail.status, JSON.stringify(ownerDetail.body)).toBe(200);
    expect(ownerDetail.body).toMatchObject({
      id: settlementId,
      status: 'paid',
      grossAmount: '240.00',
      commissionAmount: '28.80',
      netAmount: '211.20',
    });
    expect(ownerDetail.body.items).toHaveLength(1);
    expect(ownerDetail.body.items[0]).toMatchObject({
      orderId,
      grossAmount: '240.00',
      commissionAmount: '28.80',
      netAmount: '211.20',
      releasedAt: null,
    });

    // The order is settled exactly once: no candidates remain.
    const after = await call(
      'get',
      `${BASE}/admin/settlements/candidates?storeId=${ids.store}`,
      auth.admin,
    );
    expect(after.body.items).toHaveLength(0);
    expect(after.body.summary.orderCount).toBe(0);
  });
});
