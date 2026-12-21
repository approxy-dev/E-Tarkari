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
 * T6.03 availability + location acceptance, real PostgreSQL:
 *
 *   - non-rider 403, not-onboarded 404, pending KYC online/ping
 *     403 `KYC_REQUIRED`;
 *   - approved online without a fresh pin is 422
 *     `LOCATION_REQUIRED`; an offline ping (pre-online
 *     positioning) then an empty-body online succeeds, as does
 *     online with the pin in the body;
 *   - two pings inside 30 s append one history row while the
 *     current pin still moves; pings write no audit rows and
 *     transitions audit without coordinates;
 *   - a busy rider can neither go offline nor flip back online
 *     (409 `RIDER_BUSY`) but keeps pinging;
 *   - the licence-expiry job forces an online approved rider
 *     offline + `expired` (licence document too), audits it, and
 *     a rerun is a no-op for that rider.
 *
 * Identity numbers are unique per run (released users keep their
 * rider rows). Skips cleanly without `etarkari_test`.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const PIN = { latitude: 28.687, longitude: 80.589 };

function digits(length: number): string {
  let out = '';
  while (out.length < length) out += String(Math.floor(Math.random() * 1e9));
  return out.slice(0, length);
}

describeDb('rider availability + location (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.119.${(ipCounter % 250) + 1}`;
  }

  function call(method: 'get' | 'post', path: string, auth?: string) {
    const req = request(app.getHttpServer())[method](path).set('X-Forwarded-For', nextIp());
    if (auth) req.set('Authorization', `Bearer ${auth}`);
    return req;
  }

  async function makeUser(role: string): Promise<{ id: string; token: string }> {
    const id = await insertUser(helper, { role, phone: uniquePhone() });
    createdUsers.push(id);
    const { token } = await tokens.sign({
      userId: id,
      role: role as never,
      sessionId: randomUUID(),
    });
    return { id, token };
  }

  let rider: { id: string; token: string };
  let riderId: string;

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-rider-availability-e2e-'));

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = '123456';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-at-least-32-bytes-long';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-at-least-32-bytes';
    process.env.HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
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

    rider = await makeUser('rider');
    const onboard = await call('post', `${BASE}/me/rider`, rider.token).send({
      addressText: 'Kathmandu-2',
      latitude: PIN.latitude,
      longitude: PIN.longitude,
      citizenshipNumber: `27${digits(9)}`,
      licenseNumber: `01${digits(8)}`,
      licenseExpiry: '2030-01-15',
      vehicleType: 'motorcycle',
      vehicleNumber: `SU${digits(6)}`,
    });
    expect(onboard.status, JSON.stringify(onboard.body)).toBe(201);
    riderId = onboard.body.id as string;
  });

  afterAll(async () => {
    await app?.close();
    if (helper !== undefined) {
      await releaseUsers(helper, createdUsers);
      await helper.close();
    }
    if (storageDir) await rm(storageDir, { recursive: true, force: true });
    process.env = savedEnv;
  });

  async function auditCount(action: string): Promise<number> {
    const rows = await helper.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM audit_logs
        WHERE entity_type = 'rider' AND entity_id = $1 AND action = $2`,
      [riderId, action],
    );
    return Number(rows[0]?.n ?? '0');
  }

  it('non-rider 403, not-onboarded 404, pending KYC 403 KYC_REQUIRED', async () => {
    const customer = await makeUser('customer');
    const fresh = await makeUser('rider');
    for (const path of ['online', 'offline', 'location']) {
      expect(
        (await call('post', `${BASE}/me/rider/${path}`, customer.token).send(PIN)).status,
      ).toBe(403);
      expect((await call('post', `${BASE}/me/rider/${path}`).send(PIN)).status).toBe(401);
      const notOnboarded = await call('post', `${BASE}/me/rider/${path}`, fresh.token).send(
        path === 'offline' ? {} : PIN,
      );
      expect(notOnboarded.status, path).toBe(404);
    }
    const online = await call('post', `${BASE}/me/rider/online`, rider.token).send(PIN);
    expect(online.status).toBe(403);
    expect(online.body.code).toBe('KYC_REQUIRED');
    expect(online.body.params).toMatchObject({ kycStatus: 'pending' });
    const ping = await call('post', `${BASE}/me/rider/location`, rider.token).send(PIN);
    expect(ping.status).toBe(403);
    expect(ping.body.code).toBe('KYC_REQUIRED');
    // Offline is never gated: already offline answers success.
    const offline = await call('post', `${BASE}/me/rider/offline`, rider.token).send({});
    expect(offline.status).toBe(200);
    expect(offline.body).toMatchObject({ status: 'offline', kycStatus: 'pending' });
    // Nothing was collected while pending.
    const history = await helper.query<{ n: string }>(
      'SELECT count(*)::text AS n FROM rider_location_history WHERE rider_id = $1',
      [riderId],
    );
    expect(history[0]?.n).toBe('0');
  });

  it('approved: fresh-pin gate, throttled history, online/offline audit', async () => {
    await helper.query(`UPDATE riders SET kyc_status = 'approved' WHERE id = $1`, [riderId]);

    const noPin = await call('post', `${BASE}/me/rider/online`, rider.token).send({});
    expect(noPin.status).toBe(422);
    expect(noPin.body.code).toBe('LOCATION_REQUIRED');
    expect(noPin.body.params).toMatchObject({ maxLocationAgeMinutes: 5 });

    // Coordinates outside Nepal and unpaired coordinates refuse.
    expect(
      (
        await call('post', `${BASE}/me/rider/location`, rider.token).send({
          latitude: 10,
          longitude: 80.589,
        })
      ).status,
    ).toBe(422);
    expect(
      (await call('post', `${BASE}/me/rider/online`, rider.token).send({ latitude: 28.687 }))
        .status,
    ).toBe(422);

    // Offline ping: pre-online positioning, history appends.
    const ping1 = await call('post', `${BASE}/me/rider/location`, rider.token).send(PIN);
    expect(ping1.status, JSON.stringify(ping1.body)).toBe(200);
    expect(ping1.body).toMatchObject({
      status: 'offline',
      latitude: PIN.latitude,
      longitude: PIN.longitude,
      historyAppended: true,
    });
    expect(Date.parse(ping1.body.nextHistoryAt as string)).toBeGreaterThan(
      Date.parse(ping1.body.locationUpdatedAt as string),
    );

    // Second ping inside 30 s: current pin moves, history does not.
    const moved = { latitude: 28.7, longitude: 80.6 };
    const ping2 = await call('post', `${BASE}/me/rider/location`, rider.token).send(moved);
    expect(ping2.status).toBe(200);
    expect(ping2.body).toMatchObject({ ...moved, historyAppended: false });
    const rows = await helper.query<{ n: string; lat: number }>(
      `SELECT (SELECT count(*)::text FROM rider_location_history WHERE rider_id = $1) AS n,
              ST_Y(current_location::geometry) AS lat
         FROM riders WHERE id = $1`,
      [riderId],
    );
    expect(rows[0]?.n).toBe('1');
    expect(rows[0]?.lat).toBeCloseTo(moved.latitude, 6);
    // Pings are never audited.
    expect(await auditCount('rider.online')).toBe(0);

    // Empty-body online on the fresh pin; repeat is idempotent.
    const online = await call('post', `${BASE}/me/rider/online`, rider.token).send({});
    expect(online.status, JSON.stringify(online.body)).toBe(200);
    expect(online.body).toMatchObject({ status: 'online', latitude: moved.latitude });
    const again = await call('post', `${BASE}/me/rider/online`, rider.token).send({});
    expect(again.status).toBe(200);
    expect(await auditCount('rider.online')).toBe(1);
    const auditRows = await helper.query<{ new_data: unknown }>(
      `SELECT new_data FROM audit_logs
        WHERE entity_type = 'rider' AND entity_id = $1 AND action = 'rider.online'`,
      [riderId],
    );
    expect(JSON.stringify(auditRows)).not.toContain('28.7');

    const offline = await call('post', `${BASE}/me/rider/offline`, rider.token).send({});
    expect(offline.status).toBe(200);
    expect(offline.body).toMatchObject({ status: 'offline' });
    expect(await auditCount('rider.offline')).toBe(1);

    // Online with the pin in the body (one tap, one fix, one call).
    const withPin = await call('post', `${BASE}/me/rider/online`, rider.token).send(PIN);
    expect(withPin.status).toBe(200);
    expect(withPin.body).toMatchObject({ status: 'online', latitude: PIN.latitude });
    expect(await auditCount('rider.online')).toBe(2);
  });

  it('busy rider cannot go offline or back online, but keeps pinging', async () => {
    await helper.query(`UPDATE riders SET status = 'busy' WHERE id = $1`, [riderId]);
    const offline = await call('post', `${BASE}/me/rider/offline`, rider.token).send({});
    expect(offline.status).toBe(409);
    expect(offline.body.code).toBe('RIDER_BUSY');
    const online = await call('post', `${BASE}/me/rider/online`, rider.token).send(PIN);
    expect(online.status).toBe(409);
    expect(online.body.code).toBe('RIDER_BUSY');
    const ping = await call('post', `${BASE}/me/rider/location`, rider.token).send(PIN);
    expect(ping.status).toBe(200);
    expect(ping.body).toMatchObject({ status: 'busy' });
    const rows = await helper.query<{ status: string }>('SELECT status FROM riders WHERE id = $1', [
      riderId,
    ]);
    expect(rows[0]?.status).toBe('busy');
  });

  it('licence-expiry job forces offline + expired, rerun is a no-op', async () => {
    await helper.query(
      `UPDATE riders
          SET status = 'online', kyc_status = 'approved',
              license_expiry = (now() AT TIME ZONE 'Asia/Kathmandu')::date - 1
        WHERE id = $1`,
      [riderId],
    );
    await helper.query(
      `INSERT INTO rider_documents (rider_id, doc_type, file_key, status)
       VALUES ($1, 'license', 'rider_document/e2e-licence.pdf', 'approved')
       ON CONFLICT (rider_id, doc_type) DO UPDATE SET status = 'approved'`,
      [riderId],
    );

    const jobs = new MaintenanceJobs(app.get(DbService), { onInventoryDrift: () => undefined });
    const first = await jobs.expireRiderLicences(Date.now());
    expect(first.rowsAffected).toBeGreaterThanOrEqual(1);

    const rows = await helper.query<{ status: string; kyc_status: string; doc_status: string }>(
      `SELECT r.status, r.kyc_status, d.status AS doc_status
         FROM riders r
         JOIN rider_documents d ON d.rider_id = r.id AND d.doc_type = 'license'
        WHERE r.id = $1`,
      [riderId],
    );
    expect(rows[0]).toEqual({ status: 'offline', kyc_status: 'expired', doc_status: 'expired' });
    expect(await auditCount('rider.license_expired')).toBe(1);
    const auditRows = await helper.query<{ actor_user_id: string | null }>(
      `SELECT actor_user_id FROM audit_logs
        WHERE entity_type = 'rider' AND entity_id = $1
          AND action = 'rider.license_expired'`,
      [riderId],
    );
    expect(auditRows[0]?.actor_user_id).toBeNull();

    // Rerun: this rider is not flipped or audited again.
    await jobs.expireRiderLicences(Date.now());
    expect(await auditCount('rider.license_expired')).toBe(1);

    // And the gates now answer expired.
    const online = await call('post', `${BASE}/me/rider/online`, rider.token).send(PIN);
    expect(online.status).toBe(403);
    expect(online.body.code).toBe('KYC_REQUIRED');
    const ping = await call('post', `${BASE}/me/rider/location`, rider.token).send(PIN);
    expect(ping.status).toBe(403);
    expect(ping.body.code).toBe('KYC_REQUIRED');
  });
});
