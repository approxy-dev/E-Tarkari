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
 * T6.08 rider-money acceptance, real PostgreSQL:
 *
 *   - COD + wallet deliveries write exact earnings; the balance
 *     nets unpaid earnings against COD cash held, and a payout
 *     request is refused `PAYOUT_EXCEEDS_BALANCE` until the cash
 *     is remitted (over-remittance refused too);
 *   - the payout bundles exactly the unpaid earnings, replays
 *     idempotently, conflicts on a reused key with a different
 *     payload, and a second request with nothing left refuses;
 *   - admin process pays (earnings flip paid), double-process
 *     and reject-after-paid conflict; reject releases the bundle
 *     for re-request;
 *   - concurrent payout requests cannot double-bundle (one
 *     wins), and concurrent same-key requests create + replay;
 *   - partial remittances walk the outstanding amount down;
 *   - another rider's payout is 404, the account reference is
 *     masked everywhere and encrypted at rest, and no audit row
 *     carries it or the idempotency key.
 *
 * Fixtures sit in Hetauda, away from the other rider suites, so
 * dispatch candidates are only this file's riders. Every order
 * totals 150.00 (100 goods + 50 fee) and earns 45.00
 * (80% of the fee + 5 bonus). Skips cleanly without
 * `etarkari_test`.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const STORE_PIN = { latitude: 27.4282, longitude: 85.0322 };
const ACCOUNT_REF = '5551234567';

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

describeDb('rider money (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const riderIds: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;
  let keyCounter = 0;
  const token = `mny${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  let storeId: string;
  let variantId: string;
  let owner: { id: string; token: string };
  let admin: { id: string; token: string };
  let customer: { id: string; token: string; addressId: string };

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.141.${(ipCounter % 250) + 1}`;
  }

  function call(method: 'get' | 'post', path: string, auth?: string) {
    const req = request(app.getHttpServer())[method](path).set('X-Forwarded-For', nextIp());
    if (auth) req.set('Authorization', `Bearer ${auth}`);
    return req;
  }

  async function makeUser(
    role: 'admin' | 'store_owner' | 'customer' | 'rider',
  ): Promise<{ id: string; token: string }> {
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
       VALUES ($1, 'Hetauda', ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography,
               $4, $5, $6, $7, '2030-01-15', 'motorcycle', $8, 'approved',
               'offline', 80, 5)
       RETURNING id`,
      [
        user.id,
        STORE_PIN.longitude,
        STORE_PIN.latitude,
        randomBytes(16),
        randomBytes(32),
        randomBytes(16),
        randomBytes(32),
        `MNY${digits(8)}`,
      ],
    );
    riderIds.push(rows[0].id);
    return { userId: user.id, token: user.token, riderId: rows[0].id };
  }

  /** Places an order, walks it ready, and has the rider deliver it. */
  async function deliver(rider: RiderFixture, paymentMethod: 'cod' | 'wallet') {
    await helper.query(`UPDATE riders SET status = 'offline' WHERE id = ANY($1::uuid[])`, [
      riderIds,
    ]);
    await helper.query(
      `UPDATE riders SET status = 'online',
              current_location = ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography,
              location_updated_at = now()
        WHERE id = $1`,
      [rider.riderId, STORE_PIN.longitude, STORE_PIN.latitude + 0.001],
    );
    keyCounter += 1;
    const placed = await call('post', `${BASE}/me/orders`, customer.token)
      .set('Idempotency-Key', `${token}-key-${keyCounter}`)
      .send({
        storeId,
        items: [{ variantId, quantity: '1' }],
        addressId: customer.addressId,
        paymentMethod,
      });
    expect(placed.status, JSON.stringify(placed.body)).toBe(201);
    const orderId = placed.body.id as string;
    const deliveryCode = placed.body.deliveryCode as string;
    expect(placed.body.total).toBe('150.00');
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

    const offers = await call('get', `${BASE}/me/rider/assignments`, rider.token);
    const offer = offers.body.items.find((entry: { orderId: string }) => entry.orderId === orderId);
    expect(offer, `offer for ${orderId}`).toBeDefined();
    const accepted = await call(
      'post',
      `${BASE}/me/rider/assignments/${offer.id}/accept`,
      rider.token,
    ).send({});
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    const picked = await call(
      'post',
      `${BASE}/me/rider/orders/${orderId}/picked-up`,
      rider.token,
    ).send({});
    expect(picked.status, JSON.stringify(picked.body)).toBe(200);
    const verified = await call(
      'post',
      `${BASE}/me/rider/orders/${orderId}/verify-code`,
      rider.token,
    ).send({ code: deliveryCode });
    expect(verified.status, JSON.stringify(verified.body)).toBe(200);
    const delivered = await call(
      'post',
      `${BASE}/me/rider/orders/${orderId}/delivered`,
      rider.token,
    ).send({});
    expect(delivered.status, JSON.stringify(delivered.body)).toBe(200);
    expect(delivered.body.riderFee).toBe('45.00');
    return orderId;
  }

  async function balanceOf(rider: RiderFixture) {
    const res = await call('get', `${BASE}/me/rider/balance`, rider.token);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body;
  }

  function requestPayout(rider: RiderFixture, body: Record<string, unknown>) {
    return call('post', `${BASE}/me/rider/payouts`, rider.token).send(body);
  }

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-money-e2e-'));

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
    (app as unknown as { set: (key: string, value: unknown) => void }).set('trust proxy', 1);
    app.setGlobalPrefix(API_GLOBAL_PREFIX, { exclude: [...GLOBAL_PREFIX_EXEMPT_ROUTES] });
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    tokens = app.get(TokenService);

    owner = await makeUser('store_owner');
    admin = await makeUser('admin');
    const customerUser = await makeUser('customer');
    const addresses = await helper.query<{ id: string }>(
      `INSERT INTO addresses (user_id, label, recipient_name, recipient_phone,
                              address_text, location)
       VALUES ($1, 'Home', 'Money Customer', $2, 'Main Road, Hetauda',
               ST_SetSRID(ST_MakePoint($3, $4), 4326)::geography)
       RETURNING id`,
      [customerUser.id, uniquePhone(), STORE_PIN.longitude, STORE_PIN.latitude],
    );
    customer = { ...customerUser, addressId: addresses[0].id };
    await helper.query(
      `INSERT INTO wallet_transactions (user_id, amount, reason, created_by)
       VALUES ($1, 10000, 'topup', $1)`,
      [customer.id],
    );

    const stores = await helper.query<{ id: string }>(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text,
                           location, status, is_open, min_order_amount,
                           max_delivery_distance_m)
       VALUES ($1, 'Money Store', 'पैसा पसल', $2, $3, 'Main Road, Hetauda',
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
      [storeId, `Money Tomato ${token}`],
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

  it('COD + wallet earnings, remit-first payout, process pays', async () => {
    const rider = await makeRider();
    const other = await makeRider();
    const codOrder = await deliver(rider, 'cod');
    const walletOrder = await deliver(rider, 'wallet');

    // Balance: 90 unpaid, 150 COD held, net -60.
    const balance = await balanceOf(rider);
    expect(balance).toMatchObject({
      riderId: rider.riderId,
      earningsUnpaid: '90.00',
      openPayoutAmount: '0.00',
      codCollected: '150.00',
      codRemitted: '0.00',
      codOutstanding: '150.00',
      netPayable: '-60.00',
      availableBalance: '-60.00',
      paidOutTotal: '0.00',
    });
    expect(balance.codToday).toMatchObject({ orders: 1, codCollected: '150.00' });
    expect(balance.codRecentDays[0]).toMatchObject({ orders: 1, codCollected: '150.00' });

    // Earnings: exact breakdown per order, newest first, keyset walk.
    const earnings = await call('get', `${BASE}/me/rider/earnings?limit=1`, rider.token);
    expect(earnings.status, JSON.stringify(earnings.body)).toBe(200);
    expect(earnings.body.items).toHaveLength(1);
    expect(earnings.body.items[0]).toMatchObject({
      orderId: walletOrder,
      baseFee: '45.00',
      distanceBonus: '0.00',
      tipAmount: '0.00',
      adjustment: '0.00',
      totalAmount: '45.00',
      status: 'pending',
      payoutId: null,
    });
    expect(earnings.body.nextCursor).not.toBeNull();
    const page2 = await call(
      'get',
      `${BASE}/me/rider/earnings?limit=1&cursor=${earnings.body.nextCursor}`,
      rider.token,
    );
    expect(page2.body.items[0].orderId).toBe(codOrder);
    expect(page2.body.nextCursor).toBeNull();
    const paidOnly = await call('get', `${BASE}/me/rider/earnings?status=paid`, rider.token);
    expect(paidOnly.body.items).toHaveLength(0);

    // Payout while COD cash is held: refused with the reason.
    const refused = await requestPayout(rider, {
      method: 'esewa',
      accountRef: ACCOUNT_REF,
      idempotencyKey: `${token}-payout-1`,
    });
    expect(refused.status, JSON.stringify(refused.body)).toBe(422);
    expect(refused.body.code).toBe('PAYOUT_EXCEEDS_BALANCE');
    expect(refused.body.params).toMatchObject({
      reason: 'cod_cash_held',
      bundleAmount: '90.00',
      codOutstanding: '150.00',
    });

    // Over-remittance refused; exact remittance zeroes the due.
    const over = await call(
      'post',
      `${BASE}/admin/riders/${rider.riderId}/cod-remittance`,
      admin.token,
    ).send({ amount: '150.01', reference: 'RCPT-OVER' });
    expect(over.status, JSON.stringify(over.body)).toBe(422);
    expect(over.body.code).toBe('COD_REMITTANCE_EXCEEDS_OUTSTANDING');
    expect(over.body.params.codOutstanding).toBe('150.00');

    const remitted = await call(
      'post',
      `${BASE}/admin/riders/${rider.riderId}/cod-remittance`,
      admin.token,
    ).send({ amount: '150.00', reference: 'RCPT-1' });
    expect(remitted.status, JSON.stringify(remitted.body)).toBe(201);
    expect(remitted.body).toMatchObject({
      type: 'cod_remittance',
      amount: '-150.00',
      method: 'cash',
      status: 'paid',
      reference: 'RCPT-1',
      rider: { id: rider.riderId },
    });
    expect((await balanceOf(rider)).codOutstanding).toBe('0.00');
    expect((await balanceOf(rider)).netPayable).toBe('90.00');

    // The payout now bundles exactly the two unpaid earnings.
    const created = await requestPayout(rider, {
      method: 'esewa',
      accountRef: ACCOUNT_REF,
      idempotencyKey: `${token}-payout-1`,
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({
      type: 'payout',
      amount: '90.00',
      method: 'esewa',
      accountRefMasked: '****4567',
      status: 'requested',
      earningsCount: 2,
    });
    expect(JSON.stringify(created.body)).not.toContain(ACCOUNT_REF);
    const payoutId = created.body.id as string;

    // Encrypted at rest; audit rows carry neither ref nor key.
    const stored = await helper.query<{ account_ref: string | null }>(
      'SELECT account_ref FROM rider_payouts WHERE id = $1',
      [payoutId],
    );
    expect(stored[0].account_ref).not.toBeNull();
    expect(stored[0].account_ref).not.toContain(ACCOUNT_REF);
    const audits = await helper.query<{ action: string; new_data: unknown }>(
      `SELECT action, new_data FROM audit_logs
        WHERE entity_id = $1 AND entity_type IN ('payout', 'rider_payouts')
        ORDER BY id`,
      [payoutId],
    );
    expect(audits.map((row) => row.action)).toEqual(['rider_payouts.insert', 'payout.request']);
    const auditJson = JSON.stringify(audits);
    expect(auditJson).not.toContain(ACCOUNT_REF);
    expect(auditJson).not.toContain(`${token}-payout-1`);
    expect(auditJson).not.toContain('account_ref');

    // Replay answers the same payout; a different payload conflicts.
    const replay = await requestPayout(rider, {
      method: 'esewa',
      accountRef: ACCOUNT_REF,
      idempotencyKey: `${token}-payout-1`,
    });
    expect(replay.status, JSON.stringify(replay.body)).toBe(200);
    expect(replay.body.id).toBe(payoutId);
    const conflict = await requestPayout(rider, {
      method: 'esewa',
      accountRef: '5559999999',
      idempotencyKey: `${token}-payout-1`,
    });
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe('IDEMPOTENCY_CONFLICT');

    // Nothing left to bundle for a fresh key.
    const second = await requestPayout(rider, {
      method: 'cash',
      idempotencyKey: `${token}-payout-2`,
    });
    expect(second.status).toBe(422);
    expect(second.body.code).toBe('PAYOUT_EXCEEDS_BALANCE');
    expect(second.body.params.reason).toBe('nothing_to_pay_out');

    // Another rider: payout detail is 404, own lists are empty.
    const foreign = await call('get', `${BASE}/me/rider/payouts/${payoutId}`, other.token);
    expect(foreign.status).toBe(404);
    const otherEarnings = await call('get', `${BASE}/me/rider/earnings`, other.token);
    expect(otherEarnings.body.items).toHaveLength(0);
    expect((await balanceOf(other)).earningsUnpaid).toBe('0.00');

    // Own list includes the remittance as a negative row.
    const mine = await call('get', `${BASE}/me/rider/payouts`, rider.token);
    expect(mine.body.items.map((row: { type: string }) => row.type)).toEqual([
      'payout',
      'cod_remittance',
    ]);

    // Admin queue + detail, then process.
    const queue = await call(
      'get',
      `${BASE}/admin/rider-payouts?status=requested&riderId=${rider.riderId}`,
      admin.token,
    );
    expect(queue.status, JSON.stringify(queue.body)).toBe(200);
    expect(queue.body.items.map((row: { id: string }) => row.id)).toEqual([payoutId]);
    expect(JSON.stringify(queue.body)).not.toContain(ACCOUNT_REF);
    const detail = await call('get', `${BASE}/admin/rider-payouts/${payoutId}`, admin.token);
    expect(detail.body.earnings).toHaveLength(2);
    expect(
      detail.body.earnings.reduce(
        (sum: number, row: { totalAmount: string }) => sum + Number(row.totalAmount),
        0,
      ),
    ).toBe(90);

    const processed = await call(
      'post',
      `${BASE}/admin/rider-payouts/${payoutId}/process`,
      admin.token,
    ).send({ reference: 'ESEWA-TXN-1' });
    expect(processed.status, JSON.stringify(processed.body)).toBe(200);
    expect(processed.body).toMatchObject({ status: 'paid', reference: 'ESEWA-TXN-1' });
    expect(processed.body.processedAt).not.toBeNull();

    const earningRows = await helper.query<{ status: string; payout_id: string }>(
      'SELECT status, payout_id FROM rider_earnings WHERE rider_id = $1',
      [rider.riderId],
    );
    expect(earningRows).toHaveLength(2);
    expect(earningRows.every((row) => row.status === 'paid' && row.payout_id === payoutId)).toBe(
      true,
    );
    const after = await balanceOf(rider);
    expect(after).toMatchObject({
      earningsUnpaid: '0.00',
      netPayable: '0.00',
      paidOutTotal: '90.00',
      codRemitted: '150.00',
    });

    // Double-process and reject-after-paid conflict.
    const again = await call(
      'post',
      `${BASE}/admin/rider-payouts/${payoutId}/process`,
      admin.token,
    ).send({});
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('PAYOUT_STATUS_CONFLICT');
    const lateReject = await call(
      'post',
      `${BASE}/admin/rider-payouts/${payoutId}/reject`,
      admin.token,
    ).send({ reason: 'too late' });
    expect(lateReject.status).toBe(409);
    expect(lateReject.body.code).toBe('PAYOUT_STATUS_CONFLICT');

    const processAudits = await helper.query<{ action: string }>(
      `SELECT action FROM audit_logs
        WHERE entity_id = $1 AND entity_type = 'payout' ORDER BY id`,
      [payoutId],
    );
    expect(processAudits.map((row) => row.action)).toEqual(['payout.request', 'payout.process']);
  });

  it('reject releases the bundle for re-request', async () => {
    const rider = await makeRider();
    await deliver(rider, 'wallet');

    const created = await requestPayout(rider, {
      method: 'cash',
      idempotencyKey: `${token}-reject-1`,
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({ amount: '45.00', accountRefMasked: null });
    const payoutId = created.body.id as string;

    const rejected = await call(
      'post',
      `${BASE}/admin/rider-payouts/${payoutId}/reject`,
      admin.token,
    ).send({ reason: 'collect from office instead' });
    expect(rejected.status, JSON.stringify(rejected.body)).toBe(200);
    expect(rejected.body).toMatchObject({
      status: 'rejected',
      note: 'collect from office instead',
    });

    const earningRows = await helper.query<{ status: string; payout_id: string | null }>(
      'SELECT status, payout_id FROM rider_earnings WHERE rider_id = $1',
      [rider.riderId],
    );
    expect(earningRows).toEqual([{ status: 'pending', payout_id: null }]);
    expect((await balanceOf(rider)).availableBalance).toBe('45.00');

    // The rider sees the reason; re-request bundles the same earning.
    const mine = await call('get', `${BASE}/me/rider/payouts/${payoutId}`, rider.token);
    expect(mine.body.note).toBe('collect from office instead');
    expect(mine.body.earnings).toHaveLength(0);

    const again = await requestPayout(rider, {
      method: 'bank',
      accountRef: '0123456789012',
      idempotencyKey: `${token}-reject-2`,
    });
    expect(again.status, JSON.stringify(again.body)).toBe(201);
    expect(again.body).toMatchObject({ amount: '45.00', accountRefMasked: '****9012' });
    const processed = await call(
      'post',
      `${BASE}/admin/rider-payouts/${again.body.id}/process`,
      admin.token,
    ).send({});
    expect(processed.status, JSON.stringify(processed.body)).toBe(200);
    expect(processed.body.status).toBe('paid');

    const audits = await helper.query<{ action: string }>(
      `SELECT action FROM audit_logs
        WHERE entity_id = $1 AND entity_type = 'payout' ORDER BY id`,
      [payoutId],
    );
    expect(audits.map((row) => row.action)).toEqual(['payout.request', 'payout.reject']);
  });

  it('concurrent requests cannot double-bundle; same key creates + replays', async () => {
    const racer = await makeRider();
    await deliver(racer, 'wallet');
    const [a, b] = await Promise.all([
      requestPayout(racer, { method: 'cash', idempotencyKey: `${token}-race-a` }),
      requestPayout(racer, { method: 'cash', idempotencyKey: `${token}-race-b` }),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 422]);
    const loser = a.status === 422 ? a : b;
    expect(loser.body.code).toBe('PAYOUT_EXCEEDS_BALANCE');
    const rows = await helper.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM rider_payouts
        WHERE rider_id = $1 AND amount > 0`,
      [racer.riderId],
    );
    expect(rows[0].count).toBe('1');
    const linked = await helper.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM rider_earnings
        WHERE rider_id = $1 AND payout_id IS NOT NULL`,
      [racer.riderId],
    );
    expect(linked[0].count).toBe('1');

    const replayer = await makeRider();
    await deliver(replayer, 'wallet');
    const body = {
      method: 'khalti',
      accountRef: ACCOUNT_REF,
      idempotencyKey: `${token}-race-same`,
    };
    const [c, d] = await Promise.all([
      requestPayout(replayer, body),
      requestPayout(replayer, body),
    ]);
    expect([c.status, d.status].sort()).toEqual([200, 201]);
    expect(c.body.id).toBe(d.body.id);
    const replayRows = await helper.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM rider_payouts
        WHERE rider_id = $1 AND amount > 0`,
      [replayer.riderId],
    );
    expect(replayRows[0].count).toBe('1');
  });

  it('partial remittances walk COD outstanding down to zero', async () => {
    const rider = await makeRider();
    await deliver(rider, 'cod');
    expect((await balanceOf(rider)).codOutstanding).toBe('150.00');

    const first = await call(
      'post',
      `${BASE}/admin/riders/${rider.riderId}/cod-remittance`,
      admin.token,
    ).send({ amount: '60.00', reference: 'RCPT-P1', note: 'partial' });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect((await balanceOf(rider)).codOutstanding).toBe('90.00');

    // Still blocked: bundle 45 against net payable -45.
    const refused = await requestPayout(rider, {
      method: 'cash',
      idempotencyKey: `${token}-partial-1`,
    });
    expect(refused.status).toBe(422);
    expect(refused.body.params.reason).toBe('cod_cash_held');

    const rest = await call(
      'post',
      `${BASE}/admin/riders/${rider.riderId}/cod-remittance`,
      admin.token,
    ).send({ amount: '90.00', reference: 'RCPT-P2' });
    expect(rest.status).toBe(201);
    const balance = await balanceOf(rider);
    expect(balance).toMatchObject({
      codOutstanding: '0.00',
      codRemitted: '150.00',
      netPayable: '45.00',
      availableBalance: '45.00',
    });

    const audits = await helper.query<{ action: string }>(
      `SELECT action FROM audit_logs
        WHERE entity_type = 'payout' AND new_data->>'riderId' = $1
          AND action = 'cod.remit' ORDER BY id`,
      [rider.riderId],
    );
    expect(audits).toHaveLength(2);
  });

  it('validation, ownership and role guards', async () => {
    const notOnboarded = await makeUser('rider');
    for (const path of ['balance', 'earnings', 'payouts']) {
      const res = await call('get', `${BASE}/me/rider/${path}`, notOnboarded.token);
      expect(res.status, path).toBe(404);
    }
    const customerBalance = await call('get', `${BASE}/me/rider/balance`, customer.token);
    expect(customerBalance.status).toBe(403);

    const rider = await makeRider();
    const cashWithAccount = await requestPayout(rider, {
      method: 'cash',
      accountRef: ACCOUNT_REF,
      idempotencyKey: `${token}-valid-1`,
    });
    expect(cashWithAccount.status).toBe(422);
    const esewaNoAccount = await requestPayout(rider, {
      method: 'esewa',
      idempotencyKey: `${token}-valid-2`,
    });
    expect(esewaNoAccount.status).toBe(422);
    const badKey = await requestPayout(rider, { method: 'cash', idempotencyKey: 'short' });
    expect(badKey.status).toBe(422);
    const badMethod = await requestPayout(rider, {
      method: 'paypal',
      idempotencyKey: `${token}-valid-3`,
    });
    expect(badMethod.status).toBe(422);

    const noReference = await call(
      'post',
      `${BASE}/admin/riders/${rider.riderId}/cod-remittance`,
      admin.token,
    ).send({ amount: '10.00' });
    expect(noReference.status).toBe(422);
    const zeroAmount = await call(
      'post',
      `${BASE}/admin/riders/${rider.riderId}/cod-remittance`,
      admin.token,
    ).send({ amount: '0.00', reference: 'RCPT-Z' });
    expect(zeroAmount.status).toBe(422);
    const unknownRider = await call(
      'post',
      `${BASE}/admin/riders/00000000-0000-4000-8000-000000000001/cod-remittance`,
      admin.token,
    ).send({ amount: '10.00', reference: 'RCPT-U' });
    expect(unknownRider.status).toBe(404);

    const riderQueue = await call('get', `${BASE}/admin/rider-payouts`, rider.token);
    expect(riderQueue.status).toBe(403);
    const riderProcess = await call(
      'post',
      `${BASE}/admin/rider-payouts/00000000-0000-4000-8000-000000000001/process`,
      rider.token,
    ).send({});
    expect(riderProcess.status).toBe(403);
  });
});
